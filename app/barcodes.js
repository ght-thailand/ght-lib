/**
 * ตัวสร้างบาร์โค้ด (ไม่พึ่งไลบรารีภายนอก ทำงานออฟไลน์ได้) — ตรรกะล้วน ใช้ได้ทั้งในหน้าเว็บและเทสต์ใน Node
 *  - qrMatrix(text): QR Code แบบ byte mode ระดับแก้ไขข้อผิดพลาด M (เวอร์ชัน 1–6 รองรับข้อความยาวได้ถึง 84 ไบต์ — รหัสห้องสมุดยาว 12 ตัว ได้เวอร์ชัน 1 = 21×21 จุด)
 *  - code128Modules(text): Code 128 ชุด B (ASCII 32–126) เป็นสตริง '1'/'0' ต่อโมดูล
 *  - qrSvg / code128Svg: ได้ <svg> พร้อมฝังในหน้า (ขาวดำ มีขอบเงียบในตัว)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GHTBarcodes = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Code 128 ---------- */

  // ลวดลาย 0..105 + ตัวหยุด (ความกว้างแท่ง/ช่องสลับกัน รวม 11 โมดูล ตัวหยุด 13)
  var C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
    '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 ' +
    '232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 ' +
    '313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 ' +
    '111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
    '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 ' +
    '114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');
  var START_B = 104, STOP = 106;

  /** ค่าตรวจสอบ Code 128 (ผลรวมถ่วงน้ำหนัก mod 103) */
  function code128Checksum(values) {
    var sum = START_B;
    for (var i = 0; i < values.length; i++) sum += values[i] * (i + 1);
    return sum % 103;
  }

  function code128Values(text) {
    var s = String(text), out = [];
    if (!s.length) throw new Error('Code128: ข้อความว่าง');
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 32 || c > 126) throw new Error('Code128: ใช้ได้เฉพาะตัวอักษร ASCII (พบ "' + s.charAt(i) + '")');
      out.push(c - 32);
    }
    return out;
  }

  function code128Modules(text) {
    var vals = code128Values(text);
    var seq = [START_B].concat(vals, [code128Checksum(vals), STOP]), out = '', bar = true;
    seq.forEach(function (v) {
      C128[v].split('').forEach(function (w) { out += (bar ? '1' : '0').repeat(Number(w)); bar = !bar; });
      bar = true;
    });
    return out;
  }

  /** <svg> ของ Code 128 — กว้างตามจำนวนโมดูล + ขอบเงียบ 10 โมดูลสองข้าง ความสูงยืดตามกรอบ (preserveAspectRatio=none) */
  function code128Svg(text, opts) {
    var m = code128Modules(text), quiet = 10, d = '', i = 0;
    while (i < m.length) {
      if (m.charAt(i) === '1') { var j = i; while (m.charAt(j) === '1') j++; d += 'M' + (i + quiet) + ' 0h' + (j - i) + 'v1h-' + (j - i) + 'z'; i = j; } else i++;
    }
    var w = m.length + quiet * 2;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' 1" preserveAspectRatio="none" shape-rendering="crispEdges"' +
      ((opts && opts.style) ? ' style="' + opts.style + '"' : '') + '><path d="' + d + '"/></svg>';
  }

  /* ---------- QR Code (เวอร์ชัน 1–6, ระดับ M, byte mode) ---------- */

  var QR = {
    //            v1   v2   v3   v4   v5   v6
    dataCw:   [0, 16, 28, 44, 64, 86, 108],   // ไบต์ข้อมูลทั้งหมด (ระดับ M)
    eccCw:    [0, 10, 16, 26, 18, 24, 16],    // ไบต์แก้ไขต่อบล็อก
    blocks:   [0, 1, 1, 1, 2, 2, 4],
    rawBits:  [0, 208, 359, 567, 807, 1079, 1383],
    align:    [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]]
  };
  var QR_MAX_VERSION = 6;

  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
    return z;
  }
  function rsDivisor(degree) {
    var r = [], i, j, root = 1;
    for (i = 0; i < degree - 1; i++) r.push(0);
    r.push(1);
    for (i = 0; i < degree; i++) {
      for (j = 0; j < r.length; j++) { r[j] = gfMul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
      root = gfMul(root, 0x02);
    }
    return r;
  }
  function rsRemainder(data, divisor) {
    var r = divisor.map(function () { return 0; });
    data.forEach(function (b) {
      var f = b ^ r.shift(); r.push(0);
      divisor.forEach(function (c, i) { r[i] ^= gfMul(c, f); });
    });
    return r;
  }

  function utf8Bytes(s) {
    if (typeof TextEncoder !== 'undefined') return Array.prototype.slice.call(new TextEncoder().encode(s));
    return Array.prototype.slice.call(Buffer.from(s, 'utf8'));
  }

  /** ไบต์ข้อมูล (รวมหัวโหมด ความยาว ตัวปิด และไบต์เติม) ครบตามความจุของเวอร์ชัน */
  function qrDataCodewords(bytes, ver) {
    var bits = [];
    function put(v, n) { for (var i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); }
    put(4, 4); put(bytes.length, 8);
    bytes.forEach(function (b) { put(b, 8); });
    var cap = QR.dataCw[ver] * 8;
    put(0, Math.min(4, cap - bits.length));
    while (bits.length % 8) bits.push(0);
    var cw = [];
    for (var i = 0; i < bits.length; i += 8) { var v = 0; for (var k = 0; k < 8; k++) v = (v << 1) | bits[i + k]; cw.push(v); }
    for (var pad = 0xEC; cw.length < QR.dataCw[ver]; pad ^= 0xEC ^ 0x11) cw.push(pad);
    return cw;
  }

  /** แบ่งบล็อก + คำนวณ Reed-Solomon + สลับไบต์ → ลำดับไบต์ที่จะวางลงตาราง */
  function qrInterleave(data, ver) {
    var nb = QR.blocks[ver], eccLen = QR.eccCw[ver], raw = Math.floor(QR.rawBits[ver] / 8);
    var shortN = nb - raw % nb, shortLen = Math.floor(raw / nb), blocks = [], div = rsDivisor(eccLen), k = 0;
    for (var i = 0; i < nb; i++) {
      var dat = data.slice(k, k + shortLen - eccLen + (i < shortN ? 0 : 1)); k += dat.length;
      var ecc = rsRemainder(dat, div);
      if (i < shortN) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var out = [];
    for (var c = 0; c < blocks[0].length; c++) {
      blocks.forEach(function (b, j) { if (c !== shortLen - eccLen || j >= shortN) out.push(b[c]); });
    }
    return out;
  }

  function maskFn(m, x, y) {
    switch (m) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return x * y % 2 + x * y % 3 === 0;
      case 6: return (x * y % 2 + x * y % 3) % 2 === 0;
      default: return ((x + y) % 2 + x * y % 3) % 2 === 0;
    }
  }

  /** ระดับ M = 0b00 — คืนบิตรูปแบบ 15 บิต (ข้อมูล 5 บิต + BCH 10 บิต แล้ว XOR 0x5412) */
  function qrFormatBits(mask) {
    var data = mask, rem = data;                      // ระดับ M มีบิตระดับ = 00 จึงเท่ากับเลขมาสก์
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }

  function qrBuild(codewords, ver, mask) {
    var size = ver * 4 + 17, mod = [], fn = [], x, y, i;
    for (y = 0; y < size; y++) { mod.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
    function setFn(x, y, dark) { mod[y][x] = dark; fn[y][x] = true; }
    for (i = 0; i < size; i++) { setFn(6, i, i % 2 === 0); setFn(i, 6, i % 2 === 0); }
    function finder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy)), xx = cx + dx, yy = cy + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) setFn(xx, yy, d !== 2 && d !== 4);
      }
    }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    var ap = QR.align[ver], last = ap.length - 1;
    ap.forEach(function (ay, a) { ap.forEach(function (ax, b) {
      if ((a === 0 && b === 0) || (a === 0 && b === last) || (a === last && b === 0)) return;
      for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) setFn(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }); });
    function drawFormat(m) {
      var bits = qrFormatBits(m);
      function bit(n) { return ((bits >>> n) & 1) !== 0; }
      for (i = 0; i <= 5; i++) setFn(8, i, bit(i));
      setFn(8, 7, bit(6)); setFn(8, 8, bit(7)); setFn(7, 8, bit(8));
      for (i = 9; i < 15; i++) setFn(14 - i, 8, bit(i));
      for (i = 0; i < 8; i++) setFn(size - 1 - i, 8, bit(i));
      for (i = 8; i < 15; i++) setFn(8, size - 15 + i, bit(i));
      setFn(8, size - 8, true);
    }
    drawFormat(0);
    // วางข้อมูลเป็นซิกแซกจากมุมล่างขวา
    var k = 0, total = codewords.length * 8;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) for (var j = 0; j < 2; j++) {
        x = right - j; y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fn[y][x] && k < total) { mod[y][x] = ((codewords[k >>> 3] >>> (7 - (k & 7))) & 1) !== 0; k++; }
      }
    }
    for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (!fn[y][x] && maskFn(mask, x, y)) mod[y][x] = !mod[y][x];
    drawFormat(mask);
    return mod;
  }

  /** คะแนนโทษของลวดลาย (ยิ่งต่ำยิ่งอ่านง่าย) — ตัวถอดรหัสอ่านได้ทุกมาสก์ ใช้เลือกมาสก์ที่ดีที่สุดเท่านั้น */
  function qrPenalty(m) {
    var n = m.length, p = 0, x, y, run, line, i;
    var pat1 = [true, false, true, true, true, false, true, false, false, false, false];
    function scan(get) {
      for (var a = 0; a < n; a++) {
        run = 1;
        for (var b = 1; b < n; b++) {
          if (get(a, b) === get(a, b - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1;
        }
        for (var s = 0; s + 11 <= n; s++) {
          var f = true, r = true;
          for (i = 0; i < 11; i++) { var v = get(a, s + i); if (v !== pat1[i]) f = false; if (v !== pat1[10 - i]) r = false; }
          if (f || r) p += 40;
        }
      }
    }
    scan(function (a, b) { return m[a][b]; });
    scan(function (a, b) { return m[b][a]; });
    var dark = 0;
    for (y = 0; y < n; y++) for (x = 0; x < n; x++) {
      if (m[y][x]) dark++;
      if (x + 1 < n && y + 1 < n && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
    }
    line = Math.abs(dark * 20 - n * n * 10);
    p += Math.floor(line / (n * n)) * 10;
    return p;
  }

  /** ตารางโมดูลของ QR (true = จุดดำ) ขนาด (4*เวอร์ชัน+17) ยกเว้นขอบเงียบ */
  function qrMatrix(text) {
    var bytes = utf8Bytes(String(text)), ver;
    for (ver = 1; ver <= QR_MAX_VERSION; ver++) if (bytes.length + 2 <= QR.dataCw[ver]) break;
    if (ver > QR_MAX_VERSION) throw new Error('QR: ข้อความยาวเกินไป (' + bytes.length + ' ไบต์ รับได้ไม่เกิน ' + (QR.dataCw[QR_MAX_VERSION] - 2) + ')');
    var cw = qrInterleave(qrDataCodewords(bytes, ver), ver), best = null, bestP = Infinity;
    for (var mk = 0; mk < 8; mk++) {
      var mm = qrBuild(cw, ver, mk), pp = qrPenalty(mm);
      if (pp < bestP) { bestP = pp; best = mm; }
    }
    return best;
  }

  /** <svg> ของ QR พร้อมขอบเงียบ 2 โมดูล (พิมพ์บนพื้นขาวอยู่แล้ว) */
  function qrSvg(text, opts) {
    var m = qrMatrix(text), n = m.length, q = 2, d = '';
    for (var y = 0; y < n; y++) {
      var x = 0;
      while (x < n) {
        if (m[y][x]) { var e = x; while (e < n && m[y][e]) e++; d += 'M' + (x + q) + ' ' + (y + q) + 'h' + (e - x) + 'v1h-' + (e - x) + 'z'; x = e; } else x++;
      }
    }
    var s = n + q * 2;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + s + ' ' + s + '" shape-rendering="crispEdges"' +
      ((opts && opts.style) ? ' style="' + opts.style + '"' : '') + '><path d="' + d + '"/></svg>';
  }

  return {
    code128Modules: code128Modules, code128Checksum: code128Checksum, code128Values: code128Values, code128Svg: code128Svg, C128: C128,
    qrMatrix: qrMatrix, qrSvg: qrSvg, qrDataCodewords: qrDataCodewords, qrInterleave: qrInterleave, qrFormatBits: qrFormatBits, QR: QR, rsDivisor: rsDivisor, rsRemainder: rsRemainder
  };
});
