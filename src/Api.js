/**
 * หลังบ้าน API — บางและนิ่ง (CLAUDE.md): อ่าน/เขียนตาราง + รักษาความถูกต้องของข้อมูลเท่านั้น
 *
 * แบ่งหน้าที่:
 *  - ฝั่งเซิร์ฟเวอร์ (ไฟล์นี้) ตรวจ "ความถูกต้องของข้อมูล" ที่ผิดแล้วข้อมูลเพี้ยน เช่น เล่มเดียวถูกยืมซ้อน,
 *    รหัสไม่ซ้ำ, ค่า enum ถูกต้อง, ฟิลด์ตรงกับ schema
 *  - ฝั่งหน้าเว็บ ตัดสิน "นโยบาย" ที่เปลี่ยนบ่อย เช่น ยืมได้กี่เล่ม กี่วัน ระงับสิทธิ์หรือไม่
 *    แล้วส่งผลมา (เช่น due_date) — เซิร์ฟเวอร์ไม่คำนวณนโยบายแทน เพราะอัปเดตหลังบ้านจากส่วนกลางไม่ได้
 *
 * ทำงานได้ทั้งใน Apps Script (global) และ Node (เทสต์) — ไม่แตะ Sheets ตรง ๆ แต่ผ่าน ctx.db
 * ctx = { db, now: Date }
 * db  = { read(table)->[row], append(table,row), update(table,keyField,keyValue,patch)->bool,
 *         lock(fn)->fn(), getProp(name) }   (อะแดปเตอร์จริงอยู่ที่ SheetsDb.js)
 *
 * รูปแบบเรียก:  { action, key, ...พารามิเตอร์ }  →  { ok, api_version, backend_build, data | error:{code,message,details} }
 * วันที่เป็นข้อความ ISO: date = 'YYYY-MM-DD', datetime = 'YYYY-MM-DDTHH:mm:ss+07:00'
 */

var API_VERSION = 1; // ต้องตรงกับ api_version ใน Settings เปลี่ยนเมื่อรูปแบบเรียก/ตอบเปลี่ยนแบบไม่เข้ากัน
var BACKEND_BUILD = 5; // รุ่นของโค้ดหลังบ้าน เพิ่มทีละ 1 ทุกครั้งที่แก้ src/ (หน้าเว็บใช้บอกโรงเรียนว่ามีรุ่นใหม่) แล้วรัน node scripts/build-backend-bundle.js --record
var API_TZ_OFFSET_MS = 7 * 3600 * 1000; // Asia/Bangkok
var API_PROTECTED_SETTINGS = ['schema_version', 'api_version', 'sample_data'];
// ชื่อค่าตั้งค่าที่หน้าเว็บสร้างแถวใหม่ได้ถ้า Sheet ยังไม่มี (Sheet ที่ติดตั้งก่อนมีค่านั้น) — หน้าเว็บรุ่นใหม่เพิ่มค่าได้โดยไม่ต้องอัปเดตหลังบ้าน
var API_SETTING_NAME = /^[a-z][a-z0-9_\u0E00-\u0E7F]{0,39}$/;
var API_MAX_SETTING_VALUE = 50000; // ช่องเดียวของ Sheet เก็บได้ 50,000 ตัวอักษร
var API_WRITABLE_TABLES = ['Books', 'Copies', 'Members'];
// ฟิลด์ที่ไม่อยู่ใน SCHEMA รับได้ถ้าชื่อตรงรูปแบบนี้ เก็บเป็นข้อความ หลังบ้านเพิ่มคอลัมน์ให้เอง (หน้าเว็บรุ่นใหม่เพิ่มฟิลด์ได้โดยไม่ต้องอัปเดตหลังบ้าน)
var API_EXTRA_FIELD = /^[a-z][a-z0-9_]{0,39}$/;
var API_MAX_BATCH = 30;

function apiError_(code, message, details) {
  var e = new Error(message);
  e.apiCode = code;
  e.details = details;
  return e;
}

// ---------- ทางเข้า ----------

function apiHandle(req, ctx) {
  try {
    if (!req || typeof req !== 'object' || typeof req.action !== 'string') {
      throw apiError_('BAD_REQUEST', 'ต้องระบุ action');
    }
    var handler = API_ACTIONS_[req.action];
    if (!handler) throw apiError_('UNKNOWN_ACTION', 'ไม่รู้จัก action: ' + req.action);
    if (!handler.open) apiAuth_(req, ctx);
    var data = handler.write ? ctx.db.lock(function () { return handler.run(req, ctx); }) : handler.run(req, ctx);
    return { ok: true, api_version: API_VERSION, backend_build: BACKEND_BUILD, data: data };
  } catch (e) {
    if (e && e.apiCode) {
      return { ok: false, api_version: API_VERSION, backend_build: BACKEND_BUILD, error: { code: e.apiCode, message: e.message, details: e.details } };
    }
    return { ok: false, api_version: API_VERSION, backend_build: BACKEND_BUILD, error: { code: 'INTERNAL', message: String(e && e.message || e) } };
  }
}

function apiAuth_(req, ctx) {
  var expected = ctx.db.getProp('API_KEY');
  if (!expected) throw apiError_('NOT_CONFIGURED', 'ยังไม่ได้สร้างรหัสเชื่อมต่อ — เปิดเมนู ห้องสมุด → รหัสเชื่อมต่อ');
  if (typeof req.key !== 'string' || req.key !== expected) throw apiError_('UNAUTHORIZED', 'รหัสเชื่อมต่อไม่ถูกต้อง');
}

// ---------- เครื่องมือเล็ก ๆ ----------

function apiToday_(now) { return new Date(now.getTime() + API_TZ_OFFSET_MS).toISOString().slice(0, 10); }

function apiIso_(now) {
  return new Date(now.getTime() + API_TZ_OFFSET_MS).toISOString().slice(0, 19) + '+07:00';
}

function apiSettings_(db) {
  var out = {};
  db.read('Settings').forEach(function (r) { out[r.key] = String(r.value); });
  return out;
}

function apiIsBlank_(v) { return v === '' || v === null || v === undefined; }

function apiNeed_(req, name) {
  if (apiIsBlank_(req[name])) throw apiError_('BAD_REQUEST', 'ต้องระบุ ' + name);
  return String(req[name]);
}

function apiFind_(rows, field, value) {
  for (var i = 0; i < rows.length; i++) if (String(rows[i][field]) === String(value)) return rows[i];
  return null;
}

function apiActiveLoans_(loans) { return loans.filter(function (l) { return apiIsBlank_(l.returned_at); }); }

function apiLog_(ctx, actor, action, target, detail) {
  ctx.db.append('Activity_Log', {
    log_id: 'LG' + ctx.now.getTime().toString(36) + Math.floor(Math.random() * 1296).toString(36),
    timestamp: apiIso_(ctx.now), actor: actor || 'api', action: action, target: target || '', detail: detail || ''
  });
}

function apiDateOrNow_(v, now, label) {
  if (apiIsBlank_(v)) return apiIso_(now);
  if (isNaN(Date.parse(v))) throw apiError_('VALIDATION', label + ' ไม่ใช่วันเวลาที่ถูกต้อง');
  return String(v);
}

// ---------- ตรวจแถวตาม schema ----------

function apiValidateRow_(table, row, partial) {
  var fields = SCHEMA.tables[table].fields;
  var byName = {};
  fields.forEach(function (f) { byName[f.name] = f; });
  Object.keys(row).forEach(function (k) {
    var f = byName[k];
    var v = row[k];
    if (!f) {
      if (!API_EXTRA_FIELD.test(k)) throw apiError_('VALIDATION', table + ' ไม่มีฟิลด์ ' + k + ' (ชื่อฟิลด์ใหม่ใช้ได้เฉพาะ a-z ตัวเลข _ ยาวไม่เกิน 40 ตัว)');
      if (v !== null && typeof v === 'object') throw apiError_('VALIDATION', table + '.' + k + ' ต้องเป็นข้อความหรือตัวเลข');
      if (String(v === null || v === undefined ? '' : v).length > API_MAX_SETTING_VALUE) throw apiError_('VALIDATION', table + '.' + k + ' ยาวเกิน ' + API_MAX_SETTING_VALUE + ' ตัวอักษร');
      return;
    }
    if (apiIsBlank_(v)) return;
    if (f.type === 'enum' && f.values.indexOf(v) < 0) {
      throw apiError_('VALIDATION', table + '.' + k + ' ต้องเป็นหนึ่งใน: ' + f.values.join(', '));
    }
    if (f.type === 'number' && !isFinite(Number(v))) throw apiError_('VALIDATION', table + '.' + k + ' ต้องเป็นตัวเลข');
    if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}/.test(String(v))) throw apiError_('VALIDATION', table + '.' + k + ' ต้องเป็นวันที่ YYYY-MM-DD');
    if (f.type === 'datetime' && isNaN(Date.parse(v))) throw apiError_('VALIDATION', table + '.' + k + ' ไม่ใช่วันเวลาที่ถูกต้อง');
  });
  if (!partial) {
    fields.forEach(function (f) {
      if (f.required && apiIsBlank_(row[f.name])) throw apiError_('VALIDATION', table + ' ต้องมี ' + f.name);
    });
  }
}

// ---------- สร้างรหัส ----------

function apiNextId_(table, rows, settings, now) {
  if (table === 'Books') {
    var max = 0;
    rows.forEach(function (r) { var m = /^BK(\d+)$/.exec(r.book_id); if (m) max = Math.max(max, Number(m[1])); });
    return 'BK' + ('00000' + (max + 1)).slice(-5);
  }
  var type = table === 'Copies' ? 'B' : 'M';
  var field = table === 'Copies' ? 'copy_id' : 'member_id';
  var school = settings.school_code;
  var year = Number(settings.academic_year);
  var prefix = type + school + ('0' + (year % 100)).slice(-2);
  var top = 0;
  rows.forEach(function (r) {
    var id = String(r[field]);
    if (id.indexOf(prefix) === 0 && id.length === 12) top = Math.max(top, Number(id.slice(6, 11)));
  });
  return barcodeGenerate(type, school, year, top + 1);
}

function apiCheckExplicitId_(table, id, settings) {
  if (table === 'Books') {
    if (!/^BK\d{5}$/.test(id)) throw apiError_('VALIDATION', 'book_id ต้องเป็นรูป BK00001');
    return;
  }
  var p = barcodeParse(id);
  var type = table === 'Copies' ? 'B' : 'M';
  if (!p.valid || p.type !== type) throw apiError_('VALIDATION', 'รหัส ' + id + ' ไม่ใช่รหัส ' + type + ' ที่ถูกต้อง');
  if (p.schoolCode !== settings.school_code) throw apiError_('VALIDATION', 'รหัสโรงเรียนในรหัส ' + id + ' ไม่ตรงกับ Settings');
}

// ---------- action ----------

var API_ACTIONS_ = {
  ping: { open: true, run: apiPing_ },
  sync: { run: apiSync_ },
  history: { run: apiHistory_ },
  photos: { run: apiPhotos_ },
  borrow: { write: true, run: apiBorrow_ },
  'return': { write: true, run: apiReturn_ },
  renew: { write: true, run: apiRenew_ },
  upsert: { write: true, run: apiUpsert_ },
  upsertMany: { write: true, run: apiUpsertMany_ },
  setSetting: { write: true, run: apiSetSetting_ }
};

/** ไม่ต้องใช้รหัสเชื่อมต่อ — ให้หน้าเว็บตรวจเวอร์ชันหลังบ้านก่อนทำอย่างอื่น */
function apiPing_(req, ctx) {
  var s = apiSettings_(ctx.db);
  return { api_version: API_VERSION, backend_build: BACKEND_BUILD, schema_version: Number(s.schema_version || 0), server_time: apiIso_(ctx.now) };
}

/** ดึงข้อมูลทั้งหมดที่หน้าจอยืม-คืนต้องใช้ ไปเก็บใน IndexedDB (Loans เฉพาะที่ยังไม่คืน) */
function apiSync_(req, ctx) {
  var today = apiToday_(ctx.now);
  var loans = apiActiveLoans_(ctx.db.read('Loans')).map(function (l) {
    var out = {};
    Object.keys(l).forEach(function (k) { out[k] = l[k]; });
    if (String(l.due_date).slice(0, 10) < today) out.status = 'เกินกำหนด'; // คำนวณตอนอ่าน ไม่เขียนกลับ
    return out;
  });
  return {
    server_time: apiIso_(ctx.now),
    script_id: ctx.scriptId || '', // ให้หน้าเว็บอัปเดตโค้ดหลังบ้านของโรงเรียนนี้ผ่าน Apps Script API ได้ (ต้องมีรหัส จึงไม่อยู่ใน ping)
    settings: apiSettings_(ctx.db),
    books: ctx.db.read('Books'),
    copies: ctx.db.read('Copies'),
    members: ctx.db.read('Members').map(apiStripPhoto_),
    loans: loans
  };
}

var API_PHOTOS_MAX = 50;

/**
 * รูปที่ฝังเป็น data: (~20 KB ต่อคน) ไม่ส่งไปกับ sync ที่ดึงทุก 5 นาที
 * ส่ง photo_tag (ลายนิ้วมือของรูป) แทน หน้าเว็บขอรูปจริงผ่าน photos เมื่อต้องใช้ และรู้ว่ารูปเปลี่ยนจาก tag
 * ลิงก์ http(s) สั้นอยู่แล้ว ส่งไปตามเดิม
 */
function apiStripPhoto_(m) {
  if (String(m.photo_url).indexOf('data:') !== 0) return m;
  var out = {};
  Object.keys(m).forEach(function (k) { out[k] = m[k]; });
  out.photo_url = '';
  out.photo_tag = apiPhotoTag_(m.photo_url);
  return out;
}

function apiPhotoTag_(s) {
  var h = 5381;
  for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return s.length.toString(36) + '-' + h.toString(36);
}

/** รูปสมาชิก — พารามิเตอร์: member_ids (ไม่เกิน 50) คืน { photos: { member_id: photo_url, ... }, tags: {...} } เฉพาะคนที่มีรูป */
function apiPhotos_(req, ctx) {
  var ids = req.member_ids;
  if (!Array.isArray(ids) || !ids.length) throw apiError_('BAD_REQUEST', 'ต้องส่ง member_ids เป็นรายการ');
  if (ids.length > API_PHOTOS_MAX) throw apiError_('VALIDATION', 'ขอรูปได้ครั้งละไม่เกิน ' + API_PHOTOS_MAX + ' คน');
  var want = {};
  ids.forEach(function (id) { want[String(id)] = true; });
  var photos = {}, tags = {};
  ctx.db.read('Members').forEach(function (m) {
    if (!want[m.member_id] || apiIsBlank_(m.photo_url)) return;
    photos[m.member_id] = m.photo_url;
    tags[m.member_id] = apiPhotoTag_(m.photo_url);
  });
  return { photos: photos, tags: tags };
}

/**
 * ประวัติยืม-คืนสำหรับหน้ารายงาน — พารามิเตอร์: from, to (YYYY-MM-DD รวมปลายทั้งสองข้าง)
 * คืนทุกรายการที่ยืมในช่วงนั้น (ทั้งคืนแล้วและยังไม่คืน) สถานะเกินกำหนดคำนวณตอนอ่านเหมือน sync
 * การนับ/สรุปทำที่หน้าเว็บ หลังบ้านแค่กรองแถว
 */
function apiHistory_(req, ctx) {
  var from = apiNeed_(req, 'from'), to = apiNeed_(req, 'to');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw apiError_('VALIDATION', 'from และ to ต้องเป็น YYYY-MM-DD');
  if (from > to) throw apiError_('VALIDATION', 'from ต้องไม่หลัง to');
  var today = apiToday_(ctx.now);
  var loans = ctx.db.read('Loans').filter(function (l) {
    var d = String(l.borrowed_at).slice(0, 10);
    return d >= from && d <= to;
  }).map(function (l) {
    var out = {};
    Object.keys(l).forEach(function (k) { out[k] = l[k]; });
    if (apiIsBlank_(l.returned_at) && l.status !== 'สูญหาย' && String(l.due_date).slice(0, 10) < today) out.status = 'เกินกำหนด';
    return out;
  });
  return { from: from, to: to, server_time: apiIso_(ctx.now), loans: loans };
}

/**
 * ยืม — พารามิเตอร์: copy_id, member_id, due_date (หน้าเว็บคำนวณตามกฎ), loan_id (ไม่บังคับ),
 * borrowed_at (ไม่บังคับ ใช้เมื่อยืมตอนออฟไลน์), handled_by, device
 * ส่งซ้ำด้วย loan_id เดิมได้ (กันคิวออฟไลน์ส่งซ้ำ) จะได้ผลเดิมกลับไป ไม่เพิ่มแถว
 */
function apiBorrow_(req, ctx) {
  var copyId = apiNeed_(req, 'copy_id'), memberId = apiNeed_(req, 'member_id'), due = apiNeed_(req, 'due_date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw apiError_('VALIDATION', 'due_date ต้องเป็น YYYY-MM-DD');
  var loanId = apiIsBlank_(req.loan_id) ? null : String(req.loan_id);
  if (loanId && !/^[A-Za-z0-9_-]{3,40}$/.test(loanId)) throw apiError_('VALIDATION', 'loan_id ใช้ได้เฉพาะ A-Z a-z 0-9 _ - ยาว 3-40 ตัว');

  var loans = ctx.db.read('Loans');
  if (loanId) {
    var again = apiFind_(loans, 'loan_id', loanId);
    if (again) {
      if (again.copy_id !== copyId || again.member_id !== memberId) {
        throw apiError_('VALIDATION', 'loan_id ' + loanId + ' ถูกใช้กับรายการอื่นแล้ว');
      }
      return { loan: again, duplicate: true };
    }
  }
  var copy = apiFind_(ctx.db.read('Copies'), 'copy_id', copyId);
  if (!copy) throw apiError_('NOT_FOUND', 'ไม่พบตัวเล่ม ' + copyId);
  if (!apiFind_(ctx.db.read('Members'), 'member_id', memberId)) throw apiError_('NOT_FOUND', 'ไม่พบสมาชิก ' + memberId);

  var current = apiFind_(apiActiveLoans_(loans), 'copy_id', copyId);
  if (current) throw apiError_('COPY_ALREADY_LOANED', 'เล่มนี้ถูกยืมอยู่แล้ว', { loan: current });
  if (copy.status !== 'พร้อมยืม') throw apiError_('COPY_NOT_AVAILABLE', 'เล่มนี้ยืมไม่ได้ (' + copy.status + ')', { status: copy.status });

  if (!loanId) {
    var max = 0;
    loans.forEach(function (l) { var m = /^L(\d+)$/.exec(l.loan_id); if (m) max = Math.max(max, Number(m[1])); });
    loanId = 'L' + ('00000' + (max + 1)).slice(-5);
  }
  var loan = {
    loan_id: loanId, copy_id: copyId, member_id: memberId,
    borrowed_at: apiDateOrNow_(req.borrowed_at, ctx.now, 'borrowed_at'), due_date: due, returned_at: '',
    renew_count: 0, status: 'ยืมอยู่', fine: 0, handled_by: req.handled_by || '', device: req.device || ''
  };
  ctx.db.append('Loans', loan);
  ctx.db.update('Copies', 'copy_id', copyId, { status: 'ถูกยืม' });
  apiLog_(ctx, req.handled_by, 'borrow', 'Loans:' + loanId, copyId + ' → ' + memberId);
  return { loan: loan, duplicate: false };
}

/**
 * คืน — พารามิเตอร์: copy_id, returned_at (ไม่บังคับ), fine (ไม่บังคับ ค่าเริ่มต้น 0), handled_by, device
 * ถ้าเล่มนี้ไม่มีรายการยืมค้างอยู่ ถือว่าคืนไปแล้ว (already_returned) ไม่ใช่ข้อผิดพลาด — กันคิวออฟไลน์ส่งซ้ำ
 */
function apiReturn_(req, ctx) {
  var copyId = apiNeed_(req, 'copy_id');
  var copy = apiFind_(ctx.db.read('Copies'), 'copy_id', copyId);
  if (!copy) throw apiError_('NOT_FOUND', 'ไม่พบตัวเล่ม ' + copyId);
  var fine = apiIsBlank_(req.fine) ? 0 : Number(req.fine);
  if (!isFinite(fine) || fine < 0) throw apiError_('VALIDATION', 'fine ต้องเป็นตัวเลขไม่ติดลบ');

  var loan = apiFind_(apiActiveLoans_(ctx.db.read('Loans')), 'copy_id', copyId);
  if (!loan) return { loan: null, already_returned: true, late_days: 0 };

  var returnedAt = apiDateOrNow_(req.returned_at, ctx.now, 'returned_at');
  var lateMs = Date.parse(returnedAt.slice(0, 10)) - Date.parse(String(loan.due_date).slice(0, 10));
  var lateDays = Math.max(0, Math.round(lateMs / 86400000));
  ctx.db.update('Loans', 'loan_id', loan.loan_id, { returned_at: returnedAt, status: 'คืนแล้ว', fine: fine });
  if (copy.status === 'ถูกยืม') ctx.db.update('Copies', 'copy_id', copyId, { status: 'พร้อมยืม' }); // ไม่ทับสถานะ ซ่อม/สูญหาย ที่ตั้งไว้ระหว่างนั้น
  apiLog_(ctx, req.handled_by, 'return', 'Loans:' + loan.loan_id, copyId + (lateDays ? ' ช้า ' + lateDays + ' วัน' : ''));
  return {
    loan: { loan_id: loan.loan_id, copy_id: copyId, member_id: loan.member_id, returned_at: returnedAt, status: 'คืนแล้ว', fine: fine },
    already_returned: false, late_days: lateDays
  };
}

/** ต่ออายุ — พารามิเตอร์: loan_id, due_date ใหม่ (หน้าเว็บคำนวณและตรวจจำนวนครั้งเอง), handled_by */
function apiRenew_(req, ctx) {
  var loanId = apiNeed_(req, 'loan_id'), due = apiNeed_(req, 'due_date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw apiError_('VALIDATION', 'due_date ต้องเป็น YYYY-MM-DD');
  var loan = apiFind_(ctx.db.read('Loans'), 'loan_id', loanId);
  if (!loan) throw apiError_('NOT_FOUND', 'ไม่พบรายการยืม ' + loanId);
  if (!apiIsBlank_(loan.returned_at)) throw apiError_('LOAN_CLOSED', 'รายการนี้คืนแล้ว ต่ออายุไม่ได้');
  // คิวออฟไลน์อาจส่งซ้ำ (ส่งสำเร็จแต่คำตอบหาย) — กำหนดเดิมตรงกันแล้ว ไม่นับครั้งเพิ่ม
  if (String(loan.due_date).slice(0, 10) === due) return { loan_id: loanId, due_date: due, renew_count: Number(loan.renew_count || 0), duplicate: true };
  var count = Number(loan.renew_count || 0) + 1;
  ctx.db.update('Loans', 'loan_id', loanId, { due_date: due, renew_count: count, status: 'ยืมอยู่' });
  apiLog_(ctx, req.handled_by, 'renew', 'Loans:' + loanId, 'ครั้งที่ ' + count + ' → ' + due);
  return { loan_id: loanId, due_date: due, renew_count: count };
}

/**
 * เพิ่ม/แก้ Books, Copies, Members — พารามิเตอร์: table, row, handled_by
 * ไม่ใส่รหัสในแถว = สร้างใหม่และให้ระบบออกรหัสให้ (Copies/Members ได้บาร์โค้ดพร้อม check digit)
 * ใส่รหัสที่มีอยู่ = แก้เฉพาะฟิลด์ที่ส่งมา · ใส่รหัสที่ยังไม่มี = สร้างด้วยรหัสนั้น (ใช้ตอนนำเข้าข้อมูลเดิม)
 * ไม่มีการลบ — ใช้สถานะแทน (จำหน่ายออก, ลาออก ฯลฯ) เพื่อไม่ให้ประวัติยืม-คืนอ้างถึงของที่หายไป
 */
function apiUpsert_(req, ctx) {
  var table = apiNeed_(req, 'table');
  if (API_WRITABLE_TABLES.indexOf(table) < 0) throw apiError_('VALIDATION', 'แก้ได้เฉพาะ ' + API_WRITABLE_TABLES.join(', ') + ' (ยืม-คืนใช้ borrow/return)');
  var row = req.row;
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw apiError_('BAD_REQUEST', 'ต้องระบุ row เป็นออบเจ็กต์');
  row = JSON.parse(JSON.stringify(row));
  var keyField = SCHEMA.tables[table].key;
  var settings = apiSettings_(ctx.db);
  var rows = ctx.db.read(table);
  var existing = apiIsBlank_(row[keyField]) ? null : apiFind_(rows, keyField, row[keyField]);

  if (table === 'Copies' && row.status === 'ถูกยืม' && (!existing || existing.status !== 'ถูกยืม')) {
    throw apiError_('VALIDATION', 'ตั้งสถานะ ถูกยืม เองไม่ได้ ให้ใช้ borrow');
  }
  if (existing) {
    apiValidateRow_(table, row, true);
    if (table === 'Copies' && existing.status === 'ถูกยืม' && !apiIsBlank_(row.status) && row.status !== 'ถูกยืม') {
      throw apiError_('VALIDATION', 'เล่มนี้ถูกยืมอยู่ ต้องรับคืนก่อนจึงเปลี่ยนสถานะได้');
    }
    var patch = {};
    Object.keys(row).forEach(function (k) { if (k !== keyField) patch[k] = row[k]; });
    if (table === 'Copies' && patch.book_id && !apiFind_(ctx.db.read('Books'), 'book_id', patch.book_id)) {
      throw apiError_('NOT_FOUND', 'ไม่พบ book_id ' + patch.book_id);
    }
    ctx.db.update(table, keyField, existing[keyField], patch);
    apiLog_(ctx, req.handled_by, 'update', table + ':' + existing[keyField], Object.keys(patch).join(','));
    return { id: existing[keyField], created: false };
  }

  if (apiIsBlank_(row[keyField])) row[keyField] = apiNextId_(table, rows, settings, ctx.now);
  else apiCheckExplicitId_(table, String(row[keyField]), settings);
  if (table === 'Copies' && apiIsBlank_(row.status)) row.status = 'พร้อมยืม';
  if (table === 'Members' && apiIsBlank_(row.status)) row.status = 'ปกติ';
  if (table === 'Members' && apiIsBlank_(row.joined_date)) row.joined_date = apiToday_(ctx.now);
  if (table === 'Books' && apiIsBlank_(row.created_at)) row.created_at = apiToday_(ctx.now);
  apiValidateRow_(table, row, false);
  if (table === 'Copies' && !apiFind_(ctx.db.read('Books'), 'book_id', row.book_id)) {
    throw apiError_('NOT_FOUND', 'ไม่พบ book_id ' + row.book_id + ' — เพิ่มชื่อเรื่องก่อนเพิ่มตัวเล่ม');
  }
  ctx.db.append(table, row);
  apiLog_(ctx, req.handled_by, 'create', table + ':' + row[keyField], '');
  return { id: row[keyField], created: true };
}

/**
 * เพิ่ม/แก้หลายแถวในครั้งเดียว (นำเข้าจากไฟล์) — พารามิเตอร์: items = [{ table, row }] ไม่เกิน API_MAX_BATCH
 * ทำทีละรายการตามลำดับใต้ lock เดียว; รายการที่ไม่ผ่านไม่ทำให้รายการอื่นล้ม (ไม่ใช่ transaction)
 * ตอบ results[i] = { ok:true, id, created } | { ok:false, code, message } ตรงลำดับกับ items
 */
function apiUpsertMany_(req, ctx) {
  var items = req.items;
  if (!Array.isArray(items) || !items.length) throw apiError_('BAD_REQUEST', 'ต้องระบุ items เป็นรายการอย่างน้อย 1 รายการ');
  if (items.length > API_MAX_BATCH) throw apiError_('VALIDATION', 'ส่งได้ครั้งละไม่เกิน ' + API_MAX_BATCH + ' รายการ');
  var results = items.map(function (it) {
    try {
      var out = apiUpsert_({ table: it && it.table, row: it && it.row, handled_by: req.handled_by }, ctx);
      return { ok: true, id: out.id, created: out.created };
    } catch (e) {
      if (e && e.apiCode) return { ok: false, code: e.apiCode, message: e.message };
      throw e;
    }
  });
  return { results: results };
}

function apiSettingDescription_(name) {
  var defaults = typeof SETTINGS_DEFAULTS !== 'undefined' ? SETTINGS_DEFAULTS : [];
  var d = apiFind_(defaults, 'key', name);
  return d ? d.description : '';
}

/** แก้ค่าตั้งค่า — พารามิเตอร์: key_name (ชื่อค่า), value; ค่าที่ระบบใช้เอง (เวอร์ชัน ฯลฯ) แก้ไม่ได้, ค่าที่ยังไม่มีแถวจะสร้างให้ */
function apiSetSetting_(req, ctx) {
  var name = apiNeed_(req, 'key_name');
  if (req.value === undefined || req.value === null) throw apiError_('BAD_REQUEST', 'ต้องระบุ value');
  if (String(req.value).length > API_MAX_SETTING_VALUE) throw apiError_('VALIDATION', 'ค่า ' + name + ' ยาวเกิน ' + API_MAX_SETTING_VALUE + ' ตัวอักษร');
  if (API_PROTECTED_SETTINGS.indexOf(name) >= 0) throw apiError_('VALIDATION', name + ' เป็นค่าที่ระบบใช้เอง แก้ไม่ได้');
  if (name === 'school_code') {
    // บาร์โค้ดทุกใบมีรหัสโรงเรียนฝังอยู่ — เปลี่ยนหลังออกบาร์โค้ดแล้ว สติกเกอร์/บัตรเดิมจะสแกนไม่ผ่าน
    req.value = String(req.value).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(req.value)) throw apiError_('VALIDATION', 'รหัสโรงเรียนต้องเป็นตัวอักษร A-Z 3 ตัว');
    if (ctx.db.read('Copies').length || ctx.db.read('Members').length) throw apiError_('VALIDATION', 'มีตัวเล่มหรือสมาชิกในระบบแล้ว เปลี่ยนรหัสโรงเรียนไม่ได้ (บาร์โค้ดที่ออกไปแล้วจะใช้ไม่ได้)');
  }
  if (!apiFind_(ctx.db.read('Settings'), 'key', name)) {
    if (!API_SETTING_NAME.test(name)) throw apiError_('VALIDATION', 'ชื่อค่าตั้งค่า ' + name + ' ไม่ถูกรูปแบบ (a-z ตัวเลข _ หรือตัวอักษรไทย ยาวไม่เกิน 40 ตัว)');
    ctx.db.append('Settings', { key: name, value: String(req.value), description: apiSettingDescription_(name) });
  } else ctx.db.update('Settings', 'key', name, { value: String(req.value) });
  apiLog_(ctx, req.handled_by, 'setting', 'Settings:' + name, String(req.value));
  return { key: name, value: String(req.value) };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { API_VERSION: API_VERSION, apiHandle: apiHandle };
}
