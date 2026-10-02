const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const schema = require('../schema/tables.json');
const settings = require('../schema/settings-defaults.json');
const seed = require('../seed/sample-data.json');
const { barcodeParse } = require('../src/Barcode.js');
const { render, target } = require('../scripts/build-gas-data.js');

const fieldNames = t => schema.tables[t].fields.map(f => f.name);
const enumOf = (t, f) => schema.tables[t].fields.find(x => x.name === f).values;

test('src/GeneratedData.js ตรงกับต้นทาง (รัน node scripts/build-gas-data.js ถ้าไม่ตรง)', () => {
  assert.equal(fs.readFileSync(target, 'utf8'), render());
});

test('mockup/loan-screen.html ตรงกับต้นทาง (รัน node scripts/build-mockup.js ถ้าไม่ตรง)', () => {
  const m = require('../scripts/build-mockup.js');
  assert.equal(fs.readFileSync(m.target, 'utf8'), m.render());
});

test('ข้อมูลตัวอย่าง: ขนาดตามแผน และมีหลายเล่มต่อชื่อเรื่อง', () => {
  assert.ok(seed.Copies.length >= 50, 'ต้องมีอย่างน้อย 50 เล่ม ได้ ' + seed.Copies.length);
  const perBook = {};
  seed.Copies.forEach(c => { perBook[c.book_id] = (perBook[c.book_id] || 0) + 1; });
  assert.ok(Object.values(perBook).some(n => n >= 3));
  assert.ok(seed.Books.every(b => perBook[b.book_id] >= 1));
});

test('ข้อมูลตัวอย่าง: ครบทุกหมวด 000-900 และ ด ย น รส อ', () => {
  const have = new Set(seed.Books.map(b => b.dewey_class));
  for (const c of ['000', '100', '200', '300', '400', '500', '600', '700', '800', '900', 'ด', 'ย', 'น', 'รส', 'อ']) {
    assert.ok(have.has(c), 'ไม่มีหมวด ' + c);
    assert.ok(settings.some(s => s.key === 'color_' + c), 'ไม่มีสีของหมวด ' + c + ' ใน Settings');
  }
});

test('ข้อมูลตัวอย่าง: ฟิลด์ตรงกับ schema และ enum ถูกต้อง', () => {
  for (const t of ['Books', 'Copies', 'Members']) {
    for (const row of seed[t]) {
      for (const k of Object.keys(row)) assert.ok(fieldNames(t).includes(k), `${t}: ฟิลด์ ${k} ไม่อยู่ใน schema`);
      for (const f of schema.tables[t].fields) {
        if (f.type === 'enum' && row[f.name]) assert.ok(f.values.includes(row[f.name]), `${t}.${f.name}=${row[f.name]}`);
      }
    }
  }
  seed.Loans.forEach(l => assert.ok(enumOf('Loans', 'status').includes(l.status)));
});

test('ข้อมูลตัวอย่าง: รหัสบาร์โค้ดถูกต้อง ไม่ซ้ำ และอ้างอิงถึงกันครบ', () => {
  const ids = new Set();
  for (const c of seed.Copies) {
    assert.equal(barcodeParse(c.copy_id).type, 'B');
    assert.ok(!ids.has(c.copy_id)); ids.add(c.copy_id);
  }
  for (const m of seed.Members) {
    assert.equal(barcodeParse(m.member_id).type, 'M');
    assert.ok(!ids.has(m.member_id)); ids.add(m.member_id);
  }
  const bookIds = new Set(seed.Books.map(b => b.book_id));
  seed.Copies.forEach(c => assert.ok(bookIds.has(c.book_id)));
  const copyById = Object.fromEntries(seed.Copies.map(c => [c.copy_id, c]));
  const memberIds = new Set(seed.Members.map(m => m.member_id));
  seed.Loans.forEach(l => { assert.ok(copyById[l.copy_id]); assert.ok(memberIds.has(l.member_id)); });
});

test('ข้อมูลตัวอย่าง: author_code ขึ้นต้นด้วยพยัญชนะ ไม่ใช่สระนำหน้า', () => {
  for (const b of seed.Books) {
    assert.match(b.author_code, /^[ก-ฮ]\d{3}$/, `${b.book_id} author_code=${b.author_code}`);
  }
});

test('ข้อมูลตัวอย่าง: สถานะ Loans สอดคล้องกับสถานะตัวเล่ม', () => {
  const copyById = Object.fromEntries(seed.Copies.map(c => [c.copy_id, c]));
  const active = seed.Loans.filter(l => l.status !== 'คืนแล้ว');
  const seen = new Set();
  for (const l of active) {
    assert.equal(copyById[l.copy_id].status, 'ถูกยืม');
    assert.ok(!seen.has(l.copy_id), 'เล่มเดียวถูกยืมค้างสองรายการ'); seen.add(l.copy_id);
  }
  seed.Copies.filter(c => c.status === 'ถูกยืม').forEach(c => assert.ok(seen.has(c.copy_id)));
  seed.Loans.filter(l => l.status === 'คืนแล้ว').forEach(l => assert.notEqual(l.returned_days_ago, null));
  seed.Loans.filter(l => l.status === 'เกินกำหนด').forEach(l => assert.ok(l.due_days_from_today < 0));
  assert.ok(seed.Loans.some(l => l.status === 'เกินกำหนด') && seed.Loans.some(l => l.status === 'ยืมอยู่'));
});

test('Settings: ค่าเริ่มต้นตามเอกสาร (ค่าปรับ 0, รหัสโรงเรียน 3 ตัว) และคีย์ไม่ซ้ำ', () => {
  const m = Object.fromEntries(settings.map(s => [s.key, s.value]));
  assert.equal(settings.length, Object.keys(m).length);
  assert.equal(m.fine_per_day, '0');
  assert.match(m.school_code, /^[A-Z]{3}$/);
  assert.equal(m.loan_max_items_p4_6, '3');
  assert.equal(m.loan_days_p4_6, '14');
});

test('ความปลอดภัยของตัวติดตั้ง: ไม่ฝังรหัสไฟล์/โฟลเดอร์ Drive ใน src/', () => {
  for (const f of fs.readdirSync('src').filter(f => f.endsWith('.js'))) {
    const code = fs.readFileSync('src/' + f, 'utf8');
    assert.ok(!/DriveApp\.get(File|Folder)ById\(\s*['"]/.test(code), f + ' ฝังรหัส Drive');
  }
});
