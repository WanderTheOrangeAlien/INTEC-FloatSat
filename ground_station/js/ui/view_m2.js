/*
 * Vista 3: M2 — Secuencia de Maniobras y Captura Fotográfica.
 * Responsabilidad: Activar misión M2, gating photo * (REQ5.5), programar secuencias y visor óptico.
 * Depende de: window.FloatSat.Config, window.FloatSat.State, window.FloatSat.Commands, window.FloatSat.UI.Common.
 * Expone: window.FloatSat.UI.M2.
 */
(function (root) {
  'use strict';

  const Config = root.FloatSat.Config;

  const ViewM2 = {
    // Habilita comandos photo * únicamente cuando slow.current_mission confirma M2 (allowed_mission_cmds)
    applyGating: function () {
      const State = root.FloatSat.State;
      const allowMissionSet = State.connected && (State.confirmedMission === null || root.FloatSat.Commands.isAllowedInMission(State.confirmedMission, Config.CMD_IDS.MISSION_SET));
      const allowPhoto = State.connected && root.FloatSat.Commands.isAllowedInMission(State.confirmedMission, Config.CMD_IDS.PHOTO_ADD);
      const isM2 = State.confirmedMission === Config.MISSION_ID.PHOTO;

      document.getElementById('btn-init-mission-m2').disabled = !allowMissionSet || isM2;
      document.getElementById('btn-send-m2-seq').disabled = !allowPhoto;
      document.getElementById('btn-clear-m2-seq').disabled = !allowPhoto;
    },

    // Actualiza el ángulo de captura desde los presets rápidos
    setYaw: function (deg) {
      document.getElementById('m2-yaw-input').value = deg.toFixed(1);
      document.getElementById('m2-yaw-display-val').textContent = `${deg.toFixed(1)}°`;
    },

    // Añade una fila de maniobra a la tabla local de secuencia
    addSequenceStep: function () {
      const angle = parseFloat(document.getElementById('m2-yaw-input').value);
      const timeVal = document.getElementById('m2-timing-input').value;
      if (isNaN(angle) || !(angle > Config.ANGLE_MIN_DEG && angle <= Config.ANGLE_MAX_DEG)) {
        root.FloatSat.UI.Common.logEvent('WARN', 'Ángulo de foto inválido: el firmware exige (-180, 180].');
        return;
      }
      const tbody = document.getElementById('m2-seq-table-body');
      const count = tbody.children.length + 1;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="padding: 6px 8px;" class="text-primary font-bold">#SEQ-0${count}</td>
        <td style="padding: 6px 8px; text-align: right;">${angle.toFixed(1)}°</td>
        <td style="padding: 6px 8px; text-align: right;">${timeVal}</td>
        <td style="padding: 6px 8px; text-align: right;" class="text-outline">PENDIENTE</td>
      `;
      tbody.appendChild(tr);
      root.FloatSat.UI.Common.logEvent('M2', `Paso #${count} agregado: ${angle.toFixed(1)}° a las ${timeVal}`);
    },

    // Envía photo reset seguido de cada photo add en la tabla
    sendSequence: function () {
      const tbody = document.getElementById('m2-seq-table-body');
      const rows = tbody.querySelectorAll('tr');
      if (rows.length === 0) {
        alert('No hay maniobras programadas en la secuencia.');
        return;
      }
      root.FloatSat.Commands.resetPhotos();
      rows.forEach(function (r) {
        const cols = r.querySelectorAll('td');
        const angle = parseFloat(cols[1].textContent);
        const time = cols[2].textContent.trim();
        root.FloatSat.Commands.addPhoto(angle, time, 1);
      });
      root.FloatSat.UI.Common.logEvent('M2', 'Secuencia de maniobras cargada en satélite.');
    },

    // Vacía la tabla local y envía photo reset
    clearSequence: function () {
      document.getElementById('m2-seq-table-body').innerHTML = '';
      root.FloatSat.Commands.resetPhotos();
      root.FloatSat.UI.Common.logEvent('M2', 'Secuencia reiniciada.');
    },

    // Muestra una imagen JPEG en el visor principal
    showPreview: function (url) {
      const imgEl = document.getElementById('img-photo-preview');
      imgEl.src = url;
      imgEl.classList.remove('hidden');
      document.getElementById('photo-empty-state').classList.add('hidden');
      document.getElementById('btn-download-photo').disabled = false;
    },

    // Agrega la foto recibida al historial de miniaturas
    addPhotoToHistory: function (record) {
      const self = this;
      const grid = document.getElementById('recent-photos-grid');
      const item = document.createElement('div');
      item.className = 'photo-item flex items-center gap-2 rounded-lg bg-surface-lowest border border-outline-variant cursor-pointer';
      item.style.padding = '6px 8px';
      item.addEventListener('click', function () {
        document.querySelectorAll('.photo-item').forEach(function (el) { el.classList.remove('selected'); });
        item.classList.add('selected');
        self.showPreview(record.url);
      });

      item.innerHTML = `
        <div class="rounded bg-surface-high font-mono text-primary font-bold flex items-center justify-center flex-shrink-0" style="width: 38px; height: 32px; font-size: 10px;">
          ${Math.round(record.yaw)}°
        </div>
        <div class="flex flex-col flex-1 min-w-0 font-mono" style="font-size: 10px;">
          <div class="flex items-center justify-between">
            <span class="font-bold text-primary">#CAP-${record.id}</span>
            <span class="text-tertiary">${record.sizeKb} KB</span>
          </div>
          <div class="flex items-center justify-between text-outline" style="font-size: 9px;">
            <span>${record.time}</span>
            <span>Yaw: ${record.yaw.toFixed(1)}°</span>
          </div>
        </div>
      `;
      grid.prepend(item);
    },

    // Descarga el JPEG visible actualmente en el visor
    downloadActivePhoto: function () {
      const imgEl = document.getElementById('img-photo-preview');
      if (!imgEl.src) return;
      const a = document.createElement('a');
      a.href = imgEl.src;
      a.download = `FloatSat_Capture_${Date.now()}.jpg`;
      a.click();
    },

    onCameraHeader: function (pkt) {
      document.getElementById('m2-footer-msg').textContent = `Recibiendo Foto #${pkt.photo_id} (${pkt.nchunks} fragmentos)...`;
      document.getElementById('m2-footer-chunks').textContent = `0/${pkt.nchunks}`;
    },

    onCameraProgress: function (received, total) {
      document.getElementById('m2-footer-chunks').textContent = `${received}/${total}`;
    },

    onCameraComplete: function (record) {
      this.showPreview(record.url);
      document.getElementById('m2-footer-msg').textContent = `Foto #${record.id} recibida completamente (${record.sizeKb} KB).`;
      this.addPhotoToHistory(record);
    },

    onCameraTimeout: function () {
      document.getElementById('m2-footer-msg').textContent = 'Recepción interrumpida por timeout.';
    },

    // Enlaza los controles de la vista M2 sin inline handlers
    bind: function () {
      const self = this;
      document.getElementById('btn-init-mission-m2').addEventListener('click', function () {
        root.FloatSat.UI.Common.requestMission(Config.MISSION_ID.PHOTO);
      });
      document.getElementById('m2-yaw-input').addEventListener('input', function (e) {
        document.getElementById('m2-yaw-display-val').textContent = `${parseFloat(e.target.value || 0).toFixed(1)}°`;
      });
      document.querySelectorAll('[data-m2-quick-yaw]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          self.setYaw(parseFloat(btn.getAttribute('data-m2-quick-yaw')));
        });
      });
      document.getElementById('btn-add-m2-step').addEventListener('click', function () { self.addSequenceStep(); });
      document.getElementById('btn-send-m2-seq').addEventListener('click', function () { self.sendSequence(); });
      document.getElementById('btn-clear-m2-seq').addEventListener('click', function () { self.clearSequence(); });
      document.getElementById('btn-download-photo').addEventListener('click', function () { self.downloadActivePhoto(); });
      this.applyGating();
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.UI = root.FloatSat.UI || {};
  root.FloatSat.UI.M2 = ViewM2;
})(window);
