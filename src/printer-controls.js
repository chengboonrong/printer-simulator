// One active stream, even with many printers. The group event gives the
// other tabs their current counts and status without mixing their receipts.
let activeId = '1', events;
let group = {printers: []};
const widths = new Map();
const tabs = document.getElementById('printer-tabs');
const overview = document.getElementById('overview');
const allPrinters = document.getElementById('all-printers');
const manager = document.getElementById('printers');
const manage = document.getElementById('manage-printers');
const printerForm = document.getElementById('printer-form');
const nameInput = document.getElementById('printer-name');
const localInput = document.getElementById('local-ip');
const localHelp = document.getElementById('loopback-help');
const errorText = document.getElementById('printer-error');
const removePrompt = document.getElementById('remove-prompt');
const saveButton = document.getElementById('save-printer');
const roll = document.getElementById('roll');

function addressCommands(box, iface, ip) {
  const command = 'sudo /sbin/ifconfig ' + iface;
  box.replaceChildren();
  for (const [text, value] of [
    ['Add in Terminal if this IP is unassigned', command + ' alias ' + ip + ' netmask 255.255.255.255'],
    ['Remove only an IP you added, after testing', command + ' -alias ' + ip],
  ]) {
    const description = document.createElement('p');
    description.textContent = text;
    const code = document.createElement('code');
    code.className = 'address-example';
    code.textContent = value;
    box.append(description, code);
  }
}
localInput.oninput = () => {
  const box = document.getElementById('local-command');
  const ip = localInput.value.trim();
  box.replaceChildren();
  if (/^127\.0\.0\.[1-9]\d{0,2}$/.test(ip) && +ip.slice(8) >= 2 && +ip.slice(8) <= 254) {
    addressCommands(box, 'lo0', ip);
  }
};

function endpoint(url, id = activeId) {
  return url + (url.includes('?') ? '&' : '?') + 'printer=' + encodeURIComponent(id);
}

function updatePrinters(next) {
  group = next;
  manage.hidden = !group.editable;
  const current = group.printers.find(p => p.id === activeId);
  if (!current) return selectPrinter('1');
  const single = group.printers.length === 1;
  const heading = single && current.name === 'Counter' ? 'TM-L100 simulator' : current.name;
  document.getElementById('active-printer').textContent = heading;
  document.title = heading;
  if (printer.id === current.id && printer.wifiIp !== current.wifiIp) {
    printer.wifiIp = current.wifiIp;
    renderMeta();
  }
  tabs.hidden = single;
  if (single && !overview.hidden) setOverview(false);
  const existing = new Map([...tabs.querySelectorAll('[data-printer]')].map(b => [b.dataset.printer, b]));
  for (const p of group.printers) {
    const tab = existing.get(p.id) || document.createElement('button');
    if (!existing.has(p.id)) {
      tab.type = 'button';
      tab.dataset.printer = p.id;
      tab.className = 'printer-tab';
      tab.innerHTML = '<strong></strong><small></small>';
      tab.onclick = () => selectPrinter(p.id);
      tabs.appendChild(tab);
    }
    existing.delete(p.id);
    tab.setAttribute('aria-pressed', String(overview.hidden && p.id === activeId));
    tab.querySelector('strong').textContent = p.name;
    const state = p.state;
    const issue = !state.connected ? 'Disconnected' : state.coverOpen ? 'Cover open' :
      !state.online ? 'Offline' : state.paper === 'empty' ? 'Paper empty' : state.paper === 'near-end' ? 'Paper low' : '';
    const detail = tab.querySelector('small');
    detail.textContent = (issue || p.wifiIp || p.localIp || 'Ready') + ' · ' + p.jobs + (p.jobs === 1 ? ' job' : ' jobs');
    detail.className = issue ? 'problem' : p.wifiIp ? 'working' : '';
    tab.title = p.name + (p.wifiIp ? ' · ' + p.wifiIp + ':9100' : '');
  }
  for (const tab of existing.values()) tab.remove();
  if (!overview.hidden) renderOverview();
  if (manager.open) renderManager();
  document.dispatchEvent(new CustomEvent('printer-list', {detail: group}));
}

const resizeStation = new ResizeObserver(entries => {
  for (const {target, contentRect} of entries) target.style.setProperty('--scale', contentRect.width / 704);
});

function setOverview(show) {
  overview.hidden = !show;
  machine.hidden = show;
  if (printer.state) renderMeta();
  allPrinters.setAttribute('aria-pressed', String(show));
  for (const tab of tabs.querySelectorAll('[data-printer]')) {
    tab.setAttribute('aria-pressed', String(!show && tab.dataset.printer === activeId));
  }
  if (show) {
    catchUp();
    renderOverview();
  } else {
    resizeStation.disconnect();
    overview.replaceChildren();
    fitPaper();
  }
  setPhase(machine.dataset.phase);
}

function renderOverview() {
  const old = new Map([...overview.children].map(s => [s.dataset.station, s]));
  for (const p of group.printers) {
    const station = old.get(p.id) || document.createElement('button');
    const entering = !old.has(p.id);
    old.delete(p.id);
    if (entering) {
      station.className = 'station';
      station.dataset.station = p.id;
      station.innerHTML = '<div class="station-title"><strong></strong><span></span></div><small></small>' +
        '<div class="mini-stage"><div class="device"><div class="mini-tray"></div></div></div>';
      const shell = machine.querySelector('.chassis').cloneNode(true);
      shell.querySelector('.cutter').removeAttribute('id');
      station.querySelector('.device').append(shell);
      station.onclick = () => selectPrinter(p.id);
      overview.append(station);
      resizeStation.observe(station.querySelector('.mini-stage'));
    }
    station.querySelector('strong').textContent = p.name;
    station.classList.toggle('current', activeId === p.id);
    station.querySelector('.station-title span').innerHTML = statusBadge(p.state);
    const ip = p.wifiIp || p.localIp;
    station.querySelector('small').textContent = (ip ? ip + ':' + (p.wifiIp ? 9100 : p.tcpPort) : 'Local samples') +
      ' · ' + p.jobs + (p.jobs === 1 ? ' job' : ' jobs');
    const device = station.querySelector('.device');
    device.dataset.state = machineState(p.state);
    const latest = p.lastJob || '';
    if (station.dataset.latest === latest) continue;
    station.dataset.latest = latest;
    const tray = station.querySelector('.mini-tray');
    device.dataset.phase = 'idle';
    if (!latest) {
      tray.innerHTML = '<span class="mini-empty">No jobs yet</span><div class="stub"></div>';
      continue;
    }
    fetch(endpoint('/api/receipts/last', p.id)).then(r => r.json()).then(job => {
      if (!station.isConnected || job?.id !== latest || station.dataset.latest !== latest) return;
      const sheet = createPaper(job);
      tray.replaceChildren(sheet);
      const rate = Number(speed.value);
      if (entering || !rate || document.hidden) return;
      device.dataset.phase = 'feed';
      const cut = sheet.classList.contains('separated');
      const duration = Math.min(1800, 380 + sheet.offsetHeight * 1.7) / rate;
      const feed = sheet.animate([{transform:'translateY(calc(100% - 12px))'},
        {transform:'translateY(0)',offset:.88},{transform:'translateY(' + (cut ? -16 : 0) + 'px)'}], duration);
      if (cut) device.querySelector('.cutter').animate(
        [{transform:'none'},{transform:'translateY(-9px)'},{transform:'none'}],
        {delay:duration*.85,duration:duration*.15});
      feed.onfinish = () => { if (tray.contains(sheet)) device.dataset.phase = 'idle'; };
    }).catch(() => { station.dataset.latest = ''; tray.textContent = 'Could not load preview'; });
  }
  for (const station of old.values()) {
    resizeStation.unobserve(station.querySelector('.mini-stage'));
    station.remove();
  }
}
allPrinters.onclick = () => setOverview(true);

function selectPrinter(id) {
  if (!overview.hidden) setOverview(false);
  if (events && id === activeId) return;
  events?.close();
  signal.classList.remove('live');
  widths.set(activeId, roll.value);
  activeId = id;
  roll.value = widths.get(id) || '0';
  waiting.length = 0;
  receipts = [];
  selected = null;
  stopMotion();
  printer = {};
  renderList();
  document.getElementById('guide').hidden = true;
  logsEl.textContent = '';
  logsEl.classList.remove('open');
  logsBtn.classList.remove('on');
  logsBtn.setAttribute('aria-expanded', 'false');
  feedback.textContent = '';
  outlet.replaceChildren();
  events = new EventSource(endpoint('/api/events'));
  events.onopen = () => {
    signal.classList.add('live');
    setPhase(machine.dataset.phase);
    load();
  };
  events.onerror = () => {
    signal.classList.remove('live');
    setPhase(machine.dataset.phase);
    fetch('/api/printers').then(r => r.json()).then(updatePrinters).catch(() => {});
  };
  events.addEventListener('printers', e => updatePrinters(JSON.parse(e.data)));
  events.addEventListener('receipt', e => receive(JSON.parse(e.data)));
  events.addEventListener('connection', e => { printer.connections = JSON.parse(e.data).connections; renderMeta(); });
  events.addEventListener('state', e => { printer.state = JSON.parse(e.data); renderMeta(); renderSettings(); });
  events.addEventListener('cleared', () => { receipts = []; waiting.length = 0; feedback.textContent = ''; show(null); });
  events.addEventListener('log', e => { if (logsEl.textContent) appendLog(JSON.parse(e.data)); });
}

function editPrinter(p) {
  localInput.value = '';
  localInput.oninput();
  localHelp.open = false;
  localHelp.hidden = !!p;
  removePrompt.hidden = true;
  printerForm.hidden = group.sharing;
  printerForm.dataset.id = p?.id || '';
  nameInput.value = p?.name || '';
  printerForm.querySelector('label').textContent = p ? 'Rename printer' : 'New printer';
  saveButton.textContent = p ? 'Save name' : 'Add printer';
  errorText.textContent = '';
  if (manager.open) nameInput.select();
}

function renderManager() {
  const list = document.getElementById('printer-list');
  list.replaceChildren();
  for (const p of group.printers) {
    const row = document.createElement('div');
    row.className = 'managed-printer';
    const choose = document.createElement('button');
    choose.className = 'choose-printer';
    choose.setAttribute('aria-pressed', String(activeId === p.id));
    choose.innerHTML = '<strong></strong><small></small>';
    choose.querySelector('strong').textContent = p.name;
    choose.querySelector('small').textContent = p.model + ' · ' +
      (p.wifiIp ? p.wifiIp + ':9100' : p.localIp || 'Local samples');
    choose.onclick = () => { manager.close(); selectPrinter(p.id); };
    row.appendChild(choose);
    if (!group.sharing) {
      const rename = document.createElement('button');
      rename.textContent = 'Rename';
      rename.setAttribute('aria-label', 'Rename ' + p.name);
      rename.onclick = () => editPrinter(p);
      row.appendChild(rename);
      if (p.id !== '1') {
        const remove = document.createElement('button');
        remove.textContent = 'Remove';
        remove.setAttribute('aria-label', 'Remove ' + p.name);
        remove.onclick = () => {
          printerForm.hidden = true;
          removePrompt.hidden = false;
          removePrompt.querySelector('p').textContent = 'Remove ' + p.name + ' and its job history?';
          document.getElementById('confirm-remove').onclick = () => savePrinter('DELETE', p.id);
          document.getElementById('cancel-remove').focus();
        };
        row.appendChild(remove);
      }
    }
    list.appendChild(row);
  }
  document.getElementById('printer-hint').textContent = group.sharing
    ? 'Stop Wi-Fi sharing to add, rename or remove printers.'
    : 'Each printer has its own settings and history for this session. ' +
      (window.ipc ? 'Assign a distinct Mac IP to each in Wi-Fi printing.' : 'Use the Mac app to share them over Wi-Fi.');
}

async function savePrinter(method, id) {
  saveButton.disabled = true;
  errorText.textContent = '';
  try {
    const settings = {name: nameInput.value};
    if (method === 'POST' && localHelp.open && localInput.value.trim()) settings.localIp = localInput.value.trim();
    const response = await fetch(endpoint('/api/printers', id || activeId), {
      method, headers: {'Content-Type': 'application/json'},
      body: method === 'DELETE' ? undefined : JSON.stringify(settings),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    if (method === 'DELETE') {
      widths.delete(id);
      if (id === activeId) selectPrinter('1');
      editPrinter();
    } else {
      manager.close();
      selectPrinter(result.id);
    }
  } catch (error) {
    errorText.textContent = error.message;
  } finally {
    saveButton.disabled = false;
  }
}
manage.onclick = () => { editPrinter(); renderManager(); manager.showModal(); };
manager.addEventListener('close', () => { if (!manage.hidden && !manage.disabled) manage.focus({ preventScroll: true }); });
document.getElementById('close-printers').onclick = () => manager.close();
document.getElementById('cancel-remove').onclick = () => editPrinter();
printerForm.onsubmit = e => {
  e.preventDefault();
  const id = printerForm.dataset.id;
  savePrinter(id ? 'PATCH' : 'POST', id);
};
selectPrinter('1');
