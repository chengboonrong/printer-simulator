// Local illustrations only. This page never calls a printer or the viewer API.
const machine = document.querySelector('.machine');
const sheet = machine.querySelector('.sheet');
const blade = machine.querySelector('.blade');
const status = document.querySelector('#output');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const samples = {
  receipt: ['media/receipt.png', 'North Pier Bakery receipt for order 027, total RM 20.00.', 848, 566],
  label: ['media/label.png', 'Takeaway label for order 027, two olive rolls packed together.', 864, 592],
};

function print(kind, initial = false) {
  for (const animation of machine.getAnimations({subtree: true})) animation.cancel();
  const [url, description, width, height] = samples[kind];
  machine.dataset.kind = kind;
  Object.assign(sheet, {src: url, alt: description, width, height});
  for (const button of document.querySelectorAll('[data-print]')) {
    button.setAttribute('aria-pressed', String(button.dataset.print === kind));
  }
  status.textContent = '';
  const done = () => {
    machine.classList.remove('feeding');
    if (!initial) status.textContent = description;
  };
  if (reduced.matches || !sheet.animate) return done();
  machine.classList.add('feeding');
  const time = initial ? 1050 : 1270;
  const feed = sheet.animate([
    {transform: initial ? 'translateY(57%)' : 'translateY(99%)'},
    {transform: 'translateY(0)', offset: .79},
    {transform: 'translateY(0)', offset: .89, easing: 'ease-out'},
    {transform: 'translateY(-5.4%)'},
  ], time);
  blade.animate([
    {opacity: 0, transform: 'translateY(0)'},
    {opacity: 1, transform: 'translateY(-82%)', offset: .47},
    {opacity: 0, transform: 'translateY(0)'},
  ], {delay: time*.79, duration: time*.16});
  feed.onfinish = done;
}

for (const button of document.querySelectorAll('[data-print]')) {
  button.addEventListener('click', () => print(button.dataset.print));
}
document.querySelector('.print-controls').hidden = false;
if (!location.hash) print('receipt', true);
reduced.addEventListener('change', () => {
  if (reduced.matches) {
    for (const animation of machine.getAnimations({subtree: true})) animation.finish();
  }
});

const controls = document.querySelector('.widths');
const result = document.querySelector('.result');
const measure = document.querySelector('.measure');
const labelWidth = 416;
controls.hidden = false;
for (const button of controls.querySelectorAll('button')) {
  button.addEventListener('click', () => {
    const width = Number(button.dataset.width);
    const spare = width - labelWidth;
    for (const item of controls.children) item.setAttribute('aria-pressed', String(item === button));
    measure.classList.toggle('fits', spare >= 0);
    result.parentElement.classList.toggle('fits', spare >= 0);
    const summary = document.createElement('strong');
    summary.textContent = spare >= 0 ? spare + ' dots to spare.' : -spare + ' dots over.';
    result.replaceChildren(summary, ' The ' + button.textContent + ' guide ends at ' + width + ' dots.');
  });
}

const video = document.querySelector('video');
document.querySelector('#watch').addEventListener('click', event => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  video.play().catch(() => video.focus({preventScroll: true}));
});

for (const terminal of document.querySelectorAll('.terminal')) {
  if (!navigator.clipboard?.writeText) break;
  const copy = terminal.querySelector('button');
  const copyStatus = terminal.querySelector('[role="status"]');
  const code = terminal.querySelector('code');
  const label = copy.querySelector('span');
  copy.hidden = false;
  let reset;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      label.textContent = 'Copied';
      copyStatus.textContent = 'Command text copied to clipboard.';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      label.textContent = 'Text selected';
      copyStatus.textContent = 'Text selected.';
    }
    clearTimeout(reset);
    reset = setTimeout(() => {
      label.textContent = 'Copy';
      copyStatus.textContent = '';
    }, 2300);
  });
}
