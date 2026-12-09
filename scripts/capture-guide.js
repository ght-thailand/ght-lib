// ถ่ายภาพหน้าจอสำหรับคู่มือ (docs/img/*.png) จากระบบจำลอง — ข้อมูลตัวอย่างล้วน ไม่แตะ Sheet จริง
//   node scripts/capture-guide.js        ต้องมี Chrome หรือ Edge ในเครื่อง และ Node 22 ขึ้นไป
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'img');
const PORT = 8799, CDP = 9333;
const APP = `http://localhost:${PORT}/`;
const LINKED = `${APP}#u=${APP}exec&k=secret-key`;
const BROWSER = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const CARD = { p5: 'MGHT69000087', p4: 'MGHT69000070', late: 'MGHT69000094' };
const BOOK = { free: 'BGHT69000134', free2: 'BGHT69000080', loaned: 'BGHT69000325' };

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ght-guide-'));
  const api = spawn(process.execPath, [path.join(__dirname, 'mock-api.js'), String(PORT)], { stdio: 'ignore' });
  const chrome = spawn(BROWSER, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--mute-audio', '--lang=th', 'about:blank'], { stdio: 'ignore' });
  try {
    const page = await connect();
    await shots(page);
    page.close();
  } finally {
    chrome.kill(); api.kill();
    await sleep(800);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome ยังปล่อยไฟล์ไม่หมด — อยู่ในโฟลเดอร์ชั่วคราว */ }
  }
}

async function connect() {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${CDP}/json`)).json()).find(t => t.type === 'page'); } catch { /* ยังไม่พร้อม */ }
  }
  if (!target) throw new Error('เปิดเบราว์เซอร์ไม่สำเร็จ');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  let id = 0; const wait = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (wait.has(m.id)) { const w = wait.get(m.id); wait.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result); } };
  const send = (method, params = {}) => new Promise((ok, no) => { wait.set(++id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
  await send('Page.enable');
  const js = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(expression + '\n' + r.exceptionDetails.exception.description);
    return r.result.value;
  };
  return {
    js, close: () => ws.close(),
    size: (width, height, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile }),
    open: async url => { await send('Page.navigate', { url: 'about:blank' }); await send('Page.navigate', { url }); await sleep(1800); },
    /** ถ่ายทั้งจอ หรือเฉพาะกรอบของ element (selector) */
    shot: async (name, sel, pad = 0) => {
      let clip;
      if (sel) {
        const b = await js(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:r.x,y:r.y+scrollY,width:r.width,height:r.height}})()`);
        clip = { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.width + pad * 2, height: b.height + pad * 2, scale: 1 };
      }
      const r = await send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: !!clip });
      fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
      console.log('docs/img/' + name + '.png');
    }
  };
}

async function shots(p) {
  const scan = c => p.js(`(()=>{const e=document.getElementById('code');e.value='${c}';e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`);
  const click = s => p.js(`document.querySelector(${JSON.stringify(s)}).click()`);
  const tab = async t => { await click(`[data-tab=${t}]`); await sleep(700); };
  const done = async () => { await p.js(`document.getElementById('done').click()`); await sleep(200); };

  // หน้าเชื่อมต่อของเครื่องที่ยังไม่เคยเชื่อม
  await p.size(1100, 640);
  await p.open(APP);
  await p.shot('app-setup');

  // ยืม-คืน
  await p.open(LINKED);
  await p.size(1100, 620);
  await p.shot('app-home');
  await scan(CARD.p4); await scan(BOOK.free); await sleep(150);
  await p.shot('app-borrow');
  await done();
  await scan(BOOK.loaned); await sleep(150);
  await p.shot('app-return');
  await done();
  await scan(CARD.late); await sleep(150);
  await p.shot('app-overdue');
  await done();
  await p.open(LINKED);
  await scan(CARD.p5); await sleep(150);
  await p.shot('app-renew', '#memberCard', 6);

  // เน็ตหลุด
  await fetch(`${APP}__offline?on=1`);
  await scan(CARD.p4); await scan(BOOK.free2); await sleep(1200);
  await p.shot('app-offline');
  await fetch(`${APP}__offline?on=0`);
  await p.open(LINKED);
  await p.js(`__ght.sync().flush().then(()=>1)`); // ส่งรายการที่ค้างให้หมด สถานะจึงขึ้น "ออนไลน์"

  // ทะเบียน
  await p.size(1100, 620);
  await tab('books'); await p.shot('app-books');
  await click('#bookAdd'); await sleep(300); await p.shot('app-book-add', '#bookDlg'); await click('#bCancel');
  await tab('members'); await click('#memAdd'); await sleep(300); await p.shot('app-member-add', '#memDlg'); await click('#mCancel');
  await click('#memImp'); await sleep(300); await p.shot('app-import', '#impDlg'); await click('#impClose');

  // พิมพ์
  await p.size(1100, 1000);
  await tab('print'); await click('#prLatest'); await sleep(900); await p.shot('app-print');
  await click('[data-kind=card]'); await sleep(400); await click('#prAll'); await sleep(900); await p.shot('app-print-card');

  // รายงาน / ตั้งค่า / PIN
  await p.size(1100, 900);
  await tab('reports'); await sleep(1500); await p.shot('app-reports');
  await tab('settings'); await p.shot('app-settings');
  await p.shot('app-pin', '#pinView');

  // มือถือ
  await p.size(390, 780, true);
  await p.open(LINKED);
  await scan(CARD.p5); await sleep(200);
  await p.shot('app-mobile');

  await sheetShots(p);
}

/** ภาพฝั่ง Google Sheet: กล่อง QR ใช้ HTML จริงจาก src/DeviceLink.js กับลิงก์สมมติ ส่วนเมนูวาดใหม่จากรายการจริงใน src/Setup.js */
async function sheetShots(p) {
  const src = fs.readFileSync(path.join(ROOT, 'src/DeviceLink.js'), 'utf8');
  const deviceLinkHtml_ = new Function(src + ';return deviceLinkHtml_')();
  const web = 'https://script.google.com/macros/s/ตัวอย่าง/exec', app = 'https://library.ght.or.th/';
  const show = async html => { await p.open('about:blank'); await p.js(`document.open();document.write(${JSON.stringify(html)});document.close()`); await sleep(1500); };
  await p.size(460, 620);
  await show(deviceLinkHtml_(app + '#u=' + web + '&k=ตัวอย่าง', app, web).replace('margin:0;color:#222', 'margin:14px;background:#fff;color:#222'));
  await p.js(`document.getElementById('qr').style.cssText='position:relative';[...document.getElementById('qr').children].forEach(e=>{e.style.filter='blur(9px)'});document.getElementById('qr').insertAdjacentHTML('beforeend','<b style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);background:#fff;border:2px solid #c00;color:#c00;padding:6px 14px;font-size:20px">ตัวอย่าง</b>')`);
  await p.shot('sheet-devicelink');

  const items = [...fs.readFileSync(path.join(ROOT, 'src/Setup.js'), 'utf8').matchAll(/\.addItem\('([^']+)'|\.(addSeparator)\(/g)].map(m => m[1]);
  await p.size(760, 250);
  await show(`<meta charset=utf-8><style>body{margin:0;font:15px sans-serif;color:#222;background:#f4f6f8}#b{padding:12px 16px;background:#fff;border-bottom:1px solid #ccc}#b span{margin-right:16px;color:#777}
    #b span.on{background:#d7e6fb;color:#114;padding:5px 9px;border-radius:4px;font-weight:700}#m{position:absolute;left:372px;top:44px;width:270px;background:#fff;border:1px solid #bbb;border-radius:4px;box-shadow:0 3px 10px #0003;padding:6px 0}
    #m div{padding:8px 16px}hr{border:0;border-top:1px solid #ddd;margin:5px 0}</style><div id=b><span>ไฟล์</span><span>แก้ไข</span><span>ดู</span><span>แทรก</span><span>…</span><span>ส่วนขยาย</span><span>ความช่วยเหลือ</span><span class=on>ห้องสมุด</span></div>
    <div id=m>${items.map(t => t ? `<div>${t}</div>` : '<hr>').join('')}</div>`);
  await p.js(`document.getElementById('m').style.left=document.querySelector('.on').getBoundingClientRect().left+'px'`);
  await p.shot('sheet-menu');
}

main().catch(e => { console.error(e); process.exit(1); });
