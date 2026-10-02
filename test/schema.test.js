const test = require('node:test');
const assert = require('node:assert/strict');
const schema = require('../schema/tables.json');

const EXPECTED = ['Books', 'Copies', 'Members', 'Loans', 'Settings', 'Reading_Log', 'Activity_Log'];
const TYPES = ['string', 'number', 'date', 'datetime', 'enum'];

test('มีครบ 7 แท็บ และ Books/Copies แยกกัน', () => {
  assert.deepEqual(Object.keys(schema.tables), EXPECTED);
});

test('ทุกตารางมีคีย์ที่เป็นฟิลด์จริง และชื่อฟิลด์ไม่ซ้ำ', () => {
  for (const [name, t] of Object.entries(schema.tables)) {
    const names = t.fields.map(f => f.name);
    assert.equal(new Set(names).size, names.length, `${name}: ชื่อฟิลด์ซ้ำ`);
    assert.ok(names.includes(t.key), `${name}: ไม่มีฟิลด์คีย์ ${t.key}`);
  }
});

test('ชนิดฟิลด์ถูกต้อง และ enum มี values', () => {
  for (const [name, t] of Object.entries(schema.tables)) {
    for (const f of t.fields) {
      assert.ok(TYPES.includes(f.type), `${name}.${f.name}: ชนิด ${f.type}`);
      if (f.type === 'enum') assert.ok(f.values && f.values.length, `${name}.${f.name}: enum ไม่มี values`);
    }
  }
});

test('ref ชี้ไปยังฟิลด์ที่มีอยู่จริง', () => {
  for (const [name, t] of Object.entries(schema.tables)) {
    for (const f of t.fields.filter(f => f.ref)) {
      const [tbl, col] = f.ref.split('.');
      assert.ok(schema.tables[tbl], `${name}.${f.name}: ไม่มีตาราง ${tbl}`);
      assert.ok(schema.tables[tbl].fields.some(x => x.name === col), `${name}.${f.name}: ไม่มีฟิลด์ ${f.ref}`);
    }
  }
});

test('Loans เป็น append-only และค่าปรับเริ่มต้น 0', () => {
  assert.equal(schema.tables.Loans.appendOnly, true);
  assert.equal(schema.tables.Loans.fields.find(f => f.name === 'fine').default, 0);
});
