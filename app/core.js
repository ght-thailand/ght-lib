/**
 * แกนตรรกะของหน้าเว็บยืม-คืน (ไม่แตะ DOM / IndexedDB / fetch โดยตรง จึงทดสอบใน Node ได้)
 * app/app.src.html ฝังไฟล์นี้ลงใน app/app.html ด้วย node scripts/build-app.js
 *
 *  - รหัสบาร์โค้ด + แก้อาการเครื่องสแกนพิมพ์ภาษาไทย (คีย์บอร์ดเกษมณีย์)
 *  - นโยบายยืม-คืน (หน้าเว็บตัดสิน เซิร์ฟเวอร์ตรวจแค่ความถูกต้องของข้อมูล — docs/02-api.md)
 *  - createEngine: เครื่องสถานะหน้าจอยืม-คืน (ทำงานกับสำเนาข้อมูลในเครื่อง)
 *  - createSync: คิวส่งรายการ + ดึงข้อมูลล่าสุด (ทนเน็ตหลุด ส่งซ้ำได้ปลอดภัยเพราะ loan_id)
 *  - createApiClient: เรียก Web App ด้วย POST แบบ text/plain
 *  - updateBackend: อัปเดตโค้ดหลังบ้านของโรงเรียนผ่าน Apps Script API (หน้าเว็บส่ง token ของครูเจ้าของไฟล์)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GHTCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SUPPORTED_API_VERSION = 1;
  var DAY_MS = 86400000;
  var TZ_OFFSET_MS = 7 * 3600 * 1000; // Asia/Bangkok

  /* ---------- รหัสบาร์โค้ด (ตรงกับ src/Barcode.js — มีเทสต์เทียบ) ---------- */

  function charValue(ch) {
    var c = ch.charCodeAt(0);
    if (c >= 48 && c <= 57) return c - 48;
    if (c >= 65 && c <= 90) return c - 55;
    return -1;
  }
  function checkDigit(body) {
    var s = 0;
    for (var i = 0; i < body.length; i++) s += charValue(body.charAt(i)) * (i % 2 === 0 ? 3 : 1);
    return (10 - (s % 10)) % 10;
  }

  // คีย์บอร์ดไทย (เกษมณีย์) → ตัวอักษรบนแป้นเดียวกันตอนเป็นอังกฤษ
  // เครื่องสแกน USB พิมพ์เหมือนคนกดแป้น ถ้าเครื่องเปิดภาษาไทยค้างไว้ รหัสจะกลายเป็นตัวไทย
  var KEDMANEE = {
    'ๅ': '1', '/': '2', '-': '3', 'ภ': '4', 'ถ': '5', 'ุ': '6', 'ึ': '7', 'ค': '8', 'ต': '9', 'จ': '0',
    'ๆ': 'Q', 'ไ': 'W', 'ำ': 'E', 'พ': 'R', 'ะ': 'T', 'ั': 'Y', 'ี': 'U', 'ร': 'I', 'น': 'O', 'ย': 'P',
    'ฟ': 'A', 'ห': 'S', 'ก': 'D', 'ด': 'F', 'เ': 'G', '้': 'H', '่': 'J', 'า': 'K', 'ส': 'L',
    'ผ': 'Z', 'ป': 'X', 'แ': 'C', 'อ': 'V', 'ิ': 'B', 'ื': 'N', 'ท': 'M',
    // ตัวพิมพ์ใหญ่ (กด Shift) และเลขแถวบน
    '๐': 'Q', '"': 'W', 'ฎ': 'E', 'ฑ': 'R', 'ธ': 'T', 'ํ': 'Y', '๊': 'U', 'ณ': 'I', 'ฯ': 'O', 'ญ': 'P',
    'ฤ': 'A', 'ฆ': 'S', 'ฏ': 'D', 'โ': 'F', 'ฌ': 'G', '็': 'H', '๋': 'J', 'ษ': 'K', 'ศ': 'L',
    '(': 'Z', ')': 'X', 'ฉ': 'C', 'ฮ': 'V', 'ฺ': 'B', '์': 'N', '?': 'M',
    '๑': '1', '๒': '2', '๓': '3', '๔': '4', '฿': '5'
  };

  /** ทำความสะอาดข้อความที่สแกน/พิมพ์เข้ามา: ตัดช่องว่าง/ตัวควบคุม แปลงตัวไทยจากแป้นกลับ แล้วทำเป็นตัวพิมพ์ใหญ่ */
  function normalizeScan(raw) {
    var s = String(raw == null ? '' : raw).replace(/[\s\u0000-\u001f​]/g, '');
    if (/[฀-๿฿]/.test(s)) {
      s = s.split('').map(function (ch) { return KEDMANEE[ch] || ch; }).join('');
    }
    return s.toUpperCase();
  }

  /** รหัสบนบัตรเดิมของโรงเรียน เทียบแบบไม่สนตัวคั่นและตัวพิมพ์: "std_28439" → "STD28439" */
  function cardKey(code) { return String(code == null ? '' : code).toUpperCase().replace(/[^A-Z0-9]/g, ''); }

  /** @returns {{type:'B'|'M', school:string, code:string}|null} */
  function parseCode(raw) {
    var s = normalizeScan(raw);
    if (!/^[BM][A-Z]{3}\d{7}\d$/.test(s)) return null;
    if (checkDigit(s.slice(0, 11)) !== Number(s.charAt(11))) return null;
    return { type: s.charAt(0), school: s.slice(1, 4), code: s };
  }

  /* ---------- วันที่ (เขตเวลา Asia/Bangkok เหมือนหลังบ้าน) ---------- */

  function bangkokDate(now) { return new Date(now.getTime() + TZ_OFFSET_MS).toISOString().slice(0, 10); }
  function bangkokIso(now) { return new Date(now.getTime() + TZ_OFFSET_MS).toISOString().slice(0, 19) + '+07:00'; }
  function dayNumber(dateStr) { return Date.UTC(+dateStr.slice(0, 4), +dateStr.slice(5, 7) - 1, +dateStr.slice(8, 10)) / DAY_MS; }
  function addDays(dateStr, n) { return new Date((dayNumber(dateStr) + n) * DAY_MS).toISOString().slice(0, 10); }
  function daysBetween(fromStr, toStr) { return dayNumber(toStr) - dayNumber(fromStr); }
  var THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  function formatThaiDate(dateStr) { return Number(dateStr.slice(8, 10)) + ' ' + THAI_MONTHS[Number(dateStr.slice(5, 7)) - 1]; }

  /* ---------- นโยบาย ---------- */

  function groupOf(member) {
    if (member.member_type !== 'นักเรียน') return 'staff';
    var cls = member.class_level || '';
    if (cls.indexOf('อ.') === 0) return 'kindergarten';
    if (cls.indexOf('ม.') === 0) return 'p4_6';
    var n = Number((cls.match(/\d/) || [0])[0]);
    return n <= 3 ? 'p1_3' : 'p4_6';
  }
  function rule(settings, member, key) { return Number(settings[key + '_' + groupOf(member)]); }

  function memberName(m) { return [m.prefix, m.first_name, m.last_name].filter(Boolean).join(' '); }
  function memberNick(m) { return m.nickname || m.first_name || ''; }

  /* ---------- เครื่องสถานะหน้าจอยืม-คืน ---------- */

  /**
   * opts: { now: ()=>Date, newLoanId: ()=>string, device: string }
   * scan()/finishSession() คืนรายการที่ต้องส่งหลังบ้าน (ops) ให้ผู้เรียกใส่คิว
   */
  function createEngine(opts) {
    var now = opts.now || function () { return new Date(); };
    var newLoanId = opts.newLoanId;
    var device = opts.device || '';

    var settings = {}, books = {}, copies = {}, members = {}, loans = [];
    var byCardCode = {};   // รหัสบนบัตรเดิมของโรงเรียน (ช่อง student_code) → [member_id]
    var hasData = false;
    var session = { memberId: null, items: [] };   // items: {kind, copy_id, due_date?, lateDays?}
    var message = null;

    function index(list, key) { var o = {}; (list || []).forEach(function (r) { o[r[key]] = r; }); return o; }
    function today() { return bangkokDate(now()); }
    function say(kind, icon, text, sub) { message = { kind: kind, icon: icon, text: text, sub: sub || '' }; }
    function loansOf(id) { return loans.filter(function (l) { return l.member_id === id; }); }
    function overdueOf(id) { var t = today(); return loansOf(id).filter(function (l) { return l.due_date < t; }); }
    function bookOf(copy) { return books[copy.book_id] || { title: '(ไม่พบชื่อเรื่อง)', dewey_class: '', call_number: '' }; }
    function colorOf(book) { return settings['color_' + book.dewey_class] || '#9E9E9E'; }
    function currentMember() { return session.memberId ? members[session.memberId] || null : null; }

    function setData(snap) {
      settings = snap.settings || {};
      books = index(snap.books, 'book_id');
      copies = index(snap.copies, 'copy_id');
      members = index(snap.members, 'member_id');
      byCardCode = {};
      (snap.members || []).forEach(function (m) {
        var k = cardKey(m.student_code);
        if (k) (byCardCode[k] = byCardCode[k] || []).push(m.member_id);
      });
      loans = (snap.loans || []).map(function (l) { return Object.assign({}, l); });
      hasData = true;
    }

    function scan(raw) {
      if (!String(raw || '').trim()) return [];
      if (!hasData) { say('bad', '⏳', 'ยังไม่มีข้อมูลในเครื่อง', 'ต้องเชื่อมอินเทอร์เน็ตดึงข้อมูลห้องสมุดครั้งแรกก่อน'); return []; }
      var p = parseCode(raw);
      if (!p) return scanSchoolCard(raw);
      if (p.school !== settings.school_code) { say('bad', '✖', 'รหัสนี้ไม่ใช่ของโรงเรียนนี้', 'รหัสโรงเรียนในบาร์โค้ดไม่ตรงกับที่ตั้งไว้'); return []; }
      return p.type === 'M' ? scanMember(p.code) : scanCopy(p.code);
    }

    // บัตรเดิมของโรงเรียน เช่น QR "STD_28439": ตรงกับช่องรหัสนักเรียนทั้งรหัส หรือตรงเฉพาะตัวเลข (ถ้ามีคนเดียว)
    function scanSchoolCard(raw) {
      var k = cardKey(normalizeScan(raw)), digits = k.replace(/\D/g, '');
      var ids = byCardCode[k] || (digits && digits !== k ? byCardCode[digits] : null) || [];
      if (ids.length === 1) return scanMember(ids[0]);
      if (ids.length > 1) { say('bad', '✖', 'รหัสนี้ตรงกับสมาชิกหลายคน', 'ให้ครูแก้ช่องรหัสนักเรียนในทะเบียนสมาชิกเป็นรหัสเต็มตามบัตร'); return []; }
      say('bad', '✖', 'อ่านรหัสไม่ได้', 'ลองสแกนใหม่อีกครั้ง หรือพิมพ์รหัสให้ครบ 12 ตัว');
      return [];
    }

    function scanMember(id) {
      var m = members[id];
      if (!m) { say('bad', '✖', 'ไม่พบสมาชิกคนนี้', 'ให้ครูตรวจสอบรหัสบัตรในทะเบียนสมาชิก'); return []; }
      session = { memberId: id, items: [] };
      var nick = memberNick(m);
      if (m.status !== 'ปกติ') say('bad', '⛔', nick + ' ถูกระงับสิทธิ์ยืม', 'ยังคืนหนังสือได้ แต่ยืมเล่มใหม่ไม่ได้ — ให้ครูแก้ไขสถานะ');
      else if (overdueOf(id).length && settings.suspend_when_overdue === 'true') say('warn', '⏰', 'สวัสดี ' + nick + ' — มีเล่มเกินกำหนด', 'ต้องคืนเล่มที่เกินกำหนดก่อน จึงจะยืมเล่มใหม่ได้');
      else say('ok', '👋', 'สวัสดี ' + nick, 'สแกนหนังสือที่ต้องการยืมได้เลย');
      return [];
    }

    function scanCopy(id) {
      var c = copies[id];
      if (!c) { say('bad', '✖', 'ไม่พบหนังสือเล่มนี้ในระบบ', 'สติกเกอร์อาจยังไม่ได้ลงทะเบียน'); return []; }
      var b = bookOf(c), member = currentMember(), t = today();
      var out = loans.filter(function (l) { return l.copy_id === id; })[0];

      if (out) {                                   // เล่มที่ถูกยืมอยู่ → คืน
        loans = loans.filter(function (l) { return l !== out; });
        if (c.status === 'ถูกยืม') c.status = 'พร้อมยืม';
        var late = Math.max(0, daysBetween(out.due_date, t));
        var fine = late * (Number(settings.fine_per_day) || 0);
        session.items.unshift({ kind: 'return', copy_id: id, lateDays: late });
        var who = members[out.member_id];
        var other = member && member.member_id !== out.member_id && who ? ' (ยืมโดย ' + memberNick(who) + ')' : '';
        if (late) say('warn', '↩', 'คืนแล้ว — ช้าไป ' + late + ' วัน', b.title + other + (fine ? ' · ค่าปรับ ' + fine + ' บาท' : ' · ไม่มีค่าปรับ ขอบคุณที่นำมาคืนนะ'));
        else say('ok', '↩', 'คืนแล้ว', b.title + other);
        return [{ type: 'return', copy_id: id, returned_at: bangkokIso(now()), fine: fine, device: device }];
      }

      if (!member) { say('warn', '👆', 'สแกนบัตรนักเรียนก่อนนะ', 'เล่มนี้ยังไม่ได้ถูกยืม — ต้องรู้ก่อนว่าใครยืม'); return []; }
      var nick = memberNick(member);
      if (c.status === 'ซ่อม') { say('bad', '🔧', 'เล่มนี้ส่งซ่อมอยู่', 'ยืมไม่ได้ในตอนนี้ — ' + b.title); return []; }
      if (c.status !== 'พร้อมยืม') { say('bad', '✖', 'เล่มนี้ยืมไม่ได้ (' + c.status + ')', b.title); return []; }
      if (b.dewey_class === 'อ') { say('bad', '📖', 'หนังสืออ้างอิง อ่านในห้องสมุดเท่านั้น', 'ห้ามยืมออก — ' + b.title); return []; }
      if (member.status !== 'ปกติ') { say('bad', '⛔', nick + ' ถูกระงับสิทธิ์ยืม', 'ให้ครูแก้ไขสถานะก่อน'); return []; }
      if (overdueOf(member.member_id).length && settings.suspend_when_overdue === 'true') { say('warn', '⏰', 'ยังมีเล่มเกินกำหนด', 'คืนเล่มที่เกินกำหนดก่อน แล้วจึงยืมเล่มใหม่ได้'); return []; }
      var max = rule(settings, member, 'loan_max_items');
      if (loansOf(member.member_id).length >= max) { say('bad', '✋', 'ยืมครบ ' + max + ' เล่มแล้ว', 'คืนเล่มเดิมก่อน จึงยืมเล่มใหม่ได้'); return []; }

      var due = addDays(t, rule(settings, member, 'loan_days'));
      var loanId = newLoanId();
      var borrowedAt = bangkokIso(now());
      loans.push({ loan_id: loanId, copy_id: id, member_id: member.member_id, borrowed_at: borrowedAt, due_date: due, returned_at: '', renew_count: 0, status: 'ยืมอยู่' });
      c.status = 'ถูกยืม';
      session.items.unshift({ kind: 'borrow', copy_id: id, due_date: due });
      say('ok', '✔', 'ยืมสำเร็จ — คืนภายใน ' + formatThaiDate(due), b.title);
      return [{ type: 'borrow', loan_id: loanId, copy_id: id, member_id: member.member_id, due_date: due, borrowed_at: borrowedAt, device: device }];
    }

    /**
     * ตรวจว่ารายการยืมนี้ต่ออายุได้ไหม — กำหนดใหม่ = วันนี้ + จำนวนวันยืมของกลุ่ม
     * ต่อไม่ได้เมื่อ: สมาชิกถูกระงับ, เล่มเกินกำหนดแล้ว (ต้องคืนก่อน), ต่อครบจำนวนครั้งแล้ว,
     * หรือกำหนดใหม่ไม่ได้เลื่อนออกไป (เช่น เพิ่งยืม/เพิ่งต่อวันนี้)
     */
    function renewCheck(loan, member) {
      var t = today(), max = rule(settings, member, 'renew_max'), used = Number(loan.renew_count || 0);
      var due = addDays(t, rule(settings, member, 'loan_days'));
      var out = { due: due, left: Math.max(0, max - used), max: max, ok: false, why: '' };
      if (member.status !== 'ปกติ') out.why = 'สมาชิกถูกระงับสิทธิ์ยืม';
      else if (loan.due_date < t) out.why = 'เกินกำหนดแล้ว ต้องคืนก่อน';
      else if (max <= 0) out.why = 'กลุ่มนี้ต่ออายุไม่ได้';
      else if (used >= max) out.why = 'ต่ออายุครบ ' + max + ' ครั้งแล้ว';
      else if (due <= loan.due_date) out.why = 'เพิ่งยืม/เพิ่งต่ออายุ ยังไม่ต้องต่อ';
      else out.ok = true;
      return out;
    }

    /** ต่ออายุเล่มที่สมาชิกที่สแกนบัตรอยู่ยืมไว้ (กดปุ่มในการ์ดผู้ยืม) */
    function renew(loanId) {
      var member = currentMember();
      var loan = loans.filter(function (l) { return l.loan_id === loanId; })[0];
      if (!member || !loan || loan.member_id !== member.member_id) { say('bad', '✖', 'ต่ออายุไม่ได้', 'สแกนบัตรของผู้ยืมเล่มนี้ก่อน'); return []; }
      var c = copies[loan.copy_id], b = c ? bookOf(c) : { title: loan.copy_id };
      var chk = renewCheck(loan, member);
      if (!chk.ok) { say('bad', '✖', 'ต่ออายุไม่ได้ — ' + chk.why, b.title); return []; }
      loan.due_date = chk.due;
      loan.renew_count = Number(loan.renew_count || 0) + 1;
      session.items.unshift({ kind: 'renew', copy_id: loan.copy_id, due_date: chk.due });
      say('ok', '🔁', 'ต่ออายุแล้ว — คืนภายใน ' + formatThaiDate(chk.due), b.title + (chk.left - 1 > 0 ? ' · ต่อได้อีก ' + (chk.left - 1) + ' ครั้ง' : ' · ครั้งสุดท้ายแล้ว'));
      return [{ type: 'renew', loan_id: loanId, due_date: chk.due, device: device }];
    }

    /** จบรายการของคนนี้ (กด "เสร็จแล้ว" หรือครบเวลานับถอยหลัง) */
    function finishSession(info) {
      var n = session.items.length;
      session = { memberId: null, items: [] };
      say('info', '💾', 'บันทึกเรียบร้อย' + (n ? ' ' + n + ' รายการ' : ''),
        (info && info.offline ? 'เก็บไว้ในเครื่องแล้ว จะส่งขึ้นระบบเมื่อมีอินเทอร์เน็ต · ' : '') + 'พร้อมรับคนถัดไป');
    }

    function hasActiveSession() { return !!(session.memberId || session.items.length); }

    /** ข้อมูลสำหรับวาดหน้าจอ */
    function view() {
      var t = today(), m = currentMember();
      var step = !m && !session.items.length ? 1 : session.items.length ? 3 : 2;
      function itemView(it) {
        var c = copies[it.copy_id], b = c ? bookOf(c) : { title: it.copy_id, call_number: '', dewey_class: '' };
        return { kind: it.kind, title: b.title, call: b.call_number, color: colorOf(b), due: it.due_date ? formatThaiDate(it.due_date) : '', lateDays: it.lateDays || 0 };
      }
      var memberView = null;
      if (m) {
        var mine = loansOf(m.member_id), max = rule(settings, m, 'loan_max_items');
        memberView = {
          id: m.member_id, name: memberName(m), nick: memberNick(m), cls: m.class_level || m.member_type, status: m.status,
          max: max, days: rule(settings, m, 'loan_days'), fine: Number(settings.fine_per_day) || 0,
          loans: mine.map(function (l) {
            var c = copies[l.copy_id], b = c ? bookOf(c) : { title: l.copy_id, dewey_class: '' };
            var chk = renewCheck(l, m);
            return { loan_id: l.loan_id, title: b.title, color: colorOf(b), due: formatThaiDate(l.due_date), lateDays: Math.max(0, daysBetween(l.due_date, t)),
              canRenew: chk.ok, renewLeft: chk.left, renewDue: formatThaiDate(chk.due), renewWhy: chk.why };
          })
        };
      }
      return {
        hasData: hasData, school: settings.school_name || '', step: step, message: message,
        autoConfirmMs: (Number(settings.auto_confirm_seconds) || 5) * 1000,
        member: memberView, items: session.items.map(itemView)
      };
    }

    function getData() {
      function vals(o) { return Object.keys(o).map(function (k) { return o[k]; }); }
      return { settings: settings, books: vals(books), copies: vals(copies), members: vals(members), loans: loans.map(function (l) { return Object.assign({}, l); }), hasData: hasData };
    }

    return { setData: setData, getData: getData, scan: scan, renew: renew, finishSession: finishSession, hasActiveSession: hasActiveSession, view: view };
  }

  /* ---------- ที่เก็บชั่วคราวสำหรับเทสต์ (ของจริงคือ IndexedDB ใน app.html) ---------- */

  function memoryStore() {
    var m = {};
    return {
      get: function (k) { return Promise.resolve(m[k] === undefined ? undefined : JSON.parse(JSON.stringify(m[k]))); },
      set: function (k, v) { m[k] = JSON.parse(JSON.stringify(v)); return Promise.resolve(); }
    };
  }

  /* ---------- คิวส่งรายการ + ดึงข้อมูล ---------- */

  // รหัสที่แปลว่า "รายการนี้ส่งไม่ผ่านถาวร" → เอาออกจากคิวแล้วแจ้งครู (ไม่ลองซ้ำไม่รู้จบ)
  var PERMANENT_ERRORS = ['COPY_ALREADY_LOANED', 'COPY_NOT_AVAILABLE', 'NOT_FOUND', 'VALIDATION', 'LOAN_CLOSED', 'BAD_REQUEST', 'UNKNOWN_ACTION'];
  var PULL_INTERVAL_MS = 5 * 60 * 1000;

  /**
   * deps: { api:{call(req)->Promise<envelope>}, store, engine, now:()=>Date }
   * api.call ต้องไม่ throw: เน็ตหลุดให้ตอบ { ok:false, network:true }
   */
  function createSync(deps) {
    var api = deps.api, store = deps.store, engine = deps.engine, now = deps.now || function () { return new Date(); };
    var queue = [], failed = [];
    var st = { online: null, authError: false, versionMismatch: false, backendBuild: 0, scriptId: '', lastSync: 0, busy: false };
    var listeners = [];
    var flushing = null;

    function changed() { listeners.forEach(function (fn) { try { fn(status()); } catch (e) { /* ผู้ฟังพังไม่ควรทำให้คิวพัง */ } }); }
    function status() {
      return { online: st.online, pending: queue.length, failed: failed.slice(), authError: st.authError,
        versionMismatch: st.versionMismatch, backendBuild: st.backendBuild, scriptId: st.scriptId, lastSync: st.lastSync, busy: st.busy };
    }
    function persist() { return Promise.all([store.set('queue', queue), store.set('failed', failed)]); }

    function load() {
      return Promise.all([store.get('queue'), store.get('failed'), store.get('snapshot')]).then(function (r) {
        queue = r[0] || []; failed = r[1] || [];
        if (r[2]) { engine.setData(r[2].data); st.lastSync = r[2].at || 0; }
        changed();
      });
    }

    function toRequest(op) {
      if (op.type === 'borrow') return { action: 'borrow', loan_id: op.loan_id, copy_id: op.copy_id, member_id: op.member_id, due_date: op.due_date, borrowed_at: op.borrowed_at, device: op.device };
      if (op.type === 'return') return { action: 'return', copy_id: op.copy_id, returned_at: op.returned_at, fine: op.fine || 0, device: op.device };
      if (op.type === 'renew') return { action: 'renew', loan_id: op.loan_id, due_date: op.due_date, device: op.device };
      throw new Error('ไม่รู้จักชนิดรายการ: ' + op.type);
    }

    function enqueue(ops) {
      if (!ops || !ops.length) return Promise.resolve();
      queue.push.apply(queue, ops);
      changed();
      return persist().then(function () { return flush(); });
    }

    function flush() {
      if (flushing) return flushing;
      flushing = run().then(function (v) { flushing = null; return v; }, function (e) { flushing = null; throw e; });
      return flushing;
    }

    function run() {
      st.busy = true; changed();
      function next() {
        if (!queue.length) return Promise.resolve(true);
        var op = queue[0];
        return api.call(toRequest(op)).then(function (res) {
          if (res.network) { st.online = false; return false; }
          st.online = true;
          if (res.ok) { st.authError = false; queue.shift(); return persist().then(function () { changed(); return next(); }); }
          var code = res.error && res.error.code;
          if (code === 'UNAUTHORIZED' || code === 'NOT_CONFIGURED') { st.authError = true; return false; }
          if (PERMANENT_ERRORS.indexOf(code) >= 0) {
            queue.shift();
            failed.push({ op: op, code: code, message: res.error.message, at: now().getTime() });
            return persist().then(function () { changed(); return next(); });
          }
          return false;                              // BUSY / INTERNAL ฯลฯ — ลองใหม่รอบหน้า
        });
      }
      return next().then(function (drained) {
        st.busy = false; changed();
        return drained ? pull() : false;
      }, function (e) { st.busy = false; changed(); throw e; });
    }

    /** ดึงข้อมูลล่าสุดมาแทนสำเนาในเครื่อง — ทำเฉพาะตอนคิวว่าง ไม่งั้นจะลบรายการที่ยังไม่ส่งทิ้ง */
    function pull() {
      if (queue.length) return Promise.resolve(false);
      return api.call({ action: 'sync' }).then(function (res) {
        if (res.network) { st.online = false; changed(); return false; }
        st.online = true;
        if (!res.ok) {
          var code = res.error && res.error.code;
          if (code === 'UNAUTHORIZED' || code === 'NOT_CONFIGURED') st.authError = true;
          changed(); return false;
        }
        st.authError = false;
        st.versionMismatch = res.api_version !== SUPPORTED_API_VERSION;
        st.backendBuild = res.backend_build || 1;   // หลังบ้านก่อนมีเลขรุ่น (ก่อน ธ.ค. 2569) = 1
        st.scriptId = (res.data && res.data.script_id) || '';   // รุ่น 3 ขึ้นไป
        if (queue.length) { changed(); return false; }   // ระหว่างรอมีรายการใหม่เข้าคิว ข้อมูลนี้เก่าไปแล้ว
        st.lastSync = now().getTime();
        engine.setData(res.data);
        changed();
        return store.set('snapshot', { at: st.lastSync, data: res.data }).then(function () { return true; });
      });
    }

    /** เรียกเป็นระยะ: ส่งคิวที่ค้าง / ลองต่อใหม่ถ้าออฟไลน์ / ดึงข้อมูลใหม่ทุก 5 นาที */
    function tick() {
      if (queue.length) return flush();
      if (st.online !== true || now().getTime() - st.lastSync > PULL_INTERVAL_MS) return pull();
      return Promise.resolve(false);
    }

    function dismissFailed() { failed = []; changed(); return persist(); }
    function onChange(fn) { listeners.push(fn); }

    return { load: load, enqueue: enqueue, flush: flush, pull: pull, tick: tick, status: status, onChange: onChange, dismissFailed: dismissFailed };
  }

  /* ---------- อัปเดตหลังบ้านผ่าน Apps Script API ---------- */

  /** รหัส deployment ในลิงก์ Web App (.../macros/s/<id>/exec) — ใช้ยืนยันว่าสคริปต์ที่จะอัปเดตคือของห้องสมุดนี้ */
  function deploymentIdOf(url) {
    var m = /\/macros\/s\/([A-Za-z0-9_-]+)\/exec/.exec(String(url || ''));
    return m ? m[1] : '';
  }
  /** รับลิงก์หน้าแก้ไข Apps Script (.../projects/<id>/edit) หรือรหัสสคริปต์เปล่า ๆ */
  function scriptIdOf(text) {
    var t = String(text || '').trim();
    var m = /\/projects\/([A-Za-z0-9_-]{20,})/.exec(t);
    if (m) return m[1];
    return /^[A-Za-z0-9_-]{20,}$/.test(t) ? t : '';
  }
  /** backend.json ใช้ชื่อแบบหน้าแก้ไข (Api.gs) — แปลงเป็นชื่อ/ชนิดของ Apps Script API */
  function toApiFiles(bundle) {
    return bundle.files.map(function (f) {
      if (f.name === 'appsscript.json') return { name: 'appsscript', type: 'JSON', source: f.source };
      if (/\.gs$/.test(f.name)) return { name: f.name.slice(0, -3), type: 'SERVER_JS', source: f.source };
      if (/\.html$/.test(f.name)) return { name: f.name.slice(0, -5), type: 'HTML', source: f.source };
      throw new Error('ไฟล์ไม่รู้จัก: ' + f.name);
    });
  }
  function sortKeys(v) {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (!v || typeof v !== 'object') return v;
    var o = {};
    Object.keys(v).sort().forEach(function (k) { o[k] = sortKeys(v[k]); });
    return o;
  }
  // Apps Script ปรับช่องว่างท้ายบรรทัด/ลำดับคีย์ของ manifest เอง จึงเทียบหลังปรับรูปแล้ว
  function codeKey(files) {
    return (files || []).map(function (f) {
      var s = String(f.source || '').replace(/\r\n?/g, '\n');
      if (f.type === 'JSON') { try { s = JSON.stringify(sortKeys(JSON.parse(s))); } catch (e) { /* เทียบตามตัวอักษร */ } }
      else s = s.split('\n').map(function (l) { return l.replace(/\s+$/, ''); }).join('\n').replace(/\n+$/, '');
      return f.type + ':' + f.name + '\n' + s;
    }).sort().join('\n\u0000\n');
  }
  function scopesOf(files) {
    var m = (files || []).filter(function (f) { return f.type === 'JSON' && f.name === 'appsscript'; })[0];
    try { return JSON.parse(m.source).oauthScopes || []; } catch (e) { return []; }
  }
  function updError(code, message) { var e = new Error(message); e.code = code; return e; }

  /**
   * เขียนโค้ดรุ่นใหม่ → สร้างเวอร์ชัน → เลื่อน Web App เดิมไปเวอร์ชันนั้น (ลิงก์ /exec ไม่เปลี่ยน)
   * opts: { call(method, path, body)->Promise<json> (path ต่อจาก /v1/projects/<scriptId>), scriptId, deploymentId, bundle, log(msg) }
   * ไม่เขียนอะไรถ้า: สคริปต์ไม่มี Web App ตัวที่หน้าเว็บนี้ใช้ (WRONG_SCRIPT) หรือรุ่นใหม่ขอสิทธิ์เพิ่ม (NEW_SCOPES)
   * ผล: { status: 'updated' | 'current', version }
   */
  function updateBackend(opts) {
    var call = opts.call, log = opts.log || function () {};
    var target = toApiFiles(opts.bundle), head, dep;
    return call('GET', '/content').then(function (r) {
      head = r.files || [];
      return call('GET', '/deployments');
    }).then(function (r) {
      dep = (r.deployments || []).filter(function (d) { return d.deploymentId === opts.deploymentId; })[0];
      if (!dep) throw updError('WRONG_SCRIPT', 'สคริปต์นี้ไม่ใช่ของห้องสมุดที่หน้าเว็บนี้เชื่อมอยู่');
      var current = scopesOf(head);
      var added = scopesOf(target).filter(function (s) { return current.indexOf(s) < 0; });
      if (added.length) throw updError('NEW_SCOPES', 'รุ่นใหม่ขอสิทธิ์เพิ่ม ต้องอัปเดตแบบทำเอง');
      var v = dep.deploymentConfig && dep.deploymentConfig.versionNumber;
      return v ? call('GET', '/content?versionNumber=' + v) : { files: [] };
    }).then(function (live) {
      if (codeKey(live.files) === codeKey(target)) return { status: 'current', version: dep.deploymentConfig.versionNumber };
      var write = codeKey(head) === codeKey(target) ? Promise.resolve()
        : call('PUT', '/content', { files: target }).then(function () { log('เขียนโค้ดรุ่น ' + opts.bundle.build + ' แล้ว'); });
      return write.then(function () {
        return call('POST', '/versions', { description: 'อัปเดตระบบรุ่น ' + opts.bundle.build });
      }).then(function (ver) {
        log('สร้างเวอร์ชัน ' + ver.versionNumber + ' แล้ว');
        return call('PUT', '/deployments/' + opts.deploymentId, { deploymentConfig: {
          scriptId: opts.scriptId, versionNumber: ver.versionNumber, manifestFileName: 'appsscript',
          description: dep.deploymentConfig.description || 'ห้องสมุด' } }).then(function () {
          log('Web App ใช้เวอร์ชัน ' + ver.versionNumber + ' แล้ว');
          return { status: 'updated', version: ver.versionNumber };
        });
      });
    });
  }

  /* ---------- ตัวเรียก Web App ---------- */

  /**
   * POST เป็น text/plain (ไม่ให้เบราว์เซอร์ส่ง preflight — Apps Script ตอบไม่ได้) ตัวข้อความเป็น JSON
   * ไม่ throw: เน็ตหลุด/หมดเวลา/ได้หน้า HTML แทน JSON → { ok:false, network:true }
   */
  function createApiClient(cfg) {
    var doFetch = cfg.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root_()) : null);
    var timeoutMs = cfg.timeoutMs || 20000;
    function root_() { return typeof self !== 'undefined' ? self : globalThis; }
    return {
      call: function (req) {
        var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs) : null;
        return doFetch(cfg.url, {
          method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(Object.assign({ key: cfg.key }, req)), signal: ctl ? ctl.signal : undefined
        }).then(function (r) { return r.text(); }).then(function (text) {
          if (timer) clearTimeout(timer);
          try { var j = JSON.parse(text); return j && typeof j.ok === 'boolean' ? j : { ok: false, network: true }; }
          catch (e) { return { ok: false, network: true }; }
        }, function () { if (timer) clearTimeout(timer); return { ok: false, network: true }; });
      }
    };
  }

  return {
    SUPPORTED_API_VERSION: SUPPORTED_API_VERSION,
    checkDigit: checkDigit, parseCode: parseCode, normalizeScan: normalizeScan,
    bangkokDate: bangkokDate, bangkokIso: bangkokIso, addDays: addDays, daysBetween: daysBetween, formatThaiDate: formatThaiDate,
    groupOf: groupOf, createEngine: createEngine, createSync: createSync, createApiClient: createApiClient, memoryStore: memoryStore,
    deploymentIdOf: deploymentIdOf, scriptIdOf: scriptIdOf, toApiFiles: toApiFiles, updateBackend: updateBackend
  };
});
