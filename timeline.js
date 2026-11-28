/**
 * js/timeline.js
 * Vykreslení a ovládání timeline: pravítko, stopy, klipy s vlnou, kurzor (playhead),
 * přesouvání / ořezávání klipů myší, fade in/out, přiblížení.
 *
 * Timeline nikdy nemění data sama – všechny změny jdou přes App.store.
 */
(function (App) {
  'use strict';

  const { $, $$, el, clamp, formatRuler } = App.helpers;
  const cfg = App.config;
  const Store = App.store;

  const Timeline = {
    pxPerSec: cfg.pxPerSecDefault,
    scrubbing: false,
    // Zpětná volání, která nastaví main.js
    callbacks: { seek: function () {}, restartIfPlaying: function () {} }
  };

  // Odkazy na prvky (naplní init)
  let scrollEl, innerEl, rulerEl, tracksEl, playheadEl, emptyHintEl, zoomSlider;

  /* ------------------------------------------------------------------ pomocné */

  const px = () => Timeline.pxPerSec;
  const trackColor = (index) => cfg.trackColors[index % cfg.trackColors.length];

  function fmtDb(v) {
    const r = Math.round(v * 10) / 10;
    return (r > 0 ? '+' : '') + r + ' dB';
  }
  const fmtPercent = (v) => Math.round(v * 100) + ' %';

  /** Čas na timeline z x-ové souřadnice myši */
  function timeFromClientX(clientX) {
    const left = rulerEl.getBoundingClientRect().left;
    return Math.max(0, (clientX - left) / px());
  }

  /** Stopa (lane) pod danou y-ovou souřadnicí; mimo stopy vrací nejbližší */
  function laneAtY(clientY) {
    const lanes = $$('.track-lane', tracksEl);
    if (!lanes.length) return null;
    for (const lane of lanes) {
      const r = lane.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) return lane;
    }
    const first = lanes[0].getBoundingClientRect();
    return clientY < first.top ? lanes[0] : lanes[lanes.length - 1];
  }

  /** Co je pod kurzorem myši (pro přetažení souborů): { trackId, time } nebo null */
  Timeline.hitTest = function (clientX, clientY) {
    for (const lane of $$('.track-lane', tracksEl)) {
      const r = lane.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY < r.bottom) {
        return { trackId: lane.dataset.trackId, time: timeFromClientX(clientX) };
      }
    }
    return null;
  };

  /** Obecné tažení myší přes pointer události */
  function startDrag(event, onMove, onEnd) {
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const move = (ev) => onMove(ev.clientX - startX, ev.clientY - startY, ev);
    const up = (ev) => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      onEnd(ev.clientX - startX, ev.clientY - startY, ev);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  }

  /* ------------------------------------------------------------------ přichytávání */

  function snapCandidates(excludeClipId) {
    const list = [0, Store.playhead];
    Store.getAllClips().forEach((c) => {
      if (c.id !== excludeClipId) list.push(c.start, c.start + c.duration);
    });
    return list;
  }

  /** Rozdíl k nejbližšímu kandidátu v rámci tolerance, jinak null */
  function nearestDelta(time, candidates) {
    if (!Store.snapEnabled) return null;
    const threshold = cfg.snapPx / px();
    let best = null;
    candidates.forEach((c) => {
      const d = c - time;
      if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
    });
    return best;
  }

  function snapTime(time, candidates) {
    const d = nearestDelta(time, candidates);
    return d === null ? time : time + d;
  }

  /** Přichytí klip tím okrajem (začátek/konec), který je blíž k nějakému cíli */
  function snapMove(start, duration, candidates) {
    const dStart = nearestDelta(start, candidates);
    const dEnd = nearestDelta(start + duration, candidates);
    if (dStart === null && dEnd === null) return start;
    if (dEnd === null || (dStart !== null && Math.abs(dStart) <= Math.abs(dEnd))) return start + dStart;
    return start + dEnd;
  }

  /* ------------------------------------------------------------------ vykreslení vlny */

  function drawWave(canvas, clip, buf, widthPx, color) {
    const w = clamp(Math.round(widthPx), 1, cfg.maxCanvasWidth);
    const h = cfg.trackHeight - 12;
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    if (!buf) return;

    const mid = h / 2;
    const amp = mid - 4;
    const peaks = buf.peaks;
    g.fillStyle = color;
    g.globalAlpha = 0.85;
    for (let x = 0; x < w; x++) {
      const t0 = clip.offset + (x / w) * clip.duration;
      const t1 = clip.offset + ((x + 1) / w) * clip.duration;
      const i0 = Math.min(peaks.min.length - 1, Math.floor(t0 * peaks.perSec));
      const i1 = Math.min(peaks.min.length, Math.max(i0 + 1, Math.ceil(t1 * peaks.perSec)));
      let lo = 1;
      let hi = -1;
      for (let i = i0; i < i1; i++) {
        if (peaks.min[i] < lo) lo = peaks.min[i];
        if (peaks.max[i] > hi) hi = peaks.max[i];
      }
      if (lo > hi) { lo = 0; hi = 0; }
      lo = clamp(lo * clip.gain, -1, 1);
      hi = clamp(hi * clip.gain, -1, 1);
      const y1 = mid - hi * amp;
      const y2 = mid - lo * amp;
      g.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }
    g.globalAlpha = 0.25;
    g.fillRect(0, mid, w, 1);
    g.globalAlpha = 1;
  }

  /** Nastaví polohu, šířku, fade překryvy a vlnu jednoho klipu */
  function applyClipVisual(clipEl, clip, buf, color) {
    clipEl.style.left = clip.start * px() + 'px';
    clipEl.style.width = Math.max(3, clip.duration * px()) + 'px';
    clipEl.style.setProperty('--clip-color', color);
    $('.fade-in', clipEl).style.width = clip.fadeIn * px() + 'px';
    $('.fade-out', clipEl).style.width = clip.fadeOut * px() + 'px';
    $('.fade-handle.in', clipEl).style.left = clip.fadeIn * px() + 8 + 'px';
    $('.fade-handle.out', clipEl).style.right = clip.fadeOut * px() + 8 + 'px';
    drawWave($('canvas', clipEl), clip, buf, clip.duration * px(), color);
  }

  /** Překreslí jeden klip podle aktuálního stavu (po změně z inspektoru) */
  Timeline.refreshClip = function (clipId) {
    const found = Store.findClip(clipId);
    const clipEl = $('.clip[data-clip-id="' + clipId + '"]', tracksEl);
    if (!found || !clipEl) return;
    const index = Store.project.tracks.indexOf(found.track);
    applyClipVisual(clipEl, found.clip, Store.buffers.get(found.clip.bufferId), trackColor(index));
  };

  /* ------------------------------------------------------------------ interakce s klipem */

  function startMove(event, clipId) {
    const found = Store.findClip(clipId);
    if (!found) return;
    Store.select(clipId);

    const clipEl = event.currentTarget;
    const orig = Object.assign({}, found.clip);
    const candidates = snapCandidates(clipId);
    let moved = false;
    let newStart = orig.start;
    let targetTrackId = found.track.id;

    startDrag(event, (dx, dy, ev) => {
      if (!moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
      if (!moved) {
        moved = true;
        clipEl.classList.add('dragging');
      }
      newStart = snapMove(Math.max(0, orig.start + dx / px()), orig.duration, candidates);
      newStart = Math.max(0, newStart);
      clipEl.style.left = newStart * px() + 'px';

      const lane = laneAtY(ev.clientY);
      if (lane && lane.dataset.trackId !== targetTrackId) {
        targetTrackId = lane.dataset.trackId;
        lane.appendChild(clipEl);
        clipEl.style.setProperty('--clip-color', trackColor(Number(lane.dataset.trackIndex)));
      }
    }, (dx, dy, ev) => {
      clipEl.classList.remove('dragging');
      if (!moved) {
        // obyčejné kliknutí: nastav kurzor na místo kliknutí
        Timeline.callbacks.seek(timeFromClientX(ev.clientX));
        return;
      }
      Store.updateClipGeometry(clipId, { start: newStart }, targetTrackId);
    });
  }

  function startTrim(event, clipId, side) {
    const found = Store.findClip(clipId);
    if (!found) return;
    Store.select(clipId);

    const clipEl = event.currentTarget.closest('.clip');
    const orig = Object.assign({}, found.clip);
    const buf = Store.buffers.get(orig.bufferId);
    const color = trackColor(Store.project.tracks.indexOf(found.track));
    const candidates = snapCandidates(clipId);
    let current = Object.assign({}, orig);

    startDrag(event, (dx) => {
      const next = Object.assign({}, orig);
      if (side === 'left') {
        let d = snapTime(orig.start + dx / px(), candidates) - orig.start;
        d = clamp(d, Math.max(-orig.offset, -orig.start), orig.duration - cfg.minClipDuration);
        next.start = orig.start + d;
        next.offset = orig.offset + d;
        next.duration = orig.duration - d;
      } else {
        const end = snapTime(orig.start + orig.duration + dx / px(), candidates);
        const maxDuration = buf ? buf.audioBuffer.duration - orig.offset : orig.duration;
        next.duration = clamp(end - orig.start, cfg.minClipDuration, maxDuration);
      }
      next.fadeIn = Math.min(orig.fadeIn, next.duration);
      next.fadeOut = Math.min(orig.fadeOut, next.duration - next.fadeIn);
      current = next;
      applyClipVisual(clipEl, next, buf, color);
    }, () => {
      Store.updateClipGeometry(clipId, current);
    });
  }

  function startFade(event, clipId, which) {
    const found = Store.findClip(clipId);
    if (!found) return;
    Store.select(clipId);

    const clipEl = event.currentTarget.closest('.clip');
    const orig = Object.assign({}, found.clip);
    const buf = Store.buffers.get(orig.bufferId);
    const color = trackColor(Store.project.tracks.indexOf(found.track));
    let current = Object.assign({}, orig);

    startDrag(event, (dx) => {
      const next = Object.assign({}, orig);
      if (which === 'in') {
        next.fadeIn = clamp(orig.fadeIn + dx / px(), 0, orig.duration - orig.fadeOut);
      } else {
        next.fadeOut = clamp(orig.fadeOut - dx / px(), 0, orig.duration - orig.fadeIn);
      }
      current = next;
      applyClipVisual(clipEl, next, buf, color);
    }, () => {
      Store.updateClipGeometry(clipId, { fadeIn: current.fadeIn, fadeOut: current.fadeOut });
    });
  }

  function buildClip(clip, track, trackIndex) {
    const buf = Store.buffers.get(clip.bufferId);
    const clipEl = el('div', { class: 'clip', 'data-clip-id': clip.id, title: clip.name }, [
      el('canvas', { class: 'clip-wave' }),
      el('div', { class: 'fade fade-in' }),
      el('div', { class: 'fade fade-out' }),
      el('div', { class: 'clip-name', text: clip.name }),
      el('div', { class: 'handle left' }),
      el('div', { class: 'handle right' }),
      el('div', { class: 'fade-handle in', title: 'Táhni: fade in (náběh hlasitosti)' }),
      el('div', { class: 'fade-handle out', title: 'Táhni: fade out (dozvuk do ticha)' })
    ]);
    if (clip.id === Store.selectedClipId) clipEl.classList.add('selected');
    applyClipVisual(clipEl, clip, buf, trackColor(trackIndex));

    clipEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const cls = e.target.classList;
      if (cls.contains('handle')) startTrim(e, clip.id, cls.contains('left') ? 'left' : 'right');
      else if (cls.contains('fade-handle')) startFade(e, clip.id, cls.contains('in') ? 'in' : 'out');
      else startMove(e, clip.id);
    });
    return clipEl;
  }

  /* ------------------------------------------------------------------ hlavička stopy */

  /** Změna parametru stopy: bez překreslení, s jedním krokem "zpět" za celé tažení */
  function updateTrack(trackId, fn, coalesceKey) {
    Store.mutate((p) => {
      const t = p.tracks.find((x) => x.id === trackId);
      if (t) fn(t);
    }, { structural: false, coalesce: coalesceKey });
  }

  function buildSliderRow(label, min, max, step, value, resetValue, format, onInput) {
    const input = el('input', { class: 'slider', type: 'range', min: min, max: max, step: step });
    input.value = value;
    const out = el('output', { text: format(value) });
    input.addEventListener('input', () => {
      const v = Number(input.value);
      out.textContent = format(v);
      onInput(v);
    });
    input.addEventListener('dblclick', () => {
      input.value = resetValue;
      input.dispatchEvent(new Event('input'));
    });
    input.title = 'Dvojklik = výchozí hodnota';
    return el('label', { class: 'th-slider' }, [el('span', { text: label }), input, out]);
  }

  function buildTrackHeader(track, index) {
    const nameInput = el('input', { class: 'track-name', type: 'text', value: track.name, maxlength: 30 });
    nameInput.addEventListener('change', () => {
      updateTrack(track.id, (t) => { t.name = nameInput.value || t.name; });
    });

    const muteBtn = el('button', { class: 'tbtn mute' + (track.mute ? ' on' : ''), title: 'Ztlumit stopu', text: 'M' });
    muteBtn.addEventListener('click', () => {
      muteBtn.classList.toggle('on');
      updateTrack(track.id, (t) => { t.mute = muteBtn.classList.contains('on'); });
    });

    const soloBtn = el('button', { class: 'tbtn solo' + (track.solo ? ' on' : ''), title: 'Slyšet jen tuto stopu', text: 'S' });
    soloBtn.addEventListener('click', () => {
      soloBtn.classList.toggle('on');
      updateTrack(track.id, (t) => { t.solo = soloBtn.classList.contains('on'); });
    });

    const delBtn = el('button', { class: 'tbtn del', title: 'Smazat stopu', text: '✕' });
    delBtn.addEventListener('click', () => {
      if (track.clips.length && !window.confirm('Smazat stopu „' + track.name + '“ i s klipy?')) return;
      Store.removeTrack(track.id);
    });

    const key = (name) => track.id + ':' + name;
    return el('div', { class: 'track-header' }, [
      el('div', { class: 'th-top' }, [
        el('span', { class: 'th-color', style: { background: trackColor(index) } }),
        nameInput, muteBtn, soloBtn, delBtn
      ]),
      buildSliderRow('Hlasitost', 0, cfg.trackVolumeMax, 0.01, track.volume, 1, fmtPercent,
        (v) => updateTrack(track.id, (t) => { t.volume = v; }, key('vol'))),
      buildSliderRow('Basy', cfg.eq.minDb, cfg.eq.maxDb, 0.5, track.bass, 0, fmtDb,
        (v) => updateTrack(track.id, (t) => { t.bass = v; }, key('bass'))),
      buildSliderRow('Středy', cfg.eq.minDb, cfg.eq.maxDb, 0.5, track.mid, 0, fmtDb,
        (v) => updateTrack(track.id, (t) => { t.mid = v; }, key('mid'))),
      buildSliderRow('Výšky', cfg.eq.minDb, cfg.eq.maxDb, 0.5, track.treble, 0, fmtDb,
        (v) => updateTrack(track.id, (t) => { t.treble = v; }, key('treble')))
    ]);
  }

  /* ------------------------------------------------------------------ kurzor a posun */

  function startScrub(event) {
    Timeline.scrubbing = true;
    Timeline.setPlayhead(timeFromClientX(event.clientX));
    startDrag(event, (dx, dy, ev) => {
      Timeline.setPlayhead(timeFromClientX(ev.clientX));
    }, (dx, dy, ev) => {
      Timeline.scrubbing = false;
      Timeline.callbacks.seek(timeFromClientX(ev.clientX));
    });
  }

  /** Jen vizuálně nastaví kurzor (a uloží pozici do Store) */
  Timeline.setPlayhead = function (time) {
    Store.playhead = Math.max(0, time);
    playheadEl.style.left = cfg.headerWidth + Store.playhead * px() + 'px';
    Store.emit('playhead');
  };

  /** Při přehrávání posune pohled, když kurzor opustí viditelnou oblast */
  Timeline.followPlayhead = function () {
    const x = cfg.headerWidth + Store.playhead * px();
    const left = scrollEl.scrollLeft + cfg.headerWidth;
    const right = scrollEl.scrollLeft + scrollEl.clientWidth - 40;
    if (x > right || x < left) scrollEl.scrollLeft = Math.max(0, x - cfg.headerWidth - 80);
  };

  /* ------------------------------------------------------------------ zoom */

  function zoomToSlider(value) {
    return (100 * Math.log(value / cfg.pxPerSecMin)) / Math.log(cfg.pxPerSecMax / cfg.pxPerSecMin);
  }

  function sliderToZoom(value) {
    return cfg.pxPerSecMin * Math.pow(cfg.pxPerSecMax / cfg.pxPerSecMin, value / 100);
  }

  /** Nastaví přiblížení; anchorScreenX = x (v rámci okna timeline), která má zůstat na místě */
  Timeline.setZoom = function (newPx, anchorScreenX) {
    newPx = clamp(newPx, cfg.pxPerSecMin, cfg.pxPerSecMax);
    if (Math.abs(newPx - px()) < 0.0001) return;
    const anchorX = anchorScreenX !== undefined
      ? anchorScreenX
      : cfg.headerWidth + (scrollEl.clientWidth - cfg.headerWidth) / 2;
    const anchorTime = (scrollEl.scrollLeft + anchorX - cfg.headerWidth) / px();
    Timeline.pxPerSec = newPx;
    Timeline.render();
    scrollEl.scrollLeft = Math.max(0, anchorTime * newPx + cfg.headerWidth - anchorX);
  };

  Timeline.zoomBy = function (factor) { Timeline.setZoom(px() * factor); };

  Timeline.fitToProject = function () {
    const duration = Store.projectDuration() || 30;
    const available = scrollEl.clientWidth - cfg.headerWidth - 40;
    Timeline.pxPerSec = clamp(available / duration, cfg.pxPerSecMin, cfg.pxPerSecMax);
    Timeline.render();
    scrollEl.scrollLeft = 0;
  };

  /* ------------------------------------------------------------------ vykreslení celku */

  function buildRuler(totalSeconds) {
    rulerEl.innerHTML = '';
    const steps = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const step = steps.find((s) => s * px() >= 90) || 600;
    const count = Math.ceil(totalSeconds / step);
    const fragment = document.createDocumentFragment();
    for (let i = 0; i <= count; i++) {
      const t = i * step;
      fragment.appendChild(el('div', { class: 'tick', style: { left: t * px() + 'px' } }, [
        el('span', { text: formatRuler(t, step) })
      ]));
    }
    rulerEl.appendChild(fragment);
    return step;
  }

  Timeline.render = function () {
    const duration = Store.projectDuration();
    const viewportSeconds = scrollEl.clientWidth / px();
    const totalSeconds = Math.max(cfg.minTimelineSeconds, duration + cfg.extraSeconds, viewportSeconds);
    const width = totalSeconds * px();

    innerEl.style.width = cfg.headerWidth + width + 'px';
    rulerEl.style.width = width + 'px';
    const gridStep = buildRuler(totalSeconds);

    tracksEl.innerHTML = '';
    Store.project.tracks.forEach((track, index) => {
      const lane = el('div', {
        class: 'track-lane',
        'data-track-id': track.id,
        'data-track-index': index
      });
      lane.style.width = width + 'px';
      lane.style.backgroundSize = gridStep * px() + 'px 100%';
      lane.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target !== lane) return;
        Store.select(null);
        startScrub(e);
      });
      track.clips.forEach((clip) => lane.appendChild(buildClip(clip, track, index)));

      const row = el('div', { class: 'track-row' }, [buildTrackHeader(track, index), lane]);
      row.style.height = cfg.trackHeight + 'px';
      tracksEl.appendChild(row);
    });

    emptyHintEl.classList.toggle('hidden', Store.hasClips());
    playheadEl.style.left = cfg.headerWidth + Store.playhead * px() + 'px';
    zoomSlider.value = zoomToSlider(px());
  };

  /** Označí vybraný klip (bez překreslení celé timeline) */
  Timeline.updateSelection = function () {
    $$('.clip', tracksEl).forEach((c) => c.classList.toggle('selected', c.dataset.clipId === Store.selectedClipId));
  };

  /* ------------------------------------------------------------------ inicializace */

  Timeline.init = function () {
    scrollEl = $('#timeline-scroll');
    innerEl = $('#timeline-inner');
    rulerEl = $('#ruler');
    tracksEl = $('#tracks');
    playheadEl = $('#playhead');
    emptyHintEl = $('#empty-hint');
    zoomSlider = $('#zoom-slider');

    // Šířka levého panelu je v config.js – CSS ji přebírá odtud
    document.documentElement.style.setProperty('--header-w', cfg.headerWidth + 'px');

    rulerEl.addEventListener('pointerdown', (e) => {
      if (e.button === 0) startScrub(e);
    });

    zoomSlider.addEventListener('input', () => Timeline.setZoom(sliderToZoom(Number(zoomSlider.value))));

    // Ctrl + kolečko = přiblížení kolem ukazatele myši
    scrollEl.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const anchor = e.clientX - scrollEl.getBoundingClientRect().left;
      Timeline.setZoom(px() * (e.deltaY < 0 ? 1.15 : 1 / 1.15), anchor);
    }, { passive: false });

    window.addEventListener('resize', () => Timeline.render());
  };

  App.timeline = Timeline;
})(window.App = window.App || {});
