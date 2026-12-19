/*
 * Receptor y ensamblador de imágenes JPEG recibidas por fragmentos desde la cámara OV2640.
 * Responsabilidad: Gestionar cabecera, fragmentos, timeouts y ensamblado binario sin acceso al DOM.
 * Depende de: window.FloatSat.
 * Expone: window.FloatSat.Camera.
 */
(function (root) {
  'use strict';

  const Camera = {
    header: null,
    chunks: {},
    timeoutId: null,
    savedPhotos: [],
    callbacks: {
      onHeader: null,
      onProgress: null,
      onComplete: null,
      onTimeout: null,
      onLog: null
    },

    // Registra callbacks para que la UI refleje progreso e imágenes listas
    configure: function (callbacks) {
      Object.assign(this.callbacks, callbacks || {});
    },

    // Programa o rearma el timeout de espera para descartar fotos truncadas
    armTimeout: function () {
      clearTimeout(this.timeoutId);
      const ms = ((this.header && this.header.timeout_ms) || 2000) * 3;
      this.timeoutId = setTimeout(() => {
        // Reiniciar estado al vencer para que fragmentos tardíos no contaminen otra captura
        this.header = null;
        this.chunks = {};
        if (this.callbacks.onLog) {
          this.callbacks.onLog('WARN', 'Timeout de cámara: Se descartó imagen incompleta.');
        }
        if (this.callbacks.onTimeout) this.callbacks.onTimeout();
      }, ms);
    },

    // Inicia la recepción de una nueva foto al recibir CameraHeader
    onHeader: function (pkt) {
      if (this.header) {
        const got = Object.keys(this.chunks).length;
        if (this.callbacks.onLog) {
          this.callbacks.onLog('WARN', `Header nuevo recibido con foto #${this.header.photo_id} en curso (${got}/${this.header.nchunks}); se descarta la previa.`);
        }
      }

      this.header = pkt;
      this.chunks = {};
      clearTimeout(this.timeoutId);

      if (this.callbacks.onLog) {
        this.callbacks.onLog('CAM', `Header de cámara: Foto #${pkt.photo_id}, ${pkt.nchunks} fragmentos, timeout: ${pkt.timeout_ms}ms`);
      }
      if (this.callbacks.onHeader) this.callbacks.onHeader(pkt);

      this.armTimeout();
    },

    // Almacena un CameraChunk por índice, rearma el timeout y dispara el ensamblado al completar
    onChunk: function (pkt) {
      if (!this.header) return;
      this.chunks[pkt.index] = pkt.data;
      const receivedCount = Object.keys(this.chunks).length;

      if (this.callbacks.onProgress) {
        this.callbacks.onProgress(receivedCount, this.header.nchunks);
      }

      if (receivedCount === this.header.nchunks) {
        clearTimeout(this.timeoutId);
        this.assemble();
      } else {
        this.armTimeout();
      }
    },

    // Reensambla los fragmentos ordenados en un Blob JPEG y notifica a la UI
    assemble: function () {
      const header = this.header;
      let totalLen = 0;
      for (let i = 0; i < header.nchunks; i++) {
        if (!this.chunks[i]) {
          if (this.callbacks.onLog) this.callbacks.onLog('WARN', `Falta el fragmento ${i} de la imagen.`);
          this.header = null;
          this.chunks = {};
          return;
        }
        totalLen += this.chunks[i].length;
      }

      const fullImageBytes = new Uint8Array(totalLen);
      let offset = 0;
      for (let i = 0; i < header.nchunks; i++) {
        fullImageBytes.set(this.chunks[i], offset);
        offset += this.chunks[i].length;
      }

      // Verificar SOI (FF D8) y EOI (FF D9) sin bloquear visualización en caso de corrupción parcial
      const validJpeg = totalLen >= 4 &&
        fullImageBytes[0] === 0xFF && fullImageBytes[1] === 0xD8 &&
        fullImageBytes[totalLen - 2] === 0xFF && fullImageBytes[totalLen - 1] === 0xD9;
      if (!validJpeg && this.callbacks.onLog) {
        this.callbacks.onLog('WARN', `Foto #${header.photo_id} sin marcadores JPEG válidos (FF D8 ... FF D9); se mostrará igualmente.`);
      }

      const blob = new Blob([fullImageBytes], { type: 'image/jpeg' });
      const imgUrl = URL.createObjectURL(blob);
      const timeStr = `${String(header.hours).padStart(2, '0')}:${String(header.minutes).padStart(2, '0')}:${String(header.seconds).padStart(2, '0')}`;
      const record = {
        id: header.photo_id,
        time: timeStr,
        yaw: header.yaw,
        sizeKb: (totalLen / 1024).toFixed(1),
        totalBytes: totalLen,
        url: imgUrl
      };
      this.savedPhotos.push(record);

      if (this.callbacks.onLog) {
        this.callbacks.onLog('CAM', `Foto #${header.photo_id} reensamblada y guardada (${totalLen} bytes).`);
      }
      if (this.callbacks.onComplete) this.callbacks.onComplete(record);

      this.header = null;
      this.chunks = {};
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.Camera = Camera;
})(window);
