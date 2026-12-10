/* GHTSettings — ช่องตั้งค่าที่แก้ได้จากหน้าแอป + ตรวจค่า + หาค่าที่เปลี่ยน (ไม่มีส่วนที่ต้องต่อเน็ต) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GHTSettings = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  var GROUPS = [
    { id: 'school', title: 'ข้อมูลโรงเรียน' },
    { id: 'look', title: 'สีของเว็บไซต์' },
    { id: 'loan', title: 'กติกาการยืม' },
    { id: 'misc', title: 'ค่าปรับและการทำงาน' },
    { id: 'color', title: 'สีแถบหมวดหนังสือ' }
  ];

  var F = [
    { key: 'school_name', group: 'school', label: 'ชื่อโรงเรียน', type: 'text', max: 100 },
    { key: 'school_address', group: 'school', label: 'ที่อยู่โรงเรียน', type: 'text', max: 200, optional: true },
    { key: 'school_logo_url', group: 'school', label: 'โลโก้โรงเรียน (แสดงที่หัวเว็บต่อจากโลโก้มูลนิธิ และบนบัตรสมาชิก)', type: 'image', optional: true },
    { key: 'academic_year', group: 'school', label: 'ปีการศึกษา (พ.ศ.)', type: 'int', min: 2500, max: 2700 },
    // แก้ได้เฉพาะก่อนออกบาร์โค้ดใบแรก (ยังไม่มีตัวเล่ม/สมาชิกเลย) — หลังจากนั้นสติกเกอร์/บัตรที่ออกแล้วจะสแกนไม่ผ่าน
    { key: 'school_code', group: 'school', label: 'รหัสโรงเรียน 3 ตัวอักษร A-Z (ขึ้นต้นบาร์โค้ดทุกใบ)', type: 'code', lockWhenIssued: true }
  ];
  [['kindergarten', 'อนุบาล'], ['p1_3', 'ป.1-3'], ['p4_6', 'ป.4-6 และมัธยม'], ['staff', 'ครูและบุคลากร']].forEach(function (g) {
    F.push({ key: 'loan_max_items_' + g[0], group: 'loan', label: g[1] + ': ยืมได้สูงสุด (เล่ม)', type: 'int', min: 0, max: 50, row: g[0], rowLabel: g[1] });
    F.push({ key: 'loan_days_' + g[0], group: 'loan', label: 'ยืมได้ (วัน)', type: 'int', min: 1, max: 365, row: g[0] });
    F.push({ key: 'renew_max_' + g[0], group: 'loan', label: 'ต่ออายุได้ (ครั้ง)', type: 'int', min: 0, max: 20, row: g[0] });
  });
  // creatable: Sheet ที่ติดตั้งก่อนมีค่านี้จะไม่มีแถว — หลังบ้านรุ่นใหม่สร้างแถวให้เองตอนบันทึกครั้งแรก
  F.push({ key: 'theme_color', group: 'look', label: 'สีหลัก (หัวเว็บ ปุ่ม แถบเมนู)', type: 'theme', creatable: true, fallback: '#0B6E6E' });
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

  // สีที่เลือกได้ทันที — ทุกสีเข้มพอให้ตัวหนังสือสีขาวบนหัวเว็บอ่านง่าย
  var THEMES = [['#0B6E6E', 'เขียวหัวเป็ด'], ['#1A5FB4', 'น้ำเงิน'], ['#283593', 'กรมท่า'], ['#2E7D32', 'เขียว'], ['#6A1B9A', 'ม่วง'],
    ['#AD1457', 'ชมพูเข้ม'], ['#B3261E', 'แดง'], ['#BF360C', 'ส้มอิฐ'], ['#5D4037', 'น้ำตาล'], ['#37474F', 'เทาเข้ม']];

  /** อัตราส่วนความต่างของสีกับสีขาว (WCAG) — ต้อง ≥ 4.5 ตัวหนังสือสีขาวบนสีนี้จึงอ่านง่าย */
  function contrastWithWhite(hex) {
    var l = [1, 3, 5].map(function (i) {
      var c = parseInt(hex.substr(i, 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 1.05 / (0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2] + 0.05);
  }
  /** สีหลักที่ใช้ได้จริงจาก settings — ไม่มีค่า/ค่าเสีย/สีอ่อนเกิน → สีเดิมของระบบ */
  function themeColor(settings) {
    var r = check(F.filter(function (f) { return f.key === 'theme_color'; })[0], settings && settings.theme_color);
    return r.ok && r.value ? r.value : '#0B6E6E';
  }
  var LOGO_MAX = 48000; // ช่องใน Google Sheet เก็บได้ 50,000 ตัวอักษร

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
    if (f.type === 'theme') {
      if (!/^#[0-9a-fA-F]{6}$/.test(s)) return { ok: false, message: 'สีต้องอยู่ในรูป #RRGGBB' };
      return contrastWithWhite(s) >= 4.5 ? { ok: true, value: s.toUpperCase() } : { ok: false, message: 'สีนี้อ่อนเกินไป ตัวหนังสือสีขาวบนหัวเว็บจะอ่านยาก เลือกสีที่เข้มขึ้น' };
    }
    if (f.type === 'image') {
      if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(s)) return s.length <= LOGO_MAX ? { ok: true, value: s } : { ok: false, message: 'รูปใหญ่เกินไป' };
      return /^https:\/\/[^\s"'<>]+$/.test(s) ? { ok: true, value: s } : { ok: false, message: 'ต้องเป็นรูปที่อัปโหลด หรือลิงก์ที่ขึ้นต้นด้วย https://' };
    }
    if (f.max && s.length > f.max) return { ok: false, message: 'ยาวเกิน ' + f.max + ' ตัวอักษร' };
    return { ok: true, value: s };
  }

  /** ออกบาร์โค้ดไปแล้วหรือยัง (มีตัวเล่มหรือสมาชิกอย่างน้อยหนึ่งรายการ) — data = engine.getData() */
  function codesIssued(data) { return !!((data.copies && data.copies.length) || (data.members && data.members.length)); }
  function isLocked(f, opts) { return !!f.locked || (!!f.lockWhenIssued && !(opts && opts.codesIssued === false)); }

  /**
   * เทียบค่าที่กรอก (form: key → ข้อความ) กับค่าปัจจุบัน (current: key → ข้อความ)
   * opts.codesIssued: false = ยังไม่มีบาร์โค้ด แก้รหัสโรงเรียนได้ (ไม่ระบุ = ถือว่าออกแล้ว ล็อกไว้ก่อน)
   * คืน { changes: [{key,value}], errors: {key: message} } — ข้ามช่องที่ล็อก และช่องที่ Sheet ไม่มี (ยกเว้นช่อง creatable ที่เทียบกับค่า fallback)
   */
  function diff(current, form, opts) {
    var changes = [], errors = {};
    F.forEach(function (f) {
      if (isLocked(f, opts) || !(f.key in form) || !(f.key in current || f.creatable)) return;
      var r = check(f, form[f.key]);
      if (!r.ok) { errors[f.key] = r.message; return; }
      var c = f.key in current ? current[f.key] : f.fallback;
      var cur = f.type === 'color' || f.type === 'theme' ? String(c || '').toUpperCase() : f.type === 'bool' ? (String(c) === 'true' ? 'true' : 'false') : String(c === undefined ? '' : c);
      if (r.value !== cur) changes.push({ key: f.key, value: r.value });
    });
    return { changes: changes, errors: errors };
  }

  return { GROUPS: GROUPS, FIELDS: F, THEMES: THEMES, LOGO_MAX: LOGO_MAX, check: check, diff: diff, codesIssued: codesIssued, isLocked: isLocked, contrastWithWhite: contrastWithWhite, themeColor: themeColor };
});
