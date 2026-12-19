/*
 * Constructores de comandos y validaciones de parámetros del protocolo FloatSat.
 * Responsabilidad: Validar gating por misión, validar rangos y enviar comandos sin manipular el DOM.
 * Depende de: window.FloatSat.Config, window.FloatSat.Link.
 * Expone: window.FloatSat.Commands.
 */
(function (root) {
  'use strict';

  const Config = root.FloatSat.Config;

  // Formatea fecha/hora local como "MM/dd/yy hh:mm:ss" para Time_ParseTimeDateString (CubeIDE/App/Src/floatsat_time.c)
  function formatRtcDatetime(date) {
    const pad = function (n) { return String(n).padStart(2, '0'); };
    const mm = pad(date.getMonth() + 1);
    const dd = pad(date.getDate());
    const yy = String(date.getFullYear()).slice(-2);
    const hh = pad(date.getHours());
    const min = pad(date.getMinutes());
    const ss = pad(date.getSeconds());
    return `${mm}/${dd}/${yy} ${hh}:${min}:${ss}`;
  }

  const Commands = {
    // Verifica si un cmdId está permitido en la misión confirmada según allowed_mission_cmds (floatsat_utils.c)
    isAllowedInMission: function (missionId, cmdId) {
      if (missionId === null || missionId === undefined) return false;
      const list = Config.ALLOWED_MISSION_CMDS[missionId];
      return Array.isArray(list) && list.indexOf(cmdId) !== -1;
    },

    // Valida si una terna de ganancias está dentro de [0.2x, 5x] de la magnitud por defecto con signo negativo
    checkRecommendedGains: function (kTheta, kP, kI) {
      const defs = Config.CONTROL_DEFAULT_GAINS;
      const minF = Config.GAIN_RANGE_MIN_FACTOR;
      const maxF = Config.GAIN_RANGE_MAX_FACTOR;
      const entries = [
        { name: 'k_θ', val: kTheta, def: defs.k_theta },
        { name: 'k_p', val: kP, def: defs.k_p },
        { name: 'k_i', val: kI, def: defs.k_i }
      ];
      const warnings = [];
      entries.forEach(function (item) {
        const expectedSign = item.def < 0 ? -1 : 1;
        const absVal = Math.abs(item.val);
        const absDef = Math.abs(item.def);
        if (item.val === 0 || (item.val < 0 ? -1 : 1) !== expectedSign) {
          warnings.push(`${item.name}=${item.val} tiene signo opuesto o nulo (esperado ${item.def < 0 ? 'negativo' : 'positivo'})`);
        } else if (absVal < absDef * minF || absVal > absDef * maxF) {
          warnings.push(`${item.name}=${item.val} fuera de rango recomendado [${(item.def * minF).toPrecision(3)}, ${(item.def * maxF).toPrecision(3)}]`);
        }
      });
      return warnings;
    },

    // Envía la hora del PC al RTC del STM32 tras conectar
    syncRtcNow: function (onLog) {
      const rtcStr = formatRtcDatetime(new Date());
      const ok = root.FloatSat.Link.sendCommand(`sys --set-rtc="${rtcStr}"`);
      if (ok && onLog) onLog('SYS', `Reloj RTC sincronizado: ${rtcStr}`);
      return ok;
    },

    // Envía cambio de misión (CubeIDE/App/Src/telecommand_parser.c)
    setMission: function (missionId) {
      return root.FloatSat.Link.sendCommand(`mission ${missionId}`);
    },

    // Habilita o deshabilita el lazo de control (CMD_ID_CONTROL_MODIFY)
    enableControl: function () {
      return root.FloatSat.Link.sendCommand('control -e');
    },

    disableControl: function () {
      return root.FloatSat.Link.sendCommand('control -d');
    },

    // Envía consigna angular en grados (-180, 180]
    setTargetAngle: function (angleDeg) {
      if (!(angleDeg > Config.ANGLE_MIN_DEG && angleDeg <= Config.ANGLE_MAX_DEG)) {
        return false;
      }
      return root.FloatSat.Link.sendCommand(`control -a ${Number(angleDeg).toFixed(1)}`);
    },

    // Envía ganancias en orden k_theta,k_p,k_i (telecommand_parser.c líneas 390-392)
    setControlParams: function (kTheta, kP, kI) {
      return root.FloatSat.Link.sendCommand(`control -p ${kTheta},${kP},${kI}`);
    },

    // Comandos de M2 (Shared/fs_commands.h)
    resetPhotos: function () {
      return root.FloatSat.Link.sendCommand('photo reset');
    },

    addPhoto: function (angleDeg, timeStr, amount) {
      if (!(angleDeg > Config.ANGLE_MIN_DEG && angleDeg <= Config.ANGLE_MAX_DEG)) {
        return false;
      }
      return root.FloatSat.Link.sendCommand(`photo add -a ${angleDeg} -n ${amount} -t ${timeStr}`);
    },

    activateBridge: function () {
      return root.FloatSat.Link.sendCommand('sys --invoke-cb on_bridge_active');
    },

    resetMcu: function () {
      return root.FloatSat.Link.sendCommand('sys --reset');
    },

    sendRaw: function (rawCliText) {
      const cmd = String(rawCliText || '').trim();
      if (!cmd) return false;
      return root.FloatSat.Link.sendCommand(cmd);
    },

    requestPhotoInfo: function () {
      return root.FloatSat.Link.sendCommand('photo -i');
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.Commands = Commands;
})(window);
