// แปลง schema/*.json และ seed/*.json เป็น src/GeneratedData.js ให้ Apps Script ใช้ (อ่านไฟล์ในเครื่องไม่ได้)
// รัน: node scripts/build-gas-data.js   (เทสต์ตรวจว่าไฟล์ที่สร้างตรงกับต้นทางเสมอ)
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const readJson = p => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));

function render() {
  const schema = readJson('schema/tables.json');
  const settings = readJson('schema/settings-defaults.json');
  const sample = readJson('seed/sample-data.json');
  return [
    '// สร้างอัตโนมัติโดย scripts/build-gas-data.js — ห้ามแก้ด้วยมือ',
    'var SCHEMA = ' + JSON.stringify(schema) + ';',
    'var SETTINGS_DEFAULTS = ' + JSON.stringify(settings) + ';',
    'var SAMPLE_DATA = ' + JSON.stringify(sample) + ';',
    ''
  ].join('\n');
}

const target = path.join(root, 'src', 'GeneratedData.js');
if (require.main === module) {
  fs.writeFileSync(target, render());
  console.log('wrote ' + path.relative(root, target));
}
module.exports = { render, target };
