/**
 * js/main.js
 * Vstupní bod: propojuje tlačítka, klávesové zkratky, import souborů,
 * přehrávání (transport) a jednotlivé moduly aplikace.
 */
(function (App) {
  'use strict';

  const { $, formatTime, toast } = App.helpers;
  const cfg = App.config;
  const Store = App.store;
  const Engine = App.engine;
  const Timeline = App.timeline;

  /* ================================================================== přehrávání */

  const Transport = {};
  let ui = {};

  Transport.play = function () {
    if (!Store.hasClips()) {
      toast('Nejdřív přidej nějakou hudbu (tlačítko Importovat nebo přetažení souboru).', true);
      return;
    }
    let from = Store.playhead;
    if (from >= Store.projectDuration() - 0.05) from = 0; // na konci se začíná znovu
    Engine.play(Store.project, Store.buffers, from);
    Timeline.setPlayhead(from);
    ui.play.textContent = '❚❚';
  };

  Transport.pause = function () {
    if (Engine.isPlaying()) Timeline.setPlayhead(Engine.pause());
    ui.play.textContent = '▶';
  };

  Transport.toggle = function () {
    if (Engine.isPlaying()) Transport.pause();
    else Transport.play();
  };

  Transport.seek = function (time) {
    Timeline.setPlayhead(time);
    if (Engine.isPlaying()) Engine.play(Store.project, Store.buffers, Store.playhead);
  };

  Transport.stop = function () {
    Transport.pause();
    Timeline.setPlayhead(0);
    $('#timeline-scroll').scrollLeft = 0;
  };

  /** Po úpravě klipů za běhu přehrávání znovu naplánuje zvuk od aktuální pozice */
  Transport.restart = function () {
    if (Engine.isPlaying()) Engine.restart(Store.project, Store.buffers);
  };

  App.transport = Transport;

  /* ================================================================== zobrazení */

  function updateTimeDisplay() {
    ui.time.innerHTML = formatTime(Store.playhead) + ' <span>/ ' + formatTime(Store.projectDuration()) + '</span>';
  }

  function updateHistoryButtons() {
    ui.undo.disabled = !Store.canUndo();
    ui.redo.disabled = !Store.canRedo();
  }

  /** Nastaví master posuvníky podle stavu projektu (po zpět/znovu) */
  function syncMasterControls() {
    const m = Store.project.master;
    ui.masterVolume.value = m.volume;
    ui.masterVolumeOut.textContent = Math.round(m.volume * 100) + ' %';
    ui.masterBass.value = m.bass;
    ui.masterBassOut.textContent = fmtDb(m.bass);
    ui.masterTreble.value = m.treble;
    ui.masterTrebleOut.textContent = fmtDb(m.treble);
    ui.limiter.checked = m.limiter !== false;
  }

  function fmtDb(v) {
    const r = Math.round(v * 10) / 10;
    return (r > 0 ? '+' : '') + r + ' dB';
  }

  /** Malé spektrum vedle master ovládání */
  function drawSpectrum() {
    const canvas = ui.spectrum;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    const analyser = Engine.getAnalyser();
    if (!analyser) return;
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(data);
    const bars = 30;
    const barWidth = canvas.width / bars;
    g.fillStyle = '#4cc2ff';
    for (let i = 0; i < bars; i++) {
      // spodní pásma (basy) dostanou víc místa -> logaritmické rozdělení
      const index = Math.floor(Math.pow(i / bars, 1.8) * (data.length - 1));
      const h = (data[index] / 255) * canvas.height;
      g.fillRect(i * barWidth + 1, canvas.height - h, barWidth - 2, h);
    }
  }

  /** Smyčka vykreslování: kurzor při přehrávání + spektrum */
  function tick() {
    if (Engine.isPlaying() && !Timeline.scrubbing) {
      const position = Engine.getPosition();
      const end = Store.projectDuration();
      if (position >= end + 0.05) {
        Transport.pause();
        Timeline.setPlayhead(end);
      } else {
        Timeline.setPlayhead(position);
        if (ui.follow.checked) Timeline.followPlayhead();
      }
    }
    drawSpectrum();
    requestAnimationFrame(tick);
  }

  /* ================================================================== import souborů */

  function showLoading(text) {
    $('#loading-text').textContent = text;
    $('#loading').hidden = false;
  }

  function hideLoading() {
    $('#loading').hidden = true;
  }

  function isAudioFile(file) {
    return /^audio\//.test(file.type) || /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm)$/i.test(file.name);
  }

  function stripExtension(name) {
    return name.replace(/\.[^.]+$/, '');
  }

  function emptyTrackOrNew() {
    return Store.project.tracks.find((t) => !t.clips.length) || Store.addTrack();
  }

  /**
   * Načte soubory a vloží je na timeline.
   * target = { trackId, time } (při puštění na konkrétní stopu) nebo null.
   */
  async function importFiles(fileList, target) {
    const files = Array.from(fileList).filter(isAudioFile);
    if (!files.length) {
      toast('Tohle nevypadá jako zvukový soubor.', true);
      return;
    }
    const wasEmpty = !Store.hasClips();

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      showLoading('Načítám ' + (i + 1) + '/' + files.length + ': ' + file.name);
      try {
        const audio = await Engine.decode(await file.arrayBuffer());
        const bufferId = Store.addBuffer(stripExtension(file.name), audio);
        const useTarget = i === 0 && target && Store.getTrack(target.trackId);
        const trackId = useTarget ? target.trackId : emptyTrackOrNew().id;
        const start = target ? target.time : 0;
        const clipId = Store.addClip(bufferId, trackId, start);
        Store.select(clipId);
      } catch (error) {
        console.error(error);
        toast('Soubor „' + file.name + '“ se nepodařilo načíst.', true);
      }
    }
    hideLoading();
    if (wasEmpty && Store.hasClips()) Timeline.fitToProject();
  }

  /* ================================================================== editační příkazy */

  function doSplit() {
    if (!Store.splitAt(Store.playhead)) {
      toast('Kurzor musí být uvnitř klipu. Klikni do klipu nebo do ruleru a zkus to znovu.', true);
    }
  }

  function doDelete(ripple) {
    if (!Store.selectedClipId) {
      toast('Nejdřív vyber klip kliknutím.', true);
      return;
    }
    Store.deleteClip(Store.selectedClipId, ripple);
  }

  function doDuplicate() {
    if (!Store.selectedClipId) {
      toast('Nejdřív vyber klip kliknutím.', true);
      return;
    }
    Store.duplicateClip(Store.selectedClipId);
  }

  /* ================================================================== zapojení UI */

  function bindMasterSlider(input, output, key, format) {
    input.addEventListener('input', () => {
      const v = Number(input.value);
      output.textContent = format(v);
      Store.mutate((p) => { p.master[key] = v; }, { structural: false, coalesce: 'master:' + key });
    });
    input.addEventListener('dblclick', () => {
      input.value = key === 'volume' ? 1 : 0;
      input.dispatchEvent(new Event('input'));
    });
  }

  function bindUi() {
    ui = {
      play: $('#btn-play'), time: $('#time-display'),
      undo: $('#btn-undo'), redo: $('#btn-redo'),
      follow: $('#chk-follow'), spectrum: $('#spectrum'),
      masterVolume: $('#master-volume'), masterVolumeOut: $('#master-volume-out'),
      masterBass: $('#master-bass'), masterBassOut: $('#master-bass-out'),
      masterTreble: $('#master-treble'), masterTrebleOut: $('#master-treble-out'),
      limiter: $('#chk-limiter')
    };

    const fileInput = $('#file-input');
    $('#btn-import').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      importFiles(fileInput.files, null);
      fileInput.value = '';
    });

    $('#btn-play').addEventListener('click', Transport.toggle);
    $('#btn-stop').addEventListener('click', Transport.stop);
    $('#btn-home').addEventListener('click', () => {
      Transport.seek(0);
      $('#timeline-scroll').scrollLeft = 0;
    });

    $('#btn-split').addEventListener('click', doSplit);
    $('#btn-duplicate').addEventListener('click', doDuplicate);
    $('#btn-delete').addEventListener('click', () => doDelete(false));
    ui.undo.addEventListener('click', () => Store.undo());
    ui.redo.addEventListener('click', () => Store.redo());
    $('#btn-export').addEventListener('click', App.exportDialog.open);
    $('#btn-add-track').addEventListener('click', () => Store.addTrack());

    $('#btn-zoom-in').addEventListener('click', () => Timeline.zoomBy(1.4));
    $('#btn-zoom-out').addEventListener('click', () => Timeline.zoomBy(1 / 1.4));
    $('#btn-zoom-fit').addEventListener('click', () => Timeline.fitToProject());

    $('#chk-snap').addEventListener('change', (e) => { Store.snapEnabled = e.target.checked; });

    bindMasterSlider(ui.masterVolume, ui.masterVolumeOut, 'volume', (v) => Math.round(v * 100) + ' %');
    bindMasterSlider(ui.masterBass, ui.masterBassOut, 'bass', fmtDb);
    bindMasterSlider(ui.masterTreble, ui.masterTrebleOut, 'treble', fmtDb);
    ui.limiter.addEventListener('change', () => {
      Store.mutate((p) => { p.master.limiter = ui.limiter.checked; }, { structural: false });
    });

    // Tlačítka po kliknutí ztratí fokus, aby mezerník vždy ovládal přehrávání
    document.addEventListener('click', (e) => {
      if (e.target.closest('button')) e.target.closest('button').blur();
    });
  }

  function bindKeyboard() {
    document.addEventListener('keydown', (e) => {
      const tag = e.target.tagName;
      const typing = tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && /text|number/.test(e.target.type));
      if (typing || $('#export-dialog').open) return;

      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (ctrl && key === 'z' && !e.shiftKey) { e.preventDefault(); Store.undo(); return; }
      if (ctrl && (key === 'y' || (key === 'z' && e.shiftKey))) { e.preventDefault(); Store.redo(); return; }
      if (ctrl && key === 'b') { e.preventDefault(); doSplit(); return; }
      if (ctrl && key === 'd') { e.preventDefault(); doDuplicate(); return; }
      if (ctrl && key === 'o') { e.preventDefault(); $('#file-input').click(); return; }
      if (ctrl) return;

      if (e.key === ' ') { e.preventDefault(); Transport.toggle(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); doDelete(e.shiftKey); }
      else if (e.key === 'Home') { Transport.seek(0); $('#timeline-scroll').scrollLeft = 0; }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); Transport.seek(Math.max(0, Store.playhead - (e.shiftKey ? 5 : 1))); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); Transport.seek(Store.playhead + (e.shiftKey ? 5 : 1)); }
      else if (e.key === '+' || e.key === '=') { Timeline.zoomBy(1.4); }
      else if (e.key === '-') { Timeline.zoomBy(1 / 1.4); }
    });
  }

  /** Přetahování souborů do okna */
  function bindDragAndDrop() {
    const overlay = $('#drop-overlay');
    let depth = 0;
    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');

    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      overlay.classList.add('visible');
    });
    window.addEventListener('dragover', (e) => {
      if (hasFiles(e)) e.preventDefault();
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) overlay.classList.remove('visible');
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      overlay.classList.remove('visible');
      importFiles(e.dataTransfer.files, Timeline.hitTest(e.clientX, e.clientY));
    });
  }

  /* ================================================================== start */

  function init() {
    bindUi();
    Timeline.init();
    App.inspector.init();
    App.exportDialog.init();

    Timeline.callbacks.seek = Transport.seek;
    Timeline.callbacks.restartIfPlaying = Transport.restart;

    Store.on('change', (e) => {
      if (e.structural) {
        Timeline.render();
        App.inspector.update();
        updateTimeDisplay();
        Transport.restart();
        if (e.restored) syncMasterControls();
      } else {
        Engine.updateLive(Store.project);
      }
    });
    Store.on('selection', () => {
      Timeline.updateSelection();
      App.inspector.update();
    });
    Store.on('history', updateHistoryButtons);
    Store.on('playhead', updateTimeDisplay);

    // Výchozí prázdné stopy
    Store.addTrackSilently('Stopa 1');
    Store.addTrackSilently('Stopa 2');

    Timeline.render();
    App.inspector.update();
    syncMasterControls();
    updateHistoryButtons();
    updateTimeDisplay();

    bindKeyboard();
    bindDragAndDrop();
    requestAnimationFrame(tick);
  }

  document.addEventListener('DOMContentLoaded', init);
})(window.App = window.App || {});
