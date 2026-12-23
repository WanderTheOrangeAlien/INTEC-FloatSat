#include <stdio.h>
#include <unistd.h>
#include <stdarg.h>
#include "websocket_module.h"

static esp_err_t websocket_handler(httpd_req_t *req);
static esp_err_t ws_on_connect(httpd_req_t *req);
static void on_ws_send_done(esp_err_t err, int socket, void *args);
static void on_ws_send_done_sync(esp_err_t err, int socket, void *args);

static const char *TAG = "WEBSOCKET";

static httpd_uri_t uri_websocket = {
    .uri        = "/ws",
    .method     = HTTP_GET,
    .handler    = websocket_handler,
    .user_ctx   = NULL,
    .is_websocket = true,
    .ws_post_handshake_cb = ws_on_connect
};




static esp_err_t websocket_handler(httpd_req_t *req)
{
    ws_handle_t *handle = (ws_handle_t*)req->user_ctx;

    httpd_ws_frame_t ws_pkt = {0};
    uint8_t *rx_buffer = NULL;
    ws_pkt.type = HTTPD_WS_TYPE_BINARY;

    ESP_LOGI(TAG,"Got request with type 0x%02x", req->method);

    esp_err_t ret = httpd_ws_recv_frame(req, &ws_pkt, 0U); // max_size set to 0 to get the length
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "httpd_ws_recv_frame failed to get frame len with 0x%04x", ret);
        return ret;
    }
    ESP_LOGI(TAG, "frame len is %d", ws_pkt.len);
    if(ws_pkt.len){
        rx_buffer = calloc(1, ws_pkt.len + 1); // +1 For the NULL terminator (Probably not needed becuase this is a binary)
    
        if(!rx_buffer){
            ESP_LOGE(TAG, "Failed to allocate memory for the rx_buffer");
            return ESP_ERR_NO_MEM;
        }

        ws_pkt.payload = rx_buffer;
        ret = httpd_ws_recv_frame(req, &ws_pkt, ws_pkt.len);
        if(ret != ESP_OK){
            ESP_LOGE(TAG, "Error receiving the websocket frame: 0x%04x",ret);
            free(rx_buffer);
            return ret;
        }
        if(handle->on_rx){
            handle->on_rx(rx_buffer, ws_pkt.len);
        }
    
    }

    free(rx_buffer);
    return ESP_OK;
}

static esp_err_t ws_on_connect(httpd_req_t *req)
{
    ws_handle_t *handle = (ws_handle_t*)req->user_ctx;

    printf("%s: New client connected!\n",__func__);

    // Find the next available slot
    int free_idx = -1;
    for (size_t i = 0; i < WEBSOCKET_MAX_CLIENTS; i++)
    {
        if(handle->clients[i].connected){
            continue;
        }else{
            free_idx = (int)i;
            break;
        }
    }

    if(free_idx == -1){
        ESP_LOGE(TAG, "Max amount of clients reached!");
        return ESP_FAIL;
    }
    

    handle->clients[free_idx].fd = httpd_req_to_sockfd(req);
    handle->clients[free_idx].hd = req->handle;
    handle->clients[free_idx].connected = true;
    xSemaphoreGive(handle->client_semphr);
    printf("Added new client in slot %d with file descriptor %d\n",free_idx, handle->clients[free_idx].fd);

    // if(handle->n_clients < WEBSOCKET_MAX_CLIENTS){
    //     handle->clients[handle->n_clients].fd = httpd_req_to_sockfd(req);
    //     handle->clients[handle->n_clients].hd = req->handle;
    //     handle->clients[handle->n_clients].connected = true;
    //     // printf("req handle = 0x%8p. Handle's server handle: %8p\n",req->handle, handle->server_handle);
    //     printf("Added new client with flie descriptor: %d\n",handle->clients[handle->n_clients].fd);
    //     xSemaphoreGive(handle->client_semphr);

    // }else{
    //     ESP_LOGE(TAG,"%s: max clients reached. Current connection will be closed");
    // }

    return ESP_OK;
}

static void ws_on_close(httpd_handle_t hd, int sockfd)
{
    ws_handle_t *handle = (ws_handle_t*)httpd_get_global_user_ctx(hd);

    // Find the disconnected client in the array 

    int client_idx = -1;
    for (size_t i = 0; i < WEBSOCKET_MAX_CLIENTS; i++)
    {
        if(handle->clients->fd == sockfd){
            client_idx = (int)i;
            break;
        }
    }
    
    if(client_idx == -1){
        ESP_LOGE(TAG, "A client disconnected but could not be found in the list!");
        close(sockfd);
        return;
    }

    memset(&handle->clients[client_idx], 0, sizeof(ws_client_t));
    close(sockfd);
}

esp_err_t Websocket_Init(ws_handle_t *handle)
{
    if(!handle){
        return ESP_ERR_INVALID_ARG;
    }
 
    handle->client_semphr       = xSemaphoreCreateBinary();
    handle->send_cmplt_semphr    = xSemaphoreCreateBinary();

    // Start the web server
    httpd_config_t config = HTTPD_DEFAULT_CONFIG();
    config.close_fn = ws_on_close;
    config.global_user_ctx = handle;

    esp_err_t ret = httpd_start(&handle->server_handle, &config);
    if(ret != ESP_OK){
        ESP_LOGE(TAG, "Error in httpd_start()");
        return ret;
    }

    // Register uri handlers
    uri_websocket.user_ctx = (void*)handle;
    httpd_register_uri_handler(handle->server_handle, &uri_websocket);
    return ESP_OK;
}

esp_err_t Websocket_WaitForClient(ws_handle_t *handle, size_t timeout_ticks)
{
    if(!handle){
        return ESP_ERR_INVALID_ARG;
    }

    if(xSemaphoreTake(handle->client_semphr, timeout_ticks)){
        return ESP_OK;
    }else{
        return ESP_ERR_TIMEOUT;
    }
}

/// @brief Sends data to the first client. A copy of the buffer is created and then freed after the transmission is complete
/// This is done because the websocket tranmission is asynchronous, so the function may return before the tranmission is complete
/// @param handle Websocket module handle
/// @param buffer message to send
/// @param len Length of the message
/// @return 
esp_err_t Websocket_Send(ws_handle_t *handle, uint8_t *buffer, size_t len, httpd_ws_type_t type)
{
    if(!handle || ! buffer || len == 0U){
        return ESP_ERR_INVALID_ARG;
    }

    if(!handle->clients[0].connected){
        // ESP_LOGE(TAG,"Tried to send, but no client connected");
        return ESP_FAIL;
    }

    uint8_t *copy = malloc(len);
    if(!copy){
        return ESP_ERR_NO_MEM;
    }
    memcpy(copy, buffer, len);

    httpd_ws_frame_t frame = {
        .len = len,
        .payload = copy,
        .type = type
    };

    // TODO: since this is ansychronous, we should not "reuse" the buffer
    // If the ws send is not finished with the current contents and the payload and the uart overwrites the buffer
    // contents, we have a race condition. Consider copying. A memcyp of < 64 bytes is trivial

    // printf("(%s) Free: %u\n",__func__,uxTaskGetStackHighWaterMark(NULL));
    esp_err_t ret = httpd_ws_send_data_async(handle->server_handle, handle->clients[0].fd, 
        &frame, on_ws_send_done, copy);

    if(ret != ESP_OK){
        free(copy);
        return ret;
    }

    return ESP_OK;
}


/// @brief Sends data without making a copy of the buffer. This is best for large synchronous transfers
/// In such case, use the callback for handling your synchronization logic (semaphore, notification, etc.) 
/// @param handle 
/// @param buffer 
/// @param len 
/// @param type 
/// @param callback 
/// @param args 
/// @return 
esp_err_t Websocket_SendNoCopy(ws_handle_t *handle, 
                                uint8_t *buffer, size_t len, 
                                httpd_ws_type_t type,
                                transfer_complete_cb callback, void *args)
{
    if(!handle || !buffer){
        return ESP_ERR_INVALID_ARG;
    }

    if(!handle->clients[0].connected){
        // ESP_LOGE(TAG,"Tried to send, but no client connected");
        return ESP_FAIL;
    }

    httpd_ws_frame_t frame = {
        .len = len,
        .payload = buffer,
        .type = type
    };

    // Websocket_Printf(handle,"(%s) Sending %u bytes to fd %d\n",__func__, len, handle->clients[0].fd);

    esp_err_t ret = httpd_ws_send_data_async(handle->server_handle, handle->clients[0].fd,
        &frame, callback, args);

    // Websocket_Printf(handle,"(%s) httpd_ws_send_data_async finished\n",__func__);

    return ret;
}

/// @brief Send a buffer and wait for the transmission to complete. The function uses an internal semaphore
/// and doesn't return until either the tranmission is complete or the callback expired
/// @param handle Websocket handle pointer
/// @param client_idx Index of client to send
/// @param buffer Buffer of bytes to send
/// @param len Amount of bytes to send
/// @param type Type of frame
/// @param timeout_ms Timeout in milliseconds
/// @return 
esp_err_t Websocket_SendSync(ws_handle_t *handle, size_t client_idx,
                                uint8_t *buffer, size_t len,
                                httpd_ws_type_t type, uint32_t timeout_ms)
{

    if(!handle || !buffer || len == 0U){
        return ESP_ERR_INVALID_ARG;
    }

    if(!handle->clients[client_idx].connected){
        return ESP_FAIL;
    }

    httpd_ws_frame_t frame = {
        .len        = len,
        .payload    = buffer,
        .type       = type
    };

    esp_err_t ret = httpd_ws_send_data_async(handle->server_handle, 
                                             handle->clients[client_idx].fd,
                                             &frame,
                                             on_ws_send_done_sync, (void*)handle);
    if(ret != ESP_OK){
        return ret;
    }

    // Wait for the transmission to complete
    if(xSemaphoreTake(handle->send_cmplt_semphr, pdMS_TO_TICKS(timeout_ms))){
        return ESP_OK;
    }else{
        return ESP_ERR_TIMEOUT;
    }
}

esp_err_t Websocket_SendSync_All(ws_handle_t *handle,
                                uint8_t *buffer, size_t len,
                                httpd_ws_type_t type, uint32_t timeout_ms)
{
    if(!handle || !buffer || len == 0U){
        return ESP_ERR_INVALID_ARG;
    }


    esp_err_t ret;
    for (size_t i = 0; i < WEBSOCKET_MAX_CLIENTS; i++)
    {
        if(!handle->clients[i].connected){
            continue;
        }

        ret = Websocket_SendSync(handle, i, buffer, len, type, timeout_ms);
        if(ret != ESP_OK){
            ESP_LOGE(TAG, "%s: Error sending to client %u (fd=%d). %s",
                __func__, i, handle->clients[i].fd, esp_err_to_name(ret));
        }
    }
    


    return ESP_OK;
}

esp_err_t Websocket_Printf(ws_handle_t *handle, const char *format, ...)
{
    if(!handle || !format){
        return ESP_ERR_INVALID_ARG;
    }

    char tmp_buffer[128] = {0};

    va_list args;
    va_start(args, format);

    int written = vsnprintf(tmp_buffer, 128, format, args);

    if(written < 0){
        return ESP_FAIL;
    }

    return Websocket_Send(handle, (uint8_t*)tmp_buffer, (size_t)written, HTTPD_WS_TYPE_TEXT);

}


static void on_ws_send_done(esp_err_t err, int socket, void *args)
{

    (void)err;
    (void)socket;
    free(args);
}

static void on_ws_send_done_sync(esp_err_t err, int socket, void *args)
{
    ws_handle_t *handle = (ws_handle_t*)args;
    xSemaphoreGive(handle->send_cmplt_semphr);
}