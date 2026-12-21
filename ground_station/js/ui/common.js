/*
 * Utilidades compartidas de UI: navegación, log de eventos, logs del firmware, toasts y gating.
 * Responsabilidad: Gestionar header, sidebar, navegación, modal IP, misiones confirmadas y toasts.
 * Depende de: window.FloatSat.Config, window.FloatSat.State, window.FloatSat.Link, window.FloatSat.Commands.
 * Expone: window.FloatSat.UI.Common.
 */
(function (root) {
  'use strict';

  const Config = root.FloatSat.Config;

  const MISSION_NAMES = {
    [Config.MISSION_ID.PLAYGROUND]: { label: 'M0 — PLAYGROUND', cls: 'font-mono font-bold text-primary' },
    [Config.MISSION_ID.SUNCHASER]: { label: 'M1 — BÚSQUEDA DE SOL', cls: 'font-mono font-bold text-amber' },
    [Config.MISSION_ID.PHOTO]: { label: 'M2 — SECUENCIA & FOTOS', cls: 'font-mono font-bold text-tertiary' }
  };

  // Clasifica una línea de texto del firmware según códigos ANSI de CubeIDE/App/Inc/floatsat_log.h
  function classifyFirmwareLine(rawLine) {
    let level = 'INFO';
    if (rawLine.includes('\x1b[0;31m') || rawLine.includes('[0;31m')) {
      level = 'ERROR';
    } else if (rawLine.includes('\x1b[0;33m') || rawLine.includes('[0;33m')) {
      level = 'WARN';
    } else if (rawLine.includes('\x1b[0;32m') || rawLine.includes('[0;32m')) {
      level = 'INFO';
    } else if (/^\x1b\[0m/.test(rawLine)) {
      level = 'DEBUG';
    }

    const clean = rawLine.replace(/\x1b\[[0-9;]*m/g, '').replace(/[\x00\x03]/g, '').trim();
    if (level === 'INFO' && /\b(Error:|CRITICAL)\b/i.test(clean)) level = 'ERROR';
    else if (level === 'INFO' && /\bWarning:/i.test(clean)) level = 'WARN';
    return { level: level, text: clean };
  }

  const Common = {
    pendingLogs: [],
    pendingToasts: [],
    cliHistory: [],
    cliHistoryIdx: -1,

    // Cambia la vista activa y marca el botón lateral correspondiente
    showView: function (viewId, btnEl) {
      document.querySelectorAll('.view-panel').forEach(function (p) { p.classList.add('hidden'); });
      document.querySelectorAll('.nav-link').forEach(function (l) { l.classList.remove('active'); });
      const target = document.getElementById(viewId);
      if (target) target.classList.remove('hidden');
      if (btnEl) btnEl.classList.add('active');
    },

    // Encola una entrada para renderizarse en el próximo requestAnimationFrame (sin mutar DOM en onmessage)
    enqueueLog: function (type, text) {
      const time = new Date().toTimeString().split(' ')[0];
      this.pendingLogs.push({ type: type, text: text, time: time });
      if (this.pendingLogs.length > 160) {
        this.pendingLogs.shift();
      }
    },

    // Inserta una entrada con timestamp en el registro de eventos del panel (en batch desde rAF)
    logEvent: function (type, text) {
      this.enqueueLog(type, text);
    },

    _createLogRow: function (entry) {
      const row = document.createElement('div');
      const type = entry.type;
      const borderClass = type === 'WARN' ? 'border-amber text-amber' :
        (type === 'FAILSAFE' || type === 'ERROR') ? 'border-error text-error' :
        type === 'CMD' ? 'border-primary text-primary' :
        type === 'CAM' ? 'border-tertiary text-tertiary' :
        'border-outline text-on-surface';

      row.className = `rounded bg-surface-lowest border-l-2 ${borderClass} flex items-start gap-2`;
      row.style.padding = '3px 6px';
      const timeSpan = document.createElement('span');
      timeSpan.className = 'text-outline';
      timeSpan.textContent = entry.time;
      const msgSpan = document.createElement('span');
      msgSpan.textContent = entry.text;
      row.appendChild(timeSpan);
      row.appendChild(msgSpan);
      return row;
    },

    // Vuelca logs y toasts pendientes al DOM dentro de requestAnimationFrame
    flushPendingUI: function () {
      if (this.pendingLogs.length > 0) {
        const container = document.getElementById('live-event-log');
        if (container) {
          const frag = document.createDocumentFragment();
          for (let i = this.pendingLogs.length - 1; i >= 0; i--) {
            frag.appendChild(this._createLogRow(this.pendingLogs[i]));
          }
          container.insertBefore(frag, container.firstChild);
          while (container.children.length > 80) {
            container.removeChild(container.lastChild);
          }
        }
        this.pendingLogs.length = 0;
      }

      if (this.pendingToasts.length > 0) {
        const container = document.getElementById('toast-container');
        while (this.pendingToasts.length > 0) {
          const text = this.pendingToasts.shift();
          if (!container) continue;
          const toast = document.createElement('div');
          toast.className = 'toast-item';
          toast.textContent = text;
          container.appendChild(toast);
          setTimeout(function () {
            if (toast.parentNode) toast.parentNode.removeChild(toast);
          }, 5000);
        }
      }
    },

    // Muestra una notificación toast temporal para errores del firmware
    showToast: function (text) {
      this.pendingToasts.push(text);
      if (this.pendingToasts.length > 6) this.pendingToasts.shift();
    },

    // Procesa frames TEXT provenientes de ESP32 (logs STM32 o salida PRINTF) sin mutar el DOM directamente
    queueFirmwareText: function (rawText) {
      const self = this;
      const lines = String(rawText || '').replace(/\x03/g, '\n').split(/\r?\n/);
      lines.forEach(function (line) {
        const parsed = classifyFirmwareLine(line);
        if (!parsed.text) return;
        const logType = parsed.level === 'ERROR' ? 'ERROR' : parsed.level === 'WARN' ? 'WARN' : 'INFO';
        self.enqueueLog(logType, `[FW:${parsed.level}] ${parsed.text}`);

        if (/Telemetry now active/i.test(parsed.text) && root.FloatSat.Link) {
          root.FloatSat.Link.notifyPacketActivity(true);
        }

        const missionMatch = parsed.text.match(/\[CORE\]\s*Mission changed to\s*(\d+)/i);
        if (missionMatch) {
          const newMission = parseInt(missionMatch[1], 10);
          root.FloatSat.State.confirmedMission = newMission;
          root.FloatSat.State.clearMissionRequest();
        }

        if (parsed.level === 'ERROR') {
          self.showToast(`Firmware ERROR: ${parsed.text}`);
        }
      });
    },

    handleFirmwareText: function (rawText) {
      this.queueFirmwareText(rawText);
    },

    // Actualiza la barra superior y el widget lateral según estado del WebSocket
    setLinkStatus: function (status, uri, host) {
      const wsText = document.getElementById('ws-status-text');
      const wsDot = document.getElementById('ws-dot');
      const hudDot = document.getElementById('hud-pulse-dot');
      const streamStatus = document.getElementById('v0-stream-status');
      const sideState = document.getElementById('sidebar-state-text');

      if (uri) document.getElementById('ws-uri-display').textContent = uri;
      if (host) document.getElementById('sidebar-ip-text').textContent = host;

      if (status === 'connecting') {
        wsText.textContent = 'CONECTANDO...';
        wsText.className = 'font-mono font-bold text-amber';
        wsDot.style.background = '#f59e0b';
      } else if (status === 'open') {
        wsText.textContent = 'CONECTADO';
        wsText.className = 'font-mono font-bold text-tertiary';
        wsDot.style.background = 'var(--tertiary)';
        hudDot.style.background = 'var(--tertiary)';
        // A4: al abrir el WS aún no hay telemetría; el watchdog la confirma después
        streamStatus.textContent = 'Esperando telemetría';
        streamStatus.className = 'text-tertiary font-bold';
        sideState.textContent = 'Online';
        sideState.className = 'font-mono text-tertiary font-bold';
      } else {
        wsText.textContent = 'DESCONECTADO';
        wsText.className = 'font-mono font-bold text-error';
        wsDot.style.background = 'var(--error)';
        hudDot.style.background = 'var(--error)';
        streamStatus.textContent = 'Desconectado';
        streamStatus.className = 'text-error';
        sideState.textContent = 'Offline';
        sideState.className = 'font-mono text-outline';
      }
      this.updateMissionUI();
    },

    // Solicita cambio de misión al satélite y espera confirmación por slow.current_mission
    requestMission: function (missionId) {
      const self = this;
      if (!root.FloatSat.Commands.setMission(missionId)) return;
      root.FloatSat.State.requestMissionChange(
        missionId,
        function (timedOutId) {
          self.logEvent('WARN', `Misión M${timedOutId} solicitada pero no confirmada por telemetría lenta.`);
        },
        function () {
          self.updateMissionUI();
        }
      );
      this.updateMissionUI();
    },

    // Abortar misión: envía únicamente `mission 0` (no envía control -d)
    handleAbortMission: function () {
      this.logEvent('WARN', 'Comando de ABORTO enviado (mission 0). Esperando confirmación...');
      this.requestMission(Config.MISSION_ID.PLAYGROUND);
    },

    // Actualiza el badge de misión confirmada, solicitud pendiente y gating de controles (REQ5.5)
    updateMissionUI: function () {
      const State = root.FloatSat.State;
      const m = State.confirmedMission;
      const info = MISSION_NAMES[m];
      const badge = document.getElementById('hdr-confirmed-mission');
      const pendingEl = document.getElementById('hdr-mission-pending');

      if (info) {
        badge.textContent = info.label;
        badge.className = info.cls;
      } else {
        badge.textContent = 'SIN CONFIRMAR';
        badge.className = 'font-mono font-bold text-outline';
      }

      if (State.missionRequest) {
        pendingEl.classList.remove('hidden');
        if (State.missionRequest.timedOut) {
          pendingEl.textContent = `(M${State.missionRequest.targetId} no confirmada)`;
          pendingEl.className = 'font-mono text-error';
        } else {
          pendingEl.textContent = `(Solicitada M${State.missionRequest.targetId}...)`;
          pendingEl.className = 'font-mono text-amber';
        }
      } else {
        pendingEl.classList.add('hidden');
      }

      document.getElementById('nav-dot-m0').classList.toggle('hidden', m !== Config.MISSION_ID.PLAYGROUND);
      document.getElementById('nav-dot-m1').classList.toggle('hidden', m !== Config.MISSION_ID.SUNCHASER);
      document.getElementById('nav-dot-m2').classList.toggle('hidden', m !== Config.MISSION_ID.PHOTO);

      // Aviso CDH-11 en M2: Abortar permanece habilitado pero el firmware puede rechazarlo si está ocupado
      const isM2 = m === Config.MISSION_ID.PHOTO;
      const abortBtn = document.getElementById('btn-abort-mission');
      const cdh11Warn = document.getElementById('m2-abort-cdh11-warn');
      if (abortBtn) {
        abortBtn.disabled = !State.connected;
        abortBtn.title = isM2 ? 'CDH-11: el firmware puede rechazar Abortar en M2 si está moviéndose u ocupado' : 'Enviar mission 0';
      }
      if (cdh11Warn) cdh11Warn.classList.toggle('hidden', !isM2);

      // Controles esenciales de consola y diagnóstico: habilitados siempre que el WebSocket esté abierto
      const wsReady = State.connected;
      ['btn-cli-send', 'cli-cmd-input', 'btn-cli-bridge', 'btn-cli-reset', 'btn-cli-ctl-info', 'btn-cli-mission-info'].forEach(function (id) {
        const el = document.getElementById(id);
        if (el) el.disabled = !wsReady;
      });

      if (root.FloatSat.UI.M0) root.FloatSat.UI.M0.applyGating();
      if (root.FloatSat.UI.M1) root.FloatSat.UI.M1.applyGating();
      if (root.FloatSat.UI.M2) root.FloatSat.UI.M2.applyGating();
    },

    // Abre el modal de configuración de IP/Host
    openIPModal: function () {
      document.getElementById('input-ws-ip').value = root.FloatSat.State.wsHost;
      document.getElementById('modal-ip-config').classList.remove('hidden');
    },

    // Cierra el modal de configuración de IP/Host
    closeIPModal: function () {
      document.getElementById('modal-ip-config').classList.add('hidden');
    },

    // Guarda el host ingresado y reconecta el WebSocket
    applyIPConfig: function () {
      const val = document.getElementById('input-ws-ip').value.trim();
      if (!val) return;
      root.FloatSat.State.wsHost = val;
      localStorage.setItem(Config.STORAGE_KEY_HOST, val);
      this.closeIPModal();
      root.FloatSat.Link.connect(val);
    },

    // Enlaza los manejadores globales sin inline HTML
    bind: function () {
      const self = this;
      document.querySelectorAll('.nav-link[data-view]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          self.showView(btn.getAttribute('data-view'), btn);
        });
      });
      document.getElementById('btn-ws-reconnect').addEventListener('click', function () {
        root.FloatSat.Link.reconnectNow(root.FloatSat.State.wsHost);
      });
      document.getElementById('btn-open-ip-modal').addEventListener('click', function () { self.openIPModal(); });
      document.getElementById('btn-close-ip-modal').addEventListener('click', function () { self.closeIPModal(); });
      document.getElementById('btn-cancel-ip-modal').addEventListener('click', function () { self.closeIPModal(); });
      document.getElementById('btn-apply-ip-modal').addEventListener('click', function () { self.applyIPConfig(); });
      document.getElementById('btn-abort-mission').addEventListener('click', function () { self.handleAbortMission(); });
      document.getElementById('btn-clear-event-log').addEventListener('click', function () {
        document.getElementById('live-event-log').innerHTML = '';
      });

      // Botones rápidos de diagnóstico (nunca bloqueados esperando telemetría previa)
      document.getElementById('btn-cli-bridge').addEventListener('click', function () {
        root.FloatSat.Commands.activateBridge();
      });
      document.getElementById('btn-cli-ctl-info').addEventListener('click', function () {
        root.FloatSat.Commands.sendRaw('control -i');
      });
      document.getElementById('btn-cli-mission-info').addEventListener('click', function () {
        root.FloatSat.Commands.sendRaw('mission -i');
      });
      document.getElementById('btn-cli-reset').addEventListener('click', function () {
        root.FloatSat.Commands.resetMcu();
      });

      const cliForm = document.getElementById('cli-cmd-form');
      const cliInput = document.getElementById('cli-cmd-input');
      if (cliForm && cliInput) {
        cliForm.addEventListener('submit', function (e) {
          e.preventDefault();
          const txt = cliInput.value.trim();
          if (!txt) return;
          if (root.FloatSat.Commands.sendRaw(txt)) {
            if (self.cliHistory[0] !== txt) {
              self.cliHistory.unshift(txt);
              if (self.cliHistory.length > 30) self.cliHistory.pop();
            }
            self.cliHistoryIdx = -1;
            cliInput.value = '';
          }
        });

        cliInput.addEventListener('keydown', function (e) {
          if (e.key === 'ArrowUp') {
            if (self.cliHistory.length === 0) return;
            e.preventDefault();
            self.cliHistoryIdx = Math.min(self.cliHistory.length - 1, self.cliHistoryIdx + 1);
            cliInput.value = self.cliHistory[self.cliHistoryIdx];
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            self.cliHistoryIdx = Math.max(-1, self.cliHistoryIdx - 1);
            cliInput.value = self.cliHistoryIdx >= 0 ? self.cliHistory[self.cliHistoryIdx] : '';
          }
        });
      }
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.UI = root.FloatSat.UI || {};
  root.FloatSat.UI.Common = Common;
})(window);
