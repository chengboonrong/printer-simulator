import { readFileSync } from 'node:fs';
import { LIVE_VIEW_CSS, LIVE_VIEW_HTML } from './live-view.ts';
import { PRINTER_CSS, PRINTER_DIALOG, PRINTER_SCRIPT } from './printer-controls.ts';
import { COMPOSER_BUTTON, COMPOSER_CSS, COMPOSER_HTML, COMPOSER_SCRIPT } from './composer.ts';

function asset(path: string) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

export const UI_HTML = /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TM-L100 simulator</title>
<style>
  :root { --dots: 576; --paper: 576px; --base: 13.3px; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #2b2d31; color: #ddd; display: flex; height: 100dvh; }
  aside { flex: 0 0 300px; background: #1e1f22; border-right: 1px solid #111; display: flex; flex-direction: column; overflow: auto; }
  :focus-visible, .switch input:focus-visible + span { outline: 2px solid #b4e4cf; outline-offset: 2px; }
  header:focus-visible, .item:focus-visible, #main:focus-visible, #logs:focus-visible, #proof-scroll:focus-visible, .station:focus-visible, .seg button:focus-visible, #custom .format-group button:focus-visible { outline-offset: -2px; }
  .seg button.on:focus-visible, #custom .format-group button[aria-pressed=true]:focus-visible { outline-color: #16392c; }
  header { padding: 12px 14px; border-bottom: 1px solid #333; cursor: pointer; user-select: none; }
  header:hover { background: #26272b; }
  header h1 { font-size: 15px; margin: 0 0 6px; display: flex; justify-content: space-between; align-items: center; }
  header h1 .gear { color: #bcc1c8; font-size: 13px; font-weight: 400; }
  header.open .gear { color: #ddd; }
  .badge { display: inline-block; font-size: 10px; padding: 1px 6px; border-radius: 8px; margin-left: 6px; background: #3ba55d33; color: #8be3a5; }
  .badge.warn { background: #f0b23233; color: #f8ca5c; }
  .badge.err { background: #ed424533; color: #ffabab; }
  #settings { display: none; padding: 10px 14px 12px; border-bottom: 1px solid #333; background: #232428; font-size: 12px; }
  #settings.open { display: block; }
  #settings h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #bcc1c8; margin: 0 0 8px; font-weight: 600; }
  .row { display: flex; justify-content: space-between; align-items: center; padding: 5px 0; }
  .row small { display: block; color: #aeb2bb; font-size: 10.5px; margin-top: 1px; }
  .switch { position: relative; width: 32px; height: 18px; flex: none; display: inline-block; }
  .switch input { opacity: 0; position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; z-index: 1; }
  .switch input:disabled { cursor: default; }
  .switch input:focus-visible { outline: none; }
  .switch span { position: absolute; inset: 0; background: #4e5058; border-radius: 9px; cursor: pointer; transition: background .15s; }
  .switch span::before { content: ""; position: absolute; width: 14px; height: 14px; left: 2px; top: 2px; background: #fff; border-radius: 50%; transition: transform .15s; }
  .switch input:checked + span { background: #3ba55d; }
  .switch input:checked + span::before { transform: translateX(14px); }
  .switch input:disabled + span { opacity: .4; cursor: default; }
  .seg { display: flex; border-radius: 4px; overflow: hidden; }
  .seg button { border-radius: 0; padding: 4px 8px; font-size: 11px; }
  header .meta { font-size: 12px; color: #999; line-height: 1.6; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #666; margin-right: 6px; }
  .dot.on { background: #3ba55d; }
  #list { flex: 1 0 60px; overflow: auto; }
  .item { display: block; width: 100%; text-align: left; background: none; border-radius: 0; padding: 9px 14px; border-bottom: 1px solid #2a2a2a; cursor: pointer; font-size: 12px; }
  .item:hover { background: #2a2b30; }
  .item.active { background: #35373c; box-shadow: inset 3px 0 #b4e4cf; }
  .item .t { color: #bcc1c8; }
  .item .p { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #ddd; margin-top: 2px; }
  footer { padding: 10px 14px; border-top: 1px solid #333; }
  button { background: #404249; color: #eee; border: 0; padding: 6px 12px; border-radius: 4px; cursor: pointer; font: 13px system-ui, sans-serif; }
  button:hover { filter: brightness(1.14); }
  button:disabled { opacity: .55; cursor: wait; }
  .paper { width: calc(var(--paper) + 16px); background: #fff; color: #111; padding: 14px 8px 24px;
    font-family: "Menlo", "Consolas", monospace; font-size: var(--base); line-height: 1.25; }
  .ln { white-space: pre; overflow: hidden; min-height: 1.25em; }
  .ln span { display: inline-block; }
  .b { font-weight: 700; } .u { text-decoration: underline; } .r { background: #111; color: #fff; }
  .fb { font-size: 0.75em; }
  .blk { line-height: 0; position: relative; }
  .outside::after { content: ""; position: absolute; inset: 0 0 0 var(--limit); border-left: 1px dashed #b53f1c; background: #eb67372b; pointer-events: none; }
  #guide { border-bottom: 1px solid #333; padding: 12px 14px; font-size: 13px; }
  #guide select { background: #35373c; color: #eee; padding: 4px; border: 1px solid #555; border-radius: 4px; }
  #guide p { margin: 8px 0 0; color: #c4c4c5; font-size: 12px; line-height: 1.45; }
  .paper.text { width: calc(48ch + 38px); padding: 20px 18px 22px; }
  #tests { padding: 15px 14px; border-bottom: 1px solid #383a40; }
  #source { font-size: 13px; font-weight: 600; margin: 0 0 10px; }
  .buttons { display: flex; gap: 8px; }
  .buttons button { flex: 1; background: #b4e4cf; color: #16392c; font-weight: 600; padding: 10px 4px; }
  #feedback { margin: 10px 0 0; color: #a5d8c2; font-size: 12px; line-height: 1.45; }
  #feedback:empty { display: none; }
  #feedback.error { color: #ffb29d; }
  .ph { display: inline-block; border: 1px dashed #888; padding: 6px 10px; font-size: 11px; color: #444; font-family: system-ui, sans-serif; }
  .cut { border-top: 2px dashed #bbb; margin: 12px 0; position: relative; }
  .cut::after { content: "✂ cut"; position: absolute; right: 6px; top: -9px; background: #fff; color: #666; font-size: 10px; padding: 0 4px; font-family: system-ui; }
  .pulse { color: #666; font-size: 10px; text-align: center; font-family: system-ui; }
  .warn { margin-top: 16px; padding: 8px 12px; color: #945800; font: 11px system-ui; border-top: 1px solid #eee; }
  canvas { max-width: 100%; vertical-align: top; }
  footer { display: flex; gap: 8px; }
  button.on { background: #b4e4cf; color: #16392c; }
  #logs { display: none; height: 32%; background: #111214; border-top: 1px solid #000;
    overflow: auto; padding: 8px 12px; font: 11px/1.5 Menlo, Consolas, monospace; color: #b5bac1; white-space: pre-wrap; word-break: break-all; }
  #logs.open { display: block; }
  @media (max-width: 760px) and (orientation: landscape) {
    aside { flex-basis: 222px; }
    #tests, #settings, footer, #guide, header { padding: 8px; }
    .buttons button { font-size: 12px; }
    .seg button { padding: 5px; }
  }
  @media (max-width: 760px) and (orientation: portrait) {
    body { display: grid; grid-template-columns: minmax(0, 1fr) auto;
      grid-template-rows: auto auto auto minmax(0, 1fr) 54px auto; }
    aside { display: contents; }
    header, #tests, #guide, #list, footer { background: #1e1f22; }
    header { padding: 10px 14px; grid-area: 1 / 1 / 2 / -1; }
    header h1 { margin-bottom: 2px; }
    header .meta br { display: none; }
    header .meta strong { margin-right: 10px; }
    header .meta { font-size: 11px; }
    .badge { margin-right: 10px; }
    #settings { grid-area: 2 / 1 / 3 / -1; max-height: 30dvh; overflow: auto; }
    .seg button { min-height: 32px; padding: 6px 10px; }
    #tests { grid-area: 3 / 1 / 4 / -1; padding: 6px 12px; }
    #tests:not([hidden]) { display: flex; flex-direction: column; }
    #source, #feedback { order: -1; font-size: 12px; margin: 0 0 5px; line-height: 16px; }
    #tests:has(#feedback:not(:empty)) #source { display: none; }
    .viewer { grid-area: 4 / 1 / 5 / -1; }
    #list { grid-area: 5 / 1 / 6 / -1; display: flex; overflow-x: auto; }
    #list:empty::before { content: "No print jobs yet"; margin: auto; font-size: 12px; color: #bcc1c8; }
    #guide { grid-area: 6 / 1 / 7 / 2; padding: 6px 10px; border-bottom: none; }
    #guide select { max-width: 100%; height: 32px; }
    #guide p { display: none; }
    .item { width: min(84vw, 260px); padding: 6px 10px; flex: none; }
    footer { grid-area: 6 / 2 / 7 / 3; padding: 6px 10px; border: 0; }
    footer button { padding: 6px 9px; min-height: 32px; }
  }
  @media (max-width: 424px) { #guide label { font-size: 0; } #guide select { font-size: 12px; } }
  @media (prefers-reduced-motion: reduce) {
    .switch span, .switch span::before { transition: none; }
  }
  ${LIVE_VIEW_CSS}
  ${COMPOSER_CSS}
  ${PRINTER_CSS}
  ${asset('./vendor/driver.js/driver.css')}
  ${asset('./vendor/driver.js/hints.css')}
  aside footer { gap: 6px; }
  aside footer button { padding-inline: 8px; white-space: nowrap; }
  #tour { margin-left: auto; color: #b4e4cf; }
  #hints[aria-pressed=true] { background: #b4e4cf; color: #16392c; }
  .driver-hint { --driver-hint-color: #89efc2; --driver-hint-size: 21px; }
  .driver-hint-dot { box-shadow: 0 0 0 2px #16392c; }
  .driver-hint:focus-visible { outline: 2px solid white; border-radius: 50%; }
  .driver-popover { --driver-popover-font-family: system-ui, sans-serif; border-radius: 10px;
    padding: 18px; max-width: min(310px, 94vw); }
  .driver-popover-title { font-size: 16px; padding-right: 14px; }
  .driver-popover-description { font-size: 13px; color: #404249; }
  .driver-popover-close-btn { color: #555960; }
  .driver-popover-footer-btn { padding: 7px 12px; border-radius: 5px; font-weight: 600; }
  .driver-popover-next-btn { background: #205942; color: white; border-color: #205942; }
  .driver-popover-next-btn:is(:hover, :focus-visible) { background: #16392c; }
  .driver-popover button:focus-visible { outline: 2px solid #205942; outline-offset: 1px; }
  @media (max-width: 760px) {
    aside footer { gap: 4px; padding-inline: 6px; }
    aside footer button { padding-inline: 5px; font-size: 12px; }
  }
</style>
</head>
<body>
<aside>
  <header id="printer" title="Printer settings" role="button" tabindex="0" aria-controls="settings" aria-expanded="false">
    <h1><span id="active-printer">TM-L100 simulator</span> <span class="gear" aria-hidden="true">⚙ ▾</span></h1>
    <div class="meta" id="meta">…</div>
  </header>
  <div id="settings">
    <h2>Printer state</h2>
    <div class="row"><label for="s-connected">Connected<small>Off: unreachable, like a powered-off printer</small></label>
      <span class="switch"><input type="checkbox" role="switch" id="s-connected"><span></span></span></div>
    <div class="row"><label for="s-online">Online<small>Offline also while cover open / paper empty</small></label>
      <span class="switch"><input type="checkbox" role="switch" id="s-online"><span></span></span></div>
    <div class="row"><label for="s-cover">Cover open</label>
      <span class="switch"><input type="checkbox" role="switch" id="s-cover"><span></span></span></div>
    <div class="row"><span id="paper-label">Paper</span>
      <div class="seg" id="s-paper" role="group" aria-labelledby="paper-label"><button data-v="ok" aria-pressed="false">OK</button><button data-v="near-end" aria-pressed="false">Near end</button><button data-v="empty" aria-pressed="false">Empty</button></div></div>
  </div>
  <section id="tests" hidden>
    <div id="source"></div>
    <div class="buttons">
      <button data-test="receipt">Print receipt</button>
      <button data-test="label">Print label</button>
    </div>
    ${COMPOSER_BUTTON}
    <p id="feedback" role="status"></p>
  </section>
  <div id="guide" hidden>
    <label>Width guide &nbsp;<select id="roll" aria-label="Width guide">
      <option value="0">Full image</option>
      <option value="280">40 mm · 280 dots</option>
      <option value="420">58 mm · 420 dots</option>
      <option value="576">80 mm · 576 dots</option>
    </select></label>
    <p id="guide-note"></p>
  </div>
  <div id="list" role="group" aria-label="Print history"></div>
  <footer><button id="clear">Clear jobs</button><button id="toggle-logs" aria-expanded="false" aria-controls="logs">Logs</button></footer>
</aside>
${LIVE_VIEW_HTML}
${PRINTER_DIALOG}
${COMPOSER_HTML}
<script>
const BASE_PX = 13.3; // 48 columns of Font A
let receipts = [], selected = null, printer = {};
const machine = document.getElementById('machine');
const main = document.getElementById('main');
const outlet = document.getElementById('outlet');
const speed = document.getElementById('speed');
const replay = document.getElementById('replay');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
if (reduceMotion.matches) speed.value = '0';

function esc(s) { return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function statusBadge(s) {
  if (!s) return '';
  if (!s.connected) return '<span class="badge err">unreachable</span>';
  const problems = [];
  if (s.coverOpen) problems.push('cover open');
  if (s.paper === 'empty') problems.push('paper empty');
  if (!s.online) problems.push('offline');
  if (problems.length) return '<span class="badge err">' + problems.join(', ') + '</span>';
  if (s.paper === 'near-end') return '<span class="badge warn">paper near end</span>';
  return '<span class="badge">ready</span>';
}

function renderSettings() {
  const s = printer.state;
  if (!s) return;
  document.getElementById('s-connected').checked = s.connected;
  document.getElementById('s-online').checked = s.online;
  document.getElementById('s-cover').checked = s.coverOpen;
  for (const b of document.querySelectorAll('#s-paper button')) {
    const active = b.dataset.v === s.paper;
    b.classList.toggle('on', active);
    b.setAttribute('aria-pressed', String(active));
  }
}

async function updateState(patch) {
  const id = activeId;
  const res = await fetch(endpoint('/api/printer/state'), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  if (!res.ok) return;
  const state = await res.json();
  if (activeId === id) { printer.state = state; renderMeta(); renderSettings(); }
}

function machineState(s) {
  return !s?.connected ? 'disconnected' : s.paper === 'empty' ? 'empty'
    : (!s.online || s.coverOpen) ? 'fault' : s.paper === 'near-end' ? 'low' : 'ok';
}

function renderMeta() {
  machine.dataset.state = machineState(printer.state);
  const ip = printer.wifiIp || (printer.sampleSource === 'Mac' ? printer.localIp : printer.target);
  const ports = printer.wifiIp ? 'TCP 9100 · UDP 3289' : 'TCP ' + printer.tcpPort + ' · UDP ' + printer.udpPort;
  document.getElementById('meta').innerHTML =
    '<span class="dot ' + (printer.connections ? 'on' : '') + '"></span>' + (printer.connections ? 'connected' : 'idle') + statusBadge(printer.state) +
    '<br>' + (ip ? ((printer.wifiIp ? 'Wi-Fi IP' : ip.startsWith('127.') ? 'Local IP' : 'Printer IP') +
      ' &nbsp; <strong>' + esc(ip) + '</strong><br>' + ports) : 'Local samples only');
  document.getElementById('tests').hidden = !printer.sampleSource;
  document.getElementById('source').textContent = printer.sampleSource === 'Android' ? 'Send from Android' :
    machine.hidden ? 'Send to ' + document.getElementById('active-printer').textContent : 'Send from this Mac';
  if (!selected) emptyTray();
}

const feedback = document.getElementById('feedback');
const testButtons = document.querySelectorAll('#tests button');
for (const button of document.querySelectorAll('[data-test]')) button.onclick = () => sendPrint(button.dataset.test);
async function sendPrint(sample, custom) {
  const id = activeId;
  for (const b of testButtons) b.disabled = true;
  feedback.className = '';
  feedback.textContent = 'Sending ' + sample + '…';
  try {
    const response = custom
      ? await fetch(endpoint('/api/test/custom?' + new URLSearchParams({ kind: sample, width: custom.width, height: custom.height })), {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: custom.dots,
        })
      : await fetch(endpoint('/api/test/' + sample), { method: 'POST' });
    const result = await response.json();
    if (id !== activeId) return;
    if (!response.ok) throw new Error(result.error);
    feedback.textContent = (sample === 'label' ? 'Label' : 'Receipt') + ' acknowledged by the simulator.';
  } catch (e) {
    if (id !== activeId) return;
    feedback.className = 'error';
    feedback.textContent = e.message;
  } finally {
    for (const b of testButtons) b.disabled = false;
  }
}

${COMPOSER_SCRIPT}
initComposer(sendPrint);

function preview(r) {
  for (const b of r.blocks) if (b.type === 'line' && b.runs.length) return b.runs.map((x) => x.text).join('');
  const images = r.blocks.filter(b => b.type === 'image');
  if (images.length) {
    const height = images.reduce((n, b) => n + b.height, 0);
    return (r.lfc ? 'TM-L100 label' : 'ESC/POS image') + ' · ' + images[0].width + ' × ' + height + ' dots';
  }
  return r.blocks.length + ' blocks';
}

function renderList() {
  const list = document.getElementById('list');
  const focusId = document.activeElement?.dataset.job;
  list.innerHTML = '';
  for (const r of receipts) {
    const el = document.createElement('button');
    el.dataset.job = r.id;
    el.className = 'item' + (selected === r.id ? ' active' : '');
    el.setAttribute('aria-pressed', String(selected === r.id));
    el.innerHTML = '<div class="t">' + new Date(r.receivedAt).toLocaleTimeString() + ' · ' + esc(r.peer) + ' · ' + r.bytes + 'B</div><div class="p">' + esc(preview(r)) + '</div>';
    el.onclick = () => { setOverview(false); waiting.length = 0; show(r); };
    list.appendChild(el);
    if (focusId === r.id) el.focus({ preventScroll: true });
  }
}

function run(x) {
  const span = document.createElement('span');
  span.textContent = x.text;
  span.className = (x.bold ? 'b ' : '') + (x.underline ? 'u ' : '') + (x.reverse ? 'r ' : '') + (x.font === 'B' ? 'fb' : '');
  const charW = BASE_PX * 0.6 * (x.font === 'B' ? 0.75 : 1);
  span.style.fontSize = (x.height * (x.font === 'B' ? 0.75 : 1)) + 'em';
  span.style.letterSpacing = (charW * (x.width - x.height)) + 'px';
  span.style.lineHeight = '1.2';
  return span;
}

function image(b) {
  const c = document.createElement('canvas');
  c.width = b.width; c.height = b.height;
  const ctx = c.getContext('2d'), img = ctx.createImageData(b.width, b.height);
  const bytes = Uint8Array.from(atob(b.data), (ch) => ch.charCodeAt(0)), rowBytes = b.width / 8;
  for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) {
    const on = (bytes[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1, o = (y * b.width + x) * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = on ? 17 : 255; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function emptyTray() {
  const s = printer.state;
  const issue = !s?.connected ? 'Printer disconnected' : s.coverOpen ? 'Cover open' :
    s.paper === 'empty' ? 'Paper empty' : !s.online ? 'Printer offline' : '';
  const hint = issue ? 'Check the printer settings to resume printing.' : printer.sampleSource
    ? 'Choose a sample or create a <b>custom print</b>.'
    : 'Send a print job to the printer IP from the connected device.';
  outlet.innerHTML = '<div class="empty"><strong>' + (issue || 'Ready for a print job') +
    '</strong>' + hint + '</div><div class="stub"></div>';
}

function updateGuide() {
  const limit = Number(document.getElementById('roll').value);
  document.getElementById('guide-note').textContent = limit
    ? 'Shading marks pixels past the printable width, assuming a left-aligned image at full size.'
    : 'Choose a roll size to check the printable width.';
  for (const canvas of outlet.querySelectorAll('canvas')) {
    const block = canvas.parentNode;
    const outside = limit > 0 && canvas.width > limit;
    block.classList.toggle('outside', outside);
    block.style.width = outside ? 'min(100%, ' + canvas.width + 'px)' : '';
    block.style.setProperty('--limit', (100 * limit / canvas.width) + '%');
  }
}

function fitPaper() {
  const paper = outlet.querySelector('.paper');
  if (!paper || !outlet.clientWidth) return;
  const zoom = Math.min(1, (outlet.clientWidth * 0.86) / paper.offsetWidth);
  paper.style.zoom = zoom;
  // Anchor line baselines to the same pixel grid as the unanimated preview.
  const top = outlet.getBoundingClientRect().bottom - paper.getBoundingClientRect().height;
  paper.style.top = (Math.round(top) - top) / zoom + 'px';
}
new ResizeObserver(fitPaper).observe(main);

function createPaper(r) {
  const paper = document.createElement('div');
  paper.className = 'paper';
  const images = r.blocks.filter(b => b.type === 'image');
  if (!images.length) paper.classList.add('text');
  else if (r.lfc || (images.length === 1 && [280, 416].includes(images[0].width) && r.blocks.length === 2 && r.blocks[1].type === 'cut')) {
    paper.style.width = (Math.min(576, Math.max(...images.map(b => b.width))) + 16) + 'px';
  }
  for (const b of r.blocks) {
    let el = document.createElement('div');
    if (b.type === 'line') { el.className = 'ln'; b.runs.forEach((x) => el.appendChild(run(x))); }
    else if (b.type === 'image') {
      el.className = 'blk';
      el.appendChild(image(b));
    }
    else if (b.type === 'barcode') { el.className = 'blk'; el.innerHTML = '<span class="ph">▮▯▮▮▯▮ ' + esc(b.symbology) + ': ' + esc(b.data) + '</span>'; }
    else if (b.type === 'qrcode') { el.className = 'blk'; el.innerHTML = '<span class="ph">▦ QR: ' + esc(b.data) + '</span>'; }
    else if (b.type === 'cut') { el.className = 'cut'; }
    else if (b.type === 'pulse') { el.className = 'pulse'; el.textContent = 'Drawer pulse'; }
    if (b.align) el.style.textAlign = b.align;
    paper.appendChild(el);
  }
  if (r.warnings.length) {
    const w = document.createElement('div');
    w.className = 'warn'; w.textContent = 'Parser warnings: ' + r.warnings.join('; ');
    paper.appendChild(w);
  }
  paper.classList.toggle('separated', r.blocks.at(-1)?.type === 'cut');
  return paper;
}

function renderReceipt(r) {
  const paper = createPaper(r);
  outlet.replaceChildren(paper);
  if (r.lfc) updateGuide();
  fitPaper();
  return paper;
}

// Only the viewer queues motion. The printer has already accepted each of these jobs.
const waiting = [];
let motion = null;

function setPhase(phase) {
  machine.dataset.phase = phase;
  const status = document.getElementById('phase');
  const kind = document.getElementById('guide').hidden ? 'receipt' : 'label';
  const label = phase === 'feed' ? 'Printing ' + kind : phase === 'cut' ? 'Cutting' :
    phase === 'release' ? 'Releasing ' + kind : '';
  status.textContent = !signal.classList.contains('live') ? 'Reconnecting…' :
    label + (waiting.length ? ' · ' + waiting.length + ' queued' : '');
  status.classList.toggle('busy', !!motion);
  replay.disabled = machine.hidden || !selected || !Number(speed.value);
  replay.classList.toggle('playing', !!motion);
  replay.querySelector('span').textContent = motion ? 'Skip' : 'Replay';
  replay.title = motion ? 'Finish this animation' : 'Watch again without sending a print job';
}

function stopMotion() {
  motion?.cancel();
  motion = null;
  const paper = outlet.querySelector('.paper');
  if (paper) paper.style.transform = '';
  setPhase('idle');
}

function finishMotion() {
  stopMotion();
  if (waiting.length) show(waiting.shift(), true);
}

function animatePrint(paper) {
  const height = paper.offsetHeight;
  const blade = document.getElementById('blade');
  const steps = [];
  const at = y => 'translateY(' + y + 'px)';
  // Start at the blank paper already protruding from the slot, inside the top margin.
  let remaining = height - 12;
  function feedTo(y) {
    const distance = remaining - y;
    if (distance <= 0) return;
    // A brief motor ramp at either end, with a constant feed through the print head.
    const duration = Math.max(180, distance / height * Math.max(480, Math.min(height * 5, 7500)));
    steps.push(['feed', paper, [
      { transform: at(remaining), easing: 'ease-in' },
      { transform: at(remaining - distance * .04), offset: .065 },
      { transform: at(y + distance * .04), offset: .935, easing: 'ease-out' },
      { transform: at(y) }
    ], duration]);
    remaining = y;
  }
  for (const cut of paper.querySelectorAll('.cut')) {
    feedTo(cut.nextElementSibling ? height - cut.offsetTop : 0);
    steps.push(['cut', blade, [
      { transform: at(0) }, { transform: at(-10), offset: .4 },
      { transform: at(-10), offset: .55 }, { transform: at(0) }
    ], 230]);
  }
  feedTo(0);
  if (paper.classList.contains('separated')) {
    steps.push(['release', paper, [
      { transform: at(0), easing: 'ease-out' }, { transform: at(-18), offset: .42 },
      { transform: at(-16), offset: .65 }, { transform: at(-16) }
    ], 440]);
  }

  function next() {
    if (!steps.length) return finishMotion();
    const [phase, element, frames, duration] = steps.shift();
    if (element === paper) paper.style.transform = frames.at(-1).transform;
    const animation = element.animate(frames, { duration, fill: 'backwards' });
    motion = animation;
    animation.playbackRate = Number(speed.value);
    setPhase(phase);
    animation.onfinish = () => { if (motion === animation) next(); };
  }
  next();
}

function show(r, animate = false) {
  selected = r?.id ?? null;
  stopMotion();
  renderList();
  document.getElementById('guide').hidden = !r?.lfc;
  if (!r) return emptyTray();
  const paper = renderReceipt(r);
  const play = !machine.hidden && animate && Number(speed.value) && !document.hidden;
  // Long jobs grow up out of the slot. History opens at the first line instead.
  if (!machine.hidden) main.scrollTop = play ? main.scrollHeight : 0;
  if (play) animatePrint(paper);
}

function receive(r) {
  if (receipts.some(old => old.id === r.id)) return;
  receipts = [r, ...receipts].slice(0, 100);
  if (!motion) return show(r, true);
  waiting.push(r);
  if (waiting.length >= 100) return finishMotion();
  renderList();
  setPhase(machine.dataset.phase);
}

function catchUp() {
  const latest = waiting.at(-1);
  waiting.length = 0;
  if (latest) show(latest);
  else stopMotion();
}

replay.onclick = () => motion ? finishMotion() : show(receipts.find(r => r.id === selected), true);
speed.onchange = () => {
  if (!Number(speed.value)) catchUp();
  else if (motion) motion.playbackRate = Number(speed.value);
  else setPhase('idle');
};
reduceMotion.onchange = () => {
  speed.value = reduceMotion.matches ? '0' : '1';
  speed.onchange();
};
document.addEventListener('visibilitychange', () => { if (document.hidden) catchUp(); });

async function load() {
  const id = activeId;
  const previous = receipts;
  const [info, history, group] = await Promise.all(['/api/printer', '/api/receipts', '/api/printers'].map(url => fetch(endpoint(url)).then(r => r.json())));
  if (id !== activeId || !info.state) return;
  printer = info;
  updatePrinters(group);
  renderMeta(); renderSettings();
  // Do not overwrite live jobs or resurrect cleared jobs if the snapshot arrives late.
  if (previous !== receipts) return;
  receipts = history;
  if (motion && receipts.some(r => r.id === selected)) renderList();
  else { waiting.length = 0; show(receipts[0]); }
}

document.getElementById('roll').onchange = updateGuide;
const printerEl = document.getElementById('printer'), settingsEl = document.getElementById('settings');
printerEl.onclick = () => {
  const open = settingsEl.classList.toggle('open');
  printerEl.classList.toggle('open', open);
  printerEl.setAttribute('aria-expanded', String(open));
};
printerEl.onkeydown = e => {
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); printerEl.click(); }
};
document.getElementById('s-connected').onchange = (e) => updateState({ connected: e.target.checked });
document.getElementById('s-online').onchange = (e) => updateState({ online: e.target.checked });
document.getElementById('s-cover').onchange = (e) => updateState({ coverOpen: e.target.checked });
for (const b of document.querySelectorAll('#s-paper button')) b.onclick = () => updateState({ paper: b.dataset.v });

const signal = document.getElementById('signal');
document.getElementById('clear').onclick = () => fetch(endpoint('/api/receipts'), { method: 'DELETE' });

const logsEl = document.getElementById('logs'), logsBtn = document.getElementById('toggle-logs');
function appendLog(line) {
  const atBottom = logsEl.scrollTop + logsEl.clientHeight >= logsEl.scrollHeight - 4;
  logsEl.textContent += line + '\\n';
  if (logsEl.textContent.length > 200000) logsEl.textContent = logsEl.textContent.slice(-150000);
  if (atBottom) logsEl.scrollTop = logsEl.scrollHeight;
}
logsBtn.onclick = async () => {
  const open = logsEl.classList.toggle('open');
  logsBtn.classList.toggle('on', open);
  logsBtn.setAttribute('aria-expanded', String(open));
  if (open && !logsEl.textContent) {
    const id = activeId;
    const lines = await (await fetch(endpoint('/api/logs'))).json();
    if (activeId !== id) return;
    lines.forEach(appendLog);
    logsEl.scrollTop = logsEl.scrollHeight;
  }
};
${PRINTER_SCRIPT}
</script>
<script>${asset('./vendor/driver.js/driver.js.iife.js')}</script>
<script>${asset('./vendor/driver.js/hints.iife.js')}</script>
<script>${asset('./tutorial.js')}</script>
</body>
</html>
`;
