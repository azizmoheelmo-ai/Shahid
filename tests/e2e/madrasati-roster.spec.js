'use strict';
/* «تحديث الطلاب من مدرستي» داخل شاهد (نسخة «شاهد تجريبي»). قاعدة بديلة وأسماء مخترعة. */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const root = path.join(__dirname, '../..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const PUB = 'android-app/android/app/src/trial/assets/public/';

async function open(page){
  await page.setViewportSize({ width: 390, height: 800 });
  await page.route('https://trial.test/**', r => {
    const p = new URL(r.request().url()).pathname;
    if(p === '/style.css') return r.fulfill({ contentType: 'text/css', body: read('style.css') });
    return r.fulfill({ contentType: 'text/html', body: `<!DOCTYPE html><html dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css">
    <input id="crmYearInput" value="1448"><div id="crmStuSecBar"></div>
    <div id="confirmModal" class="confirm-overlay" style="display:none;position:fixed;inset:0;align-items:center;justify-content:center;background:#0006"><div class="confirm-box"><div id="confirmMsg"></div><button id="confirmOkBtn">موافق</button><button id="confirmCancelBtn">إلغاء</button></div></div>
    <script>
    window.__calls = []; window.__links = {}; window.__toasts = [];
    window.Capacitor = { nativePromise: async (pl, m, a) => { __calls.push([m, a]);
      if(m === 'madrasatiRoster'){ const r = window.__roster || null; window.__roster = null; return { roster: r && JSON.stringify(r) }; }
      if(m === 'madrasatiLinks'){ Object.assign(__links, a.add || {}); return { links: JSON.stringify(__links) }; } return {}; } };
    let currentUser = { id: 'T' }, crmStuView = { mode: 'section', sectionId: 'A' };
    const crmGradeLevels = [{ id: 'g', name: 'ثاني ثانوي' }], crmSections = [['A', '1'], ['B', '2'], ['C', '3']].map(([id, name]) => ({ id, name, grade_level_id: 'g', academic_year: '1448' }));
    let crmTimetableSlots = [{ section_id: 'A', weekday: 1, period: 4 }], crmStudents = [], crmArchivedStudents = [];
    const mk = (id, full_name, section_id, is_active = true) => ({ id, full_name, section_id, is_active, teacher_id: 'T' });
    window.__db = [mk('s1', 'سالم عمر الوهمي', 'A'), mk('s2', 'راكان وهمي التجريبي', 'A'), mk('s3', 'هادي ناصر وهمي', 'B'), mk('s4', 'بندر ساهر التجريبي', 'C', false), mk('s5', 'زائد وهمي قديم', 'A'), mk('s6', 'وليد سالم مظفر', 'A')];
    async function loadCrmStudents(){ const c = JSON.parse(JSON.stringify(__db)); crmStudents = c.filter(x => x.is_active); crmArchivedStudents = c.filter(x => !x.is_active); }
    const sb = { from: () => { let v, ins, eq = {}; const q = { update: x => (v = x, q), insert: x => (ins = x, q), eq: (k, x) => (eq[k] = x, q),
      select: async () => { if(ins){ const n = ins.map((x, i) => ({ id: 'n' + i, is_active: true, ...x })); __db.push(...n); return { data: n.map(x => ({ id: x.id, full_name: x.full_name })), error: null }; }
        if(eq.teacher_id !== 'T') throw new Error('no owner filter');
        const hit = __db.filter(x => Object.keys(eq).every(k => x[k] === eq[k])); hit.forEach(x => Object.assign(x, v)); return { data: hit.map(x => ({ id: x.id })), error: null }; } }; return q; } };
    const crmSectionById = id => crmSections.find(s => s.id === id) || null, crmSectionLabel = id => 'ثاني ثانوي — الشعبة ' + crmSectionById(id).name;
    const transferTargetSections = () => crmSections.map(s => ({ id: s.id, label: s.name, gradeName: 'ثاني ثانوي', sectionName: s.name }));
    async function moveCrmStudentToSection(s, t){ window.__db.find(x => x.id === s.id).section_id = t.id; return { gradesRes: { stay: [] } }; }
    async function loadCrmTimetable(){} async function afterCrmStudentMoved(){ await loadCrmStudents(); }
    const localIsoDate = d => d.toISOString().slice(0, 10), weekdayOfIso = i => new Date(i + 'T12:00:00Z').getUTCDay(), addDaysIso = (i, n) => new Date(Date.parse(i + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10), shortDateAr = x => x;
    function showToast(m){ __toasts.push(m); } function renderCrmStuSectionPage(){} function handleLogout(){ window.__out = 1; }
    function showInfoModal(h){ confirmMsg.innerHTML = h; confirmOkBtn.style.display = 'none'; confirmCancelBtn.textContent = 'إغلاق'; confirmModal.style.display = 'flex'; confirmCancelBtn.onclick = () => { confirmModal.style.display = 'none'; confirmMsg.innerHTML = ''; }; }
    </script><script>${read(PUB + 'madrasati-match.js')}</script><script>${read(PUB + 'madrasati-roster.js')}</script></html>` });
  });
  await page.goto('https://trial.test/');
}
const ROWS = [['M1', 'سالم علي عمر الوهمي'], ['M3', 'هادي ناصر فواز وهمي'], ['M4', 'بندر ساهر - التجريبي'], ['M6', 'وليد سالم فواز مضفر'], ['M7', 'نواف جديد <b>تماما</b>'], ['M8', 'غيث جديد وهمي']].map(([id, name]) => ({ id, name }));
const back = (page, sectionId, rows, openIt = true) => page.evaluate(r => { window.__roster = r; document.dispatchEvent(new Event('visibilitychange')); }, { sectionId, open: openIt, rows });
const db = page => page.evaluate(() => Object.fromEntries(__db.map(x => [x.id, [x.full_name, x.section_id, x.is_active]])));

test('الزر يطلب قراءة الفصل بحصة من جدوله، بلا أي اسم', async ({ page }) => {
  await open(page); await page.click('#mdrRosterBtn');
  const [, a] = (await page.evaluate(() => __calls)).find(c => c[0] === 'madrasatiOpen');
  expect(a.job).toMatchObject({ mode: 'roster', sectionId: 'A', grade: 'ثاني ثانوي', section: '1', period: 4, students: [] });
});

test('المقارنة: لا تغيير قبل «نفّذ»، ثم إضافة ونقل واسترجاع وأرشفة واعتماد أسماء، بلا حذف ولا تكرار', async ({ page }) => {
  await open(page);
  await back(page, 'B', [{ id: 'M2', name: 'راكان وهمي عادل التجريبي' }], false);     /* قائمة قُرئت سابقًا: تُحفظ بلا شاشة */
  await page.waitForTimeout(100); await expect(page.locator('#mdrCompare')).toHaveCount(0);
  const before = await db(page);
  await back(page, 'A', ROWS); await expect(page.locator('#mdrCompare')).toBeVisible();
  await expect(page.locator('#mdrMissing')).toContainText('وجدته في مدرستي في: ثاني ثانوي — الشعبة 2');
  await expect(page.locator('#mdrMissing')).toContainText('لم أجده');
  await expect(page.locator('#mdrNew input')).toHaveCount(1); await expect(page.locator('#mdrNew')).toContainText('<b>تماما</b>');
  expect(await page.locator('#mdrNear input:checked').count()).toBe(0);
  if(process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  expect(await db(page)).toEqual(before);
  await page.getByLabel('راكان وهمي التجريبي').selectOption('move:B');
  /* «غيث جديد وهمي» يشبه طالبًا ناقصًا: سؤال بلا جواب مسبق، لا علامة إضافة */
  await expect(page.locator('#mdrAsk')).toContainText('غيث جديد وهمي'); await expect(page.locator('#mdrNew')).not.toContainText('غيث');
  await expect(page.getByLabel('غيث جديد وهمي')).toHaveValue('');
  await page.getByLabel('زائد وهمي قديم').selectOption('same:M7');
  const m8 = page.locator('#mdrNew input');
  await expect(m8).not.toBeChecked(); await expect(m8).toBeDisabled(); await expect(page.locator('#mdrNew')).toContainText('لن يُضاف: اخترت أنه «زائد وهمي قديم»');
  await page.getByLabel('زائد وهمي قديم').selectOption(''); await expect(m8).toBeChecked(); await expect(m8).toBeEnabled();      /* التراجع عن الاختيار يعيده */
  await page.getByLabel('غيث جديد وهمي').selectOption('same:s5');                         /* هو نفسه: فلا يُضاف */
  await page.getByLabel('هادي ناصر فواز وهمي').selectOption('move:s3');
  await page.getByLabel('بندر ساهر - التجريبي').selectOption('restore:s4');
  await page.getByLabel('وليد سالم فواز مضفر').check();
  await expect(page.locator('#mdrSum')).toHaveText('يُضاف 1 · يُنقل 2 · يعود من الأرشيف 1 · يُعتمد اسمه 3');
  await page.click('#mdrGo'); await expect(page.locator('#mdrReport')).toContainText('أُضيف 1');
  await expect(page.locator('#mdrReport')).not.toContainText('لم يكتمل');
  expect(await db(page)).toEqual({ s1: ['سالم علي عمر الوهمي', 'A', true], s2: ['راكان وهمي التجريبي', 'B', true], s3: ['هادي ناصر فواز وهمي', 'A', true],
    s4: ['بندر ساهر - التجريبي', 'A', true], s5: ['غيث جديد وهمي', 'A', true], s6: ['وليد سالم فواز مضفر', 'A', true], n0: ['نواف جديد <b>تماما</b>', 'A', true] });
  const links = await page.evaluate(() => __links);
  expect(Object.keys(links).sort()).toEqual(['n0', 's1', 's3', 's4', 's5', 's6']); expect(JSON.stringify(links)).not.toMatch(/[\u0600-\u06FF]/);
  /* الثانية بعدها: كل شيء مطابق، ولا يُضاف أحد */
  await page.click('#confirmCancelBtn'); await back(page, 'A', ROWS); await expect(page.locator('#mdrCompare')).toBeVisible();
  await expect(page.locator('#mdrCompare select, #mdrCompare input')).toHaveCount(0); await expect(page.locator('#mdrGo')).toBeDisabled();
});

test('تغيّر من جهاز آخر أثناء المراجعة: لا يُلمس ولا يتكرر ويُذكر، والأرشفة لا تحذف', async ({ page }) => {
  await open(page); await back(page, 'A', ROWS); await expect(page.locator('#mdrCompare')).toBeVisible();
  await page.evaluate(() => { __db.find(x => x.id === 's1').full_name = 'اسم معدّل'; __db.push(mk('zz', 'غيث جديد وهمي', 'A')); });
  await page.getByLabel('زائد وهمي قديم').selectOption('archive'); await page.getByLabel('غيث جديد وهمي').selectOption('new'); await page.click('#mdrGo');
  await expect(page.locator('#mdrReport')).toContainText('لم يكتمل (2)');
  const d = await db(page);
  expect(d.s1[0]).toBe('اسم معدّل'); expect(d.s5).toEqual(['زائد وهمي قديم', 'A', false]);
  expect(Object.values(d).filter(x => x[0] === 'غيث جديد وهمي')).toHaveLength(1);
});

test('قائمة لفصل ليس لي تُهمل، والخروج من الحساب يمحو القوائم من الجوال', async ({ page }) => {
  await open(page); await back(page, 'X', ROWS); await back(page, 'A', ROWS, false); await page.waitForTimeout(100);
  await expect(page.locator('#mdrCompare')).toHaveCount(0);
  const keys = () => page.evaluate(() => [Object.keys(localStorage), Object.keys(JSON.parse(localStorage.mdr_rosters_T || '{}'))]);
  expect(await keys()).toEqual([['mdr_rosters_T'], ['A']]);
  await page.evaluate(() => handleLogout()); expect((await keys())[0]).toEqual([]); expect(await page.evaluate(() => window.__out)).toBe(1);
});
