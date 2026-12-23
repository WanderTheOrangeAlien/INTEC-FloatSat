/*
 * Simulador de puente ESP32 + STM32 (HTTP estático + servidor WebSocket RFC 6455 en /ws).
 * Emula paquetes binarios reales de Shared/fs_packets.h: FAST (39 B), EXTENDED (66 B),
 * DEBUG (48 B), INFO_HEADER (15 B), INFO_CHUNK (36 B), CMD (12 B), fragmentación,
 * concatenación, bytes basura intercalados y caídas de conexión para validar la GS.
 *
 * Uso:
 *   node Ground_station/tests/esp32_ws_simulator.js --port 8080 [--fault-test]
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const GS_ROOT = path.resolve(__dirname, '..');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

function encodeWsFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let pos = offset + 2;

    if (payloadLen === 126) {
      if (pos + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (payloadLen === 127) {
      if (pos + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(pos));
      pos += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + payloadLen > buffer.length) break;

    let maskKey = null;
    if (masked) {
      maskKey = buffer.subarray(pos, pos + 4);
      pos += 4;
    }

    const payload = Buffer.from(buffer.subarray(pos, pos + payloadLen));
    if (masked && maskKey) {
      for (let i = 0; i < payload.length; i++) {
        payload[i] ^= maskKey[i % 4];
      }
    }
    frames.push({ opcode, payload });
    offset = pos + payloadLen;
  }
  return { frames, remaining: buffer.subarray(offset) };
}

function wrap180(deg) {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  return d === -180 ? 180 : d;
}

function buildFastBuffer(state) {
  const buf = Buffer.alloc(39);
  const rad = (state.yaw * Math.PI) / 180;
  buf.writeUInt8(0x00, 0);
  buf.writeBigUInt64LE(BigInt(state.tsMs), 1);
  buf.writeFloatLE(Math.cos(rad), 9);
  buf.writeFloatLE(Math.sin(rad), 13);
  buf.writeFloatLE(0.0, 17);
  buf.writeFloatLE(state.yaw, 21);
  buf.writeFloatLE(state.angularVel, 25);
  buf.writeFloatLE(state.rwSpeed, 29);
  buf.writeFloatLE(state.targetYaw, 33);
  buf.writeUInt16LE(0xCAFE, 37);
  return buf;
}

function buildExtendedBuffer(state) {
  const buf = Buffer.alloc(66);
  const rtcSec = Math.floor(state.rtcBaseSec + (Date.now() - state.rtcSetAt) / 1000) % 86400;
  buildFastBuffer(state).copy(buf, 0);
  buf.writeUInt8(0x01, 0);
  buf.writeUInt8(state.mission, 39);
  buf.writeFloatLE(state.kTheta, 40);
  buf.writeFloatLE(state.kP, 44);
  buf.writeFloatLE(state.kI, 48);
  buf.writeUInt8(state.sunchaserState, 52);
  buf.writeFloatLE(state.lightR, 53);
  buf.writeFloatLE(state.lightL, 57);
  buf.writeUInt8(Math.floor(rtcSec / 3600), 61);
  buf.writeUInt8(Math.floor(rtcSec / 60) % 60, 62);
  buf.writeUInt8(rtcSec % 60, 63);
  buf.writeUInt16LE(0xCAFE, 64);
  return buf;
}

function buildDebugControlBuffer(state) {
  const buf = Buffer.alloc(48);
  buf.writeUInt8(0x04, 0);
  buf.writeUInt8(0x02, 1); // DEBUG_PACKET_ID_CONTROL
  buf.writeBigUInt64LE(BigInt(state.tsMs), 2);
  buf.writeFloatLE(state.yaw, 10);
  buf.writeFloatLE(state.targetYaw, 14);
  buf.writeFloatLE(state.angularVel, 18);
  buf.writeFloatLE(0.0, 22);
  buf.writeFloatLE(0.15, 26);
  buf.writeFloatLE(state.rwSpeed, 30);
  buf.writeUInt16LE(0xCAFE, 46);
  return buf;
}

function buildInfoFrames(tsMs, text) {
  const bytes = Buffer.from(text, 'utf8');
  const chunkSize = 32;
  const nchunks = Math.max(1, Math.ceil(bytes.length / chunkSize));
  const lastSize = bytes.length === 0 ? 1 : (bytes.length % chunkSize === 0 ? chunkSize : bytes.length % chunkSize);

  const hdr = Buffer.alloc(15);
  hdr.writeUInt8(0x02, 0);
  hdr.writeBigUInt64LE(BigInt(tsMs), 1);
  hdr.writeUInt8(nchunks, 9);
  hdr.writeUInt8(lastSize, 10);
  hdr.writeUInt16LE(0, 11);
  hdr.writeUInt16LE(0xCAFE, 13);

  const frames = [hdr];
  for (let i = 0; i < nchunks; i++) {
    const c = Buffer.alloc(36);
    c.writeUInt8(0x03, 0);
    c.writeUInt8(i, 1);
    const slice = bytes.subarray(i * chunkSize, (i + 1) * chunkSize);
    slice.copy(c, 2);
    c.writeUInt16LE(0xCAFE, 34);
    frames.push(c);
  }
  return frames;
}

function buildCmdBuffer(yaw) {
  const buf = Buffer.alloc(12);
  buf.writeUInt8(0x05, 0);
  buf.writeUInt8(0x00, 1);
  buf.writeFloatLE(yaw, 2);
  buf.writeUInt8(12, 6);
  buf.writeUInt8(0, 7);
  buf.writeUInt8(0, 8);
  buf.writeUInt8(1, 9);
  buf.writeUInt16LE(0xCAFE, 10);
  return buf;
}

function createSimulatorServer(options) {
  const opts = Object.assign({ port: 8080, faultTest: false, silentAfterMs: 0 }, options || {});

  const simState = {
    tsMs: 100,
    yaw: 0.0,
    targetYaw: 0.0,
    angularVel: 0.0,
    rwSpeed: 10.0,
    mission: 0,
    controlEnabled: true,
    kTheta: -0.5,
    kP: -0.01230458266,
    kI: -0.00499678814,
    sunchaserState: 0,
    lightR: 180.0,
    lightL: 165.0,
    rtcBaseSec: 0,
    rtcSetAt: Date.now(),
    bridgeActive: false,
    photos: [],
    receivedCommands: [],
    connectionCount: 0
  };

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    const relPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    const filePath = path.resolve(GS_ROOT, relPath);
    if (!filePath.startsWith(GS_ROOT)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(data);
    });
  });

  const clients = new Set();

  server.on('upgrade', (req, socket) => {
    if (!req.url || !req.url.startsWith('/ws')) {
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    simState.connectionCount++;
    const client = {
      socket,
      rxBuf: Buffer.alloc(0),
      connectedAt: Date.now(),
      faultInjected: false,
      dropTriggered: false,
      paused: false
    };
    clients.add(client);

    const sendBin = (buf) => {
      if (!socket.destroyed && !client.paused) {
        socket.write(encodeWsFrame(0x02, buf));
      }
    };
    const sendText = (str) => {
      if (!socket.destroyed && !client.paused) {
        socket.write(encodeWsFrame(0x01, Buffer.from(str, 'utf8')));
      }
    };

    const handleCliCommand = (cmdStr) => {
      simState.receivedCommands.push(cmdStr);
      if (cmdStr.includes('sys --invoke-cb on_bridge_active')) {
        simState.bridgeActive = true;
        sendText('\x1b[0;32m[CORE] Telemetry now active\x1b[0m\n');
        buildInfoFrames(simState.tsMs, '[INFO] Bridge active handshake OK\n').forEach(sendBin);
        return;
      }
      const rtcMatch = cmdStr.match(/--set-rtc="?\S+ (\d+):(\d+):(\d+)/);
      if (rtcMatch) {
        simState.rtcBaseSec = Number(rtcMatch[1]) * 3600 + Number(rtcMatch[2]) * 60 + Number(rtcMatch[3]);
        simState.rtcSetAt = Date.now();
        return;
      }
      if (cmdStr.startsWith('mission ')) {
        const m = parseInt(cmdStr.split(/\s+/)[1], 10);
        if (!Number.isNaN(m)) {
          simState.mission = m;
          sendText(`\x1b[0;32m[CORE] Mission changed to ${m}\x1b[0m\n`);
        }
        return;
      }
      if (cmdStr.startsWith('control ')) {
        if (cmdStr.includes('-e')) simState.controlEnabled = true;
        if (cmdStr.includes('-d')) simState.controlEnabled = false;
        const aMatch = cmdStr.match(/-a\s+(-?\d+(?:\.\d+)?)/);
        if (aMatch) simState.targetYaw = wrap180(parseFloat(aMatch[1]));
        const pMatch = cmdStr.match(/-p\s+([^,\s]+),([^,\s]+),([^,\s]+)/);
        if (pMatch) {
          simState.kTheta = parseFloat(pMatch[1]);
          simState.kP = parseFloat(pMatch[2]);
          simState.kI = parseFloat(pMatch[3]);
        }
        if (cmdStr.includes('-i')) {
          buildInfoFrames(simState.tsMs, `[CORE] (INFO_CONTROL) Angle: ${simState.targetYaw.toFixed(1)}\n`).forEach(sendBin);
        }
        return;
      }
      if (cmdStr.includes('sys --reset')) {
        simState.tsMs = 10;
        simState.bridgeActive = false;
        sendText('\x1b[0;32m[CORE] sysctl: Rebooting...\x1b[0m\n');
        return;
      }
      const addMatch = cmdStr.match(/^photo add -a (\S+) -n (\d+) -t (\S+)$/);
      if (addMatch) {
        simState.photos.push({ angle: parseFloat(addMatch[1]), amount: Number(addMatch[2]), time: addMatch[3] });
        return;
      }
      if (cmdStr === 'photo reset') {
        simState.photos = [];
        return;
      }
      if (cmdStr === 'photo -i') {
        // Mismo formato que Core_PrintPhotoInfo: un mensaje por línea, separados por NUL
        const lines = ['Time     | Angle    | Amount       |\n', '---------|----------|--------------|\n'].concat(
          simState.photos.map((p) => `${p.time} | ${p.angle.toFixed(2).padStart(8)} | ${String(p.amount).padStart(12)}\n`));
        sendText(lines.slice(0, 3).join('\0') + '\0');
        if (lines.length > 3) sendText(lines.slice(3).join('\0') + '\0');
        return;
      }
      if (cmdStr.includes('photo take')) {
        sendBin(buildCmdBuffer(simState.yaw));
      }
    };

    socket.on('data', (chunk) => {
      client.rxBuf = Buffer.concat([client.rxBuf, chunk]);
      const { frames, remaining } = decodeWsFrames(client.rxBuf);
      client.rxBuf = remaining;

      for (const f of frames) {
        if (f.opcode === 0x08) {
          socket.end(encodeWsFrame(0x08, Buffer.alloc(0)));
          clients.delete(client);
          return;
        }
        if (f.opcode === 0x09) {
          socket.write(encodeWsFrame(0x0a, f.payload));
          continue;
        }
        if (f.opcode === 0x02 && f.payload.length >= 6) {
          const magic = f.payload.readUInt16LE(0);
          const len = f.payload.readUInt16LE(2);
          if (magic === 0xCAFE && 6 + len <= f.payload.length) {
            const cmdStr = f.payload.subarray(6, 6 + len).toString('utf8');
            handleCliCommand(cmdStr);
          }
        } else if (f.opcode === 0x01) {
          handleCliCommand(f.payload.toString('utf8'));
        }
      }
    });

    socket.on('close', () => clients.delete(client));
    socket.on('error', () => clients.delete(client));
  });

  let tick = 0;
  const loopTimer = setInterval(() => {
    tick++;
    simState.tsMs += 40; // 25 Hz
    if (simState.controlEnabled) {
      const err = wrap180(simState.targetYaw - simState.yaw);
      simState.angularVel = Math.max(-90, Math.min(90, err * 1.8));
      simState.yaw = wrap180(simState.yaw + simState.angularVel * 0.04);
      simState.rwSpeed = Math.max(-50, Math.min(50, simState.rwSpeed + (-err * 0.05)));
    }
    simState.lightR = 200 + 80 * Math.sin(tick * 0.1);
    simState.lightL = 200 - 80 * Math.sin(tick * 0.1);

    for (const client of clients) {
      if (client.socket.destroyed || client.paused) continue;

      // Simular caída silenciosa para probar watchdog (>1500 ms sin paquetes)
      if (opts.silentAfterMs > 0 && simState.connectionCount === 1 && !client.dropTriggered &&
          (Date.now() - client.connectedAt) >= opts.silentAfterMs) {
        client.dropTriggered = true;
        client.paused = true;
        continue;
      }

      if (!simState.bridgeActive) {
        // Heartbeat 10 Hz EXTENDED antes de on_bridge_active (tick cada 40 ms -> cada 2-3 ticks)
        if (tick % 3 === 0) {
          client.socket.write(encodeWsFrame(0x02, buildExtendedBuffer(simState)));
        }
        continue;
      }

      // Inyección de fallos: basura intercalada + paquete EXTENDED fragmentado + concatenado
      if (opts.faultTest && !client.faultInjected && tick % 5 === 0) {
        client.faultInjected = true;
        const garbage = Buffer.from([0xDE, 0xAD, 0x01, 0xAA, 0xFF]);
        const ext = buildExtendedBuffer(simState);
        const fast = buildFastBuffer(simState);
        const dbg = buildDebugControlBuffer(simState);
        const cmd = buildCmdBuffer(simState.yaw);
        const info = buildInfoFrames(simState.tsMs, '[INFO] Fragmented+Concatenated stream OK\n');
        const fullBurst = Buffer.concat([garbage, ext, fast, dbg, ...info, cmd]);

        // Fragmentar en trozos irregulares de 11 bytes por WebSocket
        for (let i = 0; i < fullBurst.length; i += 11) {
          client.socket.write(encodeWsFrame(0x02, fullBurst.subarray(i, Math.min(i + 11, fullBurst.length))));
        }
        continue;
      }

      if (tick % 3 === 0) {
        // EXTENDED (10 Hz) + DEBUG
        client.socket.write(encodeWsFrame(0x02, Buffer.concat([buildExtendedBuffer(simState), buildDebugControlBuffer(simState)])));
      } else {
        // FAST (25 Hz)
        client.socket.write(encodeWsFrame(0x02, buildFastBuffer(simState)));
      }
    }
  }, 40);

  return {
    server,
    simState,
    start: () => new Promise((resolve) => server.listen(opts.port, '127.0.0.1', () => resolve(server.address().port))),
    stop: () => new Promise((resolve) => {
      clearInterval(loopTimer);
      for (const c of clients) c.socket.destroy();
      server.close(() => resolve());
    })
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const portIdx = args.indexOf('--port');
  const port = portIdx >= 0 ? parseInt(args[portIdx + 1], 10) : 8080;
  const faultTest = args.includes('--fault-test');

  const sim = createSimulatorServer({ port, faultTest });
  sim.start().then((actualPort) => {
    console.log(`[ESP32-SIM] Ground Station HTTP: http://127.0.0.1:${actualPort}/`);
    console.log(`[ESP32-SIM] WebSocket endpoint:  ws://127.0.0.1:${actualPort}/ws (faultTest=${faultTest})`);
  });
}

module.exports = { createSimulatorServer };
