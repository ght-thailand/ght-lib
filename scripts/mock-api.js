// เซิร์ฟเวอร์จำลองสำหรับพัฒนาหน้าเว็บโดยไม่แตะ Google Sheet จริง
// ใช้ apiHandle ตัวจริง + ฐานข้อมูลในหน่วยความจำ (ข้อมูลตัวอย่าง รีสตาร์ทแล้วกลับเป็นเดิม)
//   node scripts/mock-api.js [พอร์ต]   → เปิด http://localhost:8787/
//   เปิดหน้าด้วยลิงก์:  http://localhost:8787/#u=http://localhost:8787/exec&k=secret-key
//   จำลองเน็ตหลุด:      GET /__offline?on=1   (กลับมา: on=0)
//   จำลองว่ามีหลังบ้านรุ่นใหม่: GET /__latest?build=99   (backend.json ตอบรุ่นนี้)
const http = require('http');
const fs = require('fs');
const path = require('path');
global.SCHEMA = require('../schema/tables.json');
Object.assign(global, require('../src/Barcode.js'));
const { apiHandle } = require('../src/Api.js');
const { memoryDb, KEY } = require('../test/support/memory-db.js');
const { build } = require('./build-app.js');
const { buildBundle } = require('./build-backend-bundle.js');

const port = Number(process.argv[2]) || 8787;
const db = memoryDb(new Date());
let offline = false;
let latestBuild = null;
const cors = { 'Access-Control-Allow-Origin': '*' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__offline') { offline = url.searchParams.get('on') === '1'; res.end('offline=' + offline); return; }
  if (url.pathname === '/__latest') { latestBuild = Number(url.searchParams.get('build')) || null; res.end('latest=' + latestBuild); return; }
  if (url.pathname === '/backend.json') {
    const b = buildBundle('mock');
    if (latestBuild) b.build = latestBuild;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(b));
  }
  if (url.pathname === '/exec') {
    if (offline) return req.destroy();
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      let out;
      try { out = apiHandle(req.method === 'GET' ? { action: 'ping' } : JSON.parse(body), { db, now: new Date(), scriptId: 'mock-script-id' }); }
      catch (e) { out = { ok: false, api_version: 1, error: { code: 'BAD_REQUEST', message: 'ไม่ใช่ JSON' } }; }
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    });
    return;
  }
  if (url.pathname === '/' || url.pathname === '/app.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(build(path.join(__dirname, '..')));
  }
  res.writeHead(404); res.end();
}).listen(port, () => console.log(`mock API + app: http://localhost:${port}/#u=http://localhost:${port}/exec&k=${KEY}`));
