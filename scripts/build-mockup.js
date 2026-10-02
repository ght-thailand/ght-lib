// สร้าง mockup/loan-screen.html (ไฟล์เดียวจบ เปิดในเบราว์เซอร์ได้เลย) จากเทมเพลต + ข้อมูลตัวอย่าง
// รัน: node scripts/build-mockup.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const seed = require('../seed/sample-data.json');
const settings = require('../schema/settings-defaults.json');

const src = path.join(root, 'mockup', 'loan-screen.src.html');
const target = path.join(root, 'mockup', 'loan-screen.html');

function render() {
  const db = {
    settings: Object.fromEntries(settings.map(s => [s.key, s.value])),
    members: seed.Members.map(m => ({
      id: m.member_id, type: m.member_type, cls: m.class_level || '', status: m.status,
      name: [m.prefix, m.first_name, m.last_name].filter(Boolean).join(' '), nick: m.nickname || m.first_name
    })),
    books: Object.fromEntries(seed.Books.map(b => [b.book_id, { title: b.title, dewey: b.dewey_class, call: b.call_number }])),
    copies: seed.Copies.map(c => ({ id: c.copy_id, book: c.book_id, status: c.status })),
    loans: seed.Loans.filter(l => l.status !== 'คืนแล้ว').map(l => ({ copy: l.copy_id, member: l.member_id, dueDays: l.due_days_from_today }))
  };
  return fs.readFileSync(src, 'utf8').replace('/*__DB__*/null', JSON.stringify(db));
}

module.exports = { render, target };

if (require.main === module) {
  fs.writeFileSync(target, render());
  console.log('wrote', path.relative(root, target));
}
