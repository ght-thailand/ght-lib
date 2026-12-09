const test = require('node:test');
const assert = require('node:assert/strict');
const { barcodeGenerate, barcodeParse, barcodeKind, barcodeCheckDigit } = require('../src/Barcode.js');

test('generate: รูปแบบและความยาว', () => {
  const c = barcodeGenerate('B', 'GHT', 2568, 42);
  assert.equal(c.length, 12);
  assert.match(c, /^BGHT68\d{5}\d$/);
  assert.equal(c.slice(6, 11), '00042');
  assert.equal(barcodeGenerate('M', 'ght', 2568, 17).slice(0, 4), 'MGHT');
});

test('generate: ปฏิเสธอินพุตผิด', () => {
  assert.throws(() => barcodeGenerate('X', 'GHT', 2568, 1));
  assert.throws(() => barcodeGenerate('B', 'PR', 2568, 1));
  assert.throws(() => barcodeGenerate('B', 'PR1', 2568, 1));
  assert.throws(() => barcodeGenerate('B', 'GHT', 2568, 0));
  assert.throws(() => barcodeGenerate('B', 'GHT', 2568, 100000));
});

test('parse: รหัสที่สร้างเองผ่านเสมอ และอ่านค่ากลับได้', () => {
  const p = barcodeParse(barcodeGenerate('B', 'GHT', 2568, 42));
  assert.equal(p.valid, true);
  assert.equal(p.type, 'B');
  assert.equal(p.schoolCode, 'GHT');
  assert.equal(p.year, '68');
  assert.equal(p.seq, 42);
});

test('parse: ทนช่องว่าง/ตัวพิมพ์เล็กจากเครื่องสแกน', () => {
  const c = barcodeGenerate('M', 'GHT', 2568, 7);
  assert.equal(barcodeParse('  ' + c.toLowerCase() + '\n').valid, true);
});

test('check digit: จับการผิดหนึ่งตัวได้ทุกกรณี (ชนิด + ตัวเลข 7 หลัก + ตัว check เอง)', () => {
  const c = barcodeGenerate('B', 'GHT', 2568, 12345);
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const positions = [0, 4, 5, 6, 7, 8, 9, 10, 11]; // ข้ามตัวอักษรโรงเรียน (1-3)
  for (const i of positions) {
    for (const ch of chars) {
      if (ch === c[i]) continue;
      const r = barcodeParse(c.slice(0, i) + ch + c.slice(i + 1));
      assert.equal(r.valid, false, `ตำแหน่ง ${i} เปลี่ยนเป็น ${ch} แต่ผ่าน`);
    }
  }
});

test('ข้อจำกัดที่ทราบ: ตัวอักษรโรงเรียนที่ค่าห่าง 10 จับด้วย check digit ไม่ได้ (ต้องเทียบ Settings)', () => {
  const c = barcodeGenerate('B', 'GHT', 2568, 12345);
  const swapped = c[0] + 'Q' + c.slice(2); // G(16) -> Q(26)
  const r = barcodeParse(swapped);
  assert.equal(r.valid, true);
  assert.notEqual(r.schoolCode, 'GHT'); // ผู้เรียกจะเห็นว่ารหัสโรงเรียนไม่ตรง
});

test('parse: ปฏิเสธรหัสผิดรูปแบบ', () => {
  assert.equal(barcodeParse('').valid, false);
  assert.equal(barcodeParse(null).valid, false);
  assert.equal(barcodeParse('BGHT680004').valid, false);
  assert.equal(barcodeParse('XGHT68000420').valid, false);
});

test('kind: แยกหนังสือ/สมาชิก', () => {
  assert.equal(barcodeKind(barcodeGenerate('B', 'GHT', 2568, 1)), 'copy');
  assert.equal(barcodeKind(barcodeGenerate('M', 'GHT', 2568, 1)), 'member');
  assert.equal(barcodeKind('garbage'), null);
});

test('check digit: ค่าคงที่ (กันสูตรเปลี่ยนโดยไม่ตั้งใจ)', () => {
  // สูตรนี้ฝังอยู่ในสติกเกอร์ที่พิมพ์ไปแล้ว ห้ามเปลี่ยนหลังใช้งานจริง
  assert.equal(barcodeCheckDigit('BGHT6800042'), 5);
});
