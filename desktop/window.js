// Only the bundled WKWebView receives this UI. LAN print clients never receive
// the viewer, printer controls, or the private native message channel.
window.addEventListener('DOMContentLoaded', () => {
  // Skip WebKit's shadow buffers while the window is fully obscured.
  // Keep the printer layout and incoming jobs live for the next visible frame.
  const syncVisibility = () => document.documentElement.classList.toggle('occluded', document.hidden);
  document.addEventListener('visibilitychange', syncVisibility);
  syncVisibility();

  const style = document.createElement('style');
  style.textContent = `
    .occluded #main :is(.chassis, .slot, .cutter, .stub, .paper),
    .occluded #main .chassis::before, .occluded #main .indicators span::before {
      box-shadow: none;
    }
    @media not (prefers-contrast: more) {
      /* Draw the printer's fine edges without allocating a blur for each one. */
      .glass .chassis::before {
        box-shadow: inset 0 1px #ffffff40, inset 0 -1px #0007, 0 2px #0e0f11, 0 3px #ffffff14;
      }
      .glass .slot { box-shadow: 0 -2px #202328, 0 1px #777b7f, 0 0 0 5px #1d2024, 0 1px 0 6px #686c71; }
      .glass .stub { box-shadow: none; }
      .glass .cutter { box-shadow: 0 1px #0008; }
      .glass .face { text-shadow: 0 1px #111; }
      .glass .indicators span::before { box-shadow: inset 0 1px #07080a, 0 1px #727578; }
      .glass .device:not([data-state="disconnected"]) .power::before {
        box-shadow: 0 0 0 1px #73f7b845, 0 0 0 3px #6affb214, inset 0 1px #d5fae3;
      }
      html.glass, .glass body { background: transparent; }
      .glass aside, .glass .toolbar, .glass #printer-tabs {
        background: rgb(14 16 22 / 32%);
        box-shadow: inset 0 1px rgb(255 255 255 / 24%);
      }
      .glass header .meta, .glass header .gear, .glass #wifi-indicator,
      .glass #guide p, .glass #phase:not(.busy) { color: #e1e6ec; }
      .glass #feedback { color: #b4e4cf; }
      .glass #feedback.error { color: #ffc4b5; }
      .glass header .badge { color: #92e6ad; background: #143d2bd9; }
      .glass header .badge.warn { color: #ffcd74; background: #493413d9; }
      .glass header .badge.err { color: #ffadad; background: #522526d9; }
      .glass .tools button:disabled { opacity: .68; }
      .glass #wifi-open:disabled { opacity: .9; }
      .glass #list { background: #1e1f22; }
      .glass #wifi, .glass #printers {
        background: rgb(34 36 40 / 60%);
        -webkit-backdrop-filter: blur(16px) saturate(170%);
        backdrop-filter: blur(16px) saturate(170%);
      }
    }
    #wifi-panel { padding: 8px 14px; border-bottom: 1px solid #383a40; }
    #wifi-open { display: flex; align-items: center; width: 100%; padding: 5px 0;
      background: transparent; gap: 8px; font-weight: 550; }
    #wifi-open svg { color: #b4e4cf; }
    #wifi-indicator { color: #bbc0c6; font-weight: 400; font-size: 12px; margin-left: auto; }
    #wifi-panel.enabled #wifi-indicator { color: #9febca; }
    #wifi-address { margin: 3px 0 4px; font: 13px/1.5 Menlo, monospace; color: #b4e4cf; }
    #wifi-address:empty { display:none; }
    #wifi { color-scheme:dark; width:min(475px,90vw); max-height:90dvh; overflow:auto; padding:22px; background:#222428;
      color:#eff0f1; border:1px solid #50545b; border-radius:12px; box-shadow:0 18px 50px #0007; }
    #wifi::backdrop { background:#08090ca6; }
    #wifi h2 { font-size:18px; margin:0; }
    #wifi p { font-size:13px; line-height:1.55; color:#c6cbd1; margin:8px 0 18px; }
    #wifi label { display:block; font:600 13px system-ui; margin-bottom:7px; }
    #wifi input { width:100%; font:15px Menlo,monospace; padding:10px;
      background:#191b1f; color:#fff; border:1px solid #62676f; border-radius:5px; }
    #wifi input::placeholder { color:#a9afb6; }
    #wifi-routes { background:#2c2f34; border:1px solid #404348; border-radius:9px; }
    #wifi-routes label { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px 12px;
      padding:10px 12px; margin:0; overflow-wrap:anywhere; }
    #wifi-routes label + label { border-top:1px solid #44474b; }
    #wifi select { color-scheme:dark; font:13px Menlo,monospace; background:#1c1e22; color:#eee;
      border:1px solid #5a5d62; border-radius:6px; padding:6px; }
    #wifi-routes select { width:min(175px, 100%); flex:none; }
    #wifi-routes select:disabled { opacity:1; color:#b4e4cf; }
    #wifi .route-heading { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:baseline; gap:4px 12px;
      font-weight:600; color:#f2f3f4; margin:16px 0 9px; }
    #wifi .route-heading span { color:#b4e4cf; font-weight:500; }
    #wifi summary { color:#b4e4cf; cursor:pointer; font-size:13px; margin:14px 0; }
    #wifi details p { margin:8px 0; }
    #wifi #alias-command { font-size:13px; color:#ffb29d; margin-top:10px; }
    #wifi #alias-command:empty { display:none; }
    #wifi-message { min-height:20px; margin:12px 0 16px; }
    #wifi-message.error { color:#ffb29d; }
    #wifi-actions { display:flex; justify-content:flex-end; gap:8px; }
    #wifi-actions button { padding:8px 14px; border-radius:6px; font-weight:550; }
    #wifi-submit { color:#16392c; background:#b4e4cf; }
    #wifi-submit.stop { color:#fff; background:#87453b; }
    #update-open { width:100%; margin:4px 0; padding:7px 10px; text-align:left; font-weight:550;
      color:#c1ebd8; background:#303936; border:1px solid #527064; }
    #update { color-scheme:dark; width:min(380px,90vw); padding:22px; background:#222428;
      color:#eff0f1; border:1px solid #50545b; border-radius:12px; box-shadow:0 18px 50px #0007; }
    #update::backdrop { background:#08090ca6; }
    #update h2 { font-size:18px; margin:0; }
    #update p { font-size:13px; line-height:1.55; color:#c6cbd1; margin:8px 0 18px; }
    #update div { display:flex; justify-content:flex-end; gap:8px; }
    #update button { padding:8px 14px; border-radius:6px; font-weight:550; }
    #update-download { color:#16392c; background:#b4e4cf; }
    /* The tour turns off pointer events for everything outside its popover. */
    .driver-active dialog[open], .driver-active dialog[open] * { pointer-events:auto; }
    @media (max-width: 760px) and (orientation: portrait) {
      body:has(#wifi-panel) { grid-template-rows: auto auto auto auto minmax(0, 1fr) 54px auto; }
      #wifi-panel { grid-area: 3 / 1 / 4 / -1; background: #1e1f22; padding: 6px 14px; }
      body:has(#wifi-panel) #tests { grid-area: 4 / 1 / 5 / -1; }
      body:has(#wifi-panel) .viewer { grid-area: 5 / 1 / 6 / -1; }
      body:has(#wifi-panel) #list { grid-area: 6 / 1 / 7 / -1; }
      body:has(#wifi-panel) #guide { grid-area: 7 / 1 / 8 / 2; }
      body:has(#wifi-panel) footer { grid-area: 7 / 2 / 8 / 3; }
    }
  `;
  document.head.append(style);
  document.querySelector('#tests').insertAdjacentHTML('beforebegin', `
    <section id="wifi-panel">
      <button id="wifi-open" aria-haspopup="dialog" aria-controls="wifi">
        <svg viewBox="0 0 20 20" fill="none" width="17" height="17" stroke="currentColor"
          stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
          <path d="M2 7a12 12 0 0 1 16 0M5 10a8 8 0 0 1 10 0M8 13a3 3 0 0 1 4 0M10 16h.01"/>
        </svg>
        Wi-Fi printing <span id="wifi-indicator">Off</span>
        <svg viewBox="0 0 16 16" fill="none" width="13" height="13" stroke="currentColor"
          stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>
      </button>
      <p id="wifi-address"></p>
      <button id="update-open" aria-haspopup="dialog" hidden></button>
    </section>`);
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="wifi" aria-labelledby="wifi-title">
      <form id="wifi-form">
        <h2 id="wifi-title">Wi-Fi printing</h2>
        <p>Use the same private network. Only the sending device below can print to these addresses.</p>
        <label for="wifi-peer">Sending device’s IPv4 address</label>
        <input id="wifi-peer" type="text" spellcheck="false" autocomplete="off" autofocus maxlength="15"
          placeholder="e.g. 192.168.1.50" required>
        <p class="route-heading">Printer IPs on this Mac <span>TCP 9100 · UDP 3289</span></p>
        <div id="wifi-routes"></div>
        <details id="alias-help">
          <summary>Set up another IP address</summary>
          <p>Reserve an unused address for this Mac on your router first. Enter it here to prepare the Terminal commands. This app never runs them.</p>
          <label for="alias-ip">Reserved IPv4 address</label>
          <input id="alias-ip" type="text" maxlength="15" spellcheck="false" placeholder="Reserved printer IP" autocomplete="off">
          <div id="alias-command"></div>
          <p>Run the add command in Terminal, then refresh. After testing, stop sharing and remove only the address you added.</p>
          <button type="button" id="refresh-networks">Refresh addresses</button>
        </details>
        <p id="wifi-message" role="status"></p>
        <div id="wifi-actions">
          <button type="button" id="wifi-close">Done</button>
          <button type="submit" id="wifi-submit">Start sharing</button>
        </div>
      </form>
    </dialog>
    <dialog id="update" aria-labelledby="update-title">
      <h2 id="update-title">Software update</h2>
      <p id="update-message" role="status"></p>
      <div>
        <button id="update-close">Close</button>
        <button id="update-download" hidden>Download</button>
      </div>
    </dialog>`);
  const dialog = document.querySelector('#wifi');
  const open = document.querySelector('#wifi-open');
  const peer = document.querySelector('#wifi-peer');
  const submit = document.querySelector('#wifi-submit');
  const message = document.querySelector('#wifi-message');
  const routes = document.querySelector('#wifi-routes');
  const alias = document.querySelector('#alias-ip');
  const aliasHelp = document.querySelector('#alias-help');
  const instructions = document.querySelector('#alias-command');
  const send = command => window.ipc.postMessage(command);
  let enabled = false;
  let networks = [], printers = [], assigned = {};

  function addressNumber(input) {
    const parts = input.split('.');
    if (parts.length !== 4 || parts.some(p => !/^(0|[1-9][0-9]{0,2})$/.test(p) || +p > 255)) return null;
    return parts.reduce((n, p) => n * 256 + Number(p), 0);
  }

  function checkAlias() {
    const ip = alias.value.trim();
    instructions.textContent = '';
    if (!ip) return;
    const number = addressNumber(ip);
    const matching = networks.filter(n => {
      const id = number & ~n.mask;
      return /^en\d+$/.test(n.name) && ((addressNumber(n.address) ^ number) & n.mask) === 0 &&
        id !== 0 && id !== ~n.mask;
    });
    if (number === null || matching.length !== 1 || ip === peer.value.trim() ||
        networks.some(n => n.address === ip)) {
      instructions.textContent = 'Use an unused address on the same subnet as the Mac.';
      return;
    }
    addressCommands(instructions, matching[0].name, ip);
  }
  alias.oninput = peer.oninput = checkAlias;
  document.querySelector('#refresh-networks').onclick = () => send('status');

  function checkRoutes(error) {
    const ips = Object.values(assigned);
    const missing = printers.length - networks.length;
    let issue = error;
    if (!issue && !enabled) {
      if (!networks.length) issue = 'Connect this Mac to a private Wi-Fi network.';
      else if (missing > 0) issue = 'Assign ' + missing + ' more IP address' + (missing === 1 ? '' : 'es') + ' to this Mac to share all printers.';
      else if (ips.includes('') || new Set(ips).size !== printers.length) issue = 'Choose a different Mac IP address for every printer.';
    }
    message.classList.toggle('error', !!issue);
    message.textContent = issue || (enabled
      ? 'On the sending device, add each IP as a network ESC/POS printer on TCP port 9100.'
      : 'The viewer stays on the Mac. Sharing turns off when you quit.');
    submit.disabled = !enabled && (!printers.length || missing > 0 || ips.includes('') || new Set(ips).size !== printers.length);
  }

  function renderRoutes(error) {
    const available = networks.map(n => n.address);
    const previous = assigned;
    assigned = {};
    routes.replaceChildren();
    for (const p of printers) {
      const row = document.createElement('label');
      row.append(document.createTextNode(p.name));
      const field = document.createElement('select');
      field.dataset.route = p.id;
      field.disabled = enabled;
      field.add(new Option('Choose an IP', ''));
      for (const ip of available) field.add(new Option(ip, ip));
      const preferred = previous[p.id];
      field.value = available.includes(preferred) ? preferred :
        available.find(ip => !Object.values(assigned).includes(ip)) || '';
      assigned[p.id] = field.value;
      field.onchange = () => { assigned[p.id] = field.value; checkRoutes(); };
      row.append(field);
      routes.append(row);
    }
    aliasHelp.hidden = enabled || !networks.length;
    checkRoutes(error);
    checkAlias();
  }
  document.addEventListener('printer-list', event => {
    const next = event.detail.printers;
    const changed = printers.length !== next.length || printers.some((p, i) =>
      p.id !== next[i].id || p.name !== next[i].name);
    printers = next;
    if (changed) renderRoutes();
  });
  window.wifiStatus = ({host, client, addresses, networks: active, error, stopped}) => {
    if (stopped) {
      document.querySelector('#feedback').textContent = 'Printer stopped. Quit and reopen Printer Simulator.';
      document.querySelector('#feedback').className = 'error';
      for (const button of document.querySelectorAll('#tests button, #wifi-open, #manage-printers')) button.disabled = true;
      dialog.close();
      return;
    }
    if (host !== undefined) enabled = !!host;
    if (active) networks = active;
    if (enabled && addresses) assigned = addresses;
    document.querySelector('#wifi-panel').classList.toggle('enabled', enabled);
    document.querySelector('#wifi-indicator').textContent = enabled ? 'On' : 'Off';
    document.querySelector('#wifi-address').textContent = enabled
      ? (printers.length > 1 ? printers.length + ' printers' : Object.values(assigned)[0]) + ' · TCP 9100' : '';
    submit.textContent = enabled ? 'Stop sharing' : 'Start sharing';
    submit.classList.toggle('stop', enabled);
    peer.disabled = enabled;
    if (enabled && client) peer.value = client;
    renderRoutes(error);
    if (error && !enabled) {
      if (dialog.open) peer.focus();
      else document.querySelector('#wifi-address').textContent = error;
    }
  };
  open.onclick = () => {
    submit.disabled = true;
    send('status');
    dialog.showModal();
    if (enabled) document.querySelector('#wifi-close').focus();
  };
  document.querySelector('#wifi-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { if (!open.disabled) open.focus({ preventScroll: true }); });
  window.addEventListener('focus', () => { if (dialog.open) send('status'); });
  document.querySelector('#wifi-form').onsubmit = e => {
    e.preventDefault();
    submit.disabled = true;
    send(enabled ? 'disable' : JSON.stringify({client: peer.value.trim(), addresses: assigned}));
  };

  const update = document.querySelector('#update');
  const updateNotice = document.querySelector('#update-open');
  const download = document.querySelector('#update-download');
  function showUpdate(text) {
    document.querySelector('#update-message').textContent = text;
    download.hidden = updateNotice.hidden;
    if (!update.open) update.showModal();
  }
  // Read only the public release number. A quiet check reports nothing but a newer version.
  let checks = 0;
  async function checkUpdate(quiet) {
    const check = ++checks;
    let text;
    try {
      const response = await fetch('https://api.github.com/repos/chengboonrong/printer-simulator/releases/latest',
        { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const numbers = version => version.match(/^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/).slice(1).map(Number);
      const latest = numbers((await response.json()).tag_name);
      if (check !== checks) return;
      const current = numbers(window.appVersion);
      const changed = latest.findIndex((n, i) => n !== current[i]);
      const newer = changed >= 0 && latest[changed] > current[changed];
      updateNotice.hidden = !newer;
      updateNotice.textContent = 'Version ' + latest.join('.') + ' is available';
      text = newer
        ? 'Version ' + latest.join('.') + ' is available. You have ' + window.appVersion +
          '. Download opens the release page in your browser.'
        : 'Printer Simulator ' + window.appVersion + ' is up to date.';
      updateNotice.dataset.text = text;
    } catch {
      text = 'Could not check for updates. Check your internet connection and try again.';
    }
    if (!quiet && check === checks && update.open) showUpdate(text);
  }
  updateNotice.onclick = () => showUpdate(updateNotice.dataset.text);
  document.querySelector('#update-close').onclick = () => update.close();
  download.onclick = () => { send('download'); update.close(); };

  window.printerMenu = name => {
    if (document.querySelector('dialog[open]')) return;
    if (name === 'update') {
      showUpdate('Checking for updates…');
      checkUpdate();
      return;
    }
    const selector = { printers: '#manage-printers', compose: '#compose', wifi: '#wifi-open', receipt: '[data-test=receipt]',
      label: '[data-test=label]', replay: '#replay', logs: '#toggle-logs' }[name];
    if (selector) document.querySelector(selector).click();
  };
  send('status');
  if (window.appVersion) checkUpdate(true);
});
