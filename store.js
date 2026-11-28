/**
 * js/store.js
 * Stav projektu (stopy, klipy, nastavení) + historie zpět/znovu + editační operace.
 *
 * Model:
 *   project.tracks[] = { id, name, volume, mute, solo, bass, mid, treble, clips[] }
 *   clip = { id, bufferId, name, start, offset, duration, gain, fadeIn, fadeOut }
 *     start    – kde klip začíná na timeline (s)
 *     offset   – odkud se čte v původní nahrávce (s)  -> díky tomu funguje ořez a střih
 *     duration – jak dlouhý je klip (s)
 *
 * Samotné nahrávky (AudioBuffer) se do historie neukládají – jsou neměnné
 * a uložené v Store.buffers; klipy se na ně jen odkazují přes bufferId.
 */
(function (App) {
  'use strict';

  const { uid, clamp } = App.helpers;
  const cfg = App.config;
  const EPS = 0.01;

  const Store = {
    project: { tracks: [], master: { volume: 1, bass: 0, treble: 0, limiter: true } },
    buffers: new Map(), // bufferId -> { id, name, audioBuffer, peaks }
    selectedClipId: null,
    playhead: 0,        // pozice kurzoru na timeline (s)
    snapEnabled: true,
    _undo: [],
    _redo: [],
    _coalesceKey: null,
    _coalesceTime: 0,
    _listeners: {}
  };

  /* ------------------------------------------------------------------ události */

  Store.on = function (event, fn) {
    (this._listeners[event] = this._listeners[event] || []).push(fn);
  };

  Store.emit = function (event, data) {
    (this._listeners[event] || []).forEach((fn) => fn(data));
  };

  /* ------------------------------------------------------------------ historie */

  Store._snapshot = function () {
    return JSON.stringify(this.project);
  };

  Store._pushUndo = function () {
    this._undo.push(this._snapshot());
    if (this._undo.length > cfg.maxUndo) this._undo.shift();
    this._redo = [];
    this.emit('history');
  };

  /**
   * Provede změnu projektu a zapíše ji do historie.
   * opts.structural = false  -> změna jen parametrů (posuvníky), UI se nepřekresluje celé
   * opts.coalesce = 'klíč'   -> rychlé po sobě jdoucí změny (tažení posuvníku) = jeden krok zpět
   */
  Store.mutate = function (fn, opts) {
    opts = opts || {};
    const structural = opts.structural !== false;
    const now = Date.now();
    const merge = opts.coalesce && opts.coalesce === this._coalesceKey && now - this._coalesceTime < 900;
    if (!merge) this._pushUndo();
    this._coalesceKey = opts.coalesce || null;
    this._coalesceTime = now;
    fn(this.project);
    this.emit('change', { structural: structural });
  };

  Store._restore = function (json) {
    this.project = JSON.parse(json);
    if (this.selectedClipId && !this.findClip(this.selectedClipId)) this.selectedClipId = null;
    this._coalesceKey = null;
    this.emit('change', { structural: true, restored: true });
    this.emit('selection');
    this.emit('history');
  };

  Store.undo = function () {
    if (!this._undo.length) return false;
    this._redo.push(this._snapshot());
    this._restore(this._undo.pop());
    return true;
  };

  Store.redo = function () {
    if (!this._redo.length) return false;
    this._undo.push(this._snapshot());
    this._restore(this._redo.pop());
    return true;
  };

  Store.canUndo = function () { return this._undo.length > 0; };
  Store.canRedo = function () { return this._redo.length > 0; };

  /* ------------------------------------------------------------------ vyhledávání */

  /** Najde klip v daném projektu -> { track, clip, index } nebo null */
  function locate(project, clipId) {
    for (const track of project.tracks) {
      const index = track.clips.findIndex((c) => c.id === clipId);
      if (index !== -1) return { track: track, clip: track.clips[index], index: index };
    }
    return null;
  }

  Store.findClip = function (clipId) {
    return clipId ? locate(this.project, clipId) : null;
  };

  Store.getTrack = function (trackId) {
    return this.project.tracks.find((t) => t.id === trackId) || null;
  };

  /** Konec posledního klipu (s) */
  Store.projectDuration = function () {
    let end = 0;
    this.project.tracks.forEach((t) => t.clips.forEach((c) => { end = Math.max(end, c.start + c.duration); }));
    return end;
  };

  Store.hasClips = function () {
    return this.project.tracks.some((t) => t.clips.length > 0);
  };

  /* ------------------------------------------------------------------ výběr */

  Store.select = function (clipId) {
    if (this.selectedClipId === clipId) return;
    this.selectedClipId = clipId;
    this.emit('selection');
  };

  /* ------------------------------------------------------------------ nahrávky */

  /** Předpočítá obálku vlny (min/max) pro rychlé vykreslování */
  function computePeaks(audioBuffer) {
    const sampleRate = audioBuffer.sampleRate;
    const bin = Math.max(1, Math.floor(sampleRate / cfg.peaksPerSec));
    const count = Math.ceil(audioBuffer.length / bin);
    const min = new Float32Array(count);
    const max = new Float32Array(count);

    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
      const data = audioBuffer.getChannelData(ch);
      for (let i = 0; i < count; i++) {
        const from = i * bin;
        const to = Math.min(from + bin, data.length);
        let lo = 1;
        let hi = -1;
        for (let j = from; j < to; j++) {
          const v = data[j];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        if (ch === 0) {
          min[i] = lo;
          max[i] = hi;
        } else {
          if (lo < min[i]) min[i] = lo;
          if (hi > max[i]) max[i] = hi;
        }
      }
    }
    return { min: min, max: max, perSec: sampleRate / bin };
  }

  Store.addBuffer = function (name, audioBuffer) {
    const id = uid('buf');
    this.buffers.set(id, { id: id, name: name, audioBuffer: audioBuffer, peaks: computePeaks(audioBuffer) });
    return id;
  };

  /* ------------------------------------------------------------------ stopy */

  function makeTrack(name) {
    return { id: uid('track'), name: name, volume: 1, mute: false, solo: false, bass: 0, mid: 0, treble: 0, clips: [] };
  }

  /** Přidá stopu (bez zápisu do historie – používá se i při startu) */
  Store.addTrackSilently = function (name) {
    const track = makeTrack(name || 'Stopa ' + (this.project.tracks.length + 1));
    this.project.tracks.push(track);
    return track;
  };

  Store.addTrack = function (name) {
    let created = null;
    this.mutate((p) => {
      created = makeTrack(name || 'Stopa ' + (p.tracks.length + 1));
      p.tracks.push(created);
    });
    return created;
  };

  Store.removeTrack = function (trackId) {
    this.mutate((p) => {
      p.tracks = p.tracks.filter((t) => t.id !== trackId);
    });
    if (this.selectedClipId && !this.findClip(this.selectedClipId)) this.select(null);
  };

  /* ------------------------------------------------------------------ klipy */

  /** Vloží nahrávku jako klip na stopu */
  Store.addClip = function (bufferId, trackId, start) {
    const buf = this.buffers.get(bufferId);
    let clipId = null;
    this.mutate((p) => {
      const track = p.tracks.find((t) => t.id === trackId);
      if (!track || !buf) return;
      const clip = {
        id: uid('clip'),
        bufferId: bufferId,
        name: buf.name,
        start: Math.max(0, start || 0),
        offset: 0,
        duration: buf.audioBuffer.duration,
        gain: 1,
        fadeIn: 0,
        fadeOut: 0
      };
      track.clips.push(clip);
      clipId = clip.id;
    });
    return clipId;
  };

  /**
   * Rozdělí klip v čase `time`. Pokud je vybraný klip pod kurzorem, dělí se jen on,
   * jinak se rozdělí všechny klipy, přes které kurzor prochází.
   */
  Store.splitAt = function (time) {
    const inside = (c) => time > c.start + EPS && time < c.start + c.duration - EPS;
    const selected = this.findClip(this.selectedClipId);
    const ids = [];
    if (selected && inside(selected.clip)) {
      ids.push(selected.clip.id);
    } else {
      this.project.tracks.forEach((t) => t.clips.forEach((c) => { if (inside(c)) ids.push(c.id); }));
    }
    if (!ids.length) return false;

    let rightId = null;
    this.mutate((p) => {
      ids.forEach((id) => {
        const found = locate(p, id);
        if (!found) return;
        const c = found.clip;
        const leftDuration = time - c.start;
        const right = Object.assign({}, c, {
          id: uid('clip'),
          start: time,
          offset: c.offset + leftDuration,
          duration: c.duration - leftDuration,
          fadeIn: 0,
          fadeOut: c.fadeOut
        });
        c.duration = leftDuration;
        c.fadeOut = 0;
        c.fadeIn = Math.min(c.fadeIn, leftDuration);
        found.track.clips.splice(found.index + 1, 0, right);
        if (ids.length === 1) rightId = right.id;
      });
    });
    this.select(rightId);
    return true;
  };

  /**
   * Smaže klip. ripple = true -> pozdější klipy na stejné stopě se posunou doleva
   * (zacelí se mezera – praktické pro vystřižení části skladby).
   */
  Store.deleteClip = function (clipId, ripple) {
    if (!this.findClip(clipId)) return false;
    this.mutate((p) => {
      const found = locate(p, clipId);
      if (!found) return;
      const removed = found.clip;
      found.track.clips.splice(found.index, 1);
      if (ripple) {
        const removedEnd = removed.start + removed.duration;
        found.track.clips.forEach((c) => {
          if (c.start >= removedEnd - EPS) c.start = Math.max(0, c.start - removed.duration);
        });
      }
    });
    this.select(null);
    return true;
  };

  /** Zduplikuje klip hned za původní */
  Store.duplicateClip = function (clipId) {
    if (!this.findClip(clipId)) return false;
    let copyId = null;
    this.mutate((p) => {
      const found = locate(p, clipId);
      if (!found) return;
      const copy = Object.assign({}, found.clip, { id: uid('clip'), start: found.clip.start + found.clip.duration });
      found.track.clips.splice(found.index + 1, 0, copy);
      copyId = copy.id;
    });
    this.select(copyId);
    return true;
  };

  /** Přesune/ořízne klip – použije se po dokončení tažení myší */
  Store.updateClipGeometry = function (clipId, values, targetTrackId) {
    this.mutate((p) => {
      const found = locate(p, clipId);
      if (!found) return;
      const c = found.clip;
      ['start', 'offset', 'duration', 'fadeIn', 'fadeOut'].forEach((key) => {
        if (typeof values[key] === 'number') c[key] = values[key];
      });
      // fade nesmí být delší než klip
      c.fadeIn = clamp(c.fadeIn, 0, c.duration);
      c.fadeOut = clamp(c.fadeOut, 0, Math.max(0, c.duration - c.fadeIn));
      if (targetTrackId && targetTrackId !== found.track.id) {
        const target = p.tracks.find((t) => t.id === targetTrackId);
        if (target) {
          found.track.clips.splice(found.index, 1);
          target.clips.push(c);
        }
      }
    });
  };

  Store.getAllClips = function () {
    const list = [];
    this.project.tracks.forEach((t) => t.clips.forEach((c) => list.push(c)));
    return list;
  };

  App.store = Store;
})(window.App = window.App || {});
