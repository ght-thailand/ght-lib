const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { build } = require('../scripts/build-app.js');

const root = path.join(__dirname, '..');

test('app/app.html ตรงกับต้นฉบับ (รัน node scripts/build-app.js ถ้าไม่ตรง)', () => {
  assert.equal(fs.readFileSync(path.join(root, 'app/app.html'), 'utf8'), build(root));
});

test('app.html ไม่ฝังที่อยู่ Web App หรือรหัสเชื่อมต่อ', () => {
  const html = fs.readFileSync(path.join(root, 'app/app.html'), 'utf8');
  assert.doesNotMatch(html, /AKfycb[\w-]{20,}/);
  assert.doesNotMatch(html, /\b[0-9a-f]{40}\b/);
});

test('สคริปต์ในหน้าเว็บ parse ผ่าน', () => {
  const html = fs.readFileSync(path.join(root, 'app/app.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.equal(scripts.length, 2);
  for (const s of scripts) new Function(s);
});
