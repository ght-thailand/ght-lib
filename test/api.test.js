const test = require('node:test');
const assert = require('node:assert/strict');
const schema = require('../schema/tables.json');
const seed = require('../seed/sample-data.json');

// Api.js ใช้ SCHEMA และฟังก์ชันบาร์โค้ดเป็น global เหมือนใน Apps Script
global.SCHEMA = schema;
Object.assign(global, require('../src/Barcode.js'));
const { apiHandle, API_VERSION } = require('../src/Api.js');

const NOW = new Date('2026-10-02T03:00:00Z'); // 10:00 น. เวลาไทย

const { memoryDb: makeDb, KEY } = require('./support/memory-db.js');
const memoryDb = () => makeDb(NOW);

const SCRIPT_ID = 'test-script-id';
const call = (db, req, now = NOW) => apiHandle({ key: KEY, ...req }, { db, now, scriptId: SCRIPT_ID });
const ok = r => { assert.equal(r.ok, true, JSON.stringify(r)); return r.data; };
const fail = (r, code) => { assert.equal(r.ok, false); assert.equal(r.error.code, code, JSON.stringify(r.error)); return r.error; };

const readyCopy = db => db.t.Copies.find(c => c.status === 'พร้อมยืม' && !db.t.Loans.some(l => l.copy_id === c.copy_id && l.returned_at === ''));
const member = db => db.t.Members.find(m => m.status === 'ปกติ' && m.class_level === 'ป.4');

test('ping: ไม่ต้องใช้รหัส และบอกเวอร์ชัน', () => {
  const db = memoryDb();
  const r = apiHandle({ action: 'ping' }, { db, now: NOW, scriptId: 'secret-id' });
  const d = ok(r);
  assert.equal(d.api_version, API_VERSION);
  assert.equal(d.api_version, Number(db.t.Settings.find(s => s.key === 'api_version').value), 'API_VERSION ต้องตรง Settings.api_version');
  assert.equal(d.schema_version, schema.version);
  assert.equal(d.server_time, '2026-10-02T10:00:00+07:00');
  assert.equal(d.script_id, undefined, 'ping ไม่ต้องใช้รหัส จึงห้ามบอกรหัสสคริปต์');
});

test('รหัสเชื่อมต่อ: ผิด/ไม่ส่ง = UNAUTHORIZED, ยังไม่ตั้ง = NOT_CONFIGURED', () => {
  const db = memoryDb();
  fail(apiHandle({ action: 'sync' }, { db, now: NOW }), 'UNAUTHORIZED');
  fail(apiHandle({ action: 'sync', key: 'x' }, { db, now: NOW }), 'UNAUTHORIZED');
  db.getProp = () => null;
  fail(call(db, { action: 'sync' }), 'NOT_CONFIGURED');
});

test('คำขอที่ผิดรูปแบบ: BAD_REQUEST / UNKNOWN_ACTION ไม่ทำให้พัง', () => {
  const db = memoryDb();
  fail(apiHandle(null, { db, now: NOW }), 'BAD_REQUEST');
  fail(apiHandle({}, { db, now: NOW }), 'BAD_REQUEST');
  fail(call(db, { action: 'dropEverything' }), 'UNKNOWN_ACTION');
});

test('sync: ครบทุกอย่างที่หน้ายืม-คืนใช้ และ Loans เฉพาะที่ค้างอยู่ พร้อมสถานะเกินกำหนด', () => {
  const db = memoryDb();
  const d = ok(call(db, { action: 'sync' }));
  assert.equal(d.books.length, seed.Books.length);
  assert.equal(d.copies.length, seed.Copies.length);
  assert.equal(d.members.length, seed.Members.length);
  assert.equal(d.settings.school_code, 'GHT');
  assert.equal(d.script_id, SCRIPT_ID, 'sync บอกรหัสสคริปต์ ให้หน้าเว็บอัปเดตหลังบ้านได้');
  assert.ok(d.loans.length > 0 && d.loans.every(l => l.returned_at === ''));
  assert.ok(d.loans.some(l => l.status === 'เกินกำหนด'));
  assert.equal(db.t.Loans.filter(l => l.status === 'เกินกำหนด').length, seed.Loans.filter(l => l.status === 'เกินกำหนด').length, 'sync ต้องไม่เขียนกลับ');
});

test('sync ไม่ส่งรูปที่ฝังเป็น data: แต่ส่ง photo_tag — ขอรูปจริงผ่าน photos', () => {
  const db = memoryDb();
  const [a, b, c] = db.t.Members;
  a.photo_url = 'data:image/jpeg;base64,' + 'A'.repeat(20000);
  b.photo_url = 'https://example.org/b.jpg';
  c.photo_url = '';
  const ms = ok(call(db, { action: 'sync' })).members;
  const by = id => ms.find(m => m.member_id === id);
  assert.equal(by(a.member_id).photo_url, '');
  assert.ok(by(a.member_id).photo_tag);
  assert.equal(by(b.member_id).photo_url, 'https://example.org/b.jpg', 'ลิงก์สั้นส่งตามเดิม');
  assert.equal(by(c.member_id).photo_tag, undefined);
  assert.equal(db.t.Members[0].photo_url.length > 20000, true, 'sync ต้องไม่แก้ข้อมูลจริง');

  const p = ok(call(db, { action: 'photos', member_ids: [a.member_id, c.member_id, 'MNOPE'] }));
  assert.deepEqual(Object.keys(p.photos), [a.member_id]);
  assert.equal(p.photos[a.member_id], a.photo_url);
  assert.equal(p.tags[a.member_id], by(a.member_id).photo_tag, 'tag ตรงกับใน sync');

  a.photo_url = 'data:image/jpeg;base64,' + 'B'.repeat(20000);
  assert.notEqual(ok(call(db, { action: 'sync' })).members[0].photo_tag, by(a.member_id).photo_tag, 'รูปเปลี่ยน tag เปลี่ยน');

  fail(call(db, { action: 'photos' }), 'BAD_REQUEST');
  fail(call(db, { action: 'photos', member_ids: Array(51).fill('x') }), 'VALIDATION');
  fail(apiHandle({ action: 'photos', member_ids: [a.member_id] }, { db, now: NOW }), 'UNAUTHORIZED');
});

test('history: รายการที่ยืมในช่วงวันที่ (ทั้งคืนแล้วและค้าง) สถานะเกินกำหนดคำนวณตอนอ่าน', () => {
  const db = memoryDb();
  const all = ok(call(db, { action: 'history', from: '2000-01-01', to: '2099-12-31' }));
  assert.equal(all.loans.length, db.t.Loans.length);
  assert.ok(all.loans.some(l => l.returned_at !== '') && all.loans.some(l => l.returned_at === ''));
  assert.ok(all.loans.some(l => l.status === 'เกินกำหนด'));
  const day = String(db.t.Loans[0].borrowed_at).slice(0, 10);
  const one = ok(call(db, { action: 'history', from: day, to: day }));
  assert.ok(one.loans.length > 0 && one.loans.every(l => String(l.borrowed_at).slice(0, 10) === day));
  assert.equal(ok(call(db, { action: 'history', from: '1990-01-01', to: '1990-12-31' })).loans.length, 0);
  fail(call(db, { action: 'history', from: '2026-10-02', to: '2026-10-01' }), 'VALIDATION');
  fail(call(db, { action: 'history', from: '1/10/2026', to: '2026-10-01' }), 'VALIDATION');
  fail(call(db, { action: 'history', from: '2026-10-01' }), 'BAD_REQUEST');
  assert.deepEqual(db.t.Loans.map(l => l.status).sort(), seed.Loans.map(l => l.status).sort(), 'history ต้องไม่เขียนกลับ');
});

test('borrow: สร้างรายการ เปลี่ยนสถานะเล่ม และเขียน log', () => {
  const db = memoryDb();
  const c = readyCopy(db), m = member(db);
  const d = ok(call(db, { action: 'borrow', copy_id: c.copy_id, member_id: m.member_id, due_date: '2026-10-16', handled_by: 'ครูตาล', device: 'tab1' }));
  assert.equal(d.duplicate, false);
  assert.equal(d.loan.status, 'ยืมอยู่');
  assert.match(d.loan.loan_id, /^L\d{5}$/);
  assert.equal(d.loan.borrowed_at, '2026-10-02T10:00:00+07:00');
  assert.equal(db.t.Copies.find(x => x.copy_id === c.copy_id).status, 'ถูกยืม');
  assert.equal(db.t.Activity_Log.at(-1).action, 'borrow');
  assert.equal(db.calls.lock, 1, 'การเขียนต้องอยู่ใต้ lock');
});

test('borrow: เล่มที่ถูกยืมอยู่ ยืมซ้อนไม่ได้ (COPY_ALREADY_LOANED บอกว่าใครยืม)', () => {
  const db = memoryDb();
  const active = db.t.Loans.find(l => l.returned_at === '');
  const e = fail(call(db, { action: 'borrow', copy_id: active.copy_id, member_id: member(db).member_id, due_date: '2026-10-16' }), 'COPY_ALREADY_LOANED');
  assert.equal(e.details.loan.member_id, active.member_id);
});

test('borrow: เล่มส่งซ่อม/ไม่พร้อม, ไม่พบเล่ม/สมาชิก, วันที่ผิด', () => {
  const db = memoryDb();
  const m = member(db).member_id;
  const repair = db.t.Copies.find(c => c.status === 'ซ่อม');
  fail(call(db, { action: 'borrow', copy_id: repair.copy_id, member_id: m, due_date: '2026-10-16' }), 'COPY_NOT_AVAILABLE');
  fail(call(db, { action: 'borrow', copy_id: 'BGHT69999996', member_id: m, due_date: '2026-10-16' }), 'NOT_FOUND');
  fail(call(db, { action: 'borrow', copy_id: readyCopy(db).copy_id, member_id: 'MGHT69999993', due_date: '2026-10-16' }), 'NOT_FOUND');
  fail(call(db, { action: 'borrow', copy_id: readyCopy(db).copy_id, member_id: m, due_date: '16/10/2026' }), 'VALIDATION');
  fail(call(db, { action: 'borrow', member_id: m, due_date: '2026-10-16' }), 'BAD_REQUEST');
});

test('borrow: ส่งซ้ำด้วย loan_id เดิม (คิวออฟไลน์) ไม่เพิ่มแถว และใช้ loan_id ซ้ำกับรายการอื่นไม่ได้', () => {
  const db = memoryDb();
  const c = readyCopy(db), m = member(db);
  const req = { action: 'borrow', copy_id: c.copy_id, member_id: m.member_id, due_date: '2026-10-16', loan_id: 'tab1-170000', borrowed_at: '2026-10-02T09:15:00+07:00' };
  const first = ok(call(db, req));
  const before = db.t.Loans.length;
  const second = ok(call(db, req));
  assert.equal(second.duplicate, true);
  assert.equal(db.t.Loans.length, before);
  assert.equal(first.loan.borrowed_at, '2026-10-02T09:15:00+07:00', 'ใช้เวลาที่ยืมจริงตอนออฟไลน์');
  fail(call(db, { ...req, copy_id: db.t.Copies.find(x => x.status === 'พร้อมยืม' && x.copy_id !== c.copy_id).copy_id }), 'VALIDATION');
});

test('return: คืนปกติ เล่มกลับเป็นพร้อมยืม; เกินกำหนดนับวันช้า; ส่งซ้ำไม่ error', () => {
  const db = memoryDb();
  const overdue = db.t.Loans.find(l => l.status === 'เกินกำหนด');
  const d = ok(call(db, { action: 'return', copy_id: overdue.copy_id, handled_by: 'ครูตาล' }));
  assert.equal(d.already_returned, false);
  assert.equal(d.late_days, 6);
  assert.equal(d.loan.status, 'คืนแล้ว');
  assert.equal(db.t.Loans.find(l => l.loan_id === overdue.loan_id).returned_at, '2026-10-02T10:00:00+07:00');
  assert.equal(db.t.Copies.find(c => c.copy_id === overdue.copy_id).status, 'พร้อมยืม');
  const again = ok(call(db, { action: 'return', copy_id: overdue.copy_id }));
  assert.equal(again.already_returned, true);
  assert.equal(db.t.Activity_Log.filter(l => l.action === 'return').length, 1);
});

test('return: ไม่ทับสถานะ ซ่อม/สูญหาย ที่ตั้งไว้ระหว่างยืม และไม่พบเล่ม = NOT_FOUND', () => {
  const db = memoryDb();
  const loan = db.t.Loans.find(l => l.returned_at === '');
  db.t.Copies.find(c => c.copy_id === loan.copy_id).status = 'สูญหาย';
  ok(call(db, { action: 'return', copy_id: loan.copy_id }));
  assert.equal(db.t.Copies.find(c => c.copy_id === loan.copy_id).status, 'สูญหาย');
  fail(call(db, { action: 'return', copy_id: 'BGHT69999996' }), 'NOT_FOUND');
  fail(call(db, { action: 'return', copy_id: loan.copy_id, fine: -5 }), 'VALIDATION');
});

test('วงจรยืม → คืน → ยืมใหม่ ได้ loan_id ต่อเนื่อง ไม่ซ้ำ', () => {
  const db = memoryDb();
  const c = readyCopy(db), m = member(db);
  const a = ok(call(db, { action: 'borrow', copy_id: c.copy_id, member_id: m.member_id, due_date: '2026-10-16' })).loan.loan_id;
  ok(call(db, { action: 'return', copy_id: c.copy_id }));
  const b = ok(call(db, { action: 'borrow', copy_id: c.copy_id, member_id: m.member_id, due_date: '2026-10-16' })).loan.loan_id;
  assert.notEqual(a, b);
  assert.equal(new Set(db.t.Loans.map(l => l.loan_id)).size, db.t.Loans.length);
});

test('renew: เพิ่มจำนวนครั้งและเลื่อนกำหนด; รายการที่คืนแล้วต่อไม่ได้', () => {
  const db = memoryDb();
  const loan = db.t.Loans.find(l => l.returned_at === '');
  const d = ok(call(db, { action: 'renew', loan_id: loan.loan_id, due_date: '2026-10-30' }));
  assert.equal(d.renew_count, 1);
  assert.equal(db.t.Loans.find(l => l.loan_id === loan.loan_id).due_date, '2026-10-30');
  const again = ok(call(db, { action: 'renew', loan_id: loan.loan_id, due_date: '2026-10-30' }));
  assert.equal(again.duplicate, true, 'ส่งซ้ำด้วยกำหนดเดิม = ไม่นับครั้งเพิ่ม');
  assert.equal(Number(db.t.Loans.find(l => l.loan_id === loan.loan_id).renew_count), 1);
  const closed = db.t.Loans.find(l => l.returned_at !== '');
  fail(call(db, { action: 'renew', loan_id: closed.loan_id, due_date: '2026-10-30' }), 'LOAN_CLOSED');
  fail(call(db, { action: 'renew', loan_id: 'L99999', due_date: '2026-10-30' }), 'NOT_FOUND');
});

test('upsert: เพิ่มชื่อเรื่อง → ตัวเล่ม → สมาชิก ระบบออกรหัสถูกต้อง ไม่ซ้ำ', () => {
  const db = memoryDb();
  const b = ok(call(db, { action: 'upsert', table: 'Books', row: { title: 'หนังสือใหม่', dewey_class: '500', pub_year: 2566 } }));
  assert.equal(b.created, true);
  assert.equal(b.id, 'BK00030');
  const c1 = ok(call(db, { action: 'upsert', table: 'Copies', row: { book_id: b.id } })).id;
  const c2 = ok(call(db, { action: 'upsert', table: 'Copies', row: { book_id: b.id } })).id;
  assert.notEqual(c1, c2);
  for (const id of [c1, c2]) { const p = barcodeParse(id); assert.ok(p.valid && p.type === 'B' && p.schoolCode === 'GHT'); }
  assert.equal(db.t.Copies.find(c => c.copy_id === c1).status, 'พร้อมยืม');
  const m = ok(call(db, { action: 'upsert', table: 'Members', row: { member_type: 'นักเรียน', first_name: 'ทดสอบ', class_level: 'ป.2' } })).id;
  assert.ok(barcodeParse(m).valid && barcodeParse(m).type === 'M');
  const row = db.t.Members.find(x => x.member_id === m);
  assert.equal(row.status, 'ปกติ');
  assert.equal(row.joined_date, '2026-10-02');
});

test('upsert: แก้เฉพาะฟิลด์ที่ส่ง; ฟิลด์แปลก/enum ผิด/ขาดฟิลด์บังคับ ถูกปฏิเสธ', () => {
  const db = memoryDb();
  const m = member(db);
  const d = ok(call(db, { action: 'upsert', table: 'Members', row: { member_id: m.member_id, room: '2' } }));
  assert.equal(d.created, false);
  assert.equal(db.t.Members.find(x => x.member_id === m.member_id).room, '2');
  assert.equal(db.t.Members.find(x => x.member_id === m.member_id).first_name, m.first_name);
  fail(call(db, { action: 'upsert', table: 'Members', row: { member_id: m.member_id, 'Hacked-Field': 1 } }), 'VALIDATION');
  fail(call(db, { action: 'upsert', table: 'Members', row: { member_id: m.member_id, status: 'เทพ' } }), 'VALIDATION');
  fail(call(db, { action: 'upsert', table: 'Books', row: { author: 'ไม่มีชื่อเรื่อง' } }), 'VALIDATION');
  fail(call(db, { action: 'upsert', table: 'Copies', row: { book_id: 'BK99999' } }), 'NOT_FOUND');
});

test('upsert: เขียน Loans/Settings/Activity_Log ตรง ๆ ไม่ได้; รหัสที่ระบุเองต้องถูก check digit และตรงโรงเรียน', () => {
  const db = memoryDb();
  fail(call(db, { action: 'upsert', table: 'Loans', row: { loan_id: 'x' } }), 'VALIDATION');
  fail(call(db, { action: 'upsert', table: 'Activity_Log', row: { log_id: 'x' } }), 'VALIDATION');
});

test('upsert: นำเข้าด้วยรหัสเดิม (check digit ผิด / โรงเรียนอื่น) ถูกปฏิเสธ แต่รหัสถูกต้องสร้างได้', () => {
  const db = memoryDb();
  const bookId = db.t.Books[0].book_id;
  const good = barcodeGenerate('B', 'GHT', 2569, 900);
  const bad = good.slice(0, 11) + String((Number(good[11]) + 1) % 10);
  const other = barcodeGenerate('B', 'XYZ', 2569, 900);
  fail(call(db, { action: 'upsert', table: 'Copies', row: { copy_id: bad, book_id: bookId } }), 'VALIDATION');
  fail(call(db, { action: 'upsert', table: 'Copies', row: { copy_id: other, book_id: bookId } }), 'VALIDATION');
  assert.equal(ok(call(db, { action: 'upsert', table: 'Copies', row: { copy_id: good, book_id: bookId } })).created, true);
});

test('upsert: ตั้งสถานะ ถูกยืม เองไม่ได้ และเล่มที่ถูกยืมอยู่เปลี่ยนสถานะเองไม่ได้', () => {
  const db = memoryDb();
  const free = readyCopy(db);
  fail(call(db, { action: 'upsert', table: 'Copies', row: { copy_id: free.copy_id, status: 'ถูกยืม' } }), 'VALIDATION');
  const out = db.t.Loans.find(l => l.returned_at === '');
  fail(call(db, { action: 'upsert', table: 'Copies', row: { copy_id: out.copy_id, status: 'พร้อมยืม' } }), 'VALIDATION');
  assert.equal(ok(call(db, { action: 'upsert', table: 'Copies', row: { copy_id: free.copy_id, status: 'ซ่อม', note: 'ปกติหลุด' } })).created, false);
});

test('setSetting: แก้ค่าได้ แต่ค่าที่ระบบใช้เอง/ชื่อผิดรูปแบบ แก้ไม่ได้', () => {
  const db = memoryDb();
  ok(call(db, { action: 'setSetting', key_name: 'school_name', value: 'โรงเรียนบ้านทดสอบ' }));
  assert.equal(db.t.Settings.find(s => s.key === 'school_name').value, 'โรงเรียนบ้านทดสอบ');
  ok(call(db, { action: 'setSetting', key_name: 'loan_days_p4_6', value: 21 }));
  assert.equal(db.t.Settings.find(s => s.key === 'loan_days_p4_6').value, '21');
  for (const k of ['schema_version', 'api_version', 'sample_data']) fail(call(db, { action: 'setSetting', key_name: k, value: '9' }), 'VALIDATION');
  for (const k of ['Bad', '1abc', 'a-b', 'a b', 'x'.repeat(41)]) fail(call(db, { action: 'setSetting', key_name: k, value: '1' }), 'VALIDATION');
  fail(call(db, { action: 'setSetting', key_name: 'school_name', value: 'x'.repeat(50001) }), 'VALIDATION');
  // PIN: สร้างแถวให้ถ้ายังไม่มี แล้วแก้/ล้างได้
  ok(call(db, { action: 'setSetting', key_name: 'admin_pin_hash', value: 's:h' }));
  assert.equal(db.t.Settings.filter(s => s.key === 'admin_pin_hash').length, 1);
  ok(call(db, { action: 'setSetting', key_name: 'admin_pin_hash', value: '' }));
  assert.equal(db.t.Settings.filter(s => s.key === 'admin_pin_hash').length, 1);
  assert.equal(db.t.Settings.find(s => s.key === 'admin_pin_hash').value, '');
});

test('setSetting theme_color: Sheet ที่ติดตั้งก่อนมีค่านี้ บันทึกครั้งแรกสร้างแถวให้ (ไม่ซ้ำ)', () => {
  const db = memoryDb();
  db.t.Settings = db.t.Settings.filter(s => s.key !== 'theme_color');
  ok(call(db, { action: 'setSetting', key_name: 'theme_color', value: '#283593' }));
  ok(call(db, { action: 'setSetting', key_name: 'theme_color', value: '#2E7D32' }));
  const rows = db.t.Settings.filter(s => s.key === 'theme_color');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].value, '#2E7D32');
});

test('setSetting: ค่าที่หน้าเว็บรุ่นใหม่เพิ่มทีหลัง สร้างแถวใหม่ได้โดยไม่ต้องอัปเดตหลังบ้าน (ไม่ซ้ำ)', () => {
  const db = memoryDb();
  const before = db.t.Settings.length;
  ok(call(db, { action: 'setSetting', key_name: 'report_footer', value: 'ก' }));
  ok(call(db, { action: 'setSetting', key_name: 'report_footer', value: 'ข' }));
  ok(call(db, { action: 'setSetting', key_name: 'color_ด', value: '#FFAA00' }));
  const rows = db.t.Settings.filter(s => s.key === 'report_footer');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].value, 'ข');
  assert.equal(db.t.Settings.length, before + 1, 'color_ด มีอยู่แล้ว ต้องแก้แถวเดิม ไม่เพิ่มแถว');
});

test('setSetting school_code: แก้ได้เฉพาะตอนยังไม่มีตัวเล่ม/สมาชิก และต้องเป็น A-Z 3 ตัว', () => {
  const db = memoryDb();
  const code = () => db.t.Settings.find(s => s.key === 'school_code').value;
  fail(call(db, { action: 'setSetting', key_name: 'school_code', value: 'ABC' }), 'VALIDATION'); // ข้อมูลตัวอย่างมีบาร์โค้ดแล้ว
  assert.equal(code(), 'GHT');
  db.t.Copies.length = 0;
  fail(call(db, { action: 'setSetting', key_name: 'school_code', value: 'ABC' }), 'VALIDATION'); // ยังมีสมาชิก
  db.t.Members.length = 0;
  for (const v of ['AB', 'ABCD', 'A1C', 'กขค']) fail(call(db, { action: 'setSetting', key_name: 'school_code', value: v }), 'VALIDATION');
  assert.equal(ok(call(db, { action: 'setSetting', key_name: 'school_code', value: ' abc ' })).value, 'ABC');
  assert.equal(code(), 'ABC');
  const m = ok(call(db, { action: 'upsert', table: 'Members', row: { first_name: 'ทดสอบ', last_name: 'ระบบ', member_type: 'นักเรียน', class_level: 'ป.4' } }));
  assert.match(m.id, /^MABC/);
  fail(call(db, { action: 'setSetting', key_name: 'school_code', value: 'XYZ' }), 'VALIDATION');
});

test('ข้อผิดพลาดที่ไม่คาดคิดในอะแดปเตอร์ กลายเป็น INTERNAL ไม่ทำให้ตอบไม่ได้', () => {
  const db = memoryDb();
  db.read = () => { throw new Error('boom'); };
  const e = fail(call(db, { action: 'sync' }), 'INTERNAL');
  assert.equal(e.message, 'boom');
});

test('upsertMany: เพิ่มหลายแถวต่อเนื่อง รหัสไม่ซ้ำ; แถวเสียไม่ทำให้แถวอื่นล้ม; เกินขนาดชุดถูกปฏิเสธ', () => {
  const db = memoryDb();
  const books0 = db.t.Books.length;
  const r = ok(call(db, { action: 'upsertMany', items: [
    { table: 'Books', row: { title: 'เล่มทดสอบ ก' } },
    { table: 'Books', row: { title: '' } },
    { table: 'Books', row: { title: 'เล่มทดสอบ ข' } },
    { table: 'Books', row: { title: 'เล่มทดสอบ ค' } }
  ] }));
  assert.deepEqual(r.results.map(x => x.ok), [true, false, true, true]);
  assert.equal(db.t.Books.length, books0 + 3);
  const ids = r.results.filter(x => x.ok).map(x => x.id);
  assert.equal(new Set(ids).size, ids.length);
  const bookId = ids[0];
  const c = ok(call(db, { action: 'upsertMany', items: [{ table: 'Copies', row: { book_id: bookId } }, { table: 'Copies', row: { book_id: bookId } }, { table: 'Copies', row: { book_id: 'BK99999' } }] }));
  assert.equal(c.results[0].ok && c.results[1].ok, true);
  assert.notEqual(c.results[0].id, c.results[1].id);
  assert.equal(c.results[2].code, 'NOT_FOUND');
  fail(call(db, { action: 'upsertMany', items: Array.from({ length: 31 }, () => ({ table: 'Books', row: { title: 'x' } })) }), 'VALIDATION');
  fail(call(db, { action: 'upsertMany', items: [] }), 'BAD_REQUEST');
});

test('upsert: ฟิลด์ใหม่ที่ไม่อยู่ใน schema เก็บเป็นข้อความได้ (หน้าเว็บรุ่นใหม่ไม่ต้องรออัปเดตหลังบ้าน)', () => {
  const db = memoryDb();
  const b = ok(call(db, { action: 'upsert', table: 'Books', row: { title: 'มีชุด', series: 'ชุดนิทานอีสป' } })).id;
  assert.equal(ok(call(db, { action: 'sync' })).books.find(x => x.book_id === b).series, 'ชุดนิทานอีสป');
  ok(call(db, { action: 'upsert', table: 'Books', row: { book_id: b, series: 'ชุดใหม่' } }));
  assert.equal(db.t.Books.find(x => x.book_id === b).series, 'ชุดใหม่');
  fail(call(db, { action: 'upsert', table: 'Books', row: { title: 'x', 'Bad Name': 1 } }), 'VALIDATION');
  fail(call(db, { action: 'upsert', table: 'Books', row: { title: 'x', ชุด: 'ก' } }), 'VALIDATION');
  fail(call(db, { action: 'upsert', table: 'Books', row: { title: 'x', series: { a: 1 } } }), 'VALIDATION');
  fail(call(db, { action: 'upsert', table: 'Books', row: { title: 'x', series: 'ก'.repeat(50001) } }), 'VALIDATION');
});
