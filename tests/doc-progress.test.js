'use strict';
/* ============================================================
   مؤشر تقدّم التوثيق في شاشة الشواهد (app-59، 4.04)
   ============================================================ */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const { loadApp } = require('./load-app');
const J = x => JSON.parse(JSON.stringify(x));
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const Y = '2026/2027';
const recs = (key, n, year = Y) => Array.from({ length: n }, () => ({ element_key: key, cycle_year: year }));

test('بلا مستهدف في الخطة: صفر، والسطر يدعو لتحديده', () => {
  const app = loadApp();
  assert.deepEqual(J(app.computeDocProgress({}, recs('a', 3), Y, '2026-12-04')), { target: 0, done: 0, expected: 0, behind: 0 });
  assert.match(app.docProgressLineHtml({ target: 0 }), /لم تحدّد مستهدفًا/);
});

test('الموثّق بسقف مستهدف كل عنصر: زيادة عنصر لا تُخفي نقص غيره', () => {
  const app = loadApp();
  const p = app.computeDocProgress({ a: 4, b: 6 }, [...recs('a', 10), ...recs('b', 1)], Y, '2026-08-01');
  assert.equal(p.target, 10);
  assert.equal(p.done, 5); /* 4 (سقف a) + 1 */
});

test('شواهد سنة أخرى أو عنصر بلا مستهدف لا تُحسب', () => {
  const app = loadApp();
  const p = app.computeDocProgress({ a: 5 }, [...recs('a', 3, '2025/2026'), ...recs('z', 4), ...recs('a', 1)], Y, '2026-08-01');
  assert.equal(p.done, 1);
});

test('الوتيرة: منتصف الدورة تقريبًا يُتوقع نصف المستهدف، والتأخر يظهر بفرق شاهدين فأكثر', () => {
  const app = loadApp();
  /* 1 أغسطس 2026 → 30 يونيو 2027 ≈ 333 يومًا؛ منتصفها ≈ 15 يناير */
  const t = { a: 20 };
  const mid = app.computeDocProgress(t, recs('a', 5), Y, '2027-01-15');
  assert.equal(mid.expected, 10);
  assert.equal(mid.behind, 5);
  const near = app.computeDocProgress(t, recs('a', 9), Y, '2027-01-15');
  assert.equal(near.behind, 0, 'فرق شاهد واحد لا يُنبَّه عليه');
  assert.equal(app.computeDocProgress(t, recs('a', 8), Y, '2027-01-15').behind, 2, 'فرق شاهدين يُنبَّه عليه');
  const start = app.computeDocProgress(t, [], Y, '2026-08-01');
  assert.equal(start.behind, 0);
  const end = app.computeDocProgress(t, recs('a', 20), Y, '2027-07-15');
  assert.equal(end.expected, 20);
  assert.equal(end.behind, 0);
});

test('نص السطر: على الوتيرة / متأخر (بلون التنبيه) / مكتمل', () => {
  const app = loadApp();
  assert.match(app.docProgressLineHtml({ target: 20, done: 9, behind: 0 }), /على الوتيرة/);
  const late = app.docProgressLineHtml({ target: 20, done: 5, behind: 4 });
  assert.match(late, /is-behind/);
  assert.match(late, /متأخر بـ4 شواهد/);
  assert.match(app.docProgressLineHtml({ target: 20, done: 5, behind: 12 }), /متأخر بـ12 شاهدًا/);
  assert.match(app.docProgressLineHtml({ target: 20, done: 20, behind: 0 }), /is-ok[\s\S]*اكتمل/);
});

test('الاستعلام: مستهدفات المعلم الحالي فقط وبسنة الدورة، مع حماية الردّ القديم وتغيّر الحساب', () => {
  const src = read('app/app-59-doc-progress.js');
  const fn = src.slice(src.indexOf('async function refreshDocProgress'));
  assert.match(fn, /\.from\('performance_goals'\)[\s\S]*\.eq\('user_id', uid\)[\s\S]*\.eq\('cycle_year', y\)/);
  assert.match(fn, /seq !== docProgressSeq \|\| !currentUser \|\| currentUser\.id !== uid/);
  const cur = src.slice(src.indexOf('function currentDocProgressHtml'), src.indexOf('function paintDocProgress'));
  assert.match(cur, /c\.owner !== currentUser\.id/);
  assert.match(cur, /myRecordsOwner !== currentUser\.id/);
});

test('الربط: showList يحدّث المؤشر، والملخص يحمل مكانه، والملف مسجّل بالصفحة وsw.js', () => {
  const crm = read('app/app-04-academic-crm.js');
  const show = crm.slice(crm.indexOf('async function showList'), crm.indexOf('async function showList') + 600);
  assert.match(show, /hideAllMainViews\(\)/);
  assert.match(show, /refreshDocProgress\(\)/);
  assert.match(read('app/app-09-shahid-form.js'), /id="docProgressSlot"/);
  assert.match(read('index.html'), /app\/app-59-doc-progress\.js/);
  assert.match(read('sw.js'), /app\/app-59-doc-progress\.js/);
});
