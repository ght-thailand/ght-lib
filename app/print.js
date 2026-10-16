/**
 * จัดหน้าพิมพ์สติกเกอร์และบัตรสมาชิกบนกระดาษ A4 — ตรรกะล้วน ๆ (ไม่แตะ DOM) คืนค่าเป็นสตริง HTML ต่อหน้า
 * ทุกตำแหน่งเป็นมิลลิเมตรแบบ absolute จึงพิมพ์จากเบราว์เซอร์ (หรือ "บันทึกเป็น PDF") ได้ตรงขนาดจริง
 *  - SHEETS: แบบกระดาษสติกเกอร์สำเร็จรูปที่พบบ่อย (จัดกึ่งกลางหน้า) + customSheet ให้ครูกรอกขนาดเอง
 *  - stickerPages: สติกเกอร์บาร์โค้ดติดหนังสือ (kind 'book') และสติกเกอร์สันหนังสือ (kind 'spine')
 *  - cardPages: บัตรสมาชิกขนาด 85.6×54 มม. (เท่าบัตรประชาชน) หน้า-หลัง สลับหน้าให้ตรงกันเมื่อพิมพ์สองหน้า
 *  - testPage: หน้าทดสอบตำแหน่ง (พิมพ์บนกระดาษเปล่าเทียบกับแผ่นสติกเกอร์)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./barcodes.js'));
  else root.GHTPrint = factory(root.GHTBarcodes);
})(typeof self !== 'undefined' ? self : this, function (BC) {
  'use strict';

  var PAGE = { w: 210, h: 297 };
  var CARD = { w: 85.6, h: 54, r: 3.2, cols: 2, rows: 5 };   // ISO/IEC 7810 ID-1 (บัตรประชาชน/บัตรเครดิต)
  var FONT = "'Sarabun','Noto Sans Thai','Leelawadee UI','Tahoma',sans-serif";
  var MONO = "'Consolas','Courier New',monospace";

  // ขนาดกระดาษสติกเกอร์ A4 ที่ขายทั่วไป — ระยะขอบจัดกึ่งกลางหน้า ถ้าเครื่องพิมพ์เยื้องให้ใช้ตัวเลื่อน
  var SHEETS = [
    { id: 'l65', label: '65 ดวง/แผ่น (38.1×21.2 มม.)', cols: 5, rows: 13, w: 38.1, h: 21.2, gapX: 2.5, gapY: 0 },
    { id: 'l40', label: '40 ดวง/แผ่น (45.7×25.4 มม.)', cols: 4, rows: 10, w: 45.7, h: 25.4, gapX: 2.5, gapY: 0 },
    { id: 'l24', label: '24 ดวง/แผ่น (63.5×33.9 มม.)', cols: 3, rows: 8, w: 63.5, h: 33.9, gapX: 2.5, gapY: 0 },
    { id: 'l21', label: '21 ดวง/แผ่น (63.5×38.1 มม.)', cols: 3, rows: 7, w: 63.5, h: 38.1, gapX: 2.5, gapY: 0 },
    { id: 'l14', label: '14 ดวง/แผ่น (99.1×38.1 มม.)', cols: 2, rows: 7, w: 99.1, h: 38.1, gapX: 2.5, gapY: 0 }
  ];

  function num(v, d) { var n = Number(v); return isFinite(n) ? n : d; }
  function mm(n) { return (Math.round(n * 100) / 100) + 'mm'; }
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function safeUrl(u) { u = String(u || '').trim(); return /^(https?:\/\/|data:image\/(png|jpe?g|gif|webp);)/i.test(u) ? u : ''; }
  function safeColor(c, d) { c = String(c || '').trim(); return /^#[0-9a-f]{3,8}$/i.test(c) ? c : d; }

  function sheetById(id) { return SHEETS.filter(function (s) { return s.id === id; })[0] || SHEETS[0]; }
  function customSheet(o) {
    return { id: 'custom', label: 'กำหนดเอง', cols: Math.round(num(o.cols, 3)), rows: Math.round(num(o.rows, 8)), w: num(o.w, 63.5), h: num(o.h, 33.9), gapX: num(o.gapX, 0), gapY: num(o.gapY, 0) };
  }
  /** คืนข้อความผิดพลาดถ้าแผ่นนี้ไม่พอดีกระดาษ A4 */
  function validateSheet(s) {
    if (!(s.cols >= 1 && s.rows >= 1 && s.w > 5 && s.h > 5 && s.gapX >= 0 && s.gapY >= 0)) return 'ขนาดสติกเกอร์ไม่ถูกต้อง';
    if (s.cols * s.w + (s.cols - 1) * s.gapX > PAGE.w + 0.01) return 'กว้างเกินกระดาษ A4 (210 มม.)';
    if (s.rows * s.h + (s.rows - 1) * s.gapY > PAGE.h + 0.01) return 'สูงเกินกระดาษ A4 (297 มม.)';
    return null;
  }

  /** ตำแหน่งช่องทั้งหมดเรียงซ้าย→ขวา บน→ล่าง (หน่วยมม. นับจากมุมซ้ายบนของกระดาษ) */
  function cellRects(s, dx, dy) {
    var totalW = s.cols * s.w + (s.cols - 1) * s.gapX, totalH = s.rows * s.h + (s.rows - 1) * s.gapY;
    var left = (PAGE.w - totalW) / 2 + num(dx, 0), top = (PAGE.h - totalH) / 2 + num(dy, 0), out = [];
    for (var r = 0; r < s.rows; r++) for (var c = 0; c < s.cols; c++) {
      out.push({ row: r, col: c, x: left + c * (s.w + s.gapX), y: top + r * (s.h + s.gapY), w: s.w, h: s.h });
    }
    return out;
  }
  /** pair=true: สองคอลัมน์ติดกัน (หน้าซ้าย หลังขวา) ไม่มีช่องว่างแนวนอน */
  function cardSheet(gap, pair) { return { id: 'card', cols: CARD.cols, rows: CARD.rows, w: CARD.w, h: CARD.h, gapX: pair ? 0 : gap, gapY: gap }; }

  /* ---------- ชิ้นส่วนเล็ก ---------- */

  function box(x, y, w, h, style, inner) {
    return '<div style="position:absolute;left:' + mm(x) + ';top:' + mm(y) + ';width:' + mm(w) + ';height:' + mm(h) + ';box-sizing:border-box;overflow:hidden;' + (style || '') + '">' + (inner || '') + '</div>';
  }
  function svgFill(svg) { return svg.replace('<svg ', '<svg width="100%" height="100%" style="display:block" '); }
  function fitMono(text, availW, maxFs) { return Math.max(1.4, Math.min(maxFs, availW / (Math.max(1, String(text).length) * 0.62))); }
  function oneLine(fs, extra) { return 'font-size:' + mm(fs) + ';line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' + (extra || ''); }
  function clamp(lines, fs, extra) { return 'font-size:' + mm(fs) + ';line-height:1.15;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:' + lines + ';overflow:hidden;' + (extra || ''); }
  function colWrap(x, y, w, h, inner, justify) {
    return box(x, y, w, h, 'display:flex;flex-direction:column;justify-content:' + (justify || 'center') + ';gap:0.5mm;font-family:' + FONT + ';color:#000;', inner);
  }
  function codeSvgs(code) { return { qr: BC.qrSvg(code), bar: BC.code128Svg(code) }; }

  /* ---------- สติกเกอร์ ---------- */

  /** สติกเกอร์บาร์โค้ดติดปกหลัง: it = {code, school, title, call, color} */
  function bookCell(c, it) {
    var big = c.w >= 55 && c.h >= 30, svgs = codeSvgs(it.code), color = it.color ? safeColor(it.color, '') : '', out = '', x0 = 0;
    if (color) { x0 = big ? 2.2 : 1.6; out += box(0, 0, x0, c.h, 'background:' + color + ';'); }
    if (big) {
      var pad = 2, q = Math.min(c.h * 0.55, 26), tx = x0 + pad + q + 1.5, tw = c.w - tx - pad;
      out += box(x0 + pad, pad, q, q, '', svgFill(svgs.qr));
      out += colWrap(tx, pad, tw, q,
        '<div style="' + oneLine(2.6, 'color:#333;') + '">' + esc(it.school) + '</div>' +
        (it.title ? '<div style="' + clamp(2, 3.1, 'font-weight:700;') + '">' + esc(it.title) + '</div>' : '') +
        (it.call ? '<div style="' + oneLine(3.6, 'font-weight:700;') + '">' + esc(it.call) + '</div>' : '') +
        '<div style="' + oneLine(fitMono(it.code, tw, 4.6), 'font-family:' + MONO + ';font-weight:700;letter-spacing:.2mm;') + '">' + esc(it.code) + '</div>', 'flex-start');
      var by = pad + q + 1;
      out += box(x0 + pad, by, c.w - x0 - 2 * pad, Math.max(4, c.h - by - pad), '', svgFill(svgs.bar));
    } else {
      var p = 1.2, qs = Math.min(c.h - 2 * p, c.w * 0.5), sx = x0 + p + qs + 0.8, sw = c.w - sx - p;
      out += box(x0 + p, (c.h - qs) / 2, qs, qs, '', svgFill(svgs.qr));
      var half = Math.ceil(it.code.length / 2), fs = fitMono(it.code.slice(0, half), sw, 3.6);
      out += colWrap(sx, p, sw, c.h - 2 * p,
        '<div style="' + oneLine(2, 'color:#333;') + '">' + esc(it.school) + '</div>' +
        '<div style="' + oneLine(fs, 'font-family:' + MONO + ';font-weight:700;') + '">' + esc(it.code.slice(0, half)) + '</div>' +
        '<div style="' + oneLine(fs, 'font-family:' + MONO + ';font-weight:700;') + '">' + esc(it.code.slice(half)) + '</div>' +
        (it.call ? '<div style="' + oneLine(2.6, 'font-weight:700;') + '">' + esc(it.call) + '</div>' : ''));
    }
    return out;
  }

  /** สติกเกอร์สันหนังสือ: แถบสีหมวดด้านบน + เลขเรียกหนังสือเรียงบรรทัด (เลขหมู่ / อักษรผู้แต่ง / ปี) */
  function spineCell(c, it) {
    var lines = String(it.call || '').split(/\s+/).filter(Boolean).slice(0, 4), color = safeColor(it.color, '#9E9E9E');
    var band = Math.min(5, c.h * 0.22), out = box(0, 0, c.w, band, 'background:' + color + ';');
    var rh = c.h - band - 1.5, maxLen = Math.max.apply(null, lines.map(function (l) { return l.length; }).concat([1]));
    var fs = Math.max(2, Math.min(6.5, rh / (lines.length * 1.2), (c.w - 3) / (maxLen * 0.62)));
    out += box(0, band, c.w, c.h - band, 'display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-family:' + FONT + ';font-weight:700;color:#000;',
      lines.map(function (l) { return '<div style="font-size:' + mm(fs) + ';line-height:1.15;white-space:nowrap;">' + esc(l) + '</div>'; }).join(''));
    return out;
  }

  function pageHtml(inner) {
    return '<div class="pg" style="position:relative;width:' + mm(PAGE.w) + ';height:296.5mm;overflow:hidden;background:#fff;break-after:page;page-break-after:always;">' + inner + '</div>';
  }
  function gridLayer(dx, dy, inner) { return box(dx, dy, PAGE.w, PAGE.h, 'overflow:visible;', inner); }   // ชั้นเดียวให้เลื่อนทั้งแผ่นได้

  function pagesCount(n, perPage) { return Math.max(0, Math.ceil(n / perPage)); }

  /**
   * items: [{code, school, title, call, color}]  o: {kind:'book'|'spine', sheet, start (ช่องแรกที่ใช้ นับจาก 1), dx, dy, limit (จำนวนหน้าสูงสุดที่ให้สร้าง)}
   * คืนอาร์เรย์ HTML ต่อหน้า พร้อมคุณสมบัติ totalPages
   */
  function stickerPages(items, o) {
    var sheet = o.sheet, per = sheet.cols * sheet.rows, start = Math.max(1, Math.min(per, Math.round(num(o.start, 1)))) - 1;
    var rects = cellRects(sheet, 0, 0), total = pagesCount(items.length + start, per), pages = [], limit = o.limit || total;
    for (var p = 0; p < Math.min(total, limit); p++) {
      var inner = '';
      for (var k = 0; k < per; k++) {
        var idx = p * per + k - start;
        if (idx < 0 || idx >= items.length) continue;
        var c = rects[k], it = items[idx];
        inner += box(c.x, c.y, c.w, c.h, 'font-family:' + FONT + ';color:#000;', o.kind === 'spine' ? spineCell({ w: c.w, h: c.h }, it) : bookCell({ w: c.w, h: c.h }, it));
      }
      pages.push(pageHtml(gridLayer(num(o.dx, 0), num(o.dy, 0), inner)));
    }
    pages.totalPages = total;
    return pages;
  }

  /* ---------- บัตรสมาชิก ---------- */

  function cardFront(it, accent) {
    var logo = safeUrl(it.logo), hdrH = 13, x = 3.2;
    var out = box(0, 0, CARD.w, hdrH, 'background:' + accent + ';');
    if (logo) { out += box(3, 2, 9, 9, '', '<img src="' + esc(logo) + '" alt="" style="width:100%;height:100%;object-fit:contain" onerror="this.remove()">'); x = 13.5; }
    out += colWrap(x, 0, CARD.w - x - 3, hdrH,
      '<div style="' + oneLine(4.2, 'font-weight:700;color:#fff;') + '">' + esc(it.school) + '</div>' +
      '<div style="' + oneLine(2.8, 'color:#fff;opacity:.9;') + '">บัตรสมาชิกห้องสมุด</div>');
    var photo = safeUrl(it.photo), pw = 18, nameW = CARD.w - 8;
    if (photo) {
      out += box(CARD.w - 4 - pw, 16, pw, 24, 'overflow:hidden;border:0.2mm solid #999;background:#eee;', '<img src="' + esc(photo) + '" alt="" style="width:100%;height:100%;object-fit:cover" onerror="this.remove()">');
      nameW = CARD.w - 8 - pw - 2;
    }
    var name = String(it.name || ''), fs = name.length > 26 ? 4.2 : name.length > 18 ? 5 : 6;
    if (photo) fs = Math.min(fs, name.length > 16 ? 3.8 : name.length > 11 ? 4.6 : 5.4);
    out += colWrap(4, 16, nameW, 24,
      '<div style="' + clamp(2, fs, 'font-weight:700;') + '">' + esc(name) + '</div>' +
      (it.sub ? '<div style="' + oneLine(3.8, 'color:#444;') + '">' + esc(it.sub) + '</div>' : ''), 'flex-start');
    out += box(4, 42, CARD.w - 8, 8, 'font-family:' + MONO + ';font-weight:700;display:flex;align-items:flex-end;justify-content:space-between;color:#000;',
      '<span style="font-size:2.6mm;font-family:' + FONT + ';font-weight:400;color:#555;">รหัสสมาชิก</span><span style="font-size:4mm;letter-spacing:.3mm;">' + esc(it.code) + '</span>');
    out += box(0, CARD.h - 2, CARD.w, 2, 'background:' + accent + ';');
    return out;
  }

  function cardBack(it, backText) {
    var svgs = codeSvgs(it.code), q = 27, out = box(4, 3.5, q, q, '', svgFill(svgs.qr));
    var tx = 4 + q + 2.5, text = String(backText || '').split(/\r?\n/).map(function (l) { return '<div>' + esc(l) + '</div>'; }).join('');
    out += box(tx, 4, CARD.w - tx - 4, q - 1, 'font-family:' + FONT + ';font-size:2.9mm;line-height:1.3;color:#222;', text);
    out += box(4, 33.5, CARD.w - 8, 11, '', svgFill(svgs.bar));
    out += box(4, 45, CARD.w - 8, 6, 'font-family:' + MONO + ';font-weight:700;font-size:3.6mm;letter-spacing:.4mm;text-align:center;color:#000;', esc(it.code));
    return out;
  }

  function cardShell(c, inner, guide) {
    return box(c.x, c.y, c.w, c.h, 'border-radius:' + mm(CARD.r) + ';background:#fff;font-family:' + FONT + ';color:#000;' + (guide ? 'outline:0.2mm solid #b5b5b5;outline-offset:-0.2mm;' : ''), inner);
  }

  /**
   * members: [{code, school, name, sub, logo, photo}]
   * o: {side:'pair'|'both'|'front'|'back', flip:'long'|'short', gap, dx, dy, dxBack, dyBack, accent, backText, guide, limit}
   * 'pair' หน้าซ้าย หลังขวา ติดกันในแผ่นเดียว 5 ใบ/แผ่น (ตัดแล้วพับหรือเคลือบรวมได้)
   * 'both' คืนหน้าสลับ หน้า1 หลัง1 หน้า2 หลัง2 … (เหมาะกับเครื่องพิมพ์สองหน้าอัตโนมัติ)
   * ด้านหลังเรียงสลับตำแหน่งตามแกนพลิก เพื่อให้บัตรใบเดียวกันตรงกันเมื่อพลิกกระดาษ
   */
  function cardPages(members, o) {
    if (o.side === 'pair') return pairPages(members, o);
    var sheet = cardSheet(num(o.gap, 2)), per = sheet.cols * sheet.rows, accent = safeColor(o.accent, '#0B6E6E'), guide = o.guide !== false;
    var rects = cellRects(sheet, 0, 0), perSide = o.side === 'both' ? 2 : 1, sheets = pagesCount(members.length, per), pages = [], limit = o.limit || Infinity;
    function slot(k, back) {
      var c = rects[k];
      if (!back) return c;
      var col = o.flip === 'short' ? c.col : sheet.cols - 1 - c.col, row = o.flip === 'short' ? sheet.rows - 1 - c.row : c.row;
      return rects[row * sheet.cols + col];
    }
    for (var s = 0; s < sheets && pages.length < limit; s++) {
      var sides = o.side === 'back' ? ['back'] : o.side === 'front' ? ['front'] : ['front', 'back'];
      sides.forEach(function (side) {
        if (pages.length >= limit) return;
        var inner = '', back = side === 'back';
        for (var k = 0; k < per; k++) {
          var it = members[s * per + k];
          if (!it) continue;
          var c = slot(k, back);
          inner += cardShell(c, back ? cardBack(it, o.backText) : cardFront(it, accent), guide);
        }
        pages.push(pageHtml(gridLayer(back ? num(o.dxBack, num(o.dx, 0)) : num(o.dx, 0), back ? num(o.dyBack, num(o.dy, 0)) : num(o.dy, 0), inner)));
      });
    }
    pages.totalPages = sheets * perSide;
    return pages;
  }

  function pairPages(members, o) {
    var sheet = cardSheet(num(o.gap, 2), true), accent = safeColor(o.accent, '#0B6E6E'), guide = o.guide !== false;
    var rects = cellRects(sheet, 0, 0), per = sheet.rows, sheets = pagesCount(members.length, per), pages = [], limit = o.limit || Infinity;
    for (var s = 0; s < sheets && pages.length < limit; s++) {
      var inner = '';
      for (var k = 0; k < per; k++) {
        var it = members[s * per + k];
        if (!it) continue;
        inner += cardShell(rects[k * 2], cardFront(it, accent), guide) + cardShell(rects[k * 2 + 1], cardBack(it, o.backText), guide);
      }
      pages.push(pageHtml(gridLayer(num(o.dx, 0), num(o.dy, 0), inner)));
    }
    pages.totalPages = sheets;
    return pages;
  }

  /** หน้าทดสอบ: กรอบทุกช่องพร้อมหมายเลข ใช้พิมพ์บนกระดาษเปล่าแล้วยกส่องแสงเทียบกับแผ่นสติกเกอร์ */
  function testPage(sheet, o) {
    var inner = '', rects = cellRects(sheet, 0, 0), card = sheet.id === 'card';
    rects.forEach(function (c, i) {
      inner += box(c.x, c.y, c.w, c.h, 'border:0.25mm solid #000;font-family:' + FONT + ';' + (card ? 'border-radius:' + mm(CARD.r) + ';' : ''),
        '<div style="position:absolute;left:50%;top:0;bottom:0;border-left:0.1mm dashed #999"></div><div style="position:absolute;top:50%;left:0;right:0;border-top:0.1mm dashed #999"></div>' +
        '<div style="position:absolute;left:1mm;top:0.5mm;font-size:3mm;font-weight:700;background:#fff;padding:0 .6mm">' + (i + 1) + '</div>');
    });
    var note = box(0, 2, PAGE.w, 6, 'text-align:center;font-family:' + FONT + ';font-size:3mm;color:#000;', 'หน้าทดสอบตำแหน่ง · ' + esc(card ? 'บัตรสมาชิก 85.6×54 มม.' : sheet.w + '×' + sheet.h + ' มม.') + ' · ▲ ด้านบนของกระดาษ');
    return [pageHtml(gridLayer(num(o && o.dx, 0), num(o && o.dy, 0), inner) + note)];
  }

  return {
    PAGE: PAGE, CARD: CARD, SHEETS: SHEETS, sheetById: sheetById, customSheet: customSheet, validateSheet: validateSheet,
    cellRects: cellRects, cardSheet: cardSheet, stickerPages: stickerPages, cardPages: cardPages, testPage: testPage, esc: esc
  };
});
