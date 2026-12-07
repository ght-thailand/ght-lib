/**
 * ตัวติดตั้งครั้งแรก — ทำงานในสำเนาของ Google Sheet ต้นแบบ
 * (สำเนาไม่พาทริกเกอร์/Script Properties/deployment ไปด้วย จึงสร้างใหม่ที่นี่ — ดู CLAUDE.md)
 * ห้ามฝังรหัสไฟล์/โฟลเดอร์ Drive ในไฟล์นี้ ทุกอย่างสร้างใหม่ตอนติดตั้งแล้วเก็บใน Script Properties
 */

var TABLE_ORDER = ['Books', 'Copies', 'Members', 'Loans', 'Settings', 'Reading_Log', 'Activity_Log'];
var SAMPLE_TABLES = ['Books', 'Copies', 'Members', 'Loans'];
var DATA_TABLES = ['Books', 'Copies', 'Members', 'Loans', 'Reading_Log', 'Activity_Log'];

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('ห้องสมุด')
    .addItem('ติดตั้งระบบครั้งแรก', 'installFirstTime')
    .addItem('รหัสเชื่อมต่อ (API)', 'showApiKey')
    .addItem('ลิงก์สำหรับเครื่องในห้องสมุด', 'showDeviceLink')
    .addItem('สำรองข้อมูลตอนนี้', 'backupNow')
    .addItem('อัปเดตระบบ', 'updateSystem')
    .addSeparator()
    .addItem('ล้างข้อมูลตัวอย่าง', 'clearSampleData')
    .addToUi();
}

/**
 * ทุกเมนูเรียกตัวนี้ก่อนทำงาน: Google ให้สิทธิ์ทีละข้อตามที่โค้ดเพิ่งเรียกใช้ (granular consent)
 * ถ้าไม่ขอครบตั้งแต่ต้น ครูต้องกดเมนูซ้ำหลายรอบ และงานค้างครึ่งทาง (เช่น สำรองแล้วแต่ตั้งเวลาไม่ได้)
 * ตัวนี้หยุดการทำงานและขอสิทธิ์ทั้งหมดในหน้าเดียวถ้ายังไม่ครบ
 */
function requireAllScopes_() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
}

function installFirstTime() {
  requireAllScopes_();
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('INSTALLED_AT')) {
    ui.alert('ระบบนี้ติดตั้งแล้ว', 'ติดตั้งเมื่อ ' + props.getProperty('INSTALLED_AT') + '\nไม่ต้องติดตั้งซ้ำ', ui.ButtonSet.OK);
    return;
  }
  var go = ui.alert('ติดตั้งระบบห้องสมุด',
    'ระบบจะสร้างแท็บข้อมูลและค่าตั้งต้นในไฟล์นี้\nดำเนินการต่อหรือไม่?', ui.ButtonSet.YES_NO);
  if (go !== ui.Button.YES) return;

  var withSample = ui.alert('ข้อมูลตัวอย่าง',
    'ต้องการใส่ข้อมูลตัวอย่าง (หนังสือ ~50 เล่ม สมาชิก 12 คน) เพื่อลองใช้ก่อนหรือไม่?\n(ล้างออกได้ภายหลังจากเมนู ห้องสมุด)', ui.ButtonSet.YES_NO) === ui.Button.YES;

  // ข้อมูลตัวอย่างใช้รหัส PRS ในบาร์โค้ด — ถ้าใส่ตัวอย่าง ค่อยตั้งรหัสจริงตอนล้างตัวอย่าง
  var school = null;
  if (!withSample) {
    school = askSchool_(ui);
    if (!school) { ui.alert('ยกเลิกการติดตั้ง', 'ยังไม่ได้เปลี่ยนอะไรในไฟล์ เริ่มใหม่ได้จากเมนู ห้องสมุด', ui.ButtonSet.OK); return; }
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  setupTabs_(ss);
  writeSettings_(ss, withSample);
  if (withSample) writeSampleData_(ss);
  if (school) { setSetting_(ss, 'school_name', school.name); setSetting_(ss, 'school_code', school.code); }

  props.setProperty('INSTALLED_AT', new Date().toISOString());
  var backupNote;
  try {
    backupFolder_(ss);
    ensureBackupTrigger_();
    backupNote = '\nสำรองข้อมูลอัตโนมัติทุกวันอาทิตย์ ตี 2 (โฟลเดอร์ "ข้อมูลสำรอง" ข้างไฟล์นี้)';
  } catch (e) {
    backupNote = '\nตั้งสำรองข้อมูลอัตโนมัติไม่สำเร็จ: ' + e.message + '\nลองใหม่ที่ ห้องสมุด → สำรองข้อมูลตอนนี้';
  }
  ui.alert('ติดตั้งเสร็จแล้ว', 'สร้างครบ ' + TABLE_ORDER.length + ' แท็บ' +
    (withSample ? ' พร้อมข้อมูลตัวอย่าง\nเมื่อลองเสร็จ ให้ "ล้างข้อมูลตัวอย่าง" แล้วระบบจะถามรหัสโรงเรียนจริง' : '\nรหัสโรงเรียน ' + school.code) + backupNote, ui.ButtonSet.OK);
}

/** ถามชื่อและรหัสโรงเรียน 3 ตัวอักษร — คืน {name, code} หรือ null ถ้ากดยกเลิก */
function askSchool_(ui) {
  var r = ui.prompt('ชื่อโรงเรียน', 'พิมพ์ชื่อโรงเรียน (ใช้บนบัตรสมาชิก แก้ภายหลังได้)', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return null;
  var name = r.getResponseText().trim();
  var code = askSchoolCode_(ui);
  return code ? { name: name || 'โรงเรียน', code: code } : null;
}

/** ถามรหัสโรงเรียนจนกว่าจะถูกรูปแบบ — คืนรหัสตัวพิมพ์ใหญ่ หรือ null ถ้ากดยกเลิก */
function askSchoolCode_(ui) {
  var msg = 'ตัวอักษรภาษาอังกฤษ 3 ตัว เช่น PRS — ขึ้นต้นบาร์โค้ดหนังสือและบัตรทุกใบ\nแก้ได้จนกว่าจะเพิ่มหนังสือหรือสมาชิกคนแรก หลังจากนั้นแก้ไม่ได้';
  while (true) {
    var r = ui.prompt('รหัสโรงเรียน', msg, ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) return null;
    var code = r.getResponseText().trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(code)) return code;
    msg = '"' + code + '" ใช้ไม่ได้ — ต้องเป็นตัวอักษร A-Z 3 ตัวพอดี เช่น PRS';
  }
}

function clearSampleData() {
  requireAllScopes_();
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (getSetting_(ss, 'sample_data') !== 'true') {
    ui.alert('ไม่มีข้อมูลตัวอย่าง', 'ระบบนี้ไม่ได้ใส่ข้อมูลตัวอย่างไว้ (หรือล้างไปแล้ว) จึงไม่ลบอะไร', ui.ButtonSet.OK);
    return;
  }
  var ok = ui.alert('ล้างข้อมูลตัวอย่าง',
    'จะลบข้อมูลในแท็บ หนังสือ/ตัวเล่ม/สมาชิก/ยืม-คืน/บันทึก ทั้งหมด (เก็บหัวตารางและค่าตั้งค่าไว้)\nดำเนินการหรือไม่?', ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  DATA_TABLES.forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
  });
  setSetting_(ss, 'sample_data', 'false');
  var code = askSchoolCode_(ui); // ยังไม่มีบาร์โค้ดในระบบ — จังหวะสุดท้ายที่ตั้งรหัสจริงได้ง่าย
  if (code) setSetting_(ss, 'school_code', code);
  ui.alert('ล้างข้อมูลตัวอย่างเรียบร้อย', 'รหัสโรงเรียน: ' + getSetting_(ss, 'school_code') +
    '\nแก้ได้ในหน้าตั้งค่าของแอป จนกว่าจะเพิ่มหนังสือหรือสมาชิกคนแรก', ui.ButtonSet.OK);
}

// ---- ภายใน ----

function setupTabs_(ss) {
  TABLE_ORDER.forEach(function (name, i) {
    var table = SCHEMA.tables[name];
    var sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name, i);
    var headers = table.fields.map(function (f) { return f.name; });
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e8eaed');
    sh.setFrozenRows(1);
    table.fields.forEach(function (f, c) {
      var col = c + 1;
      var rows = Math.max(sh.getMaxRows() - 1, 1);
      var range = sh.getRange(2, col, rows, 1);
      if (f.type === 'string') range.setNumberFormat('@'); // กัน Sheets แปลง 895.911 / ป.1 / รหัส ให้เป็นอย่างอื่น
      if (f.type === 'date') range.setNumberFormat('yyyy-mm-dd');
      if (f.type === 'datetime') range.setNumberFormat('yyyy-mm-dd hh:mm');
      if (f.type === 'enum') {
        range.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(f.values, true).setAllowInvalid(false).build());
      }
    });
  });
  // เก็บแท็บเริ่มต้นที่ว่างไว้ไม่ได้ — ลบทิ้ง
  var blank = ss.getSheetByName('Sheet1') || ss.getSheetByName('ชีต1');
  if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);
}

function writeSettings_(ss, withSample) {
  var sh = ss.getSheetByName('Settings');
  var rows = SETTINGS_DEFAULTS.map(function (s) {
    var v = s.key === 'sample_data' ? String(withSample) : s.value;
    return [s.key, v, s.description];
  });
  sh.getRange(2, 1, rows.length, 3).setValues(rows);
}

function writeSampleData_(ss) {
  var now = new Date();
  SAMPLE_TABLES.forEach(function (name) {
    var rows = SAMPLE_DATA[name].map(function (r) { return sampleRowToCells_(name, r, now); });
    if (!rows.length) return;
    var sh = ss.getSheetByName(name);
    sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  });
}

function sampleRowToCells_(table, row, now) {
  var obj = row;
  if (table === 'Loans') obj = loanRowToDates_(row, now);
  if (table === 'Books') obj = Object.assign({ created_at: now }, row);
  return SCHEMA.tables[table].fields.map(function (f) {
    var v = obj[f.name];
    if (v === undefined || v === null) return '';
    if (f.type === 'date' || f.type === 'datetime') return typeof v === 'string' ? new Date(v) : v;
    return v;
  });
}

function loanRowToDates_(r, now) {
  var DAY = 86400000;
  return {
    loan_id: r.loan_id, copy_id: r.copy_id, member_id: r.member_id,
    borrowed_at: new Date(now.getTime() - r.borrowed_days_ago * DAY),
    due_date: new Date(now.getTime() + r.due_days_from_today * DAY),
    returned_at: r.returned_days_ago == null ? '' : new Date(now.getTime() - r.returned_days_ago * DAY),
    renew_count: r.renew_count, status: r.status, fine: r.fine, handled_by: r.handled_by, device: r.device
  };
}

function findSettingRow_(sh, key) {
  var keys = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), 1).getValues();
  for (var i = 0; i < keys.length; i++) if (keys[i][0] === key) return i + 2;
  return -1;
}

function getSetting_(ss, key) {
  var sh = ss.getSheetByName('Settings');
  if (!sh) return null;
  var row = findSettingRow_(sh, key);
  return row < 0 ? null : String(sh.getRange(row, 2).getValue());
}

function setSetting_(ss, key, value) {
  var sh = ss.getSheetByName('Settings');
  var row = findSettingRow_(sh, key);
  if (row < 0) sh.appendRow([key, value, '']); else sh.getRange(row, 2).setValue(value);
}
