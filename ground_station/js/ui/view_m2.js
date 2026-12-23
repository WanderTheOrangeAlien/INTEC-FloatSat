/*
 * Vista 3: M2 — Secuencia de Maniobras y Captura Fotográfica.
 * Responsabilidad: Activar misión M2, gating photo * (REQ5.5), programar secuencias y visor óptico.
 * Depende de: window.FloatSat.Config, window.FloatSat.State, window.FloatSat.Commands, window.FloatSat.UI.Common.
 * Expone: window.FloatSat.UI.M2.
 */
(function (root) {
  'use strict';

  const Config = root.FloatSat.Config;

  // Formato de Core_PrintPhotoInfo (CubeIDE/App/Src/floatsat_core_cmd_handlers.c): "hh:mm:ss | ángulo | cantidad"
  const PHOTO_HEADER_RE = /Time\s*\|\s*Angle\s*\|\s*Amount/;
  const PHOTO_ROW_RE = /(\d{2}:\d{2}:\d{2})\s*\|\s*(-?\d+(?:\.\d+)?)\s*\|\s*(\d+)\s*$/;

  const ViewM2 = {
    photoList: null,        // null = aún no consultada al satélite
    photoLineBuf: '',       // Línea de log todavía incompleta
    photoInfoTimer: null,
    photoRefreshTimer: null,

    // Habilita comandos photo * únicamente cuando slow.current_mission confirma M2 (allowed_mission_cmds)
    applyGating: function () {
      const State = root.FloatSat.State;
      const allowMissionSet = State.connected && (State.confirmedMission === null || root.FloatSat.Commands.isAllowedInMission(State.confirmedMission, Config.CMD_IDS.MISSION_SET));
      const allowPhoto = State.connected && root.FloatSat.Commands.isAllowedInMission(State.confirmedMission, Config.CMD_IDS.PHOTO_ADD);
      const isM2 = State.confirmedMission === Config.MISSION_ID.PHOTO;

      document.getElementById('btn-init-mission-m2').disabled = !allowMissionSet || isM2;
      document.getElementById('btn-add-m2-step').disabled = !allowPhoto;
      document.getElementById('btn-quick-m2-photo').disabled = !allowPhoto;
      document.getElementById('btn-refresh-m2-seq').disabled = !allowPhoto;
      document.getElementById('btn-clear-m2-seq').disabled = !allowPhoto;

      // Sin enlace no se puede asegurar que la lista siga vigente
      if (!State.connected) this.resetPhotoList();
    },

    // Actualiza el ángulo de captura desde los presets rápidos
    setYaw: function (deg) {
      document.getElementById('m2-yaw-input').value = deg.toFixed(1);
      document.getElementById('m2-yaw-display-val').textContent = `${deg.toFixed(1)}°`;
    },

    // Avisa de un dato inválido en el terminal y en pantalla
    warnInvalid: function (text) {
      root.FloatSat.UI.Common.logEvent('WARN', text);
      root.FloatSat.UI.Common.showToast(text);
    },

    // Programa una foto QUICK_PHOTO_DELAY_S después de la hora RTC del satélite
    addQuickPhoto: function () {
      const rtc = root.FloatSat.State.rtcTime;
      if (!rtc || !root.FloatSat.Link.telemetryAlive) {
        this.warnInvalid('Foto rápida no enviada: no hay hora RTC actual del satélite.');
        return;
      }
      const total = (rtc.hours * 3600 + rtc.minutes * 60 + rtc.seconds + Config.QUICK_PHOTO_DELAY_S) % 86400;
      const time = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
        .map(function (n) { return String(n).padStart(2, '0'); }).join(':');
      this.addPhotoInstruction(time);
    },

    // Valida ángulo, hora y cantidad, y envía photo add directamente al satélite
    addPhotoInstruction: function (time) {
      const angle = parseFloat(document.getElementById('m2-yaw-input').value);
      const amount = Number(document.getElementById('m2-amount-input').value);
      if (!(angle > Config.ANGLE_MIN_DEG && angle <= Config.ANGLE_MAX_DEG)) {
        this.warnInvalid('Ángulo de foto inválido: el firmware exige (-180, 180].');
        return;
      }
      if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)) {
        this.warnInvalid('Hora de foto inválida: usa el formato HH:MM:SS.');
        return;
      }
      if (!Number.isInteger(amount) || amount < 1 || amount > Config.PHOTO_AMOUNT_MAX) {
        this.warnInvalid(`Cantidad de fotos inválida: debe ser un entero entre 1 y ${Config.PHOTO_AMOUNT_MAX}.`);
        return;
      }
      if (root.FloatSat.Commands.addPhoto(angle, time, amount)) this.schedulePhotoRefresh();
    },

    // Consulta la lista poco después de modificarla; varios cambios seguidos generan una sola consulta
    schedulePhotoRefresh: function () {
      clearTimeout(this.photoRefreshTimer);
      this.photoRefreshTimer = setTimeout(() => this.refreshPhotoList(), Config.PHOTO_REFRESH_DELAY_MS);
    },

    // Solicita la lista al satélite; la tabla se llena al llegar la respuesta de photo -i
    refreshPhotoList: function () {
      if (!root.FloatSat.Commands.requestPhotoInfo()) return;
      clearTimeout(this.photoInfoTimer);
      this.photoInfoTimer = setTimeout(() => {
        this.warnInvalid('El satélite no respondió a photo -i.');
      }, Config.PHOTO_INFO_TIMEOUT_MS);
    },

    // Envía photo reset y vuelve a consultar la lista
    clearPhotos: function () {
      if (!root.FloatSat.Commands.resetPhotos()) return;
      this.resetPhotoList();
      this.schedulePhotoRefresh();
    },

    resetPhotoList: function () {
      clearTimeout(this.photoInfoTimer);
      clearTimeout(this.photoRefreshTimer);
      this.photoList = null;
      this.photoLineBuf = '';
      this.renderPhotoList();
    },

    // Extrae la tabla de photo -i del log del firmware. No trae marca de fin: la cabecera inicia una lista nueva
    parsePhotoInfo: function (rawText) {
      const clean = String(rawText).replace(/\x1b\[[0-9;]*m/g, '').replace(/[\x00\x03\r]/g, '');
      const lines = (this.photoLineBuf + clean).split('\n');
      this.photoLineBuf = lines.pop().slice(-256);

      let changed = false;
      lines.forEach((line) => {
        if (PHOTO_HEADER_RE.test(line)) {
          clearTimeout(this.photoInfoTimer);
          this.photoList = [];
          changed = true;
          return;
        }
        const m = this.photoList && line.match(PHOTO_ROW_RE);
        if (m) {
          this.photoList.push({ time: m[1], angle: parseFloat(m[2]), amount: parseInt(m[3], 10) });
          changed = true;
        }
      });
      if (changed) this.renderPhotoList();
    },

    // Dibuja la lista; el ID es el índice que usa el firmware en photo edit / photo rm
    renderPhotoList: function () {
      const tbody = document.getElementById('m2-seq-table-body');
      tbody.textContent = '';
      const addCell = function (tr, text, cls, align) {
        const td = document.createElement('td');
        td.style.padding = '6px 8px';
        td.style.textAlign = align;
        td.className = cls;
        td.textContent = text;
        tr.appendChild(td);
        return td;
      };

      if (!this.photoList || this.photoList.length === 0) {
        const tr = document.createElement('tr');
        const msg = this.photoList ? 'No hay fotos programadas en el satélite.' : 'Pulsa Actualizar para consultar el satélite.';
        addCell(tr, msg, 'text-outline', 'center').colSpan = 4;
        tbody.appendChild(tr);
        return;
      }
      this.photoList.forEach(function (photo, idx) {
        const tr = document.createElement('tr');
        addCell(tr, `#${idx}`, 'text-primary font-bold', 'left');
        addCell(tr, `${photo.angle.toFixed(2)}°`, '', 'right');
        addCell(tr, photo.time, '', 'right');
        addCell(tr, String(photo.amount), '', 'right');
        tbody.appendChild(tr);
      });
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
      document.getElementById('btn-add-m2-step').addEventListener('click', function () {
        self.addPhotoInstruction(document.getElementById('m2-timing-input').value.trim());
      });
      document.getElementById('btn-quick-m2-photo').addEventListener('click', function () { self.addQuickPhoto(); });
      document.getElementById('btn-refresh-m2-seq').addEventListener('click', function () { self.refreshPhotoList(); });
      document.getElementById('btn-clear-m2-seq').addEventListener('click', function () { self.clearPhotos(); });
      document.getElementById('btn-download-photo').addEventListener('click', function () { self.downloadActivePhoto(); });
      this.applyGating();
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.UI = root.FloatSat.UI || {};
  root.FloatSat.UI.M2 = ViewM2;
})(window);
