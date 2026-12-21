/*
 * Vista 2: M1 — Búsqueda y Alineación Solar (Sunchaser).
 * Responsabilidad: Activar misión M1, aplicar gating y renderizar sensores ópticos y estado Sunchaser.
 * Depende de: window.FloatSat.Config, window.FloatSat.State, window.FloatSat.Commands, window.FloatSat.UI.Common.
 * Expone: window.FloatSat.UI.M1.
 */
(function (root) {
  'use strict';

  const Config = root.FloatSat.Config;

  const ViewM1 = {
    // Actualiza botón de activación e indicador según slow.current_mission confirmada
    applyGating: function () {
      const State = root.FloatSat.State;
      const allowMissionSet = State.connected && (State.confirmedMission === null || root.FloatSat.Commands.isAllowedInMission(State.confirmedMission, Config.CMD_IDS.MISSION_SET));
      const isM1 = State.confirmedMission === Config.MISSION_ID.SUNCHASER;

      document.getElementById('btn-init-mission-m1').disabled = !allowMissionSet || isM1;
      const statusText = document.getElementById('m1-status-text');
      const statusDot = document.getElementById('m1-status-dot');
      if (isM1) {
        statusText.textContent = State.sunchaserState;
        statusText.className = 'text-amber uppercase font-bold';
        statusDot.style.background = '#f59e0b';
      } else {
        statusText.textContent = State.confirmedMission === null ? 'SIN CONFIRMAR' : `INACTIVA (M${State.confirmedMission})`;
        statusText.className = 'text-outline uppercase font-bold';
        statusDot.style.background = 'var(--outline)';
      }
    },

    // Actualiza barras de luz, orientación y estado Sunchaser en M1
    render: function () {
      const State = root.FloatSat.State;
      const wzStr = `${State.angularVel >= 0 ? '+' : ''}${State.angularVel.toFixed(2)} °/s`;

      document.getElementById('m1-yaw-display').textContent = `${State.yaw >= 0 ? '+' : ''}${State.yaw.toFixed(1)}`;
      document.getElementById('m1-wz-display').textContent = wzStr;
      document.getElementById('m1-fsm-state-display').textContent = State.sunchaserState;

      if (State.light_l > 0 || State.light_r > 0) {
        this.renderLightValues(State.light_l, State.light_r);
      }
    },

    // Renderiza lecturas del paquete DEBUG_PACKET_ID_LIGHT
    renderDebugLight: function (pkt) {
      this.renderLightValues(pkt.readings[Config.LIGHT_IDX_LEFT], pkt.readings[Config.LIGHT_IDX_RIGHT]);
    },

    // Actualiza texto y barras de los sensores izquierdo y derecho
    renderLightValues: function (leftVal, rightVal) {
      document.getElementById('m1-lux-val-1').textContent = `${leftVal.toFixed(1)} Lux`;
      document.getElementById('m1-lux-val-2').textContent = `${rightVal.toFixed(1)} Lux`;
      document.getElementById('m1-bar-1').style.width = `${Math.min(100, (leftVal / 500) * 100)}%`;
      document.getElementById('m1-bar-2').style.width = `${Math.min(100, (rightVal / 500) * 100)}%`;
    },

    // Enlaza los controles de la vista M1
    bind: function () {
      document.getElementById('btn-init-mission-m1').addEventListener('click', function () {
        root.FloatSat.UI.Common.requestMission(Config.MISSION_ID.SUNCHASER);
      });
      this.applyGating();
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.UI = root.FloatSat.UI || {};
  root.FloatSat.UI.M1 = ViewM1;
})(window);
