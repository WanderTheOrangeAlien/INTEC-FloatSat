#include "floatsat_telecommand.h"

#include <string.h>

#include "stm32f4xx_hal_uart.h"
#include "stm32f407xx.h"

#include "floatsat_utils.h"



static floatsat_err_t CmdManager_AddToRegistry(cmd_manager_handle_t *handle);


static const char *LOG_TAG = "CMD_MANAGER";

// Global handle registry. This is required because the UART interrupt callbacks
// don't have access to any user-defined context struct 
static cmd_manager_handle_t *cmd_manager_registry[FLOATSAT_UART_NUM] = {0};



floatsat_err_t CmdManager_Init(cmd_manager_handle_t *handle)
{
    if(!handle){
        return ERR_INVALID_ARG;
    }

    if(!handle->uart || !handle->dma_buffer || !handle->msg_buffer || 
        !handle->parser_ctx){
        return ERR_INVALID_ARG;
    }

    floatsat_err_t ret = ERR_OK;

    handle->msg_buffer_empty = true;

    GOTO_ON_ERR(CmdManager_AddToRegistry(handle),err,ret);
    GOTO_ON_ERR(CmdParser_Init(handle->parser_ctx), err, ret);
    
    // Start reception
    GOTO_ON_HAL_ERR(HAL_UART_Receive_DMA(handle->uart, handle->dma_buffer, sizeof(floatsat_msg_header_t)),
        err, ret);
    LOGI(LOG_TAG,"Initializacion succesful");
    return ERR_OK;

err:

    return ret;
}

__attribute__((noreturn))
void Task_TelecmdFn(void *args)
{
    cmd_manager_handle_t *handle = (cmd_manager_handle_t*)args;
    uint32_t notification_value;
    floatsat_err_t ret = ERR_OK;
    BaseType_t freertos_err = pdTRUE;

    handle->task_handle = xTaskGetCurrentTaskHandle();

    floatsat_cmd_t cmd = {0};

    if(!handle->core_cmd_queue){
        LOGE(LOG_TAG,"Core CMD Queue was not initialized!");
        while(1){
            vTaskDelay(1000);
        }
    }

    while(1){
        notification_value = ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
        UNUSED(notification_value);

        // The DMA Interrupt finished copying the recieved message into the handle msg buffer
        GOTO_ON_ERR(CmdParser_Parse(handle->parser_ctx, handle->msg_buffer, handle->xfer_len, &cmd),
            err, ret);

        // Send the command to the Core
        freertos_err = xQueueSend(handle->core_cmd_queue, &cmd, 0U);

        // Rearm the msg buffer
        memset(handle->msg_buffer, 0, CMD_MSG_BUFFER_LEN);
        handle->msg_buffer_empty = true;

        if(freertos_err == errQUEUE_FULL){
            LOGE(LOG_TAG,"Command queue was full! Las command was dropped");
        }
        
        continue;


err:
        // Report the error through a telemetry info packet
        LOGE(LOG_TAG,"Error: invalid command");
        
        // Rearm the msg buffer
        memset(handle->msg_buffer, 0, CMD_MSG_BUFFER_LEN);
        handle->msg_buffer_empty = true;
        (void)0U;
    }
}


void HAL_UART_RxCpltCallback(UART_HandleTypeDef *huart)
{
    /* 
     * Since command length is variable, the UART reception is implemented as a 
     * very simple state machine. It first waits for a header of known length
     * which contains the length of the command and the CRC. Then, it 
     * waits for the stated amount of bytes, validates the CRC, and notifies the 
     * cmd manager task
    */

    // TODO: What happens if the length if wrong, and it ends up a little higher than
    // the actual message? The microcntorller will keep waiting for data that will not come
    // A far stretch, indeed, but should be account for this?

    int index = Util_UART2Index(huart->Instance);
    if(index < 0){
        LOGE(LOG_TAG,"HOW?!");
        return;
    }

    cmd_manager_handle_t *handle = cmd_manager_registry[index];
    BaseType_t higher_task_woken = pdFALSE;


    if(handle == NULL){
        LOGE(LOG_TAG,"Rx INTERRUPT: Invalid UART instance");
        return;
    }

    switch(handle->state)
    {
    case MSG_RX_STATE_WAIT_HEADER:{
        floatsat_msg_header_t header = {0};
        memcpy(&header,handle->dma_buffer,sizeof(floatsat_msg_header_t));
        
        if(header.sync != CMD_MSG_SYNC){
//            LOGE(LOG_TAG,"Invalid Sync word");
            goto header_err;
        }

        if(header.len > CMD_DMA_BUFFER_LEN - sizeof(floatsat_msg_header_t)){
            LOGE(LOG_TAG,"Invalid msg length: %u",header.len);
            goto header_err;
        }

        handle->xfer_crc = header.crc;
        handle->xfer_len = header.len;

        handle->state = MSG_RX_STATE_WAIT_MSG;
        HAL_UART_Receive_DMA(huart, handle->dma_buffer + sizeof(floatsat_msg_header_t), header.len);

        break;
    }        
    
    case MSG_RX_STATE_WAIT_MSG:{
        // Compute CRC
        #pragma message "CMD Manager CRC not implemented!"

        // TODO: WARNING: What happens if handle->msg_buffer is being used by the parser and the DMA overwrites it?
        if(handle->msg_buffer_empty){
            
            memcpy(handle->msg_buffer, handle->dma_buffer + sizeof(floatsat_msg_header_t), handle->xfer_len);
            handle->msg_buffer_empty = false;

            vTaskNotifyGiveFromISR(handle->task_handle, &higher_task_woken);
        }else{
            // A new msg was received but the previous one wasn't serviced yet

            // TODO: Set the MSG_DROPPED bit in the system status struct 
        }

        handle->state = MSG_RX_STATE_WAIT_HEADER;
        memset(handle->dma_buffer, 0, sizeof(floatsat_msg_header_t) + handle->xfer_len); // TODO: This might  not be necesary
        HAL_UART_Receive_DMA(huart,handle->dma_buffer,sizeof(floatsat_msg_header_t));

        if(higher_task_woken == pdTRUE){
            portYIELD_FROM_ISR(higher_task_woken); // TODO: Is this redundant? Could we skip the if?
        }
        break;
    
    }

    default:
        LOGE(LOG_TAG,"Invalid state: %u",handle->state);
        break;
    }

    return;

header_err:
    handle->state = MSG_RX_STATE_WAIT_HEADER;
    memset(handle->dma_buffer, 0, sizeof(floatsat_msg_header_t));
    HAL_UART_Receive_DMA(huart,handle->dma_buffer,sizeof(floatsat_msg_header_t));

}




static floatsat_err_t CmdManager_AddToRegistry(cmd_manager_handle_t *handle)
{
    if(!handle){
        return ERR_INVALID_ARG;
    }

    int index = Util_UART2Index(handle->uart->Instance);
    if(index < 0){
        LOGE(LOG_TAG,"Invalid UART instance");
        return ERR_INVALID_ARG;
    }

    if(cmd_manager_registry[index] != NULL){
        LOGE(LOG_TAG,"There was already a handle at the CMD Manager registry at index %d",index);
        return ERR_INVALID_STATE;
    }

    cmd_manager_registry[index] = handle;

    return ERR_OK;
}
