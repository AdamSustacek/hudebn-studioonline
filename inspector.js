/**
 * js/inspector.js
 * Spodní panel s vlastnostmi vybraného klipu (hlasitost, fade in/out, název, časy).
 */
(function (App) {
  'use strict';

  const { $, clamp, formatTime } = App.helpers;
  const cfg = App.config;
  const Store = App.store;

  const Inspector = {};
  let ui = {};

  const fmtPercent = (v) => Math.round(v * 100) + ' %';
  const fmtSeconds = (v) => v.toFixed(2) + ' s';

  /** Zapíše změnu klipu (jeden krok zpět za celé tažení posuvníku) */
  function changeClip(clipId, key, fn) {
    Store.mutate((p) => {
      p.tracks.forEach((t) => t.clips.forEach((c) => { if (c.id === clipId) fn(c); }));
    }, { structural: false, coalesce: 'clip:' + clipId + ':' + key });
    App.timeline.refreshClip(clipId);
  }

  /** Naplní panel podle aktuálně vybraného klipu */
  Inspector.update = function () {
    const found = Store.findClip(Store.selectedClipId);
    ui.empty.hidden = !!found;
    ui.body.hidden = !found;
    if (!found) return;

    const c = found.clip;
    ui.name.value = c.name;

    ui.gain.value = c.gain;
    ui.gainOut.textContent = fmtPercent(c.gain);

    const fadeMax = Math.min(cfg.maxFadeSeconds, c.duration);
    ui.fadeIn.max = fadeMax;
    ui.fadeIn.value = c.fadeIn;
    ui.fadeInOut.textContent = fmtSeconds(c.fadeIn);
    ui.fadeOut.max = fadeMax;
    ui.fadeOut.value = c.fadeOut;
    ui.fadeOutOut.textContent = fmtSeconds(c.fadeOut);

    ui.info.textContent = formatTime(c.start) + ' → ' + formatTime(c.start + c.duration) + '  (délka ' + formatTime(c.duration) + ')';
  };

  Inspector.init = function () {
    ui = {
      empty: $('#inspector-empty'),
      body: $('#inspector-body'),
      name: $('#clip-name'),
      gain: $('#clip-gain'), gainOut: $('#clip-gain-out'),
      fadeIn: $('#clip-fadein'), fadeInOut: $('#clip-fadein-out'),
      fadeOut: $('#clip-fadeout'), fadeOutOut: $('#clip-fadeout-out'),
      info: $('#clip-info')
    };

    ui.name.addEventListener('change', () => {
      const id = Store.selectedClipId;
      if (!id) return;
      Store.mutate((p) => {
        p.tracks.forEach((t) => t.clips.forEach((c) => { if (c.id === id) c.name = ui.name.value.trim() || c.name; }));
      });
    });

    ui.gain.addEventListener('input', () => {
      const id = Store.selectedClipId;
      if (!id) return;
      const v = Number(ui.gain.value);
      ui.gainOut.textContent = fmtPercent(v);
      changeClip(id, 'gain', (c) => { c.gain = v; });
    });

    ui.fadeIn.addEventListener('input', () => {
      const id = Store.selectedClipId;
      if (!id) return;
      let applied = 0;
      changeClip(id, 'fadeIn', (c) => {
        c.fadeIn = clamp(Number(ui.fadeIn.value), 0, c.duration - c.fadeOut);
        applied = c.fadeIn;
      });
      ui.fadeIn.value = applied;
      ui.fadeInOut.textContent = fmtSeconds(applied);
    });

    ui.fadeOut.addEventListener('input', () => {
      const id = Store.selectedClipId;
      if (!id) return;
      let applied = 0;
      changeClip(id, 'fadeOut', (c) => {
        c.fadeOut = clamp(Number(ui.fadeOut.value), 0, c.duration - c.fadeIn);
        applied = c.fadeOut;
      });
      ui.fadeOut.value = applied;
      ui.fadeOutOut.textContent = fmtSeconds(applied);
    });

    // Po puštění posuvníku se přehrávání znovu naplánuje, aby zaznělo nové nastavení
    [ui.gain, ui.fadeIn, ui.fadeOut].forEach((input) => {
      input.addEventListener('change', () => App.timeline.callbacks.restartIfPlaying());
    });
  };

  App.inspector = Inspector;
})(window.App = window.App || {});
