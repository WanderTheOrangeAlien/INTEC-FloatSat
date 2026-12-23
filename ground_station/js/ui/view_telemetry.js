/*
 * Vista 0: Telemetría general, modelo 3D CSS y gráfica en tiempo real.
 * Responsabilidad: Renderizar tarjetas de telemetría, escena 3D interactiva y canvas de respuesta.
 * Depende de: window.FloatSat.State, window.FloatSat.Recorder, window.FloatSat.UI.Common.
 * Expone: window.FloatSat.UI.Telemetry.
 */
(function (root) {
  'use strict';

  let pitch3D = 25.0;
  let autoRotate = false;
  let isDragging3D = false;
  let startY = 0;

  // Dibuja la gráfica de yaw real vs referencia sobre el canvas indicado
  function renderScopeChart(canvasId) {
    const cvs = document.getElementById(canvasId);
    if (!cvs || !cvs.parentElement) return;
    const w = cvs.parentElement.clientWidth;
    const h = cvs.parentElement.clientHeight;
    if (w <= 0 || h <= 0) return;

    // Solo reasignar dimensiones cuando cambian, pues asignarlo cada frame reinicia el canvas
    if (cvs.width !== w) cvs.width = w;
    if (cvs.height !== h) cvs.height = h;

    const ctx = cvs.getContext('2d');
    const series = root.FloatSat.Recorder.getDecimatedSamples(w);

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#161c25';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      const y = (h / 5) * i;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }

    if (series.length === 0) return;

    const minY = -180;
    const maxY = 180;
    const mapY = function (v) { return h - ((v - minY) / (maxY - minY)) * h; };

    // Escala temporal con ventana mínima de 10 s para evitar estiramiento al inicio
    const tFirst = series[0].t_ms;
    const tLast = series[series.length - 1].t_ms;
    const span = Math.max(10000, tLast - tFirst);
    const mapX = function (tMs) { return ((tMs - tFirst) / span) * w; };

    ctx.strokeStyle = '#00d8ff';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    series.forEach(function (pt, idx) {
      const x = mapX(pt.t_ms);
      // A2: Recorder guarda 'ref', no 'target' (ver recorder.js pushSample)
      const y = mapY(pt.ref);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#59ff93';
    ctx.lineWidth = 2;
    ctx.beginPath();
    series.forEach(function (pt, idx) {
      const x = mapX(pt.t_ms);
      const y = mapY(pt.yaw);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    const lastX = ((tLast - tFirst) / span) * w;
    const lastY = mapY(root.FloatSat.State.yaw);
    ctx.fillStyle = '#59ff93';
    ctx.beginPath();
    ctx.arc(lastX, lastY, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Formatea floatsat_time_t como hh:mm:ss (guiones si aún no se ha recibido)
  function formatRtcTime(t) {
    if (!t) return '--:--:--';
    return [t.hours, t.minutes, t.seconds].map(function (n) { return String(n).padStart(2, '0'); }).join(':');
  }

  const ViewTelemetry = {
    renderScopeChart: renderScopeChart,
    isAutoRotating: function () { return autoRotate; },
    isDragging: function () { return isDragging3D; },

    // Actualiza la rotación CSS del modelo 3D en Vista 0 y Vista M1
    update3DTransform: function () {
      const State = root.FloatSat.State;
      const rotZ = autoRotate ? (Date.now() * 0.05) % 360 : -State.yaw;
      const mesh3D = document.getElementById('floatsat-3d-mesh');
      const meshM1 = document.getElementById('m1-floatsat-3d-mesh');
      if (mesh3D) mesh3D.style.transform = `perspective(800px) rotateX(${pitch3D}deg) rotateZ(${rotZ}deg)`;
      if (meshM1) meshM1.style.transform = `perspective(800px) rotateX(25deg) rotateZ(${rotZ}deg)`;
    },

    // Refleja las magnitudes reales de orientación y rueda de reacción en el DOM
    render: function () {
      const State = root.FloatSat.State;
      const yawStr = `${State.yaw >= 0 ? '+' : ''}${State.yaw.toFixed(1)}°`;
      const pitchStr = `${State.pitch >= 0 ? '+' : ''}${State.pitch.toFixed(1)}°`;
      const rollStr = `${State.roll >= 0 ? '+' : ''}${State.roll.toFixed(1)}°`;
      const wzStr = `${State.angularVel >= 0 ? '+' : ''}${State.angularVel.toFixed(2)} °/s`;

      document.getElementById('v0-yaw-big').textContent = yawStr;
      document.getElementById('v0-wz-val').textContent = `ω: ${wzStr}`;
      document.getElementById('v0-target-val').textContent = `${State.targetYaw.toFixed(1)}°`;
      document.getElementById('v0-error-val').textContent = `${(State.targetYaw - State.yaw).toFixed(1)}°`;
      document.getElementById('hud-yaw').textContent = yawStr;
      document.getElementById('hud-pitch').textContent = pitchStr;
      document.getElementById('hud-roll').textContent = rollStr;
      document.getElementById('chart-legend-yaw').textContent = `${State.yaw.toFixed(1)}°`;
      document.getElementById('chart-legend-ref').textContent = `${State.targetYaw.toFixed(1)}°`;
      document.getElementById('v0-packet-timestamp').textContent = `T: ${State.timestamp} ms`;
      document.getElementById('hdr-tlm-pkt-type').textContent = State.lastPacketTypeLabel;
      document.getElementById('hdr-rtc-time').textContent = formatRtcTime(State.rtcTime);
      document.getElementById('sidebar-rx-count').textContent = State.rxPacketTotal;

      document.getElementById('v0-rw-rpm').textContent = State.simulatedRwRpm.toLocaleString();
      document.getElementById('v0-rw-revs').textContent = `${State.rwSpeedRevs.toFixed(1)} rev/s`;
      document.getElementById('v0-rw-bar').style.width = `${Math.min(100, (State.simulatedRwRpm / 3500) * 100)}%`;

      this.update3DTransform();
    },

    // Actualiza la tasa de paquetes mostrada en header y barra diagnóstica
    renderRate: function (hz) {
      document.getElementById('hdr-tlm-rate').textContent = `${hz} Hz`;
      document.getElementById('m0-metric-rate').textContent = `${hz} Hz`;
      document.getElementById('v0-sample-rate').textContent = `• Muestreo: ${hz} Hz`;
    },

    // A1: reset recibe timestamp en ms, no ángulos (ver recorder.js Recorder.reset)
    clearChart: function () {
      const State = root.FloatSat.State;
      const Recorder = root.FloatSat.Recorder;
      // Si hay muestras, guardar antes de limpiar (REQ5.9)
      if (Recorder.samples.length > 0) Recorder.downloadCsv('FloatSat_auto');
      Recorder.reset(State.timestamp);
      root.FloatSat.UI.Common.logEvent('INFO', 'Gráfica limpiada.');
    },

    // Enlaza controles 3D y botones de la gráfica de Vista 0
    bind: function () {
      const self = this;
      const viewportBox = document.getElementById('viewport-3d-box');
      if (viewportBox) {
        viewportBox.addEventListener('mousedown', function (e) {
          isDragging3D = true;
          autoRotate = false;
          startY = e.clientY;
        });
        window.addEventListener('mouseup', function () { isDragging3D = false; });
        window.addEventListener('mousemove', function (e) {
          if (!isDragging3D) return;
          const dy = e.clientY - startY;
          pitch3D = Math.max(5, Math.min(65, pitch3D - dy * 0.2));
          startY = e.clientY;
          self.update3DTransform();
        });
      }

      document.getElementById('btn-toggle-auto').addEventListener('click', function () {
        autoRotate = !autoRotate;
        document.getElementById('btn-toggle-auto').classList.toggle('text-primary', autoRotate);
      });
      document.getElementById('btn-center-3d').addEventListener('click', function () {
        pitch3D = 25.0;
        autoRotate = false;
        self.update3DTransform();
      });
      document.getElementById('btn-clear-home-chart').addEventListener('click', function () {
        self.clearChart();
      });
      const exportHomeBtn = document.getElementById('btn-export-csv-home');
      if (exportHomeBtn) {
        exportHomeBtn.addEventListener('click', function () {
          if (root.FloatSat.Recorder.downloadCsv('FloatSat_Home')) {
            root.FloatSat.UI.Common.logEvent('INFO', 'Archivo CSV exportado.');
          } else {
            root.FloatSat.UI.Common.logEvent('WARN', 'No hay muestras para exportar.');
          }
        });
      }
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.UI = root.FloatSat.UI || {};
  root.FloatSat.UI.Telemetry = ViewTelemetry;
})(window);
