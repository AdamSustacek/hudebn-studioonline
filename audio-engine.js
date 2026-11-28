/**
 * js/audio-engine.js
 * Přehrávání a zpracování zvuku přes Web Audio API.
 *
 * Řetězec pro každou stopu:
 *   klip (BufferSource -> gain s fade) -> BASY -> STŘEDY -> VÝŠKY -> hlasitost stopy -> master
 * Master:
 *   BASY -> VÝŠKY -> hlasitost -> limiter -> (analyzér) -> reproduktory
 *
 * Stejný kód se používá pro živé přehrávání i pro offline render při exportu,
 * takže to, co slyšíš, je přesně to, co se uloží.
 */
(function (App) {
  'use strict';

  const cfg = App.config;

  let ctx = null;          // živý AudioContext
  let masterChain = null;  // master řetězec živého přehrávání
  let live = null;         // { sources[], trackNodes: Map } – právě naplánované přehrávání
  let playing = false;
  let startedAt = 0;       // ctx.currentTime, kdy přehrávání začalo
  let startedFrom = 0;     // pozice na timeline, od které se začalo (s)

  /* ------------------------------------------------------------------ stavba grafu */

  function createFilter(audioCtx, type, frequency, q) {
    const filter = audioCtx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    if (q) filter.Q.value = q;
    return filter;
  }

  /** Nastaví parametr – plynule (živě při přehrávání) nebo okamžitě */
  function setParam(param, value, audioCtx, smooth) {
    if (smooth) param.setTargetAtTime(value, audioCtx.currentTime, 0.015);
    else param.value = value;
  }

  function createMasterChain(audioCtx, destination, withAnalyser) {
    const bass = createFilter(audioCtx, 'lowshelf', cfg.eq.bassFreq);
    const treble = createFilter(audioCtx, 'highshelf', cfg.eq.trebleFreq);
    const gain = audioCtx.createGain();
    const limiter = audioCtx.createDynamicsCompressor();
    limiter.knee.value = 0;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.12;

    bass.connect(treble);
    treble.connect(gain);
    gain.connect(limiter);

    let analyser = null;
    if (withAnalyser) {
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.78;
      limiter.connect(analyser);
      analyser.connect(destination);
    } else {
      limiter.connect(destination);
    }
    return { input: bass, bass: bass, treble: treble, gain: gain, limiter: limiter, analyser: analyser };
  }

  function applyMasterParams(chain, master, audioCtx, smooth) {
    setParam(chain.bass.gain, master.bass, audioCtx, smooth);
    setParam(chain.treble.gain, master.treble, audioCtx, smooth);
    setParam(chain.gain.gain, master.volume, audioCtx, smooth);
    // limiter zapnutý = ochrana proti přebuzení; vypnutý = ratio 1 (nic nedělá)
    setParam(chain.limiter.threshold, master.limiter === false ? 0 : -1, audioCtx, false);
    setParam(chain.limiter.ratio, master.limiter === false ? 1 : 20, audioCtx, false);
  }

  function trackAudible(project, track) {
    if (track.mute) return false;
    const anySolo = project.tracks.some((t) => t.solo);
    return anySolo ? track.solo : true;
  }

  function createTrackChain(audioCtx, destination) {
    const bass = createFilter(audioCtx, 'lowshelf', cfg.eq.bassFreq);
    const mid = createFilter(audioCtx, 'peaking', cfg.eq.midFreq, cfg.eq.midQ);
    const treble = createFilter(audioCtx, 'highshelf', cfg.eq.trebleFreq);
    const out = audioCtx.createGain();
    bass.connect(mid);
    mid.connect(treble);
    treble.connect(out);
    out.connect(destination);
    return { input: bass, bass: bass, mid: mid, treble: treble, out: out };
  }

  function applyTrackParams(chain, track, project, audioCtx, smooth) {
    setParam(chain.bass.gain, track.bass, audioCtx, smooth);
    setParam(chain.mid.gain, track.mid, audioCtx, smooth);
    setParam(chain.treble.gain, track.treble, audioCtx, smooth);
    setParam(chain.out.gain, trackAudible(project, track) ? track.volume : 0, audioCtx, smooth);
  }

  /** Obálka hlasitosti klipu (zesílení + fade in/out) */
  function scheduleClipGain(param, clip, rel0, when) {
    const dur = clip.duration;
    const fi = clip.fadeIn;
    const fo = clip.fadeOut;
    const at = (t) => {
      let v = clip.gain;
      if (fi > 0 && t < fi) v *= t / fi;
      if (fo > 0 && t > dur - fo) v *= Math.max(0, (dur - t) / fo);
      return v;
    };
    param.setValueAtTime(at(rel0), when);
    const points = [];
    if (fi > 0) points.push(fi);
    if (fo > 0) points.push(dur - fo, dur);
    points
      .filter((t) => t > rel0)
      .sort((a, b) => a - b)
      .forEach((t) => param.linearRampToValueAtTime(at(t), when + (t - rel0)));
  }

  /**
   * Naplánuje všechny klipy projektu od pozice fromPos.
   * baseTime = čas v audioCtx, kdy má zaznít fromPos.
   */
  function schedule(audioCtx, destination, project, buffers, fromPos, baseTime) {
    const sources = [];
    const trackNodes = new Map();

    project.tracks.forEach((track) => {
      if (!track.clips.length) return;
      const chain = createTrackChain(audioCtx, destination);
      applyTrackParams(chain, track, project, audioCtx, false);
      trackNodes.set(track.id, chain);

      track.clips.forEach((clip) => {
        const buf = buffers.get(clip.bufferId);
        if (!buf) return;
        if (clip.start + clip.duration <= fromPos) return; // už odehráno

        const playFrom = Math.max(clip.start, fromPos);
        const rel0 = playFrom - clip.start;
        const remaining = clip.duration - rel0;
        if (remaining <= 0.001) return;
        const when = baseTime + (playFrom - fromPos);

        const source = audioCtx.createBufferSource();
        source.buffer = buf.audioBuffer;
        const clipGain = audioCtx.createGain();
        scheduleClipGain(clipGain.gain, clip, rel0, when);
        source.connect(clipGain);
        clipGain.connect(chain.input);
        source.start(when, clip.offset + rel0, remaining);
        sources.push(source);
      });
    });
    return { sources: sources, trackNodes: trackNodes };
  }

  /* ------------------------------------------------------------------ živé přehrávání */

  function ensureContext() {
    if (!ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      ctx = new Ctor();
      masterChain = createMasterChain(ctx, ctx.destination, true);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function stopSources() {
    if (!live) return;
    live.sources.forEach((source) => {
      try { source.stop(); } catch (e) { /* už zastaveno */ }
      try { source.disconnect(); } catch (e) { /* ignoruj */ }
    });
    live.trackNodes.forEach((chain) => {
      try { chain.out.disconnect(); } catch (e) { /* ignoruj */ }
    });
    live = null;
  }

  const Engine = {};

  Engine.isPlaying = () => playing;

  /** Dekóduje nahrávku (MP3, WAV, OGG, M4A…) na AudioBuffer */
  Engine.decode = function (arrayBuffer) {
    return ensureContext().decodeAudioData(arrayBuffer);
  };

  Engine.play = function (project, buffers, fromPos) {
    const audioCtx = ensureContext();
    stopSources();
    applyMasterParams(masterChain, project.master, audioCtx, false);
    const base = audioCtx.currentTime + 0.06;
    live = schedule(audioCtx, masterChain.input, project, buffers, fromPos, base);
    startedAt = base;
    startedFrom = fromPos;
    playing = true;
  };

  Engine.getPosition = function () {
    if (!playing || !ctx) return startedFrom;
    return startedFrom + Math.max(0, ctx.currentTime - startedAt);
  };

  /** Zastaví přehrávání a vrátí pozici, kde se zastavilo */
  Engine.pause = function () {
    const position = Engine.getPosition();
    stopSources();
    playing = false;
    startedFrom = position;
    return position;
  };

  /** Znovu naplánuje přehrávání od aktuální pozice (po úpravě klipů) */
  Engine.restart = function (project, buffers) {
    if (!playing) return;
    Engine.play(project, buffers, Engine.getPosition());
  };

  /** Živá změna parametrů (posuvníky, mute, solo) bez přerušení zvuku */
  Engine.updateLive = function (project) {
    if (!ctx) return;
    applyMasterParams(masterChain, project.master, ctx, true);
    if (!live) return;
    live.trackNodes.forEach((chain, trackId) => {
      const track = project.tracks.find((t) => t.id === trackId);
      if (track) applyTrackParams(chain, track, project, ctx, true);
    });
  };

  Engine.getAnalyser = () => (masterChain ? masterChain.analyser : null);

  /* ------------------------------------------------------------------ offline render (export) */

  /** Konec posledního klipu v projektu (s) */
  function projectLength(project) {
    let end = 0;
    project.tracks.forEach((t) => t.clips.forEach((c) => { end = Math.max(end, c.start + c.duration); }));
    return end;
  }

  /** Vyrenderuje celý projekt do stereo AudioBufferu o zadané vzorkovací frekvenci */
  Engine.renderOffline = async function (project, buffers, sampleRate) {
    const length = projectLength(project);
    if (length <= 0) throw new Error('Projekt je prázdný – není co exportovat.');
    const tail = 0.15; // krátká rezerva na dozvuk limiteru
    const frames = Math.ceil((length + tail) * sampleRate);
    const offline = new OfflineAudioContext(2, frames, sampleRate);
    const master = createMasterChain(offline, offline.destination, false);
    applyMasterParams(master, project.master, offline, false);
    schedule(offline, master.input, project, buffers, 0, 0);
    return offline.startRendering();
  };

  Engine.projectLength = projectLength;

  App.engine = Engine;
})(window.App = window.App || {});
