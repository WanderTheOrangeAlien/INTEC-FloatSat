/*
 * Vista 5: Terminal del firmware.
 * Responsabilidad: Escribir el texto entrante tal como llega en una única área, interpretando códigos ANSI (SGR).
 * Depende de: Ningún módulo; usa las clases .ansi-* de css/styles.css.
 * Expone: window.FloatSat.UI.Terminal.
 */
(function (root) {
  'use strict';

  const ESC = '\x1b';
  const MAX_CHARS = 200000;     // Historial máximo conservado en pantalla
  const COLOR_NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];

  // Parser ANSI incremental: conserva color y secuencias incompletas entre fragmentos
  function AnsiParser() {
    this.pending = null;        // Secuencia de escape aún sin terminar
    this.resetStyle();
  }

  AnsiParser.prototype.resetStyle = function () {
    this.fg = null;
    this.bg = null;
    this.bold = false;
    this.dim = false;
    this.italic = false;
    this.underline = false;
  };

  AnsiParser.prototype.className = function () {
    const cls = [];
    if (this.fg) cls.push(`ansi-fg-${this.fg}`);
    if (this.bg) cls.push(`ansi-bg-${this.bg}`);
    if (this.bold) cls.push('ansi-bold');
    if (this.dim) cls.push('ansi-dim');
    if (this.italic) cls.push('ansi-italic');
    if (this.underline) cls.push('ansi-underline');
    return cls.join(' ');
  };

  // Aplica una secuencia SGR (ESC[...m)
  AnsiParser.prototype.applySgr = function (params) {
    const codes = params.split(/[;:]/).map(function (p) { return parseInt(p, 10) || 0; });
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) this.resetStyle();
      else if (c === 1) this.bold = true;
      else if (c === 2) this.dim = true;
      else if (c === 3) this.italic = true;
      else if (c === 4) this.underline = true;
      else if (c === 22) { this.bold = false; this.dim = false; }
      else if (c === 23) this.italic = false;
      else if (c === 24) this.underline = false;
      else if (c >= 30 && c <= 37) this.fg = COLOR_NAMES[c - 30];
      else if (c === 39) this.fg = null;
      else if (c >= 40 && c <= 47) this.bg = COLOR_NAMES[c - 40];
      else if (c === 49) this.bg = null;
      else if (c >= 90 && c <= 97) this.fg = COLOR_NAMES[c - 90];
      else if (c >= 100 && c <= 107) this.bg = COLOR_NAMES[c - 100];
      else if (c === 38 || c === 48) {
        // Color extendido: solo los 16 básicos tienen equivalente en la paleta; el resto se ignora
        if (codes[i + 1] === 5) {
          const n = codes[i + 2];
          if (n < 16) this[c === 38 ? 'fg' : 'bg'] = COLOR_NAMES[n % 8];
          i += 2;
        } else if (codes[i + 1] === 2) {
          i += 4;
        }
      }
    }
  };

  // Procesa un fragmento y entrega tramos de texto con estilo mediante emit(texto, clases)
  AnsiParser.prototype.feed = function (input, emit) {
    let text = '';
    for (const ch of input) {
      if (ch === ESC) {
        if (text) { emit(text, this.className()); text = ''; }
        this.pending = ESC;
      } else if (this.pending === ESC) {
        this.pending = ch === '[' ? ESC + '[' : null;
      } else if (this.pending !== null) {
        if (ch >= '@' && ch <= '~') {
          if (ch === 'm') this.applySgr(this.pending.slice(2));
          this.pending = null;
        } else if (ch >= ' ' && ch <= '?') {
          this.pending += ch;
        } else {
          this.pending = null;  // Secuencia corrupta: se descarta y se retoma el texto
          if (ch === '\n' || ch > '~') text += ch;
        }
      } else if (ch === '\n' || ch === '\t' || (ch >= ' ' && ch !== '\x7f')) {
        text += ch;             // Los demás caracteres de control (NUL, ETX, CR) no son imprimibles
      }
    }
    if (text) emit(text, this.className());
  };

  const ViewTerminal = {
    AnsiParser: AnsiParser,
    pending: [],
    firmwareParser: new AnsiParser(),
    localParser: new AnsiParser(),
    totalChars: 0,
    follow: true,
    savedScrollTop: 0,

    // Encola texto del firmware sin modificarlo; se vuelca al DOM en flush()
    write: function (text) {
      this._enqueue(this.firmwareParser, text);
    },

    // Encola un mensaje propio de la Ground Station sin alterar el estado ANSI del firmware
    writeLocal: function (text) {
      this._enqueue(this.localParser, text);
    },

    _enqueue: function (parser, text) {
      const queue = this.pending;
      parser.feed(String(text), function (chunk, cls) {
        const last = queue[queue.length - 1];
        if (last && last.cls === cls) last.text += chunk;
        else queue.push({ text: chunk, cls: cls });
      });
    },

    // Vuelca el texto pendiente al área del terminal (llamado desde requestAnimationFrame)
    flush: function () {
      if (this.pending.length === 0) return;
      const el = document.getElementById('live-event-log');
      const frag = document.createDocumentFragment();
      this.pending.forEach((seg) => {
        const span = document.createElement('span');
        span.className = seg.cls;
        span.textContent = seg.text;
        frag.appendChild(span);
        this.totalChars += seg.text.length;
      });
      this.pending.length = 0;
      el.appendChild(frag);
      while (this.totalChars > MAX_CHARS && el.childNodes.length > 1) {
        this.totalChars -= el.firstChild.textContent.length;
        el.removeChild(el.firstChild);
      }
      if (this.follow) el.scrollTop = el.scrollHeight;
    },

    clear: function () {
      this.pending.length = 0;
      this.totalChars = 0;
      this.follow = true;
      document.getElementById('live-event-log').textContent = '';
    },

    bind: function () {
      const self = this;
      const el = document.getElementById('live-event-log');
      this.totalChars = el.textContent.length;

      // Seguir el final salvo que el usuario haya subido a leer el historial
      el.addEventListener('scroll', function () {
        if (el.clientHeight === 0) return;
        self.follow = el.scrollHeight - el.scrollTop - el.clientHeight < 20;
        self.savedScrollTop = el.scrollTop;
      });

      // Una vista oculta pierde su posición de scroll: restaurarla al volver a mostrarla
      document.querySelector('.nav-link[data-view="view-terminal"]').addEventListener('click', function () {
        el.scrollTop = self.follow ? el.scrollHeight : self.savedScrollTop;
      });
    }
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.UI = root.FloatSat.UI || {};
  root.FloatSat.UI.Terminal = ViewTerminal;
})(window);
