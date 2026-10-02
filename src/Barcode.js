/**
 * รหัสบาร์โค้ด GHT-Lib (docs/01-system-design.md ส่วน 6.1)
 *
 * รูปแบบ: <ชนิด 1> <โรงเรียน 3> <ปี 2> <ลำดับ 5> <check 1> = 12 ตัวอักษร
 *   ชนิด B = ตัวเล่ม, M = สมาชิก   เช่น BPRS6800042 + check digit
 *
 * Check digit: mod 10 แบบถ่วงน้ำหนัก 3,1,3,1,... จากซ้ายไปขวา
 *   ค่าของตัวอักษร: 0-9 = 0-9, A-Z = 10-35
 *   ตรวจจับการผิดหนึ่งตัวได้ทุกกรณีสำหรับ: ตัวอักษรชนิด (B/M) และตัวเลข 7 หลัก
 *   ข้อจำกัดของ mod 10: ตัวอักษรรหัสโรงเรียนที่ค่าห่างกัน 10 หรือ 20 (เช่น F↔P) จับไม่ได้
 *   จึงให้ผู้เรียกตรวจ schoolCode เทียบกับค่า Settings ของโรงเรียนอีกชั้น
 *
 * ไฟล์นี้ใช้ได้ทั้งใน Apps Script (global) และ Node (module.exports)
 */

var BARCODE_TYPES = { COPY: 'B', MEMBER: 'M' };
var BARCODE_LENGTH = 12;
var BARCODE_PATTERN = /^[BM][A-Z]{3}\d{7}\d$/;

function barcodeCharValue_(ch) {
  var code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 90) return code - 55;
  throw new Error('ตัวอักษรไม่ถูกต้องในรหัส: ' + ch);
}

/** คำนวณ check digit (0-9) จากรหัส 11 ตัวแรก */
function barcodeCheckDigit(body) {
  var sum = 0;
  for (var i = 0; i < body.length; i++) {
    sum += barcodeCharValue_(body.charAt(i)) * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * สร้างรหัส
 * @param {string} type 'B' หรือ 'M'
 * @param {string} schoolCode ตัวอักษร A-Z 3 ตัว
 * @param {number} year ปี พ.ศ. หรือ ค.ศ. ใช้ 2 หลักท้าย
 * @param {number} seq ลำดับ 1-99999
 */
function barcodeGenerate(type, schoolCode, year, seq) {
  if (type !== BARCODE_TYPES.COPY && type !== BARCODE_TYPES.MEMBER) {
    throw new Error('ชนิดรหัสต้องเป็น B หรือ M');
  }
  var school = String(schoolCode).toUpperCase();
  if (!/^[A-Z]{3}$/.test(school)) throw new Error('รหัสโรงเรียนต้องเป็นตัวอักษร A-Z 3 ตัว');
  if (!Number.isInteger(year) || year < 0) throw new Error('ปีไม่ถูกต้อง');
  if (!Number.isInteger(seq) || seq < 1 || seq > 99999) throw new Error('ลำดับต้องอยู่ระหว่าง 1-99999');
  var yy = ('0' + (year % 100)).slice(-2);
  var body = type + school + yy + ('00000' + seq).slice(-5);
  return body + barcodeCheckDigit(body);
}

/**
 * ตรวจรหัสที่สแกน/พิมพ์เข้ามา
 * @return {{valid:boolean, reason?:string, type?:string, schoolCode?:string, year?:string, seq?:number, code?:string}}
 */
function barcodeParse(input) {
  var code = String(input == null ? '' : input).trim().toUpperCase();
  if (code.length !== BARCODE_LENGTH) return { valid: false, reason: 'ความยาวไม่ถูกต้อง' };
  if (!BARCODE_PATTERN.test(code)) return { valid: false, reason: 'รูปแบบไม่ถูกต้อง' };
  var body = code.slice(0, -1);
  if (barcodeCheckDigit(body) !== Number(code.slice(-1))) {
    return { valid: false, reason: 'เลขตรวจสอบไม่ตรง' };
  }
  return {
    valid: true,
    code: code,
    type: code.charAt(0),
    schoolCode: code.slice(1, 4),
    year: code.slice(4, 6),
    seq: Number(code.slice(6, 11))
  };
}

/** ชนิดของรหัสจากตัวอักษรแรก: 'copy' | 'member' | null */
function barcodeKind(input) {
  var r = barcodeParse(input);
  if (!r.valid) return null;
  return r.type === BARCODE_TYPES.COPY ? 'copy' : 'member';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    BARCODE_TYPES: BARCODE_TYPES,
    BARCODE_LENGTH: BARCODE_LENGTH,
    barcodeCheckDigit: barcodeCheckDigit,
    barcodeGenerate: barcodeGenerate,
    barcodeParse: barcodeParse,
    barcodeKind: barcodeKind
  };
}
