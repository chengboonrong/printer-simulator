import { readFileSync } from 'node:fs';
import { MAX_ROWS, PRINT_WIDTHS } from './samples.ts';

// Keep the viewer a single offline page, with the editor code in its own source file.
export const COMPOSER_SCRIPT = readFileSync(new URL('./composer.js', import.meta.url), 'utf8');

function icon(path: string) {
  return `<svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor"
    stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
}

const textIcon = icon('M3 6V3h14v3M10 3v14M7 17h6');
const imageIcon = icon('M3 3h14v14H3zM3 14l4-4 3 3 3-4 4 5M7 7h.1');
const actions = `
  <button data-action="up" title="Move up" aria-label="Move up">${icon('M5 9l5-5 5 5M10 4v12')}</button>
  <button data-action="down" title="Move down" aria-label="Move down">${icon('M5 11l5 5 5-5M10 16V4')}</button>
  <button data-action="remove" title="Remove block" aria-label="Remove block">${icon('M3 5h14M8 5V3h4v2M5 5l1 12h8l1-12M9 8v6M12 8v6')}</button>`;

const align = `<div class="format-group" role="group" aria-label="Alignment">
  <button data-align="left" title="Align left" aria-label="Align left">${icon('M3 4h14M3 8h9M3 12h14M3 16h9')}</button>
  <button data-align="center" title="Center" aria-label="Center">${icon('M3 4h14M6 8h8M3 12h14M6 16h8')}</button>
  <button data-align="right" title="Align right" aria-label="Align right">${icon('M3 4h14M8 8h9M3 12h14M8 16h9')}</button>
</div>`;

export const COMPOSER_BUTTON = `<button id="compose" aria-haspopup="dialog" aria-controls="custom">
  ${icon('M12 4H3v13h13V9M8 9l7-7 3 3-7 7-4 1z')} <span>Custom<span class="extra"> print</span></span>
</button>`;

export const COMPOSER_HTML = /* html */ `
<dialog id="custom" aria-labelledby="custom-title" data-max-rows="${MAX_ROWS}">
  <div class="custom-head">
    <h2 id="custom-title">Custom print</h2>
    <div class="print-options">
      <div class="format-group" role="group" aria-label="Print type">
        <button data-kind="receipt" aria-pressed="true">Receipt</button>
        <button data-kind="label" aria-pressed="false">Label</button>
      </div>
      <select id="print-width" aria-label="Paper width" title="Paper width">
        ${Object.entries(PRINT_WIDTHS).map(([mm, dots]) =>
          `<option value="${dots}"${mm === '80' ? ' selected' : ''}>${mm} mm</option>`).join('')}
      </select>
    </div>
    <button id="close-custom" aria-label="Close editor" title="Close editor">${icon('M4 4l12 12M16 4L4 16')}</button>
  </div>
  <div class="custom-body">
    <div id="editor">
      <div id="blocks"></div>
      <div id="add-block">
        <button id="add-text">${textIcon} Add text</button>
        <button id="add-image">${imageIcon} Add image</button>
        <input type="file" id="images" hidden multiple accept="image/png,image/jpeg,image/webp,image/gif,image/bmp">
      </div>
      <p class="custom-hint">You can also drop or paste images here.</p>
    </div>
    <section id="proof" aria-label="Print preview">
      <div class="proof-heading"><h3 id="proof-title">Print preview</h3><span id="dimensions"></span></div>
      <div id="proof-scroll" tabindex="0" role="region" aria-labelledby="proof-title">
        <p id="no-preview">Type text or add an image to preview your print.</p>
        <div id="sheet" hidden></div>
      </div>
    </section>
  </div>
  <div class="custom-foot">
    <span id="custom-message" role="status"></span>
    <button id="print-custom" disabled>${icon('M5 7V2h10v5M5 15H2V7h16v8h-3M5 12h10v6H5zM14 9.5h1')} Print</button>
  </div>

  <template id="text-block">
    <section class="edit-block" aria-label="Text block">
      <div class="block-title">${textIcon}<h3>Text</h3>${actions}</div>
      <div class="format">
        <div class="font-options">
          <select data-style="family" title="Font" aria-label="Font">
            <option value="mono">Monospace</option><option value="sans">Sans serif</option>
            <option value="serif">Serif</option><option value="condensed">Condensed</option>
            <option value="" disabled>Mixed</option>
          </select>
          <select data-style="size" title="Font size in dots" aria-label="Font size in dots">
            ${[12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 96].map(n =>
              `<option value="${n}">${n}</option>`).join('')}
            <option value="" disabled>Mix</option>
          </select>
        </div>
        <div class="format-group" role="group" aria-label="Text styles">
          <button data-style="bold" title="Bold" aria-label="Bold"><b>B</b></button>
          <button data-style="italic" title="Italic" aria-label="Italic"><i>I</i></button>
          <button data-style="underline" title="Underline" aria-label="Underline"><u>U</u></button>
          <button data-style="strike" title="Strikethrough" aria-label="Strikethrough"><s>S</s></button>
          <button data-style="reverse" title="White on black" aria-label="White on black"><span>A</span></button>
        </div>
        ${align}
      </div>
      <textarea rows="4" aria-label="Print text" placeholder="Type or paste text…" spellcheck="false"></textarea>
      <p class="custom-hint">Select words to style them, or format the whole block.</p>
    </section>
  </template>

  <template id="image-block">
    <section class="edit-block" aria-label="Image block">
      <div class="block-title">${imageIcon}<h3></h3>${actions}</div>
      <div class="format">
        <select data-mode aria-label="Image treatment" title="Image treatment">
          <option value="photo">Photo · dither</option><option value="logo">Logo · solid</option>
        </select>
        ${align}
      </div>
      <label>Width<input type="range" data-width min="5" max="100" value="100"><output></output></label>
      <label>Darkness<input type="range" data-ink min="1" max="99" value="50"><output></output></label>
    </section>
  </template>
</dialog>`;

export const COMPOSER_CSS = /* css */ `
  #compose, #custom button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; }
  #compose { width: 100%; margin-top: 8px; height: 36px; background: #303936;
    border: 1px solid #527064; color: #c1ebd8; font-weight: 600; }
  #custom { --accent: #b4e4cf; --muted: #b7bec6; --edge: #45484e;
    color-scheme: dark; color: #eff0f1; background: #222428; border: 1px solid var(--edge);
    margin: auto; padding: 0; width: min(1120px, 96vw); max-width: none; max-height: none;
    height: min(710px, 92dvh); border-radius: 12px; box-shadow: 0 24px 80px #0008; font-size: 13px; }
  #custom[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; }
  #custom::backdrop { background: #08090ca6; }
  #custom h2, #custom h3, #custom p { margin: 0; }
  #custom h2 { font-size: 17px; }
  #custom h3 { font-size: 13px; font-weight: 600; }
  #custom button, #custom select { font: 500 13px system-ui, sans-serif; white-space: nowrap;
    border-radius: 5px; height: 34px; cursor: pointer; }
  #custom button:disabled, #compose:disabled { cursor: default; filter: none; opacity: .4; }
  #custom select { padding: 0 6px; background: #303338; color: #f0f2f3; border: 1px solid #565b62; }
  .custom-head, .custom-foot, .print-options, .block-title, .proof-heading, .format, .format-group,
  .font-options, #add-block { display: flex; align-items: center; gap: 8px; }
  .custom-head, .custom-foot { padding: 14px 20px; gap: 18px; }
  .custom-head { border-bottom: 1px solid #15161a; }
  .custom-foot { justify-content: space-between; border-top: 1px solid #15161a; }
  .print-options, #print-custom { margin-left: auto; }
  #custom #close-custom, .block-title button { color: #c9cdd3; background: transparent; width: 30px; padding: 0; }
  #custom #close-custom:hover, .block-title button:enabled:hover { background: #3c4046; }
  #custom .block-title button[data-action=remove]:hover { color: #ffc0ab; }
  #custom #print-custom { background: var(--accent); color: #16392c; font-weight: 650;
    height: 38px; min-width: 116px; }
  #custom-message { font-size: 12px; line-height: 1.4; color: var(--muted); }
  #custom-message.error { color: #ffb29d; }
  .custom-body { min-height: 0; display: grid; grid-template-columns: minmax(400px, .95fr) minmax(0, 1.15fr); }
  #editor { overflow: auto; background: #1c1e22; padding: 18px; container-type: inline-size; }
  #custom.dropping #editor { outline: 2px dashed var(--accent); outline-offset: -6px; }
  #blocks { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); }
  .edit-block { min-width: 0; border: 1px solid var(--edge); padding: 8px 12px 12px; background: #282b30;
    border-radius: 8px; }
  .edit-block:focus-within { border-color: #749e8e; }
  .block-title { gap: 2px; margin-bottom: 8px; }
  #custom .block-title h3 { margin-right: auto; padding-left: 6px; white-space: nowrap;
    overflow: hidden; text-overflow: ellipsis; }
  .block-title > svg { flex: none; color: var(--muted); }
  .format { flex-wrap: wrap; justify-content: space-between; margin-bottom: 10px; }
  .font-options { gap: 4px; }
  .format-group { gap: 0; padding: 2px; background: #191b1f; border-radius: 6px; }
  #custom .format-group button { height: 30px; padding: 0 12px; border-radius: 4px;
    color: #d6dade; background: transparent; }
  #custom .format button { font-size: 15px; width: 30px; padding: 0; }
  #custom button[data-style=italic] { font: 600 17px Georgia, serif; }
  #custom button[data-style=reverse] span { color: #17191c;
    background-color: #d6dade; padding: 0 3px; font-size: 13px; border-radius: 2px; }
  #custom .format-group button[aria-pressed=true] { color: #16392c; background: var(--accent); }
  #custom button[data-style=reverse][aria-pressed=true] span { background: #16392c; color: var(--accent); }
  #custom .format-group button[aria-pressed=mixed] { box-shadow: inset 0 -2px var(--accent); }
  #custom .format-group button[aria-pressed=false]:hover { background: #303338; }
  #custom textarea { display: block; width: 100%; border: 1px solid #555a63; font: 15px/1.5 system-ui, sans-serif;
    background: #191b1f; color: #f1f3f5; border-radius: 5px; padding: 10px 12px; resize: vertical; min-height: 70px; }
  #custom textarea::placeholder { color: #a2aab4; }
  #custom .custom-hint { font-size: 12px; color: var(--muted); margin-top: 9px; line-height: 1.45; }
  #add-block { margin-top: 12px; }
  #add-block button { flex: 1; background: #303338; border: 1px solid #50535a; height: 38px; }
  #editor > .custom-hint { text-align: center; }
  .edit-block label { display: grid; grid-template-columns: 66px 1fr 40px; gap: 8px; align-items: center;
    min-height: 32px; font-size: 12px; color: #d6dade; }
  .edit-block input { accent-color: var(--accent); width: 100%; cursor: pointer; }
  .edit-block output { font-variant-numeric: tabular-nums; text-align: right; }
  #proof { min-width: 0; min-height: 0; background: #32353b; display: flex; flex-direction: column;
    border-left: 1px solid #141619; }
  .proof-heading { justify-content: space-between; padding: 18px 20px 12px; }
  #dimensions { color: #c8cdd4; font-size: 12px; font-variant-numeric: tabular-nums; }
  #proof-scroll { flex: 1; min-height: 0; overflow: auto; padding: 12px 20px 30px; display: flex; flex-direction: column; }
  #custom #no-preview { margin: auto; max-width: 218px; text-align: center; color: #c6cbd2; font-size: 14px; line-height: 1.6; }
  #sheet { flex: none; margin: auto; max-width: 100%; background: white; padding: 14px 8px 24px;
    box-shadow: 0 6px 20px #1116; line-height: 0; }
  #sheet::after { content: ""; display: block; margin: 16px 0 0; border-bottom: 2px dashed #bbb; }

  @container (max-width: 460px) {
    .font-options { flex: 1 0 100%; }
    .font-options select:first-child { flex: 1; }
  }
  @media (max-width: 760px) and (orientation: portrait) {
    #tests:not([hidden]) { display: grid; grid-template-columns: 1fr auto; column-gap: 6px; }
    #tests .buttons { gap: 6px; }
    #tests .buttons button { white-space: nowrap; }
    #tests #source, #tests #feedback { grid-column: 1 / -1; }
    #compose { width: auto; min-width: 86px; padding: 0 8px; margin-top: 0; }
    #compose .extra { display: none; }
  }
  @media (max-width: 780px), (max-height: 540px) {
    #custom { height: 100dvh; width: 100vw; border: none; border-radius: 0; }
    .custom-head, .custom-foot { padding: 9px 12px; gap: 8px; }
    #editor { padding: 10px; }
    #custom textarea { font-size: 16px; }
    .proof-heading, #proof-scroll { padding: 10px 12px; }
    #custom #print-custom { min-width: 86px; }
    .custom-body { grid-template-columns: minmax(320px, 1fr) minmax(0, 1fr); }
  }
  @media (max-width: 680px) and (orientation: portrait), (max-width: 550px) {
    .custom-head { display: grid; grid-template-columns: 1fr auto; gap: 4px 8px; }
    .print-options { grid-area: 2 / 1 / 3 / -1; margin: 0; justify-content: space-between; }
    .custom-body { grid-template-columns: minmax(0, 1fr); grid-template-rows: 3fr 2fr; }
    #proof { border-left: 0; border-top: 1px solid #141619; }
    #proof-scroll { padding-top: 0; }
    #custom textarea { height: 96px; }
    #custom .custom-hint { font-size: 11.5px; }
    .format { gap: 6px; }
    .edit-block { padding: 5px 9px 9px; }
    .block-title { margin-bottom: 4px; }
    #custom-message { font-size: 11px; }
  }
  @media (max-width: 350px) {
    #tests .buttons button, #compose { font-size: 12px; }
    #compose { min-width: 0; }
    #custom .format button { width: 28px; }
  }
`;
