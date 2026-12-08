/**
 * จุดเข้า Web App — doGet = ตรวจเวอร์ชัน (ไม่ต้องมีรหัส), doPost = เรียก API ทั้งหมด
 * หน้าเว็บต้องส่ง POST แบบ Content-Type: text/plain;charset=utf-8 พร้อม JSON ในตัวข้อความ
 * (เพื่อไม่ให้เบราว์เซอร์ส่ง preflight ซึ่ง Apps Script ตอบไม่ได้) ดู docs/02-api.md
 */

function apiContext_() {
  return { db: sheetsDb_(), now: new Date(), scriptId: ScriptApp.getScriptId() };
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonOut_(apiHandle({ action: 'ping' }, apiContext_()));
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonOut_({ ok: false, api_version: API_VERSION, backend_build: BACKEND_BUILD, error: { code: 'BAD_REQUEST', message: 'ข้อมูลที่ส่งมาไม่ใช่ JSON' } });
  }
  return jsonOut_(apiHandle(req, apiContext_()));
}

/** เมนู ห้องสมุด → รหัสเชื่อมต่อ (API) — สร้างรหัสครั้งแรก/แสดงรหัส/สร้างใหม่ (รหัสเก่าใช้ไม่ได้ทันที) */
function showApiKey() {
  requireAllScopes_();
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('API_KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    props.setProperty('API_KEY', key);
    ui.alert('สร้างรหัสเชื่อมต่อแล้ว', 'รหัสนี้ใช้ให้หน้าเว็บเชื่อมกับระบบ เก็บเป็นความลับ\n\n' + key, ui.ButtonSet.OK);
    return;
  }
  var again = ui.alert('รหัสเชื่อมต่อ',
    key + '\n\nต้องการสร้างรหัสใหม่หรือไม่?\n(เครื่องที่ใช้รหัสเก่าอยู่จะเชื่อมต่อไม่ได้จนกว่าจะใส่รหัสใหม่)', ui.ButtonSet.YES_NO);
  if (again === ui.Button.YES) {
    key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    props.setProperty('API_KEY', key);
    ui.alert('สร้างรหัสใหม่แล้ว', key, ui.ButtonSet.OK);
  }
}
