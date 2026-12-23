/*
 * Configuración global y constantes de protocolo/operación de FloatSat Ground Station.
 * Responsabilidad: Centralizar constantes de red, protocolo binario, ganancias, gating y misiones.
 * Depende de: Ningún módulo previo; inicializa el namespace global window.FloatSat.
 * Expone: window.FloatSat.Config.
 */
(function (root) {
  'use strict';

  // IDs de comando (Shared/fs_commands.h)
  const CMD_IDS = {
    CONTROL_INFO: 0x10,
    CONTROL_MODIFY: 0x11,
    MISSION_INFO: 0x20,
    MISSION_SET: 0x21,
    PHOTO_INFO: 0x30,
    PHOTO_ADD: 0x31,
    PHOTO_EDIT: 0x32,
    PHOTO_REMOVE: 0x33,
    PHOTO_RESET: 0x34,
    PHOTO_TAKE: 0x35,
    IMU_READ: 0x40,
    IMU_CALIBRATE: 0x41,
    MOTOR_PWM_SET: 0x50,
    SYSCTL: 0x60
  };

  // Misiones (Shared/fs_commands.h)
  const MISSION_ID = {
    PLAYGROUND: 0,
    SUNCHASER: 1,
    PHOTO: 2
  };

  const Config = {
    // Enlace WebSocket: la ESP32 solo registra /ws (ESP32/components/websocket_module/websocket_module.c)
    DEFAULT_HOST: '192.168.4.1',
    DEFAULT_IP_HINT: '192.168.4.1',
    WS_PATH: '/ws',
    RECONNECT_DELAY_MS: 1000,
    RECONNECT_MAX_DELAY_MS: 10000,
    HANDSHAKE_RETRY_MS: 1000,
    STORAGE_KEY_HOST: 'floatsat_ws_host',

    // Tasa, ventana de gráfica y watchdog (CubeIDE/App/Inc/floatsat_control.h, floatsat_core_types.h)
    CONTROL_PERIOD_MS: 10,
    TELEMETRY_PERIOD_MS: 10, // Firmware cargado: FAST acompaña el lazo de control a 100 Hz
    SLOW_TELEMETRY_PERIOD_MS: 100, // CORE_SLOW_TELEEMTRY_PERIOD_MS
    MISSION_CHANGE_TIMEOUT_MS: 3000, // 15 periodos lentos para confirmar cambio en slow.current_mission
    CHART_WINDOW_MS: 60000, // 60 s de ventana de gráfica
    TELEMETRY_WATCHDOG_MS: 500, // Sin FAST/EXTENDED en 500 ms -> SIN TELEMETRÍA
    LINK_STALE_WARNING_MS: 1500, // Avisar de silencio de paquetes sin cerrar un WebSocket abierto
    PACKET_LOSS_GAP_FACTOR: 1.5, // REQ4.2: hueco > 1.5x TELEMETRY_PERIOD_MS cuenta pérdida

    // Tipos de paquete (Shared/fs_packets.h y Python_terminal/floatsat_term/protocol.py)
    PACKET_TYPE: {
      FAST: 0,
      EXTENDED: 1,
      INFO_HEADER: 2,
      INFO_CHUNK: 3,
      DEBUG: 4,
      CMD: 5,
      CAMERA_HEADER: 6,
      CAMERA_CHUNK: 7
    },

    DEBUG_ID: {
      NONE: 0,
      IMU: 1,
      CONTROL: 2,
      RTC: 3,
      LIGHT: 4
    },

    MISSION_ID: MISSION_ID,
    CMD_IDS: CMD_IDS,

    // Tabla de comandos permitidos por misión copiada de allowed_mission_cmds (CubeIDE/App/Src/floatsat_utils.c)
    ALLOWED_MISSION_CMDS: {
      [MISSION_ID.PLAYGROUND]: [
        CMD_IDS.CONTROL_INFO, CMD_IDS.CONTROL_MODIFY,
        CMD_IDS.MISSION_INFO, CMD_IDS.MISSION_SET,
        CMD_IDS.IMU_READ, CMD_IDS.IMU_CALIBRATE,
        CMD_IDS.MOTOR_PWM_SET, CMD_IDS.SYSCTL
      ],
      [MISSION_ID.SUNCHASER]: [
        CMD_IDS.CONTROL_INFO,
        CMD_IDS.MISSION_INFO, CMD_IDS.MISSION_SET,
        CMD_IDS.IMU_READ, CMD_IDS.SYSCTL
      ],
      [MISSION_ID.PHOTO]: [
        CMD_IDS.PHOTO_INFO, CMD_IDS.PHOTO_ADD, CMD_IDS.PHOTO_EDIT,
        CMD_IDS.PHOTO_REMOVE, CMD_IDS.PHOTO_RESET, CMD_IDS.PHOTO_TAKE,
        CMD_IDS.MISSION_INFO, CMD_IDS.MISSION_SET, CMD_IDS.SYSCTL
      ]
    },

    // Ganancias por defecto y banda recomendada (CubeIDE/App/Src/floatsat_control.c)
    // Valores negativos porque el sentido de giro del volante invierte el signo de control
    CONTROL_DEFAULT_GAINS: {
      k_theta: -0.5,
      k_p: -0.01230458266,
      k_i: -0.00499678814
    },
    GAIN_RANGE_MIN_FACTOR: 0.2,
    GAIN_RANGE_MAX_FACTOR: 5.0,
    ANGLE_MIN_DEG: -180,
    ANGLE_MAX_DEG: 180,
    PHOTO_AMOUNT_MAX: 10, // CMD_MAX_PHOTO_AMOUNT_PER_INSTRUCTION (Shared/fs_commands.h)
    QUICK_PHOTO_DELAY_S: 15, // Debe superar CORE_PHOTO_PREPARATION_TIME_S (10 s, floatsat_core_types.h)
    PHOTO_REFRESH_DELAY_MS: 300, // Pausa antes de photo -i tras photo add / photo reset, para no encadenar comandos
    PHOTO_INFO_TIMEOUT_MS: 3000, // Espera máxima de la tabla de photo -i

    // Estados Sunchaser (CubeIDE/App/Inc/floatsat_core_types.h)
    SUNCHASER_STATE: {
      0: 'SEARCH',
      1: 'ACQUIRE',
      2: 'TRACK',
      3: 'LOST'
    },

    // Marcadores del protocolo (Shared/fs_packets.h, Shared/floatsat_types.h)
    END_MARKER: 0xCAFE,
    CMD_MAGIC: 0xCAFE,

    // Sensores de luz (Shared/floatsat_defs.h, CubeIDE/App/Inc/floatsat_light_sensor.h)
    LIGHT_SENSOR_AMOUNT: 3,
    LIGHT_IDX_LEFT: 0,
    LIGHT_IDX_RIGHT: 2
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.Config = Config;
})(typeof window !== 'undefined' ? window : globalThis);
