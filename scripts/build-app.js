// สร้าง app/app.html จาก app/app.src.html + app/core.js + registry.js + barcodes.js + print.js + settings.js + pin.js + reports.js (ฝังทั้งหมด ลงในหน้าเดียว ให้ไฟล์เดียวใช้งานได้)
// ใช้: node scripts/build-app.js   (เทสต์ตรวจว่า app.html ตรงกับต้นฉบับเสมอ)
const fs = require('fs');
const path = require('path');

function build(root) {
  const src = fs.readFileSync(path.join(root, 'app/app.src.html'), 'utf8');
  const core = fs.readFileSync(path.join(root, 'app/core.js'), 'utf8');
  const reg = fs.readFileSync(path.join(root, 'app/registry.js'), 'utf8');
  const bar = fs.readFileSync(path.join(root, 'app/barcodes.js'), 'utf8');
  const prn = fs.readFileSync(path.join(root, 'app/print.js'), 'utf8');
  const set = fs.readFileSync(path.join(root, 'app/settings.js'), 'utf8');
  const pin = fs.readFileSync(path.join(root, 'app/pin.js'), 'utf8');
  const rep = fs.readFileSync(path.join(root, 'app/reports.js'), 'utf8');
  for (const [n, t] of [['core.js', core], ['registry.js', reg], ['barcodes.js', bar], ['print.js', prn], ['settings.js', set], ['pin.js', pin], ['reports.js', rep]]) if (t.includes('</script')) throw new Error(n + ' มี </script ซึ่งจะทำให้หน้าเว็บพัง');
  return src.replace('/*__CORE__*/', () => core).replace('/*__REGISTRY__*/', () => reg)
    .replace('/*__BARCODES__*/', () => bar).replace('/*__PRINT__*/', () => prn).replace('/*__SETTINGS__*/', () => set).replace('/*__PIN__*/', () => pin)
    .replace('/*__REPORTS__*/', () => rep)
    .replaceAll('__GHT_LOGO__', 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'app/ght-logo-128.png')).toString('base64'));
}

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const out = build(root);
  fs.writeFileSync(path.join(root, 'app/app.html'), out);
  console.log('เขียน app/app.html (' + out.length + ' ตัวอักษร)');
}
module.exports = { build };
