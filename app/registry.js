/**
 * ทะเบียนหนังสือและสมาชิก — ตรรกะล้วน ๆ (ไม่แตะ DOM) ใช้ได้ทั้งในหน้าเว็บและเทสต์ใน Node
 *  - parseCsv: อ่าน CSV/TSV (วางจาก Excel ได้) รองรับ BOM, เครื่องหมายคำพูด, ตัวเลขไทย
 *  - bookFromRow / memberFromRow: แปลง 1 แถวดิบ → แถวตาม schema + รายการข้อผิดพลาด/คำเตือน
 *  - planBooks / planMembers: เทียบกับข้อมูลเดิมเพื่อข้ามรายการซ้ำ
 *  - importBooks / importMembers: ส่งขึ้นระบบเป็นชุด ๆ ผ่าน action upsertMany
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GHTRegistry = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ต้องตรงกับ schema/tables.json — มีเทสต์เทียบ
  var ENUMS = {
    class_level: ['อ.1', 'อ.2', 'อ.3', 'ป.1', 'ป.2', 'ป.3', 'ป.4', 'ป.5', 'ป.6', 'ม.1', 'ม.2', 'ม.3', 'ม.4', 'ม.5', 'ม.6'],
    member_type: ['นักเรียน', 'ครู', 'บุคลากร', 'ชุมชน'],
    member_status: ['ปกติ', 'ระงับสิทธิ์', 'จบการศึกษา', 'ย้ายออก'],
    copy_source: ['ซื้อ', 'บริจาค', 'ได้รับจัดสรร'],
    copy_condition: ['ดี', 'ชำรุดเล็กน้อย', 'ชำรุดมาก'],
    copy_status: ['พร้อมยืม', 'ถูกยืม', 'จอง', 'ซ่อม', 'สูญหาย', 'จำหน่ายออก']
  };
  var SPECIAL_DEWEY = ['ด', 'ย', 'น', 'รส', 'อ'];
  var MAX_COPIES_PER_ROW = 50;
  var BATCH = 25;                       // ต้องไม่เกิน API_MAX_BATCH (30) ของหลังบ้าน

  /* ---------- ตัวช่วยข้อความ ---------- */

  function asciiDigits(s) { return String(s).replace(/[๐-๙]/g, function (c) { return String(c.charCodeAt(0) - 0x0E50); }); }
  function clean(v) { return v === undefined || v === null ? '' : asciiDigits(String(v)).replace(/\s+/g, ' ').trim(); }
  function cleanKeep(v) { return v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim(); }   // ไม่แปลงเลขไทย (ชื่อ/ข้อความ)
  function headerKey(h) { return String(h || '').replace(/^﻿/, '').toLowerCase().replace(/[\s_\-\.()]/g, ''); }

  /* ---------- CSV ---------- */

  /** คืน { headers, rows:[{หัว: ค่า, __line}] } — ตัวคั่นเดาจากบรรทัดแรก (, ; หรือ Tab) */
  function parseCsv(text) {
    text = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    var first = text.split('\n', 1)[0] || '';
    var delim = ',', bestN = 0;
    [['\t', (first.match(/\t/g) || []).length], [';', (first.match(/;/g) || []).length], [',', (first.match(/,/g) || []).length]]
      .forEach(function (d) { if (d[1] > bestN) { delim = d[0]; bestN = d[1]; } });
    var table = [], lines = [], row = [], cell = '', q = false, i = 0, c, ln = 1, rowLn = 1;
    function endRow() {
      row.push(cell); cell = '';
      if (row.some(function (x) { return x.trim() !== ''; })) { table.push(row); lines.push(rowLn); }
      row = [];
    }
    for (; i < text.length; i++) {
      c = text[i];
      if (c === '\n') ln++;
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
      } else if (c === '"' && cell === '') q = true;
      else if (c === delim) { row.push(cell); cell = ''; }
      else if (c === '\n') { endRow(); rowLn = ln; }
      else cell += c;
    }
    endRow();
    if (!table.length) return { headers: [], rows: [] };
    var headers = table[0].map(function (h) { return h.trim(); });
    return {
      headers: headers,
      rows: table.slice(1).map(function (r, n) {
        var o = { __line: lines[n + 1] };   // เลขบรรทัดจริงในไฟล์
        headers.forEach(function (h, k) { if (h) o[h] = r[k] === undefined ? '' : r[k]; });
        return o;
      })
    };
  }

  /** CSV ที่ครูโหลดไปแก้ใน Excel ได้ (มี BOM ให้ Excel อ่านภาษาไทยถูก) */
  function toCsv(headers, rows) {
    function q(v) { v = v === undefined || v === null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
    return '﻿' + [headers.map(q).join(',')].concat(rows.map(function (r) { return r.map(q).join(','); })).join('\r\n') + '\r\n';
  }

  /* ---------- ชื่อหัวคอลัมน์ที่รับ (ไทย/อังกฤษ) ---------- */

  var BOOK_ALIASES = {
    title: ['title', 'ชื่อเรื่อง', 'ชื่อหนังสือ', 'ชื่อ'],
    author: ['author', 'ผู้แต่ง', 'ผู้เขียน'],
    translator: ['translator', 'ผู้แปล'],
    publisher: ['publisher', 'สำนักพิมพ์', 'ผู้จัดพิมพ์'],
    pub_year: ['pubyear', 'ปีพิมพ์', 'ปีที่พิมพ์', 'พศ', 'ปี'],
    isbn: ['isbn'],
    edition: ['edition', 'พิมพ์ครั้งที่', 'ครั้งที่พิมพ์'],
    pages: ['pages', 'จำนวนหน้า', 'หน้า'],
    dewey_full: ['deweyfull', 'dewey', 'เลขหมู่', 'หมวดดิวอี้', 'เลขดิวอี้', 'หมู่'],
    author_code: ['authorcode', 'เลขผู้แต่ง', 'รหัสผู้แต่ง'],
    reading_level: ['readinglevel', 'ระดับการอ่าน', 'ระดับชั้น'],
    keywords: ['keywords', 'คำสำคัญ', 'คำค้น'],
    summary: ['summary', 'เรื่องย่อ', 'สรุป'],
    copies: ['copies', 'จำนวนเล่ม', 'จำนวน', 'เล่ม'],
    price: ['price', 'ราคา'],
    shelf: ['shelf', 'ที่เก็บ', 'ชั้นวาง', 'ตู้'],
    source: ['source', 'แหล่งที่มา', 'ที่มา'],
    acquired_date: ['acquireddate', 'วันที่ได้รับ', 'วันที่ลงทะเบียน'],
    condition: ['condition', 'สภาพ']
  };
  var MEMBER_ALIASES = {
    fullname: ['ชื่อสกุล', 'ชื่อนามสกุล', 'fullname', 'name'],
    student_code: ['studentcode', 'รหัสนักเรียน', 'เลขประจำตัว', 'เลขประจำตัวนักเรียน', 'รหัส'],
    prefix: ['prefix', 'คำนำหน้า', 'คำนำหน้าชื่อ'],
    first_name: ['firstname', 'ชื่อจริง', 'ชื่อ'],
    last_name: ['lastname', 'นามสกุล', 'สกุล'],
    nickname: ['nickname', 'ชื่อเล่น'],
    class_level: ['classlevel', 'ชั้น', 'ระดับชั้น', 'ชั้นเรียน'],
    room: ['room', 'ห้อง'],
    member_type: ['membertype', 'ประเภท', 'ประเภทสมาชิก'],
    guardian_contact: ['guardiancontact', 'ผู้ปกครอง', 'เบอร์ผู้ปกครอง', 'ติดต่อผู้ปกครอง', 'เบอร์โทร'],
    photo_url: ['photourl', 'photo', 'รูป', 'รูปถ่าย', 'ลิงก์รูป']
  };

  /** แปลงแถวดิบ (หัวคอลัมน์ไทย/อังกฤษ) → { field: ค่าดิบ } */
  function mapHeaders(raw, aliases) {
    var lookup = {};
    Object.keys(aliases).forEach(function (f) { aliases[f].forEach(function (a) { if (!(headerKey(a) in lookup)) lookup[headerKey(a)] = f; }); });
    var out = { __line: raw.__line, __mapped: true };
    var unknown = [];
    Object.keys(raw).forEach(function (h) {
      if (h === '__line' || h === '__mapped') return;
      var f = lookup[headerKey(h)];
      if (f) { if (out[f] === undefined || out[f] === '') out[f] = raw[h]; } else if (String(raw[h] || '').trim() !== '') unknown.push(h);
    });
    out.__unknown = unknown;
    return out;
  }

  /** หัวคอลัมน์ที่ระบบไม่รู้จัก (ไว้เตือนครู ไม่ใช่ข้อผิดพลาด) */
  function unknownHeaders(headers, aliases) {
    var known = {};
    Object.keys(aliases).forEach(function (f) { aliases[f].forEach(function (a) { known[headerKey(a)] = 1; }); });
    return headers.filter(function (h) { return h && !known[headerKey(h)]; });
  }

  /* ---------- ปรับค่าให้เป็นมาตรฐาน ---------- */

  /** '' = ว่าง, null = อ่านไม่ออก */
  function normalizeClass(v) {
    var s = clean(v).replace(/\s/g, '');
    if (!s) return '';
    var m = /^(?:ป|ป\.|ประถม(?:ศึกษา)?(?:ปีที่)?|p|grade)\.?([1-6])$/i.exec(s);
    if (m) return 'ป.' + m[1];
    m = /^(?:ม|ม\.|มัธยม(?:ศึกษา)?(?:ปีที่)?|m)\.?([1-6])$/i.exec(s);
    if (m) return 'ม.' + m[1];
    m = /^(?:อ|อ\.|อนุบาล(?:ปีที่)?|k)\.?([1-3])$/i.exec(s);
    if (m) return 'อ.' + m[1];
    return ENUMS.class_level.indexOf(s) >= 0 ? s : null;
  }
  function normalizeEnum(v, list, synonyms) {
    var s = cleanKeep(v);
    if (!s) return '';
    if (list.indexOf(s) >= 0) return s;
    if (synonyms && synonyms[s]) return synonyms[s];
    return null;
  }
  var MEMBER_TYPE_SYN = { 'นร': 'นักเรียน', 'นร.': 'นักเรียน', 'เด็ก': 'นักเรียน', 'อาจารย์': 'ครู', 'ครู/อาจารย์': 'ครู', 'เจ้าหน้าที่': 'บุคลากร', 'ผู้ปกครอง': 'ชุมชน' };
  var SOURCE_SYN = { 'จัดซื้อ': 'ซื้อ', 'รับบริจาค': 'บริจาค', 'จัดสรร': 'ได้รับจัดสรร', 'สพฐ': 'ได้รับจัดสรร', 'สพฐ.': 'ได้รับจัดสรร' };

  function deweyClassOf(full) {
    var s = clean(full);
    if (!s) return '';
    if (SPECIAL_DEWEY.indexOf(s) >= 0) return s;
    var m = /^(\d)\d{0,2}(\.\d+)?$/.exec(s);
    return m ? m[1] + '00' : null;
  }
  function buildCallNumber(deweyFull, authorCode, year) {
    if (!clean(deweyFull)) return '';
    return [clean(deweyFull), cleanKeep(authorCode), clean(year)].filter(Boolean).join(' ');
  }
  /** พยัญชนะตัวแรกของนามสกุลผู้แต่ง (ข้ามสระนำหน้า) — ครูแก้เองได้ */
  function suggestAuthorCode(author) {
    var parts = cleanKeep(author).split(' ').filter(Boolean);
    var s = parts.length ? parts[parts.length - 1] : '';
    var m = /[ก-ฮ]/.exec(s);
    return m ? m[0] : '';
  }

  /* ---------- หนังสือ ---------- */

  function bookFromRow(raw) {
    var r = raw.__mapped ? raw : mapHeaders(raw, BOOK_ALIASES);
    var errors = [], warnings = [];
    var title = cleanKeep(r.title);
    if (!title) errors.push('ไม่มีชื่อเรื่อง');
    var row = { title: title };
    ['author', 'translator', 'publisher', 'edition', 'keywords', 'summary', 'reading_level'].forEach(function (k) { if (cleanKeep(r[k])) row[k] = cleanKeep(r[k]); });
    if (clean(r.isbn)) row.isbn = clean(r.isbn).replace(/[\s-]/g, '');
    ['pub_year', 'pages'].forEach(function (k) {
      var v = clean(r[k]);
      if (!v) return;
      if (!/^\d+$/.test(v)) errors.push(k === 'pub_year' ? 'ปีพิมพ์ต้องเป็นตัวเลข' : 'จำนวนหน้าต้องเป็นตัวเลข'); else row[k] = Number(v);
    });
    if (row.pub_year && (row.pub_year < 1800 || row.pub_year > 2700)) warnings.push('ปีพิมพ์ ' + row.pub_year + ' ดูผิดปกติ');
    var full = clean(r.dewey_full);
    if (full) {
      var dc = deweyClassOf(full);
      if (dc === null) errors.push('เลขหมู่ "' + full + '" ไม่ถูกต้อง (ตัวอย่าง 895.911 หรือ 004 หรือ ด ย น รส อ)');
      else {
        // Excel ตัดเลข 0 นำหน้า (004 → 4, 25 → 25): เลขหมู่ดิวอี้มีอย่างน้อย 3 หลักเสมอ จึงเติม 0 คืน
        var padded = full.replace(/^(\d{1,2})(\.\d+)?$/, function (m, a, b) { return ('00' + a).slice(-3) + (b || ''); });
        if (padded !== full) { warnings.push('เลขหมู่ "' + full + '" เติมเป็น ' + padded + ' (Excel ตัดเลข 0 นำหน้า)'); full = padded; dc = deweyClassOf(full); }
        row.dewey_full = full; row.dewey_class = dc;
      }
    } else warnings.push('ไม่มีเลขหมู่ — จะไม่มีสีแถบและเลขเรียกหนังสือ');
    var ac = cleanKeep(r.author_code);
    if (!ac && row.author) ac = suggestAuthorCode(row.author);
    if (ac) row.author_code = ac;
    var cn = buildCallNumber(row.dewey_full, row.author_code, row.pub_year);
    if (cn) row.call_number = cn;

    var copies = 1;
    if (clean(r.copies)) {
      if (!/^\d+$/.test(clean(r.copies))) errors.push('จำนวนเล่มต้องเป็นตัวเลข');
      else copies = Number(clean(r.copies));
    }
    if (copies > MAX_COPIES_PER_ROW) errors.push('จำนวนเล่มเกิน ' + MAX_COPIES_PER_ROW + ' ต่อชื่อเรื่อง');
    var copy = {};
    if (clean(r.price)) { if (!/^\d+(\.\d+)?$/.test(clean(r.price))) errors.push('ราคาต้องเป็นตัวเลข'); else copy.price = Number(clean(r.price)); }
    if (cleanKeep(r.shelf)) copy.shelf = cleanKeep(r.shelf);
    var src = normalizeEnum(r.source, ENUMS.copy_source, SOURCE_SYN);
    if (src === null) errors.push('แหล่งที่มาต้องเป็น ' + ENUMS.copy_source.join('/')); else if (src) copy.source = src;
    var cond = normalizeEnum(r.condition, ENUMS.copy_condition);
    if (cond === null) errors.push('สภาพต้องเป็น ' + ENUMS.copy_condition.join('/')); else if (cond) copy.condition = cond;
    var ad = clean(r.acquired_date);
    if (ad) { if (!/^\d{4}-\d{2}-\d{2}$/.test(ad)) errors.push('วันที่ได้รับต้องเป็น ปปปป-ดด-วว'); else copy.acquired_date = ad; }
    return { line: raw.__line || 0, row: row, copy: copy, copies: copies, errors: errors, warnings: warnings, unknown: r.__unknown || [] };
  }

  function normTitle(s) { return cleanKeep(s).toLowerCase().replace(/\s/g, ''); }

  /** action: create | attach (มีชื่อเรื่องแต่ยังไม่มีตัวเล่ม) | skip (ซ้ำ) | error */
  function planBooks(rawRows, existingBooks, existingCopies) {
    var byIsbn = {}, byTitle = {}, hasCopy = {};
    (existingCopies || []).forEach(function (c) { hasCopy[c.book_id] = true; });
    (existingBooks || []).forEach(function (b) {
      if (b.isbn) byIsbn[clean(b.isbn)] = b;
      byTitle[normTitle(b.title) + '|' + normTitle(b.author)] = b;
    });
    var seen = {};
    return rawRows.map(function (raw) {
      var p = bookFromRow(raw);
      if (p.errors.length) { p.action = 'error'; return p; }
      var tk = normTitle(p.row.title) + '|' + normTitle(p.row.author);
      var key = p.row.isbn || tk;
      var hit = (p.row.isbn && byIsbn[p.row.isbn]) || byTitle[tk];
      if (seen[key] || seen[tk]) { p.action = 'skip'; p.reason = 'ซ้ำกับบรรทัด ' + (seen[key] || seen[tk]) + ' ในไฟล์เดียวกัน'; return p; }
      seen[key] = p.line; seen[tk] = p.line;
      if (hit) {
        if (hasCopy[hit.book_id]) { p.action = 'skip'; p.reason = 'มีในระบบแล้ว (' + hit.book_id + ')'; }
        else { p.action = 'attach'; p.book_id = hit.book_id; p.reason = 'มีชื่อเรื่องแล้วแต่ยังไม่มีตัวเล่ม'; }
        return p;
      }
      p.action = 'create';
      return p;
    });
  }

  /* ---------- สมาชิก ---------- */

  var PREFIXES = ['เด็กชาย', 'เด็กหญิง', 'ด.ช.', 'ด.ญ.', 'ดช.', 'ดญ.', 'นางสาว', 'น.ส.', 'นาง', 'นาย', 'ครู'];
  var PREFIX_SHORT = { 'เด็กชาย': 'ด.ช.', 'เด็กหญิง': 'ด.ญ.', 'ดช.': 'ด.ช.', 'ดญ.': 'ด.ญ.', 'นางสาว': 'น.ส.' };

  function splitFullName(s) {
    s = cleanKeep(s);
    var prefix = '';
    for (var i = 0; i < PREFIXES.length; i++) {
      if (s.indexOf(PREFIXES[i]) === 0) { prefix = PREFIXES[i]; s = s.slice(prefix.length).trim(); break; }
    }
    var parts = s.split(' ');
    return { prefix: PREFIX_SHORT[prefix] || prefix, first_name: parts[0] || '', last_name: parts.slice(1).join(' ') };
  }

  function memberFromRow(raw) {
    var r = raw.__mapped ? raw : mapHeaders(raw, MEMBER_ALIASES);
    var errors = [], warnings = [];
    var row = {};
    var fn = cleanKeep(r.first_name);
    if (cleanKeep(r.fullname) && !fn) {
      var n = splitFullName(r.fullname);
      row.prefix = n.prefix; row.first_name = n.first_name; row.last_name = n.last_name;
      if (cleanKeep(r.prefix)) row.prefix = cleanKeep(r.prefix);
    } else if (fn && !cleanKeep(r.prefix) && PREFIXES.some(function (p) { return fn.indexOf(p) === 0 && fn.length > p.length; })) {
      var n2 = splitFullName(fn + (cleanKeep(r.last_name) ? ' ' + cleanKeep(r.last_name) : ''));
      row.prefix = n2.prefix; row.first_name = n2.first_name; row.last_name = n2.last_name;
    } else {
      row.prefix = cleanKeep(r.prefix); row.first_name = fn; row.last_name = cleanKeep(r.last_name);
    }
    if (!row.first_name) errors.push('ไม่มีชื่อ');
    if (cleanKeep(r.nickname)) row.nickname = cleanKeep(r.nickname);
    if (clean(r.room)) row.room = clean(r.room);
    if (clean(r.guardian_contact)) row.guardian_contact = clean(r.guardian_contact);
    if (/^(https?:\/\/|data:image\/(png|jpe?g|gif|webp);)/i.test(clean(r.photo_url))) row.photo_url = clean(r.photo_url);
    if (clean(r.student_code)) row.student_code = clean(r.student_code);
    var cls = normalizeClass(r.class_level);
    if (cls === null) errors.push('ชั้น "' + cleanKeep(r.class_level) + '" อ่านไม่ออก (ใช้ อ.1-อ.3, ป.1-ป.6 หรือ ม.1-ม.6)'); else if (cls) row.class_level = cls;
    var type = normalizeEnum(r.member_type, ENUMS.member_type, MEMBER_TYPE_SYN);
    if (type === null) errors.push('ประเภทต้องเป็น ' + ENUMS.member_type.join('/'));
    else row.member_type = type || (row.class_level ? 'นักเรียน' : '');
    if (!row.member_type && !errors.length) errors.push('ระบุประเภท (นักเรียน/ครู/บุคลากร) หรือชั้น');
    if (row.member_type === 'นักเรียน' && !row.class_level) warnings.push('นักเรียนไม่มีชั้น');
    Object.keys(row).forEach(function (k) { if (row[k] === '') delete row[k]; });
    return { line: raw.__line || 0, row: row, errors: errors, warnings: warnings, unknown: r.__unknown || [] };
  }

  function memberKey(m) { return [cleanKeep(m.first_name), cleanKeep(m.last_name), cleanKeep(m.class_level)].join('|'); }

  function planMembers(rawRows, existingMembers) {
    var byCode = {}, byName = {};
    (existingMembers || []).forEach(function (m) {
      if (m.student_code) byCode[clean(m.student_code)] = m;
      byName[memberKey(m)] = m;
    });
    var seen = {};
    return rawRows.map(function (raw) {
      var p = memberFromRow(raw);
      if (p.errors.length) { p.action = 'error'; return p; }
      var hit = (p.row.student_code && byCode[p.row.student_code]) || byName[memberKey(p.row)];
      var key = p.row.student_code || memberKey(p.row);
      if (seen[key]) { p.action = 'skip'; p.reason = 'ซ้ำกับบรรทัด ' + seen[key] + ' ในไฟล์เดียวกัน'; return p; }
      seen[key] = p.line;
      if (hit) { p.action = 'skip'; p.reason = 'มีในระบบแล้ว (' + hit.member_id + ')'; return p; }
      p.action = 'create';
      return p;
    });
  }

  /* ---------- ส่งขึ้นระบบ ---------- */

  function chunk(arr, n) { var out = []; for (var i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; }

  /** ส่งเป็นชุด ๆ คืน results ตรงลำดับ; เครือข่ายหลุดกลางทาง → หยุด (ที่เหลือเป็น undefined) */
  function sendItems(api, items, onProgress) {
    var results = new Array(items.length), batches = chunk(items.map(function (it, i) { return { it: it, i: i }; }), BATCH), done = 0;
    function next(k) {
      if (k >= batches.length) return Promise.resolve({ results: results, stopped: null });
      var b = batches[k];
      return api.call({ action: 'upsertMany', items: b.map(function (x) { return x.it; }) }).then(function (res) {
        if (res.network) return { results: results, stopped: 'ติดต่อระบบไม่ได้ — เน็ตหลุดหรือระบบตอบช้าเกินไป' };
        if (!res.ok) {
          var code = res.error && res.error.code;
          return { results: results, stopped: code === 'UNAUTHORIZED' ? 'รหัสเชื่อมต่อใช้ไม่ได้' : code === 'UNKNOWN_ACTION' ? 'ระบบหลังบ้านยังเป็นรุ่นเก่า (ไม่รองรับการเพิ่มหลายรายการ) — ต้องอัปเดตหลังบ้านก่อน' : (res.error && res.error.message) || 'เกิดข้อผิดพลาด' };
        }
        b.forEach(function (x, j) { results[x.i] = res.data.results[j]; });
        done += b.length;
        if (onProgress) onProgress(done, items.length);
        return next(k + 1);
      });
    }
    return next(0);
  }

  /** เพิ่มชื่อเรื่อง (create) แล้วเพิ่มตัวเล่มของทุกแถวที่ create/attach */
  function importBooks(api, plan, onProgress) {
    var todo = plan.filter(function (p) { return p.action === 'create' || p.action === 'attach'; });
    var creates = todo.filter(function (p) { return p.action === 'create'; });
    var out = { books_created: 0, copies_created: 0, copy_ids: [], book_ids: [], failed: [], stopped: null };
    return sendItems(api, creates.map(function (p) { return { table: 'Books', row: p.row }; }), function (d, t) { if (onProgress) onProgress('ชื่อเรื่อง', d, t); })
      .then(function (r1) {
        creates.forEach(function (p, i) {
          var x = r1.results[i];
          if (!x) return;
          if (x.ok) { p.book_id = x.id; out.books_created++; out.book_ids.push(x.id); } else out.failed.push({ line: p.line, message: x.message });
        });
        if (r1.stopped) { out.stopped = r1.stopped; return out; }
        var items = [], owners = [];
        todo.forEach(function (p) {
          if (!p.book_id) return;
          for (var k = 0; k < p.copies; k++) { items.push({ table: 'Copies', row: Object.assign({ book_id: p.book_id }, p.copy) }); owners.push(p); }
        });
        return sendItems(api, items, function (d, t) { if (onProgress) onProgress('ตัวเล่ม', d, t); }).then(function (r2) {
          items.forEach(function (it, i) {
            var x = r2.results[i];
            if (!x) return;
            if (x.ok) { out.copies_created++; out.copy_ids.push(x.id); } else out.failed.push({ line: owners[i].line, message: x.message });
          });
          if (r2.stopped) out.stopped = r2.stopped;
          return out;
        });
      });
  }

  function importMembers(api, plan, onProgress) {
    var todo = plan.filter(function (p) { return p.action === 'create'; });
    var out = { members_created: 0, member_ids: [], failed: [], stopped: null };
    return sendItems(api, todo.map(function (p) { return { table: 'Members', row: p.row }; }), function (d, t) { if (onProgress) onProgress('สมาชิก', d, t); })
      .then(function (r) {
        todo.forEach(function (p, i) {
          var x = r.results[i];
          if (!x) return;
          if (x.ok) { out.members_created++; out.member_ids.push(x.id); } else out.failed.push({ line: p.line, message: x.message });
        });
        if (r.stopped) out.stopped = r.stopped;
        return out;
      });
  }

  /** ไฟล์ตัวอย่างให้ครูโหลดไปกรอก */
  var BOOK_TEMPLATE = {
    headers: ['ชื่อเรื่อง', 'ผู้แต่ง', 'สำนักพิมพ์', 'ปีพิมพ์', 'เลขหมู่', 'จำนวนเล่ม', 'ราคา', 'ที่เก็บ', 'แหล่งที่มา'],
    rows: [['คอมพิวเตอร์สำหรับเด็ก', 'วิทยา เก่งกล้า', 'สำนักพิมพ์ตัวอย่าง', '2565', '004', '2', '160', 'ตู้ 1 ชั้น 2', 'บริจาค']]
  };
  var MEMBER_TEMPLATE = {
    headers: ['รหัสนักเรียน', 'คำนำหน้า', 'ชื่อ', 'นามสกุล', 'ชื่อเล่น', 'ชั้น', 'ห้อง', 'ประเภท'],
    rows: [['6901', 'ด.ช.', 'สมชาย', 'ใจดี', 'ชาย', 'ป.4', '1', 'นักเรียน'], ['', 'นาง', 'สมศรี', 'รักเรียน', '', '', '', 'ครู']]
  };

  return {
    ENUMS: ENUMS, BATCH: BATCH, BOOK_ALIASES: BOOK_ALIASES, MEMBER_ALIASES: MEMBER_ALIASES,
    parseCsv: parseCsv, toCsv: toCsv, unknownHeaders: unknownHeaders, mapHeaders: mapHeaders,
    normalizeClass: normalizeClass, deweyClassOf: deweyClassOf, buildCallNumber: buildCallNumber, suggestAuthorCode: suggestAuthorCode,
    splitFullName: splitFullName, bookFromRow: bookFromRow, memberFromRow: memberFromRow,
    planBooks: planBooks, planMembers: planMembers, importBooks: importBooks, importMembers: importMembers,
    BOOK_TEMPLATE: BOOK_TEMPLATE, MEMBER_TEMPLATE: MEMBER_TEMPLATE
  };
});
