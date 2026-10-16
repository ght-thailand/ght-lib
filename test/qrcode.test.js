const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../app/barcodes.js');

test('Code128: ตารางลวดลายครบ 107 แบบ รวมแท่ง/ช่อง 11 โมดูล (ตัวหยุด 13) และไม่ซ้ำกัน', () => {
  assert.equal(B.C128.length, 107);
  B.C128.forEach((p, i) => {
    const sum = p.split('').reduce((a, c) => a + Number(c), 0);
    assert.equal(sum, i === 106 ? 13 : 11, 'ลวดลาย ' + i);
  });
  assert.equal(new Set(B.C128).size, 107);
  assert.equal(B.C128[104], '211214');   // เริ่ม ชุด B
});

test('Code128: โครงสร้างและเลขตรวจสอบ', () => {
  const m = B.code128Modules('BPRS69000518');
  assert.equal(m.length, 11 * (12 + 2) + 13);         // เริ่ม + 12 ตัว + check = 14 สัญลักษณ์ + ตัวหยุด
  assert.ok(m.startsWith('11010010000'));              // เริ่ม ชุด B
  assert.ok(m.endsWith('1100011101011'));              // ตัวหยุด
  // PJJ123C ตัวอย่างมาตรฐาน: 104 + Σ(ค่า×ตำแหน่ง) = 879, 879 mod 103 = 55
  assert.equal(B.code128Checksum(B.code128Values('PJJ123C')), 55);
  assert.throws(() => B.code128Modules('ก'));
  assert.throws(() => B.code128Modules(''));
});

test('Reed-Solomon: ตรงกับตัวอย่างอ้างอิงของ QR (HELLO WORLD 1-M และ 1-Q)', () => {
  const dM = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(B.rsRemainder(dM, B.rsDivisor(10)), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  const dQ = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236];
  assert.deepEqual(B.rsRemainder(dQ, B.rsDivisor(13)), [168, 72, 22, 82, 217, 54, 156, 0, 46, 15, 180, 122, 16]);
});

test('QR: รหัสห้องสมุด 12 ตัวได้เวอร์ชัน 1 (21×21) มีตัวหา 3 มุมและบิตรูปแบบถูกต้อง', () => {
  const m = B.qrMatrix('BPRS69000518');
  assert.equal(m.length, 21);
  [[0, 0], [14, 0], [0, 14]].forEach(([x, y]) => {
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
      const edge = i === 0 || i === 6 || j === 0 || j === 6, core = i >= 2 && i <= 4 && j >= 2 && j <= 4;
      assert.equal(m[y + j][x + i], edge || core, `ตัวหา ${x},${y} ที่ ${i},${j}`);
    }
  });
  assert.equal(m[13][8], true);                         // โมดูลดำคงที่
  // อ่านบิตรูปแบบสองชุดต้องเท่ากัน และ BCH ถูกต้องสำหรับระดับ M
  let a = 0, b = 0;
  const first = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const second = [[20, 8], [19, 8], [18, 8], [17, 8], [16, 8], [15, 8], [14, 8], [13, 8], [8, 14], [8, 15], [8, 16], [8, 17], [8, 18], [8, 19], [8, 20]];
  first.forEach(([x, y], i) => { if (m[y][x]) a |= 1 << i; });
  second.forEach(([x, y], i) => { if (m[y][x]) b |= 1 << i; });
  assert.equal(a, b);
  assert.ok([0, 1, 2, 3, 4, 5, 6, 7].some(k => B.qrFormatBits(k) === a));
});

test('QR: ข้อความยาวขึ้นได้เวอร์ชันสูงขึ้น และยาวเกินจะแจ้งข้อผิดพลาด', () => {
  assert.equal(B.qrMatrix('A'.repeat(14)).length, 21);
  assert.equal(B.qrMatrix('A'.repeat(15)).length, 25);
  assert.equal(B.qrMatrix('A'.repeat(106)).length, 41);
  assert.throws(() => B.qrMatrix('A'.repeat(107)), /ยาวเกินไป/);
});

test('SVG: ได้องค์ประกอบ svg ที่ปิดสมบูรณ์', () => {
  const q = B.qrSvg('MPRS69000133'), c = B.code128Svg('MPRS69000133');
  [q, c].forEach(s => { assert.match(s, /^<svg [^>]*viewBox="0 0 /); assert.ok(s.endsWith('</svg>')); assert.match(s, /<path d="M/); });
  assert.match(q, /viewBox="0 0 25 25"/);
});
