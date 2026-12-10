const test = require('node:test');
const assert = require('node:assert/strict');
const schema = require('../schema/tables.json');

global.SCHEMA = schema;
Object.assign(global, require('../src/Barcode.js'));
const { apiHandle } = require('../src/Api.js');
const { memoryDb, KEY } = require('./support/memory-db.js');
const R = require('../app/registry.js');

const NOW = new Date('2026-10-02T03:00:00Z');
const enumOf = (t, f) => schema.tables[t].fields.find(x => x.name === f).values;

test('ENUMS ตรงกับ schema/tables.json', () => {
  assert.equal(schema.tables.Members.fields.find(x => x.name === 'class_level').type, 'string', 'ชั้นตรวจที่หน้าเว็บ หลังบ้านไม่ล็อกรายการ');
  assert.deepEqual(R.ENUMS.member_type, enumOf('Members', 'member_type'));
  assert.deepEqual(R.ENUMS.member_status, enumOf('Members', 'status'));
  assert.deepEqual(R.ENUMS.copy_source, enumOf('Copies', 'source'));
  assert.deepEqual(R.ENUMS.copy_condition, enumOf('Copies', 'condition'));
  assert.deepEqual(R.ENUMS.copy_status, enumOf('Copies', 'status'));
});

test('parseCsv: BOM, เครื่องหมายคำพูด, CRLF, ตัวคั่น Tab/;', () => {
  const a = R.parseCsv('﻿ชื่อเรื่อง,ผู้แต่ง\r\n"เด็ก, ดี ""มาก""",ก\r\n\r\nข,ค\r\n');
  assert.deepEqual(a.headers, ['ชื่อเรื่อง', 'ผู้แต่ง']);
  assert.equal(a.rows.length, 2);
  assert.equal(a.rows[0]['ชื่อเรื่อง'], 'เด็ก, ดี "มาก"');
  assert.equal(a.rows[1].__line, 4);
  assert.equal(R.parseCsv('a\tb\n1\t2').rows[0].b, '2');
  assert.equal(R.parseCsv('a;b\n1;2').rows[0].b, '2');
  assert.deepEqual(R.parseCsv(''), { headers: [], rows: [] });
  const rt = R.parseCsv(R.toCsv(['x', 'y'], [['a,b', 'c"d']]));
  assert.equal(rt.rows[0].x, 'a,b'); assert.equal(rt.rows[0].y, 'c"d');
});

test('bookFromRow: หัวไทย เลขไทย เลขหมู่ → dewey_class และ call_number', () => {
  const p = R.bookFromRow({ __line: 2, 'ชื่อเรื่อง': 'คอมพิวเตอร์', 'ผู้แต่ง': 'วิทยา เก่งกล้า', 'ปีพิมพ์': '๒๕๖๕', 'เลขหมู่': '004', 'จำนวนเล่ม': '3', 'ราคา': '160' });
  assert.deepEqual(p.errors, []);
  assert.equal(p.row.dewey_class, '000');
  assert.equal(p.row.author_code, 'ก');
  assert.equal(p.row.call_number, '004 ก 2565');
  assert.equal(p.copies, 3);
  assert.equal(p.copy.price, 160);
  assert.equal(R.deweyClassOf('895.911'), '800');
  assert.equal(R.deweyClassOf('รส'), 'รส');
  assert.equal(R.deweyClassOf('abc'), null);
  assert.equal(R.suggestAuthorCode('เสาวลักษณ์ แสงดี'), 'ส');
});

test('bookFromRow: ข้อผิดพลาด', () => {
  assert.ok(R.bookFromRow({ 'ชื่อเรื่อง': '' }).errors.length);
  assert.ok(R.bookFromRow({ 'ชื่อเรื่อง': 'ก', 'ปีพิมพ์': 'abc' }).errors.length);
  assert.ok(R.bookFromRow({ 'ชื่อเรื่อง': 'ก', 'เลขหมู่': 'zz' }).errors.length);
  assert.ok(R.bookFromRow({ 'ชื่อเรื่อง': 'ก', 'จำนวนเล่ม': '99' }).errors.length);
  assert.ok(R.bookFromRow({ 'ชื่อเรื่อง': 'ก', 'แหล่งที่มา': 'ขโมย' }).errors.length);
});

test('memberFromRow: ชื่อ-สกุลรวม, คำนำหน้าติดชื่อ, ชั้น', () => {
  const a = R.memberFromRow({ 'ชื่อสกุล': 'เด็กชายสมชาย ใจดี', 'ชั้น': 'ป4' });
  assert.equal(a.row.prefix, 'ด.ช.'); assert.equal(a.row.first_name, 'สมชาย'); assert.equal(a.row.last_name, 'ใจดี');
  assert.equal(a.row.class_level, 'ป.4'); assert.equal(a.row.member_type, 'นักเรียน');
  const b = R.memberFromRow({ 'ชื่อ': 'ด.ญ.มาลี', 'นามสกุล': 'รักเรียน', 'ชั้น': 'ประถม 6' });
  assert.equal(b.row.first_name, 'มาลี'); assert.equal(b.row.class_level, 'ป.6');
  assert.ok(R.memberFromRow({ 'ชื่อ': 'ก', 'ชั้น': 'ม.7' }).errors.length);
  assert.ok(R.memberFromRow({ 'ชื่อ': 'ก' }).errors.length, 'ไม่มีประเภทและชั้น');
  assert.equal(R.memberFromRow({ 'ชื่อ': 'สมศรี', 'ประเภท': 'ครู' }).row.member_type, 'ครู');
  assert.equal(R.normalizeClass('อนุบาล 2'), 'อ.2');
});

test('นำเข้าครบวงจรผ่าน apiHandle จริง + รันซ้ำไม่ซ้ำ', async () => {
  const db = memoryDb(NOW);
  const api = { call: async req => apiHandle({ key: KEY, ...req }, { db, now: NOW }) };
  const csv = R.parseCsv('ชื่อเรื่อง,ผู้แต่ง,ปีพิมพ์,เลขหมู่,จำนวนเล่ม\nหนังสือทดสอบหนึ่ง,สมชาย ดีมาก,2565,004,3\nหนังสือทดสอบสอง,ก ข,2566,895.911,2\n,ไม่มีชื่อ,,,\nหนังสือทดสอบหนึ่ง,สมชาย ดีมาก,2565,004,1\n');
  const books0 = db.t.Books.length, copies0 = db.t.Copies.length;
  const plan = R.planBooks(csv.rows, db.t.Books, db.t.Copies);
  assert.deepEqual(plan.map(p => p.action), ['create', 'create', 'error', 'skip']);
  const res = await R.importBooks(api, plan);
  assert.equal(res.stopped, null); assert.deepEqual(res.failed, []);
  assert.equal(res.books_created, 2); assert.equal(res.copies_created, 5);
  assert.equal(db.t.Books.length, books0 + 2); assert.equal(db.t.Copies.length, copies0 + 5);
  assert.equal(new Set(res.copy_ids).size, 5);
  // รันซ้ำ: ไม่เพิ่มอะไร
  const plan2 = R.planBooks(csv.rows, db.t.Books, db.t.Copies);
  assert.deepEqual(plan2.map(p => p.action), ['skip', 'skip', 'error', 'skip']);
  await R.importBooks(api, plan2);
  assert.equal(db.t.Copies.length, copies0 + 5);

  const m = R.parseCsv('ชื่อ,นามสกุล,ชั้น\nด.ช.ทดสอบ,หนึ่ง,ป.5\nด.ญ.ทดสอบ,สอง,ม.6\n');
  const mp = R.planMembers(m.rows, db.t.Members);
  const mr = await R.importMembers(api, mp);
  assert.equal(mr.members_created, 2);
  assert.ok(mr.member_ids.every(id => /^M/.test(id)));
  assert.deepEqual(R.planMembers(m.rows, db.t.Members).map(p => p.action), ['skip', 'skip']);
});

test('นำเข้า: เกิน 1 ชุด และเครือข่ายหลุดกลางทางแล้วหยุด', async () => {
  const db = memoryDb(NOW);
  let n = 0;
  const api = { call: async req => (++n === 2 ? { ok: false, network: true, error: { code: 'NETWORK', message: 'x' } } : apiHandle({ key: KEY, ...req }, { db, now: NOW })) };
  const rows = Array.from({ length: 60 }, (_, i) => ({ __line: i + 2, 'ชื่อ': 'น' + i, 'ชั้น': 'ป.4' }));
  const before = db.t.Members.length;
  const r = await R.importMembers(api, R.planMembers(rows, db.t.Members));
  assert.ok(r.stopped);
  assert.equal(r.members_created, R.BATCH);
  assert.equal(db.t.Members.length, before + R.BATCH);
  // รันใหม่ → ข้ามที่ลงไปแล้ว เหลือเพิ่มเฉพาะที่ขาด
  const api2 = { call: async req => apiHandle({ key: KEY, ...req }, { db, now: NOW }) };
  const r2 = await R.importMembers(api2, R.planMembers(rows, db.t.Members));
  assert.equal(r2.members_created, 35);
  assert.equal(db.t.Members.length, before + 60);
});

test('bookFromRow: เลขหมู่ที่ Excel ตัดเลข 0 นำหน้า (4 → 004, 25 → 025, 4.5 → 004.5) ถูกเติมคืนพร้อมคำเตือน', () => {
  const g = v => R.bookFromRow({ ชื่อเรื่อง: 'x', เลขหมู่: v });
  assert.equal(g('4').row.dewey_full, '004'); assert.equal(g('4').row.dewey_class, '000');
  assert.equal(g('25').row.dewey_full, '025'); assert.equal(g('4.5').row.dewey_full, '004.5');
  assert.equal(g('895.911').row.dewey_full, '895.911'); assert.equal(g('004').warnings.length, 0);
  assert.ok(g('4').warnings.some(w => w.includes('004')));
});

test('ชั้นมัธยม ม.1-ม.6 อ่านได้ทุกแบบที่ครูพิมพ์', () => {
  for (const [v, want] of [['ม.1', 'ม.1'], ['ม 5', 'ม.5'], ['ม5', 'ม.5'], ['มัธยมศึกษาปีที่ 6', 'ม.6'], ['M.3', 'ม.3'], ['ม.7', null]]) {
    assert.equal(R.normalizeClass(v), want, v);
  }
  const m = R.parseCsv('รหัสนักเรียน,คำนำหน้า,ชื่อ,นามสกุล,ชื่อเล่น,ชั้น,ห้อง,ประเภท\n32222,นางสาว,ปรานปริยา,เขาแก้ว,,ม.5,3,นักเรียน\n');
  const p = R.planMembers(m.rows, []);
  assert.deepEqual(p.map(x => [x.action, x.row.class_level, x.row.member_type]), [['create', 'ม.5', 'นักเรียน']]);
});
