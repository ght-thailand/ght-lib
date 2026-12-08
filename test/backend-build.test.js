const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const b = require('../scripts/build-backend-bundle.js');

test('แก้ src/ แล้วต้องเพิ่ม BACKEND_BUILD (ไม่งั้นโรงเรียนไม่รู้ว่ามีหลังบ้านรุ่นใหม่)', () => {
  const src = b.readSrc();
  const rec = JSON.parse(fs.readFileSync(b.RECORD, 'utf8'));
  const build = b.backendBuild(src);
  if (b.fingerprint(src) === rec.fingerprint) return assert.strictEqual(build, rec.build, 'BACKEND_BUILD เปลี่ยนแต่โค้ดไม่เปลี่ยน');
  assert.ok(build > rec.build, 'src/ เปลี่ยนแต่ BACKEND_BUILD ยังเป็น ' + build + ' — เพิ่มใน src/Api.js แล้วรัน node scripts/build-backend-bundle.js --record');
  assert.fail('เพิ่ม BACKEND_BUILD เป็น ' + build + ' แล้ว — รัน node scripts/build-backend-bundle.js --record');
});

test('bundle มีทุกไฟล์ในชื่อที่เห็นในหน้าแก้ไข Apps Script', () => {
  const bundle = b.buildBundle('x');
  const names = bundle.files.map(f => f.name);
  assert.ok(names.includes('Api.gs') && names.includes('appsscript.json'));
  assert.strictEqual(names.length, fs.readdirSync('src').length);
  assert.strictEqual(bundle.build, b.backendBuild(b.readSrc()));
  assert.ok(bundle.files.every(f => !f.source.includes('\r')));
});
