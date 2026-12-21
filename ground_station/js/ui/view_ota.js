/*
 * Vista 4: Actualización de Firmware OTA.
 * Responsabilidad: Reservar la interfaz de OTA (prioridad P3 del proyecto).
 * Depende de: window.FloatSat.
 * Expone: window.FloatSat.UI.OTA.
 */
(function (root) {
  'use strict';

  const ViewOTA = {
    bind: function () {}
  };

  root.FloatSat = root.FloatSat || {};
  root.FloatSat.UI = root.FloatSat.UI || {};
  root.FloatSat.UI.OTA = ViewOTA;
})(window);
