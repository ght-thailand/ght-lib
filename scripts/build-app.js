// สร้าง app/app.html จาก app/app.src.html + app/core.js + app/registry.js (ฝัง core.js และ registry.js ลงในหน้าเดียว ให้ไฟล์เดียวใช้งานได้)
// ใช้: node scripts/build-app.js   (เทสต์ตรวจว่า app.html ตรงกับต้นฉบับเสมอ)
const fs = require('fs');
const path = require('path');

function build(root) {
  const src = fs.readFileSync(path.join(root, 'app/app.src.html'), 'utf8');
  const core = fs.readFileSync(path.join(root, 'app/core.js'), 'utf8');
  const reg = fs.readFileSync(path.join(root, 'app/registry.js'), 'utf8');
  for (const [n, t] of [['core.js', core], ['registry.js', reg]]) if (t.includes('</script')) throw new Error(n + ' มี </script ซึ่งจะทำให้หน้าเว็บพัง');
  return src.replace('/*__CORE__*/', () => core).replace('/*__REGISTRY__*/', () => reg);
}

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const out = build(root);
  fs.writeFileSync(path.join(root, 'app/app.html'), out);
  console.log('เขียน app/app.html (' + out.length + ' ตัวอักษร)');
}
module.exports = { build };
