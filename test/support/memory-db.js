const schema = require('../../schema/tables.json');
const settingsDefaults = require('../../schema/settings-defaults.json');
const seed = require('../../seed/sample-data.json');

const KEY = 'secret-key';

function blank(n) { return Object.fromEntries(schema.tables[n].fields.map(f => [f.name, ''])); }

/** ฐานข้อมูลจำลองในหน่วยความจำ — พฤติกรรมเดียวกับ SheetsDb.js */
function memoryDb(NOW) {
  const t = { Settings: settingsDefaults.map(s => ({ key: s.key, value: s.value, description: s.description })), Activity_Log: [], Reading_Log: [] };
  for (const n of ['Books', 'Copies', 'Members']) t[n] = seed[n].map(r => ({ ...blank(n), ...r }));
  const day = 86400000;
  t.Loans = seed.Loans.map(l => ({
    loan_id: l.loan_id, copy_id: l.copy_id, member_id: l.member_id,
    borrowed_at: new Date(NOW - l.borrowed_days_ago * day).toISOString(),
    due_date: new Date(NOW.getTime() + l.due_days_from_today * day + 7 * 3600e3).toISOString().slice(0, 10),
    returned_at: l.returned_days_ago == null ? '' : new Date(NOW - l.returned_days_ago * day).toISOString(),
    renew_count: l.renew_count, status: l.status, fine: l.fine, handled_by: l.handled_by, device: l.device
  }));
  const calls = { lock: 0 };
  return {
    t, calls,
    read: n => t[n].map(r => ({ ...r })),
    append: (n, row) => { t[n].push({ ...blank(n), ...row }); },
    update: (n, k, v, patch) => { const r = t[n].find(x => String(x[k]) === String(v)); if (!r) return false; Object.assign(r, patch); return true; },
    lock: fn => { calls.lock++; return fn(); },
    getProp: name => (name === 'API_KEY' ? KEY : null)
  };
}

module.exports = { memoryDb, blank, KEY };
