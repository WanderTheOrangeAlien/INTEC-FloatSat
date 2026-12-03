#ifndef FLOATSAT_LIGHT_SENSOR_H
#define FLOATSAT_LIGHT_SENSOR_H

// ALS = Ambient 

#include "VEML770_stm32.h"
#include "TCA9548_stm32.h"

// #define LIGHT_SENSOR_USE_MULTIPLEXER

#define LIGHT_SENSOR_IDX_LEFT       0
#define LIGHT_SENSOR_IDX_RIGHT      1


typedef struct light_sensor_handle_t {
    VEML7700_handle_t   *sensors[FLOATSAT_LIGHT_SENSOR_AMOUNT]; 
#ifdef LIGHT_SENSOR_USE_MULTIPLEXER
    TCA9548_handle_t    *multiplexer;
#endif
} light_sensor_handle_t;

floatsat_err_t LightSensor_Init(light_sensor_handle_t *handle);

floatsat_err_t LightSensor_ReadAll(light_sensor_handle_t *handle, float out[FLOATSAT_LIGHT_SENSOR_AMOUNT]);

floatsat_err_t LightSensor_GetSampleTime(light_sensor_handle_t *handle, uint16_t *sample_time_ms);



#endif