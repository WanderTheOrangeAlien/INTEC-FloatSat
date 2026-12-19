# FloatSat Ground Station

Estación terrena offline para FloatSat basada en HTML/CSS/JavaScript clásico (`file://`, sin bundler ni dependencias externas).

## Abrir y conectar
- Doble clic en `ground_station/index.html` para abrir directamente en el navegador.
- Configurar la IP de la ESP32 desde **Configurar IP** (por defecto `floatsat.local` o `192.168.4.1` en modo AP).

## Pruebas unitarias de protocolo
```bash
node tests/protocol.test.js
```
