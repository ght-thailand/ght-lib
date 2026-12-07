const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../app/settings.js');
const defaults = require('../schema/settings-defaults.json');

const current = () => Object.fromEntries(defaults.map(d => [d.key, d.value]));
const formOf = c => Object.fromEntries(S.FIELDS.filter(f => f.key in c).map(f => [f.key, c[f.key]]));

test('ทุกช่องที่แก้ได้มีอยู่ในค่าเริ่มต้นของ Sheet และไม่ใช่ค่าที่ระบบใช้เอง', () => {
  const keys = defaults.map(d => d.key);
  S.FIELDS.forEach(f => assert.ok(keys.includes(f.key), f.key));
  ['schema_version', 'api_version', 'sample_data'].forEach(k => assert.ok(!S.FIELDS.some(f => f.key === k), k));
});

test('ค่าเดิมทั้งหมดผ่านการตรวจ และไม่มีอะไรเปลี่ยน', () => {
  const c = current(), d = S.diff(c, formOf(c));
  assert.deepEqual(d.errors, {});
  assert.deepEqual(d.changes, []);
});

test('แก้ค่า: เฉพาะที่เปลี่ยนถูกส่ง สีเป็นตัวพิมพ์ใหญ่ และค่าจริง/เท็จเป็นสตริง', () => {
  const c = current(), f = formOf(c);
  f.school_name = ' โรงเรียนบ้านทดสอบ '; f.loan_days_p4_6 = '21'; f.color_500 = '#00ff00'; f.suspend_when_overdue = 'false';
  const d = S.diff(c, f);
  assert.deepEqual(d.errors, {});
  assert.deepEqual(d.changes.sort((a, b) => a.key.localeCompare(b.key)), [
    { key: 'color_500', value: '#00FF00' }, { key: 'loan_days_p4_6', value: '21' },
    { key: 'school_name', value: 'โรงเรียนบ้านทดสอบ' }, { key: 'suspend_when_overdue', value: 'false' }]);
});

test('ค่าที่ไม่ถูกต้องถูกปฏิเสธ', () => {
  const c = current(), f = formOf(c);
  f.school_name = ''; f.loan_days_p4_6 = '0'; f.loan_max_items_staff = '1.5'; f.color_400 = 'red'; f.school_logo_url = 'javascript:alert(1)'; f.fine_per_day = '-1';
  const d = S.diff(c, f);
  assert.deepEqual(Object.keys(d.errors).sort(), ['color_400', 'fine_per_day', 'loan_days_p4_6', 'loan_max_items_staff', 'school_logo_url', 'school_name']);
  assert.deepEqual(d.changes, []);
});

test('ล้างลิงก์โลโก้และที่อยู่ได้ (ว่างได้) แต่รหัสโรงเรียนแก้ไม่ได้เมื่อออกบาร์โค้ดแล้ว (หรือไม่ระบุ)', () => {
  const c = current(); c.school_logo_url = 'https://example.org/a.png'; c.school_address = 'x';
  const f = formOf(c); f.school_logo_url = ''; f.school_address = ''; f.school_code = 'ZZZ';
  for (const opts of [undefined, { codesIssued: true }]) {
    const d = S.diff(c, f, opts);
    assert.deepEqual(d.errors, {});
    assert.deepEqual(d.changes.map(x => x.key).sort(), ['school_address', 'school_logo_url']);
  }
});

test('รหัสโรงเรียน: ยังไม่มีบาร์โค้ด แก้ได้ เป็นตัวพิมพ์ใหญ่ และต้องเป็น A-Z 3 ตัว', () => {
  const c = current(), f = formOf(c), open = { codesIssued: false };
  f.school_code = ' abc ';
  assert.deepEqual(S.diff(c, f, open).changes, [{ key: 'school_code', value: 'ABC' }]);
  for (const bad of ['AB', 'ABCD', 'A1C', 'กขค', '']) {
    f.school_code = bad;
    assert.ok(S.diff(c, f, open).errors.school_code, bad);
  }
  assert.equal(S.codesIssued({ copies: [], members: [] }), false);
  assert.equal(S.codesIssued({ copies: [{}], members: [] }), true);
  assert.equal(S.codesIssued({ copies: [], members: [{}] }), true);
});

test('โลโก้: รับรูปที่อัปโหลด (data URL png/jpeg/webp ไม่เกินขนาด) หรือลิงก์ https เท่านั้น', () => {
  const f = S.FIELDS.find(x => x.key === 'school_logo_url');
  assert.ok(S.check(f, 'data:image/png;base64,iVBORw0KGgo=').ok);
  assert.ok(S.check(f, 'https://example.org/logo.png').ok);
  assert.ok(S.check(f, '').ok);
  for (const bad of ['data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+', 'http://example.org/a.png', 'javascript:alert(1)', 'data:image/png;base64,' + 'A'.repeat(S.LOGO_MAX)])
    assert.equal(S.check(f, bad).ok, false, bad.slice(0, 40));
});

test('สีเว็บไซต์: สีสำเร็จรูปทุกสีผ่าน สีอ่อนเกินถูกปฏิเสธ และค่าที่ใช้จริงถอยกลับเป็นสีเดิม', () => {
  const f = S.FIELDS.find(x => x.key === 'theme_color');
  S.THEMES.forEach(t => assert.ok(S.check(f, t[0]).ok, t[0]));
  for (const bad of ['#FFFF00', '#FFFFFF', '#80CBC4', 'teal', '']) assert.equal(S.check(f, bad).ok, false, bad);
  assert.equal(S.themeColor({}), '#0B6E6E');
  assert.equal(S.themeColor({ theme_color: '#ffff00' }), '#0B6E6E');
  assert.equal(S.themeColor({ theme_color: '#283593' }), '#283593');
});

test('สีเว็บไซต์ใน Sheet รุ่นเก่า (ยังไม่มีแถว theme_color): สีเดิมไม่ถือว่าเปลี่ยน เลือกสีใหม่จึงส่ง', () => {
  const c = current(); delete c.theme_color;
  const f = formOf(c); f.theme_color = '#0b6e6e';
  assert.deepEqual(S.diff(c, f).changes, []);
  f.theme_color = '#283593';
  assert.deepEqual(S.diff(c, f).changes, [{ key: 'theme_color', value: '#283593' }]);
});
