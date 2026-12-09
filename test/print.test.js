const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../app/print.js');

const book = (i, extra) => Object.assign({ code: 'BGHT69' + String(i).padStart(5, '0') + '0', school: 'โรงเรียนตัวอย่าง', title: 'หนังสือ ' + i, call: '895.9 จ 2560', color: '#FDD835' }, extra);
const mem = (i, extra) => Object.assign({ code: 'MGHT69' + String(i).padStart(5, '0') + '0', school: 'โรงเรียนตัวอย่าง', name: 'เด็กชายทดสอบ ' + i, sub: 'ชั้น ป.5 ห้อง 1' }, extra);
const countOf = (html, code) => html.split(code).length - 1;

test('แผ่นสติกเกอร์ทุกแบบพอดีกระดาษ A4 และอยู่กึ่งกลางหน้า', () => {
  P.SHEETS.forEach(s => {
    assert.equal(P.validateSheet(s), null, s.id);
    const r = P.cellRects(s, 0, 0), last = r[r.length - 1];
    assert.equal(r.length, s.cols * s.rows);
    assert.ok(Math.abs(r[0].x - (210 - (last.x + s.w)) ) < 0.01, s.id + ' ซ้าย=ขวา');
    assert.ok(Math.abs(r[0].y - (297 - (last.y + s.h))) < 0.01, s.id + ' บน=ล่าง');
  });
  // 65 ดวง: ขอบซ้าย 4.75 มม. ขอบบน 10.7 มม. ตรงกับแผ่นมาตรฐาน
  const c = P.cellRects(P.sheetById('l65'), 0, 0)[0];
  assert.ok(Math.abs(c.x - 4.75) < 0.01 && Math.abs(c.y - 10.7) < 0.01);
});

test('กำหนดขนาดเอง: ตรวจว่าเกินกระดาษ', () => {
  assert.equal(P.validateSheet(P.customSheet({ cols: 3, rows: 8, w: 63.5, h: 33.9 })), null);
  assert.match(P.validateSheet(P.customSheet({ cols: 4, rows: 8, w: 63.5, h: 33.9 })), /กว้าง/);
  assert.match(P.validateSheet(P.customSheet({ cols: 3, rows: 9, w: 63.5, h: 33.9 })), /สูง/);
  assert.ok(P.validateSheet(P.customSheet({ cols: 0, rows: 8, w: 63.5, h: 33.9 })));
});

test('สติกเกอร์: จำนวนหน้าและการเริ่มที่ช่องที่ n (ข้ามช่องที่ใช้แล้ว)', () => {
  const s = P.sheetById('l65'), items = Array.from({ length: 70 }, (_, i) => book(i + 1));
  const pages = P.stickerPages(items, { kind: 'book', sheet: s });
  assert.equal(pages.length, 2); assert.equal(pages.totalPages, 2);
  items.forEach(it => { const h = Math.ceil(it.code.length / 2), all = pages.join(''); assert.ok(all.includes('>' + it.code.slice(0, h) + '<') && all.includes('>' + it.code.slice(h) + '<'), it.code); });
  // เริ่มช่องที่ 60: ช่องว่าง 59 ช่อง → 70 ดวงยังใช้ 2 หน้า (6 ดวงบนหน้า 1, 64 ดวงที่เหลือ)
  const skip = P.stickerPages(items, { kind: 'book', sheet: s, start: 60 });
  assert.equal(skip.totalPages, Math.ceil((70 + 59) / 65));
  assert.equal(skip.length, 2);
  assert.equal(countOf(skip[0], '>BGHT69<'), 6);       // รหัสแสดง 2 ท่อน → ท่อนแรกของ 6 ดวงบนหน้าแรก
});

test('สติกเกอร์: จำกัดจำนวนหน้าที่สร้างสำหรับตัวอย่าง แต่รู้จำนวนหน้าทั้งหมด', () => {
  const items = Array.from({ length: 300 }, (_, i) => book(i + 1));
  const pages = P.stickerPages(items, { kind: 'book', sheet: P.sheetById('l65'), limit: 2 });
  assert.equal(pages.length, 2); assert.equal(pages.totalPages, 5);
});

test('สติกเกอร์ใหญ่มีบาร์โค้ดเส้น แบบเล็กมีเฉพาะ QR + ตัวหนังสือ', () => {
  const small = P.stickerPages([book(1)], { kind: 'book', sheet: P.sheetById('l65') })[0];
  const big = P.stickerPages([book(1)], { kind: 'book', sheet: P.sheetById('l21') })[0];
  const svgCount = h => (h.match(/<svg /g) || []).length;
  assert.equal(svgCount(small), 1);
  assert.equal(svgCount(big), 2);
  assert.ok(big.includes('หนังสือ 1') && !small.includes('หนังสือ 1'));
});

test('สติกเกอร์สันหนังสือ: แยกเลขเรียกเป็นบรรทัด ใช้สีหมวด', () => {
  const html = P.stickerPages([book(1, { call: '895.9 จ 2560', color: '#FDD835' })], { kind: 'spine', sheet: P.sheetById('l65') })[0];
  ['895.9', 'จ', '2560'].forEach(t => assert.ok(html.includes('>' + t + '<'), t));
  assert.ok(html.includes('#FDD835'));
});

test('ป้องกันการแทรก HTML จากชื่อเรื่อง/ชื่อสมาชิก และสี/โลโก้ที่ผิดรูปแบบ', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const b = P.stickerPages([book(1, { title: evil, call: evil, color: 'red;background:url(x)' })], { kind: 'book', sheet: P.sheetById('l21') })[0];
  assert.ok(!b.includes('<img src=x') && !b.includes('url(x)'));
  const m = P.cardPages([mem(1, { name: evil, sub: evil, logo: 'javascript:alert(1)' })], { side: 'both', backText: evil })[0];
  assert.ok(!m.includes('<img src=x') && !m.includes('javascript:'));
  const f = P.cardPages([mem(1, { logo: 'https://example.org/logo.png' })], { side: 'front' })[0];
  assert.ok(f.includes('https://example.org/logo.png'));
});

test('บัตร: 10 ใบ/แผ่น ขนาด 85.6×54 มม. พอดี A4 และหน้า-หลังสลับกัน', () => {
  const sheet = P.cardSheet(2);
  assert.equal(P.validateSheet(sheet), null);
  const members = Array.from({ length: 12 }, (_, i) => mem(i + 1));
  const both = P.cardPages(members, { side: 'both', flip: 'long', gap: 2 });
  assert.equal(both.length, 4); assert.equal(both.totalPages, 4);     // หน้า1 หลัง1 หน้า2 หลัง2
  assert.equal(P.cardPages(members, { side: 'front' }).length, 2);
  assert.equal(P.cardPages(members, { side: 'back' }).length, 2);
  assert.ok(both[0].includes('บัตรสมาชิกห้องสมุด') && !both[1].includes('บัตรสมาชิกห้องสมุด'));
  assert.ok(both[0].includes('85.6mm') && both[0].includes('54mm'));
});

test('บัตร: ตำแหน่งด้านหลังกลับด้านตามแกนพลิก (ใบเดียวกันตรงกันเมื่อพลิกกระดาษ)', () => {
  const members = Array.from({ length: 10 }, (_, i) => mem(i + 1));
  const pos = (html, code) => {
    // คืนตำแหน่ง left/top ของกรอบบัตรที่มีรหัสนี้อยู่ข้างใน
    const i = html.indexOf(code), cut = html.lastIndexOf('border-radius:3.2mm', i), start = html.lastIndexOf('<div style="position:absolute;left:', cut);
    const m = /left:([\d.]+)mm;top:([\d.]+)mm/.exec(html.slice(start));
    return [Number(m[1]), Number(m[2])];
  };
  const code = members[0].code;                              // ใบที่ 1 = ซ้ายบน
  const front = P.cardPages(members, { side: 'front', gap: 2 })[0], backL = P.cardPages(members, { side: 'back', flip: 'long', gap: 2 })[0], backS = P.cardPages(members, { side: 'back', flip: 'short', gap: 2 })[0];
  const f = pos(front, code), bl = pos(backL, code), bs = pos(backS, code);
  const left = f[0], right = 210 - f[0] - 85.6, top = f[1], bottom = 297 - f[1] - 54;
  assert.ok(Math.abs(bl[0] - right) < 0.02 && Math.abs(bl[1] - top) < 0.02, 'พลิกด้านยาว: ซ้ายบน → ขวาบน');
  assert.ok(Math.abs(bs[0] - left) < 0.02 && Math.abs(bs[1] - bottom) < 0.02, 'พลิกด้านสั้น: ซ้ายบน → ซ้ายล่าง');
});

test('บัตร: ตัวเลื่อนด้านหลังแยกจากด้านหน้า', () => {
  const m = [mem(1)];
  const pages = P.cardPages(m, { side: 'both', dx: 1, dy: 2, dxBack: 3, dyBack: 4 });
  assert.ok(pages[0].includes('left:1mm;top:2mm') && pages[1].includes('left:3mm;top:4mm'));
});

test('บัตรแบบคู่: หน้าซ้าย-หลังขวา ติดกัน 5 คู่/แผ่น กึ่งกลางหน้า', () => {
  const members = Array.from({ length: 7 }, (_, i) => mem(i + 1));
  const pages = P.cardPages(members, { side: 'pair', gap: 2 });
  assert.equal(pages.length, 2); assert.equal(pages.totalPages, 2);
  const h = pages[0];
  assert.equal((h.match(/border-radius:3\.2mm/g) || []).length, 10);
  const left = (210 - 171.2) / 2;
  assert.ok(h.includes('left:' + (Math.round(left * 100) / 100) + 'mm;top:'), 'ซ้ายสุด');
  assert.ok(h.includes('left:' + (Math.round((left + 85.6) * 100) / 100) + 'mm;top:'), 'ขอบซ้ายของด้านหลัง = ขอบขวาของด้านหน้า');
  const posOf = code => { const i = h.indexOf(code), cut = h.lastIndexOf('border-radius:3.2mm', i), st = h.lastIndexOf('<div style="position:absolute;left:', cut); const m = /left:([\d.]+)mm;top:([\d.]+)mm/.exec(h.slice(st)); return [Number(m[1]), Number(m[2])]; };
  const f = posOf('บัตรสมาชิกห้องสมุด'.slice(0, 0) + members[0].code);   // รหัสโผล่ครั้งแรกที่ด้านหน้า
  assert.ok(Math.abs(f[0] - left) < 0.02);
  assert.equal(P.validateSheet(P.cardSheet(2, true)), null);
});

test('บัตร: รูปสมาชิกแสดงเมื่อเป็น https/data:image เท่านั้น และไม่ทำให้ HTML แตก', () => {
  const ok = P.cardPages([mem(1, { photo: 'data:image/jpeg;base64,/9j/AAAA' })], { side: 'front' })[0];
  assert.ok(ok.includes('data:image/jpeg;base64,/9j/AAAA') && ok.includes('object-fit:cover'));
  const bad = P.cardPages([mem(1, { photo: 'javascript:alert(1)' })], { side: 'front' })[0];
  assert.ok(!bad.includes('javascript:') && !bad.includes('object-fit:cover'));
  const none = P.cardPages([mem(1)], { side: 'front' })[0];
  assert.ok(!none.includes('object-fit:cover'));
});

test('หน้าทดสอบ: มีกรอบครบทุกช่อง', () => {
  const s = P.sheetById('l65'), html = P.testPage(s)[0];
  assert.equal((html.match(/border:0\.25mm solid #000/g) || []).length, 65);
  assert.equal((P.testPage(P.cardSheet(2))[0].match(/border:0\.25mm solid #000/g) || []).length, 10);
});
