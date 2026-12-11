/**
 * บัญชีใส — API ฝั่ง Google Sheets
 * วางไฟล์นี้ใน Extensions > Apps Script ของ Google Sheet ที่จะใช้เป็นฐานข้อมูล
 * 1) เลือกฟังก์ชัน setup แล้วกด Run (อนุญาตสิทธิ์) แล้วคัดลอก TOKEN จาก Execution log
 * 2) Deploy > New deployment > Web app : Execute as = Me, Who has access = Anyone
 */

const SCHEMA = {
  contacts: ['id', 'name', 'taxId', 'addr', 'phone', 'type'],
  products: ['id', 'name', 'unit', 'price'],
  docs: ['id', 'type', 'no', 'contactId', 'date', 'due', 'items', 'vat', 'wht', 'discount', 'status', 'note'],
  expenses: ['id', 'no', 'date', 'vendor', 'category', 'amount', 'vat', 'status'],
  company: ['key', 'value']
};
const NUM = { price: 1, wht: 1, discount: 1, amount: 1 };
const BOOL = { vat: 1 };
const JSONF = { items: 1 };

/** รันครั้งแรกครั้งเดียว: สร้างชีต หัวคอลัมน์ และ TOKEN */
function setup() {
  ensureSheets_();
  const props = PropertiesService.getScriptProperties();
  let t = props.getProperty('TOKEN');
  if (!t) {
    t = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('TOKEN', t);
  }
  Logger.log('TOKEN ของคุณคือ: ' + t);
}

/** สร้าง TOKEN ใหม่ (ใช้เมื่อ TOKEN เดิมรั่ว) */
function rotateToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  setup();
}

function doGet() {
  return out_({ ok: true, app: 'bunchisai', message: 'API ทำงานปกติ ใช้ผ่านหน้าเว็บบัญชีใส' });
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || body.token !== token) return out_({ ok: false, error: 'TOKEN ไม่ถูกต้อง' });

    if (body.action === 'ping') return out_({ ok: true });
    if (body.action === 'load') return out_({ ok: true, data: loadAll_() });

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      if (body.action === 'batch') {
        (body.ops || []).forEach(apply_);
        return out_({ ok: true, count: (body.ops || []).length });
      }
      if (body.action === 'replaceAll') {
        replaceAll_(body.data || {});
        return out_({ ok: true });
      }
    } finally {
      lock.releaseLock();
    }
    return out_({ ok: false, error: 'ไม่รู้จักคำสั่ง ' + body.action });
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

/* ---------- ภายใน ---------- */

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function ensureSheets_() {
  const ss = ss_();
  Object.keys(SCHEMA).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const h = SCHEMA[name];
    // เก็บทุกช่องเป็นข้อความ กันวันที่/เลขผู้เสียภาษีที่ขึ้นต้นด้วย 0 ถูกแปลง
    sh.getRange(1, 1, sh.getMaxRows(), h.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
}

function sheet_(name) {
  if (!SCHEMA[name]) throw new Error('ไม่มีตาราง ' + name);
  let sh = ss_().getSheetByName(name);
  if (!sh) {
    ensureSheets_();
    sh = ss_().getSheetByName(name);
  }
  return sh;
}

function fromCell_(h, v) {
  if (v instanceof Date) v = Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (NUM[h]) return Number(v) || 0;
  if (BOOL[h]) return v === true || String(v).toLowerCase() === 'true';
  if (JSONF[h]) {
    try { return JSON.parse(v || '[]'); } catch (e) { return []; }
  }
  return v == null ? '' : String(v);
}

function toCell_(h, v) {
  if (JSONF[h]) return JSON.stringify(v || []);
  return v == null ? '' : String(v);
}

function readTable_(name) {
  const sh = sheet_(name);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const h = SCHEMA[name];
  return sh.getRange(2, 1, last - 1, h.length).getValues()
    .filter(function (r) { return r[0] !== '' && r[0] != null; })
    .map(function (r) {
      const o = {};
      h.forEach(function (k, i) { o[k] = fromCell_(k, r[i]); });
      return o;
    });
}

function loadAll_() {
  const data = {};
  ['contacts', 'products', 'docs', 'expenses'].forEach(function (t) { data[t] = readTable_(t); });
  const company = {};
  readTable_('company').forEach(function (r) { company[r.id || r.key] = r.value; });
  data.company = company;
  return data;
}

function findRow_(sh, id) {
  const last = sh.getLastRow();
  if (last < 2) return -1;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}

function writeRows_(sh, rowIndex, rows) {
  const need = rowIndex + rows.length - 1;
  if (need > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows() + 100);
  sh.getRange(rowIndex, 1, rows.length, rows[0].length).setNumberFormat('@').setValues(rows);
}

function upsert_(name, row) {
  if (!row || !row.id) throw new Error('ข้อมูลไม่มี id');
  const sh = sheet_(name);
  const h = SCHEMA[name];
  const cells = h.map(function (k) { return toCell_(k, row[k]); });
  let r = findRow_(sh, row.id);
  if (r < 0) r = sh.getLastRow() + 1;
  writeRows_(sh, r, [cells]);
}

function remove_(name, id) {
  const sh = sheet_(name);
  const r = findRow_(sh, id);
  if (r > 0) sh.deleteRow(r);
}

function writeCompany_(co) {
  const sh = sheet_('company');
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, 2).clearContent();
  const rows = Object.keys(co || {}).map(function (k) { return [k, co[k] == null ? '' : String(co[k])]; });
  if (rows.length) writeRows_(sh, 2, rows);
}

function apply_(op) {
  if (op.op === 'upsert') return upsert_(op.table, op.row);
  if (op.op === 'remove') return remove_(op.table, op.id);
  if (op.op === 'company') return writeCompany_(op.row);
  throw new Error('ไม่รู้จัก op ' + op.op);
}

function replaceAll_(data) {
  ensureSheets_();
  ['contacts', 'products', 'docs', 'expenses'].forEach(function (t) {
    const sh = sheet_(t);
    const h = SCHEMA[t];
    const last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, h.length).clearContent();
    const rows = (data[t] || []).map(function (o) { return h.map(function (k) { return toCell_(k, o[k]); }); });
    if (rows.length) writeRows_(sh, 2, rows);
  });
  writeCompany_(data.company || {});
}
