/**
 * เมนู ห้องสมุด → ลิงก์สำหรับเครื่องในห้องสมุด
 * รวมลิงก์หน้าเว็บ + URL Web App + รหัสเชื่อมต่อ เป็นลิงก์เดียว <หน้าเว็บ>#u=<web-app>&k=<รหัส> พร้อม QR
 * ให้มือถือ/แท็บเล็ตสแกนแล้วเชื่อมต่อได้ทันที (ส่วนหลัง # ไม่ถูกส่งไปที่เซิร์ฟเวอร์ใด)
 * URL ทั้งสองเก็บใน Script Properties (APP_URL, WEBAPP_URL) — ไม่ฝังในโค้ด เพราะต่างกันทุกโรงเรียน/โฮสต์
 */

var WEBAPP_URL_RE = /^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/;   // บัญชี Workspace ได้ /a/macros/<โดเมน>/s/…

function showDeviceLink() {
  requireAllScopes_();
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('API_KEY');
  if (!key) {
    ui.alert('ยังไม่มีรหัสเชื่อมต่อ', 'เลือก ห้องสมุด → รหัสเชื่อมต่อ (API) ก่อน แล้วเปิดเมนูนี้อีกครั้ง', ui.ButtonSet.OK);
    return;
  }
  var webUrl = props.getProperty('WEBAPP_URL') || deployedWebAppUrl_();
  if (!webUrl) {
    webUrl = askUrl_(ui, 'URL ของ Web App',
      'วาง URL เว็บแอปที่ลงท้ายด้วย /exec\n(ส่วนขยาย → Apps Script → ติดตั้ง → จัดการการติดตั้ง → คัดลอก URL)', WEBAPP_URL_RE);
    if (!webUrl) return;
  }
  props.setProperty('WEBAPP_URL', webUrl);
  var appUrl = props.getProperty('APP_URL');
  if (!appUrl) {
    appUrl = askUrl_(ui, 'ลิงก์หน้าเว็บห้องสมุด',
      'วางลิงก์หน้าเว็บที่มูลนิธิแจ้ง (ขึ้นต้นด้วย https://)', /^https:\/\/[^\s#]+$/);
    if (!appUrl) return;
    props.setProperty('APP_URL', appUrl);
  }
  // ไม่ encode: URL เว็บแอป (ตรวจรูปแบบแล้ว) และรหัส (ตัวอักษร/ตัวเลข) ไม่มี & หรือ # — ลิงก์สั้นลง QR โปร่งขึ้น สแกนง่ายขึ้น
  var link = appUrl + '#u=' + webUrl + '&k=' + key;
  var html = HtmlService.createHtmlOutput(deviceLinkHtml_(link, appUrl, webUrl)).setWidth(460).setHeight(640);
  ui.showModalDialog(html, 'ลิงก์สำหรับเครื่องในห้องสมุด');
}

/** ปุ่ม "เปลี่ยนลิงก์" ในกล่อง QR — ล้างค่าแล้วให้เปิดเมนูใหม่เพื่อใส่ใหม่ */
function resetDeviceLinkUrls() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty('APP_URL');
  props.deleteProperty('WEBAPP_URL');
}

function deployedWebAppUrl_() {
  try {
    var u = ScriptApp.getService().getUrl();
    return u && WEBAPP_URL_RE.test(u) ? u : null;
  } catch (e) {
    return null;
  }
}

function askUrl_(ui, title, msg, re) {
  while (true) {
    var r = ui.prompt(title, msg, ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) return null;
    var u = r.getResponseText().trim();
    if (re.test(u)) return u;
    msg = 'ลิงก์นี้ใช้ไม่ได้ ลองวางใหม่อีกครั้ง\n' + msg;
  }
}

function deviceLinkHtml_(link, appUrl, webUrl) {
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<style>body{font-family:sans-serif;font-size:14px;margin:0;color:#222}#qr{text-align:center;margin:4px 0}#qr svg{width:300px;height:300px}' +
    'textarea{width:100%;box-sizing:border-box;height:72px;font-size:12px}.warn{background:#fff4e5;border:1px solid #f0b46c;padding:8px;border-radius:6px;margin:8px 0}' +
    '.s{color:#666;font-size:12px;word-break:break-all}button{font-size:14px;padding:6px 12px;margin:4px 4px 0 0}</style></head><body>' +
    '<div id="qr">กำลังสร้าง QR…</div>' +
    '<p style="margin:4px 0">สแกน QR นี้ด้วยกล้องมือถือ/แท็บเล็ต แล้วเปิดลิงก์ — เครื่องจะเชื่อมต่อกับห้องสมุดนี้ทันที</p>' +
    '<div class="warn"><b>QR และลิงก์นี้มีรหัสเชื่อมต่ออยู่</b> ใครได้ไปก็แก้ข้อมูลห้องสมุดได้ — อย่าโพสต์ ส่งในกลุ่ม หรือพิมพ์ติดผนัง ' +
    'ถ้าหลุดไป ให้สร้างรหัสใหม่ที่ ห้องสมุด → รหัสเชื่อมต่อ (API) แล้วเปิดเมนูนี้ใหม่</div>' +
    '<textarea id="lnk" readonly>' + esc(link) + '</textarea>' +
    '<button onclick="var t=document.getElementById(\'lnk\');t.select();document.execCommand(\'copy\');this.textContent=\'คัดลอกแล้ว ✓\'">คัดลอกลิงก์</button>' +
    '<button onclick="google.script.run.withSuccessHandler(function(){document.body.innerHTML=\'<p>ล้างแล้ว — เปิดเมนู ลิงก์สำหรับเครื่องในห้องสมุด อีกครั้งเพื่อใส่ลิงก์ใหม่</p>\'}).resetDeviceLinkUrls()">เปลี่ยนลิงก์หน้าเว็บ/Web App</button>' +
    '<p class="s">หน้าเว็บ: ' + esc(appUrl) + '<br>Web App: ' + esc(webUrl) + '</p>' +
    '<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js"></script>' +
    '<script>(function(){var el=document.getElementById("qr");try{var q=qrcode(0,"M");q.addData(' + JSON.stringify(link).replace(/</g, '\\u003c') + ');q.make();' +
    'el.innerHTML=q.createSvgTag({cellSize:4,margin:4});}catch(e){el.textContent="สร้าง QR ไม่ได้ (ต้องต่ออินเทอร์เน็ต) — ใช้วิธีคัดลอกลิงก์แทน";}})();</script>' +
    '</body></html>';
}
