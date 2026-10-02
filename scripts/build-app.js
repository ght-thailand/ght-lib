// สร้าง app/app.html จาก app/app.src.html + app/core.js (ฝัง core.js ลงในหน้าเดียว ให้ไฟล์เดียวใช้งานได้)
// ใช้: node scripts/build-app.js   (เทสต์ตรวจว่า app.html ตรงกับต้นฉบับเสมอ)
const fs = require('fs');
const path = require('path');

function build(root) {
  const src = fs.readFileSync(path.join(root, 'app/app.src.html'), 'utf8');
  const core = fs.readFileSync(path.join(root, 'app/core.js'), 'utf8');
  if (core.includes('</script')) throw new Error('core.js มี </script ซึ่งจะทำให้หน้าเว็บพัง');
  return src.replace('/*__CORE__*/', () => core);
}

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const out = build(root);
  fs.writeFileSync(path.join(root, 'app/app.html'), out);
  console.log('เขียน app/app.html (' + out.length + ' ตัวอักษร)');
}
module.exports = { build };
