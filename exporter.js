/**
 * js/exporter.js
 * Export hotového mixu do WAV (bezeztrátově) nebo MP3 (knihovna lamejs, js/lib/lame.min.js).
 */
(function (App) {
  'use strict';

  const { dbToGain, nextFrame } = App.helpers;
  const cfg = App.config;

  /** Zesílí/zeslabí celý buffer tak, aby nejhlasitější špička byla na cílové úrovni */
  function normalizeBuffer(buffer, targetDb) {
    let peak = 0;
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs(data[i]);
        if (v > peak) peak = v;
      }
    }
    if (peak <= 0) return;
    const factor = dbToGain(targetDb) / peak;
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < data.length; i++) data[i] *= factor;
    }
  }

  /** Float (-1..1) -> 16bitové celé číslo */
  function toInt16(float32, from, to) {
    const out = new Int16Array(to - from);
    for (let i = from; i < to; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i - from] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  /** WAV 16 bit stereo */
  function encodeWav(buffer) {
    const channels = 2;
    const length = buffer.length;
    const left = buffer.getChannelData(0);
    const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
    const dataSize = length * channels * 2;
    const view = new DataView(new ArrayBuffer(44 + dataSize));

    const writeText = (offset, text) => {
      for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    };
    writeText(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeText(8, 'WAVE');
    writeText(12, 'fmt ');
    view.setUint32(16, 16, true);              // velikost bloku fmt
    view.setUint16(20, 1, true);               // PCM
    view.setUint16(22, channels, true);
    view.setUint32(24, buffer.sampleRate, true);
    view.setUint32(28, buffer.sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);              // bitů na vzorek
    writeText(36, 'data');
    view.setUint32(40, dataSize, true);

    let offset = 44;
    for (let i = 0; i < length; i++) {
      const l = Math.max(-1, Math.min(1, left[i]));
      const r = Math.max(-1, Math.min(1, right[i]));
      view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
      view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
      offset += 4;
    }
    return new Blob([view], { type: 'audio/wav' });
  }

  /** MP3 přes lamejs; onProgress dostává 0..1 */
  async function encodeMp3(buffer, kbps, onProgress) {
    if (typeof lamejs === 'undefined' || !lamejs.Mp3Encoder) {
      throw new Error('Chybí knihovna pro MP3 (js/lib/lame.min.js). Zkus export do WAV.');
    }
    const sampleRate = buffer.sampleRate;
    // MPEG-2 (22,05 kHz) podporuje nejvýš 160 kbps
    const bitrate = sampleRate < 32000 ? Math.min(kbps, 160) : kbps;
    const encoder = new lamejs.Mp3Encoder(2, sampleRate, bitrate);
    const left = buffer.getChannelData(0);
    const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;

    const block = 1152 * 8;
    const parts = [];
    for (let i = 0, n = 0; i < left.length; i += block, n++) {
      const end = Math.min(i + block, left.length);
      const chunk = encoder.encodeBuffer(toInt16(left, i, end), toInt16(right, i, end));
      if (chunk.length) parts.push(chunk);
      if (n % 25 === 0) {
        onProgress(i / left.length);
        await nextFrame(); // nech UI překreslit progres
      }
    }
    const tail = encoder.flush();
    if (tail.length) parts.push(tail);
    onProgress(1);
    return new Blob(parts, { type: 'audio/mpeg' });
  }

  const Exporter = {};

  /**
   * options: { format: 'mp3'|'wav', bitrate, sampleRate, normalize }
   * onStage(text, fraction|null) – informace o průběhu pro UI
   * Vrací Blob se souborem.
   */
  Exporter.run = async function (project, buffers, options, onStage) {
    onStage('Renderuji zvuk…', null);
    await nextFrame();
    const rendered = await App.engine.renderOffline(project, buffers, options.sampleRate);

    if (options.normalize) normalizeBuffer(rendered, cfg.export.normalizeTargetDb);

    if (options.format === 'wav') {
      onStage('Ukládám WAV…', null);
      await nextFrame();
      return encodeWav(rendered);
    }
    onStage('Kóduji MP3…', 0);
    return encodeMp3(rendered, options.bitrate, (fraction) => onStage('Kóduji MP3…', fraction));
  };

  App.exporter = Exporter;
})(window.App = window.App || {});
