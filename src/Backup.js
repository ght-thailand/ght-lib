/**
 * สำรองข้อมูลรายสัปดาห์ — คัดลอกทุกแท็บไปเป็นไฟล์ Sheet ใหม่ในโฟลเดอร์สำรอง เก็บไว้ BACKUP_KEEP ชุดล่าสุด
 * - โฟลเดอร์สร้างตอนติดตั้ง/สำรองครั้งแรก รหัสเก็บใน Script Properties (BACKUP_FOLDER_ID) ไม่ฝังในโค้ด
 * - ทริกเกอร์ไม่ถูกคัดลอกไปกับสำเนา จึงสร้างใหม่ตอนติดตั้ง และเมนู "สำรองข้อมูลตอนนี้" สร้างให้ด้วยถ้ายังไม่มี
 * - ไฟล์สำรองเป็น Sheet เปล่าที่มีแค่ข้อมูล (ไม่พาสคริปต์/เมนูไปด้วย) ลบชุดเก่าโดยย้ายไปถังขยะ (กู้ได้ 30 วัน)
 * กู้คืน: เปิดไฟล์สำรองที่ต้องการ แล้วคัดลอกแท็บกลับมาด้วยมือ (ดู README)
 */

var BACKUP_KEEP = 12;
var BACKUP_HANDLER = 'weeklyBackup';
var BACKUP_PREFIX = 'สำรองข้อมูลห้องสมุด ';

/** เมนู ห้องสมุด → สำรองข้อมูลตอนนี้ */
function backupNow() {
  requireAllScopes_();
  var ui = SpreadsheetApp.getUi();
  var trigger = ensureBackupTrigger_();   // ตั้งเวลาก่อน: ถ้าล้มจะไม่เหลือไฟล์สำรองครึ่งทาง
  var r = runBackup_();
  ui.alert('สำรองข้อมูลแล้ว',
    'ไฟล์: ' + r.name + '\nเก็บไว้ ' + r.kept + ' ชุดล่าสุด (สูงสุด ' + BACKUP_KEEP + ')' + (r.trashed ? ' — ย้ายชุดเก่า ' + r.trashed + ' ชุดไปถังขยะ' : '') +
    '\n\nโฟลเดอร์: ' + r.folderUrl +
    '\n\n' + (trigger.created ? 'ตั้งให้สำรองอัตโนมัติทุกวันอาทิตย์ ตี 2 แล้ว' : 'สำรองอัตโนมัติทุกวันอาทิตย์ ตี 2 (ตั้งไว้แล้ว)'),
    ui.ButtonSet.OK);
}

/** ทริกเกอร์รายสัปดาห์เรียกตัวนี้ (ไม่มี UI) */
function weeklyBackup() {
  runBackup_();
}

/** สร้างทริกเกอร์รายสัปดาห์ถ้ายังไม่มี — เรียกซ้ำได้ ไม่สร้างซ้อน */
function ensureBackupTrigger_() {
  var mine = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === BACKUP_HANDLER; });
  if (mine.length === 1) return { created: false };
  mine.forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger(BACKUP_HANDLER).timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(2).create();
  return { created: true };
}

function runBackup_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var folder = backupFolder_(ss);
  var name = BACKUP_PREFIX + Utilities.formatDate(new Date(), SHEETS_TZ, 'yyyy-MM-dd HHmm');
  var copy = SpreadsheetApp.create(name);
  TABLE_ORDER.forEach(function (t) {
    var sh = ss.getSheetByName(t);
    if (sh) sh.copyTo(copy).setName(t);
  });
  copy.getSheets().forEach(function (sh) { if (TABLE_ORDER.indexOf(sh.getName()) < 0 && copy.getSheets().length > 1) copy.deleteSheet(sh); });
  DriveApp.getFileById(copy.getId()).moveTo(folder);
  var pruned = pruneBackups_(folder);
  PropertiesService.getScriptProperties().setProperty('BACKUP_LAST_AT', new Date().toISOString());
  return { name: name, folderUrl: folder.getUrl(), kept: pruned.kept, trashed: pruned.trashed };
}

/** โฟลเดอร์สำรอง — ใช้ตัวที่บันทึกไว้ ถ้าหาย/อยู่ในถังขยะ สร้างใหม่ข้างไฟล์หลัก */
function backupFolder_(ss) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('BACKUP_FOLDER_ID');
  if (id) {
    try {
      var f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) { /* ถูกลบหรือไม่มีสิทธิ์แล้ว — สร้างใหม่ด้านล่าง */ }
  }
  var parents = DriveApp.getFileById(ss.getId()).getParents();
  var parent = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  var folder = parent.createFolder('ข้อมูลสำรอง — ' + ss.getName());
  props.setProperty('BACKUP_FOLDER_ID', folder.getId());
  return folder;
}

function pruneBackups_(folder) {
  var files = [], it = folder.getFilesByType(MimeType.GOOGLE_SHEETS);
  while (it.hasNext()) {
    var f = it.next();
    if (f.getName().indexOf(BACKUP_PREFIX) === 0) files.push(f);
  }
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  var old = files.slice(BACKUP_KEEP);
  old.forEach(function (f) { f.setTrashed(true); });
  return { kept: files.length - old.length, trashed: old.length };
}
