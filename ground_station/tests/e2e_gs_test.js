/*
 * Prueba de integración automatizada de extremo a extremo (Ground Station JS <-> Simulador ESP32).
 * Verifica:
 *  1) Handshake automático (sys --invoke-cb on_bridge_active) al abrir WebSocket.
 *  2) Decodificación de FAST (35 B), EXTENDED (59 B), DEBUG (48 B), INFO_HEADER+CHUNK, CMD.
 *  3) Reensamblado de tramas fragmentadas, concatenadas y con bytes basura intercalados.
 *  4) Envío de telecomandos (control -a, mission) y confirmación en State.
 *  5) Watchdog >1500 ms sin paquetes -> cierre y reconexión automática con re-handshake.
 */
'use strict';

const assert = require('assert');
const { createSimulatorServer } = require('./esp32_ws_simulator.js');

// Entorno mínimo de navegador para cargar config.js, protocol.js, link.js, recorder.js, commands.js, state.js
global.window = global;
global.localStorage = {
  _map: new Map(),
  getItem(k) { return this._map.has(k) ? this._map.get(k) : null; },
  setItem(k, v) { this._map.set(k, String(v)); }
};

require('../js/config.js');
require('../js/protocol.js');
require('../js/link.js');
require('../js/recorder.js');
require('../js/commands.js');
require('../js/state.js');

const FS = global.FloatSat;

function waitFor(predicate, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const t = setInterval(() => {
      if (predicate()) {
        clearInterval(t);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(t);
        reject(new Error(`Timeout waiting for: ${label}`));
      }
    }, 30);
  });
}

async function run() {
  const sim = createSimulatorServer({ port: 0, faultTest: true, silentAfterMs: 900 });
  const port = await sim.start();
  console.log(`[E2E] Simulador escuchando en 127.0.0.1:${port}`);

  const logs = [];
  const infoTexts = [];
  const cmdsRx = [];
  const debugRx = [];
  let closeCount = 0;

  FS.Link.configure({
    onOpen: () => {
      FS.State.resetConnectionState();
      FS.State.connected = true;
    },
    onClose: () => {
      closeCount++;
      FS.State.resetConnectionState();
    },
    onPacket: (pkt) => {
      FS.State.handleDecodedPacket(pkt, {
        onInfoText: (txt) => infoTexts.push(txt),
        onCmd: (c) => cmdsRx.push(c),
        onDebug: (d) => debugRx.push(d)
      });
    },
    onText: (txt) => logs.push(txt),
    onLog: (lvl, msg) => logs.push(`[${lvl}] ${msg}`)
  });

  try {
    FS.Link.connect(`127.0.0.1:${port}`);

    // 1. Verificar handshake automático y recepción de todos los tipos de paquetes (incl. fragmentados/basura)
    await waitFor(() => sim.simState.bridgeActive, 3000, 'bridgeActive handshake');
    await waitFor(() => FS.State.telemetryRxCount >= 5 && infoTexts.length >= 1 && debugRx.length >= 1 && cmdsRx.length >= 1, 3000, 'all packet types decoded');

    assert(sim.simState.receivedCommands.some((c) => c.includes('sys --invoke-cb on_bridge_active')), 'Handshake no enviado');
    assert(infoTexts.some((t) => t.includes('Fragmented+Concatenated stream OK')), 'Fallo reensamblado INFO fragmentado tras basura');
    console.log('[E2E] Paso 1 OK: Handshake automático + FAST/EXTENDED/DEBUG/INFO/CMD con fragmentación y basura');

    // 2. Verificar envío de telecomandos y confirmación en telemetría
    assert(FS.Commands.setTargetAngle(45.0));
    assert(FS.Commands.setMission(1));
    await waitFor(() => FS.State.confirmedMission === 1 && Math.abs(FS.State.targetYaw - 45.0) < 0.2, 3000, 'mission & target angle confirmation');
    console.log('[E2E] Paso 2 OK: Telecomandos aplicados y confirmados por telemetría EXTENDED');

    // 3. Verificar watchdog (>1500 ms silencio -> cierre y reconexión automática)
    const prevConns = sim.simState.connectionCount;
    await waitFor(() => sim.simState.connectionCount > prevConns && closeCount >= 1, 6000, 'watchdog reconnect');
    await waitFor(() => FS.State.connected && FS.State.telemetryRxCount >= 3, 4000, 'telemetry resumed after reconnect');
    console.log('[E2E] Paso 3 OK: Watchdog detectó silencio >1500 ms, reabrió WebSocket con backoff y reanudó telemetría');
  } finally {
    FS.Link.closeActiveSocket();
    await sim.stop();
  }
}

run()
  .then(() => {
    console.log('[E2E] Suite completa aprobada.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('[E2E] FALLO:', err);
    process.exit(1);
  });
