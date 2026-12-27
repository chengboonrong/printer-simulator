// The preview and the print share a single monochrome raster, including the type.
function initComposer(sendPrint) {
  const dialog = document.getElementById('custom');
  const blocks = dialog.querySelector('#blocks');
  const sheet = dialog.querySelector('#sheet');
  const paper = dialog.querySelector('#print-width');
  const dimensions = dialog.querySelector('#dimensions');
  const message = dialog.querySelector('#custom-message');
  const print = dialog.querySelector('#print-custom');
  const files = dialog.querySelector('#images');
  const maxRows = Number(dialog.dataset.maxRows);
  const maxChars = 24000;
  const models = new WeakMap();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const fonts = {
    mono: 'Menlo, Consolas, monospace',
    sans: 'Arial, sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    condensed: '"Avenir Next Condensed", "Arial Narrow", Impact, sans-serif',
  };
  const normal = { family: 'mono', size: 24, bold: false, italic: false, underline: false, strike: false, reverse: false };
  let kind = 'receipt', imageError = '', loading = false, frame = 0, dots = null;
  sheet.append(canvas);

  function font(style) {
    return (style.italic ? 'italic ' : '') + (style.bold ? 'bold ' : '') + style.size + 'px ' + fonts[style.family];
  }

  function position(align, available) {
    return align === 'right' ? available : align === 'center' ? Math.round(available / 2) : 0;
  }

  // Wrap at spaces when possible. Never separate combining marks or joined emoji.
  function textLayout(block, width) {
    const rows = [];
    let height = 0, line = [], used = 0, split = 0;
    const inset = block.styles.reduce((pad, s) => Math.max(pad, s.italic ? Math.ceil(s.size * .18) : 3), 3);
    const inner = width - inset * 2;

    function finish(count, fallback) {
      const runs = [];
      for (const glyph of line.splice(0, count)) {
        const last = runs.at(-1);
        if (last?.style === glyph.style) last.text += glyph.text;
        else runs.push({ style: glyph.style, text: glyph.text });
      }
      let above = 0, below = 0, length = 0;
      if (!runs.length) runs.push({ text: '', style: fallback });
      for (const run of runs) {
        const size = run.style.size;
        ctx.font = font(run.style);
        const metrics = ctx.measureText(run.text);
        run.width = metrics.width;
        length += run.width;
        above = Math.max(above, Math.ceil(Math.max(size * .96, metrics.actualBoundingBoxAscent + 2)));
        below = Math.max(below, Math.ceil(Math.max(size * .34, metrics.actualBoundingBoxDescent + 2)));
      }
      rows.push({ runs, above, below, length });
      height += above + below;
      used = line.reduce((w, glyph) => w + glyph.width, 0);
      split = 0;
    }

    for (const { segment, index } of graphemes.segment(block.text)) {
      const style = block.styles[index];
      if (segment === '\n') {
        finish(line.length, style);
        continue;
      }
      const text = segment === '\t' ? '    ' : segment;
      ctx.font = font(style);
      const advance = ctx.measureText(text).width;
      if (line.length && used + advance > inner) {
        // A space at the roll edge is itself a break, not a new blank line.
        if (segment === ' ') { split = line.length; continue; }
        finish(split || line.length, style);
        if (line.length && used + advance > inner) finish(line.length, style);
      }
      line.push({ text, style, width: advance });
      used += advance;
      if (/\s/u.test(segment)) split = line.length;
    }
    finish(line.length, block.styles.at(-1) || block.base);

    return { height, draw(y) {
      for (const row of rows) {
        const baseline = y + row.above;
        const scale = Math.min(1, inner / (row.length || 1));
        let x = inset + position(block.align, inner - row.length * scale);
        for (const { style, text, width } of row.runs) {
          const end = x + width * scale;
          const left = Math.round(x), w = Math.round(end) - left;
          if (style.reverse) {
            ctx.fillStyle = '#000';
            ctx.fillRect(left, y, w, row.above + row.below);
          }
          ctx.fillStyle = style.reverse ? '#fff' : '#000';
          ctx.font = font(style);
          ctx.fillText(text, left, baseline, Math.max(1, w));
          const stroke = Math.max(1, Math.round(style.size / 16));
          if (style.underline) ctx.fillRect(left, baseline + stroke, w, stroke);
          if (style.strike) ctx.fillRect(left, baseline - Math.round(style.size * .3), w, stroke);
          x = end;
        }
        y += row.above + row.below;
      }
    }};
  }

  function imageLayout(block, width) {
    const w = Math.round(width * block.percent / 100);
    const height = Math.max(1, Math.round(block.image.height * w / block.image.width));
    const x = position(block.align, width - w);
    // Adjust tones before dithering. Moving the threshold alone leaves average
    // ink coverage virtually unchanged because the error diffuses to nearby dots.
    const gamma = 2 ** ((block.ink - 50) / 25);
    const tones = block.mode === 'photo'
      ? Uint8ClampedArray.from({ length: 256 }, (_, i) => 255 * (i / 255) ** gamma) : null;
    return { height, tones, threshold: tones ? 128 : block.ink * 2.55, draw(y) {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(block.image, x, y, w, height);
    }};
  }

  // Photos use Floyd–Steinberg diffusion. Text and logos keep crisp edges.
  function rasterize(layer, y, width, bytes) {
    layer.draw(y);
    const pixels = ctx.getImageData(0, y, width, layer.height);
    const rgba = pixels.data;
    const errors = layer.tones ? new Float32Array(width + 2) : null;
    const next = layer.tones ? new Float32Array(width + 2) : null;
    for (let row = 0; row < layer.height; row++) {
      for (let x = 0; x < width; x++) {
        const p = (row * width + x) * 4;
        const luminance = (rgba[p] * 30 + rgba[p + 1] * 59 + rgba[p + 2] * 11) / 100;
        const level = errors ? layer.tones[Math.round(luminance)] + errors[x + 1] : luminance;
        const black = level < (layer.threshold ?? 165);
        if (errors) {
          const error = (level - (black ? 0 : 255)) / 16;
          errors[x + 2] += 7 * error;
          next[x] += 3 * error;
          next[x + 1] += 5 * error;
          next[x + 2] += error;
        }
        if (black) bytes[(y + row) * (width / 8) + (x >> 3)] |= 128 >> (x & 7);
        rgba[p] = rgba[p + 1] = rgba[p + 2] = black ? 17 : 255;
      }
      if (errors) { errors.set(next); next.fill(0); }
    }
    ctx.putImageData(pixels, 0, y);
  }

  function render() {
    cancelAnimationFrame(frame);
    frame = 0;
    const width = Number(paper.value);
    const layers = [];
    const scroll = dialog.querySelector('#proof-scroll');
    const atEnd = scroll.scrollTop > 0 && scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2;
    let height = 0;
    const tooMuchText = !!blocks.querySelector('textarea:invalid');
    for (const el of blocks.children) {
      if (tooMuchText) break;
      const block = models.get(el);
      if (!block.image && !block.text.trim()) continue;
      const layer = block.image ? imageLayout(block, width) : textLayout(block, width);
      height += (layers.length ? 10 : 0) + layer.height;
      layers.push(layer);
      if (height > maxRows) break;
    }

    const tooLong = height > maxRows;
    const empty = dialog.querySelector('#no-preview');
    dots = null;
    sheet.hidden = !height || tooLong;
    empty.hidden = !sheet.hidden;
    empty.textContent = tooLong || tooMuchText ? 'Shorten the text or reduce the image size to see the preview.'
      : 'Type text or add an image to preview your print.';
    dimensions.textContent = width + (sheet.hidden ? '' : ' × ' + height) + ' dots';
    if (!sheet.hidden) {
      canvas.width = width;
      canvas.height = height;
      sheet.style.width = (width + 16) + 'px';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      const bytes = new Uint8Array(width / 8 * height);
      let y = 0;
      for (const layer of layers) {
        rasterize(layer, y, width, bytes);
        y += layer.height + 10;
      }
      if (bytes.some(byte => byte)) dots = bytes;
      if (atEnd) scroll.scrollTop = scroll.scrollHeight;
    }
    const error = imageError || (tooMuchText ? 'Use up to ' + maxChars + ' characters per block.' :
      tooLong ? 'Print exceeds ' + maxRows + ' rows.' :
      height && !dots ? 'No dark pixels. Try increasing the image darkness.' : '');
    message.textContent = loading ? 'Loading image…' : error || 'Your draft stays in this tab until you refresh.';
    message.classList.toggle('error', !!error && !loading);
    print.disabled = loading || !dots;
  }

  function changed() {
    imageError = '';
    if (!frame) frame = requestAnimationFrame(render);
  }

  function updateActions() {
    for (const el of blocks.children) {
      el.querySelector('[data-action=up]').disabled = !el.previousElementSibling;
      el.querySelector('[data-action=down]').disabled = !el.nextElementSibling;
    }
    changed();
  }

  function addBlock(type, block) {
    const template = dialog.querySelector('#' + type + '-block');
    const el = template.content.firstElementChild.cloneNode(true);
    models.set(el, block);
    blocks.append(el);
    const alignButtons = el.querySelectorAll('[data-align]');
    function showAlign() {
      for (const b of alignButtons) b.setAttribute('aria-pressed', b.dataset.align === block.align);
    }
    for (const b of alignButtons) b.onclick = () => {
      block.align = b.dataset.align;
      showAlign();
      changed();
    };
    el.querySelector('[data-action=up]').onclick = e => {
      el.after(el.previousElementSibling);
      updateActions();
      el.scrollIntoView({ block: 'nearest' });
      if (e.currentTarget.disabled) el.querySelector('[data-action=down]:enabled, [data-action=remove]')?.focus({ preventScroll: true });
    };
    el.querySelector('[data-action=down]').onclick = e => {
      el.before(el.nextElementSibling);
      updateActions();
      el.scrollIntoView({ block: 'nearest' });
      if (e.currentTarget.disabled) el.querySelector('[data-action=up]:enabled, [data-action=remove]')?.focus({ preventScroll: true });
    };
    el.querySelector('[data-action=remove]').onclick = () => {
      el.remove();
      updateActions();
      dialog.querySelector('#add-text').focus({ preventScroll: true });
    };
    showAlign();
    updateActions();
    return el;
  }

  function addText() {
    const block = { align: 'left', text: '', base: normal, styles: [] };
    const el = addBlock('text', block);
    const area = el.querySelector('textarea');
    const controls = el.querySelectorAll('[data-style]');

    function range() {
      const { selectionStart: start, selectionEnd: end } = area;
      return start === end || !area.validity.valid ? [0, block.text.length] : [start, end];
    }

    function updateTools() {
      const [start, end] = range();
      const selected = block.styles.slice(start, end);
      for (const control of controls) {
        const key = control.dataset.style;
        const value = (selected[0] || block.base)[key];
        const mixed = selected.some(style => style[key] !== value);
        if (control.tagName === 'SELECT') control.value = mixed ? '' : value;
        else control.setAttribute('aria-pressed', mixed ? 'mixed' : value);
      }
    }

    function format(key, value) {
      const [start, end] = range();
      // Styles are shared between adjacent characters so shaping happens per run.
      const changes = new Map();
      function apply(style) {
        if (!changes.has(style)) changes.set(style, { ...style, [key]: value });
        return changes.get(style);
      }
      if (!start && end === block.text.length) block.base = apply(block.base);
      for (let i = start; i < end; i++) block.styles[i] = apply(block.styles[i]);
      updateTools();
      changed();
    }

    for (const control of controls) {
      const key = control.dataset.style;
      if (control.tagName === 'SELECT') {
        control.onchange = () => format(key, key === 'size' ? Number(control.value) : control.value);
      } else {
        control.onmousedown = e => e.preventDefault();
        control.onclick = () => format(key, control.getAttribute('aria-pressed') !== 'true');
      }
    }
    area.onkeydown = e => {
      const key = { b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()];
      if (key && (e.metaKey || e.ctrlKey) && !e.altKey) {
        e.preventDefault();
        el.querySelector('[data-style=' + key + ']').click();
      }
    };
    area.onselect = area.onkeyup = area.onclick = updateTools;
    area.oninput = () => {
      // Match the unchanged suffix up to the caret, then the unchanged prefix.
      // This preserves formatting through repeated letters, paste and deletion.
      const text = area.value;
      area.setCustomValidity(text.length > maxChars ? 'Text is too long.' : '');
      if (!area.validity.valid) return changed();
      let from = 0, oldEnd = block.text.length, end = text.length;
      while (end > area.selectionEnd && oldEnd && text[end - 1] === block.text[oldEnd - 1]) {
        oldEnd--;
        end--;
      }
      while (from < end && from < oldEnd && text[from] === block.text[from]) from++;
      const style = block.styles[oldEnd > from ? from : from - 1] || block.styles[from] || block.base;
      block.styles.splice(from, oldEnd - from, ...Array(end - from).fill(style));
      block.text = text;
      updateTools();
      changed();
    };
    updateTools();
    if (dialog.open) {
      el.scrollIntoView({ block: 'nearest' });
      area.focus({ preventScroll: true });
    }
    return area;
  }

  async function addImage(file) {
    if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) {
      throw new Error('Use a PNG, JPEG, WebP, GIF or BMP image.');
    }
    if (file.size > 20 * 1024 * 1024) throw new Error('Choose an image smaller than 20 MB.');
    const img = new Image();
    const url = URL.createObjectURL(file);
    const image = document.createElement('canvas');
    try {
      img.src = url;
      await img.decode();
      // Retain only a still frame at printable resolution, on white paper.
      const factor = Math.min(1, 576 / img.naturalWidth, maxRows / img.naturalHeight);
      image.width = Math.max(1, Math.round(img.naturalWidth * factor));
      image.height = Math.max(1, Math.round(img.naturalHeight * factor));
      const surface = image.getContext('2d');
      surface.fillStyle = '#fff';
      surface.fillRect(0, 0, image.width, image.height);
      surface.imageSmoothingQuality = 'high';
      surface.drawImage(img, 0, 0, image.width, image.height);
    } catch {
      throw new Error('Could not read this image. Try another file.');
    } finally {
      URL.revokeObjectURL(url);
    }
    const block = { image, align: 'center', mode: 'photo', ink: 50,
      percent: Math.max(5, Math.min(100, Math.round(image.width / Number(paper.value) * 100))) };
    const el = addBlock('image', block);
    el.querySelector('h3').textContent = file.name || 'Image';
    const mode = el.querySelector('[data-mode]');
    mode.onchange = () => { block.mode = mode.value; changed(); };
    for (const [key, attr] of [['percent', 'width'], ['ink', 'ink']]) {
      const control = el.querySelector('[data-' + attr + ']');
      control.value = block[key];
      control.oninput = () => {
        block[key] = Number(control.value);
        control.nextElementSibling.textContent = control.value + '%';
        changed();
      };
      control.oninput();
    }
    el.scrollIntoView({ block: 'nearest' });
  }

  async function importImages(list) {
    if (loading || !list.length) return;
    loading = true;
    files.disabled = dialog.querySelector('#add-image').disabled = true;
    render();
    let error = '';
    for (const file of list) {
      try { await addImage(file); }
      catch (e) { error = e.message; }
    }
    imageError = error;
    files.disabled = dialog.querySelector('#add-image').disabled = false;
    loading = false;
    render();
  }

  files.onchange = () => {
    importImages([...files.files]);
    files.value = '';
  };
  dialog.ondragover = e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dialog.classList.add('dropping');
  };
  dialog.ondragleave = e => {
    if (!dialog.contains(e.relatedTarget)) dialog.classList.remove('dropping');
  };
  dialog.ondrop = e => {
    dialog.classList.remove('dropping');
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    importImages([...e.dataTransfer.files]);
  };
  dialog.onpaste = e => {
    if (!e.clipboardData.files.length) return;
    e.preventDefault();
    importImages([...e.clipboardData.files]);
  };
  const kinds = dialog.querySelectorAll('[data-kind]');
  for (const button of kinds) button.onclick = () => {
    if (kind === button.dataset.kind) return;
    kind = button.dataset.kind;
    for (const b of kinds) b.setAttribute('aria-pressed', b === button);
    paper.value = kind === 'label' ? '416' : '576';
    changed();
  };
  paper.onchange = changed;
  dialog.querySelector('#add-text').onclick = addText;
  dialog.querySelector('#add-image').onclick = () => files.click();
  dialog.querySelector('#close-custom').onclick = () => dialog.close();
  const composeButton = document.getElementById('compose');
  dialog.addEventListener('close', () => { if (!composeButton.disabled) composeButton.focus({ preventScroll: true }); });
  composeButton.onclick = () => {
    if (!blocks.childElementCount) addText();
    dialog.showModal();
    render();
    blocks.querySelector('textarea')?.focus({ preventScroll: true });
  };
  print.onclick = () => {
    if (frame) render();
    if (loading || !dots) return;
    dialog.close();
    sendPrint(kind, { width: canvas.width, height: canvas.height, dots });
  };
}
