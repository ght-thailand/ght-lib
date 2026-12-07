/**
 * เมนู ห้องสมุด → อัปเดตระบบ — ดึงโค้ดหลังบ้านรุ่นล่าสุดจากส่วนกลางมาแทนโค้ดในโปรเจกต์นี้
 * แล้วชี้ Web App เดิม (ลิงก์ /exec เดิม) ไปที่รุ่นใหม่ ข้อมูลใน Sheet และ Script Properties ไม่ถูกแตะ
 *
 * ใช้ Apps Script API ผ่านสิทธิ์ของผู้กดเมนู ผู้ใช้ต้องเปิด "Google Apps Script API"
 * ที่ https://script.google.com/home/usersettings ครั้งเดียวต่อบัญชี
 * ตัดสินจากเนื้อหาโค้ดจริงทุกครั้ง (ไม่มีเลขรุ่นให้ดูแล) กดซ้ำกี่ครั้งก็ได้ผลเหมือนเดิม
 */

var UPDATE_BUNDLE_URL = 'https://library.ght.or.th/backend.json'; // โดเมนห้ามเปลี่ยน (CLAUDE.md)
var UPDATE_REQUIRED_FILES = ['Update', 'Setup', 'Main', 'Api']; // รุ่นใหม่ต้องยังอัปเดตต่อได้
var UPDATE_FILE_TYPES = ['SERVER_JS', 'JSON', 'HTML'];
var SCRIPT_API_URL_ = 'https://script.googleapis.com/v1/projects/';
var API_SETTINGS_URL_ = 'https://script.google.com/home/usersettings';

function updateSystem() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  var ui = updateUi_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return updateSay_(ui, 'กำลังอัปเดตอยู่', 'มีคนกำลังอัปเดตระบบอยู่ รอสักครู่แล้วลองใหม่');
  try {
    var r = runUpdate_(scriptApiIo_(ScriptApp.getScriptId()), function (bundle) {
      if (!ui) return true; // กดรันจากหน้าแก้โค้ด (ติดตั้งตัวอัปเดตครั้งแรก)
      return ui.alert('อัปเดตระบบ', 'มีหลังบ้านรุ่นใหม่ (' + bundle.release + ')\n\n' +
        'ระบบจะแทนที่โค้ดในโปรเจกต์นี้ด้วยรุ่นจากมูลนิธิ ข้อมูลหนังสือ สมาชิก และการยืม-คืนไม่ถูกแตะ\n' +
        'ลิงก์ /exec เดิมใช้ต่อได้ เครื่องในห้องสมุดไม่ต้องเชื่อมต่อใหม่\n\nอัปเดตตอนนี้หรือไม่?', ui.ButtonSet.YES_NO) === ui.Button.YES;
    });
    if (!r) return;
    updateSay_(ui, r.title, r.message);
  } catch (e) {
    updateSay_(ui, 'อัปเดตไม่สำเร็จ', updateErrorMessage_(e));
  } finally {
    lock.releaseLock();
  }
}

/**
 * ขั้นตอนอัปเดต แยกจาก Apps Script เพื่อทดสอบได้ — io ห่อการเรียก Apps Script API ทั้งหมด
 * คืน null ถ้าผู้ใช้ยกเลิก ไม่งั้นคืน { title, message, code, deployments, needsReauth, noDeployment }
 */
function runUpdate_(io, confirm) {
  var bundle = io.bundle();
  checkBundle_(bundle);
  var target = bundle.files;
  var r = { release: bundle.release, code: false, deployments: 0, needsReauth: false, noDeployment: false };

  var head = io.content();
  if (!sameFiles_(head, target)) {
    if (!confirm(bundle)) return null;
    io.updateContent(target);
    r.code = true;
    // สิทธิ์ใหม่ต้องได้รับอนุญาตก่อน ไม่งั้น Web App รุ่นใหม่ (ทำงานในนามเจ้าของ) จะใช้ไม่ได้ — คงรุ่นเดิมไว้ก่อน
    if (addedScopes_(head, target).length) {
      r.needsReauth = true;
      return updateResult_(r);
    }
  }

  var webApps = io.deployments().filter(function (d) {
    var c = d.deploymentConfig || {};
    return c.versionNumber && (d.entryPoints || []).some(function (p) { return p.entryPointType === 'WEB_APP'; });
  });
  if (!webApps.length) {
    r.noDeployment = true;
    return updateResult_(r);
  }
  var byVersion = {};
  var stale = webApps.filter(function (d) {
    var v = d.deploymentConfig.versionNumber;
    if (!(v in byVersion)) byVersion[v] = sameFiles_(io.content(v), target);
    return !byVersion[v];
  });
  if (stale.length) {
    var version = io.createVersion('อัปเดตระบบ ' + bundle.release).versionNumber;
    stale.forEach(function (d) {
      io.updateDeployment(d.deploymentId, version, d.deploymentConfig.description || 'ห้องสมุด');
    });
    r.deployments = stale.length;
  }
  return updateResult_(r);
}

function updateResult_(r) {
  if (r.needsReauth) {
    r.title = 'ขั้นต่อไป: อนุญาตสิทธิ์ใหม่';
    r.message = 'ติดตั้งโค้ดรุ่น ' + r.release + ' แล้ว รุ่นนี้ขอสิทธิ์เพิ่ม\n' +
      'กด ห้องสมุด → อัปเดตระบบ อีกครั้ง แล้วกดอนุญาต จากนั้นกดเมนูเดิมอีกครั้งเพื่อเปิดใช้งานรุ่นใหม่\n' +
      '(ระหว่างนี้หน้าเว็บยังใช้รุ่นเดิมได้ตามปกติ)';
  } else if (r.noDeployment) {
    r.title = r.code ? 'ติดตั้งโค้ดรุ่นใหม่แล้ว' : 'โค้ดเป็นรุ่นล่าสุดแล้ว';
    r.message = 'ยังไม่พบ Web App ของไฟล์นี้ ให้ทำขั้นที่ 4 ในคู่มือ (ทำให้ใช้งานได้ → การทำให้ใช้งานได้รายการใหม่)';
  } else if (r.code || r.deployments) {
    r.title = 'อัปเดตเสร็จแล้ว';
    r.message = 'หลังบ้านเป็นรุ่น ' + r.release + ' แล้ว\nเครื่องในห้องสมุดใช้ลิงก์เดิมได้เลย เปิดหน้าเว็บใหม่หนึ่งครั้ง';
  } else {
    r.title = 'เป็นรุ่นล่าสุดแล้ว';
    r.message = 'หลังบ้านเป็นรุ่น ' + r.release + ' อยู่แล้ว ไม่ต้องทำอะไร';
  }
  return r;
}

/** กันไฟล์เสียหรือไม่ครบ — รุ่นใหม่ต้องมี manifest และไฟล์หลักครบ ไม่งั้นอาจอัปเดตครั้งต่อไปไม่ได้ */
function checkBundle_(b) {
  if (!b || b.format !== 1 || !Array.isArray(b.files) || !b.release) throw updateError_('BUNDLE', 'รูปแบบไฟล์อัปเดตไม่ถูกต้อง');
  var names = {};
  b.files.forEach(function (f) {
    if (!f || !/^[A-Za-z0-9_]+$/.test(f.name) || UPDATE_FILE_TYPES.indexOf(f.type) < 0 || typeof f.source !== 'string') {
      throw updateError_('BUNDLE', 'ไฟล์อัปเดตมีรายการไม่ถูกต้อง: ' + (f && f.name));
    }
    names[f.type + ':' + f.name] = true;
  });
  var missing = UPDATE_REQUIRED_FILES.filter(function (n) { return !names['SERVER_JS:' + n]; });
  if (!names['JSON:appsscript']) missing.push('appsscript');
  if (missing.length) throw updateError_('BUNDLE', 'ไฟล์อัปเดตไม่ครบ ขาด ' + missing.join(', '));
}

function sameFiles_(a, b) {
  var ka = filesKey_(a), kb = filesKey_(b);
  return ka === kb;
}

function filesKey_(files) {
  return (files || []).map(function (f) {
    return f.type + ':' + f.name + '\n' + normalizeSource_(f);
  }).sort().join('\n\u0000\n');
}

/** Google อาจจัดรูปแบบ manifest ใหม่และตัดช่องว่างท้ายบรรทัด — เทียบเฉพาะเนื้อหา */
function normalizeSource_(f) {
  var s = String(f.source || '').replace(/\r\n?/g, '\n');
  if (f.type === 'JSON') {
    try { return JSON.stringify(sortKeys_(JSON.parse(s))); } catch (e) { /* เทียบเป็นข้อความ */ }
  }
  return s.split('\n').map(function (l) { return l.replace(/\s+$/, ''); }).join('\n').replace(/\n+$/, '');
}

function sortKeys_(v) {
  if (Array.isArray(v)) return v.map(sortKeys_);
  if (!v || typeof v !== 'object') return v;
  var o = {};
  Object.keys(v).sort().forEach(function (k) { o[k] = sortKeys_(v[k]); });
  return o;
}

function addedScopes_(oldFiles, newFiles) {
  var before = manifestScopes_(oldFiles);
  return manifestScopes_(newFiles).filter(function (s) { return before.indexOf(s) < 0; });
}

function manifestScopes_(files) {
  var m = (files || []).filter(function (f) { return f.type === 'JSON' && f.name === 'appsscript'; })[0];
  try { return (m && JSON.parse(m.source).oauthScopes) || []; } catch (e) { return []; }
}

function updateError_(code, message, status) {
  var e = new Error(message);
  e.updateCode = code;
  e.status = status;
  return e;
}

function updateErrorMessage_(e) {
  var msg = String(e && e.message || e);
  if (e && e.updateCode === 'SCRIPT_API' && /has not (been )?(used|enabled)|usersettings/i.test(msg) && e.status === 403) {
    return 'บัญชีนี้ยังไม่ได้เปิด Google Apps Script API (ทำครั้งเดียว)\n\n' +
      '1. เปิด ' + API_SETTINGS_URL_ + '\n' +
      '2. กด "Google Apps Script API" แล้วเลื่อนสวิตช์เป็น "เปิด"\n' +
      '3. รอ 1-2 นาที แล้วกด ห้องสมุด → อัปเดตระบบ อีกครั้ง';
  }
  if (e && e.updateCode === 'BUNDLE_FETCH') return 'ดาวน์โหลดรุ่นใหม่จาก library.ght.or.th ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่\n(' + msg + ')';
  if (e && e.updateCode === 'SCRIPT_API' && e.status === 403) {
    return 'บัญชีนี้ไม่มีสิทธิ์แก้โค้ดของไฟล์นี้ ให้เจ้าของไฟล์เป็นคนกดอัปเดต\n(' + msg + ')';
  }
  return msg + '\n\nถ้าแก้ไม่ได้ ถ่ายภาพหน้าจอนี้ส่งให้มูลนิธิ (ระบบเดิมยังใช้งานได้ตามปกติ)';
}

function updateUi_() {
  try { return SpreadsheetApp.getUi(); } catch (e) { return null; } // รันจากหน้าแก้โค้ดไม่มี UI
}

function updateSay_(ui, title, message) {
  if (ui) ui.alert(title, message, ui.ButtonSet.OK);
  else console.log(title + '\n' + message);
}

/** ห่อ UrlFetchApp + Apps Script API (projects.getContent/updateContent/versions/deployments) */
function scriptApiIo_(scriptId) {
  function call(method, path, body) {
    var opt = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
    if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
    var res = UrlFetchApp.fetch(SCRIPT_API_URL_ + scriptId + path, opt);
    var code = res.getResponseCode(), text = res.getContentText();
    if (code >= 300) {
      var m = text;
      try { m = JSON.parse(text).error.message; } catch (e) { /* ข้อความดิบ */ }
      throw updateError_('SCRIPT_API', 'Apps Script API ' + code + ': ' + m, code);
    }
    return text ? JSON.parse(text) : {};
  }
  return {
    bundle: function () {
      var url = PropertiesService.getScriptProperties().getProperty('UPDATE_URL') || UPDATE_BUNDLE_URL; // ทดสอบได้โดยไม่แตะโค้ด
      if (!/^https:\/\//.test(url)) throw updateError_('BUNDLE', 'UPDATE_URL ต้องขึ้นต้นด้วย https://');
      var res;
      try {
        res = UrlFetchApp.fetch(url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), { muteHttpExceptions: true });
      } catch (e) {
        throw updateError_('BUNDLE_FETCH', String(e.message || e));
      }
      if (res.getResponseCode() !== 200) throw updateError_('BUNDLE_FETCH', 'HTTP ' + res.getResponseCode());
      try { return JSON.parse(res.getContentText()); } catch (e) { throw updateError_('BUNDLE', 'ไฟล์อัปเดตไม่ใช่ JSON'); }
    },
    content: function (version) {
      return call('get', '/content' + (version ? '?versionNumber=' + version : '')).files || [];
    },
    updateContent: function (files) {
      call('put', '/content', { files: files.map(function (f) { return { name: f.name, type: f.type, source: f.source }; }) });
    },
    deployments: function () {
      var all = [], token = '';
      do {
        var page = call('get', '/deployments?pageSize=50' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
        all = all.concat(page.deployments || []);
        token = page.nextPageToken;
      } while (token);
      return all;
    },
    createVersion: function (description) {
      return call('post', '/versions', { description: description });
    },
    updateDeployment: function (deploymentId, versionNumber, description) {
      call('put', '/deployments/' + encodeURIComponent(deploymentId), {
        deploymentConfig: { scriptId: scriptId, versionNumber: versionNumber, manifestFileName: 'appsscript', description: description }
      });
    }
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runUpdate_: runUpdate_, checkBundle_: checkBundle_, sameFiles_: sameFiles_, addedScopes_: addedScopes_, updateErrorMessage_: updateErrorMessage_, updateError_: updateError_ };
}
