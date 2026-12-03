#ifndef FLOATSAT_STM32_H
#define FLOATSAT_STM32_H
/*
    Common definitions for several modules that are exclusive to the STM32 
*/

#include "stm32f4xx_hal.h"


typedef struct gpio_info_t {
    GPIO_TypeDef    *port;
    uint16_t        gpio_num;
}gpio_info_t;

typedef struct status_leds_t{
    gpio_info_t     led_red;
    gpio_info_t     led_orange;
    gpio_info_t     led_green;
    gpio_info_t     led_blue;
}status_leds_t;

#endif