/**
 * คำนวณรายงานห้องสมุด (ไม่แตะ DOM / fetch จึงทดสอบใน Node ได้)
 * app/app.src.html ฝังไฟล์นี้ลงใน app/app.html ด้วย node scripts/build-app.js
 *
 * ข้อมูลเข้า:
 *  - data: engine.getData() — books, copies, members, settings, loans (เฉพาะที่ยังไม่คืน ใช้ได้ตอนออฟไลน์)
 *  - history: loans จาก action history ของหลังบ้าน (ทุกรายการที่ยืมในช่วงวันที่) หรือ null ถ้าดึงไม่ได้
 * หลังบ้านแค่กรองแถว การนับ/จัดกลุ่มทั้งหมดอยู่ที่นี่ เพื่อแก้รูปแบบรายงานได้โดยไม่ต้องอัปเดตหลังบ้าน
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GHTReports = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY_MS = 86400000;
  var THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  var CLASS_ORDER = ['อ.1', 'อ.2', 'อ.3', 'ป.1', 'ป.2', 'ป.3', 'ป.4', 'ป.5', 'ป.6', 'ม.1', 'ม.2', 'ม.3', 'ม.4', 'ม.5', 'ม.6', 'ครู', 'บุคลากร', 'ชุมชน'];
  var DEWEY = [['000', 'ความรู้ทั่วไป'], ['100', 'ปรัชญาและจิตวิทยา'], ['200', 'ศาสนา'], ['300', 'สังคมศาสตร์'], ['400', 'ภาษา'],
    ['500', 'วิทยาศาสตร์'], ['600', 'เทคโนโลยี'], ['700', 'ศิลปะและนันทนาการ'], ['800', 'วรรณคดี'], ['900', 'ประวัติศาสตร์และภูมิศาสตร์'],
    ['ด', 'หนังสือภาพเด็กเล็ก'], ['ย', 'หนังสือเยาวชน'], ['น', 'นวนิยาย'], ['รส', 'รวมเรื่องสั้น'], ['อ', 'หนังสืออ้างอิง']];
  var COPY_STATUS = ['พร้อมยืม', 'ถูกยืม', 'จอง', 'ซ่อม', 'สูญหาย', 'จำหน่ายออก'];
  var MEMBER_STATUS = ['ปกติ', 'ระงับสิทธิ์', 'จบการศึกษา', 'ย้ายออก'];

  function day(s) { return String(s || '').slice(0, 10); }
  function dayNumber(d) { return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY_MS; }
  function daysBetween(a, b) { return dayNumber(b) - dayNumber(a); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function lastDayOf(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); } // m = 1..12
  function monthRange(y, m) { return { from: y + '-' + pad(m) + '-01', to: y + '-' + pad(m) + '-' + pad(lastDayOf(y, m)) }; }

  /** "2026-10-02" → "2 ต.ค. 2569" */
  function thaiDate(d) { d = day(d); return d ? Number(d.slice(8, 10)) + ' ' + THAI_MONTHS[+d.slice(5, 7) - 1] + ' ' + (+d.slice(0, 4) + 543) : ''; }
  /** "2026-10" → "ต.ค. 69" */
  function thaiMonth(ym) { return THAI_MONTHS[+ym.slice(5, 7) - 1] + ' ' + String(+ym.slice(0, 4) + 543).slice(2); }

  /** ปีการศึกษาไทย: 16 พ.ค. ถึง 31 มี.ค. ปีถัดไป — ถ้าไม่ได้ตั้งค่าไว้ เดาจากวันนี้ */
  function academicYearRange(yearBE, today) {
    var y = Number(yearBE) - 543;
    if (!(y > 1900)) { y = +today.slice(0, 4); if (today.slice(5) < '05-16') y -= 1; }
    return { from: y + '-05-16', to: (y + 1) + '-03-31', label: 'ปีการศึกษา ' + (y + 543) };
  }

  /** ช่วงเวลาสำเร็จรูป: เดือนนี้ เดือนก่อน ภาคเรียนที่ 1/2 และทั้งปีการศึกษา */
  function presets(today, academicYearBE) {
    var y = +today.slice(0, 4), m = +today.slice(5, 7);
    var thisM = monthRange(y, m), prevM = m === 1 ? monthRange(y - 1, 12) : monthRange(y, m - 1);
    var ay = academicYearRange(academicYearBE, today), ayY = +ay.from.slice(0, 4);
    return [
      { id: 'month', label: 'เดือนนี้', from: thisM.from, to: today },
      { id: 'prev', label: 'เดือนที่แล้ว', from: prevM.from, to: prevM.to },
      { id: 'term1', label: 'ภาคเรียนที่ 1', from: ay.from, to: ayY + '-10-31' },
      { id: 'term2', label: 'ภาคเรียนที่ 2', from: ayY + '-11-01', to: ay.to },
      { id: 'year', label: ay.label, from: ay.from, to: ay.to }
    ];
  }

  function memberName(m) { return m ? [m.prefix, m.first_name, m.last_name].filter(Boolean).join(' ') : '(ไม่พบสมาชิก)'; }
  function classOf(m) {
    if (!m) return 'ไม่ทราบ';
    if (m.member_type !== 'นักเรียน') return m.member_type || 'ไม่ทราบ';
    return m.class_level || 'นักเรียน (ไม่ระบุชั้น)';
  }
  function classRank(c) { var i = CLASS_ORDER.indexOf(c); return i < 0 ? 99 : i; }
  function byCountThenName(a, b) { return b.loans - a.loans || String(a.name || a.title).localeCompare(String(b.name || b.title), 'th'); }
  function index(list, key) { var o = {}; (list || []).forEach(function (r) { o[r[key]] = r; }); return o; }
  function countBy(list, key, order) {
    var c = {}; (list || []).forEach(function (r) { var k = r[key] || 'ไม่ระบุ'; c[k] = (c[k] || 0) + 1; });
    var keys = order.filter(function (k) { return c[k]; }).concat(Object.keys(c).filter(function (k) { return order.indexOf(k) < 0; }));
    return keys.map(function (k) { return { label: k, count: c[k] }; });
  }

  /** เล่มที่เกินกำหนดตอนนี้ (จากรายการค้างในเครื่อง — ใช้ได้แม้ออฟไลน์) เรียงจากช้ามากไปน้อย */
  function overdue(data, today) {
    var books = index(data.books, 'book_id'), copies = index(data.copies, 'copy_id'), members = index(data.members, 'member_id');
    return (data.loans || []).filter(function (l) { return !day(l.returned_at) && l.status !== 'สูญหาย' && day(l.due_date) < today; }).map(function (l) {
      var m = members[l.member_id], c = copies[l.copy_id], b = c && books[c.book_id];
      return {
        loan_id: l.loan_id, member_id: l.member_id, name: memberName(m), cls: classOf(m), room: (m && m.room) || '',
        copy_id: l.copy_id, title: b ? b.title : '(ไม่พบชื่อเรื่อง)', borrowed: day(l.borrowed_at), due: day(l.due_date), days: daysBetween(day(l.due_date), today)
      };
    }).sort(function (a, b) { return b.days - a.days || classRank(a.cls) - classRank(b.cls) || a.name.localeCompare(b.name, 'th'); });
  }

  /** สรุปจำนวนหนังสือและสมาชิก ณ ตอนนี้ */
  function collection(data) {
    var live = (data.copies || []).filter(function (c) { return c.status !== 'จำหน่ายออก'; });
    var titlesInUse = {}; live.forEach(function (c) { titlesInUse[c.book_id] = true; });
    var activeMembers = (data.members || []).filter(function (m) { return m.status === 'ปกติ' || m.status === 'ระงับสิทธิ์'; });
    return {
      titles: Object.keys(titlesInUse).length,
      copies: live.length,
      copiesByStatus: countBy(data.copies, 'status', COPY_STATUS),
      members: activeMembers.length,
      membersByClass: countBy(activeMembers.map(function (m) { return { k: classOf(m) }; }), 'k', CLASS_ORDER),
      membersByStatus: countBy(data.members, 'status', MEMBER_STATUS)
    };
  }

  /**
   * สถิติการยืมในช่วง from..to จาก history (รายการที่ยืมในช่วงนั้น)
   * "คืนช้า" = คืนแล้วหลังกำหนด · "ยังไม่คืน" = ยังไม่มีวันคืน (รวมที่เกินกำหนด)
   */
  function period(data, history, from, to, today) {
    var books = index(data.books, 'book_id'), copies = index(data.copies, 'copy_id'), members = index(data.members, 'member_id');
    var settings = data.settings || {};
    var loans = (history || []).filter(function (l) { var d = day(l.borrowed_at); return d >= from && d <= to; });
    var borrowers = {}, titles = {}, months = {}, classes = {}, dewey = {}, bookCount = {}, readerCount = {};
    var returned = 0, late = 0, out = 0, overdueNow = 0;

    // เดือนในช่วง (แสดงครบแม้เดือนที่ไม่มีการยืม)
    var ym = from.slice(0, 7);
    while (ym <= to.slice(0, 7)) {
      months[ym] = 0;
      var y = +ym.slice(0, 4), m = +ym.slice(5, 7) + 1;
      ym = m > 12 ? (y + 1) + '-01' : y + '-' + pad(m);
    }

    loans.forEach(function (l) {
      var mem = members[l.member_id], copy = copies[l.copy_id], book = copy && books[copy.book_id];
      borrowers[l.member_id] = true;
      if (copy) titles[copy.book_id] = true;
      months[day(l.borrowed_at).slice(0, 7)] = (months[day(l.borrowed_at).slice(0, 7)] || 0) + 1;

      var cls = classOf(mem);
      var g = classes[cls] || (classes[cls] = { cls: cls, loans: 0, who: {} });
      g.loans++; g.who[l.member_id] = true;

      var dc = book ? book.dewey_class || 'ไม่ระบุ' : 'ไม่ระบุ';
      dewey[dc] = (dewey[dc] || 0) + 1;

      if (book) bookCount[book.book_id] = (bookCount[book.book_id] || 0) + 1;
      readerCount[l.member_id] = (readerCount[l.member_id] || 0) + 1;

      if (day(l.returned_at)) { returned++; if (day(l.returned_at) > day(l.due_date)) late++; }
      else { out++; if (l.status !== 'สูญหาย' && day(l.due_date) < today) overdueNow++; }
    });

    // จำนวนสมาชิกต่อชั้น (เฉพาะที่ยังเป็นสมาชิก) ไว้คิดร้อยละที่มายืม
    var memberCount = {};
    (data.members || []).forEach(function (m) {
      if (m.status !== 'ปกติ' && m.status !== 'ระงับสิทธิ์') return;
      var c = classOf(m); memberCount[c] = (memberCount[c] || 0) + 1;
    });
    Object.keys(memberCount).forEach(function (c) { if (!classes[c]) classes[c] = { cls: c, loans: 0, who: {} }; });

    var deweyRows = DEWEY.map(function (d) {
      return { cls: d[0], label: d[1], color: settings['color_' + d[0]] || '#9E9E9E', loans: dewey[d[0]] || 0 };
    });
    Object.keys(dewey).forEach(function (k) {
      if (!DEWEY.some(function (d) { return d[0] === k; })) deweyRows.push({ cls: k, label: 'ไม่ระบุหมวด', color: '#9E9E9E', loans: dewey[k] });
    });

    return {
      from: from, to: to, days: daysBetween(from, to) + 1,
      summary: {
        loans: loans.length, borrowers: Object.keys(borrowers).length, titles: Object.keys(titles).length,
        returned: returned, returnedLate: late, out: out, overdue: overdueNow
      },
      byMonth: Object.keys(months).sort().map(function (k) { return { month: k, label: thaiMonth(k), loans: months[k] }; }),
      byClass: Object.keys(classes).map(function (k) {
        var g = classes[k], n = Object.keys(g.who).length, total = memberCount[k] || 0;
        return { cls: k, loans: g.loans, borrowers: n, members: total, pct: total ? Math.round(n * 100 / total) : null };
      }).sort(function (a, b) { return classRank(a.cls) - classRank(b.cls) || a.cls.localeCompare(b.cls, 'th'); }),
      byDewey: deweyRows,
      topBooks: Object.keys(bookCount).map(function (id) {
        var b = books[id]; return { book_id: id, title: b.title, author: b.author || '', dewey_class: b.dewey_class || '', loans: bookCount[id] };
      }).sort(byCountThenName).slice(0, 10),
      topReaders: Object.keys(readerCount).map(function (id) {
        var m = members[id]; return { member_id: id, name: memberName(m), cls: classOf(m), room: (m && m.room) || '', loans: readerCount[id] };
      }).sort(byCountThenName).slice(0, 10)
    };
  }

  /** ตาราง → CSV (มี BOM ให้ Excel อ่านภาษาไทยถูก) cols: [[หัวคอลัมน์, key หรือ function(row)]] */
  function toCsv(rows, cols) {
    function cell(v) { v = v === null || v === undefined ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
    var lines = [cols.map(function (c) { return cell(c[0]); }).join(',')];
    rows.forEach(function (r) { lines.push(cols.map(function (c) { return cell(typeof c[1] === 'function' ? c[1](r) : r[c[1]]); }).join(',')); });
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  return {
    presets: presets, academicYearRange: academicYearRange, period: period, overdue: overdue, collection: collection,
    toCsv: toCsv, thaiDate: thaiDate, thaiMonth: thaiMonth
  };
});
