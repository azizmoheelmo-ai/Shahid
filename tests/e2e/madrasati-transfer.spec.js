'use strict';
/* نقل الحضور إلى مدرستي (android-app/.../main/assets/madrasati-page.js) على صفحات وهمية بأسماء مخترعة.
   الصفحات مبنية على ما وصفه المالك من بنية مدرستي (محددات الصفوف وقيم الاختيارات)، وليست نسخة من الموقع. */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const ASSETS = path.join(__dirname, '../../android-app/');
const JS = ['madrasati-match.js', 'android/app/src/main/assets/madrasati-page.js'].map(f => fs.readFileSync(ASSETS + f, 'utf8')).join('\n;');
const O = 'https://schools.madrasati.sa';
const NAMES = ['أحمد تجربة الأول', 'فاطمة تجربة', 'سامي وهمي', 'رامي وهمي', 'هادي وهمي'];

/* old: الحالة المحفوظة 0-4؛ detail: كيف يظهر العذر؛ autoExcuse: الصفحة تختار عذرًا وحدها */
function attendance({ names = NAMES, old = [], detail = 'radio', order, breakIds, late = true, resist = -1, toast = 'تم حفظ البيانات بنجاح' } = {}){
  const idx = order || names.map((_, i) => i);
  const rows = idx.map((n, i) => {
    const o = old[n] ?? 0, main = o === 0 ? 0 : o < 3 ? 12 : 34;
    const opt = (v, k) => `<input type="radio" id="${breakIds ? 'x' : 'option'}${k}-${i}" name="Attend[${i}]" value="${v}" ${main === v ? 'checked' : ''} onclick="${i === resist && v === 12 ? 'return false' : `pick(${i},${v})`}"><label>${{ 0: 'حاضر', 12: 'غائب', 34: 'متأخر' }[v]}</label>`;
    const det = detail === 'none' ? '' : [0, 1, 2, 3, 4].map(v => `<input type="radio" name="List[${i}].AttendStatusId" value="${v}" ${o === v ? 'checked' : ''} ${v ? '' : 'hidden'}>`).join('');
    return `<tr class="attend-row" data-student-name="${names[n]}" data-student-id="M${n + 1}" data-old-status="${o}"><td>${names[n]}</td><td>${opt(0, 1)}${opt(12, 2)}${late ? opt(34, 3) : ''}</td><td>${det}</td></tr>`;
  }).join('');
  return `<form id="UpdateAttendStudents" onsubmit="return false"><input type="hidden" name="__RequestVerificationToken" value="TOKENSECRET"><table>${rows}</table>
    <button type="button" id="saveBtn" onclick="window.__saves=(window.__saves||0)+1;setTimeout(()=>{const d=document.createElement('div');d.textContent='${toast}';document.body.appendChild(d)},50)">حفظ</button></form>
    <script>function pick(i,v){ const d={0:0,12:2,34:3}[v]; const e=document.querySelector('input[name="List['+i+'].AttendStatusId"][value="'+d+'"]'); if(e) e.checked=true; }</script>`;
}
const head = (date = '22/12/2026', period = 'الثالثة', cls = 'الثاني الثانوي / 1') =>
  `<h2>إدارة الحصص</h2><div class="info"><span>التاريخ: ${date}</span> <span>الحصة ${period}</span> <span>الصف: ${cls}</span></div>`;
const doc = b => `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"></head><body><div>الفصل الدراسي الأول</div>${b}</body></html>`;

const JOB = {
  run: 'r1', lessonId: 'L1', dateIso: '2026-12-22', period: 3, grade: 'ثاني ثانوي', section: '1', label: 'ثاني ثانوي — الشعبة 1', sig: 's', links: {},
  students: [['s1', 'احمد  تجربه الاول', 'present'], ['s2', 'فاطمه تجربة', 'absent'], ['s3', 'سامي وهمي', 'late'], ['s4', 'رامي وهمي', 'permitted_exit'], ['s5', 'هادي وهمي', 'present']]
    .map(([id, name, status]) => ({ id, name, status }))
};
const job = (o = {}) => ({ ...JOB, ...o });

async function open(page, pages, start = '/Lessons/1'){
  const seen = [];
  await page.route('**/*', r => {
    const u = new URL(r.request().url()); seen.push(u.origin + u.pathname);
    return pages[u.pathname] ? r.fulfill({ contentType: 'text/html', body: doc(pages[u.pathname]) }) : r.fulfill({ status: 404, body: '' });
  });
  page.logs = []; page.on('console', m => page.logs.push(m.text())); page.on('pageerror', e => page.logs.push('ERR ' + e.message));
  await page.goto(O + start);
  return seen;
}
/* كما يفعل MadrasatiActivity عند كل صفحة */
const run = (page, j) => page.evaluate(JS + '\n;window.__shMdr.start(' + JSON.stringify(JSON.stringify(j)) + ');');
const state = page => page.evaluate(() => JSON.parse(window.__shMdr.state()));
const mains = page => page.evaluate(() => [...document.querySelectorAll('tr.attend-row')].map(t => { const c = t.querySelector('input[name^="Attend["]:checked'); return c ? +c.value : null; }));
const approve = async page => { await page.locator('#fill').click(); };
/* الأسماء المتطابقة تمامًا تُربط بلا سؤال (قرار المالك 2026-12-24): المراجعة مباشرة، بلا شاشة ربط */
const linkThen = async page => { await phase(page, 'review'); };
const phase = (page, p) => expect.poll(async () => (await state(page)).phase, { timeout: 12000 }).toBe(p);

test('النقل: متأخر ← حاضر، ومستأذن ← غائب، ولا حفظ إلا بيد المعلم، ثم «تم الحفظ» بعد رسالة النجاح', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance({ old: [2, 0, 3, 0, 0], order: [4, 2, 0, 3, 1] }) });
  await run(page, job()); await linkThen(page);
  const ch = page.locator('#changes');
  await expect(ch).toContainText('غائب ← سيصبح: حاضر');           /* أحمد: كان غائبًا في مدرستي */
  await expect(ch).toContainText('(متأخر في شاهد)');
  await expect(ch).toContainText('(مستأذن في شاهد)');
  await expect(page.locator('#flags')).toHaveCount(0);
  await approve(page); await phase(page, 'filled');
  expect(await mains(page)).toEqual([0, 0, 0, 12, 12]);              /* الترتيب مختلف: المطابقة بالاسم */
  expect(await page.evaluate(() => window.__saves || 0)).toBe(0);
  const s = await state(page);
  expect(s.targets).toEqual({ M1: 0, M2: 12, M3: 0, M4: 12 });
  expect(Object.values(s.links).map(x => x.split('|')[0])).toEqual(['M1', 'M2', 'M3', 'M4', 'M5']);
  expect(JSON.stringify({ ...s, names: 0, roster: 0 })).not.toMatch(/تجربة|وهمي|TOKEN/);   /* names وحده يخرج: ذاكرة فقط، لاعتمادها في شاهد */
  await page.locator('#saveBtn').click(); await phase(page, 'saved');
  expect(page.logs).toEqual([]);
});

test('رسالة فشل الحفظ أو ظهور نجاح بلا ضغط المعلم لا يُكتب معهما «تم الحفظ»', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance({ toast: 'لم يتم الحفظ' }) });
  await run(page, job()); await linkThen(page); await approve(page); await phase(page, 'filled');
  await page.evaluate(() => { const d = document.createElement('div'); d.textContent = 'تم الحفظ بنجاح'; document.body.appendChild(d); });
  await page.waitForTimeout(300); expect((await state(page)).phase).toBe('filled');
  await page.locator('#saveBtn').click(); await page.waitForTimeout(800);
  expect((await state(page)).phase).toBe('filled');
});

test('التراجع يُرجع كل الحالات كما كانت مع أعذارها', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance({ old: [1, 0, 4, 0, 0] }) });
  const det = () => page.evaluate(() => [...document.querySelectorAll('input[name$="AttendStatusId"]:checked')].map(x => +x.value));
  await run(page, job()); await linkThen(page); await approve(page); await phase(page, 'filled');
  expect(await det()).toEqual([0, 2, 0, 2, 0]);
  await page.locator('#undo').click(); await phase(page, 'stopped');
  expect(await det()).toEqual([1, 0, 4, 0, 0]);
  await expect(page.locator('#msg')).toContainText('رجعت الحالات كما كانت');
});

test('صفحة فيها حاضر وغائب فقط بلا أعذار تعمل، وتجربة طالب واحد لا تلمس غيره', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance({ late: false, detail: 'none' }) });
  await run(page, job()); await linkThen(page);
  await page.getByLabel('تعبئة رامي وهمي').first().uncheck();
  await approve(page); await phase(page, 'filled');
  expect(await mains(page)).toEqual([0, 12, 0, 0, 0]);
  expect((await state(page)).left).toBe(1);
});

/* الأسماء كما وُجدت فعلًا (2026-12-22): مختصرة في شاهد، كاملة في مدرستي. الأسماء مخترعة، والأشكال حقيقية */
const FULL = ['سالم ابن عمر بن عبدالكريم زهره الوهمي', 'بندر ساهر - التجريبي', 'وليد سالم فواز مضفر', 'نديم عطا الله - نورحسين', 'زياد ابوالخير بدر سعدعلي', 'راكان سالم راكان التجريبي', 'تميم عبدالوهاب الناصع عبد البديع وهمي', 'غازي هاني تجريبي'];
const SHORT = ['سالم عمر الوهمي', 'بندر ساهر التجريبي', 'وليد سالم مظفر', 'نديم عطا الله حسين', 'زياد أبوالخير علي', 'راكان سالم راكان', 'تميم عبدالوهاب وهمي', 'شخص آخر'];
const shorts = st => SHORT.map((name, i) => ({ id: 's' + (i + 1), name, status: i === 5 || i === 2 ? st : 'present' }));
test('اسم مختصر في شاهد وكامل في مدرستي: يُقترح الربط، والإملاء المختلف يحتاج علامة، والباقي يُختار يدويًا، ثم لا يُسأل ثانية', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance({ names: FULL }) });
  await run(page, job({ students: shorts('absent') })); await phase(page, 'link');
  await expect(page.locator('#sure input')).toHaveCount(4);
  await expect(page.locator('#near input')).toHaveCount(3);
  await expect(page.locator('#near')).toContainText('وليد سالم فواز مضفر');
  expect(await page.locator('#near input:checked').count()).toBe(0);
  await page.getByLabel('ربط وليد سالم مظفر').check();
  await page.getByLabel('اسم شخص آخر في مدرستي').selectOption({ label: 'غازي هاني تجريبي' });
  await page.locator('#link').click(); await phase(page, 'review');
  await expect(page.locator('#changes input')).toHaveCount(2);
  await expect(page.locator('#flags')).toContainText('نديم عطا الله حسين: لم يُربط');   /* بلا علامة = لا يُلمس */
  await approve(page); await phase(page, 'filled');
  expect(await mains(page)).toEqual([0, 0, 12, 0, 0, 12, 0, 0]);
  const { links } = await state(page);
  expect(Object.keys(links).sort()).toEqual(['s1', 's2', 's3', 's6', 's7', 's8']);
  expect(JSON.stringify(links)).not.toMatch(/[\u0600-\u06FF]/);                             /* بلا أسماء */
  /* أسماء مدرستي تعود لشاهد للمربوطين فقط، وبعد اعتمادها يبقى الربط */
  const { names } = await state(page);
  expect(names.s3).toBe('وليد سالم فواز مضفر'); expect(names.s4).toBeUndefined();
  const all = shorts('absent').filter(x => links[x.id]).map(x => ({ ...x, name: names[x.id] || x.name }));
  await page.reload(); await run(page, job({ students: all, links })); 
  await phase(page, 'review');                                                            /* المربوط لا يُسأل عنه ثانية */
});
test('اسم مختصر يصلح لاثنين، أو اثنان لاسم واحد: لا اقتراح، ولا تعبئة بلا اختيار', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance({ names: ['محمد سالم علي الوهمي', 'محمد سالم حسن الوهمي', 'فهد وهمي كامل التجريبي'] }) });
  const st = (id, name) => ({ id, name, status: 'absent' });
  await run(page, job({ students: [st('a', 'محمد سالم الوهمي'), st('b', 'فهد وهمي التجريبي'), st('c', 'فهد كامل التجريبي')] })); await phase(page, 'link');
  await expect(page.locator('#sure')).toHaveCount(0); await expect(page.locator('#open select')).toHaveCount(3);
  await page.getByLabel('اسم فهد وهمي التجريبي في مدرستي').selectOption('M3'); await page.getByLabel('اسم فهد كامل التجريبي في مدرستي').selectOption('M3');
  await page.locator('#link').click(); await expect(page.locator('#need')).toContainText('لطالبين'); expect((await state(page)).phase).toBe('link');
  await page.getByLabel('اسم فهد وهمي التجريبي في مدرستي').selectOption(''); await page.getByLabel('اسم فهد كامل التجريبي في مدرستي').selectOption('');
  await page.locator('#link').click(); await phase(page, 'review');
  await expect(page.locator('#fill')).toBeDisabled(); expect(await mains(page)).toEqual([0, 0, 0]);
});
test('معرّف صار لطالب آخر: يُصحَّح بالاسم المتطابق؛ واسم تغيّر بعد الربط يُسأل عنه', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance() });
  await run(page, job()); await linkThen(page); const { links } = await state(page);
  await page.reload(); await run(page, job({ links: { ...links, s2: links.s2.replace('M2', 'M3') } })); await phase(page, 'review');
  expect((await state(page)).links.s2).toBe(links.s2);                                    /* الاسم متطابق تمامًا: يُصحَّح الربط بلا سؤال */
  await page.reload(); await run(page, job({ links, students: JOB.students.map(s => s.id === 's2' ? { ...s, name: 'فاطمة تجربه وهمي' } : s) })); await phase(page, 'link');
});

test('فشل طالب أثناء التعبئة: يُرجع من سبقه ويتوقف (لا تعبئة ناقصة)', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance({ resist: 3 }) });
  await run(page, job()); await linkThen(page); await approve(page); await phase(page, 'stopped');
  expect(await mains(page)).toEqual([0, 0, 0, 0, 0]);
  await expect(page.locator('#msg')).toContainText('لم يُحفظ شيء');
});

const WRONG = { 'تاريخ آخر': head('21/12/2026'), 'حصة أخرى': head(undefined, '4'), 'شعبة أخرى': head(undefined, undefined, 'الثاني الثانوي / 11'),
  'صف آخر': head(undefined, undefined, 'الثالث الثانوي / 1'), 'بلا بيانات': '<h2>إدارة الحصص</h2>',
  'بنية متغيّرة': null };
for(const [k, h] of Object.entries(WRONG)) test('يتوقف بلا تعبئة: ' + k, async ({ page }) => {
  await open(page, { '/Lessons/1': (h || head()) + attendance({ breakIds: !h }) });
  await run(page, job()); await phase(page, 'stopped');
  await expect(page.locator('#fill')).toHaveCount(0);
  expect(await mains(page)).toEqual([0, 0, 0, 0, 0]);
});

for(const [k, d] of [['هجري', '13/7/1448'], ['أرقام عربية', '٢٢/١٢/٢٠٢٦'], ['بالاسم', '22 ديسمبر 2026'], ['ISO', '2026-12-22']]) test('يقرأ التاريخ: ' + k, async ({ page }) => {
  const h = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }).formatToParts(new Date('2026-12-22T12:00:00Z'));
  const g = t => h.find(x => x.type === t).value;
  await open(page, { '/Lessons/1': head(k === 'هجري' ? `${g('day')}/${g('month')}/${g('year')}` : d, '3') + attendance() });
  await run(page, job()); await linkThen(page);
});

/* ترتيب صفحة «إدارة الحصص» كما في صورة المالك 2026-12-22: التاريخ، ثم زر الجدول، ثم المادة، ثم البطاقة، ثم محتوى فيه تواريخ أخرى */
const real = ({ date = '2026/12/22', period = 'الحصة الخامسة', cls = 'project ثاني 1', extra = '' } = {}) => `<h1>إدارة الحصص</h1><div class="big"><p>آخر دخول 2026/12/20</p>
  <div><strong>${date}</strong></div><a href="/Timetable">الجدول الدراسي</a><h3>project</h3>
  <div class="row"><div><i></i><span>${period}</span><h4>${cls}</h4><small>10:20 ص - 11:09 ص</small></div></div>${extra}
  <div><p>الواجب: يُسلَّم 2026/12/29 في الحصة السادسة</p><p>${'نص طويل '.repeat(120)}</p></div></div>`;
const J5 = () => job({ period: 5 });
test('الصفحة الحقيقية: التاريخ بعيد عن بطاقة الحصة، وبعدها تواريخ أخرى', async ({ page }) => {
  await open(page, { '/Lessons/1': real() + attendance() });
  await run(page, J5()); await linkThen(page);
  await expect(page.locator('#shahidPanel')).toContainText('✓ الثلاثاء 13/7، الحصة الخامسة، ثاني ثانوي — الشعبة 1');
});
for(const [k, o, msg] of [['تاريخ آخر', { date: '2026/12/21' }, 'التاريخ'], ['بلا تاريخ', { date: '' }, 'التاريخ'], ['حصة أخرى', { period: 'الحصة الرابعة' }, 'رقم الحصة'],
  ['شعبة أخرى', { cls: 'project ثاني 2' }, 'الفصل'], ['صف آخر', { cls: 'project ثالث 1' }, 'الفصل'],
  ['حصتان في الصفحة', { extra: '<div><span>الحصة الثانية</span> <b>project ثاني 1</b></div>' }, 'أكثر من حصة']]) test('الصفحة الحقيقية، يتوقف ويذكر السبب: ' + k, async ({ page }) => {
  await open(page, { '/Lessons/1': real(o) + attendance() });
  await run(page, J5()); await phase(page, 'stopped');
  await expect(page.locator('#msg')).toContainText('لم أتأكد من: '); await expect(page.locator('#msg')).toContainText(msg);
  expect(await mains(page)).toEqual([0, 0, 0, 0, 0]);
});

test('الطريق كاملًا: المدرسة ← الجدول ← بطاقة الحصة ← الحضور والتحفيز، والحفظ يُعرف من إعادة تحميل الصفحة', async ({ page }) => {
  const th = [1, 2, 3, 4].map(n => `<th>الحصة ${n}</th>`).join('');
  const tr = d => `<tr><td>${d}</td>${[1, 2, 3, 4].map(n => `<td><a href="${d === 'الثلاثاء' && n === 3 ? '/Lessons/1' : '/wrong'}">إنجليزي</a></td>`).join('')}</tr>`;
  const pages = {
    '/Dashboards/Schools': '<nav><a href="/wrong">الصفحة الرئيسية</a></nav><div class="card">مدرسة وهمية <a href="/School/9">الصفحة الرئيسية</a></div>',
    '/School/9': '<a href="/Timetable">الجدول الدراسي</a>',
    '/Timetable': `<a href="/Timetable">الجدول الدراسي</a><table><tr><th>اليوم</th>${th}</tr>${['الأحد', 'الاثنين', 'الثلاثاء'].map(tr).join('')}</table>`,
    '/Lessons/1': head() + '<button onclick="document.getElementById(\'x\').hidden=false">الحضور والتحفيز</button><div id="x" hidden>' + attendance() + '</div>'
  };
  const seen = await open(page, pages, '/Dashboards/Schools');
  for(const p of ['/Dashboards/Schools', '/School/9', '/Timetable', '/Lessons/1']){
    await page.waitForURL(O + p); await run(page, job());
  }
  await linkThen(page);
  expect(seen.some(u => u.endsWith('/wrong'))).toBe(false);
  await approve(page); await phase(page, 'filled');
  const s = await state(page);
  pages['/Lessons/1'] = head() + attendance({ old: [0, 2, 0, 2, 0] });
  await page.reload(); await run(page, job({ targets: s.targets, left: 0 })); await phase(page, 'saved');
});

test('التقرير: بلا أسماء ولا أرقام ولا رمز التحقق', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + '<input type="password" value="PASS1">' + attendance() });
  await page.evaluate(JS);
  const t = await page.evaluate(() => window.__shMdr.probe());
  expect(t).toContain('attend-row'); expect(t).toContain('الحصه الثالثه');
  expect(t).not.toMatch(/تجربة|تجربه|وهمي|TOKENSECRET|PASS1|2026/);
});

/* ---- قراءة قائمة الفصل («تحديث الطلاب من مدرستي») ---- */
const RJ = (o = {}) => ({ run: 'r9', mode: 'roster', lessonId: '', sig: '', sectionId: 'A', dateIso: '2026-12-21', period: 3, grade: 'ثاني ثانوي', section: '1', label: 'ثاني ثانوي — الشعبة 1', links: {}, students: [], ...o });
test('قراءة القائمة: يكفي الفصل بأي تاريخ، ولا يلمس الصفحة، ويعيد المعرّف والاسم', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance() });
  await run(page, RJ()); await phase(page, 'roster');
  const s = await state(page);
  expect(s.roster).toEqual({ sectionId: 'A', open: true, rows: NAMES.map((name, i) => ({ id: 'M' + (i + 1), name })) });
  expect(await mains(page)).toEqual([0, 0, 0, 0, 0]); expect(await page.evaluate(() => window.__saves || 0)).toBe(0);
  expect(page.logs).toEqual([]);
});
test('قراءة القائمة: فصل آخر = توقف بلا قائمة', async ({ page }) => {
  await open(page, { '/Lessons/1': head('22/12/2026', 'الثالثة', 'الثاني الثانوي / 2') + attendance() });
  await run(page, RJ()); await phase(page, 'stopped');
  expect((await state(page)).roster).toBeUndefined(); expect((await state(page)).msg).toContain('الفصل');
});
test('قراءة القائمة: خانة الجدول لفصل آخر، فيفتح أول خانة مكتوب فيها الفصل', async ({ page }) => {
  const cell = (n, t) => `<td><a href="/Lessons/${n}">${t}</a></td>`;
  await open(page, { '/Table': `<table><tr><th>اليوم</th><th>1</th><th>3</th></tr><tr><td>الاثنين</td>${cell(7, 'project ثاني 1')}${cell(8, 'project ثاني 2')}</tr></table>`,
    '/Lessons/7': head() + attendance(), '/Lessons/8': head() }, '/Table');
  await run(page, RJ()); await page.waitForURL('**/Lessons/7'); await run(page, RJ()); await phase(page, 'roster');
});
test('النقل العادي: يعيد قائمة الفصل أيضًا، وينبّه إن اختلفت', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance() });
  await run(page, job({ sectionId: 'A', students: JOB.students.slice(0, 4) })); await linkThen(page);
  await expect(page.locator('#flags')).toContainText('تحديث الطلاب من مدرستي');
  expect((await state(page)).roster).toMatchObject({ sectionId: 'A', open: false });
});

/* فيديو المالك 2026-12-22 (ثاني 7): حصة قبل يومين، والكشف بلا النموذج المعروف، وزره «إرسال للموافقة» */
const APPROVAL = (names = NAMES) => head() + `<button type="button" onclick="window.__open=(window.__open||0)+1;document.getElementById('late').hidden=false">الحضور والتحفيز</button>
  <div id="late" hidden><table><tr><th>اسم الطالب</th><th>حالة الحضور</th></tr>${names.map(n => `<tr><td>${n}</td><td><label>حاضر</label></td></tr>`).join('')}</table>
  <button type="button" onclick="window.__sent=1">إرسال للموافقة</button></div>`;
test('صفحة «إرسال للموافقة»: تُقرأ القائمة منها، ولا يُضغط الإرسال', async ({ page }) => {
  await open(page, { '/Lessons/1': APPROVAL() });
  await run(page, RJ()); await phase(page, 'roster');
  expect((await state(page)).roster.rows.map(r => r.name)).toEqual(NAMES);
  expect((await state(page)).roster.rows.every(r => r.id.startsWith('n:'))).toBe(true);
  expect(await page.evaluate(() => [window.__open, window.__sent])).toEqual([1, undefined]);
});
test('صفحة «إرسال للموافقة»: صف غير مفهوم = لا قراءة ناقصة، ونقل الحضور يتوقف برسالة واضحة', async ({ page }) => {
  await open(page, { '/Lessons/1': APPROVAL(['سامي وهمي', '12', 'رامي وهمي']), '/Lessons/2': APPROVAL() });
  await run(page, RJ()); await page.waitForTimeout(2500); expect((await state(page)).roster).toBeUndefined();
  await page.goto(O + '/Lessons/2'); await run(page, job()); await phase(page, 'stopped');
  await expect(page.locator('#report')).toBeVisible();   /* «حاضر» بلا اختيار يُقرأ: لا تخمين، وزر التقرير ظاهر */
  expect((await state(page)).msg).toContain('إرسال للموافقة'); expect(await page.evaluate(() => window.__sent)).toBeUndefined();
});
test('قراءة القائمة: بلا حصة في جدول شاهد يفتح الأقرب إلى اليوم لا أول خانة', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-22T09:00:00Z'));
  const cell = (n, t) => `<td><a href="/Lessons/${n}">${t}</a></td>`;
  await open(page, { '/Table': `<table><tr><th>اليوم</th><th>1</th></tr><tr><td>الأحد</td>${cell(5, 'project ثاني 1')}</tr><tr><td>الثلاثاء</td>${cell(6, 'project ثاني 1')}</tr><tr><td>الخميس</td>${cell(7, 'project ثاني 1')}</tr></table>`, '/Lessons/6': head() }, '/Table');
  await run(page, RJ({ period: null })); await page.waitForURL('**/Lessons/6');
});

/* ---- صفحات مدرستي وقت الدوام (فيديوهات المالك 2026-12-23): صفحة مستقلة والحصة جارية، و«إرسال للموافقة» بعدها ----
   بلا #UpdateAttendStudents ولا معرّفات معروفة؛ التركيب الدقيق مجهول، فالاعتماد على الكلمات الظاهرة فقط */
const loose = ({ names = NAMES, ids = false, wrap = false, bad = -1, btn = 'حفظ', toast = 'تم الحفظ بنجاح', off = [] } = {}) =>
  `<input placeholder="ابحث باسم الطالب"><table><thead><tr><th>اسم الطالب</th><th>حالة الحضور والغياب</th></tr></thead><tbody>${names.map((n, i) => {
    const one = (v, w, k) => wrap ? `<label><input type="radio" name="g${i}" value="${v}" ${k ? 'checked' : ''}> ${w}</label>`
      : `<input type="radio" style="position:absolute;opacity:0" id="z${v}_${i}" name="g${i}" value="${v}" ${k ? 'checked' : ''}><label for="z${v}_${i}">${w}</label>`;
    const o = off.includes(i);
    return `<tr ${ids ? `data-student-id="M${i + 1}"` : ''}><td>${n}</td><td>${one('a', 'حاضر', !o)}${i === bad ? '<b>غائب</b>' : one('b', 'غائب', o)}</td></tr>`;
  }).join('')}</tbody></table><button type="button" id="go" onclick="window.__saves=(window.__saves||0)+1;setTimeout(()=>{const d=document.createElement('div');d.textContent='${toast}';document.body.appendChild(d)},50)">${btn}</button>`;
const LIVE = (o = {}, date = '1448/07/13', cls = 'ثاني 1') => `<nav><a href="/wrong">الجدول الدراسي</a> <a href="/wrong">الجدول اليومي</a> <span>الحضور والتحفيز</span></nav><h1>الحضور والتحفيز</h1>
  <div><h3>معلومات الحصة</h3>${[['الفصل:', cls], ['المقرر:', 'اللغة الإنجليزية 2'], ['الحصة:', 'الثالثة'], ['التاريخ', date], ['اليوم:', 'الثلاثاء']].map(([a, b]) => `<div><p>${a}</p><b>${b}</b></div>`).join('')}</div>${loose(o)}`;
const picked = page => page.evaluate(() => [...document.querySelectorAll('tbody tr')].map(t => t.querySelector('input:checked')?.value));

for(const wrap of [false, true]) test('صفحة الحصة الجارية: تُعبّأ بالكلمات الظاهرة، ولا حفظ إلا بيد المعلم' + (wrap ? ' (الاختيار داخل الكلمة)' : ''), async ({ page }) => {
  await open(page, { '/Live': LIVE({ wrap, off: [0] }) }, '/Live');
  await run(page, job()); await linkThen(page);
  await expect(page.locator('#changes')).toContainText('غائب ← سيصبح: حاضر');
  await approve(page); await phase(page, 'filled');
  expect(await picked(page)).toEqual(['a', 'b', 'a', 'b', 'a']);
  expect(await page.evaluate(() => window.__saves || 0)).toBe(0);
  const s = await state(page);
  expect(JSON.stringify(s.links)).not.toMatch(/[\u0600-\u06FF]/);
  await page.locator('#undo').click(); await phase(page, 'stopped');
  expect(await picked(page)).toEqual(['b', 'a', 'a', 'a', 'a']);
  /* الربط المؤكد لا يُسأل عنه ثانية، ولو كان محفوظًا من الصفحة القديمة بمعرّفها */
  await page.reload(); await run(page, job({ links: s.links })); await phase(page, 'review');
  const old = await page.evaluate(([st, rows]) => Object.fromEntries(st.map((x, i) => [x.id, window.__shMatch.stamp(x, { id: 'M' + (i + 1), key: window.__shMatch.norm(rows[i]) })])), [JOB.students, NAMES]);
  await page.reload(); await run(page, job({ links: old })); await phase(page, 'review');
  await page.locator('#fill').click(); await phase(page, 'filled'); await page.locator('#go').click(); await phase(page, 'saved');
  await expect(page.locator('#msg')).toContainText('تم الحفظ'); expect(page.logs).toEqual([]);
});
test('«إرسال للموافقة»: يُعبّأ ولا يُرسل، ولا يُكتب «تم الحفظ» بل «أُرسل للموافقة» بعد ضغط المعلم ورسالة النجاح', async ({ page }) => {
  const p = head() + `<button type="button" onclick="document.getElementById('w').hidden=false">الحضور والتحفيز</button><div id="w" hidden>${loose({ btn: 'إرسال للموافقة', toast: 'تم إرسال الطلب', ids: true })}</div>`;
  await open(page, { '/Lessons/1': p }); await run(page, job()); await linkThen(page); await approve(page); await phase(page, 'filled');
  expect(await picked(page)).toEqual(['a', 'b', 'a', 'b', 'a']); expect(await page.evaluate(() => window.__saves || 0)).toBe(0);
  await expect(page.locator('#msg')).toContainText('إرسال للموافقة'); expect((await state(page)).approval).toBe(true);
  await page.locator('#go').click(); await phase(page, 'saved');
  await expect(page.locator('#msg')).toContainText('أُرسل للموافقة'); await expect(page.locator('#msg')).not.toContainText('تم الحفظ');
});
test('الصفحة الجديدة: مجموعة عذر مخفية بالكلمات نفسها لا تُربك، ومجموعتان ظاهرتان = توقف', async ({ page }) => {
  const extra = h => LIVE().replace(/<\/td><\/tr>/g, () => { const n = 'x' + Math.random(); return `<div ${h}><label><input type="radio" name="${n}" value="1">حاضر</label><label><input type="radio" name="${n}" value="2">غائب</label></div></td></tr>`; });
  await open(page, { '/Live': extra('hidden'), '/Two': extra('') }, '/Live');
  await run(page, job()); await linkThen(page); await approve(page); await phase(page, 'filled');
  expect(await picked(page)).toEqual(['a', 'b', 'a', 'b', 'a']);
  await page.goto(O + '/Two'); await run(page, job()); await phase(page, 'stopped'); expect(await picked(page)).toEqual(['a', 'a', 'a', 'a', 'a']);
});
for(const [k, p] of [['صف بلا اختيار «غائب»', () => LIVE({ bad: 2 })], ['اسم مكرر', () => LIVE({ names: [...NAMES, NAMES[0]] })], ['تاريخ آخر', () => LIVE({}, '1448/07/14')], ['فصل آخر', () => LIVE({}, undefined, 'ثاني 7')]])
  test('الصفحة الجديدة، يتوقف بلا لمس أحد: ' + k, async ({ page }) => {
    await open(page, { '/Live': p() }, '/Live'); await run(page, job()); await phase(page, 'stopped');
    expect(new Set(await picked(page))).toEqual(new Set(['a'])); await expect(page.locator('#fill')).toHaveCount(0);
  });
const DAILY = (date = '13 رجب 1448 - 22 ديسمبر 2026') => `<nav><a href="/wrong">الجدول الدراسي</a> <span>الجدول اليومي للمعلم</span></nav><h1>الجدول اليومي للمعلم</h1><div><b>${date}</b></div>
  <a href="/Daily">الجدول اليومي</a><a href="/Weekly">الجدول الأسبوعي</a><h4>اليوم الحالي</h4><table>${[[1, 'ثاني 1'], [3, 'ثاني 1'], [4, 'ثاني 7']].map(([n, c]) =>
  `<tr><td>حصة ${n}</td><td>✓</td><td><b>project</b><small>من: 07:30 ص إلى: 08:19 ص</small> <span>${c}</span><a href="${n === 3 ? '/Live' : '/wrong'}">الحضور والتحفيز</a></td></tr>`).join('')}</table>`;
test('الجدول اليومي: يفتح حصتنا وحدها من بين حصص اليوم', async ({ page }) => {
  await open(page, { '/Daily': DAILY(), '/Live': LIVE() }, '/Daily');
  await run(page, job()); await page.waitForURL('**/Live'); await run(page, job()); await phase(page, 'review');
});
test('الجدول اليومي ليوم آخر: يفتح الأسبوعي بدل حصة يوم خاطئ', async ({ page }) => {
  await open(page, { '/Daily': DAILY('14 رجب 1448 - 23 ديسمبر 2026'), '/Weekly': '<h1>الجدول الأسبوعي للمعلم</h1>' }, '/Daily');
  await run(page, job()); await page.waitForURL('**/Weekly');
});
test('الجدول الأسبوعي الفاضي: ينتظر ثم يفتح اليومي لحصة اليوم', async ({ page }) => {
  await page.addInitScript(() => { const D = Date, off = new D('2026-12-22T09:00:00+03:00').getTime() - D.now(); window.Date = class extends D { constructor(...a){ a.length ? super(...a) : super(D.now() + off); } static now(){ return D.now() + off; } }; });
  await open(page, { '/Weekly': '<h1>الجدول الأسبوعي للمعلم</h1><a href="/Daily">الجدول اليومي</a><a href="/Weekly">الجدول الأسبوعي</a>', '/Daily': DAILY(), '/Live': LIVE() }, '/Weekly');
  await run(page, job()); await page.waitForURL('**/Daily', { timeout: 12000 }); await run(page, job()); await page.waitForURL('**/Live');
});
test('التقرير من الصفحة الجديدة: تركيب الصف ظاهر، بلا أسماء ولا أرقام', async ({ page }) => {
  await open(page, { '/Live': LIVE({ ids: true }) }, '/Live'); await page.evaluate(JS);
  const t = await page.evaluate(() => window.__shMdr.probe());
  expect(t).toContain('جدول الطلاب'); expect(t).toContain('type=radio'); expect(t).toContain('data-student-id'); expect(t).toContain('"غائب"');
  expect(t).not.toMatch(/تجربة|تجربه|وهمي|1448|M1/);
});

/* «حاضر/غائب» أزرار ملوّنة بلا خانات اختيار، وأسفلها عدّاد «33 حاضر» «0 غائب» كما في صورة المالك 2026-12-23 */
const PILL = ({ aria = false, count = true, off = [], stuck = false, foot = false } = {}) => LIVE().replace(/<table>[\s\S]*<\/table>/, () => {
  const c = `<div id="cnt"><div><b id="cp">${NAMES.length - off.length}</b> حاضر</div><div><b id="ca">${off.length}</b> غائب</div></div>`;
  return `<style>.on{background:#0a7;color:#fff}.no{background:#c22;color:#fff}.of{background:#fff;color:#777}.pl{transition:background .2s}</style><table><thead><tr><th>اسم الطالب</th><th>حالة الحضور والغياب</th></tr></thead><tbody>${NAMES.map((n, i) => { const o = off.includes(i);
    return `<tr><td>${n}</td><td><button type="button" class="pl ${o ? 'of' : 'on'}" ${aria ? `aria-pressed="${!o}"` : ''} onclick="sw(this,0)"><span>حاضر</span></button><button type="button" class="pl ${o ? 'no' : 'of'}" ${aria ? `aria-pressed="${o}"` : ''} onclick="sw(this,1)"><span>غائب</span></button></td></tr>`; }).join('')}</tbody>
    ${foot ? `<tfoot><tr><td>${c}</td></tr></tfoot>` : ''}</table>${count && !foot ? c : ''}
    <script>function sw(b,a){ if(${stuck}) return; const [p,q]=b.parentElement.children; p.className='pl '+(a?'of':'on'); q.className='pl '+(a?'no':'of'); if(${aria}){p.setAttribute('aria-pressed',!a);q.setAttribute('aria-pressed',!!a);} const n=document.querySelectorAll('tbody .no').length, k=document.getElementById('ca'); if(k){k.textContent=n;document.getElementById('cp').textContent=${NAMES.length}-n;} }</script>`;
});
const reds = page => page.evaluate(() => [...document.querySelectorAll('tbody tr')].map(t => t.querySelector('.no') ? 1 : 0));
for(const [k, o] of [['بعدّاد الصفحة', {}], ['بعلامة صريحة وبلا عدّاد', { aria: true, count: false }], ['والعدّاد داخل الجدول', { foot: true }]]) test('أزرار بلا خانات اختيار: تُعبّأ ثم ترجع ' + k, async ({ page }) => {
  await open(page, { '/Live': PILL({ ...o, off: [0] }) }, '/Live'); await run(page, job()); await linkThen(page);
  await expect(page.locator('#changes')).toContainText('غائب ← سيصبح: حاضر');
  await approve(page); await phase(page, 'filled'); expect(await reds(page)).toEqual([0, 1, 0, 1, 0]);
  await page.locator('#undo').click(); await phase(page, 'stopped'); expect(await reds(page)).toEqual([1, 0, 0, 0, 0]);
  await expect(page.locator('#msg')).toContainText('رجعت الحالات كما كانت'); expect(await page.evaluate(() => window.__saves || 0)).toBe(0);
});
test('أزرار بلا علامة ولا عدّاد: لا تخمين باللون، وسبب التوقف مكتوب في الشاشة بلا أسماء', async ({ page }) => {
  await open(page, { '/Live': PILL({ count: false }) }, '/Live'); await run(page, job()); await phase(page, 'stopped');
  expect(await reds(page)).toEqual([0, 0, 0, 0, 0]);
  const t = await page.locator('#tech').textContent(); expect(t).toContain('button'); expect(t).toContain('[onclick]'); expect(t).toContain('count none');
  expect(t).not.toMatch(/[\u0600-\u0604\u0606-\u06FF]{2,}|1448/);
});
test('أزرار لا تستجيب للضغط: يتوقف، ولا يقول عُبّئ', async ({ page }) => {
  await open(page, { '/Live': PILL({ stuck: true }) }, '/Live'); await run(page, job()); await linkThen(page); await approve(page); await phase(page, 'stopped');
  expect(await reds(page)).toEqual([0, 0, 0, 0, 0]);
});

test('التكبير والتصغير: مدرستي تمنعه ونحن نسمح به، والتصغير يوسّع الصفحة ولوحة شاهد تبقى مقروءة', async ({ browser }) => {
  const fs = require('fs'), view = fs.readFileSync(require('path').join(__dirname, '../../android-app/android/app/src/main/assets/madrasati-view.js'), 'utf8');
  const ctx = await browser.newContext({ viewport: { width: 400, height: 800 }, screen: { width: 400, height: 800 }, isMobile: true, hasTouch: true }), page = await ctx.newPage();
  await page.setContent('<!DOCTYPE html><head><meta name="viewport" content="width=device-width, maximum-scale=1, user-scalable=no"></head><body>x</body>');
  const w = () => page.evaluate(() => document.documentElement.clientWidth), z = p => page.evaluate(view + '\n;window.__shView(' + p + ');');
  await z(50); await expect.poll(w).toBe(800);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--shahid-zoom'))).toBe('2');
  await z(100); await expect.poll(w).toBe(400); await z(200); await expect.poll(w).toBe(200); expect(await page.evaluate(() => document.querySelectorAll('meta[name=viewport]').length)).toBe(1);
  expect(await page.evaluate(() => document.querySelector('meta[name=viewport]').content)).toContain('user-scalable=yes'); await ctx.close();
});

/* فيديو المالك 2026-12-23: الحصة 5 في شاهد «ثالث 4» وفي مدرستي «ثاني 6» */
const WEEK = cells => `<h1>الجدول الأسبوعي للمعلم</h1><table><tr><th>اليوم</th>${cells.map((_, i) => `<th>الحصة ${i + 1}</th>`).join('')}</tr><tr><td>الثلاثاء</td>${cells.map((c, i) => `<td>${c ? `<a href="/P${i + 1}">لم يتم رصد الحضور<br>اللغة الإنجليزية 2<br>${c}</a>` : ''}</td>`).join('')}</tr></table>`;
test('جدول شاهد يخالف مدرستي: يذكر الاختلاف، ولا ينتقل إلى الحصة الأخرى إلا بتأكيد المعلم', async ({ page }) => {
  const seen = await open(page, { '/Week': WEEK(['ثاني 7', 'ثاني 1', 'ثالث 4', '']), '/P2': head(undefined, 'الثانية') + attendance() }, '/Week');
  await run(page, job()); await phase(page, 'stopped');
  await expect(page.locator('#msg')).toContainText('الحصة 3 ثالث 4'); await expect(page.locator('#msg')).toContainText('في الحصة 2'); expect(seen.some(u => /\/P\d/.test(u))).toBe(false);
  await page.locator('#swap').click(); await page.waitForURL('**/P2'); await run(page, job()); await linkThen(page);
  await approve(page); await phase(page, 'filled'); expect(await mains(page)).toEqual([0, 12, 0, 12, 0]);
});
test('جدول شاهد يخالف مدرستي والفصل غير موجود أو مكرر في اليوم: لا اقتراح', async ({ page }) => {
  await open(page, { '/A': WEEK(['ثاني 7', '', 'ثالث 4']), '/B': WEEK(['ثاني 1', 'ثاني 1', 'ثالث 4']) }, '/A');
  await run(page, job()); await phase(page, 'stopped'); await expect(page.locator('#msg')).toContainText('ولا يوجد'); await expect(page.locator('#swap')).toHaveCount(0);
  await page.goto(O + '/B'); await run(page, job({ run: 'r2' })); await phase(page, 'stopped'); await expect(page.locator('#swap')).toHaveCount(0);
});

/* لا فرق بين شاهد والصفحة (فيديو المالك 2026-12-24) */
const linked = async (page, o) => { await run(page, job(o)); };
const ALLP = JOB.students.map(s => ({ ...s, status: 'present' }));

test('التطابق مع غياب محفوظ في الموقع: «مطابق» وزر رجوع، بلا زر معطّل ولا كلمات أزرار مدرستي', async ({ page }) => {
  await open(page, { '/Lessons/1': head('22/12/2026', 'الثالثة', 'الثاني الثانوي / 1 حذف الدرس') + attendance({ old: [0, 1, 0, 2, 0] }) });
  await linked(page); await phase(page, 'same');
  const p = page.locator('#shahidPanel');
  await expect(p).toContainText('الحضور مطابق في مدرستي'); await expect(p).toContainText('الطلاب: 5، الغائبون: 2');
  await expect(p).toContainText('الثلاثاء 13/7، الحصة الثالثة'); await expect(p).not.toContainText('حذف الدرس');
  await expect(page.locator('#fill')).toHaveCount(0); await expect(page.locator('#need')).toHaveCount(0);
  expect((await state(page)).back).toBeUndefined(); await page.locator('#back').click(); expect((await state(page)).back).toBe(true);
  expect(await page.evaluate(() => window.__saves || 0)).toBe(0); expect(page.logs).toEqual([]);
});

test('الفصل كله حاضر: لا يُقال «مطابق» بلا دليل على الحفظ، ويدل على زر الحفظ ولا يضغطه، ثم «تم الحفظ» بيد المعلم', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance() });
  await linked(page, { students: ALLP }); await phase(page, 'unsaved');
  await expect(page.locator('#shahidPanel')).toContainText('بقي الحفظ'); await expect(page.locator('#shahidPanel')).not.toContainText('مطابق في مدرستي');
  expect((await state(page)).targets).toBeUndefined();                 /* لا يُحفظ كتعبئة: 0 القديمة قد تعني «لم يُحفظ قط» */
  await page.locator('#show').click();
  expect(await page.evaluate(() => window.__saves || 0)).toBe(0); expect(await page.evaluate(() => document.getElementById('saveBtn').style.outline)).toContain('4px');
  await page.locator('#saveBtn').click(); await phase(page, 'saved');
  await page.reload(); await run(page, job({ students: ALLP, saved: true }));
  await phase(page, 'same');   /* تأكد الحفظ سابقًا */
});

test('غياب اختاره المعلم في الصفحة بيده وليس محفوظًا: ليس دليلًا', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance() });
  await page.evaluate(() => { document.querySelector('[data-student-id="M2"] input[value="12"]').click(); document.querySelector('[data-student-id="M4"] input[value="12"]').click(); });
  await linked(page); await phase(page, 'unsaved');
});

test('كشف بلا «محفوظ سابقًا»: الغياب المعروض دليل، ولمس الكشف قبل المراجعة يُسقطه', async ({ page }) => {
  for(const touch of [false, true]){
    await open(page, { '/Lessons/1': head() + attendance({ old: [0, 1, 0, 2, 0] }).replace(/ data-old-status="\d"/g, '') });
    await run(page, job({ students: JOB.students.map(s => s.id === 's1' ? { ...s, name: 'أحمد الأول' } : s) })); await phase(page, 'link');
    if(touch) await page.locator('[data-student-id="M1"] td').first().click();
    await page.locator('#link').click(); await phase(page, touch ? 'unsaved' : 'same');
    await page.unroute('**/*');
  }
});

test('شريط الخطوات في التطبيق: رقم الخطوة ونصها يصلان إليه ويبقيان بعد انتقال الصفحة، بلا رسالة مكررة في الصفحة', async ({ page }) => {
  await open(page, { '/Dashboards/Schools': '<button type="button" onclick="window.__n=1">الصفحة الرئيسية</button>', '/x': '<p>صفحة</p>' }, '/Dashboards/Schools');
  await run(page, job({ strip: true }));
  await expect.poll(async () => (await state(page)).msg).toBe('أفتح صفحة المدرسة…');
  expect((await state(page)).step).toBe(1); await expect(page.locator('#shahidPanel')).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem('shMdrSteps', JSON.stringify({ job: 'r1', s: { school: 1, timetable: 1, cell: 1 } })));
  await page.goto(O + '/x'); await run(page, job({ strip: true })); expect((await state(page)).step).toBe(3);
});

/* فيديو المالك 2026-12-24: «حفظ» ← «تأكيد الرصد» ← «حفظ» ← الجدول اليومي برسالة «تمت الإضافة بنجاح» */
const CONFIRM = `<div id="dlg" hidden><h3>تأكيد الرصد</h3><button type="button" id="yes" onclick="location='/Daily'">حفظ</button><button type="button" id="no" onclick="document.getElementById('dlg').hidden=true">رجوع</button></div>`;
const saveFlow = () => LIVE({ toast: '' }).replace(/onclick="window\.__saves[^"]*"/, `onclick="document.getElementById('dlg').hidden=false"`) + CONFIRM;
const AFTER = msg => `<h1>الجدول اليومي للمعلم</h1><div>تم رصد الحضور</div><div id="t"></div><script>setTimeout(()=>{document.getElementById('t').textContent='${msg}'},700)</script>`;
for(const all of [false, true]) test('الحفظ ينقل إلى صفحة أخرى: «تم الحفظ» من رسالتها مباشرة' + (all ? ' (فصل كله حاضر)' : ''), async ({ page }) => {
  await open(page, { '/Live': saveFlow(), '/Daily': AFTER('تمت الإضافة بنجاح') }, '/Live');
  const o = all ? { students: ALLP } : {};
  await run(page, job(o));
  if(!all){ await phase(page, 'review'); await approve(page); }
  await phase(page, all ? 'unsaved' : 'filled'); const { targets } = await state(page);
  if(all) await page.locator('#show').click();
  await page.locator('#go').click(); await page.locator('#yes').click(); await page.waitForURL('**/Daily');
  await run(page, job({ ...o, targets })); expect((await state(page)).phase).not.toBe('saved');
  await phase(page, 'saved'); await expect(page.locator('#msg')).toContainText('تم الحفظ في مدرستي'); expect(page.logs).toEqual([]);
});
test('لا «تم الحفظ» في الصفحة التالية إن رجع المعلم من التأكيد، أو غيّر حالة قبل الحفظ، أو فشل الحفظ', async ({ page }) => {
  for(const c of ['back', 'changed', 'failed']){
    await open(page, { '/Live': saveFlow(), '/Daily': AFTER(c === 'failed' ? 'لم يتم الحفظ' : 'تمت الإضافة بنجاح') }, '/Live');
    await run(page, job()); await linkThen(page); await approve(page); await phase(page, 'filled'); const { targets } = await state(page);
    if(c === 'changed') await page.locator('label[for="za_1"]').click();
    await page.locator('#go').click(); await page.locator(c === 'back' ? '#no' : '#yes').click();
    if(c === 'back') await page.goto(O + '/Daily'); else await page.waitForURL('**/Daily');
    await run(page, job({ targets })); await page.waitForTimeout(1600);
    expect((await state(page)).phase, c).toBe('filled'); await page.unroute('**/*');
  }
});
test('ربط أُكّد في صفحة حضور لا يُسأل عنه في الصفحة الأخرى، بمعرّف أو بلا معرّف؛ ومعرّف موجود تغيّر اسمه يُسأل عنه', async ({ page }) => {
  await open(page, { '/Live': LIVE(), '/Ids': LIVE({ ids: true }) }, '/Live');
  const J = o => job({ students: JOB.students.map(s => s.id === 's1' ? { ...s, name: 'أحمد الأول' } : s), ...o });   /* مختصر: يُسأل عنه */
  await run(page, J()); await phase(page, 'link'); await expect(page.locator('#sure input')).toHaveCount(1);          /* المختلف وحده */
  await page.locator('#link').click(); await phase(page, 'review'); const { links } = await state(page);
  await page.goto(O + '/Ids'); await run(page, J({ links })); await phase(page, 'review');
  const other = Object.fromEntries(Object.entries(links).map(([k, v]) => [k, 'Z' + k + '|' + v.split('|')[1]]));
  await page.goto(O + '/Ids'); await run(page, J({ links: other })); await phase(page, 'review');
  await page.goto(O + '/Ids'); await run(page, J({ links: { ...links, s1: 'M1|old' } })); await phase(page, 'link');
});

test('الاسم المتطابق يُربط بلا سؤال ويُحفظ ربطه؛ والمكرر في القائمة لا يُربط وحده', async ({ page }) => {
  await open(page, { '/Lessons/1': head() + attendance(), '/Twice': head() + attendance({ names: ['أحمد تجربة الأول', 'أحمد تجربة الأول', 'سامي وهمي', 'رامي وهمي', 'هادي وهمي'] }) });
  await run(page, job()); await phase(page, 'review');
  expect(Object.keys((await state(page)).links).sort()).toEqual(['s1', 's2', 's3', 's4', 's5']);
  await expect(page.locator('#flags')).toHaveCount(0);
  await page.goto(O + '/Twice'); await run(page, job()); await phase(page, 'link');
  await expect(page.locator('#open select')).toHaveCount(2); await expect(page.locator('#sure')).toHaveCount(0);
  expect(Object.keys((await state(page)).links).sort()).toEqual(['s3', 's4', 's5']);
});
