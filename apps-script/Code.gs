/**
 * บัญชีใส — ระบบบัญชีออนไลน์บน Google Apps Script + Google Sheets
 *
 * ไฟล์ในโปรเจกต์ Apps Script:
 *   Code.gs     (ไฟล์นี้)
 *   index.html  (หน้าเว็บ — สร้างไฟล์ HTML ชื่อ "index")
 *
 * ติดตั้ง: เปิด Google Sheet > Extensions > Apps Script > วางสองไฟล์ > รัน setup
 *        > Deploy > New deployment > Web app
 */

const SCHEMA = {
  contacts: ['id', 'name', 'taxId', 'addr', 'phone', 'type'],
  products: ['id', 'name', 'unit', 'price'],
  docs: ['id', 'type', 'no', 'contactId', 'date', 'due', 'items', 'vat', 'wht', 'discount', 'status', 'note'],
  expenses: ['id', 'no', 'date', 'vendor', 'category', 'amount', 'vat', 'status'],
  company: ['key', 'value']
};
const DATA_TABLES = ['contacts', 'products', 'docs', 'expenses'];
const NUM = { price: 1, wht: 1, discount: 1, amount: 1 };
const BOOL = { vat: 1 };
const JSONF = { items: 1 };

/* ---------- หน้าเว็บ ---------- */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('บัญชีใส ระบบบัญชีออนไลน์')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** เมนูใน Google Sheet */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('บัญชีใส')
    .addItem('ตั้งค่าชีต (setup)', 'setup')
    .addItem('ลิงก์เปิดแอป', 'showAppLink')
    .addToUi();
}

function showAppLink() {
  const url = ScriptApp.getService().getUrl();
  const html = url
    ? '<p style="font-family:sans-serif">เปิดแอปที่:<br><a href="' + url + '" target="_blank">' + url + '</a></p>'
    : '<p style="font-family:sans-serif">ยังไม่ได้ Deploy เป็น Web app<br>ไปที่ Extensions &gt; Apps Script &gt; Deploy &gt; New deployment &gt; Web app</p>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(420).setHeight(140), 'บัญชีใส');
}

/** รันครั้งแรกครั้งเดียวจาก Sheet: สร้างชีตและจำว่าใช้ไฟล์ไหน */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) PropertiesService.getScriptProperties().setProperty('SHEET_ID', ss.getId());
  ensureSheets_();
  Logger.log('ตั้งค่าเรียบร้อย: ' + ss_().getUrl());
}

/* ---------- API ที่หน้าเว็บเรียกผ่าน google.script.run (รับ/ส่งเป็น JSON string) ---------- */

function apiLoad() {
  const ss = ss_();
  const data = {};
  DATA_TABLES.forEach(function (t) { data[t] = readTable_(t); });
  const company = {};
  readTable_('company').forEach(function (r) { company[r.key] = r.value; });
  data.company = company;
  return JSON.stringify({ data: data, sheetUrl: ss.getUrl(), sheetName: ss.getName() });
}

function apiBatch(opsJson) {
  const ops = JSON.parse(opsJson || '[]');
  return withLock_(function () {
    ops.forEach(apply_);
    return JSON.stringify({ count: ops.length });
  });
}

function apiReplaceAll(dataJson) {
  const data = JSON.parse(dataJson || '{}');
  return withLock_(function () {
    replaceAll_(data);
    return JSON.stringify({ ok: true });
  });
}

/* ---------- ภายใน ---------- */

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('ยังไม่ได้รัน setup จาก Google Sheet');
  return ss;
}

function ensureSheets_() {
  const ss = ss_();
  Object.keys(SCHEMA).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const h = SCHEMA[name];
    // เก็บทุกช่องเป็นข้อความ กันวันที่และเลขผู้เสียภาษีที่ขึ้นต้นด้วย 0 ถูกแปลง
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
  const cells = SCHEMA[name].map(function (k) { return toCell_(k, row[k]); });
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
  throw new Error('ไม่รู้จักคำสั่ง ' + op.op);
}

function replaceAll_(data) {
  ensureSheets_();
  DATA_TABLES.forEach(function (t) {
    const sh = sheet_(t);
    const h = SCHEMA[t];
    const last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, h.length).clearContent();
    const rows = (data[t] || []).map(function (o) { return h.map(function (k) { return toCell_(k, o[k]); }); });
    if (rows.length) writeRows_(sh, 2, rows);
  });
  writeCompany_(data.company || {});
}
