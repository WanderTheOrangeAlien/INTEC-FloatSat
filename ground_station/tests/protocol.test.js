/*
 * Pruebas unitarias del decodificador y codificador de protocolo FloatSat.
 * Responsabilidad: Verificar decodificación de paquetes binarios y codificación de comandos sin DOM.
 * Depende de: ../js/protocol.js (y ../js/config.js).
 * Expone: Ejecutable directamente con `node tests/protocol.test.js`.
 */
'use strict';

const assert = require('assert');
const Protocol = require('../js/protocol.js');

// Convierte una cadena hexadecimal continua en DataView little-endian
function hexToView(hex) {
  const bytes = hex.match(/.{1,2}/g).map((b) => parseInt(b, 16));
  const u8 = new Uint8Array(bytes);
  return new DataView(u8.buffer);
}

// Fixtures originales migrados desde floatsat_ground_station_unified.html
function testOriginalFixtures() {
  // FAST (39 B): type(1) + ts(8) + orientation(12) + yaw(4, 90.0) + omega(4) + rw(4) + ref(4) + marker(2)
  const fastHex = '00e803000000000000cdcc4cbecdcccc3d00002a420000b4429a99993f0000c84100003442feca';
  const fastPkt = Protocol.parseFloatSatPacket(hexToView(fastHex));
  assert.strictEqual(fastPkt.type, 'FAST');
  assert(Math.abs(fastPkt.orientation.z - 42.5) < 0.1);
  assert(Math.abs(fastPkt.yaw - 90.0) < 0.1);
  assert(Math.abs(fastPkt.theta_ref - 45.0) < 0.1);

  // EXTENDED (63 B): FAST(39 B) + slow(22 B) + outer marker(2 B)
  const extHex = '01d007000000000000cdcc4cbecdcccc3d00002a420000b4429a99993f0000c84100003442feca009a99b93f0ad7a33db81e053f02008009440000a043feca';
  const extPkt = Protocol.parseFloatSatPacket(hexToView(extHex));
  assert.strictEqual(extPkt.type, 'EXTENDED');
  assert(Math.abs(extPkt.yaw - 90.0) < 0.1);
  assert.strictEqual(extPkt.slow.current_mission, 0);

  const camHdrHex = '0602e803010e200a0000344301';
  const camHdrPkt = Protocol.parseFloatSatPacket(hexToView(camHdrHex));
  assert.strictEqual(camHdrPkt.type, 'CAMERA_HEADER');
  assert.strictEqual(camHdrPkt.nchunks, 2);

  const chunk0Hex = '07000400ffd8ffe0';
  const chunk0Pkt = Protocol.parseFloatSatPacket(hexToView(chunk0Hex));
  assert.strictEqual(chunk0Pkt.type, 'CAMERA_CHUNK');
  assert.strictEqual(chunk0Pkt.index, 0);
  assert.strictEqual(chunk0Pkt.data.length, 4);

  const dbgRtcHex = '0403b80b0000000000000e200ffeca';
  const dbgRtcPkt = Protocol.parseFloatSatPacket(hexToView(dbgRtcHex));
  assert.strictEqual(dbgRtcPkt.type, 'DEBUG');
  assert.strictEqual(dbgRtcPkt.debug_id, 'RTC');
  assert.strictEqual(dbgRtcPkt.hours, 14);
  assert.strictEqual(dbgRtcPkt.minutes, 32);
}

testOriginalFixtures();

// Helpers para construir paquetes binarios exactos según Shared/fs_packets.h
function buildFastPacket(ts, yawDeg, w, rw, ref) {
  const buf = new ArrayBuffer(35);
  const v = new DataView(buf);
  const rad = (yawDeg * Math.PI) / 180;
  v.setUint8(0, 0x00);
  v.setBigUint64(1, BigInt(ts), true);
  v.setFloat32(9, Math.cos(rad), true);
  v.setFloat32(13, Math.sin(rad), true);
  v.setFloat32(17, 0.0, true);
  v.setFloat32(21, w, true);
  v.setFloat32(25, rw, true);
  v.setFloat32(29, ref, true);
  v.setUint16(33, 0xCAFE, true);
  return new Uint8Array(buf);
}

function buildExtendedPacket(ts, yawDeg, mission, kTheta, kP, kI, sunState, lightR, lightL) {
  const buf = new ArrayBuffer(59);
  const u8 = new Uint8Array(buf);
  u8.set(buildFastPacket(ts, yawDeg, 12.5, 4.0, 45.0), 0);
  const v = new DataView(buf);
  v.setUint8(0, 0x01);
  v.setUint8(35, mission);
  v.setFloat32(36, kTheta, true);
  v.setFloat32(40, kP, true);
  v.setFloat32(44, kI, true);
  v.setUint8(48, sunState);
  v.setFloat32(49, lightR, true);
  v.setFloat32(53, lightL, true);
  v.setUint16(57, 0xCAFE, true);
  return u8;
}

// EXTENDED actual (66 B): FAST con yaw (39 B) + slow con rtc_time (25 B) + marcador (2 B)
function buildExtendedRtcPacket(h, m, s) {
  const u8 = new Uint8Array(66);
  const legacy = hexToView('01d007000000000000cdcc4cbecdcccc3d00002a420000b4429a99993f0000c84100003442feca009a99b93f0ad7a33db81e053f02008009440000a043feca');
  u8.set(new Uint8Array(legacy.buffer).subarray(0, 61), 0);
  u8.set([h, m, s, 0xFE, 0xCA], 61);
  return u8;
}

function testExtendedRtcTime() {
  const bytes = buildExtendedRtcPacket(23, 5, 59);
  const pkt = Protocol.parseFloatSatPacket(new DataView(bytes.buffer));
  assert.deepStrictEqual(pkt.slow.rtc_time, { hours: 23, minutes: 5, seconds: 59 });
  assert(Math.abs(pkt.yaw - 90.0) < 0.1);
  assert.strictEqual(pkt.slow.light_l, 320);

  // Dos tramas seguidas, byte a byte: ninguna debe perder la sincronización
  const stream = new Protocol.PacketStreamBuffer();
  const decoded = [];
  [bytes, buildExtendedRtcPacket(0, 0, 0)].forEach(function (frame) {
    frame.forEach(function (b) {
      stream.push(new Uint8Array([b]));
      stream.drain((p) => decoded.push(p));
    });
  });
  assert.strictEqual(decoded.length, 2);
  assert.deepStrictEqual(decoded[1].slow.rtc_time, { hours: 0, minutes: 0, seconds: 0 });
  assert.strictEqual(stream.discardedBytes, 0);
}

testExtendedRtcTime();

function buildInfoPackets(text) {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 32;
  const nchunks = Math.ceil(bytes.length / chunkSize);
  const lastSize = bytes.length % chunkSize === 0 ? chunkSize : bytes.length % chunkSize;

  const hdr = new ArrayBuffer(15);
  const hv = new DataView(hdr);
  hv.setUint8(0, 0x02);
  hv.setBigUint64(1, 5000n, true);
  hv.setUint8(9, nchunks);
  hv.setUint8(10, lastSize);
  hv.setUint16(11, 0, true);
  hv.setUint16(13, 0xCAFE, true);

  const frames = [new Uint8Array(hdr)];
  for (let i = 0; i < nchunks; i++) {
    const c = new ArrayBuffer(36);
    const cu8 = new Uint8Array(c);
    const cv = new DataView(c);
    cv.setUint8(0, 0x03);
    cv.setUint8(1, i);
    const slice = bytes.subarray(i * chunkSize, (i + 1) * chunkSize);
    cu8.set(slice, 2);
    cv.setUint16(34, 0xCAFE, true);
    frames.push(cu8);
  }
  return frames;
}

function buildCmdPacket(cmdId, yaw, h, m, s, amount) {
  const buf = new ArrayBuffer(12);
  const v = new DataView(buf);
  v.setUint8(0, 0x05);
  v.setUint8(1, cmdId);
  v.setFloat32(2, yaw, true);
  v.setUint8(6, h);
  v.setUint8(7, m);
  v.setUint8(8, s);
  v.setUint8(9, amount);
  v.setUint16(10, 0xCAFE, true);
  return new Uint8Array(buf);
}

function testRealFirmwarePacketsAndStreamBuffer() {
  // 1. Real 35 B FAST con yaw = -60 deg
  const fastBytes = buildFastPacket(1234, -60.0, 5.5, 2.0, 30.0);
  const fast = Protocol.parseFloatSatPacket(new DataView(fastBytes.buffer));
  assert.strictEqual(fast.type, 'FAST');
  assert(Math.abs(fast.yaw - (-60.0)) < 0.01);
  assert(Math.abs(fast.theta_ref - 30.0) < 0.01);

  // 2. EXTENDED heredado de 59 B (sin yaw ni rtc_time)
  const extBytes = buildExtendedPacket(2000, 135.0, 1, -0.5, -0.012, -0.005, 2, 120.5, 98.25);
  const ext = Protocol.parseFloatSatPacket(new DataView(extBytes.buffer));
  assert.strictEqual(ext.type, 'EXTENDED');
  assert(Math.abs(ext.yaw - 135.0) < 0.01);
  assert.strictEqual(ext.slow.current_mission, 1);
  assert.strictEqual(ext.slow.sunchaser_state, 2);
  assert(Math.abs(ext.slow.light_r - 120.5) < 0.01);

  // 3. INFO_HEADER + INFO_CHUNK + CMD
  const infoFrames = buildInfoPackets('[INFO] Telemetry now active\n');
  const hdrPkt = Protocol.parseFloatSatPacket(new DataView(infoFrames[0].buffer));
  const chunkPkt = Protocol.parseFloatSatPacket(new DataView(infoFrames[1].buffer));
  assert.strictEqual(hdrPkt.type, 'INFO_HEADER');
  assert.strictEqual(hdrPkt.nchunks, 1);
  assert.strictEqual(chunkPkt.type, 'INFO_CHUNK');
  assert.strictEqual(chunkPkt.chunk_number, 0);

  const cmdBytes = buildCmdPacket(0x00, 90.0, 14, 30, 0, 2);
  const cmdPkt = Protocol.parseFloatSatPacket(new DataView(cmdBytes.buffer));
  assert.strictEqual(cmdPkt.type, 'CMD');
  assert.strictEqual(cmdPkt.photo_amount, 2);
  assert(Math.abs(cmdPkt.yaw - 90.0) < 0.01);

  // 4. Stream framing: basura + concatenación + fragmentación byte-a-byte
  const stream = new Protocol.PacketStreamBuffer();
  const garbage = new Uint8Array([0xAA, 0xBB, 0x00, 0x11, 0x22, 0xFF]);
  const combined = new Uint8Array(
    garbage.length + fastBytes.length + 3 + extBytes.length + infoFrames[0].length + infoFrames[1].length + cmdBytes.length
  );
  let off = 0;
  combined.set(garbage, off); off += garbage.length;
  combined.set(fastBytes, off); off += fastBytes.length;
  combined.set([0xDE, 0xAD, 0x01], off); off += 3; // Basura con byte 0x01 falso tipo EXTENDED
  combined.set(extBytes, off); off += extBytes.length;
  combined.set(infoFrames[0], off); off += infoFrames[0].length;
  combined.set(infoFrames[1], off); off += infoFrames[1].length;
  combined.set(cmdBytes, off); off += cmdBytes.length;

  const decoded = [];
  // Empujar en fragmentos impares de 7 bytes
  for (let i = 0; i < combined.length; i += 7) {
    stream.push(combined.subarray(i, Math.min(i + 7, combined.length)));
    stream.drain((pkt) => decoded.push(pkt));
  }

  assert.strictEqual(decoded.length, 5);
  assert.strictEqual(decoded[0].type, 'FAST');
  assert.strictEqual(decoded[1].type, 'EXTENDED');
  assert.strictEqual(decoded[2].type, 'INFO_HEADER');
  assert.strictEqual(decoded[3].type, 'INFO_CHUNK');
  assert.strictEqual(decoded[4].type, 'CMD');
  assert(stream.discardedBytes >= garbage.length + 3);
}

testRealFirmwarePacketsAndStreamBuffer();
console.log('[protocol.test.js] Todos los tests base y de stream framing pasaron OK.');
