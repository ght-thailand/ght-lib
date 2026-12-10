/**
 * อะแดปเตอร์ Google Sheets สำหรับ Api.js — อ่าน/เขียนแท็บโดยหาคอลัมน์จากชื่อหัวคอลัมน์ ชนิดข้อมูลตาม SCHEMA
 * แปลงวันที่ระหว่าง Date ของ Sheets กับข้อความ ISO ที่ API ใช้ (เขตเวลา Asia/Bangkok)
 */

var SHEETS_TZ = 'Asia/Bangkok';
var SHEETS_LOCK_WAIT_MS = 20000;

function sheetsDb_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  function sheet(table) {
    var sh = ss.getSheetByName(table);
    if (!sh) throw apiError_('NOT_INSTALLED', 'ไม่พบแท็บ ' + table + ' — ให้รัน ห้องสมุด → ติดตั้งระบบครั้งแรก ก่อน');
    return sh;
  }

  function fromCell(field, v) {
    if (v === '' || v === null || v === undefined) return '';
    if (Object.prototype.toString.call(v) === '[object Date]') {
      return field.type === 'date'
        ? Utilities.formatDate(v, SHEETS_TZ, 'yyyy-MM-dd')
        : Utilities.formatDate(v, SHEETS_TZ, "yyyy-MM-dd'T'HH:mm:ssXXX");
    }
    if (field.type === 'number') return Number(v);
    return String(v);
  }

  function toCell(field, v) {
    if (v === '' || v === null || v === undefined) return '';
    if (field.type === 'date') return new Date(String(v).slice(0, 10) + 'T00:00:00+07:00');
    if (field.type === 'datetime') return new Date(v);
    if (field.type === 'number') return Number(v);
    return String(v);
  }

  // จับคู่คอลัมน์ด้วยชื่อหัวคอลัมน์ (แถว 1) ไม่ใช่ตำแหน่ง: ครูแทรก/สลับคอลัมน์ได้โดยข้อมูลไม่เพี้ยน
  // ฟิลด์ที่ไม่อยู่ใน SCHEMA ถือเป็นข้อความ — หน้าเว็บรุ่นใหม่เพิ่มฟิลด์ได้โดยไม่ต้องอัปเดตหลังบ้าน (Api.js ตรวจชื่อก่อนถึงตรงนี้)
  var headerCache = {};
  function header(table, sh) {
    if (headerCache[table]) return headerCache[table];
    var n = sh.getLastColumn();
    var names = n ? sh.getRange(1, 1, 1, n).getValues()[0].map(function (h) { return String(h).trim(); }) : [];
    return (headerCache[table] = names);
  }
  function fieldOf(table, name) {
    var fields = SCHEMA.tables[table].fields;
    for (var i = 0; i < fields.length; i++) if (fields[i].name === name) return fields[i];
    return { name: name, type: 'string' };
  }
  /** เพิ่มหัวคอลัมน์ที่ยังไม่มีต่อท้าย แล้วคืนรายชื่อคอลัมน์ทั้งหมด */
  function ensureColumns(table, sh, names) {
    var cols = header(table, sh);
    var missing = names.filter(function (n) { return cols.indexOf(n) < 0; });
    if (!missing.length) return cols;
    if (cols.length + missing.length > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), cols.length + missing.length - sh.getMaxColumns());
    sh.getRange(1, cols.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold').setBackground('#e8eaed');
    return (headerCache[table] = cols.concat(missing));
  }
  function schemaNames(table) { return SCHEMA.tables[table].fields.map(function (f) { return f.name; }); }

  return {
    read: function (table) {
      var sh = sheet(table), cols = header(table, sh), n = sh.getLastRow() - 1;
      if (n < 1 || !cols.length) return [];
      var keyCol = cols.indexOf(SCHEMA.tables[table].key);
      var known = schemaNames(table);
      var rows = [];
      sh.getRange(2, 1, n, cols.length).getValues().forEach(function (r) {
        if (keyCol >= 0 && (r[keyCol] === '' || r[keyCol] === null)) return; // แถวว่าง
        var o = {};
        known.forEach(function (name) { o[name] = ''; });
        cols.forEach(function (name, i) { if (name) o[name] = fromCell(fieldOf(table, name), r[i]); });
        rows.push(o);
      });
      return rows;
    },

    append: function (table, obj) {
      var sh = sheet(table);
      var cols = ensureColumns(table, sh, schemaNames(table).concat(Object.keys(obj)));
      var at = sh.getLastRow() + 1;
      if (at > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 100);
      sh.getRange(at, 1, 1, cols.length).setValues([cols.map(function (name) { return name ? toCell(fieldOf(table, name), obj[name]) : ''; })]);
    },

    update: function (table, keyField, keyValue, patch) {
      var sh = sheet(table), n = sh.getLastRow() - 1;
      if (n < 1) return false;
      var cols = ensureColumns(table, sh, [keyField].concat(Object.keys(patch)));
      var keys = sh.getRange(2, cols.indexOf(keyField) + 1, n, 1).getValues();
      for (var i = 0; i < keys.length; i++) {
        if (String(keys[i][0]) !== String(keyValue)) continue;
        Object.keys(patch).forEach(function (name) {
          sh.getRange(i + 2, cols.indexOf(name) + 1).setValue(toCell(fieldOf(table, name), patch[name]));
        });
        return true;
      }
      return false;
    },

    lock: function (fn) {
      var lock = LockService.getScriptLock();
      try {
        lock.waitLock(SHEETS_LOCK_WAIT_MS);
      } catch (e) {
        throw apiError_('BUSY', 'ระบบกำลังบันทึกข้อมูลของเครื่องอื่น ลองใหม่อีกครั้ง');
      }
      try {
        return fn();
      } finally {
        SpreadsheetApp.flush();
        lock.releaseLock();
      }
    },

    getProp: function (name) { return PropertiesService.getScriptProperties().getProperty(name); }
  };
}

/**
 * ทำครั้งเดียวหลังอัปเดตหลังบ้าน: ปรับกฎตรวจข้อมูลในชีตให้ตรงกับ SCHEMA รุ่นนี้
 * (เช่น class_level เลิกเป็นรายการตายตัว เพื่อรับ ม.1-ม.6) — จับคอลัมน์ด้วยชื่อหัวคอลัมน์
 */
function syncSheetValidation_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('SHEET_VALIDATION_BUILD') === String(BACKEND_BUILD)) return;
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    TABLE_ORDER.forEach(function (name) {
      var sh = ss.getSheetByName(name);
      if (!sh || !sh.getLastColumn()) return;
      var heads = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
      SCHEMA.tables[name].fields.forEach(function (f) {
        var c = heads.indexOf(f.name);
        if (c < 0) return;
        var range = sh.getRange(2, c + 1, Math.max(sh.getMaxRows() - 1, 1), 1);
        if (f.type === 'enum') range.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(f.values, true).setAllowInvalid(false).build());
        else range.clearDataValidations();
      });
    });
    props.setProperty('SHEET_VALIDATION_BUILD', String(BACKEND_BUILD));
  } catch (e) { /* ไม่ให้การปรับรูปแบบชีตทำให้ API ล่ม — ลองใหม่ครั้งหน้า */ }
}
