/* GHTPin — PIN ผู้ดูแล: ตรวจรูปแบบ, แฮชแบบมีเกลือ (SHA-256), ตัวจำกัดการเดา
 * หมายเหตุ: เป็นตัวกันเด็ก/ผู้ใช้ทั่วไปไม่ให้เข้าหน้าจัดการ ไม่ใช่ระบบความปลอดภัยเต็มรูปแบบ
 * เพราะรหัสเชื่อมต่อ (API key) อยู่ในเครื่องที่ตั้งค่าแล้ว ผู้ที่รู้เทคนิคยังเรียกหลังบ้านตรง ๆ ได้ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GHTPin = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  function cryptoObj() {
    var c = typeof globalThis !== 'undefined' && globalThis.crypto;
    if (!c || !c.subtle || !c.getRandomValues) throw new Error('เบราว์เซอร์นี้ใช้ PIN ไม่ได้ (ต้องเปิดผ่าน https)');
    return c;
  }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }

  /** รูปแบบ PIN: ตัวเลข 4-8 หลัก → null ถ้าใช้ได้ หรือข้อความแจ้งปัญหา */
  function validate(pin) {
    return /^\d{4,8}$/.test(String(pin)) ? null : 'PIN ต้องเป็นตัวเลข 4-8 หลัก';
  }
  function digest(salt, pin) {
    return cryptoObj().subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin)).then(hex);
  }
  /** สร้างค่าที่เก็บใน Settings: "เกลือ:แฮช" */
  function make(pin) {
    var err = validate(pin); if (err) return Promise.reject(new Error(err));
    var salt = hex(cryptoObj().getRandomValues(new Uint8Array(16)));
    return digest(salt, String(pin)).then(function (h) { return salt + ':' + h; });
  }
  function isSet(record) { return /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(String(record || '')); }
  function verify(pin, record) {
    if (!isSet(record)) return Promise.resolve(false);
    var p = String(record).split(':');
    return digest(p[0], String(pin)).then(function (h) { return h === p[1]; });
  }

  /** ตัวจำกัดการเดา: ผิด max ครั้งติดกัน → ล็อก lockMs มิลลิวินาที */
  function limiter(opt) {
    var max = (opt && opt.max) || 5, lockMs = (opt && opt.lockMs) || 30000, now = (opt && opt.now) || Date.now;
    var fails = 0, until = 0;
    return {
      remainingMs: function () { return Math.max(0, until - now()); },
      fail: function () { fails++; if (fails >= max) { until = now() + lockMs; fails = 0; } },
      ok: function () { fails = 0; until = 0; }
    };
  }

  return { validate: validate, make: make, verify: verify, isSet: isSet, limiter: limiter };
});
