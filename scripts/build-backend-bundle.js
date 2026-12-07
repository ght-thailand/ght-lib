#!/usr/bin/env node
/**
 * รวมโค้ดหลังบ้าน (src/) เป็น backend.json ให้เมนู ห้องสมุด → อัปเดตระบบ ดึงไปติดตั้ง (src/Update.js)
 * CI สร้างไฟล์นี้หลังเทสต์ผ่านแล้วเผยแพร่ที่ https://library.ght.or.th/backend.json
 *
 *   node scripts/build-backend-bundle.js <ไฟล์ปลายทาง> [ชื่อรุ่น]
 *
 * ชื่อไฟล์/ชนิดตรงกับที่ clasp push สร้าง (Api.js → Api, SERVER_JS) โปรเจกต์ที่ push ด้วย clasp
 * จึงถือว่าเป็นรุ่นเดียวกับ bundle ที่สร้างจาก commit เดียวกัน
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');

function buildBundle(release, srcDir = SRC) {
  const files = fs.readdirSync(srcDir).sort().flatMap(f => {
    const source = fs.readFileSync(path.join(srcDir, f), 'utf8').replace(/\r\n?/g, '\n');
    if (f === 'appsscript.json') return [{ name: 'appsscript', type: 'JSON', source }];
    if (f.endsWith('.js')) return [{ name: f.slice(0, -3), type: 'SERVER_JS', source }];
    if (f.endsWith('.html')) return [{ name: f.slice(0, -5), type: 'HTML', source }];
    return [];
  });
  return { format: 1, release, files };
}

if (require.main === module) {
  const out = process.argv[2];
  if (!out) { console.error('ใช้: node scripts/build-backend-bundle.js <ไฟล์ปลายทาง> [ชื่อรุ่น]'); process.exit(1); }
  const release = process.argv[3] || new Date().toISOString().slice(0, 10);
  const bundle = buildBundle(release);
  fs.writeFileSync(out, JSON.stringify(bundle));
  console.log(`${out}: ${bundle.files.length} ไฟล์ รุ่น ${release}`);
}

module.exports = { buildBundle };
