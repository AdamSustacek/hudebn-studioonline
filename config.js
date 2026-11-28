/**
 * js/config.js
 * Centrální nastavení aplikace. Zde se dají snadno měnit výchozí hodnoty.
 */
(function (App) {
  'use strict';

  App.config = {
    // ---- Timeline ----
    pxPerSecDefault: 60,      // výchozí přiblížení (pixelů na sekundu)
    pxPerSecMin: 4,           // nejvíc oddáleno
    pxPerSecMax: 600,         // nejvíc přiblíženo
    headerWidth: 230,         // šířka levého sloupce s ovládáním stopy (px)
    trackHeight: 142,         // výška jedné stopy (px)
    minClipDuration: 0.05,    // nejkratší povolený klip (s)
    extraSeconds: 30,         // rezerva za koncem posledního klipu (s)
    minTimelineSeconds: 90,   // nejmenší zobrazená délka timeline (s)
    snapPx: 9,                // vzdálenost (px), na kterou se klipy "přichytí"
    maxFadeSeconds: 30,       // horní limit pro fade in/out v inspektoru

    // ---- Zvuk / ekvalizér ----
    eq: {
      bassFreq: 140,          // basy: low-shelf filtr (Hz)
      midFreq: 1200,          // středy: peaking filtr (Hz)
      midQ: 0.8,
      trebleFreq: 5000,       // výšky: high-shelf filtr (Hz)
      minDb: -15,
      maxDb: 15
    },
    trackVolumeMax: 1.5,      // max. hlasitost stopy (1 = 100 %)
    masterVolumeMax: 1.5,

    // ---- Historie (zpět / znovu) ----
    maxUndo: 100,

    // ---- Vykreslení vlny ----
    peaksPerSec: 400,         // rozlišení předpočítané vlny
    maxCanvasWidth: 8192,     // limit šířky canvasu jednoho klipu

    // ---- Export ----
    export: {
      format: 'mp3',
      bitrate: 192,
      sampleRate: 44100,
      normalize: false,
      fileName: 'muj-mix',
      normalizeTargetDb: -0.3
    },

    // Barvy klipů (cyklicky podle pořadí stopy)
    trackColors: ['#4cc2ff', '#ff7ab6', '#8be28b', '#ffb454', '#b79cff', '#4de0c8']
  };
})(window.App = window.App || {});
