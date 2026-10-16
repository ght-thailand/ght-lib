const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../app/pin.js');

test('รูปแบบ PIN: ตัวเลข 4-8 หลักเท่านั้น', () => {
  ['1234', '12345678', '0000'].forEach(p => assert.equal(P.validate(p), null, p));
  ['', '123', '123456789', 'abcd', '12 34', '12.4', '١٢٣٤'].forEach(p => assert.ok(P.validate(p), p));
});

test('make/verify: PIN ถูกผ่าน ผิดไม่ผ่าน เกลือต่างกันทุกครั้ง และไม่เก็บ PIN ตรง ๆ', async () => {
  const a = await P.make('4821'), b = await P.make('4821');
  assert.ok(P.isSet(a) && P.isSet(b));
  assert.notEqual(a, b);
  assert.ok(!a.includes('4821'));
  assert.equal(await P.verify('4821', a), true);
  assert.equal(await P.verify('4822', a), false);
  assert.equal(await P.verify('', a), false);
});

test('ไม่มี PIN ตั้งไว้ / ค่าผิดรูปแบบ → verify ไม่ผ่านเสมอ', async () => {
  for (const r of ['', undefined, 'abc', 'x:y']) { assert.equal(P.isSet(r), false); assert.equal(await P.verify('1234', r), false); }
  await assert.rejects(P.make('12'), /ตัวเลข/);
});

test('ตัวจำกัดการเดา: ผิด 5 ครั้งล็อก 30 วินาที แล้วปลดเอง และถูกต้องแล้วนับใหม่', () => {
  let t = 1000; const L = P.limiter({ max: 5, lockMs: 30000, now: () => t });
  for (let i = 0; i < 4; i++) L.fail();
  assert.equal(L.remainingMs(), 0);
  L.ok(); for (let i = 0; i < 4; i++) L.fail();
  assert.equal(L.remainingMs(), 0);               // ok() รีเซ็ตตัวนับ
  L.fail();
  assert.equal(L.remainingMs(), 30000);
  t += 12000; assert.equal(L.remainingMs(), 18000);
  t += 20000; assert.equal(L.remainingMs(), 0);
  L.fail(); assert.equal(L.remainingMs(), 0);     // หลังปลดล็อก เริ่มนับใหม่
});
