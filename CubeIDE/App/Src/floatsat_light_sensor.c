#include <string.h>

#include "floatsat_light_sensor.h"

static const char LOG_TAG[] = "LIGHT_SENSOR";

floatsat_err_t LightSensor_Init(light_sensor_handle_t *handle)
{
    if(!handle){
        return ERR_INVALID_ARG;
    }

    if( !handle->sensors[0] || !handle->sensors[1])
    {
        return ERR_INVALID_ARG;
    }

#ifdef LIGHT_SENSOR_USE_MULTIPLEXER
    if(!handle->multiplexer){
        return ERR_INVALID_ARG;
    }
#endif

    floatsat_err_t ret;
    size_t i = 0U;


#ifdef LIGHT_SENSOR_USE_MULTIPLEXER
	GOTO_ON_ERR(TCA9548_Init(handle->multiplexer), err, ret);
#endif

    for (i = 0U; i < FLOATSAT_LIGHT_SENSOR_AMOUNT; i++)
    {
        GOTO_ON_ERR(TCA9548_SelectChannel(handle->multiplexer, (uint8_t)i), err, ret);
        GOTO_ON_ERR(VEML7700_Init(handle->sensors[i]), err, ret);
    }

    LOGI(LOG_TAG,"Light sensors initialized successfully");
    return ERR_OK;
err:
    LOGE(LOG_TAG,"Error in light sensor %u", i);
    return ret;

}

floatsat_err_t LightSensor_ReadAll(light_sensor_handle_t *handle, float out[FLOATSAT_LIGHT_SENSOR_AMOUNT])
{
    if(!handle || !out){
        return ERR_INVALID_ARG;
    }
    floatsat_err_t ret;

    for (uint8_t i = 0U; i < FLOATSAT_LIGHT_SENSOR_AMOUNT; i++)
    {
#ifdef LIGHT_SENSOR_USE_MULTIPLEXER
        GOTO_ON_ERR(TCA9548_SelectChannel(handle->multiplexer, i), err, ret);
        HAL_Delay(1);
#endif
        GOTO_ON_ERR(VEML7700_ReadLight(handle->sensors[i], &out[i]), err, ret);
    }
    

    return ERR_OK;
err:
#ifdef LIGHT_SENSOR_USE_MULTIPLEXER
    TCA9548_SelectChannel(handle->multiplexer, 0);
#endif
    memset(out, 0, FLOATSAT_LIGHT_SENSOR_AMOUNT * sizeof(float));
    return ret;
}

floatsat_err_t LightSensor_GetSampleTime(light_sensor_handle_t *handle, uint16_t *sample_time_ms)
{
    if(!handle || !sample_time_ms){
        return ERR_INVALID_ARG;
    }

    return VEML7700_GetIntTimeMs(handle->sensors[0], sample_time_ms);
}
