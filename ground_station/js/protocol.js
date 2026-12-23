/*
 * Decodificador binario y codificador de comandos del protocolo FloatSat.
 * Responsabilidad: Transformar DataView/ArrayBuffer <-> objetos JS puros sin acceso al DOM.
 * Depende de: window.FloatSat.Config (en navegador) o ./config.js (en Node.js).
 * Expone: window.FloatSat.Protocol (y module.exports en Node.js).
 */
(function (root) {
  'use strict';

  // Permite cargar protocol.js tanto en <script src> clásico como en Node.js para pruebas
  const Config = (root.FloatSat && root.FloatSat.Config)
    ? root.FloatSat.Config
    : (typeof require === 'function' ? require('./config.js') && root.FloatSat.Config : null);

  const PACKET_TYPE = Config.PACKET_TYPE;
  const DEBUG_ID = Config.DEBUG_ID;
  const END_MARKER = Config.END_MARKER;
  const CMD_MAGIC = Config.CMD_MAGIC;

  // Decodifica cabecera de cámara según camera_packet_header_t (Shared/fs_packets.h)
  function parseCameraHeader(dataView) {
    if (dataView.byteLength < 13) {
      throw new Error(`camera header bad size ${dataView.byteLength}, expected 13`);
    }
    return {
      type: 'CAMERA_HEADER',
      packetType: PACKET_TYPE.CAMERA_HEADER,
      nchunks: dataView.getUint8(1),
      timeout_ms: dataView.getUint16(2, true),
      photo_id: dataView.getUint8(4),
      hours: dataView.getUint8(5),
      minutes: dataView.getUint8(6),
      seconds: dataView.getUint8(7),
      yaw: dataView.getFloat32(8, true),
      resolution: dataView.getUint8(12)
    };
  }

  // Decodifica fragmento de cámara según camera_packet_chunk_t (Shared/fs_packets.h)
  function parseCameraChunk(dataView) {
    if (dataView.byteLength < 4) {
      throw new Error('camera chunk too short');
    }
    const index = dataView.getUint8(1);
    const length = dataView.getUint16(2, true);
    const available = Math.min(length, dataView.byteLength - 4);
    const chunkBytes = new Uint8Array(dataView.buffer, dataView.byteOffset + 4, available);
    return {
      type: 'CAMERA_CHUNK',
      packetType: PACKET_TYPE.CAMERA_CHUNK,
      index: index,
      length: length,
      data: chunkBytes
    };
  }

  // Extrae los campos FAST (33 B reales de Shared/fs_packets.h, o 37 B en fixtures heredados con float yaw)
  function readFastFields(dataView, fastPayloadLen) {
    if (fastPayloadLen === 33) {
      const ox = dataView.getFloat32(9, true);
      const oy = dataView.getFloat32(13, true);
      const oz = dataView.getFloat32(17, true);
      // En firmware (floatsat_control.c:393) orientation es el vector unitario rotado y yaw = atan2(y, x) * 180/pi
      const yawDeg = Math.atan2(oy, ox) * (180 / Math.PI);
      return {
        timestamp: Number(dataView.getBigUint64(1, true)),
        orientation: {
          x: ox,
          y: oy,
          z: oz
        },
        yaw: yawDeg,
        angular_vel: dataView.getFloat32(21, true),
        rw_speed: dataView.getFloat32(25, true),
        theta_ref: dataView.getFloat32(29, true)
      };
    }
    if (fastPayloadLen === 37) {
      return {
        timestamp: Number(dataView.getBigUint64(1, true)),
        orientation: {
          x: dataView.getFloat32(9, true),
          y: dataView.getFloat32(13, true),
          z: dataView.getFloat32(17, true)
        },
        yaw: dataView.getFloat32(21, true),
        angular_vel: dataView.getFloat32(25, true),
        rw_speed: dataView.getFloat32(29, true),
        theta_ref: dataView.getFloat32(33, true)
      };
    }
    throw new Error(`fast fields bad payload length ${fastPayloadLen}`);
  }

  // Decodifica paquete FAST (35 B reales de firmware o 39 B heredado)
  function parseFastPacket(dataView, payloadLen) {
    if (payloadLen !== 33 && payloadLen !== 37) {
      throw new Error(`fast packet bad payload length ${payloadLen}, expected 33 or 37`);
    }
    return Object.assign({ type: 'FAST', packetType: PACKET_TYPE.FAST }, readFastFields(dataView, payloadLen));
  }

  // Decodifica paquete EXTENDED (66 B actuales con slow.rtc_time; 59 y 63 B heredados sin hora RTC)
  function parseExtendedPacket(dataView, payloadLen) {
    if (payloadLen !== 57 && payloadLen !== 61 && payloadLen !== 64) {
      throw new Error(`extended packet bad payload length ${payloadLen}, expected 57, 61 or 64`);
    }
    const hasRtcTime = payloadLen === 64;
    const slowLen = hasRtcTime ? 25 : 22;
    const fastPayloadLen = payloadLen - 2 - slowLen; // 2 B del marcador interno 0xCAFE
    const innerMarker = dataView.getUint16(fastPayloadLen, true);
    if (innerMarker !== END_MARKER) {
      throw new Error(`extended packet: bad inner marker 0x${innerMarker.toString(16)}`);
    }
    const slowOffset = fastPayloadLen + 2;
    return Object.assign({ type: 'EXTENDED', packetType: PACKET_TYPE.EXTENDED }, readFastFields(dataView, fastPayloadLen), {
      slow: {
        current_mission: dataView.getUint8(slowOffset),
        control_params: {
          k_theta: dataView.getFloat32(slowOffset + 1, true),
          k_p: dataView.getFloat32(slowOffset + 5, true),
          k_i: dataView.getFloat32(slowOffset + 9, true)
        },
        sunchaser_state: dataView.getUint8(slowOffset + 13),
        light_r: dataView.getFloat32(slowOffset + 14, true),
        light_l: dataView.getFloat32(slowOffset + 18, true),
        rtc_time: hasRtcTime ? {
          hours: dataView.getUint8(slowOffset + 22),
          minutes: dataView.getUint8(slowOffset + 23),
          seconds: dataView.getUint8(slowOffset + 24)
        } : null
      }
    });
  }

  // Decodifica paquete DEBUG según debug_id (Shared/fs_packets.h)
  function parseDebugPacket(dataView, payloadLen) {
    if (payloadLen < 10) {
      throw new Error('debug packet too short');
    }
    const debugId = dataView.getUint8(1);
    const ts = Number(dataView.getBigUint64(2, true));

    if (debugId === DEBUG_ID.IMU) {
      return {
        type: 'DEBUG',
        debug_id: 'IMU',
        timestamp: ts,
        accel: { x: dataView.getFloat32(10, true), y: dataView.getFloat32(14, true), z: dataView.getFloat32(18, true) },
        gyro: { x: dataView.getFloat32(22, true), y: dataView.getFloat32(26, true), z: dataView.getFloat32(30, true) },
        mag: { x: dataView.getFloat32(34, true), y: dataView.getFloat32(38, true), z: dataView.getFloat32(42, true) }
      };
    }
    if (debugId === DEBUG_ID.CONTROL) {
      return {
        type: 'DEBUG',
        debug_id: 'CONTROL',
        timestamp: ts,
        angle: dataView.getFloat32(10, true),
        angle_ref: dataView.getFloat32(14, true),
        w: dataView.getFloat32(18, true),
        w_ref: dataView.getFloat32(22, true),
        pwm_out: dataView.getFloat32(26, true),
        rw_speed: dataView.getFloat32(30, true)
      };
    }
    if (debugId === DEBUG_ID.RTC) {
      return {
        type: 'DEBUG',
        debug_id: 'RTC',
        timestamp: ts,
        hours: dataView.getUint8(10),
        minutes: dataView.getUint8(11),
        seconds: dataView.getUint8(12)
      };
    }
    if (debugId === DEBUG_ID.LIGHT) {
      const readings = [];
      for (let i = 0; i < Config.LIGHT_SENSOR_AMOUNT; i++) {
        readings.push(dataView.getFloat32(10 + i * 4, true));
      }
      const base = 10 + Config.LIGHT_SENSOR_AMOUNT * 4;
      return {
        type: 'DEBUG',
        debug_id: 'LIGHT',
        timestamp: ts,
        readings: readings,
        e_light: dataView.getFloat32(base, true),
        delta_theta: dataView.getFloat32(base + 4, true),
        new_theta: dataView.getFloat32(base + 8, true)
      };
    }
    if (payloadLen === 46) {
      return {
        type: 'DEBUG',
        debug_id: `RAW_${debugId}`,
        timestamp: ts
      };
    }
    throw new Error(`Unknown debug_id ${debugId}`);
  }

  // Decodifica cabecera INFO (15 B: info_packet_header_t en Shared/fs_packets.h)
  function parseInfoHeader(dataView, payloadLen) {
    if (payloadLen !== 13) {
      throw new Error(`info header bad payload length ${payloadLen}, expected 13`);
    }
    return {
      type: 'INFO_HEADER',
      packetType: PACKET_TYPE.INFO_HEADER,
      timestamp: Number(dataView.getBigUint64(1, true)),
      nchunks: dataView.getUint8(9),
      last_chunk_size: dataView.getUint8(10),
      crc: dataView.getUint16(11, true)
    };
  }

  // Decodifica fragmento INFO (36 B: info_packet_chunk_t en Shared/fs_packets.h)
  function parseInfoChunk(dataView, payloadLen) {
    if (payloadLen !== 34) {
      throw new Error(`info chunk bad payload length ${payloadLen}, expected 34`);
    }
    const chunkBytes = new Uint8Array(dataView.buffer, dataView.byteOffset + 2, 32);
    return {
      type: 'INFO_CHUNK',
      packetType: PACKET_TYPE.INFO_CHUNK,
      chunk_number: dataView.getUint8(1),
      data: new Uint8Array(chunkBytes)
    };
  }

  // Decodifica paquete CMD (12 B: telemetry_packet_cmd_t en Shared/fs_packets.h + external_cmd.h)
  function parseCmdPacket(dataView, payloadLen) {
    if (payloadLen !== 10) {
      throw new Error(`cmd packet bad payload length ${payloadLen}, expected 10`);
    }
    return {
      type: 'CMD',
      packetType: PACKET_TYPE.CMD,
      cmd_id: dataView.getUint8(1),
      yaw: dataView.getFloat32(2, true),
      hours: dataView.getUint8(6),
      minutes: dataView.getUint8(7),
      seconds: dataView.getUint8(8),
      photo_amount: dataView.getUint8(9)
    };
  }

  // Función pura principal: decodifica un frame binario recibido por WebSocket
  function parseFloatSatPacket(dataView) {
    if (!dataView || dataView.byteLength === 0) {
      throw new Error('Empty binary frame');
    }
    const type = dataView.getUint8(0);
    if (type === PACKET_TYPE.CAMERA_HEADER) return parseCameraHeader(dataView);
    if (type === PACKET_TYPE.CAMERA_CHUNK) return parseCameraChunk(dataView);

    if (dataView.byteLength < 3) {
      throw new Error('packet too short for end marker');
    }
    const marker = dataView.getUint16(dataView.byteLength - 2, true);
    if (marker !== END_MARKER) {
      throw new Error(`bad end marker 0x${marker.toString(16)}, expected 0xCAFE`);
    }
    const payloadLen = dataView.byteLength - 2;

    if (type === PACKET_TYPE.FAST) return parseFastPacket(dataView, payloadLen);
    if (type === PACKET_TYPE.EXTENDED) return parseExtendedPacket(dataView, payloadLen);
    if (type === PACKET_TYPE.INFO_HEADER) return parseInfoHeader(dataView, payloadLen);
    if (type === PACKET_TYPE.INFO_CHUNK) return parseInfoChunk(dataView, payloadLen);
    if (type === PACKET_TYPE.DEBUG) return parseDebugPacket(dataView, payloadLen);
    if (type === PACKET_TYPE.CMD) return parseCmdPacket(dataView, payloadLen);

    throw new Error(`Unknown packet type ${type}`);
  }

  // Longitudes actuales y heredadas: el firmware cargado todavía incluye yaw en FAST.
  const FIXED_PACKET_LENGTHS = {
    [PACKET_TYPE.FAST]: 35,
    [PACKET_TYPE.EXTENDED]: 66,
    [PACKET_TYPE.INFO_HEADER]: 15,
    [PACKET_TYPE.INFO_CHUNK]: 36,
    [PACKET_TYPE.DEBUG]: 48,
    [PACKET_TYPE.CMD]: 12,
    [PACKET_TYPE.CAMERA_HEADER]: 13
  };

  const VARIABLE_PACKET_LENGTHS = {
    [PACKET_TYPE.FAST]: [35, 39],
    [PACKET_TYPE.EXTENDED]: [59, 63, 66]
  };

  // Buffer acumulativo de flujo binario para reensamblar paquetes fragmentados/concatenados y resincronizar 0xCAFE
  function PacketStreamBuffer(maxBytes) {
    this.maxBytes = maxBytes || 65536;
    this.buf = new Uint8Array(0);
    this.discardedBytes = 0;
  }

  PacketStreamBuffer.prototype.reset = function () {
    this.buf = new Uint8Array(0);
  };

  PacketStreamBuffer.prototype.push = function (chunk) {
    const incoming = chunk instanceof Uint8Array
      ? chunk
      : (chunk instanceof ArrayBuffer ? new Uint8Array(chunk) : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    if (incoming.length === 0) return;

    const combined = new Uint8Array(this.buf.length + incoming.length);
    combined.set(this.buf, 0);
    combined.set(incoming, this.buf.length);

    if (combined.length > this.maxBytes) {
      const overflow = combined.length - this.maxBytes;
      this.discardedBytes += overflow;
      this.buf = combined.slice(overflow);
    } else {
      this.buf = combined;
    }
  };

  PacketStreamBuffer.prototype._discardOne = function (onError) {
    this.buf = this.buf.slice(1);
    this.discardedBytes++;
    if (onError) onError('Desincronización de trama: descartando 1 byte');
  };

  PacketStreamBuffer.prototype.drain = function (onPacket, onError) {
    while (this.buf.length > 0) {
      const type = this.buf[0];

      // CAMERA_CHUNK tiene longitud variable: 4 B de cabecera + len B de datos JPEG (sin end_marker)
      if (type === PACKET_TYPE.CAMERA_CHUNK) {
        if (this.buf.length < 4) break;
        const view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
        const chunkDataLen = view.getUint16(2, true);
        if (chunkDataLen === 0 || chunkDataLen > 8192) {
          this._discardOne(onError);
          continue;
        }
        const totalLen = 4 + chunkDataLen;
        if (this.buf.length < totalLen) break;
        const frameView = new DataView(this.buf.buffer, this.buf.byteOffset, totalLen);
        try {
          const pkt = parseFloatSatPacket(frameView);
          this.buf = this.buf.slice(totalLen);
          if (onPacket) onPacket(pkt);
        } catch (err) {
          this._discardOne(onError);
        }
        continue;
      }

      // CAMERA_HEADER (13 B sin end_marker)
      if (type === PACKET_TYPE.CAMERA_HEADER) {
        if (this.buf.length < 13) break;
        const frameView = new DataView(this.buf.buffer, this.buf.byteOffset, 13);
        try {
          const pkt = parseFloatSatPacket(frameView);
          this.buf = this.buf.slice(13);
          if (onPacket) onPacket(pkt);
        } catch (err) {
          this._discardOne(onError);
        }
        continue;
      }

      const candidateLengths = VARIABLE_PACKET_LENGTHS[type] || [FIXED_PACKET_LENGTHS[type]];
      if (!candidateLengths[0]) {
        this._discardOne(onError);
        continue;
      }

      let frameLen = 0;
      for (const candidateLen of candidateLengths) {
        if (this.buf.length < candidateLen) continue;

        const view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
        let markerOk = view.getUint16(candidateLen - 2, true) === END_MARKER;

        // EXTENDED conserva un marcador interno después de FAST en todos los formatos.
        if (markerOk && type === PACKET_TYPE.EXTENDED) {
          const fastEndMarkerOffset = candidateLen === 59 ? 33 : 37;
          markerOk = view.getUint16(fastEndMarkerOffset, true) === END_MARKER;
        }

        if (markerOk) {
          frameLen = candidateLen;
          break;
        }
      }

      if (!frameLen) {
        const maxCandidateLen = candidateLengths[candidateLengths.length - 1];
        if (this.buf.length < maxCandidateLen) {
          // Puede ser una trama válida fragmentada; esperar los bytes restantes.
          break;
        }
        this._discardOne(onError);
        continue;
      }

      const frameView = new DataView(this.buf.buffer, this.buf.byteOffset, frameLen);
      try {
        const pkt = parseFloatSatPacket(frameView);
        this.buf = this.buf.slice(frameLen);
        if (onPacket) onPacket(pkt);
      } catch (err) {
        this._discardOne(onError);
      }
    }
  };

  // Codifica un comando de texto con cabecera floatsat_msg_header_t (Shared/floatsat_types.h)
  function encodeFloatSatCommand(text) {
    const encoder = new TextEncoder();
    const payload = encoder.encode(text);
    const buffer = new ArrayBuffer(6 + payload.length);
    const view = new DataView(buffer);
    view.setUint16(0, CMD_MAGIC, true);
    view.setUint16(2, payload.length, true);
    view.setUint16(4, 0x00, true);
    new Uint8Array(buffer).set(payload, 6);
    return buffer;
  }

  const Protocol = {
    parseFloatSatPacket: parseFloatSatPacket,
    encodeFloatSatCommand: encodeFloatSatCommand,
    PacketStreamBuffer: PacketStreamBuffer,
    FIXED_PACKET_LENGTHS: FIXED_PACKET_LENGTHS
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.Protocol = Protocol;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Protocol;
  }
})(typeof window !== 'undefined' ? window : globalThis);
