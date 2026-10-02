/**
 * อะแดปเตอร์ Google Sheets สำหรับ Api.js — อ่าน/เขียนแท็บตาม SCHEMA (คอลัมน์เรียงตามฟิลด์ใน schema/tables.json)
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

  function fieldsOf(table) { return SCHEMA.tables[table].fields; }

  return {
    read: function (table) {
      var sh = sheet(table), fields = fieldsOf(table), n = sh.getLastRow() - 1;
      if (n < 1) return [];
      var rows = [];
      sh.getRange(2, 1, n, fields.length).getValues().forEach(function (r) {
        if (r[0] === '' || r[0] === null) return; // แถวว่าง
        var o = {};
        fields.forEach(function (f, i) { o[f.name] = fromCell(f, r[i]); });
        rows.push(o);
      });
      return rows;
    },

    append: function (table, obj) {
      var sh = sheet(table), fields = fieldsOf(table);
      var at = sh.getLastRow() + 1;
      if (at > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 100);
      sh.getRange(at, 1, 1, fields.length).setValues([fields.map(function (f) { return toCell(f, obj[f.name]); })]);
    },

    update: function (table, keyField, keyValue, patch) {
      var sh = sheet(table), fields = fieldsOf(table), n = sh.getLastRow() - 1;
      if (n < 1) return false;
      var keyCol = fields.map(function (f) { return f.name; }).indexOf(keyField);
      var keys = sh.getRange(2, keyCol + 1, n, 1).getValues();
      for (var i = 0; i < keys.length; i++) {
        if (String(keys[i][0]) !== String(keyValue)) continue;
        fields.forEach(function (f, c) {
          if (Object.prototype.hasOwnProperty.call(patch, f.name)) sh.getRange(i + 2, c + 1).setValue(toCell(f, patch[f.name]));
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
