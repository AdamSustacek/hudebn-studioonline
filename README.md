# Hudební studio

Vícestopý editor hudby s timeline: stříhání, ořez, úprava basů / středů / výšek, fade in/out, export do MP3 a WAV.
Všechno běží lokálně v počítači, žádná hudba se nikam nenahrává.

## Spuštění

**A) Jako aplikace ve Windows (doporučeno)**
1. Nainstaluj Node.js z https://nodejs.org (verze LTS).
2. Dvakrát klikni na `Spustit.bat`. Při prvním spuštění se stáhne Electron (chvíli to trvá), potom se otevře okno aplikace.

**B) Bez instalace** – otevři `index.html` v Chrome nebo Edge. Funguje stejně.

**C) Vytvoření instalačního .exe** – v této složce spusť `npm install` a potom `npm run dist`. Hotový instalátor najdeš ve složce `dist/`.

## Jak se to používá

1. **Importovat** (nebo přetáhni soubory do okna) – MP3, WAV, OGG, M4A, FLAC. Každá skladba skončí na vlastní stopě.
2. **Kurzor** nastavíš kliknutím do časového pravítka nebo do klipu.
3. **Střih:** postav kurzor na místo řezu a stiskni **Ctrl+B** (nebo „Rozdělit“). Nechtěný kus vyber a smaž.
   **Shift+Delete** kus smaže a zároveň zacelí mezeru.
4. **Ořez:** táhni za levý nebo pravý okraj klipu.
5. **Přesun:** táhni klip myší (i na jinou stopu). Klipy se přichytávají ke kurzoru a ke krajům ostatních klipů.
6. **Fade in/out:** táhni za bílý čtvereček v horním rohu klipu, nebo použij posuvníky dole.
7. **Basy:** posuvník „Basy“ u každé stopy, nebo celkový u MASTER. Dvojklik na posuvník ho vrátí na výchozí hodnotu.
   Pokud po zesílení basů zvuk zkresluje, nech zapnutý **Limiter**.
8. **Exportovat:** zvol MP3 (128–320 kbps) nebo WAV, případně vzorkovací frekvenci.

## Klávesové zkratky

| Klávesa | Akce |
|---|---|
| Mezerník | Přehrát / pauza |
| Ctrl+B | Rozdělit klip v místě kurzoru |
| Delete | Smazat vybraný klip (Shift = i s mezerou) |
| Ctrl+D | Duplikovat klip |
| Ctrl+Z / Ctrl+Y | Zpět / znovu |
| Home | Na začátek |
| ← / → | Posun kurzoru o 1 s (Shift = 5 s) |
| + / − nebo Ctrl+kolečko | Přiblížení / oddálení |
| Ctrl+O | Importovat soubory |
| F12 | Vývojářské nástroje (jen v aplikaci) |

## Struktura projektu

```
index.html            hlavní stránka
electron-main.js      okno desktopové aplikace
package.json          závislosti a skripty (npm start / npm run dist)
Spustit.bat           spuštění ve Windows jedním kliknutím
css/
  style.css           vzhled
  responsive.css      úpravy pro menší okna
js/
  config.js           nastavení (frekvence ekvalizéru, zoom, barvy, výchozí export…)
  helpers.js          pomocné funkce
  store.js            stav projektu, historie zpět/znovu, střihové operace
  audio-engine.js     přehrávání a ekvalizér (Web Audio API), offline render
  exporter.js         export WAV / MP3
  timeline.js         timeline, klipy, vlna, tažení myší
  inspector.js        panel vlastností klipu
  export-dialog.js    dialog exportu
  main.js             propojení všeho dohromady, zkratky, import
  lib/lame.min.js     knihovna lamejs pro MP3 (LGPL)
assets/icons/         ikona aplikace (favicon.svg, icon.png)
```

## Poznámky

- „Kvalita“ při exportu = bitrate a vzorkovací frekvence. Už špatnou nahrávku to nevylepší, jen ji nezhorší.
- Projekt se zatím neukládá do souboru; hotový výsledek ulož přes Export.
- Frekvence basů (140 Hz), středů a výšek se dá změnit v `js/config.js`.
