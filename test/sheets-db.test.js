const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const schema = require('../schema/tables.json');

/** แท็บ Sheet จำลองเป็นตาราง 2 มิติ (แถว/คอลัมน์นับจาก 1 แบบ Apps Script) */
function fakeSheet(rows) {
  const g = rows.map(r => r.slice());
  let maxCols = Math.max(...g.map(r => r.length));
  const cell = (r, c) => (g[r - 1] && g[r - 1][c - 1] !== undefined ? g[r - 1][c - 1] : '');
  const put = (r, c, v) => { while (g.length < r) g.push([]); g[r - 1][c - 1] = v; };
  const range = (r, c, nr = 1, nc = 1) => ({
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cell(r + i, c + j))),
    setValues(v) { v.forEach((row, i) => row.forEach((x, j) => put(r + i, c + j, x))); return this; },
    setValue: v => put(r, c, v),
    setFontWeight() { return this; },
    setBackground() { return this; }
  });
  return {
    g,
    getRange: range,
    getLastRow: () => g.reduce((n, r, i) => (r.some(v => v !== '' && v !== undefined) ? i + 1 : n), 0),
    getLastColumn: () => Math.max(0, ...g.map(r => r.reduce((n, v, i) => (v !== '' && v !== undefined ? i + 1 : n), 0))),
    getMaxRows: () => 1000,
    insertRowsAfter() {},
    getMaxColumns: () => maxCols,
    insertColumnsAfter: (_, n) => { maxCols += n; }
  };
}

function loadDb(sheets) {
  const ctx = vm.createContext({
    SCHEMA: schema,
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null }) },
    Utilities: { formatDate: d => d.toISOString() },
    apiError_: (code, msg) => Object.assign(new Error(msg), { apiCode: code })
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'SheetsDb.js'), 'utf8'), ctx);
  return ctx.sheetsDb_();
}

const H = schema.tables.Copies.fields.map(f => f.name);

test('อ่านตามชื่อหัวคอลัมน์: ครูสลับคอลัมน์หรือแทรกคอลัมน์ของตัวเอง ข้อมูลไม่เพี้ยน', () => {
  const head = ['หมายเหตุครู', ...H.slice().reverse()];
  const row = Object.fromEntries(H.map(h => [h, '']));
  Object.assign(row, { copy_id: 'B0001', book_id: 'BK00001', status: 'พร้อมยืม' });
  const sh = fakeSheet([head, ['ปกขาด', ...H.slice().reverse().map(h => row[h])], ['', ...H.map(() => '')]]);
  const rows = loadDb({ Copies: sh }).read('Copies');
  assert.equal(rows.length, 1, 'แถวที่ไม่มีรหัสคือแถวว่าง');
  assert.equal(rows[0].copy_id, 'B0001');
  assert.equal(rows[0].status, 'พร้อมยืม');
  assert.equal(rows[0]['หมายเหตุครู'], 'ปกขาด');
});

test('เพิ่ม/แก้ฟิลด์ที่ยังไม่มีคอลัมน์ → หลังบ้านเพิ่มหัวคอลัมน์ต่อท้ายเอง ไม่ทับคอลัมน์เดิม', () => {
  const old = H.filter(h => h !== 'note'); // Sheet รุ่นเก่าที่ยังไม่มีบางคอลัมน์
  const sh = fakeSheet([old]);
  const db = loadDb({ Copies: sh });
  db.append('Copies', { copy_id: 'B0001', book_id: 'BK00001', status: 'พร้อมยืม', shelf_photo: 'x.jpg' });
  assert.deepEqual(sh.g[0], [...old, 'note', 'shelf_photo']);
  assert.ok(db.update('Copies', 'copy_id', 'B0001', { status: 'ซ่อม', color_tag: 'แดง' }));
  assert.deepEqual(sh.g[0].slice(-3), ['note', 'shelf_photo', 'color_tag']);
  const r = db.read('Copies')[0];
  assert.equal(r.status, 'ซ่อม');
  assert.equal(r.shelf_photo, 'x.jpg');
  assert.equal(r.color_tag, 'แดง');
  assert.equal(r.book_id, 'BK00001');
});
