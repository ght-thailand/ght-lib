// อัปเดตหลังบ้าน (โค้ด Apps Script) ของหลายโรงเรียนในคำสั่งเดียว ด้วย clasp
// ใช้ได้กับโรงเรียนที่แชร์ไฟล์ Sheet ให้บัญชีมูลนิธิเป็น "ผู้แก้ไข" เท่านั้น
//
//   node scripts/update-schools.js                 อัปเดตทุกโรงเรียนใน schools.json
//   node scripts/update-schools.js --dry-run       ดึงโค้ดเดิมมาสำรองและตรวจสิทธิ์ที่เปลี่ยน แต่ไม่ส่งโค้ดใหม่
//   node scripts/update-schools.js --only "ชื่อ"    เฉพาะโรงเรียนเดียว
//   node scripts/update-schools.js --list other.json
//
// ต่อโรงเรียน: clone โค้ดเดิมเก็บไว้ที่ school-backups/ → push โค้ดจาก src/ → สร้างเวอร์ชันใหม่
// → ชี้ Web App เดิมทุกตัว (deployment ที่มีเลขเวอร์ชัน) ไปที่เวอร์ชันใหม่ ลิงก์ /exec จึงไม่เปลี่ยน
// schools.json อยู่นอก git (มีรหัสสคริปต์ของโรงเรียน): [{ "name": "โรงเรียน...", "scriptId": "..." }]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function parseArgs(argv) {
  const o = { dryRun: false, only: null, list: path.join(ROOT, 'schools.json'), desc: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--only') o.only = argv[++i];
    else if (a === '--list') o.list = path.resolve(argv[++i]);
    else if (a === '--desc') o.desc = argv[++i];
    else throw new Error('ไม่รู้จักตัวเลือก ' + a);
  }
  return o;
}

function readSchools(file, only) {
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(list)) throw new Error(file + ' ต้องเป็นรายการ [{ name, scriptId }]');
  for (const s of list) if (!s || !s.name || !/^[\w-]{20,}$/.test(s.scriptId || '')) throw new Error('รายการไม่ถูกต้อง: ' + JSON.stringify(s));
  const picked = only ? list.filter(s => s.name === only) : list;
  if (only && !picked.length) throw new Error('ไม่พบโรงเรียนชื่อ ' + only + ' ใน ' + file);
  return picked;
}

// สิทธิ์ที่เพิ่มขึ้นทำให้โรงเรียนต้องกดอนุญาตใหม่ ไม่งั้น Web App จะเรียกไม่ได้
function scopeChanges(oldManifest, newManifest) {
  const a = new Set(oldManifest.oauthScopes || []);
  const b = new Set(newManifest.oauthScopes || []);
  return { added: [...b].filter(x => !a.has(x)), removed: [...a].filter(x => !b.has(x)) };
}

// HEAD (@HEAD) ไม่มีเลขเวอร์ชันและตามโค้ดล่าสุดอยู่แล้ว เหลือเฉพาะ deployment ที่ผูกกับเวอร์ชัน
function versionedDeployments(list) {
  return list.filter(d => d.versionNumber != null).map(d => d.deploymentId);
}

function claspRunner(cwd) {
  return function clasp(args, { json = false } = {}) {
    for (const a of args) if (/["%]/.test(a)) throw new Error('อาร์กิวเมนต์มีอักขระที่ใช้ไม่ได้: ' + a);
    const full = json ? args.concat('--json') : args;
    const r = spawnSync('clasp ' + full.map(a => '"' + a + '"').join(' '), { cwd, shell: true, encoding: 'utf8' });
    const out = (r.stdout || '') + (r.stderr || '');
    if (r.status !== 0) throw new Error('clasp ' + args[0] + ' ล้มเหลว:\n' + out.trim());
    if (!json) return out;
    const start = r.stdout.search(/[[{]/);
    return JSON.parse(r.stdout.slice(start));
  };
}

function copySrc(dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'src'))) fs.copyFileSync(path.join(ROOT, 'src', f), path.join(dest, f));
}

function stamp() {
  return new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
}

function defaultDesc() {
  const r = spawnSync('git', ['log', '-1', '--format=%cs %h'], { cwd: ROOT, encoding: 'utf8' });
  return 'GHT-Lib ' + (r.stdout || '').trim();
}

// คืน { name, ok, version?, deployments?, scopes, backup, error? }
function updateSchool(school, opts, makeClasp = claspRunner) {
  const res = { name: school.name, ok: false, scopes: { added: [], removed: [] } };
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ght-update-'));
  try {
    // 1) ดึงโค้ดเดิมมาเก็บ ใช้ย้อนกลับได้ และเทียบสิทธิ์
    // clone ในโฟลเดอร์ชั่วคราวนอก repo: clasp หา .clasp.json ขึ้นไปทางโฟลเดอร์แม่ ถ้าเจอของ repo จะเงียบแล้วไม่ clone
    const before = path.join(work, 'before');
    fs.mkdirSync(before);
    makeClasp(before)(['clone-script', school.scriptId, '--rootDir', '.']);
    if (!fs.existsSync(path.join(before, 'appsscript.json'))) throw new Error('clone โค้ดเดิมไม่ได้ (บัญชีนี้ไม่มีสิทธิ์แก้ไข หรือรหัสสคริปต์ผิด)');
    fs.rmSync(path.join(before, '.clasp.json'), { force: true });
    const backup = path.join(ROOT, 'school-backups', school.name.replace(/[\\/:*?"<>|]/g, '_') + '-' + stamp());
    fs.cpSync(before, backup, { recursive: true });
    res.backup = backup;
    const oldManifest = JSON.parse(fs.readFileSync(path.join(before, 'appsscript.json'), 'utf8'));
    const newManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/appsscript.json'), 'utf8'));
    res.scopes = scopeChanges(oldManifest, newManifest);

    const clasp = makeClasp(work);
    const deployments = versionedDeployments(clasp(['deployments', school.scriptId], { json: true }));
    if (!deployments.length) throw new Error('ไม่พบ Web App ที่ผูกเวอร์ชัน (โรงเรียนยังไม่ได้ติดตั้ง หรือ deploy แบบ @HEAD)');
    res.deployments = deployments;
    if (opts.dryRun) { res.ok = true; return res; }

    // 2) ส่งโค้ดใหม่ → เวอร์ชันใหม่ → ชี้ Web App เดิมไปที่เวอร์ชันนั้น
    const next = path.join(work, 'next');
    copySrc(path.join(next, 'src'));
    fs.writeFileSync(path.join(next, '.clasp.json'), JSON.stringify({ scriptId: school.scriptId, rootDir: 'src' }));
    const push = makeClasp(next);
    push(['push', '--force']);
    const v = push(['version', opts.desc], { json: true }).versionNumber;
    if (!Number.isInteger(v)) throw new Error('อ่านเลขเวอร์ชันไม่ได้');
    for (const id of deployments) push(['redeploy', id, '-V', String(v), '-d', opts.desc]);
    res.version = v;
    res.ok = true;
  } catch (e) {
    res.error = e.message;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  return res;
}

function report(r, dryRun) {
  const lines = [(r.ok ? '✓ ' : '✗ ') + r.name];
  if (r.ok && !dryRun) lines.push('  เวอร์ชัน ' + r.version + ' → Web App ' + r.deployments.length + ' ตัว');
  if (r.ok && dryRun) lines.push('  พบ Web App ' + r.deployments.length + ' ตัว (ยังไม่ได้ส่งโค้ด)');
  if (r.backup) lines.push('  โค้ดเดิมเก็บที่ ' + path.relative(ROOT, r.backup));
  if (r.scopes.added.length) lines.push('  ⚠ สิทธิ์ใหม่: ' + r.scopes.added.join(', ') + '\n    ครูต้องเปิด Sheet → เมนูห้องสมุด → กดอนุญาตใหม่ 1 ครั้ง');
  if (r.error) lines.push('  ' + r.error.replace(/\n/g, '\n  '));
  return lines.join('\n');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const schools = readSchools(opts.list, opts.only);
  opts.desc = opts.desc || defaultDesc();
  console.log((opts.dryRun ? '[ทดลอง] ' : '') + 'อัปเดต ' + schools.length + ' โรงเรียน · ' + opts.desc);
  let failed = 0;
  for (const s of schools) {
    const r = updateSchool(s, opts);
    if (!r.ok) failed++;
    console.log(report(r, opts.dryRun));
  }
  console.log(failed ? 'ไม่สำเร็จ ' + failed + ' โรงเรียน' : 'เรียบร้อยทุกโรงเรียน');
  process.exitCode = failed ? 1 : 0;
}

if (require.main === module) {
  try { main(); } catch (e) { console.error(e.message); process.exitCode = 2; }
}
module.exports = { parseArgs, readSchools, scopeChanges, versionedDeployments, updateSchool, report };
