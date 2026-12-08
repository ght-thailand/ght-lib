const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const u = require('../scripts/update-schools.js');

const ID = 'a'.repeat(40);

// clasp ปลอม: บันทึกคำสั่ง และตอบแบบเดียวกับ clasp 3
function fakeClasp(log, { oldScopes = [], deployments } = {}) {
  return cwd => (args, { json } = {}) => {
    log.push(args.join(' '));
    if (args[0] === 'clone-script') {
      fs.writeFileSync(path.join(cwd, 'appsscript.json'), JSON.stringify({ oauthScopes: oldScopes }));
      return '';
    }
    if (args[0] === 'deployments') return deployments || [
      { deploymentId: 'HEAD1' },
      { deploymentId: 'WEB1', versionNumber: 8 },
    ];
    if (args[0] === 'push') {
      assert.ok(fs.existsSync(path.join(cwd, 'src/Api.js')), 'ต้องคัดลอก src ก่อน push');
      assert.strictEqual(JSON.parse(fs.readFileSync(path.join(cwd, '.clasp.json'))).scriptId, ID);
      return '';
    }
    if (args[0] === 'version') { assert.ok(json); return { versionNumber: 9 }; }
    return '';
  };
}

function withBackupsCleaned(fn) {
  return () => {
    const dir = path.join(__dirname, '..', 'school-backups');
    const before = fs.existsSync(dir) ? new Set(fs.readdirSync(dir)) : new Set();
    try { fn(); } finally {
      if (fs.existsSync(dir)) for (const d of fs.readdirSync(dir)) if (!before.has(d)) fs.rmSync(path.join(dir, d), { recursive: true, force: true });
    }
  };
}

test('อัปเดตโรงเรียน: push → version → ชี้ Web App เดิมไปเวอร์ชันใหม่ ไม่แตะ HEAD', withBackupsCleaned(() => {
  const log = [];
  const r = u.updateSchool({ name: 'ทดสอบ', scriptId: ID }, { desc: 'd1' }, fakeClasp(log));
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.version, 9);
  assert.deepStrictEqual(log, ['clone-script ' + ID + ' --rootDir .', 'deployments ' + ID, 'push --force', 'version d1', 'redeploy WEB1 -V 9 -d d1']);
}));

test('dry-run ไม่ส่งโค้ด', withBackupsCleaned(() => {
  const log = [];
  const r = u.updateSchool({ name: 'ทดสอบ', scriptId: ID }, { desc: 'd', dryRun: true }, fakeClasp(log));
  assert.ok(r.ok);
  assert.ok(!log.some(l => /^(push|version|redeploy)/.test(l)));
}));

test('ไม่มี Web App ที่ผูกเวอร์ชัน = ล้มเหลวโดยไม่ push', withBackupsCleaned(() => {
  const log = [];
  const r = u.updateSchool({ name: 'ทดสอบ', scriptId: ID }, { desc: 'd' }, fakeClasp(log, { deployments: [{ deploymentId: 'HEAD1' }] }));
  assert.ok(!r.ok);
  assert.ok(!log.some(l => l.startsWith('push')));
}));

test('แจ้งเตือนเมื่อสิทธิ์ใหม่เพิ่มขึ้น', withBackupsCleaned(() => {
  const r = u.updateSchool({ name: 'ทดสอบ', scriptId: ID }, { desc: 'd', dryRun: true }, fakeClasp([], { oldScopes: [] }));
  const want = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/appsscript.json'))).oauthScopes;
  assert.deepStrictEqual(r.scopes.added, want);
  assert.match(u.report(r, true), /อนุญาตใหม่/);
}));

test('รายชื่อโรงเรียน: ตรวจรูปแบบและเลือกเฉพาะชื่อ', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ght-')), 's.json');
  fs.writeFileSync(f, JSON.stringify([{ name: 'ก', scriptId: ID }, { name: 'ข', scriptId: ID }]));
  assert.strictEqual(u.readSchools(f).length, 2);
  assert.deepStrictEqual(u.readSchools(f, 'ข').map(s => s.name), ['ข']);
  assert.throws(() => u.readSchools(f, 'ค'));
  fs.writeFileSync(f, JSON.stringify([{ name: 'ก', scriptId: 'สั้น' }]));
  assert.throws(() => u.readSchools(f));
});
