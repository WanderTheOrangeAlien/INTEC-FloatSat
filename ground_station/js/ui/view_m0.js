/*
 * Vista 1: M0 — Playground de Control Angular (Yaw).
 * Responsabilidad: Gestionar activación M0, lazo (control -e/-d), consigna, ganancias y gating REQ5.5.
 * Depende de: window.FloatSat.Config, window.FloatSat.State, window.FloatSat.Commands, window.FloatSat.Recorder, window.FloatSat.UI.Common.
 * Expone: window.FloatSat.UI.M0.
 */
(function (root) {
  'use strict';

  const Config = root.FloatSat.Config;

  const ViewM0 = {
    gainsDirty: false,

    // Pobla los inputs con las ganancias activas recibidas en el primer paquete EXTENDED
    populateGainsFromActive: function () {
      const State = root.FloatSat.State;
      if (!State.gainsInitialized) return;
      document.getElementById('m0-gain-ktheta').value = State.k_theta;
      document.getElementById('m0-gain-kp').value = State.k_p;
      document.getElementById('m0-gain-ki').value = State.k_i;
      this.gainsDirty = false;
      this.clearEditedStyles();
      this.syncEditedLabels();
      document.getElementById('m0-param-msg').textContent = 'Ganancias activas recibidas del firmware';
      const tag = document.getElementById('m0-param-tag');
      tag.textContent = 'Sincronizado';
      tag.className = 'text-tertiary font-bold';
    },

    // Limpia resaltado de edición pendiente en las entradas de ganancia
    clearEditedStyles: function () {
      document.querySelectorAll('#view-m0 .val-edited').forEach(function (el) {
        el.classList.remove('val-edited');
      });
    },

    // Refresca las etiquetas "Editado: ..." bajo cada campo de ganancia
    syncEditedLabels: function () {
      document.getElementById('m0-edited-ktheta').textContent = document.getElementById('m0-gain-ktheta').value || '--';
      document.getElementById('m0-edited-kp').textContent = document.getElementById('m0-gain-kp').value || '--';
      document.getElementById('m0-edited-ki').textContent = document.getElementById('m0-gain-ki').value || '--';
    },

    // Marca los campos modificados como pendientes respecto al valor activo
    markDirty: function (input) {
      this.gainsDirty = true;
      input.classList.add('val-edited');
      this.syncEditedLabels();
      document.getElementById('m0-param-msg').textContent = '⚠ Editado sin aplicar';
      const tag = document.getElementById('m0-param-tag');
      tag.textContent = 'Pendiente';
      tag.className = 'text-amber font-bold';
    },

    // Envía la consigna angular en (-180, 180]
    sendSetpoint: function () {
      const val = parseFloat(document.getElementById('m0-input-target-yaw').value);
      if (isNaN(val) || !(val > Config.ANGLE_MIN_DEG && val <= Config.ANGLE_MAX_DEG)) {
        root.FloatSat.UI.Common.logEvent('WARN', 'Ángulo inválido: el firmware exige rango (-180, 180].');
        return;
      }
      if (root.FloatSat.Commands.setTargetAngle(val)) {
        root.FloatSat.State.targetYaw = val;
        root.FloatSat.UI.Common.logEvent('CMD', `Nueva referencia angular enviada: ${val.toFixed(1)}°`);
      }
    },

    // Valida, pide confirmación si está fuera de banda recomendada, y envía `control -p k_theta,k_p,k_i`
    applyParams: function () {
      if (!root.FloatSat.State.gainsInitialized) return;
      const kTheta = parseFloat(document.getElementById('m0-gain-ktheta').value);
      const kP = parseFloat(document.getElementById('m0-gain-kp').value);
      const kI = parseFloat(document.getElementById('m0-gain-ki').value);

      if (isNaN(kTheta) || isNaN(kP) || isNaN(kI)) {
        root.FloatSat.UI.Common.logEvent('WARN', 'Ganancias inválidas: ingresa valores numéricos.');
        return;
      }

      const warnings = root.FloatSat.Commands.checkRecommendedGains(kTheta, kP, kI);
      if (warnings.length > 0) {
        const msg = `Ganancias fuera de banda recomendada (0.2x–5x del default negativo):\n- ${warnings.join('\n- ')}\n\n¿Enviar de todos modos?`;
        if (!window.confirm(msg)) return;
      }

      if (!root.FloatSat.Commands.setControlParams(kTheta, kP, kI)) return;
      const Rec = root.FloatSat.Recorder;
      if (Rec.samples.length > 0) Rec.downloadCsv('FloatSat_auto'); // guarda la corrida previa al cambio
      Rec.reset(root.FloatSat.State.timestamp);                     // nueva corrida con t=0 en el envío
      this.gainsDirty = false;
      this.clearEditedStyles();
      document.getElementById('m0-param-msg').textContent = '✓ Enviado (esperando EXTENDED)';
      const tag = document.getElementById('m0-param-tag');
      tag.textContent = 'Enviado';
      tag.className = 'text-primary font-bold';
    },

    // Habilita o deshabilita botones de M0 según misión confirmada (REQ5.5: control solo en M0)
    applyGating: function () {
      const State = root.FloatSat.State;
      const allowControl = State.connected && root.FloatSat.Commands.isAllowedInMission(State.confirmedMission, Config.CMD_IDS.CONTROL_MODIFY);
      const allowMissionSet = State.connected && (State.confirmedMission === null || root.FloatSat.Commands.isAllowedInMission(State.confirmedMission, Config.CMD_IDS.MISSION_SET));
      const isM0 = State.confirmedMission === Config.MISSION_ID.PLAYGROUND;

      const btnActivate = document.getElementById('btn-init-mission-m0');
      btnActivate.disabled = !allowMissionSet || isM0;

      const badge = document.getElementById('m0-status-badge');
      badge.textContent = isM0 ? 'ACTIVA' : (State.confirmedMission === null ? 'SIN CONFIRMAR' : `INACTIVA (M${State.confirmedMission} activa)`);
      badge.className = isM0 ? 'font-mono text-tertiary font-bold' : 'font-mono text-outline font-bold';

      document.getElementById('btn-enable-loop-m0').disabled = !allowControl;
      document.getElementById('btn-disable-loop-m0').disabled = !allowControl;
      document.getElementById('btn-send-setpoint-m0').disabled = !allowControl;
      document.getElementById('m0-input-target-yaw').disabled = !allowControl;
      document.querySelectorAll('[data-m0-quick-yaw]').forEach(function (b) { b.disabled = !allowControl; });

      document.getElementById('btn-apply-params-m0').disabled = !allowControl || !State.gainsInitialized;
    },

    // Actualiza valores reales y ganancias activas en la vista M0
    render: function () {
      const State = root.FloatSat.State;
      const wzStr = `${State.angularVel >= 0 ? '+' : ''}${State.angularVel.toFixed(2)} °/s`;

      document.getElementById('m0-val-actual').textContent = `${State.yaw >= 0 ? '+' : ''}${State.yaw.toFixed(1)}`;
      document.getElementById('m0-val-target').textContent = State.targetYaw.toFixed(1);
      document.getElementById('m0-val-error').textContent = `${(State.targetYaw - State.yaw).toFixed(1)}°`;
      document.getElementById('m0-metric-wz').textContent = wzStr;
      document.getElementById('m0-metric-rpm').textContent = `${State.simulatedRwRpm} RPM`;

      if (State.gainsInitialized) {
        document.getElementById('m0-active-ktheta').textContent = State.k_theta.toFixed(4);
        document.getElementById('m0-active-kp').textContent = State.k_p.toFixed(5);
        document.getElementById('m0-active-ki').textContent = State.k_i.toFixed(5);
      }
    },

    // Enlaza los controles de la vista M0 sin handlers inline
    bind: function () {
      const self = this;
      document.getElementById('btn-init-mission-m0').addEventListener('click', function () {
        root.FloatSat.UI.Common.requestMission(Config.MISSION_ID.PLAYGROUND);
      });
      document.getElementById('btn-enable-loop-m0').addEventListener('click', function () {
        root.FloatSat.Commands.enableControl();
      });
      document.getElementById('btn-disable-loop-m0').addEventListener('click', function () {
        root.FloatSat.Commands.disableControl();
      });
      document.getElementById('btn-send-setpoint-m0').addEventListener('click', function () { self.sendSetpoint(); });
      document.getElementById('btn-apply-params-m0').addEventListener('click', function () { self.applyParams(); });

      document.querySelectorAll('[data-m0-quick-yaw]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const deg = parseFloat(btn.getAttribute('data-m0-quick-yaw'));
          document.getElementById('m0-input-target-yaw').value = deg.toFixed(1);
          self.sendSetpoint();
        });
      });

      ['m0-gain-ktheta', 'm0-gain-kp', 'm0-gain-ki'].forEach(function (id) {
        document.getElementById(id).addEventListener('input', function (e) { self.markDirty(e.target); });
      });

      document.getElementById('btn-export-csv-m0').addEventListener('click', function () {
        // A3: downloadCsv solo recibe prefijo de nombre; los datos viven en Recorder.samples
        root.FloatSat.Recorder.downloadCsv('FloatSat_M0');
        root.FloatSat.UI.Common.logEvent('INFO', 'Archivo CSV exportado.');
      });

      document.getElementById('btn-clear-m0-chart').addEventListener('click', function () {
        root.FloatSat.UI.Telemetry.clearChart();
      });
      this.applyGating();
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.UI = root.FloatSat.UI || {};
  root.FloatSat.UI.M0 = ViewM0;
})(window);
