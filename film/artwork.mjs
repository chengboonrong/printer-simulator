// Reuse real output from capture.py so the public page and film agree.
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const media = '../docs/media/';
const [icon, printer, receipt, label, composer] = await Promise.all([
  media+'icon.png', media+'printer.png', media+'receipt.png', media+'label.png', 'work/composer.png',
].map(p => loadImage(p)));
const style = GlobalFonts.families.some(f => f.family === 'Helvetica Neue') ? 'Helvetica Neue' : 'Arial';
const preview = createCanvas(1680,1065);
// This is the real custom print dialog with the surrounding session removed.
preview.getContext('2d').drawImage(composer,160,110,2240,1420,0,0,1680,1065);
writeFileSync(media+'composer.png',preview.toBuffer('image/png'));
function cover(readme) {
  const canvas = createCanvas(1440,756), c=canvas.getContext('2d');
  c.imageSmoothingQuality='high';
  const bg=c.createRadialGradient(1090,329,0,1090,329,965);
  bg.addColorStop(0,'#374e49'); bg.addColorStop(.62,'#182121'); bg.addColorStop(1,'#121517');
  c.fillStyle=bg; c.fillRect(0,0,1440,756);
  const print=(img,x,y,w,a=0)=>{
    c.save(); c.translate(x,y); c.rotate(a);
    c.shadowColor='#04070688'; c.shadowOffsetY=19; c.shadowBlur=31;
    c.drawImage(img,-w/2,0,w,img.height/img.width*w); c.restore();
  };
  print(printer,1040,477,684);
  print(receipt,976,107,421,-.074);
  print(label,1118,218,430,.051);
  c.drawImage(icon,71,93,75,75);
  function text(value,x,y,size,weight,color,spacing) {
    c.fillStyle=color; c.font=weight+' '+size+'px "'+style+'"'; c.letterSpacing=spacing+'px';
    c.fillText(value,x,y);
  }
  const white='#f6f7f7', mint='#a5ebd0';
  text('Printer Simulator',156,143,34,500,white,-1.2);
  text('Your Mac is',70,328,109,700,white,-5);
  text('the printer.',70,442,109,700,mint,-5);
  if (readme) {
    c.fillStyle=mint; c.beginPath(); c.arc(111,596,33,0,Math.PI*2); c.fill();
    c.fillStyle='#15211d'; c.beginPath(); c.moveTo(103,582);
    c.lineTo(125,596); c.lineTo(103,610); c.closePath(); c.fill();
    text('Watch the intro',166,607,32,500,white,-.8);
    text('0:23',415,606,26,400,'#b5c6c1',-.3);
  } else text('ESC/POS receipts and labels',77,591,35,400,white,-.9);
  writeFileSync(media+(readme?'intro-cover':'share')+'.jpg',canvas.toBuffer('image/jpeg',94));
}
cover(true);
cover(false);
