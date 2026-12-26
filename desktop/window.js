// Only the bundled WKWebView receives this UI. LAN print clients never receive
// the viewer, printer controls, or the private native message channel.
window.addEventListener('DOMContentLoaded', () => {
  const style = document.createElement('style');
  style.textContent = `
    #wifi-panel { padding: 8px 14px; border-bottom: 1px solid #383a40; }
    #wifi-open { display: flex; align-items: center; width: 100%; padding: 5px 0;
      background: transparent; gap: 8px; font-weight: 550; }
    #wifi-open svg { color: #b4e4cf; }
    #wifi-indicator { color: #bbc0c6; font-weight: 400; font-size: 12px; margin-left: auto; }
    #wifi-panel.enabled #wifi-indicator { color: #9febca; }
    #wifi-address { margin: 3px 0 4px; font: 13px/1.5 Menlo, monospace; color: #b4e4cf; }
    #wifi-address:empty { display:none; }
    #wifi { color-scheme:dark; width:min(428px,90vw); padding:22px; background:#222428;
      color:#eff0f1; border:1px solid #50545b; border-radius:12px; box-shadow:0 18px 50px #0007; }
    #wifi::backdrop { background:#08090ca6; }
    #wifi h2 { font-size:18px; margin:0; }
    #wifi p { font-size:13px; line-height:1.55; color:#c6cbd1; margin:8px 0 18px; }
    #wifi label { display:block; font:600 13px system-ui; margin-bottom:7px; }
    #wifi input { width:100%; font:15px Menlo,monospace; padding:10px;
      background:#191b1f; color:#fff; border:1px solid #62676f; border-radius:5px; }
    #wifi input::placeholder { color:#a9afb6; }
    #wifi dl { margin:18px 0 0; padding:13px; background:#303338; border-radius:6px;
      display:grid; grid-template-columns:auto 1fr; gap:9px; font-size:13px; }
    #wifi dt { color:#c6cbd1; }
    #wifi dd { margin:0; font-weight:550; text-align:right; user-select:text; }
    #wifi-message { min-height:20px; margin:12px 0 16px; }
    #wifi-message.error { color:#ffb29d; }
    #wifi-actions { display:flex; justify-content:flex-end; gap:8px; }
    #wifi-actions button { padding:8px 14px; border-radius:6px; font-weight:550; }
    #wifi-submit { color:#16392c; background:#b4e4cf; }
    #wifi-submit.stop { color:#fff; background:#87453b; }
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
    </section>`);
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="wifi" aria-labelledby="wifi-title">
      <form id="wifi-form">
        <h2 id="wifi-title">Wi-Fi printing</h2>
        <p>Connect both devices to the same private network. The printer will accept network jobs from the address you enter.</p>
        <label for="wifi-peer">Sending device’s IPv4 address</label>
        <input id="wifi-peer" type="text" spellcheck="false" autocomplete="off" autofocus maxlength="15"
          placeholder="e.g. 192.168.1.50" required>
        <dl>
          <dt>Printer IP on this Mac</dt><dd id="wifi-ip">Checking…</dd>
          <dt>Printer type</dt><dd>Network ESC/POS</dd>
          <dt>Print port</dt><dd>TCP 9100</dd>
          <dt>Epson queries</dt><dd>UDP 3289</dd>
        </dl>
        <p id="wifi-message" role="status"></p>
        <div id="wifi-actions">
          <button type="button" id="wifi-close">Done</button>
          <button type="submit" id="wifi-submit">Start sharing</button>
        </div>
      </form>
    </dialog>`);
  const dialog = document.querySelector('#wifi');
  const open = document.querySelector('#wifi-open');
  const peer = document.querySelector('#wifi-peer');
  const submit = document.querySelector('#wifi-submit');
  const message = document.querySelector('#wifi-message');
  let enabled = false;
  const send = command => window.ipc.postMessage(command);
  window.wifiStatus = ({host, client, addresses, error, stopped}) => {
    if (stopped) {
      document.querySelector('#feedback').textContent = 'Printer stopped. Quit and reopen Printer Simulator.';
      document.querySelector('#feedback').className = 'error';
      for (const button of document.querySelectorAll('#tests button, #wifi-open')) button.disabled = true;
      dialog.close();
      return;
    }
    enabled = !!host;
    document.querySelector('#wifi-panel').classList.toggle('enabled',enabled);
    document.querySelector('#wifi-indicator').textContent = enabled ? 'On' : 'Off';
    document.querySelector('#wifi-ip').textContent = host || addresses.join(', ') || 'No private network';
    document.querySelector('#wifi-address').textContent = enabled ? host + ' · TCP 9100' : '';
    submit.textContent = enabled ? 'Stop sharing' : 'Start sharing';
    submit.classList.toggle('stop',enabled);
    submit.disabled = !enabled && !addresses.length;
    peer.disabled = enabled;
    if (enabled) peer.value = client;
    message.classList.toggle('error',!!error);
    message.textContent = error || (enabled
      ? 'Add this Mac’s printer IP and port on the sending device. Prints appear in this window.'
      : 'The viewer stays on this Mac. Sharing turns off when you quit the app.');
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
  window.addEventListener('focus', () => { if (dialog.open) send('status'); });
  document.querySelector('#wifi-form').onsubmit = e => {
    e.preventDefault();
    submit.disabled = true;
    send(enabled ? 'disable' : peer.value.trim());
  };
  window.printerMenu = name => {
    if (document.querySelector('dialog[open]')) return;
    const selector = { compose: '#compose', wifi: '#wifi-open', receipt: '[data-test=receipt]',
      label: '[data-test=label]', replay: '#replay', logs: '#toggle-logs' }[name];
    if (selector) document.querySelector(selector).click();
  };
  send('status');
});
