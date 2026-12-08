// รวมโค้ดหลังบ้าน (src/) เป็น backend.json ให้หน้าเว็บแสดงขั้นตอนอัปเดตหลังบ้าน (ปุ่มคัดลอกทีละไฟล์)
// CI สร้างไฟล์นี้หลังเทสต์ผ่านแล้วเผยแพร่ที่ https://library.ght.or.th/backend.json
//
//   node scripts/build-backend-bundle.js <ไฟล์ปลายทาง> [ชื่อรุ่น]
//   node scripts/build-backend-bundle.js --record     บันทึกลายนิ้วมือโค้ดหลังบ้านหลังเพิ่ม BACKEND_BUILD
//
// หน้าเว็บเทียบ build ในไฟล์นี้กับ backend_build ที่หลังบ้านตอบมา ถ้าหลังบ้านต่ำกว่า = ต้องอัปเดต
// เทสต์ (test/backend-build.test.js) บังคับให้เพิ่ม BACKEND_BUILD ทุกครั้งที่ src/ เปลี่ยน ไม่งั้นโรงเรียนจะไม่รู้ว่ามีรุ่นใหม่
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const RECORD = path.join(ROOT, 'test', 'backend-build.json');

function readSrc(srcDir = SRC) {
  return fs.readdirSync(srcDir).sort().map(f => ({ file: f, source: fs.readFileSync(path.join(srcDir, f), 'utf8').replace(/\r\n?/g, '\n') }));
}

function backendBuild(files) {
  const api = files.find(f => f.file === 'Api.js');
  const m = api && api.source.match(/^var BACKEND_BUILD = (\d+);/m);
  if (!m) throw new Error('src/Api.js ต้องมีบรรทัด var BACKEND_BUILD = <เลข>;');
  return Number(m[1]);
}

// ลายนิ้วมือของโค้ด ไม่นับบรรทัด BACKEND_BUILD เอง
function fingerprint(files) {
  const h = crypto.createHash('sha256');
  for (const f of files) h.update(f.file + '\0' + f.source.replace(/^var BACKEND_BUILD = \d+;.*$/m, '') + '\0');
  return h.digest('hex');
}

// ชื่อไฟล์ตามที่เห็นในหน้าแก้ไข Apps Script (Api.js → Api.gs)
function buildBundle(release, srcDir = SRC) {
  const src = readSrc(srcDir);
  const files = src.flatMap(({ file, source }) => {
    if (file === 'appsscript.json') return [{ name: 'appsscript.json', source }];
    if (file.endsWith('.js')) return [{ name: file.slice(0, -3) + '.gs', source }];
    if (file.endsWith('.html')) return [{ name: file, source }];
    return [];
  });
  return { format: 1, build: backendBuild(src), release, files };
}

if (require.main === module) {
  const arg = process.argv[2];
  if (arg === '--record') {
    const src = readSrc();
    const rec = { build: backendBuild(src), fingerprint: fingerprint(src) };
    fs.writeFileSync(RECORD, JSON.stringify(rec, null, 2) + '\n');
    console.log('บันทึก build ' + rec.build + ' ลง ' + path.relative(ROOT, RECORD));
  } else if (arg) {
    const bundle = buildBundle(process.argv[3] || new Date().toISOString().slice(0, 10));
    fs.writeFileSync(arg, JSON.stringify(bundle));
    console.log(arg + ': ' + bundle.files.length + ' ไฟล์ build ' + bundle.build + ' รุ่น ' + bundle.release);
  } else {
    console.error('ใช้: node scripts/build-backend-bundle.js <ไฟล์ปลายทาง> [ชื่อรุ่น] | --record');
    process.exitCode = 1;
  }
}

module.exports = { buildBundle, readSrc, backendBuild, fingerprint, RECORD };
