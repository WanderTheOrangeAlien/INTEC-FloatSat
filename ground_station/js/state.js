/*
 * Almacén de estado único (Single Source of Truth) de la Ground Station.
 * Responsabilidad: Mantener telemetría real, misión confirmada, ganancias, tasa y pérdida por huecos.
 * Depende de: window.FloatSat.Config, window.FloatSat.Protocol, window.FloatSat.Recorder, window.FloatSat.Camera, window.FloatSat.Link.
 * Expone: window.FloatSat.State.
 */
(function (root) {
  'use strict';

  const Config = root.FloatSat.Config;
  const Protocol = root.FloatSat.Protocol;

  const State = {
    connected: false,
    telemetryAlive: false,
    wsHost: localStorage.getItem(Config.STORAGE_KEY_HOST) || Config.DEFAULT_HOST,

    // Dinámica real desde satélite (Shared/fs_packets.h)
    yaw: 0.0,
    pitch: 0.0,
    roll: 0.0,
    angularVel: 0.0,
    targetYaw: 0.0,
    rwSpeedRevs: 0.0,
    timestamp: 0,
    hasTelemetryTimestamp: false,
    simulatedRwRpm: 0,

    // Misión confirmada exclusivamente por slow.current_mission
    confirmedMission: null,
    missionRequest: null,

    // Ganancias activas recibidas en EXTENDED
    gainsInitialized: false,
    k_theta: null,
    k_p: null,
    k_i: null,

    // Sunchaser (CubeIDE/App/Inc/floatsat_core_types.h)
    sunchaserState: 'SEARCH',
    light_r: 0.0,
    light_l: 0.0,

    // Hora RTC del satélite recibida en EXTENDED (slow.rtc_time)
    rtcTime: null,

    // Reensamblado de mensajes INFO binarios (INFO_HEADER + INFO_CHUNK)
    infoAssembly: null,

    // Métricas de tasa (solo FAST y EXTENDED) y pérdida REQ4.2
    rateCounter: 0,
    telemetryRxCount: 0,
    rxPacketTotal: 0,
    lostPackets: 0,
    lastTelemetryTs: null,
    lastRateCheck: Date.now(),
    currentHz: 0,
    lastPacketTypeLabel: 'Esperando paquete',

    // Limpia el estado de sesión al desconectar o cambiar de enlace
    resetConnectionState: function () {
      this.connected = false;
      this.telemetryAlive = false;
      this.confirmedMission = null;
      this.clearMissionRequest();
      this.gainsInitialized = false;
      this.k_theta = null;
      this.k_p = null;
      this.k_i = null;
      this.rtcTime = null;
      this.infoAssembly = null;
      this.lastTelemetryTs = null;
      this.lostPackets = 0;
      this.telemetryRxCount = 0;
      this.rateCounter = 0;
      this.currentHz = 0;
      this.lastPacketTypeLabel = 'Esperando paquete';
    },

    // Solicita cambio de misión con timeout de confirmación por telemetría lenta
    requestMissionChange: function (targetId, onTimeout, onUpdate) {
      this.clearMissionRequest();
      const req = {
        targetId: targetId,
        timedOut: false,
        timerId: setTimeout(() => {
          if (this.missionRequest === req && this.confirmedMission !== targetId) {
            req.timedOut = true;
            if (onTimeout) onTimeout(targetId);
            if (onUpdate) onUpdate();
          }
        }, Config.MISSION_CHANGE_TIMEOUT_MS)
      };
      this.missionRequest = req;
      if (onUpdate) onUpdate();
    },

    clearMissionRequest: function () {
      if (this.missionRequest && this.missionRequest.timerId) {
        clearTimeout(this.missionRequest.timerId);
      }
      this.missionRequest = null;
    },

    // Calcula pérdida de paquetes por huecos > 1.5x periodo de telemetría (REQ4.2)
    trackPacketLoss: function (tsMs) {
      const expectedPeriodMs = Config.TELEMETRY_PERIOD_MS || 40;
      if (this.lastTelemetryTs !== null) {
        const gap = tsMs - this.lastTelemetryTs;
        if (gap < 0) {
          // Reinicio de timestamp en MCU: no sumar pérdida falsa
          this.lastTelemetryTs = tsMs;
          return;
        }
        if (gap > Config.PACKET_LOSS_GAP_FACTOR * expectedPeriodMs) {
          this.lostPackets += Math.max(0, Math.round(gap / expectedPeriodMs) - 1);
        }
      }
      this.lastTelemetryTs = tsMs;
    },

    // Devuelve el porcentaje de paquetes perdidos respecto al total esperado
    getLossPercent: function () {
      const total = this.telemetryRxCount + this.lostPackets;
      return total > 0 ? (this.lostPackets / total) * 100 : 0;
    },

    // Actualiza campos de estado con un paquete FAST o EXTENDED decodificado
    applyTelemetryPacket: function (pkt, listeners) {
      this.rateCounter++;
      this.telemetryRxCount++;
      this.trackPacketLoss(pkt.timestamp);
      if (root.FloatSat.Link) {
        root.FloatSat.Link.notifyTelemetryActivity(pkt.type === 'FAST');
      }

      this.timestamp = pkt.timestamp;
      this.hasTelemetryTimestamp = true;
      // Usar yaw calculado desde vector de orientación (atan2(y, x) * 180/pi)
      this.yaw = pkt.yaw;
      const zClamped = Math.max(-1, Math.min(1, pkt.orientation.z));
      this.pitch = Math.asin(zClamped) * (180 / Math.PI);
      this.roll = 0.0;
      this.angularVel = pkt.angular_vel;
      this.targetYaw = pkt.theta_ref;
      this.rwSpeedRevs = pkt.rw_speed;
      this.simulatedRwRpm = Math.round(this.rwSpeedRevs * 60);

      if (pkt.type === 'EXTENDED') {
        const slow = pkt.slow;
        this.confirmedMission = slow.current_mission;
        if (this.missionRequest && this.missionRequest.targetId === slow.current_mission) {
          this.clearMissionRequest();
        }

        const isFirstExtended = !this.gainsInitialized;
        this.k_theta = slow.control_params.k_theta;
        this.k_p = slow.control_params.k_p;
        this.k_i = slow.control_params.k_i;
        this.gainsInitialized = true;

        this.sunchaserState = Config.SUNCHASER_STATE[slow.sunchaser_state] || 'UNKNOWN';
        this.light_r = slow.light_r;
        this.light_l = slow.light_l;
        this.rtcTime = slow.rtc_time;

        if (isFirstExtended && listeners && listeners.onFirstExtended) {
          listeners.onFirstExtended(slow);
        }
      }

      this.lastPacketTypeLabel = pkt.type === 'FAST' ? 'Fast TLM' : 'Ext TLM';
    },

    // Procesa un paquete ya decodificado por PacketStreamBuffer o parseFloatSatPacket
    handleDecodedPacket: function (pkt, listeners) {
      this.rxPacketTotal++;

      if (pkt.type === 'FAST' || pkt.type === 'EXTENDED') {
        this.applyTelemetryPacket(pkt, listeners);
        if (root.FloatSat.Recorder) {
          root.FloatSat.Recorder.pushSample(pkt);
        }
        if (listeners && listeners.onTelemetry) listeners.onTelemetry(pkt);
      } else if (pkt.type === 'CAMERA_HEADER') {
        if (root.FloatSat.Camera) root.FloatSat.Camera.onHeader(pkt);
      } else if (pkt.type === 'CAMERA_CHUNK') {
        if (root.FloatSat.Camera) root.FloatSat.Camera.onChunk(pkt);
      } else if (pkt.type === 'DEBUG') {
        if (listeners && listeners.onDebug) listeners.onDebug(pkt);
      } else if (pkt.type === 'INFO_HEADER') {
        this.infoAssembly = {
          nchunks: pkt.nchunks,
          lastChunkSize: pkt.last_chunk_size === 0 ? 32 : pkt.last_chunk_size,
          chunks: {}
        };
      } else if (pkt.type === 'INFO_CHUNK') {
        if (!this.infoAssembly || this.infoAssembly.nchunks === 0) return;
        this.infoAssembly.chunks[pkt.chunk_number] = pkt.data;
        const count = Object.keys(this.infoAssembly.chunks).length;
        if (count >= this.infoAssembly.nchunks) {
          const n = this.infoAssembly.nchunks;
          const parts = [];
          let totalLen = 0;
          for (let i = 0; i < n; i++) {
            const c = this.infoAssembly.chunks[i];
            if (!c) {
              this.infoAssembly = null;
              return;
            }
            const sliceLen = (i === n - 1) ? Math.min(32, this.infoAssembly.lastChunkSize) : 32;
            const part = c.subarray(0, sliceLen);
            parts.push(part);
            totalLen += part.length;
          }
          const joined = new Uint8Array(totalLen);
          let off = 0;
          for (let i = 0; i < parts.length; i++) {
            joined.set(parts[i], off);
            off += parts[i].length;
          }
          this.infoAssembly = null;
          const decoded = new TextDecoder().decode(joined);
          if (listeners && listeners.onInfoText) listeners.onInfoText(decoded);
        }
      } else if (pkt.type === 'CMD') {
        if (listeners && listeners.onCmd) listeners.onCmd(pkt);
      }
    },

    // Decodifica un ArrayBuffer unitario (compatible con pruebas y llamadas directas)
    handleBinaryBuffer: function (arrayBuffer, listeners) {
      try {
        const view = new DataView(arrayBuffer);
        const pkt = Protocol.parseFloatSatPacket(view);
        this.handleDecodedPacket(pkt, listeners);
      } catch (err) {
        if (listeners && listeners.onLog) {
          listeners.onLog('WARN', `Error decodificando paquete (${arrayBuffer.byteLength} B): ${err.message}`);
        }
      }
    },

    // Recalcula la tasa de telemetría (solo FAST y EXTENDED) cada ventana periódica
    sampleRateHz: function () {
      const now = Date.now();
      const elapsedSec = (now - this.lastRateCheck) / 1000;
      if (elapsedSec > 0) {
        this.currentHz = Math.round(this.rateCounter / elapsedSec);
        this.rateCounter = 0;
        this.lastRateCheck = now;
      }
      return this.currentHz;
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.State = State;
})(window);
