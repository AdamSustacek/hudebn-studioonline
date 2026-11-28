/**
 * js/export-dialog.js
 * Dialog „Exportovat mix“ – volba formátu a kvality, průběh a stažení souboru.
 */
(function (App) {
  'use strict';

  const { $, downloadBlob, safeFileName, toast } = App.helpers;
  const cfg = App.config;
  const Store = App.store;

  const ExportDialog = {};
  let ui = {};
  let busy = false;

  function showProgress(text, fraction) {
    ui.progress.hidden = false;
    ui.progressText.textContent = text;
    if (fraction === null) {
      ui.progressFill.classList.add('indeterminate');
      ui.progressFill.style.width = '40%';
    } else {
      ui.progressFill.classList.remove('indeterminate');
      ui.progressFill.style.width = Math.round(fraction * 100) + '%';
    }
  }

  function setBusy(state) {
    busy = state;
    [ui.name, ui.format, ui.bitrate, ui.sampleRate, ui.normalize, ui.start, ui.cancel].forEach((n) => { n.disabled = state; });
  }

  function syncFormat() {
    ui.bitrateRow.hidden = ui.format.value !== 'mp3';
  }

  ExportDialog.open = function () {
    if (!Store.hasClips()) {
      toast('Nejdřív přidej nějakou hudbu.', true);
      return;
    }
    if (App.transport) App.transport.pause();
    ui.name.value = ui.name.value || cfg.export.fileName;
    ui.progress.hidden = true;
    syncFormat();
    ui.dialog.showModal();
  };

  async function run() {
    const options = {
      format: ui.format.value,
      bitrate: Number(ui.bitrate.value),
      sampleRate: Number(ui.sampleRate.value),
      normalize: ui.normalize.checked
    };
    setBusy(true);
    try {
      const blob = await App.exporter.run(Store.project, Store.buffers, options, showProgress);
      const fileName = safeFileName(ui.name.value) + '.' + options.format;
      downloadBlob(blob, fileName);
      ui.dialog.close();
      toast('Hotovo – soubor „' + fileName + '“ je uložen (' + (blob.size / 1048576).toFixed(1) + ' MB).');
    } catch (error) {
      console.error(error);
      showProgress('Export se nepovedl: ' + error.message, 0);
      toast('Export se nepovedl: ' + error.message, true);
    } finally {
      setBusy(false);
    }
  }

  ExportDialog.init = function () {
    ui = {
      dialog: $('#export-dialog'),
      form: $('#export-form'),
      name: $('#exp-name'),
      format: $('#exp-format'),
      bitrate: $('#exp-bitrate'),
      bitrateRow: $('#row-bitrate'),
      sampleRate: $('#exp-samplerate'),
      normalize: $('#exp-normalize'),
      progress: $('#exp-progress'),
      progressText: $('#exp-progress-text'),
      progressFill: $('#exp-progress-fill'),
      start: $('#exp-start'),
      cancel: $('#exp-cancel')
    };

    // Výchozí hodnoty z config.js
    ui.format.value = cfg.export.format;
    ui.bitrate.value = String(cfg.export.bitrate);
    ui.sampleRate.value = String(cfg.export.sampleRate);
    ui.normalize.checked = cfg.export.normalize;

    ui.format.addEventListener('change', syncFormat);
    ui.cancel.addEventListener('click', () => { if (!busy) ui.dialog.close(); });
    ui.dialog.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); }); // Esc během exportu
    ui.form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!busy) run();
    });
  };

  App.exportDialog = ExportDialog;
})(window.App = window.App || {});
