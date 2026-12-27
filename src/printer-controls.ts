import { readFileSync } from 'node:fs';

export const PRINTER_SCRIPT = readFileSync(new URL('./printer-controls.js', import.meta.url), 'utf8');

export const PRINTER_DIALOG = /* html */ `
<dialog id="printers" aria-labelledby="printers-title">
  <div class="manager-head">
    <h2 id="printers-title">Printers</h2>
    <button type="button" id="close-printers">Done</button>
  </div>
  <p id="printer-hint"></p>
  <div id="printer-list"></div>
  <form id="printer-form">
    <label for="printer-name">New printer</label>
    <div class="manager-input">
      <input id="printer-name" required maxlength="40" placeholder="Kitchen" autocomplete="off">
      <button id="save-printer">Add printer</button>
    </div>
    <details id="loopback-help">
      <summary>Connect a POS on this Mac</summary>
      <p>Optional. Give this printer a local IP for TCP 9100. Leave blank for built-in samples or Wi-Fi printing.</p>
      <label for="local-ip">Local IP · 127.0.0.2 to 127.0.0.254</label>
      <input id="local-ip" maxlength="15" placeholder="127.0.0.2" spellcheck="false" autocomplete="off">
      <div id="local-command"></div>
    </details>
  </form>
  <div id="remove-prompt" hidden>
    <p></p>
    <button id="confirm-remove">Remove printer</button>
    <button id="cancel-remove">Cancel</button>
  </div>
  <p id="printer-error" role="status"></p>
</dialog>`;

export const PRINTER_CSS = /* css */ `
  [hidden] { display: none !important; }
  #active-printer, .printer-tab strong, .managed-printer strong {
    display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #printer-tabs { display: flex; flex: none; gap: 8px; padding: 10px 16px; overflow: auto;
    background: #1b1d21; border-bottom: 1px solid #17181b; }
  .printer-tab { flex: 0 0 auto; padding: 8px 14px; border: 1px solid #3e4147; color: #dbe0e4;
    background: #282a2f; text-align: left; min-width: 128px; max-width: 210px; border-radius: 8px; }
  .printer-tab[aria-pressed=true] { background: #263934; border-color: #7bbba1; color: #c9f5e2; }
  .printer-tab strong, .managed-printer strong { font-size: 13px; font-weight: 600; }
  .printer-tab small, .managed-printer small { display: block; margin-top: 3px; color: #c3c9cf; font-size: 11px; }
  .printer-tab small.problem { color: #ffa88e; }
  .printer-tab small.working { color: #a6eccd; }
  #all-printers { min-width: auto; font-weight: 600; white-space: nowrap; }
  #main:has(#overview:not([hidden])) { padding:16px; }
  #overview { flex:1; display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%,226px),1fr));
    gap:14px; align-content:center; align-content:safe center; }
  .station { text-align:left; border:1px solid #51565d; padding:16px; border-radius:12px; min-width:0;
    background:linear-gradient(165deg,#393d43,#24272c); box-shadow:0 5px 10px #08090a22; }
  .station:hover { border-color:#b4e4cf; filter:none; }
  .station.current { border-color:#83b8a6; }
  .station strong { font:600 16px system-ui; color:#fff; }
  .station-title { display:flex; gap:4px; justify-content:space-between; align-items:center; }
  .station-title strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .station-title .badge { flex:none; }
  .station small { display:block; font-size:12px; color:#c5cdd2; margin-top:5px; }
  .mini-stage { position:relative; width:100%; aspect-ratio:704/500; margin-top:10px; pointer-events:none; }
  .mini-stage .device { position:absolute; top:0; left:0; width:704px; --lip:48px; isolation:isolate;
    container-type:inline-size; transform-origin:0 0; transform:scale(var(--scale,0)); }
  .mini-tray { height:346px; overflow:clip; display:flex; align-items:center; flex-direction:column;
    justify-content:flex-end; position:relative; z-index:1; }
  .mini-empty { margin:auto; font-size:24px; color:#c2cbd2; }
  #printers { width: min(465px, 94vw); max-height: 85dvh; padding: 22px; border: 1px solid #51545b;
    border-radius: 14px; background: #222428; color: #f2f4f6; color-scheme: dark; }
  #printers::backdrop { background: #08090ca8; }
  #printers h2 { margin: 0; font-size: 19px; }
  #printers p { font-size: 13px; line-height: 1.5; color: #c7cdd3; margin: 12px 0; }
  #printers button { font-size: 12px; border-radius: 6px; font-weight: 500; padding: 8px 11px; }
  .manager-head, .managed-printer, .manager-input { display: flex; align-items: center; gap: 9px; }
  .manager-head { justify-content: space-between; }
  .managed-printer { border-bottom: 1px solid #404249; padding: 10px 0; }
  #printers .choose-printer { text-align: left; background: transparent; padding: 2px 0;
    min-width: 0; flex: 1; }
  #printers .choose-printer:hover, #printers .choose-printer[aria-pressed=true] { color: #b4e4cf; }
  #printer-form { margin-top: 18px; }
  #printer-form label { display: block; font: 600 13px system-ui; margin-bottom: 8px; }
  #printer-name, #local-ip { flex: 1; min-width: 0; border: 1px solid #555960; color: white; padding: 10px;
    font: 14px system-ui; border-radius: 7px; background: #181a1d; }
  #local-ip { width:100%; }
  #loopback-help summary { margin-top: 15px; font-size:13px; color: #b4e4cf; cursor:pointer; }
  .address-example { display:block; font:12px/1.5 Menlo,monospace; user-select:all;
    overflow-wrap:anywhere; background:#191b1f; color:#e2eee9; padding:9px; border-radius:6px; }
  #printers #save-printer { background: #b4e4cf; color: #16392c; height: 40px; padding-inline: 16px; }
  #confirm-remove { color: #11201b; background: #ffad99; }
  #printers #printer-error { color: #ffa88e; margin-bottom: 0; }
  #printer-error:empty { display: none; }
  @media (max-width: 970px), (max-height: 600px) {
    #manage-printers { min-width: 34px; width: 34px; }
    #manage-printers span { display: none; }
    #printer-tabs { padding: 6px 9px; }
    .printer-tab { min-width: 105px; padding: 6px 9px; }
  }
  @media (max-width: 400px) {
    .tools { gap: 4px; }
    .tools select { max-width: 96px; }
    .tools button { padding-inline: 5px; min-width: 61px; }
  }
`;
