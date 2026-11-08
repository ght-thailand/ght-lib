/* GHTSettings — ช่องตั้งค่าที่แก้ได้จากหน้าแอป + ตรวจค่า + หาค่าที่เปลี่ยน (ไม่มีส่วนที่ต้องต่อเน็ต) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GHTSettings = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  var GROUPS = [
    { id: 'school', title: 'ข้อมูลโรงเรียน' },
    { id: 'loan', title: 'กติกาการยืม' },
    { id: 'misc', title: 'ค่าปรับและการทำงาน' },
    { id: 'color', title: 'สีแถบหมวดหนังสือ' }
  ];

  var F = [
    { key: 'school_name', group: 'school', label: 'ชื่อโรงเรียน', type: 'text', max: 100 },
    { key: 'school_address', group: 'school', label: 'ที่อยู่โรงเรียน', type: 'text', max: 200, optional: true },
    { key: 'school_logo_url', group: 'school', label: 'ลิงก์โลโก้ (https://… ใช้บนบัตรสมาชิก)', type: 'url', optional: true },
    { key: 'academic_year', group: 'school', label: 'ปีการศึกษา (พ.ศ.)', type: 'int', min: 2500, max: 2700 },
    // แก้ได้เฉพาะก่อนออกบาร์โค้ดใบแรก (ยังไม่มีตัวเล่ม/สมาชิกเลย) — หลังจากนั้นสติกเกอร์/บัตรที่ออกแล้วจะสแกนไม่ผ่าน
    { key: 'school_code', group: 'school', label: 'รหัสโรงเรียน 3 ตัวอักษร A-Z (ขึ้นต้นบาร์โค้ดทุกใบ)', type: 'code', lockWhenIssued: true }
  ];
  [['kindergarten', 'อนุบาล'], ['p1_3', 'ป.1-3'], ['p4_6', 'ป.4-6'], ['staff', 'ครูและบุคลากร']].forEach(function (g) {
    F.push({ key: 'loan_max_items_' + g[0], group: 'loan', label: g[1] + ': ยืมได้สูงสุด (เล่ม)', type: 'int', min: 0, max: 50, row: g[0], rowLabel: g[1] });
    F.push({ key: 'loan_days_' + g[0], group: 'loan', label: 'ยืมได้ (วัน)', type: 'int', min: 1, max: 365, row: g[0] });
    F.push({ key: 'renew_max_' + g[0], group: 'loan', label: 'ต่ออายุได้ (ครั้ง)', type: 'int', min: 0, max: 20, row: g[0] });
  });
  F.push(
    { key: 'fine_per_day', group: 'misc', label: 'ค่าปรับต่อวัน (บาท) — 0 = ไม่ปรับ ใช้ระงับสิทธิ์แทน', type: 'int', min: 0, max: 1000 },
    { key: 'suspend_when_overdue', group: 'misc', label: 'ระงับสิทธิ์ยืมเล่มใหม่เมื่อมีเล่มเกินกำหนด', type: 'bool' },
    { key: 'auto_confirm_seconds', group: 'misc', label: 'ยืนยันการยืมอัตโนมัติเมื่อไม่สแกนเพิ่มกี่วินาที', type: 'int', min: 1, max: 60 }
  );
  [['000', 'ความรู้ทั่วไป'], ['100', 'ปรัชญาและจิตวิทยา'], ['200', 'ศาสนา'], ['300', 'สังคมศาสตร์'], ['400', 'ภาษา'], ['500', 'วิทยาศาสตร์'],
    ['600', 'เทคโนโลยี'], ['700', 'ศิลปะและนันทนาการ'], ['800', 'วรรณคดี'], ['900', 'ประวัติศาสตร์และภูมิศาสตร์'],
    ['ด', 'หนังสือภาพเด็กเล็ก'], ['ย', 'หนังสือเยาวชน'], ['น', 'นวนิยาย'], ['รส', 'รวมเรื่องสั้น'], ['อ', 'หนังสืออ้างอิง (ห้ามยืมออก)']].forEach(function (c) {
    F.push({ key: 'color_' + c[0], group: 'color', label: c[0] + ' ' + c[1], type: 'color' });
  });

  /** ตรวจค่า → { ok:true, value:'…' } หรือ { ok:false, message } (value เป็นสตริงพร้อมส่งเข้า Sheet) */
  function check(f, raw) {
    var s = String(raw === undefined || raw === null ? '' : raw).trim();
    if (f.type === 'bool') return { ok: true, value: s === 'true' ? 'true' : 'false' };
    if (!s) return f.optional ? { ok: true, value: '' } : { ok: false, message: 'ต้องไม่ว่าง' };
    if (f.type === 'int') {
      if (!/^\d+$/.test(s)) return { ok: false, message: 'ต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป' };
      var n = Number(s);
      if (n < f.min || n > f.max) return { ok: false, message: 'ต้องอยู่ระหว่าง ' + f.min + ' ถึง ' + f.max };
      return { ok: true, value: String(n) };
    }
    if (f.type === 'color') return /^#[0-9a-fA-F]{6}$/.test(s) ? { ok: true, value: s.toUpperCase() } : { ok: false, message: 'สีต้องอยู่ในรูป #RRGGBB' };
    if (f.type === 'code') return /^[A-Za-z]{3}$/.test(s) ? { ok: true, value: s.toUpperCase() } : { ok: false, message: 'ต้องเป็นตัวอักษรภาษาอังกฤษ A-Z 3 ตัว' };
    if (f.type === 'url') return /^https:\/\/[^\s"'<>]+$/.test(s) ? { ok: true, value: s } : { ok: false, message: 'ลิงก์ต้องขึ้นต้นด้วย https:// และไม่มีช่องว่าง' };
    if (f.max && s.length > f.max) return { ok: false, message: 'ยาวเกิน ' + f.max + ' ตัวอักษร' };
    return { ok: true, value: s };
  }

  /** ออกบาร์โค้ดไปแล้วหรือยัง (มีตัวเล่มหรือสมาชิกอย่างน้อยหนึ่งรายการ) — data = engine.getData() */
  function codesIssued(data) { return !!((data.copies && data.copies.length) || (data.members && data.members.length)); }
  function isLocked(f, opts) { return !!f.locked || (!!f.lockWhenIssued && !(opts && opts.codesIssued === false)); }

  /**
   * เทียบค่าที่กรอก (form: key → ข้อความ) กับค่าปัจจุบัน (current: key → ข้อความ)
   * opts.codesIssued: false = ยังไม่มีบาร์โค้ด แก้รหัสโรงเรียนได้ (ไม่ระบุ = ถือว่าออกแล้ว ล็อกไว้ก่อน)
   * คืน { changes: [{key,value}], errors: {key: message} } — ข้ามช่องที่ล็อก และช่องที่ Sheet ไม่มี (ไม่มีให้แก้)
   */
  function diff(current, form, opts) {
    var changes = [], errors = {};
    F.forEach(function (f) {
      if (isLocked(f, opts) || !(f.key in form) || !(f.key in current)) return;
      var r = check(f, form[f.key]);
      if (!r.ok) { errors[f.key] = r.message; return; }
      var cur = f.type === 'color' ? String(current[f.key] || '').toUpperCase() : f.type === 'bool' ? (String(current[f.key]) === 'true' ? 'true' : 'false') : String(current[f.key] === undefined ? '' : current[f.key]);
      if (r.value !== cur) changes.push({ key: f.key, value: r.value });
    });
    return { changes: changes, errors: errors };
  }

  return { GROUPS: GROUPS, FIELDS: F, check: check, diff: diff, codesIssued: codesIssued, isLocked: isLocked };
});
