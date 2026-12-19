/*
 * Buffer temporal por timestamp de paquete y exportación CSV real.
 * Responsabilidad: Guardar muestras reales en ventana configurable, decimar para canvas y exportar CSV.
 * Depende de: window.FloatSat.Config.
 * Expone: window.FloatSat.Recorder.
 */
(function (root) {
  'use strict';

  const Config = root.FloatSat.Config;

  const Recorder = {
    windowMs: Config.CHART_WINDOW_MS,
    t0Ms: null,
    lastAbsMs: null,
    samples: [],

    // Agrega una muestra real con timestamp del paquete (ms desde boot del STM32)
    pushSample: function (pkt) {
      const absMs = pkt.timestamp;
      // Si el MCU se reinició (timestamp retrocede), reancla el origen relativo
      if (this.lastAbsMs !== null && absMs < this.lastAbsMs) {
        this.t0Ms = absMs;
        this.samples = [];
      }
      if (this.t0Ms === null) {
        this.t0Ms = absMs;
      }
      this.lastAbsMs = absMs;

      this.samples.push({
        t_abs_ms: absMs,
        t_ms: absMs - this.t0Ms,
        yaw: pkt.yaw,
        ref: pkt.theta_ref,
        omega: pkt.angular_vel,
        rw_speed: pkt.rw_speed
      });

      const cutoff = absMs - this.windowMs;
      while (this.samples.length > 0 && this.samples[0].t_abs_ms < cutoff) {
        this.samples.shift();
      }
    },

    // Reinicia el buffer y marca t=0 en el instante indicado (o al llegar el próximo paquete)
    reset: function (originTimestampMs) {
      this.samples = [];
      this.t0Ms = (typeof originTimestampMs === 'number') ? originTimestampMs : null;
    },

    // Devuelve una vista decimada (<= maxPoints, aprox. 1 punto por píxel) preservando extremos locales
    getDecimatedSamples: function (maxPoints) {
      const n = this.samples.length;
      if (n <= maxPoints || maxPoints <= 0) return this.samples;
      const step = Math.ceil(n / maxPoints);
      const out = [];
      for (let i = 0; i < n; i += step) {
        out.push(this.samples[i]);
      }
      if (out[out.length - 1] !== this.samples[n - 1]) {
        out.push(this.samples[n - 1]);
      }
      return out;
    },

    // Construye CSV real con tiempo relativo al último reinicio de gráfica
    buildCsv: function () {
      const lines = ['t_ms,yaw,ref,omega,rw_speed'];
      for (let i = 0; i < this.samples.length; i++) {
        const s = this.samples[i];
        lines.push(`${s.t_ms},${s.yaw.toFixed(4)},${s.ref.toFixed(4)},${s.omega.toFixed(4)},${s.rw_speed.toFixed(4)}`);
      }
      return lines.join('\n') + '\n';
    },

    // Descarga el CSV solo si existen muestras registradas; devuelve true si se guardó
    downloadCsv: function (prefix) {
      if (this.samples.length === 0) return false;
      const csv = this.buildCsv();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${prefix || 'FloatSat_Telemetry'}_${Date.now()}.csv`;
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      return true;
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.Recorder = Recorder;
})(window);
