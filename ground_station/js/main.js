/*
 * Punto de entrada de la aplicación FloatSat Ground Station.
 * Responsabilidad: Enlazar Link -> State -> Cámara/Vistas e iniciar bucles de render y WebSocket.
 * Depende de: Todos los módulos de js/ cargados previamente mediante <script src>.
 * Expone: Arranque automático en window.onload.
 */
(function (root) {
  'use strict';

  const FS = root.FloatSat;
  let dirtyTelemetry = false;
  let dirtyChart = true;
  let dirtyRate = false;
  let pendingTelemetryAlive = null;
  let pendingDebugLight = null;
  let pendingCameraEvent = null;
  let prevConfirmedMission = null;
  let prevConnected = null;
  let prevHz = 0;

  // Evita renderizar gráficas en pestañas ocultas cuyo contenedor mide 0 px
  function renderChartIfVisible(canvasId) {
    const cvs = document.getElementById(canvasId);
    if (!cvs || !cvs.parentElement || cvs.parentElement.clientWidth === 0) return;
    FS.UI.Telemetry.renderScopeChart(canvasId);
  }

  // Bucle único de render desacoplado de la recepción WebSocket para no saturar el DOM
  function renderFrame() {
    FS.UI.Common.flushPendingUI();

    if (pendingTelemetryAlive !== null) {
      const el = document.getElementById('v0-stream-status');
      if (el) {
        el.textContent = pendingTelemetryAlive ? 'Telemetría activa' : 'SIN TELEMETRÍA';
        el.className = pendingTelemetryAlive ? 'text-tertiary font-bold' : 'text-error font-bold';
      }
      pendingTelemetryAlive = null;
    }

    if (dirtyTelemetry) {
      dirtyTelemetry = false;
      FS.UI.Telemetry.render();
      FS.UI.M0.render();
      FS.UI.M1.render();
    } else if (FS.UI.Telemetry.isAutoRotating && FS.UI.Telemetry.isAutoRotating()) {
      FS.UI.Telemetry.update3DTransform();
    }

    if (pendingDebugLight) {
      FS.UI.M1.renderDebugLight(pendingDebugLight);
      pendingDebugLight = null;
    }

    if (dirtyRate) {
      dirtyRate = false;
      FS.UI.Telemetry.renderRate(prevHz);
      const lossEl = document.getElementById('v0-loss');
      if (lossEl) {
        lossEl.textContent = `Pérdida: ${FS.State.lostPackets} pkts (${FS.State.getLossPercent().toFixed(2)} %)`;
      }
    }

    if (FS.State.confirmedMission !== prevConfirmedMission || FS.State.connected !== prevConnected) {
      prevConfirmedMission = FS.State.confirmedMission;
      prevConnected = FS.State.connected;
      FS.UI.Common.updateMissionUI();
    }

    if (dirtyChart) {
      dirtyChart = false;
      renderChartIfVisible('cvs-home-chart');
      renderChartIfVisible('cvs-m0-chart');
    }

    requestAnimationFrame(renderFrame);
  }

  // Inicializa enlaces entre módulos al cargar el documento
  function bootstrap() {
    FS.UI.Common.bind();
    FS.UI.Telemetry.bind();
    FS.UI.M0.bind();
    FS.UI.M1.bind();
    FS.UI.M2.bind();
    FS.UI.OTA.bind();
    FS.UI.Terminal.bind();

    // Redibujar gráfica al cambiar tamaño o cambiar de pestaña
    window.addEventListener('resize', function () { dirtyChart = true; });
    document.querySelectorAll('.nav-link[data-view]').forEach(function (btn) {
      btn.addEventListener('click', function () { dirtyChart = true; });
    });
    ['btn-clear-home-chart', 'btn-clear-m0-chart'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', function () { dirtyChart = true; });
    });

    FS.Camera.configure({
      onHeader: function (pkt) { FS.UI.M2.onCameraHeader(pkt); },
      onProgress: function (n, total) { FS.UI.M2.onCameraProgress(n, total); },
      onComplete: function (rec) { FS.UI.M2.onCameraComplete(rec); },
      onTimeout: function () { FS.UI.M2.onCameraTimeout(); },
      onLog: function (t, m) { FS.UI.Common.enqueueLog(t, m); }
    });

    FS.Link.configure({
      onConnecting: function (uri, host) { FS.UI.Common.setLinkStatus('connecting', uri, host); },
      onOpen: function (uri) {
        FS.State.resetConnectionState();
        FS.State.connected = true;
        FS.Recorder.reset(null);
        dirtyTelemetry = true;
        dirtyChart = true;
        FS.UI.Common.setLinkStatus('open', uri, FS.State.wsHost);
        FS.UI.Common.enqueueLog('LINK', `Conexión establecida con FloatSat en ${uri}.`);
        FS.Commands.syncRtcNow(FS.UI.Common.enqueueLog.bind(FS.UI.Common));
      },
      onClose: function () {
        FS.State.resetConnectionState();
        FS.Recorder.reset(null);
        dirtyTelemetry = true;
        dirtyChart = true;
        FS.UI.Common.setLinkStatus('closed');
      },
      onPacket: function (pkt) {
        FS.State.handleDecodedPacket(pkt, {
          onFirstExtended: function () {
            FS.UI.M0.populateGainsFromActive();
          },
          onTelemetry: function () {
            dirtyTelemetry = true;
            dirtyChart = true;
          },
          onDebug: function (dbgPkt) {
            if (dbgPkt.debug_id === 'LIGHT') {
              pendingDebugLight = dbgPkt;
            }
          },
          onInfoText: function (txt) {
            FS.UI.Common.queueFirmwareText(txt);
          },
          onCmd: function (cmdPkt) {
            FS.UI.Common.enqueueLog('CMD', `Telemetría CMD rx: id=0x${cmdPkt.cmd_id.toString(16)} yaw=${cmdPkt.yaw.toFixed(1)}° (${cmdPkt.photo_amount} fotos)`);
          },
          onLog: function (t, m) { FS.UI.Common.enqueueLog(t, m); }
        });
      },
      onTelemetryStateChange: function (alive) {
        pendingTelemetryAlive = alive;
      },
      onText: function (txt) {
        FS.UI.Common.queueFirmwareText(txt);
      },
      onLog: function (t, m) { FS.UI.Common.enqueueLog(t, m); }
    });

    setInterval(function () {
      prevHz = FS.State.sampleRateHz();
      dirtyRate = true;
    }, 500);

    FS.UI.Telemetry.update3DTransform();
    FS.UI.Common.updateMissionUI();
    prevConfirmedMission = FS.State.confirmedMission;
    prevConnected = FS.State.connected;
    renderFrame();
    FS.Link.connect(FS.State.wsHost);
  }

  window.addEventListener('load', bootstrap);
})(window);
