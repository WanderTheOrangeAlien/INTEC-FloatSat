#ifndef UART_MODULE_H
#define UART_MODULE_H
#include <ctype.h>

#include "freertos/FreeRTOS.h"
#include "driver/uart.h"
#include "driver/gpio.h"
#include "esp_err.h"
#include "esp_log.h"

#include "fs_packets.h"
#include "floatsat_types.h"
#include "debug_buffer.h"



#define UART_MODULE_VER             2

#define UART_TASK_STACK_DEPTH       (4096U * 4U)
#define UART_TASK_PRIORITY          5


#define UART_RECOVERY_START             0
#define UART_RECOVERY_WAITING_FAST      1
#define UART_RECOVERY_WAITING_DEBUG     2

// #define PACKET_TYPE_FAST            0   // Only the orientation vector
// #define PACKET_TYPE_EXTENDED        1   // Orientation plus all sensors and subsystem health
// #define PACKET_TYPE_INFO_HEADER     2
// #define PACKET_TYPE_INFO_CHUNK      3
// #define PACKET_TYPE_DEBUG           4
// #define PACKET_TYPE_CMD             5

#define INFO_CHUNK_DATA_SIZE        32U


typedef uint64_t timestamp_t;


typedef void (*on_rx_cplt_cb_t)(uint8_t *buffer, size_t len, uint8_t packet_type);
typedef void (*on_info_cplt_cb_t)(uint8_t *info_buffer, size_t len);

typedef struct uart_module_config_t {
    uart_port_t     uart_port_num;
    size_t          rx_buff_size;
    size_t          tx_buff_size;
    uint8_t         uart_queue_size;

    uint8_t         pin_rx;
    uint8_t         pin_tx;
    uart_config_t   uart_config;
    
    on_rx_cplt_cb_t on_rx_complete;
    size_t          info_buffer_len;    // Floatsat info messages are buffered in this buffer before sending them completely
    on_info_cplt_cb_t on_info_complete;     
}uart_module_config_t;

typedef struct uart_module_handle_t {
    uart_module_config_t    config;

    TaskHandle_t            task_handle;
    QueueHandle_t           uart_queue;

    uint8_t                 *rx_buffer;
    size_t                  rx_idx;
    uint8_t                 rx_state; // See @UART_RX_STATE
    uint8_t                 recovery_state;

    uint8_t                 current_packet_type;
    size_t                  current_packet_bytes;

    uint8_t                 *info_buffer;
    uint8_t                 info_chunks_to_wait;
    uint8_t                 info_chunk_idx;
    uint8_t                 last_chunk_size; 

    bool received_break;

}uart_module_handle_t;

esp_err_t UART_Init(uart_module_handle_t *handle);
esp_err_t UART_SendFloatsatCmd(uart_module_handle_t *handle, const char *command);

#endif