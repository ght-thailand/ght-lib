const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { runUpdate_, checkBundle_, sameFiles_, updateErrorMessage_, updateError_ } = require('../src/Update.js');
const { buildBundle } = require('../scripts/build-backend-bundle.js');

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];
const manifest = scopes => ({ name: 'appsscript', type: 'JSON', source: JSON.stringify({ timeZone: 'Asia/Bangkok', oauthScopes: scopes }, null, 2) });
const js = (name, source) => ({ name, type: 'SERVER_JS', source });
const files = (tag, scopes = SCOPES) => [manifest(scopes), ...['Update', 'Setup', 'Main', 'Api'].map(n => js(n, `// ${n} ${tag}\n`))];
const bundle = (tag, scopes) => ({ format: 1, release: tag, files: files(tag, scopes) });

/** จำลองโปรเจกต์ Apps Script: โค้ดล่าสุด (HEAD), เวอร์ชันที่บันทึกไว้, และ deployment */
function fakeProject(headTag, { deployments } = {}) {
  const p = {
    head: files(headTag),
    versions: { 1: files(headTag) },
    deployments: deployments || [
      { deploymentId: 'HEAD', deploymentConfig: { description: 'head' }, entryPoints: [{ entryPointType: 'WEB_APP' }] },
      { deploymentId: 'D1', deploymentConfig: { versionNumber: 1, description: 'ห้องสมุด' }, entryPoints: [{ entryPointType: 'WEB_APP' }] },
      { deploymentId: 'LIB', deploymentConfig: { versionNumber: 1 }, entryPoints: [{ entryPointType: 'EXECUTION_API' }] }
    ],
    calls: []
  };
  p.io = b => ({
    bundle: () => b,
    content: v => (v ? p.versions[v] : p.head).map(f => ({ ...f })),
    updateContent: fs_ => { p.calls.push('updateContent'); p.head = fs_.map(f => ({ ...f })); },
    deployments: () => p.deployments,
    createVersion: () => {
      const n = Math.max(...Object.keys(p.versions).map(Number)) + 1;
      p.versions[n] = p.head.map(f => ({ ...f }));
      p.calls.push('createVersion');
      return { versionNumber: n };
    },
    updateDeployment: (id, v) => { p.calls.push('deploy:' + id + '@' + v); p.deployments.find(d => d.deploymentId === id).deploymentConfig.versionNumber = v; }
  });
  return p;
}
const yes = () => true;

test('อัปเดต: แทนโค้ด สร้างเวอร์ชัน แล้วชี้ Web App เดิมไปรุ่นใหม่ (ไม่แตะ HEAD/deployment ที่ไม่ใช่ Web App)', () => {
  const p = fakeProject('old');
  const r = runUpdate_(p.io(bundle('new')), yes);
  assert.deepEqual(p.calls, ['updateContent', 'createVersion', 'deploy:D1@2']);
  assert.ok(sameFiles_(p.head, files('new')));
  assert.equal(r.title, 'อัปเดตเสร็จแล้ว');
  assert.equal(p.deployments.find(d => d.deploymentId === 'LIB').deploymentConfig.versionNumber, 1);
});

test('อัปเดต: กดซ้ำไม่ทำอะไรเพิ่ม และบอกว่าเป็นรุ่นล่าสุดแล้ว', () => {
  const p = fakeProject('old');
  runUpdate_(p.io(bundle('new')), yes);
  p.calls = [];
  const r = runUpdate_(p.io(bundle('new')), () => assert.fail('ไม่ต้องถามซ้ำ'));
  assert.deepEqual(p.calls, []);
  assert.equal(r.title, 'เป็นรุ่นล่าสุดแล้ว');
});

test('อัปเดต: ผู้ใช้กดยกเลิก ไม่แตะอะไรเลย', () => {
  const p = fakeProject('old');
  assert.equal(runUpdate_(p.io(bundle('new')), () => false), null);
  assert.deepEqual(p.calls, []);
});

test('อัปเดต: รุ่นใหม่ขอสิทธิ์เพิ่ม → ติดตั้งโค้ดแต่ยังไม่ชี้ Web App จนกว่ากดอีกครั้ง (หลังอนุญาต)', () => {
  const p = fakeProject('old');
  const more = [...SCOPES, 'https://www.googleapis.com/auth/script.projects'];
  const r1 = runUpdate_(p.io(bundle('new', more)), yes);
  assert.equal(r1.needsReauth, true);
  assert.deepEqual(p.calls, ['updateContent']);
  p.calls = [];
  const r2 = runUpdate_(p.io(bundle('new', more)), () => assert.fail('โค้ดตรงแล้ว ไม่ต้องถาม'));
  assert.deepEqual(p.calls, ['createVersion', 'deploy:D1@2']);
  assert.equal(r2.title, 'อัปเดตเสร็จแล้ว');
});

test('อัปเดต: โค้ดตรงแล้วแต่ Web App ยังชี้รุ่นเก่า (เช่น วางโค้ดเองแต่ลืม deploy) → ชี้ไปรุ่นใหม่ให้', () => {
  const p = fakeProject('old');
  p.head = files('new');
  runUpdate_(p.io(bundle('new')), () => assert.fail('ไม่ต้องถาม'));
  assert.deepEqual(p.calls, ['createVersion', 'deploy:D1@2']);
});

test('อัปเดต: ยังไม่มี Web App → ติดตั้งโค้ดแล้วบอกให้ทำขั้นที่ 4', () => {
  const p = fakeProject('old', { deployments: [] });
  const r = runUpdate_(p.io(bundle('new')), yes);
  assert.equal(r.noDeployment, true);
  assert.deepEqual(p.calls, ['updateContent']);
  assert.match(r.message, /ขั้นที่ 4/);
});

test('เทียบโค้ด: ไม่สน CRLF ช่องว่างท้ายบรรทัด และการจัดรูปแบบ manifest ใหม่ของ Google', () => {
  const a = files('x');
  const b = a.map(f => f.type === 'JSON'
    ? { ...f, source: JSON.stringify({ oauthScopes: SCOPES, timeZone: 'Asia/Bangkok' }) }
    : { ...f, source: f.source.replace(/\n/g, '  \r\n') + '\n\n' });
  assert.ok(sameFiles_(a, b));
  assert.ok(!sameFiles_(a, files('y')));
  assert.ok(!sameFiles_(a, a.slice(1)), 'ไฟล์หายไปต้องถือว่าต่าง');
});

test('ไฟล์อัปเดต: ปฏิเสธถ้ารูปแบบผิดหรือขาดไฟล์หลัก (กันอัปเดตแล้วอัปเดตต่อไม่ได้)', () => {
  checkBundle_(bundle('ok'));
  const bad = mut => { const b = bundle('x'); mut(b); assert.throws(() => checkBundle_(b), e => e.updateCode === 'BUNDLE'); };
  bad(b => { b.format = 2; });
  bad(b => { delete b.release; });
  bad(b => { b.files = b.files.filter(f => f.name !== 'Update'); });
  bad(b => { b.files = b.files.filter(f => f.name !== 'appsscript'); });
  bad(b => { b.files.push(js('../evil', '')); });
  bad(b => { b.files.push({ name: 'X', type: 'BINARY', source: '' }); });
});

test('bundle จริงจาก src/: มีทุกไฟล์ ผ่านการตรวจ และ manifest ขอสิทธิ์ที่ตัวอัปเดตต้องใช้', () => {
  const b = buildBundle('test');
  checkBundle_(b);
  const src = fs.readdirSync(path.join(__dirname, '..', 'src'));
  assert.equal(b.files.length, src.length);
  const scopes = JSON.parse(b.files.find(f => f.name === 'appsscript').source).oauthScopes;
  for (const s of ['script.external_request', 'script.projects', 'script.deployments']) {
    assert.ok(scopes.includes('https://www.googleapis.com/auth/' + s), s);
  }
  assert.ok(b.files.every(f => !f.source.includes('\r')), 'ต้องเป็น LF');
});

test('ข้อความผิดพลาด: ยังไม่เปิด Apps Script API → บอกวิธีเปิดเป็นขั้นตอน', () => {
  const e = updateError_('SCRIPT_API', 'Apps Script API 403: User has not enabled the Apps Script API. Enable it by visiting https://script.google.com/home/usersettings then retry.', 403);
  assert.match(updateErrorMessage_(e), /script\.google\.com\/home\/usersettings[\s\S]*อัปเดตระบบ อีกครั้ง/);
  const denied = updateError_('SCRIPT_API', 'Apps Script API 403: The caller does not have permission', 403);
  assert.match(updateErrorMessage_(denied), /เจ้าของไฟล์/);
});
