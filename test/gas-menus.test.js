// เทสต์ส่วนของเมนูใน Sheet ที่ไม่ต้องใช้ Google จริง: ลิงก์สำหรับเครื่อง + การเก็บข้อมูลสำรอง/ทริกเกอร์
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(file, globals = {}) {
  const ctx = vm.createContext({ ...globals });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'), ctx);
  return ctx;
}

test('URL เว็บแอปที่รับ: บัญชีทั่วไปและ Workspace ลงท้าย /exec เท่านั้น', () => {
  const { WEBAPP_URL_RE: re } = load('DeviceLink.js');
  assert.ok(re.test('https://script.google.com/macros/s/AKfycb_x-1/exec'));
  assert.ok(re.test('https://script.google.com/a/macros/school.ac.th/s/AKfycb_x-1/exec'));
  assert.ok(!re.test('https://script.google.com/macros/s/AKfycb_x-1/dev'));
  assert.ok(!re.test('https://script.google.com/macros/s/AKfycb/exec#k=x'));
  assert.ok(!re.test('http://script.google.com/macros/s/AKfycb/exec'));
});

test('กล่อง QR: ลิงก์อยู่ครบทั้งในช่องคัดลอกและใน QR และหนี HTML/</script> ได้', () => {
  const { deviceLinkHtml_ } = load('DeviceLink.js');
  const link = 'https://app.example.org/#u=https://script.google.com/macros/s/A/exec&k=abc123';
  const html = deviceLinkHtml_(link, 'https://app.example.org/', 'https://script.google.com/macros/s/A/exec');
  assert.ok(html.includes('readonly>' + link.replace(/&/g, '&amp;') + '</textarea>'));
  assert.ok(html.includes('q.addData(' + JSON.stringify(link) + ')'));
  const evil = deviceLinkHtml_('x</script><b>"', 'a', 'b');
  assert.ok(!evil.includes('x</script>'));
  assert.ok(!evil.includes('<b>"'));
});

function fakeFile(name, created) {
  return { name, created, trashed: false, getName() { return this.name; }, getDateCreated() { return this.created; }, setTrashed(v) { this.trashed = v; } };
}

test('สำรองข้อมูล: เก็บ 12 ชุดล่าสุด ย้ายที่เก่ากว่าไปถังขยะ ไม่แตะไฟล์อื่นในโฟลเดอร์', () => {
  const { pruneBackups_, BACKUP_PREFIX, BACKUP_KEEP } = load('Backup.js', { MimeType: { GOOGLE_SHEETS: 'sheet' } });
  const backups = Array.from({ length: 15 }, (_, i) => fakeFile(BACKUP_PREFIX + i, new Date(2026, 0, 1 + i * 7)));
  const other = fakeFile('บันทึกของครู', new Date(2020, 0, 1));
  const all = [...backups, other].sort(() => Math.random() - 0.5);
  const folder = { getFilesByType() { let i = 0; return { hasNext: () => i < all.length, next: () => all[i++] }; } };
  const r = pruneBackups_(folder);
  assert.deepEqual({ ...r }, { kept: BACKUP_KEEP, trashed: 3 }); // r มาจาก vm อีก realm
  assert.deepEqual(backups.filter(f => f.trashed).map(f => f.name), [0, 1, 2].map(i => BACKUP_PREFIX + i), 'ทิ้งชุดที่เก่าที่สุด');
  assert.equal(other.trashed, false);
});

test('ทริกเกอร์สำรองรายสัปดาห์: เรียกกี่ครั้งก็มีตัวเดียว และซ่อมกรณีมีซ้อน', () => {
  let triggers = [];
  const mk = h => ({ getHandlerFunction: () => h });
  const ScriptApp = {
    WeekDay: { SUNDAY: 'SUN' },
    getProjectTriggers: () => triggers.slice(),
    deleteTrigger: t => { triggers = triggers.filter(x => x !== t); },
    newTrigger: h => ({ timeBased: () => ({ onWeekDay: () => ({ atHour: () => ({ create: () => triggers.push(mk(h)) }) }) }) })
  };
  const { ensureBackupTrigger_, BACKUP_HANDLER } = load('Backup.js', { ScriptApp });
  const other = mk('somethingElse'); triggers.push(other);
  assert.equal(ensureBackupTrigger_().created, true);
  assert.equal(ensureBackupTrigger_().created, false);
  triggers.push(mk(BACKUP_HANDLER)); // ซ้อนกันสองตัว
  assert.equal(ensureBackupTrigger_().created, true);
  assert.equal(triggers.filter(t => t.getHandlerFunction() === BACKUP_HANDLER).length, 1);
  assert.ok(triggers.includes(other), 'ไม่ลบทริกเกอร์อื่น');
});
