/*
============================= Photo =============================
The program flow is as follows:

1. A command is recived and a new entry is added to the list
2. The program checks the list and determines if an alarm update is required
3 A new alarm is set a few seconds before the actual scheduled moment

At the alarm callback
    
    4. The floatsat moves to the designated angle. A new alarm is set at the scheduled time
    5. The photo command is issued. Mission state is set to BUSY. A timeout is set

At the sys --invoke_cb callback
    
    On success
        6. State set to READY
        7. Report success
        8. Photo entry is removed from the list
    On failure
        6. State set to READY
        7. Report failure
        8. Photo entry is removed from the list

At the timeout
    6. State set to READY
    7. Report failure
    8. Photo entry is removed from the list
*/

#include "floatsat_core_priv.h"

static void Core_OnPhotoAlarm(rtc_handle_t *rtc);
static floatsat_err_t get_next_photo_index(const floatsat_core_t *handle, int *index);

static floatsat_err_t Core_UpdatePhotoAlarm(floatsat_core_t *handle);
static floatsat_err_t Core_TakePhoto(floatsat_core_t *handle);


static const char LOG_TAG[] = "Core_Photo";

floatsat_err_t Core_UpdateMission_Photo(floatsat_core_t *handle)
{
    if(!handle){
        return ERR_INVALID_ARG;
    }

    TickType_t now_tick = xTaskGetTickCount();

    if(handle->mission_state == MISSION_STATE_PHOTO_BUSY &&
        now_tick > handle->photo_deadline_tick)
    {
        LOGE(LOG_TAG,"Photo timeout exceeded (Tick = %u, Deadline = %u)",xTaskGetTickCount(), handle->photo_deadline_tick);
        handle->photo_deadline_tick = portMAX_DELAY;
        Core_OnPhotoFail(handle);
    }

    return ERR_OK;
}

floatsat_err_t Core_UpdatePhotoActions(floatsat_core_t *handle)
{
    if(!handle){
        return ERR_INVALID_ARG;
    }
    floatsat_err_t ret = ERR_OK;

    if(handle->action_flags & CORE_ACTION_UPDATE_PHOTO_ALARM){
        GOTO_ON_ERR(Core_UpdatePhotoAlarm(handle), err, ret);
        handle->action_flags &= (uint32_t)~CORE_ACTION_UPDATE_PHOTO_ALARM;
    }

    if(handle->action_flags & CORE_ACTION_TAKE_PHOTO){
        handle->mission_state = MISSION_STATE_PHOTO_BUSY;
        GOTO_ON_ERR(Core_TakePhoto(handle), err, ret);
        handle->action_flags &= (uint32_t)~CORE_ACTION_TAKE_PHOTO;
    }

    if(handle->action_flags & CORE_ACTION_PHOTO_SUCCESS){
        Core_OnPhotoSuccess(handle);
        handle->action_flags &= (uint32_t)~CORE_ACTION_PHOTO_SUCCESS;
    }

    if(handle->action_flags & CORE_ACTION_PHOTO_FAIL){
        Core_OnPhotoFail(handle);
        handle->action_flags &= (uint32_t)~CORE_ACTION_PHOTO_FAIL;
    }

    if(handle->action_flags & CORE_ACTION_RESET_PHOTOS){
        Core_ResetPhotos(handle);
        handle->action_flags &= (uint32_t)~CORE_ACTION_RESET_PHOTOS;
    }

    return ERR_OK;
err:
    return ret;
}

/// @brief Updates the handle next_photo and next_photo index members
/// @param handle 
/// @return 
static floatsat_err_t Core_UpdatePhotoAlarm(floatsat_core_t *handle)
{

    floatsat_time_t alarm_time = {0};
    floatsat_err_t ret = ERR_OK;
    switch (handle->mission_state)
    {
    case MISSION_STATE_PHOTO_IDLE:{
        // Update the next photo struct and set the alarm with preparation time
        int next_photo_idx = 0;
        GOTO_ON_ERR(get_next_photo_index(handle, &next_photo_idx), err, ret);

        if(next_photo_idx < 0){
            LOGI(LOG_TAG,"No alarm updates required");
            return ERR_OK;
        }

        handle->next_photo_idx = (uint8_t)next_photo_idx;
        handle->next_photo      = handle->photo_arr[next_photo_idx];

        GOTO_ON_ERR(
            Time_SubtractSeconds(&handle->next_photo.time, CORE_PHOTO_PREPARATION_TIME_S, &alarm_time),
            err, ret
        );

        break;
    }        

    case MISSION_STATE_PHOTO_MOVING:
        // Set the alarm at the scheduled time
        alarm_time = handle->next_photo.time;

        break;
    
    case MISSION_STATE_PHOTO_BUSY:
        LOGE(LOG_TAG,"Tried to a update a photo alarm but the state was BUSY");
        return ERR_INVALID_STATE;
        break;

    default:
        LOGE(LOG_TAG,"Invalid photo mission state: 0x%02x", handle->mission_state);
        return ERR_INVALID_STATE;
    }

    GOTO_ON_ERR(RTC_SetAlarm(handle->rtc, &alarm_time, 0, Core_OnPhotoAlarm, (void*)handle), err, ret);
    handle->next_photo_is_async = false;

    
    return ERR_OK;
err:
    return ret;
}

static void Core_OnPhotoAlarm(rtc_handle_t *rtc)
{
    floatsat_core_t *handle = (floatsat_core_t*)rtc->ctx;

    switch (handle->mission_state)
    {
    case MISSION_STATE_PHOTO_IDLE:
        // Set target angle, update state and set flag for update
        handle->g_control_config->control_variable = CONTROL_VAR_ANGLE;
        handle->g_control_config->target_angle = handle->next_photo.angle;

        handle->mission_state = MISSION_STATE_PHOTO_MOVING;
        handle->action_flags |= CORE_ACTION_UPDATE_PHOTO_ALARM; // Makes Update call Core_UpdatePhotoAlarm
        break;

    case MISSION_STATE_PHOTO_MOVING:
        // Update the state and set a flag for taking the photo
        handle->mission_state = MISSION_STATE_PHOTO_BUSY;
        handle->action_flags |= CORE_ACTION_TAKE_PHOTO; // Makes Update call Core_TakePhoto
        break;
    
    default:
        break;
    }

}

static floatsat_err_t Core_TakePhoto(floatsat_core_t *handle)
{
    // The state should be BUSY when entering this function
    if(handle->mission_state != MISSION_STATE_PHOTO_BUSY){
        LOGE(LOG_TAG,"Tried to take a photo but mission state was not BUSY");
        return ERR_INVALID_ARG;
    }

    telemetry_packet_cmd_t cmd = {
        .type = PACKET_TYPE_CMD,
        .cmd = {
            .cmd_id = EXT_CMD_TAKE_PHOTO,
            .photo_args = {
                .photo_amount   = handle->next_photo.amount,
                .yaw            = handle->next_photo.angle,
                .timestamp      = handle->next_photo.time
            },
        },
    };

    TickType_t now_tick = xTaskGetTickCount();

    handle->photo_deadline_tick =  now_tick +
     (pdMS_TO_TICKS(CORE_PHOTO_TIMEOUT_MS) * handle->next_photo.amount);
        
    return Telemetry_AddCommand(handle->telementry_handle, &cmd);
}

void Core_OnPhotoSuccess(floatsat_core_t *handle)
{
    if(!handle){
        return;
    }
    
    handle->mission_state   = MISSION_STATE_PHOTO_IDLE;
    handle->action_flags    |= CORE_ACTION_UPDATE_PHOTO_ALARM;
    LOGI(LOG_TAG,"Photo taken successfully!");

    if(!handle->next_photo_is_async){
        Core_RemovePhoto(handle, handle->next_photo_idx);
    }
    
    handle->next_photo_is_async = false;
    handle->photo_deadline_tick = portMAX_DELAY;
}

void Core_OnPhotoFail(floatsat_core_t *handle)
{
    if(!handle){
        return;
    }

    handle->mission_state = MISSION_STATE_PHOTO_IDLE;
    handle->action_flags |= CORE_ACTION_UPDATE_PHOTO_ALARM;

    LOGE(LOG_TAG,"An error ocurred while taking the photo");

    if(!handle->next_photo_is_async){
        Core_RemovePhoto(handle, handle->next_photo_idx);
    }
    
    handle->next_photo_is_async = false;
}

static floatsat_err_t get_next_photo_index(const floatsat_core_t *handle, int *index)
{
    if(!handle || !index){
        return ERR_INVALID_ARG;
    }

    floatsat_time_t now;
    floatsat_err_t ret = RTC_GetTimeDate(handle->rtc, &now, NULL);
    if(ret != ERR_OK){
        return ret;
    }
    
    int next_photo_index = -1;
    int min_delta = INT32_MAX, delta = 0;
    for (size_t i = 0; i < handle->photo_arr_len; i++)
    {

        delta = Time_Delta(&handle->photo_arr[i].time, &now);
        if(delta < 0){
            continue;
        }
        if(delta < min_delta){
            min_delta = delta;
            next_photo_index = (int)i;
        }
    }
    
    *index = next_photo_index;

    return ERR_OK;
}


