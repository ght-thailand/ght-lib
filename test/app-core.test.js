const test = require('node:test');
const assert = require('node:assert/strict');

global.SCHEMA = require('../schema/tables.json');
Object.assign(global, require('../src/Barcode.js'));
const { apiHandle } = require('../src/Api.js');
const core = require('../app/core.js');
const { memoryDb, KEY } = require('./support/memory-db.js');

const NOW = new Date('2026-10-02T03:00:00Z'); // 10:00 น. เวลาไทย
let clock = NOW;

/** ต่อแกนหน้าเว็บเข้ากับ apiHandle จริง (ไม่ผ่านเครือข่าย) — online ปิด/เปิดได้ */
function rig() {
  const db = memoryDb(NOW);
  const net = { up: true, calls: [] };
  const api = {
    call: req => {
      net.calls.push(req.action);
      if (!net.up) return Promise.resolve({ ok: false, network: true });
      return Promise.resolve(JSON.parse(JSON.stringify(apiHandle({ key: KEY, ...req }, { db, now: clock }))));
    }
  };
  let n = 0;
  const engine = core.createEngine({ now: () => clock, newLoanId: () => 'dev1-' + (++n), device: 'dev1' });
  const sync = core.createSync({ api, store: core.memoryStore(), engine, now: () => clock });
  const scan = async raw => sync.enqueue(engine.scan(raw));
  return { db, net, engine, sync, scan };
}
const freeCopy = db => db.t.Copies.find(c => c.status === 'พร้อมยืม' && !db.t.Loans.some(l => l.copy_id === c.copy_id && l.returned_at === '') && db.t.Books.find(b => b.book_id === c.book_id).dewey_class !== 'อ');
const student = (db, cls, loose) => db.t.Members.find(m => m.status === 'ปกติ' && m.class_level === cls && (loose || !db.t.Loans.some(l => l.member_id === m.member_id && l.returned_at === '')));

test('รหัสบาร์โค้ด: ตรงกับ src/Barcode.js ทุกรหัสในข้อมูลตัวอย่าง และปฏิเสธรหัสผิด', () => {
  const db = memoryDb(NOW);
  for (const id of [...db.t.Copies.map(c => c.copy_id), ...db.t.Members.map(m => m.member_id)]) {
    const a = core.parseCode(id), b = barcodeParse(id);
    assert.ok(a && b.valid, id);
    assert.equal(a.type, b.type); assert.equal(a.school, b.schoolCode);
  }
  assert.equal(core.parseCode('BGHT69000012'), null);        // check digit ผิด
  assert.equal(core.parseCode('xyz'), null);
  assert.equal(core.parseCode(' bght69000011\r\n').code, 'BGHT69000011', 'ตัดช่องว่าง/ขึ้นบรรทัดใหม่จากเครื่องสแกน');
});

test('เครื่องสแกนพิมพ์ภาษาไทย (เกษมณีย์) แปลงกลับเป็นรหัสได้', () => {
  const thai = { B: 'ิ', P: 'ญ', R: 'ฑ', S: 'ฆ', M: '?', 6: 'ึ'.length ? 'ุ' : '', 9: 'ต', 0: 'จ', 1: 'ๅ', 3: '-', 2: '/' };
  const typed = 'BGHT69000011'.split('').map(c => thai[c] || c).join('');
  assert.notEqual(typed, 'BGHT69000011');
  assert.equal(core.parseCode(typed).code, 'BGHT69000011');
  const member = 'MGHT69000018'.split('').map(c => thai[c] || c).join('');
  assert.equal(core.parseCode(member).code, 'MGHT69000018');
});

test('วันที่: เวลาไทย บวกวัน นับวันช้า', () => {
  assert.equal(core.bangkokDate(new Date('2026-10-02T18:30:00Z')), '2026-10-03', 'หลัง 17:00 UTC เป็นวันถัดไปในไทย');
  assert.equal(core.bangkokIso(NOW), '2026-10-02T10:00:00+07:00');
  assert.equal(core.addDays('2026-10-30', 3), '2026-11-02');
  assert.equal(core.daysBetween('2026-10-01', '2026-10-05'), 4);
  assert.equal(core.formatThaiDate('2026-10-16'), '16 ต.ค.');
});

test('ยังไม่มีข้อมูล: สแกนแล้วบอกให้ต่อเน็ตก่อน ไม่พัง', async () => {
  const { engine } = rig();
  assert.deepEqual(engine.scan('MGHT69000018'), []);
  assert.match(engine.view().message.text, /ยังไม่มีข้อมูล/);
});

test('ยืมแล้วคืน ผ่าน API จริง: เล่มเปลี่ยนสถานะ และเก็บ loan_id ของเครื่อง', async () => {
  const { db, sync, scan, engine } = rig();
  await sync.pull();
  const m = student(db, 'ป.4'), c = freeCopy(db);
  await scan(m.member_id);
  assert.equal(engine.view().member.nick.length > 0, true);
  await scan(c.copy_id);
  const v = engine.view();
  assert.equal(v.message.kind, 'ok'); assert.equal(v.items[0].kind, 'borrow'); assert.equal(v.step, 3);
  assert.equal(sync.status().pending, 0);
  const loan = db.t.Loans.find(l => l.copy_id === c.copy_id && l.returned_at === '');
  assert.ok(loan); assert.match(loan.loan_id, /^dev1-/); assert.equal(loan.due_date, '2026-10-16'); assert.equal(loan.member_id, m.member_id);
  engine.finishSession({}); await scan(c.copy_id);                 // สแกนเล่มเดียว = คืน
  assert.equal(engine.view().items[0].kind, 'return');
  assert.equal(db.t.Copies.find(x => x.copy_id === c.copy_id).status, 'พร้อมยืม');
  assert.equal(db.t.Loans.find(l => l.loan_id === loan.loan_id).status, 'คืนแล้ว');
});

test('นโยบาย: ยืมครบโควตา, เล่มส่งซ่อม, หนังสืออ้างอิง, ระงับสิทธิ์, สแกนหนังสือก่อนบัตร, รหัสโรงเรียนอื่น', async () => {
  const { db, sync, scan, engine } = rig();
  await sync.pull();
  const msg = () => engine.view().message;
  const k = student(db, 'อ.1') || student(db, 'ป.1');
  await scan(k.member_id);
  const quota = Number(db.t.Settings.find(s => s.key === (k.class_level.startsWith('อ.') ? 'loan_max_items_kindergarten' : 'loan_max_items_p1_3')).value);
  const free = db.t.Copies.filter(c => c.status === 'พร้อมยืม' && !db.t.Loans.some(l => l.copy_id === c.copy_id && l.returned_at === '') && db.t.Books.find(b => b.book_id === c.book_id).dewey_class !== 'อ');
  for (let i = 0; i < quota; i++) { await scan(free[i].copy_id); assert.equal(msg().kind, 'ok'); }
  const before = db.t.Loans.length;
  await scan(free[quota].copy_id);
  assert.match(msg().text, /ยืมครบ/); assert.equal(db.t.Loans.length, before, 'ไม่ส่งอะไรหลังบ้านเมื่อผิดนโยบาย');

  const repair = db.t.Copies.find(c => c.status === 'ซ่อม');
  const m2 = student(db, 'ป.4'); await scan(m2.member_id); await scan(repair.copy_id);
  assert.match(msg().text, /ซ่อม/);
  const ref = db.t.Copies.find(c => db.t.Books.find(b => b.book_id === c.book_id).dewey_class === 'อ' && c.status === 'พร้อมยืม');
  if (ref) { await scan(ref.copy_id); assert.match(msg().text, /อ้างอิง/); }

  engine.finishSession({});
  await scan(free[quota].copy_id);                                   // ไม่ได้สแกนบัตร และเล่มยังไม่ถูกยืม
  assert.match(msg().text, /สแกนบัตรนักเรียนก่อน/);
  await scan(barcodeGenerate('B', 'XYZ', 2569, 5));
  assert.match(msg().text, /ไม่ใช่ของโรงเรียนนี้/);
  await scan('BGHT69999996');
  assert.match(msg().text, /อ่านรหัสไม่ได้|ไม่พบ/);
  const sus = db.t.Members.find(m => m.status !== 'ปกติ');
  if (sus) { await scan(sus.member_id); assert.match(msg().text, /ระงับ/); await scan(free[quota + 1].copy_id); assert.match(msg().text, /ระงับ/); }
});

test('เกินกำหนด: ระงับยืมเล่มใหม่จนกว่าจะคืน และคืนช้านับวันถูก', async () => {
  const { db, sync, scan, engine } = rig();
  db.t.Members.find(m => m.member_id === 'MGHT69000094').status = 'ปกติ'; // ให้สมาชิกที่เกินกำหนดไม่ถูกระงับ เพื่อทดสอบกฎเกินกำหนดล้วน ๆ
  await sync.pull();
  const late = db.t.Loans.find(l => l.status === 'เกินกำหนด' || (l.returned_at === '' && l.due_date < '2026-10-02'));
  assert.ok(late);
  await scan(late.member_id);
  assert.match(engine.view().message.text, /เกินกำหนด/);
  await scan(freeCopy(db).copy_id);
  assert.match(engine.view().message.text, /เกินกำหนด/);
  await scan(late.copy_id);
  assert.equal(engine.view().items[0].kind, 'return');
  assert.ok(engine.view().items[0].lateDays > 0);
  await scan(freeCopy(db).copy_id);
  assert.equal(engine.view().message.kind, 'ok', 'คืนเล่มเกินกำหนดแล้ว ยืมต่อได้');
});

test('ต่ออายุ: เลื่อนกำหนดเป็นวันนี้+วันยืม, ตามจำนวนครั้งของกลุ่ม, ส่งถึงหลังบ้าน', async () => {
  const { db, engine, sync, scan } = rig();
  await sync.pull();
  const m = student(db, 'ป.4'), c = freeCopy(db);              // ป.4–6: 14 วัน ต่อได้ 1 ครั้ง
  await scan(m.member_id); await scan(c.copy_id);
  engine.finishSession();
  const mine = () => engine.view().member.loans.find(l => db.t.Loans.some(x => x.loan_id === l.loan_id && x.copy_id === c.copy_id));

  await scan(m.member_id);
  assert.equal(mine().canRenew, false, 'เพิ่งยืมวันนี้ ต่อแล้วกำหนดไม่เลื่อน');
  assert.match(mine().renewWhy, /ยังไม่ต้องต่อ/);
  assert.deepEqual(engine.renew(mine().loan_id), []);
  engine.finishSession();

  try {
    clock = new Date(NOW.getTime() + 5 * 86400000);              // 5 วันต่อมา
    await scan(m.member_id);
    assert.equal(mine().canRenew, true); assert.equal(mine().renewLeft, 1);
    const loanId = mine().loan_id;
    await sync.enqueue(engine.renew(loanId));
    assert.equal(engine.view().message.kind, 'ok');
    assert.equal(engine.view().items[0].kind, 'renew');
    const row = db.t.Loans.find(l => l.loan_id === loanId);
    assert.equal(String(row.due_date).slice(0, 10), '2026-10-21', '7 ต.ค. + 14 วัน');
    assert.equal(Number(row.renew_count), 1);
    assert.equal(mine().canRenew, false); assert.match(mine().renewWhy, /ครบ 1 ครั้ง/);

    // คำตอบหายแล้วคิวส่งซ้ำ → ไม่นับครั้งเพิ่ม
    await sync.enqueue([{ type: 'renew', loan_id: loanId, due_date: '2026-10-21', device: 'dev1' }]);
    assert.equal(Number(db.t.Loans.find(l => l.loan_id === loanId).renew_count), 1);
    assert.equal(sync.status().failed.length, 0);
  } finally { clock = NOW; }
});

test('ต่ออายุไม่ได้: เล่มเกินกำหนด, ไม่ใช่ผู้ยืม, ยังไม่สแกนบัตร', async () => {
  const { db, engine, sync, scan } = rig();
  await sync.pull();
  const late = db.t.Loans.find(l => l.returned_at === '' && String(l.due_date).slice(0, 10) === '2026-10-06');
  assert.equal(db.t.Members.find(m => m.member_id === late.member_id).status, 'ปกติ');
  try {
    clock = new Date('2026-10-10T03:00:00Z');                    // เลยกำหนด 6 ต.ค. มาแล้ว
    assert.deepEqual(engine.renew(late.loan_id), [], 'ยังไม่สแกนบัตร');
    await scan(late.member_id);
    const v = engine.view().member.loans.find(l => l.loan_id === late.loan_id);
    assert.equal(v.canRenew, false); assert.match(v.renewWhy, /เกินกำหนด/);
    assert.deepEqual(engine.renew(late.loan_id), []);
    const other = db.t.Loans.find(l => l.returned_at === '' && l.member_id !== late.member_id);
    assert.deepEqual(engine.renew(other.loan_id), [], 'เล่มของคนอื่น');
    assert.equal(engine.view().message.kind, 'bad');
  } finally { clock = NOW; }
});

test('ออฟไลน์: ยืม/คืนเก็บในคิว ต่อเน็ตแล้วส่งครบตามลำดับ ไม่ซ้ำ', async () => {
  const { db, net, sync, scan, engine } = rig();
  await sync.pull();
  net.up = false;
  const m = student(db, 'ป.4'), c1 = freeCopy(db);
  await scan(m.member_id); await scan(c1.copy_id);
  assert.equal(engine.view().message.kind, 'ok', 'ทำงานต่อได้ตอนออฟไลน์');
  const out = db.t.Loans.find(l => l.returned_at === '' && l.due_date >= '2026-10-02');
  await scan(out.copy_id);                                            // คืนอีกเล่มระหว่างออฟไลน์
  assert.equal(sync.status().pending, 2); assert.equal(sync.status().online, false);
  assert.equal(db.t.Loans.some(l => l.copy_id === c1.copy_id), false, 'ยังไม่ถึงหลังบ้าน');
  net.up = true; await sync.tick();
  assert.equal(sync.status().pending, 0); assert.equal(sync.status().online, true);
  assert.equal(db.t.Loans.filter(l => l.copy_id === c1.copy_id).length, 1);
  assert.equal(db.t.Copies.find(c => c.copy_id === out.copy_id).status, 'พร้อมยืม');
});

test('ส่งซ้ำกลางทาง (คำตอบหาย) ไม่ทำให้เกิดรายการยืมซ้ำ', async () => {
  const { db, net, sync, scan } = rig();
  await sync.pull();
  const m = student(db, 'ป.4'), c = freeCopy(db);
  await scan(m.member_id);
  // จำลอง: เซิร์ฟเวอร์บันทึกแล้ว แต่คำตอบไม่ถึงเครื่อง
  await scan(c.copy_id);
  assert.equal(db.t.Loans.filter(l => l.copy_id === c.copy_id).length, 1);
  const op = { type: 'borrow', loan_id: db.t.Loans.find(l => l.copy_id === c.copy_id && l.returned_at === '').loan_id, copy_id: c.copy_id, member_id: m.member_id, due_date: '2026-10-16', borrowed_at: '2026-10-02T10:00:00+07:00', device: 'dev1' };
  await sync.enqueue([op]);
  assert.equal(db.t.Loans.filter(l => l.copy_id === c.copy_id).length, 1);
  assert.equal(sync.status().failed.length, 0);
});

test('ชนกันข้ามเครื่อง: เครื่องอื่นยืมเล่มเดียวกันก่อน → รายการเข้ารายการที่ส่งไม่ผ่าน ไม่ค้างคิว', async () => {
  const { db, net, sync, scan } = rig();
  await sync.pull();
  net.up = false;
  const m = student(db, 'ป.4'), c = freeCopy(db), other = student(db, 'ป.5', true);
  await scan(m.member_id); await scan(c.copy_id);
  // ระหว่างที่เครื่องนี้ออฟไลน์ เครื่องอื่นยืมเล่มเดียวกันไปแล้ว
  apiHandle({ key: KEY, action: 'borrow', copy_id: c.copy_id, member_id: other.member_id, due_date: '2026-10-16', loan_id: 'dev2-1' }, { db, now: clock });
  net.up = true; await sync.tick();
  const st = sync.status();
  assert.equal(st.pending, 0);
  assert.equal(st.failed.length, 1); assert.equal(st.failed[0].code, 'COPY_ALREADY_LOANED');
  assert.equal(db.t.Loans.filter(l => l.copy_id === c.copy_id && l.returned_at === '').length, 1);
  await sync.dismissFailed(); assert.equal(sync.status().failed.length, 0);
});

test('รหัสเชื่อมต่อผิด: คิวไม่หาย แจ้ง authError และส่งต่อได้เมื่อแก้รหัส', async () => {
  const db = memoryDb(NOW);
  let key = 'wrong';
  const api = { call: req => Promise.resolve(apiHandle({ key, ...req }, { db, now: clock })) };
  let n = 0;
  const engine = core.createEngine({ now: () => clock, newLoanId: () => 'd-' + (++n), device: 'd' });
  const sync = core.createSync({ api, store: core.memoryStore(), engine, now: () => clock });
  await sync.pull();
  assert.equal(sync.status().authError, true);
  engine.setData(JSON.parse(JSON.stringify(apiHandle({ key: KEY, action: 'sync' }, { db, now: clock }).data)));
  const m = student(db, 'ป.4'), c = freeCopy(db);
  await sync.enqueue(engine.scan(m.member_id)); await sync.enqueue(engine.scan(c.copy_id));
  assert.equal(sync.status().pending, 1); assert.equal(sync.status().failed.length, 0);
  key = KEY; await sync.tick();
  assert.equal(sync.status().pending, 0); assert.equal(sync.status().authError, false);
});

test('คิวและสำเนาถูกเก็บลง store จริง และโหลดกลับได้', async () => {
  const db = memoryDb(NOW), store = core.memoryStore();
  let up = true;
  const api = { call: req => up ? Promise.resolve(JSON.parse(JSON.stringify(apiHandle({ key: KEY, ...req }, { db, now: clock })))) : Promise.resolve({ ok: false, network: true }) };
  const mk = () => {
    let n = 0;
    const engine = core.createEngine({ now: () => clock, newLoanId: () => 'x-' + Date.now() + (++n), device: 'x' });
    return { engine, sync: core.createSync({ api, store, engine, now: () => clock }) };
  };
  const a = mk(); await a.sync.pull(); up = false;
  const m = student(db, 'ป.4'), c = freeCopy(db);
  await a.sync.enqueue(a.engine.scan(m.member_id)); await a.sync.enqueue(a.engine.scan(c.copy_id));
  const b = mk(); await b.sync.load();                                // เครื่องเปิดใหม่
  assert.equal(b.sync.status().pending, 1);
  assert.equal(b.engine.view().hasData, true, 'มีข้อมูลให้ทำงานต่อได้แม้ยังออฟไลน์');
  up = true; await b.sync.tick();
  assert.equal(db.t.Loans.filter(l => l.copy_id === c.copy_id && l.returned_at === '').length, 1);
});

test('ตัวเรียก Web App: ส่ง text/plain พร้อมรหัส, เน็ตหลุด/ได้ HTML = network (ไม่ throw)', async () => {
  let seen;
  const good = core.createApiClient({ url: 'u', key: 'k', fetch: async (url, o) => { seen = o; return { text: async () => '{"ok":true,"api_version":1,"data":{}}' }; } });
  assert.equal((await good.call({ action: 'ping' })).ok, true);
  assert.equal(seen.headers['Content-Type'], 'text/plain;charset=utf-8');
  assert.deepEqual(JSON.parse(seen.body), { key: 'k', action: 'ping' });
  const down = core.createApiClient({ url: 'u', key: 'k', fetch: async () => { throw new TypeError('Failed to fetch'); } });
  assert.deepEqual(await down.call({ action: 'sync' }), { ok: false, network: true });
  const html = core.createApiClient({ url: 'u', key: 'k', fetch: async () => ({ text: async () => '<html>Error 411</html>' }) });
  assert.equal((await html.call({ action: 'sync' })).network, true);
});

test('รุ่นหลังบ้าน: จำจากคำตอบ sync, หลังบ้านเก่าที่ไม่ตอบเลขรุ่น = 1', async () => {
  const { sync } = rig();
  await sync.pull();
  const bundle = require('../scripts/build-backend-bundle.js');
  assert.equal(sync.status().backendBuild, bundle.backendBuild(bundle.readSrc()));
  const db = memoryDb(NOW);
  const old = { call: req => { const r = apiHandle({ key: KEY, ...req }, { db, now: clock }); delete r.backend_build; return Promise.resolve(r); } };
  const engine = core.createEngine({ now: () => clock, newLoanId: () => 'x', device: 'd' });
  const s2 = core.createSync({ api: old, store: core.memoryStore(), engine, now: () => clock });
  await s2.pull();
  assert.equal(s2.status().backendBuild, 1);
});

/* ---------- อัปเดตหลังบ้านผ่าน Apps Script API ---------- */

const DEP = 'AKfycbTEST_dep';
const bundleOf = (build, extra = '') => ({ build, files: [
  { name: 'Api.gs', source: 'var BACKEND_BUILD = ' + build + ';' + extra },
  { name: 'appsscript.json', source: JSON.stringify({ timeZone: 'Asia/Bangkok', oauthScopes: ['a'] }) }
] });
// Apps Script API ปลอม: เก็บโค้ดปัจจุบัน (head) เวอร์ชัน และ deployment แล้วจดทุกคำสั่งที่เขียน
function fakeScript(liveBundle, { deps } = {}) {
  const files = core.toApiFiles(liveBundle);
  const s = { head: files, versions: { 8: files }, deps: deps || [{ deploymentId: DEP, deploymentConfig: { versionNumber: 8, description: 'ห้องสมุด' }, entryPoints: [{ entryPointType: 'WEB_APP' }] }], writes: [] };
  s.call = async (method, path, body) => {
    if (method !== 'GET') s.writes.push(method + ' ' + path);
    if (method === 'GET' && path === '/content') return { files: s.head };
    if (method === 'GET' && path === '/deployments') return { deployments: s.deps };
    const v = /versionNumber=(\d+)/.exec(path);
    if (method === 'GET' && v) return { files: s.versions[v[1]] };
    if (method === 'PUT' && path === '/content') { s.head = body.files; return {}; }
    if (method === 'POST' && path === '/versions') { const n = Math.max(...Object.keys(s.versions)) + 1; s.versions[n] = s.head; return { versionNumber: n }; }
    if (method === 'PUT' && path.startsWith('/deployments/')) { s.deps.find(d => d.deploymentId === path.slice(13)).deploymentConfig = body.deploymentConfig; return {}; }
    throw new Error('ไม่รู้จัก ' + method + ' ' + path);
  };
  return s;
}
const run = (s, bundle) => core.updateBackend({ call: s.call, scriptId: 'sid', deploymentId: DEP, bundle });

test('อัปเดตหลังบ้าน: เขียนโค้ด สร้างเวอร์ชัน แล้วเลื่อน Web App ตัวเดิม (ลิงก์ /exec ไม่เปลี่ยน)', async () => {
  const s = fakeScript(bundleOf(1));
  const r = await run(s, bundleOf(3));
  assert.deepEqual(r, { status: 'updated', version: 9 });
  assert.deepEqual(s.writes, ['PUT /content', 'POST /versions', 'PUT /deployments/' + DEP]);
  assert.equal(s.deps[0].deploymentConfig.versionNumber, 9);
  assert.equal(s.deps[0].deploymentConfig.description, 'ห้องสมุด');
  assert.match(s.versions[9].find(f => f.name === 'Api').source, /BACKEND_BUILD = 3/);
  const again = await run(s, bundleOf(3));
  assert.deepEqual(again, { status: 'current', version: 9 }, 'กดซ้ำไม่สร้างเวอร์ชันใหม่');
  assert.equal(s.writes.length, 3);
});

test('อัปเดตหลังบ้าน: บันทึกโค้ดไว้แล้วแต่ยังไม่ได้ทำให้ใช้งานได้ ก็เลื่อน Web App ต่อให้', async () => {
  const s = fakeScript(bundleOf(1));
  s.head = core.toApiFiles(bundleOf(3, '  \r\n'));   // ช่องว่างท้ายบรรทัด/CRLF ไม่นับว่าต่าง
  await run(s, bundleOf(3));
  assert.deepEqual(s.writes, ['POST /versions', 'PUT /deployments/' + DEP]);
});

test('อัปเดตหลังบ้าน: ไม่เขียนอะไรถ้าสคริปต์ไม่ใช่ของห้องสมุดนี้ หรือรุ่นใหม่ขอสิทธิ์เพิ่ม', async () => {
  const other = fakeScript(bundleOf(1), { deps: [{ deploymentId: 'AKfycbOTHER', deploymentConfig: { versionNumber: 2 } }] });
  await assert.rejects(run(other, bundleOf(3)), e => e.code === 'WRONG_SCRIPT');
  assert.deepEqual(other.writes, []);
  const s = fakeScript(bundleOf(1));
  const more = bundleOf(3); more.files[1] = { name: 'appsscript.json', source: JSON.stringify({ oauthScopes: ['a', 'b'] }) };
  await assert.rejects(run(s, more), e => e.code === 'NEW_SCOPES');
  assert.deepEqual(s.writes, []);
});

test('อัปเดตหลังบ้าน: หารหัสจากลิงก์ Web App และลิงก์หน้า Apps Script', () => {
  assert.equal(core.deploymentIdOf('https://script.google.com/macros/s/AKfycbX_y-1/exec'), 'AKfycbX_y-1');
  assert.equal(core.deploymentIdOf('https://example.com/'), '');
  const id = '10aOi22Jev7xpD7Qs2tw3FcJEUCMds';
  assert.equal(core.scriptIdOf('https://script.google.com/u/0/home/projects/' + id + '/edit'), id);
  assert.equal(core.scriptIdOf('  ' + id + ' '), id);
  assert.equal(core.scriptIdOf('https://docs.google.com/spreadsheets/d/abc/edit'), '');
});

test('sync จำรหัสสคริปต์จากหลังบ้านรุ่น 3 ขึ้นไป', async () => {
  const db = memoryDb(NOW);
  const api = { call: req => Promise.resolve(apiHandle({ key: KEY, ...req }, { db, now: clock, scriptId: 'sid-123' })) };
  const engine = core.createEngine({ now: () => clock, newLoanId: () => 'x', device: 'd' });
  const s = core.createSync({ api, store: core.memoryStore(), engine, now: () => clock });
  await s.pull();
  assert.equal(s.status().scriptId, 'sid-123');
});

test('บัตรเดิมของโรงเรียน: สแกน QR ที่ตรงกับช่องรหัสนักเรียน', () => {
  const db = memoryDb(NOW);
  const snap = JSON.parse(JSON.stringify(apiHandle({ key: KEY, action: 'sync' }, { db, now: clock }).data));
  const [kid, kid2, teacher, other] = snap.members;
  kid.student_code = 'STD_28439';
  kid2.student_code = 28440;          // ชีตเก็บเป็นตัวเลข
  teacher.student_code = '7010';
  other.student_code = 'STD_7010';    // ตัวเลขซ้ำกับครู แต่รหัสเต็มไม่ซ้ำ
  const engine = core.createEngine({ now: () => clock, newLoanId: () => 'x', device: 'd' });
  engine.setData(snap);
  const who = raw => { engine.scan(raw); const m = engine.view().member; return m && m.id; };

  assert.equal(who('STD_28439'), kid.member_id, 'ตรงทั้งรหัส');
  assert.equal(who('std-28439\r\n'), kid.member_id, 'ไม่สนตัวพิมพ์ ตัวคั่น และขึ้นบรรทัดใหม่');
  assert.equal(who('หะก๘/คภ-ต'), kid.member_id, 'เครื่องสแกนเปิดแป้นไทยค้าง');
  assert.equal(who('STD_28440'), kid2.member_id, 'ช่องรหัสเก็บแค่ตัวเลข');
  assert.equal(who('STF_7010'), teacher.member_id, 'ตัวเลขตรงคนเดียว');
  assert.equal(who('STD_7010'), other.member_id, 'รหัสเต็มมาก่อนตัวเลข');

  engine.scan('STD_99999');
  assert.equal(engine.view().message.text, 'อ่านรหัสไม่ได้');
  other.student_code = '7010'; engine.setData(snap);
  engine.scan('STF_7010');
  assert.equal(engine.view().message.text, 'รหัสนี้ตรงกับสมาชิกหลายคน');
});

test('นักเรียนมัธยมใช้กติกาการยืมกลุ่มเดียวกับ ป.4-6', () => {
  assert.equal(core.groupOf({ member_type: 'นักเรียน', class_level: 'ม.1' }), 'p4_6');
  assert.equal(core.groupOf({ member_type: 'นักเรียน', class_level: 'ป.2' }), 'p1_3');
});
