/* USER CODE BEGIN Header */
/**
  ******************************************************************************
  * @file           : main.c
  * @brief          : Punto de entrada principal de la aplicación.
  *
  * Este archivo realiza la secuencia general de arranque:
  *
  *   1. Inicializa la biblioteca HAL.
  *   2. Configura el reloj del microcontrolador.
  *   3. Inicializa GPIO, I2C, temporizadores y UART.
  *   4. Inicializa el kernel de FreeRTOS.
  *   5. Crea las tareas y objetos del sistema.
  *   6. Inicia el planificador de FreeRTOS.
  *
  * Después de iniciar el scheduler, la ejecución normal queda repartida
  * entre las tareas definidas en freertos.c.
  ******************************************************************************
  * @attention
  *
  * Copyright (c) 2026 STMicroelectronics.
  * All rights reserved.
  *
  * This software is licensed under terms that can be found in the LICENSE file
  * in the root directory of this software component.
  * If no LICENSE file comes with this software, it is provided AS-IS.
  *
  ******************************************************************************
  */
/* USER CODE END Header */
/* Includes ------------------------------------------------------------------*/
#include "main.h"
#include "cmsis_os.h"
#include "dma.h"
#include "i2c.h"
#include "rtc.h"
#include "tim.h"
#include "usart.h"
#include "gpio.h"

/* Private includes ----------------------------------------------------------*/
/* USER CODE BEGIN Includes */
#include "floatsat_init.h"

/* USER CODE END Includes */

/* Private typedef -----------------------------------------------------------*/
/* USER CODE BEGIN PTD */


/* USER CODE END PTD */

/* Private define ------------------------------------------------------------*/
/* USER CODE BEGIN PD */

/* USER CODE END PD */

/* Private macro -------------------------------------------------------------*/
/* USER CODE BEGIN PM */

/* USER CODE END PM */

/* Private variables ---------------------------------------------------------*/

/* USER CODE BEGIN PV */
static floatsat_callbacks_t callbacks = {0};

/* USER CODE END PV */

/* Private function prototypes -----------------------------------------------*/
void SystemClock_Config(void);
void MX_FREERTOS_Init(void);
/* USER CODE BEGIN PFP */


/* USER CODE END PFP */

/* Private user code ---------------------------------------------------------*/
/* USER CODE BEGIN 0 */


/* USER CODE END 0 */

/**
  * @brief  The application entry point.
  * @retval int
  */
int main(void)
{

  /* USER CODE BEGIN 1 */


 
  // TODO: Does the MCU have a FPU so we can handle floating point thru hardware? 
  // Is it enabled?

  /* USER CODE END 1 */
  /* MCU Configuration--------------------------------------------------------*/

  /* Reset of all peripherals, Initializes the Flash interface and the Systick. */
  HAL_Init();

  /* USER CODE BEGIN Init */

  /* USER CODE END Init */

  /* Configure the system clock */
  SystemClock_Config();

  /* USER CODE BEGIN SysInit */

  /* USER CODE END SysInit */

  /* Initialize all configured peripherals */
  MX_GPIO_Init();
  MX_DMA_Init();
  MX_I2C1_Init();
  MX_TIM1_Init();
  MX_TIM3_Init();
  MX_TIM2_Init();
  MX_TIM12_Init();
  MX_RTC_Init();
  MX_I2C2_Init();
  MX_USART2_UART_Init();
  MX_USART1_UART_Init();
  /* USER CODE BEGIN 2 */

  // From Percepio View 
  xTraceInitialize();

  floatsat_periph_t peripherals = {
    .imu_i2c                  =   &IMU_I2C,
    .light_sensor_i2c         =   {

      {
        .periph       = &LIGHT_SENSOR_I2C,
        .gpio_port    = I2C2_SDA_GPIO_Port,
        .scl_pin_mask = I2C2_SCL_Pin,
        .sda_pin_mask = I2C2_SDA_Pin,
        .init_fn      = MX_I2C2_Init
      },
      {
        .periph       = &LIGHT_SENSOR_I2C,
        .gpio_port    = I2C2_SDA_GPIO_Port,
        .scl_pin_mask = I2C2_SCL_Pin,
        .sda_pin_mask = I2C2_SDA_Pin,
        .init_fn      = MX_I2C2_Init
      },
    },
      
    .main_uart                =   &AUX_UART,
    .motor_pwm_timer          =   &MOTOR_PWM_TIM,
    .encoder_timer            =   &MOTOR_ENCODER_TIM,
    .encoder_sampling_timer   =   &ENCODER_SAMPLER_TIM,
    .microsec_timer           =   &MICROSEC_TIMER,
    .rtc                      =   &RTC_HANDLE,

    .esp_en_port              =   ESP_EN_GPIO_Port,
    .esp_en_pin               =   ESP_EN_Pin,

    .status_leds = 
    {
      .led_red = {
        .gpio_num = LED_RED_Pin,
        .port     = LED_RED_GPIO_Port
      },
      .led_green = {
        .gpio_num = LED_GREEN_Pin,
        .port     = LED_GREEN_GPIO_Port
      }
    },

    .i2c_init_fn              =   MX_I2C1_Init,
    .i2c_sda_pins             =   {I2C1_SDA_Pin,I2C2_SDA_Pin,0},
    .i2c_scl_pins             =   {I2C1_SCL_Pin,I2C2_SCL_Pin,0},
    .i2c_gpio                 =   I2C1_SDA_GPIO_Port
  };

  const mx_user_constants_t user_constants = {
    .encoder_sampling_period_ms = ENCODER_SAMPLE_PERIOD_MS,
  };

  floatsat_err_t ret = FloatSat_Init(&peripherals, &user_constants, &callbacks);
  (void)ret;

  /* USER CODE END 2 */

  /* Init scheduler */
  osKernelInitialize();  /* Call init function for freertos objects (in cmsis_os2.c) */
  MX_FREERTOS_Init();

  /* Start scheduler */
  osKernelStart();

  /* We should never get here as control is now taken by the scheduler */

  /* Infinite loop */
  /* USER CODE BEGIN WHILE */

  /*
   * Bucle de seguridad.
   *
   * No debería ejecutarse durante el funcionamiento normal porque
   * el control debería permanecer en FreeRTOS.
   */
  while (1)
  {
    /* USER CODE END WHILE */

    /* USER CODE BEGIN 3 */

  }

  /* USER CODE END 3 */
}

/**
  * @brief System Clock Configuration
  * @retval None
  */
void SystemClock_Config(void)
{
  RCC_OscInitTypeDef RCC_OscInitStruct = {0};
  RCC_ClkInitTypeDef RCC_ClkInitStruct = {0};

  /** Configure the main internal regulator output voltage
  */
  __HAL_RCC_PWR_CLK_ENABLE();
  __HAL_PWR_VOLTAGESCALING_CONFIG(PWR_REGULATOR_VOLTAGE_SCALE1);

  /** Initializes the RCC Oscillators according to the specified parameters
  * in the RCC_OscInitTypeDef structure.
  */
  RCC_OscInitStruct.OscillatorType = RCC_OSCILLATORTYPE_LSI|RCC_OSCILLATORTYPE_HSE;
  RCC_OscInitStruct.HSEState = RCC_HSE_BYPASS;
  RCC_OscInitStruct.LSIState = RCC_LSI_ON;
  RCC_OscInitStruct.PLL.PLLState = RCC_PLL_ON;
  RCC_OscInitStruct.PLL.PLLSource = RCC_PLLSOURCE_HSE;
  RCC_OscInitStruct.PLL.PLLM = 8;
  RCC_OscInitStruct.PLL.PLLN = 336;
  RCC_OscInitStruct.PLL.PLLP = RCC_PLLP_DIV2;
  RCC_OscInitStruct.PLL.PLLQ = 7;
  if (HAL_RCC_OscConfig(&RCC_OscInitStruct) != HAL_OK)
  {
    Error_Handler();
  }

  /** Initializes the CPU, AHB and APB buses clocks
  */
  RCC_ClkInitStruct.ClockType = RCC_CLOCKTYPE_HCLK|RCC_CLOCKTYPE_SYSCLK
                              |RCC_CLOCKTYPE_PCLK1|RCC_CLOCKTYPE_PCLK2;
  RCC_ClkInitStruct.SYSCLKSource = RCC_SYSCLKSOURCE_PLLCLK;
  RCC_ClkInitStruct.AHBCLKDivider = RCC_SYSCLK_DIV1;
  RCC_ClkInitStruct.APB1CLKDivider = RCC_HCLK_DIV4;
  RCC_ClkInitStruct.APB2CLKDivider = RCC_HCLK_DIV2;

  if (HAL_RCC_ClockConfig(&RCC_ClkInitStruct, FLASH_LATENCY_5) != HAL_OK)
  {
    Error_Handler();
  }
}

/* USER CODE BEGIN 4 */

/* USER CODE END 4 */

/**
  * @brief  Period elapsed callback in non blocking mode
  * @note   This function is called  when TIM6 interrupt took place, inside
  * HAL_TIM_IRQHandler(). It makes a direct call to HAL_IncTick() to increment
  * a global variable "uwTick" used as application time base.
  * @param  htim : TIM handle
  * @retval None
  */
void HAL_TIM_PeriodElapsedCallback(TIM_HandleTypeDef *htim)
{
  /* USER CODE BEGIN Callback 0 */
  /* USER CODE END Callback 0 */
  if (htim->Instance == TIM6)
  {
    HAL_IncTick();
  }
  /* USER CODE BEGIN Callback 1 */
//  if (htim->Instance == TIM6)
//  {
//      count++;
//      us = Util_GetTimeUs();
//      delta_sum = us - prev_us;
//      prev_us = us;
//  }


  if(htim == &MICROSEC_TIMER){
    Util_IncTimeUsOverflow();
  }

  if(htim == &ENCODER_SAMPLER_TIM && callbacks.encoder_sample_cb){
    callbacks.encoder_sample_cb(htim);
  }


  /* USER CODE END Callback 1 */
}

/**
  * @brief  This function is executed in case of error occurrence.
  * @retval None
  */
void Error_Handler(void)
{
  /* USER CODE BEGIN Error_Handler_Debug */

  __disable_irq();

  while (1)
  {

  }

  /* USER CODE END Error_Handler_Debug */
}
#ifdef USE_FULL_ASSERT
/**
  * @brief  Reports the name of the source file and the source line number
  *         where the assert_param error has occurred.
  * @param  file: pointer to the source file name
  * @param  line: assert_param error line source number
  * @retval None
  */
void assert_failed(uint8_t *file, uint32_t line)
{
  /* USER CODE BEGIN 6 */

  /* USER CODE END 6 */
}
#endif /* USE_FULL_ASSERT */
