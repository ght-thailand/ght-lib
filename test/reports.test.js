const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../app/reports.js');

const data = {
  settings: { color_500: '#00FF00', academic_year: '2569' },
  books: [
    { book_id: 'BK1', title: 'ดาราศาสตร์', dewey_class: '500' },
    { book_id: 'BK2', title: 'นิทานภาพ', dewey_class: 'ด' }
  ],
  copies: [
    { copy_id: 'C1', book_id: 'BK1', status: 'ถูกยืม' },
    { copy_id: 'C2', book_id: 'BK1', status: 'พร้อมยืม' },
    { copy_id: 'C3', book_id: 'BK2', status: 'ถูกยืม' },
    { copy_id: 'C4', book_id: 'BK2', status: 'จำหน่ายออก' }
  ],
  members: [
    { member_id: 'M1', first_name: 'ก', member_type: 'นักเรียน', class_level: 'ป.5', status: 'ปกติ' },
    { member_id: 'M2', first_name: 'ข', member_type: 'นักเรียน', class_level: 'ป.5', status: 'ปกติ' },
    { member_id: 'M3', first_name: 'ค', member_type: 'ครู', status: 'ปกติ' },
    { member_id: 'M4', first_name: 'ง', member_type: 'นักเรียน', class_level: 'ป.1', status: 'ย้ายออก' }
  ],
  loans: [
    { loan_id: 'L3', copy_id: 'C1', member_id: 'M1', borrowed_at: '2026-10-01T09:00:00+07:00', due_date: '2026-10-08', returned_at: '' },
    { loan_id: 'L4', copy_id: 'C3', member_id: 'M3', borrowed_at: '2026-10-20T09:00:00+07:00', due_date: '2026-11-03', returned_at: '' }
  ]
};
const history = [
  { loan_id: 'L1', copy_id: 'C2', member_id: 'M1', borrowed_at: '2026-09-01T09:00:00+07:00', due_date: '2026-09-08', returned_at: '2026-09-07T09:00:00+07:00' },
  { loan_id: 'L2', copy_id: 'C2', member_id: 'M2', borrowed_at: '2026-09-10T09:00:00+07:00', due_date: '2026-09-17', returned_at: '2026-09-20T09:00:00+07:00' },
  ...data.loans,
  { loan_id: 'L0', copy_id: 'C2', member_id: 'M2', borrowed_at: '2026-08-31T09:00:00+07:00', due_date: '2026-09-07', returned_at: '2026-09-01T09:00:00+07:00' }
];
const TODAY = '2026-10-10';

test('presets: เดือนนี้ เดือนก่อน ภาคเรียน และปีการศึกษา (16 พ.ค. – 31 มี.ค.)', () => {
  const p = Object.fromEntries(R.presets(TODAY, '2569').map(x => [x.id, x]));
  assert.deepEqual([p.month.from, p.month.to], ['2026-10-01', '2026-10-10']);
  assert.deepEqual([p.prev.from, p.prev.to], ['2026-09-01', '2026-09-30']);
  assert.deepEqual([p.year.from, p.year.to, p.year.label], ['2026-05-16', '2027-03-31', 'ปีการศึกษา 2569']);
  assert.deepEqual([p.term1.to, p.term2.from], ['2026-10-31', '2026-11-01']);
  const jan = Object.fromEntries(R.presets('2027-01-15', '').map(x => [x.id, x]));
  assert.deepEqual([jan.prev.from, jan.prev.to], ['2026-12-01', '2026-12-31']);
  assert.equal(jan.year.from, '2026-05-16', 'ไม่ได้ตั้งปีการศึกษา เดาจากวันนี้');
});

test('period: สรุป นับตามเดือน ชั้น หมวด และอันดับ เฉพาะรายการที่ยืมในช่วง', () => {
  const r = R.period(data, history, '2026-09-01', '2026-10-31', TODAY);
  assert.deepEqual(r.summary, { loans: 4, borrowers: 3, titles: 2, returned: 2, returnedLate: 1, out: 2, overdue: 1 });
  assert.deepEqual(r.byMonth.map(m => [m.label, m.loans]), [['ก.ย. 69', 2], ['ต.ค. 69', 2]]);
  const p5 = r.byClass.find(c => c.cls === 'ป.5');
  assert.deepEqual([p5.loans, p5.borrowers, p5.members, p5.pct], [3, 2, 2, 100]);
  assert.deepEqual(r.byClass.map(c => c.cls), ['ป.5', 'ครู'], 'สมาชิกที่ย้ายออกไม่นับ และเรียงตามชั้น');
  const sci = r.byDewey.find(d => d.cls === '500');
  assert.deepEqual([sci.loans, sci.color], [3, '#00FF00']);
  assert.equal(r.byDewey.find(d => d.cls === 'ด').loans, 1);
  assert.deepEqual(r.topBooks.map(b => [b.title, b.loans]), [['ดาราศาสตร์', 3], ['นิทานภาพ', 1]]);
  assert.deepEqual(r.topReaders[0], { member_id: 'M1', name: 'ก', cls: 'ป.5', room: '', loans: 2 });
});

test('period: เดือนที่ไม่มีการยืมยังแสดง และช่วงข้ามปีถูกต้อง', () => {
  const r = R.period(data, [], '2026-11-15', '2027-02-10', TODAY);
  assert.deepEqual(r.byMonth.map(m => m.month), ['2026-11', '2026-12', '2027-01', '2027-02']);
  assert.equal(r.summary.loans, 0);
});

test('overdue: เฉพาะที่ยังไม่คืนและเลยกำหนด พร้อมจำนวนวันช้า', () => {
  const o = R.overdue(data, TODAY);
  assert.equal(o.length, 1);
  assert.deepEqual([o[0].name, o[0].cls, o[0].title, o[0].days], ['ก', 'ป.5', 'ดาราศาสตร์', 2]);
});

test('collection: ไม่นับเล่มที่จำหน่ายออก และสมาชิกที่ย้ายออก/จบ', () => {
  const c = R.collection(data);
  assert.deepEqual([c.titles, c.copies, c.members], [2, 3, 3]);
  assert.deepEqual(c.copiesByStatus, [{ label: 'พร้อมยืม', count: 1 }, { label: 'ถูกยืม', count: 2 }, { label: 'จำหน่ายออก', count: 1 }]);
  assert.deepEqual(c.membersByClass, [{ label: 'ป.5', count: 2 }, { label: 'ครู', count: 1 }]);
});

test('toCsv: มี BOM และ escape เครื่องหมายคำพูด/จุลภาค', () => {
  const csv = R.toCsv([{ a: 'x, "y"', b: 2 }], [['หัว A', 'a'], ['B', r => r.b * 2]]);
  assert.equal(csv, '﻿หัว A,B\r\n"x, ""y""",4\r\n');
  assert.equal(R.thaiDate('2026-10-02T09:00:00+07:00'), '2 ต.ค. 2569');
});
