// The same blade line drives the feed, title wipes, width reveal and closing cut.
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const media = '../docs/media/';
const work = 'work/';
mkdirSync(work, { recursive: true });
const fps = 60, seconds = 23;
const scale = process.argv.includes('--proxy') ? 0.5 : 1;
const W = 1920, H = 1080;
const canvas = createCanvas(W * scale, H * scale);
const c = canvas.getContext('2d');
const get = (name, dir = work) => loadImage(dir + name + '.png');
const pics = {};
await Promise.all(['receipt', 'label', 'narrow', 'fits', 'settings', 'empty', 'blocked', 'restored',
  'reset', 'feeding'].map(async name => { pics[name] = await get(name); }));
const [body, receipt, label, icon] = await Promise.all(
  ['printer', 'receipt', 'label', 'icon'].map(name => get(name, media)));
const bounds = JSON.parse(readFileSync(work + 'targets.json', 'utf8'));
const font = GlobalFonts.families.some(f => f.family === 'Helvetica Neue') ? 'Helvetica Neue' : 'Arial';

const mint = '#a4f2d2', white = '#f6f8f7', ink = '#15191c', orange = '#ffac88';
const unit = x => Math.max(0, Math.min(1, x));
const progress = (t, a, b) => unit((t - a) / (b - a));
const mix = (a, b, u) => a + (b - a) * u;
const smooth = (t, a, b) => { const u = progress(t, a, b); return u * u * (3 - 2 * u); };
const glide = (t, a, b) => 1 - Math.pow(1 - progress(t, a, b), 4);
function pose(x, y, s = 1, rotation = 0) {
  c.save(); c.translate(x, y); c.scale(s, s); c.rotate(rotation);
}
function box(x, y, w, h, radius = 0) {
  c.beginPath(); c.roundRect(x, y, w, h, radius);
}
function fill(x, y, w, h, color, r = 0) {
  c.fillStyle = color; box(x, y, w, h, r); c.fill();
}
function matte(x, y, w, h, r = 0) {
  c.save(); box(x, y, w, h, r); c.clip();
}
function depth(x, y, w, h, r = 0, blur = 42) {
  c.save();
  c.shadowColor = '#0206088c'; c.shadowOffsetY = blur * .53 * scale;
  c.shadowBlur = blur * scale;
  fill(x + 2, y + 1, w - 4, h - 2, '#171a1d', r);
  c.restore();
}
function line(x1, y1, x2, y2, color, width, dash = []) {
  c.save(); c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2);
  c.lineWidth = width; c.strokeStyle = color; c.setLineDash(dash); c.stroke(); c.restore();
}
function textStyle(size, weight = 500) {
  c.font = weight + ' ' + size + 'px "' + font + '"';
  c.letterSpacing = -size * .038 + 'px';
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
}
function title(words, x, y, size, color = white, entered = 1) {
  if (entered <= 0) return;
  textStyle(size);
  const m = c.measureText(words);
  const left = x - (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) * .5;
  const base = y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) * .5;
  matte(0, y - .65 * size, W, 1.3 * size);
  c.fillStyle = color;
  c.fillText(words, left, base + (1 - entered) * 1.25 * size);
  c.restore();
}
function signature(amount, dark) {
  const size = 108;
  textStyle(size);
  const m = c.measureText('Printer Simulator');
  const labelWidth = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  const width = 146 + 32 + labelWidth;
  pose(960, 540, mix(.94, 1, amount));
  const left = -width / 2;
  c.drawImage(icon, left - 18, -91 - (1 - amount) * 40, 182, 182);
  c.fillStyle = dark ? white : ink;
  c.fillText('Printer Simulator', left + 178 + m.actualBoundingBoxLeft,
    (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 + (1 - amount) * 45);
  c.restore();
}
function background(cx = 960, cy = 390, accent = false) {
  const grad = c.createRadialGradient(cx, cy, 0, cx, cy, 1230);
  grad.addColorStop(0, accent ? '#31433f' : '#393f45');
  grad.addColorStop(.55, accent ? '#202d2c' : '#23282e');
  grad.addColorStop(1, '#101316');
  c.fillStyle = grad; c.fillRect(0, 0, W, H);
}
function paper(img, x, top, width, angle = 0) {
  const height = img.height / img.width * width;
  pose(x, top + height / 2, 1, angle);
  depth(-width/2, -height/2, width, height, 0, 32);
  c.drawImage(img, -width/2, -height/2, width, height);
  c.restore();
}
function printer(img, x, lip, width, feed, cut, active = true) {
  const w = width * (img === receipt ? 422 : 432) / 704;
  const h = w * img.height / img.width;
  const top = lip - 48/704 * width;
  const lit = active && cut < .95;
  depth(x-width/2, top+3, width, width*.25-5, width*.05, 55);
  c.drawImage(lit ? pics.feeding : body, x-width/2, top, width, width*.25);
  matte(x-w/2-90, -H, w+180, H+lip);
  paper(img, x, lip-h*feed-cut*width*.023, w);
  const shade = c.createLinearGradient(0, lip-18, 0, lip);
  shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, '#0004');
  c.globalAlpha = 1 - cut;
  c.fillStyle = shade; c.fillRect(x-w/2, lip-18, w, 18);
  c.restore();
  const blade = Math.sin(Math.PI * cut);
  if (cut > 0 && cut < 1) {
    const y = lip - 9 * blade;
    fill(x-width*.44, y, width*.88, 10, '#43484e', 3);
    line(x-width*.44, y, x+width*.44, y, '#ced3d6', 2);
    const edge = x + (cut - .5)*w;
    line(edge-45, y, edge+45, y, white, 4);
  }
}
// Cursor movement and click pulses are annotations. The control states are captures.
function cursor(x, y, t, pressedAt, alpha = 1) {
  if (alpha <= 0) return;
  const d = t-pressedAt;
  pose(x, y, 1-.17*Math.exp(-d*d*440));
  c.globalAlpha *= alpha;
  if (d >= 0 && d < .38) {
    c.save(); c.globalAlpha *= 1 - d/.38;
    c.strokeStyle = mint; c.lineWidth = 4; c.beginPath();
    c.arc(0,0,15+glide(d,0,.38)*48,0,Math.PI*2); c.stroke(); c.restore();
  }
  c.shadowColor = '#0008'; c.shadowBlur = 6*scale; c.shadowOffsetY = 3*scale;
  c.beginPath(); c.moveTo(0,0); c.lineTo(2,49); c.lineTo(14,37);
  c.lineTo(24,57); c.lineTo(34,52); c.lineTo(24,32); c.lineTo(41,31);
  c.closePath(); c.lineJoin = 'round'; c.strokeStyle = white; c.lineWidth = 5;
  c.stroke(); c.fillStyle = ink; c.fill(); c.restore();
}
function plate(name, sx, sy, sw, sh, x, y, width, radius = 24) {
  const h = sh / sw * width;
  depth(x,y,width,h,radius);
  matte(x,y,width,h,radius);
  c.drawImage(pics[name], 2*sx,2*sy,2*sw,2*sh, x,y,width,h);
  c.restore();
  c.save(); box(x,y,width,h,radius); c.strokeStyle='#ffffff22'; c.lineWidth=2;
  c.stroke(); c.restore();
}
function seam(where, color) {
  const y = H - (H + 36) * where;
  c.save(); c.shadowBlur=22*scale; c.shadowColor='#0007';
  c.beginPath(); c.moveTo(0,y);
  for(let x=0;x<W;x+=32) { c.lineTo(x+16,y-10); c.lineTo(x+32,y); }
  c.lineTo(W,H); c.lineTo(0,H); c.closePath(); c.fillStyle=color; c.fill();
  c.restore();
  return y;
}

function opening(t) {
  const pull = glide(t,0,1.64);
  background(960,405+65*pull,true);
  const w = mix(1920,1280,pull) - 24*smooth(t,1.42,2.57);
  const feed = .25+.75*(.66*progress(t,0,1.01)+.34*smooth(t,0,1.01));
  const cut = smooth(t,.99,1.22);
  printer(receipt,960,mix(697,807,pull),w,feed,cut);
  title('Test ESC/POS on your Mac.',960,139,95,white,glide(t,.12,.82));
  if (t > 2.38) {
    const y = seam(smooth(t,2.38,2.86),white);
    matte(0,Math.max(0,y),W,H);
    signature(glide(t,2.56,3.16),false);
    c.restore();
  }
}
function app(t) {
  const zoom = smooth(t,4.15,4.86);
  const z = mix(1.14,3.05,zoom);
  const [x,y,w,h] = bounds.receipt['[data-test=label]'];
  const px=x+.67*w, py=y+.67*h;
  const left = mix(960-640*z, 960-149*z, zoom);
  const top = mix(540-410*z, 540-175*z, zoom) + 42*(1-glide(t,3.72,4.15));
  background(900,500);
  plate('receipt',0,0,1280,820,left,top,1280*z,28);
  const u = smooth(t,4.02,4.96);
  cursor(left+(px+(1-u)*240)*z,top+(py+(1-u)*165)*z,t,5,
    smooth(t,4.02,4.25)*(1-smooth(t,5.07,5.23)));
}
function pair(t) {
  const inShot = glide(t,5.16,5.87), shift = smooth(t,7.66,8.34);
  const x = mix(1358,960,shift), w = mix(964, 890*704/432,shift);
  const feed = .02+.98*progress(t,5.29,6.17);
  const cut = smooth(t,6.17,6.39);
  const lip = 825 + 550*shift;
  background(x,480);
  const rx = 450-140*(1-inShot)-1000*shift;
  const rw = 676 + 42*inShot + 12*smooth(t,5.8,7.66);
  const ry = 302+120*(1-inShot);
  paper(receipt,rx,ry,rw);
  const spread = smooth(t,5.48,5.93);
  c.save(); c.globalCompositeOperation = 'multiply';
  fill(rx-rw*.46,ry+rw*.312,rw*.92*spread,rw*.048,mint);
  c.restore();
  const imgW = w*432/704;
  const sheetTop = mix(825 - 964*432/704*label.height/label.width - .023*964,247,shift);
  printer(label,x,lip,w,shift > 0 ? (lip - sheetTop - w*.023)/(imgW*label.height/label.width) : feed,cut);
  // Pass the item's highlight from the receipt to the matching line on the label.
  const match = smooth(t,6.37,6.98) * (1-smooth(t,7.53,7.93));
  const left = x-imgW/2;
  const right = rx+rw*.46;
  const from = ry+rw*.336, to = sheetTop+imgW*.265;
  if (t>6.25 && t<7.93) {
    const u = smooth(t,6.25,6.48);
    c.save(); c.globalAlpha = 1-smooth(t,7.42,7.69);
    line(right,from, mix(right,left+imgW*.05,u),mix(from,to,u),mint,4);
    c.restore();
    c.save(); c.globalCompositeOperation = 'multiply';
    fill(left+imgW*.05,to-imgW*.056,imgW*.86*match,imgW*.112,mint);
    c.restore();
  }
  title('One order. Two prints.',960,142-260*shift,94,white,glide(t,5.18,5.76));
}

function guide(t) {
  const small = t>=8.95 && t<11;
  const opened = smooth(t,8.95,9.29);
  const fixed = smooth(t,11,11.45);
  const p = smooth(t,12.55,13.03);
  const grow = smooth(t,8.34,10.96);
  const size = 890 + 32*grow - 32*fixed;
  const x = 960, y=247-8*grow;
  background(960,480);
  pose(0,-1140*p);
  paper(label,x,y,size);
  const unit = size / 432;
  const rasterX = x-208*unit, rasterY = y+14*unit;
  const end = rasterX + 416*unit;
  const limit = end - 136*unit*opened*(1-fixed);
  if (limit < end) {
    fill(limit,rasterY,end-limit,232*unit,'#eb67372b');
    line(limit,rasterY,limit,rasterY+232*unit,'#b53f1c',2,[7,5]);
  }
  const panelY = 53 + 55*(1-glide(t,8.34,8.82));
  const panelW = 721, panelX = x - panelW/2;
  const state = small ? 'narrow' : t < 8.95 ? 'label' : 'fits';
  const [ ,guideY] = bounds[state]['#guide'];
  c.save();
  c.globalAlpha = smooth(t,8.34,8.55);
  plate(state,0,guideY+1,240,48,panelX,panelY,panelW,21);
  c.restore();
  const dx = 1100+120*(1-glide(t,8.4,8.92))-36*smooth(t,9.23,10.49);
  const dy = panelY+79+80*(1-glide(t,8.4,8.92))+14*smooth(t,9.7,10.4);
  cursor(dx,dy,t,t<10?8.95:11,smooth(t,8.43,8.68)*(1-smooth(t,11.14,11.44)));
  if (t > 8.96 && t<11.15) {
    title('136 dots over.',960,961,76,orange,glide(t,9,9.44)*(1-smooth(t,10.91,11.15)));
  } else if (t>=11.15) {
    title('4 dots to spare.',960,961,76,mint,glide(t,11.15,11.53));
  }
  c.restore();
}
function fault(t) {
  const rise = 1130*(1-smooth(t,12.55,13.03));
  const recovering = t >= 16.25;
  const fail = t>=14.35 && !recovering;
  const state = recovering ? 'reset' : t<13.7 ? 'settings' : fail ? 'blocked' : 'empty';
  const highlight = smooth(t,14.41,14.83)*(1-smooth(t,15.77,16.14));
  const zoom = 3.01+.19*smooth(t,13,14.45)+highlight*.76;
  const x = 960-299*zoom/2, y = 216-150*highlight;
  pose(0,rise);
  plate(state,0,211,299,238,x,y,299*zoom,28);
  title('Test an empty roll.',960,108-155*highlight,88,white);
  const [cx,cy] = bounds.settings['[data-v=empty]'];
  const a = smooth(t,13.07,13.66), b=smooth(t,13.84,14.31);
  const d = smooth(t,15.79,16.22), e=smooth(t,16.39,16.84);
  const px = mix(mix(cx+30+80*(1-a),233,b),mix(162,231,e),d);
  const py = mix(mix(cy+13+56*(1-a),349,b),mix(262,349,e),d);
  const event = t<14.04 ? 13.7 : t<15.5 ? 14.35 : t<16.57 ? 16.25 : 16.85;
  cursor(x+px*zoom,y+(py-211)*zoom,t,event,
    smooth(t,12.98,13.25)*(1-smooth(t,14.5,14.78)+smooth(t,15.77,16.09))*(1-smooth(t,16.9,17)));
  c.restore();
}
function reprint(t) {
  // Align the final visual with the real viewer, down to the 16px cut gap.
  const reveal = smooth(t,18.64,19.56);
  const zoom = mix(2.4,1.16,reveal);
  const lip = mix(835,540+(541-410)*zoom,reveal);
  const x = mix(960,960+150*zoom,reveal);
  const a = smooth(t,17,18.04);
  const feed = .1+.9*(a*.5+progress(t,17,18.04)*.5);
  background(960,440,true);
  printer(label,x,lip,704*zoom,feed,smooth(t,18.01,18.26));
  if (t>18.64) {
    c.save(); c.globalAlpha=smooth(t,18.64,18.96);
    plate('restored',0,0,1280,820,x-790*zoom,lip-541*zoom,1280*zoom,26);
    c.restore();
  }
  if(t>20.45) {
    const boundary=seam(smooth(t,20.45,21.03),ink);
    matte(0,Math.max(0,boundary),W,H);
    signature(glide(t,20.71,21.47),true);
    c.restore();
  }
}
function frame(i) {
  const t=i/fps;
  c.save(); c.scale(scale,scale);
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
  if (t<3.97) opening(t);
  if (t>=3.66 && t<5.2) {
    const y=H*(1-smooth(t,3.66,3.97));
    matte(0,y,W,H); app(t); c.restore();
  } else if (t>=5.2 && t<8.34) pair(t);
  else if (t>=8.34 && t<13.03) guide(t);
  if (t>=12.55 && t<17) {
    if (t>=13.03) background(960,480);
    fault(t);
  }
  if (t>=17) reprint(t);
  c.restore();
}

async function render() {
  const [first, last] = (process.env.RANGE || '0,1380').split(',').map(Number);
  if (process.env.STILLS) {
    for (const f of process.env.STILLS.split(',').map(Number)) {
      frame(f); writeFileSync(work + f + '.png', canvas.toBuffer('image/png'));
    }
    return;
  }
  const audio = resolve(process.env.AUDIO || media + 'intro.mp4');
  const output = resolve(process.env.OUTPUT || work + (scale<1 ? 'proxy.mp4' : 'intro.mp4'));
  if (output === audio) throw new Error('Render to a different file from the audio source');
  if (!(0 <= first && first < last && last <= seconds*fps)) throw new Error('Invalid frame range');
  const cmd = [
    '-hide_banner','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgba',
    '-video_size',canvas.width+'x'+canvas.height,'-framerate','60','-i','pipe:0',
    '-ss',String(first/fps),'-i',audio,'-t',String((last-first)/fps),
    '-map','0:v:0','-map','1:a:0','-c:a','copy','-c:v','libx264','-preset','veryfast',
    '-threads','3','-crf',scale<1 ? '19' : '16','-g','90','-keyint_min','15',
    '-vf','scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p,setsar=1,'+
      'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    '-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',
    '-color_range','tv','-movflags','+faststart+write_colr','-metadata','title=Printer Simulator for macOS',output,
  ];
  const ffmpeg = spawn('ffmpeg',cmd,{stdio:['pipe','inherit','inherit']});
  const exit = once(ffmpeg,'close');
  for (let i=first;i<last;i++) {
    frame(i);
    if (!ffmpeg.stdin.write(Buffer.from(canvas.data()))) await once(ffmpeg.stdin,'drain');
    if (i%120 === 0) console.log('Rendered',i,'of',last);
  }
  ffmpeg.stdin.end();
  if ((await exit)[0] !== 0) throw new Error('Could not encode movie');
  console.log(output);
}
await render();
