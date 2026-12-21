/*
 * Cliente WebSocket, cola de recepción y watchdog de telemetría.
 * Responsabilidad: Gestionar conexión segura, envío, recepción y detección de silencio de telemetría sin DOM.
 * Depende de: window.FloatSat.Config, window.FloatSat.Protocol.
 * Expone: window.FloatSat.Link.
 */
(function (root) {
  'use strict';

  const Config = root.FloatSat.Config;
  const Protocol = root.FloatSat.Protocol;

  const Link = {
    ws: null,
    currentHost: null,
    reconnectTimer: null,
    handshakeTimer: null,
    watchdogTimer: null,
    reconnectAttempt: 0,
    lastTelemetryWallMs: 0,
    lastAnyPacketWallMs: 0,
    linkSilenceWarned: false,
    telemetryAlive: false,
    bridgeConfirmed: false,
    streamBuffer: new Protocol.PacketStreamBuffer(),
    handlers: {
      onConnecting: null,
      onOpen: null,
      onClose: null,
      onPacket: null,
      onBinary: null,
      onText: null,
      onTelemetryStateChange: null,
      onLog: null
    },

    // Configura los callbacks de enlace antes de iniciar la conexión
    configure: function (callbacks) {
      Object.assign(this.handlers, callbacks || {});
    },

    // Construye ws://<host>/ws si el usuario omitió esquema o ruta (ESP32 solo registra /ws)
    buildUri: function (rawHost) {
      const cleaned = String(rawHost || Config.DEFAULT_HOST).trim();
      const withScheme = /^wss?:\/\//i.test(cleaned) ? cleaned : `ws://${cleaned}`;
      try {
        const parsed = new URL(withScheme);
        if (!parsed.pathname || parsed.pathname === '/') {
          parsed.pathname = Config.WS_PATH;
        }
        return parsed.toString();
      } catch (e) {
        return withScheme.includes('/ws') ? withScheme : `${withScheme.replace(/\/+$/, '')}${Config.WS_PATH}`;
      }
    },

    // Notifica al watchdog que llegó un paquete FAST o EXTENDED válido
    notifyTelemetryActivity: function (isHighRateOrBridge) {
      const now = Date.now();
      this.lastTelemetryWallMs = now;
      this.lastAnyPacketWallMs = now;
      this.linkSilenceWarned = false;
      this.reconnectAttempt = 0;
      if (isHighRateOrBridge && !this.bridgeConfirmed) {
        this.bridgeConfirmed = true;
        this.stopHandshakeRetry();
      }
      if (!this.telemetryAlive) {
        this.telemetryAlive = true;
        if (this.handlers.onTelemetryStateChange) this.handlers.onTelemetryStateChange(true);
      }
    },

    // Notifica llegada de cualquier paquete/texto válido para resetear el watchdog de enlace
    notifyPacketActivity: function (confirmsBridge) {
      this.lastAnyPacketWallMs = Date.now();
      this.linkSilenceWarned = false;
      this.reconnectAttempt = 0;
      if (confirmsBridge && !this.bridgeConfirmed) {
        this.bridgeConfirmed = true;
        this.stopHandshakeRetry();
      }
    },

    // Envía handshake on_bridge_active y reintenta periódicamente mientras no se confirme telemetría activa
    startHandshakeRetry: function () {
      this.stopHandshakeRetry();
      const cmd = 'sys --invoke-cb on_bridge_active';
      this.sendCommand(cmd);
      this.handshakeTimer = setInterval(() => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
          this.stopHandshakeRetry();
          return;
        }
        if (this.bridgeConfirmed) {
          this.stopHandshakeRetry();
          return;
        }
        this.sendCommand(cmd);
      }, Config.HANDSHAKE_RETRY_MS || 1000);
    },

    stopHandshakeRetry: function () {
      if (this.handshakeTimer) {
        clearInterval(this.handshakeTimer);
        this.handshakeTimer = null;
      }
    },

    // Inicia el chequeo periódico del watchdog:
    // - >500 ms sin FAST/EXTENDED -> marca SIN TELEMETRÍA
    // - >1500 ms sin paquetes válidos -> avisa, pero mantiene abierto el WebSocket
    startWatchdog: function () {
      this.stopWatchdog();
      this.watchdogTimer = setInterval(() => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const now = Date.now();
        const tlmStale = (now - this.lastTelemetryWallMs) > Config.TELEMETRY_WATCHDOG_MS;
        if (tlmStale && this.telemetryAlive) {
          this.telemetryAlive = false;
          if (this.handlers.onTelemetryStateChange) this.handlers.onTelemetryStateChange(false);
        }

        const linkStaleMs = now - this.lastAnyPacketWallMs;
        const warningMs = Config.LINK_STALE_WARNING_MS || 1500;
        if (linkStaleMs > warningMs && !this.linkSilenceWarned) {
          this.linkSilenceWarned = true;
          if (this.handlers.onLog) {
            this.handlers.onLog('WARN', `Watchdog: ${linkStaleMs} ms sin paquetes válidos; mantengo abierto el WebSocket.`);
          }
        }
      }, 200);
    },

    // Detiene el watchdog y timers asociados al cerrar la conexión
    stopWatchdog: function () {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
      this.stopHandshakeRetry();
      this.telemetryAlive = false;
      this.bridgeConfirmed = false;
      this.linkSilenceWarned = false;
    },

    // Programa reconexión con backoff exponencial acotado
    scheduleReconnect: function (host) {
      clearTimeout(this.reconnectTimer);
      const base = Config.RECONNECT_DELAY_MS || 1000;
      const maxDelay = Config.RECONNECT_MAX_DELAY_MS || 10000;
      const delay = Math.min(maxDelay, base * Math.pow(2, Math.min(this.reconnectAttempt, 4)));
      this.reconnectAttempt++;
      if (this.handlers.onLog) {
        this.handlers.onLog('LINK', `Reconexión automática en ${(delay / 1000).toFixed(1)} s (intento #${this.reconnectAttempt})...`);
      }
      this.reconnectTimer = setTimeout(() => this.connect(host), delay);
    },

    // Desconecta el socket actual anulando callbacks viejos para evitar cierres duplicados
    closeActiveSocket: function () {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.stopWatchdog();
      if (this.ws) {
        const old = this.ws;
        this.ws = null;
        old.onopen = null;
        old.onmessage = null;
        old.onerror = null;
        old.onclose = null;
        try { old.close(); } catch (e) {}
      }
      this.streamBuffer.reset();
    },

    // Abre la conexión WebSocket descartando eventos de sockets anteriores
    connect: function (host) {
      this.closeActiveSocket();
      this.currentHost = host || Config.DEFAULT_HOST;

      const uri = this.buildUri(this.currentHost);
      if (this.handlers.onConnecting) this.handlers.onConnecting(uri, this.currentHost);
      if (this.handlers.onLog) this.handlers.onLog('LINK', `Conectando a WebSocket ${uri}...`);

      try {
        const ws = new WebSocket(uri);
        ws.binaryType = 'arraybuffer';
        this.ws = ws;

        ws.onopen = () => {
          if (this.ws !== ws) return;
          const now = Date.now();
          this.lastTelemetryWallMs = now;
          this.lastAnyPacketWallMs = now;
          this.telemetryAlive = false;
          this.bridgeConfirmed = false;
          this.linkSilenceWarned = false;
          this.reconnectAttempt = 0;
          this.streamBuffer.reset();
          this.startWatchdog();
          if (this.handlers.onOpen) this.handlers.onOpen(uri);
          this.startHandshakeRetry();
        };

        ws.onmessage = (evt) => {
          if (this.ws !== ws) return;
          if (evt.data instanceof ArrayBuffer) {
            this.streamBuffer.push(evt.data);
            this.streamBuffer.drain(
              (pkt) => {
                const confirmsBridge = pkt.type === 'FAST' || pkt.type === 'DEBUG' || pkt.type === 'INFO_HEADER' || pkt.type === 'INFO_CHUNK' || pkt.type === 'CMD';
                this.notifyPacketActivity(confirmsBridge);
                if (this.handlers.onPacket) this.handlers.onPacket(pkt);
              },
              (errMsg) => {
                if (this.handlers.onLog) this.handlers.onLog('WARN', errMsg);
              }
            );
            if (this.handlers.onBinary) this.handlers.onBinary(evt.data);
          } else {
            this.notifyPacketActivity(true);
            if (this.handlers.onText) this.handlers.onText(String(evt.data));
          }
        };

        ws.onerror = () => {};

        ws.onclose = () => {
          if (this.ws !== ws) return;
          const targetHost = this.currentHost;
          this.ws = null;
          this.stopWatchdog();
          if (this.handlers.onClose) this.handlers.onClose();
          this.scheduleReconnect(targetHost);
        };
      } catch (err) {
        if (this.handlers.onLog) this.handlers.onLog('WARN', `Fallo al abrir WebSocket: ${err.message}`);
        this.scheduleReconnect(this.currentHost);
      }
    },

    // Reconexión manual inmediata (resetea backoff)
    reconnectNow: function (host) {
      this.reconnectAttempt = 0;
      this.connect(host || this.currentHost || Config.DEFAULT_HOST);
    },

    // Codifica y envía un comando de texto binario si el socket actual está abierto
    sendCommand: function (text) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        if (this.handlers.onLog) this.handlers.onLog('WARN', `No conectado: Imposible enviar "${text}"`);
        return false;
      }
      this.ws.send(Protocol.encodeFloatSatCommand(text));
      if (this.handlers.onLog) this.handlers.onLog('CMD', `Enviado: ${text}`);
      return true;
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.Link = Link;
})(window);
