/**
 * js/helpers.js
 * Drobné pomocné funkce používané napříč aplikací.
 */
(function (App) {
  'use strict';

  const H = {};

  /** Zkratky pro výběr prvků v DOM */
  H.$ = (selector, root) => (root || document).querySelector(selector);
  H.$$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));

  /** Vytvoří HTML prvek: el('div', {class:'x', text:'ahoj'}, [děti]) */
  H.el = function (tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach((key) => {
        const value = attrs[key];
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
        else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
        else node.setAttribute(key, value);
      });
    }
    (children || []).forEach((child) => node.appendChild(child));
    return node;
  };

  /** Unikátní ID */
  H.uid = (prefix) => (prefix || 'id') + '_' + Math.random().toString(36).slice(2, 9);

  H.clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  /** Decibely -> lineární zisk */
  H.dbToGain = (db) => Math.pow(10, db / 20);

  /** 83.456 -> "01:23.45" */
  H.formatTime = function (seconds) {
    const s = Math.max(0, seconds || 0);
    const minutes = Math.floor(s / 60);
    const rest = s - minutes * 60;
    const whole = Math.floor(rest);
    const cents = Math.floor((rest - whole) * 100);
    return pad(minutes) + ':' + pad(whole) + '.' + pad(cents);
  };

  /** Popisek na pravítku: podle kroku buď m:ss, nebo m:ss.d */
  H.formatRuler = function (seconds, step) {
    const minutes = Math.floor(seconds / 60);
    const rest = seconds - minutes * 60;
    if (step >= 1) return minutes + ':' + pad(Math.round(rest));
    const decimals = step >= 0.1 ? 1 : 2;
    return minutes + ':' + (rest < 10 ? '0' : '') + rest.toFixed(decimals);
  };

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }

  /** Stáhne Blob jako soubor */
  H.downloadBlob = function (blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  /** Odstraní z názvu souboru nepovolené znaky */
  H.safeFileName = (name) => (name || 'export').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'export';

  /** Odstraní příponu: "pisen.mp3" -> "pisen" */
  H.stripExtension = (name) => (name || '').replace(/\.[^.]+$/, '');

  /** Krátká zpráva dole na obrazovce */
  let toastTimer = null;
  H.toast = function (message, isError) {
    const node = H.$('#toast');
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('error', !!isError);
    node.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('visible'), isError ? 5000 : 2600);
  };

  /** Čeká na další vykreslení – aby UI "dýchalo" při dlouhých operacích */
  H.nextFrame = () => new Promise((resolve) => setTimeout(resolve, 0));

  App.helpers = H;
})(window.App = window.App || {});
