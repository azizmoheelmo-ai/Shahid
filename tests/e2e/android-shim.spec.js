'use strict';
/* ============================================================
   طبقة تطبيق أندرويد (android-app/android-shim.js) في متصفح حقيقي، بجسر Capacitor بديل
   بالشكل نفسه (window.Capacitor.nativePromise) يسجّل كل استدعاء للجانب الأصلي.
   يتحقق: وصول بايتات الملف المحفوظ كاملة (نقرة برمجية، ورابط غير مُلحق بالصفحة، ونقرة بيد المعلم)،
   والطباعة، والروابط الخارجية، وزر الرجوع (يغلق النافذة ثم يرجع للرئيسية ثم يترك التطبيق للخلفية)،
   وزر Google، ومنع Service Worker، وأن الطبقة لا تفعل شيئًا بلا جسر (الموقع كما هو).
   ============================================================ */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { injectShim } = require('../../android-app/build-www.js');

const SHIM = fs.readFileSync(path.join(__dirname, '../../android-app/android-shim.js'), 'utf8');

/* جسر بديل: يسجّل الاستدعاءات، ويجمع دفعات الملف كما يفعل ShahidNativePlugin */
function fakeBridge(){
  window.__calls = [];
  window.__files = {};
  let n = 0;
  window.Capacitor = {
    isNativePlatform: () => true,
    nativePromise(plugin, method, args){
      window.__calls.push({ plugin, method, args });
      if(plugin !== 'ShahidNative') return Promise.reject(new Error('wrong plugin'));
      if(method === 'begin'){ const id = 'f' + (++n); window.__files[id] = { name: args.name, mime: args.mime, data: '' }; return Promise.resolve({ id }); }
      if(method === 'chunk'){ window.__files[args.id].data += atob(args.data); return Promise.resolve(); }
      if(method === 'finish'){ window.__files[args.id].done = true; return Promise.resolve({ where: 'downloads' }); }
      return Promise.resolve({});
    }
  };
}

const PAGE = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"></head><body>
<div id="toastContainer"></div>
<a id="dl" href="#">dl</a>
<div id="appView" style="display:block">
  <div id="homeView" style="display:none">home</div>
  <div id="listView" style="display:block">list</div>
  <div id="formView" style="display:none">form</div>
</div>
<div id="m1" class="confirm-overlay" style="display:flex;position:fixed;inset:0" role="dialog" aria-modal="true">
  <div><p>سؤال</p><button id="ok">تأكيد</button><button id="no" onclick="document.getElementById('m1').style.display='none'">إلغاء</button></div>
</div>
<button class="google-signin-btn" onclick="window.__google = true">Google</button>
<script>
  window.__toasts = [];
  function showToast(m, t){ window.__toasts.push([m, t]); }
  function showHome(){ document.getElementById('listView').style.display = 'none'; document.getElementById('formView').style.display = 'none'; document.getElementById('homeView').style.display = 'block'; }
  let formDirty = false;
</script>
</body></html>`;

async function open(page, { bridge = true } = {}){
  if(bridge) await page.addInitScript(fakeBridge);
  await page.route('**/android-shim-test.html', r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: injectShim(PAGE) }));
  await page.route('**/android-shim.js', r => r.fulfill({ contentType: 'text/javascript', body: SHIM }));
  await page.goto('/android-shim-test.html');
}

test('الحفظ: بايتات الملف تصل كاملة للجانب الأصلي (نقرة برمجية، ورابط غير مُلحق، ونقرة بيد المعلم)', async ({ page }) => {
  await open(page);
  const res = await page.evaluate(async () => {
    /* ملف أكبر من دفعة واحدة (786432 بايت) بكل قيم البايت */
    const big = new Uint8Array(2 * 786432 + 1234); for(let i = 0; i < big.length; i++) big[i] = (i * 7) & 255;
    const u1 = URL.createObjectURL(new Blob([big], { type: 'application/pdf' }));
    const a = document.getElementById('dl'); a.href = u1; a.download = 'شاهد.pdf'; a.click(); URL.revokeObjectURL(u1); /* إلغاء فوري كما يفعل التطبيق */

    const u2 = URL.createObjectURL(new Blob(['abc'], { type: 'text/plain' }));
    const b = document.createElement('a'); b.href = u2; b.download = 'detached.txt';
    b.dispatchEvent(new MouseEvent('click')); /* FileSaver/jsPDF */

    const c = document.createElement('a'); c.href = 'data:text/plain;base64,' + btoa('hi'); c.download = 'tap.txt'; c.textContent = 'x';
    document.body.appendChild(c); c.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    await new Promise(r => setTimeout(r, 500));
    const files = Object.values(window.__files);
    const f1 = files.find(f => f.name === 'شاهد.pdf');
    let same = f1 && f1.data.length === big.length;
    if(same) for(let i = 0; i < big.length; i++) if((f1.data.charCodeAt(i) & 255) !== big[i]){ same = false; break; }
    return { same, mime: f1 && f1.mime, done: files.map(f => f.name + ':' + !!f.done).sort(), detached: (files.find(f => f.name === 'detached.txt') || {}).data, tap: (files.find(f => f.name === 'tap.txt') || {}).data, toasts: window.__toasts.length, url: location.href };
  });
  expect(res.same).toBe(true);
  expect(res.mime).toBe('application/pdf');
  expect(res.done).toEqual(['detached.txt:true', 'tap.txt:true', 'شاهد.pdf:true']);
  expect(res.detached).toBe('abc');
  expect(res.tap).toBe('hi');
  expect(res.toasts).toBe(3); /* «حُفظ الملف في التنزيلات» لكل ملف */
  expect(res.url).toMatch(/android-shim-test\.html$/); /* لم يتنقّل */
});

test('الطباعة والروابط الخارجية تذهب للجانب الأصلي', async ({ page }) => {
  await open(page);
  const calls = await page.evaluate(async () => {
    window.print();
    const w = window.open('https://wa.me/966500000000?text=x', '_blank', 'noopener');
    const a = document.createElement('a'); a.href = 'https://shahid-classroom.vercel.app/p/abc'; a.target = '_blank'; a.click();
    await new Promise(r => setTimeout(r, 100));
    return { w, calls: window.__calls.filter(c => c.method === 'print' || c.method === 'openExternal').map(c => c.method + ':' + (c.args.url || '')) };
  });
  expect(calls.w).toBe(null);
  expect(calls.calls).toEqual(['print:', 'openExternal:https://wa.me/966500000000?text=x', 'openExternal:https://shahid-classroom.vercel.app/p/abc']);
});

test('زر الرجوع: يغلق النافذة المفتوحة، ثم يرجع للرئيسية، ثم يترك التطبيق للخلفية', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => window.__shBack())).toBe(true);
  await expect(page.locator('#m1')).toBeHidden();             /* «إلغاء» لا «تأكيد» */
  expect(await page.evaluate(() => window.__shBack())).toBe(true);
  await expect(page.locator('#homeView')).toBeVisible();
  expect(await page.evaluate(() => window.__shBack())).toBe(false);
});

test('زر الرجوع لا يغادر نموذج شاهد فيه كتابة لم تُحفظ', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    document.getElementById('m1').style.display = 'none';
    document.getElementById('listView').style.display = 'none';
    document.getElementById('formView').style.display = 'block';
    formDirty = true;
    return { back: window.__shBack(), form: document.getElementById('formView').style.display, toast: window.__toasts.length };
  });
  expect(r).toEqual({ back: true, form: 'block', toast: 1 });
});

test('زر Google يُظهر شرحًا ولا يبدأ الدخول، وService Worker لا يُسجَّل', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { document.getElementById('m1').style.display = 'none'; });
  await page.click('.google-signin-btn');
  const r = await page.evaluate(async () => {
    let sw = 'registered';
    try{ await navigator.serviceWorker.register('./sw.js'); } catch(e){ sw = 'refused'; }
    return { google: !!window.__google, toast: (window.__toasts[0] || [''])[0], sw };
  });
  expect(r.google).toBe(false);
  expect(r.toast).toContain('Google');
  expect(r.sw).toBe('refused');
});

for(const trial of [true, false]){
  test('زر مدرستي في قائمة الحساب: ' + (trial ? 'يظهر في التطبيق ويفتح الشاشة باسم صاحب الحساب' : 'لا يظهر إن لم يدعمه الجانب الأصلي'), async ({ page }) => {
    await page.addInitScript(fakeBridge);
    await page.addInitScript(t => {
      const p0 = window.Capacitor.nativePromise;
      window.Capacitor.nativePromise = (pl, m, a) => { const r = p0(pl, m, a); return m === 'madrasatiStatus' ? Promise.resolve({ available: t }) : r; };
    }, trial);
    await page.route('https://trial.test/', r => r.fulfill({ contentType: 'text/html', body:
      '<!DOCTYPE html><meta charset="utf-8"><script>' + SHIM + '</script><div id="acctMenu"><button onclick="showSettings()">الإعدادات</button></div><script>let currentUser = { id: "T" };</script>' }));
    await page.goto('https://trial.test/');
    await expect.poll(() => page.evaluate(() => window.__calls.some(c => c.method === 'madrasatiStatus'))).toBe(true);
    const b = page.locator('#madrasatiMenuBtn');
    if(!trial){ await page.waitForTimeout(200); await expect(b).toHaveCount(0); return; }
    await b.click();
    expect(await page.evaluate(() => window.__calls.filter(c => c.method === 'madrasatiOpen').map(c => c.args))).toEqual([{ user: 'T' }]);
  });
}

test('«نقل إلى مدرستي» في ورقة الحضور: بعد الحفظ فقط، ويرسل حالات الورقة، وتغيّر الحضور يُرجعه «لم يُنقل»', async ({ page }) => {
  await page.addInitScript(fakeBridge);
  await page.addInitScript(() => {
    const p0 = window.Capacitor.nativePromise;
    window.Capacitor.nativePromise = (pl, m, a) => { const r = p0(pl, m, a);
      return m === 'madrasatiStatus' ? Promise.resolve({ available: true }) : m === 'madrasatiState' ? Promise.resolve({ state: window.__st || null }) : r; };
  });
  await page.route('https://trial.test/', r => r.fulfill({ contentType: 'text/html', body: `<!DOCTYPE html><meta charset="utf-8"><script>${SHIM}</script>
    <div id="acctMenu"><button onclick="showSettings()">الإعدادات</button></div><div id="toastContainer"></div><div id="body"></div><script>
    window.__toasts = []; function showToast(m){ window.__toasts.push(m); }
    let currentUser = { id: 'T' }, crmSheet = { sectionId: 'x', dateIso: '2026-12-22', period: 3, lessonId: null, dirty: false, states: { a: 'present', b: 'late' } };
    const crmGradeLevels = [{ id: 'g', name: 'ثاني ثانوي' }];
    function crmSectionById(){ return { id: 'x', name: '1', grade_level_id: 'g' }; }
    function crmSectionLabel(){ return 'ثاني ثانوي — الشعبة 1'; }
    let crmTimetableSlots = []; const SL = (weekday, period) => ({ section_id: 'x', weekday, period });
    async function loadCrmTimetable(){ crmTimetableSlots = [SL(2, 3), SL(3, 5)]; }
    window.__lessons = [{ period: 3 }]; window.__eq = {};
    const sb = { from: () => ({ select: () => { const q = { eq: (k, v) => { window.__eq[k] = v; return q; }, then: f => f({ data: window.__lessons, error: window.__err || null }) }; return q; } }) };
    function crmStudentsOfSection(){ return [{ id: 'a', full_name: 'أ وهمي' }, { id: 'b', full_name: 'ب وهمي' }]; }
    function renderCrmLessonSheet(){ document.getElementById('body').innerHTML = '<div><button id="crmSheetSaveBtn">حفظ</button></div>'; }
    </script>` }));
  await page.goto('https://trial.test/');
  await expect(page.locator('#madrasatiMenuBtn')).toHaveCount(1);
  const draw = () => page.evaluate(() => renderCrmLessonSheet());
  await draw(); await expect(page.locator('#madrasatiSendBtn')).toHaveCount(0);          /* لم يُحفظ في شاهد بعد */
  await page.evaluate(() => { crmSheet.lessonId = 'L1'; }); await draw();
  await expect(page.locator('#madrasatiSendState')).toHaveText('لم يُنقل');
  await page.evaluate(() => { crmSheet.dirty = true; }); await page.click('#madrasatiSendBtn');
  const jobs = () => page.evaluate(() => window.__calls.filter(c => c.method === 'madrasatiOpen').map(c => c.args.job));
  expect(await jobs()).toEqual([]);
  await page.evaluate(() => { crmSheet.dirty = false; }); await page.click('#madrasatiSendBtn');
  await expect.poll(async () => (await jobs()).length).toBe(1);
  const [j] = await jobs();
  /* حصة واحدة للفصل ذلك اليوم. حصة ثانية مسجلة أو في الجدول، أو تعذّر الفحص = يُسأل المعلم */
  expect(j.once).toBe(true); expect(await page.evaluate(() => window.__eq)).toEqual({ teacher_id: 'T', section_id: 'x', lesson_date: '2026-12-22' });
  const again = async f => { const n = (await jobs()).length; await page.evaluate(f); await page.click('#madrasatiSendBtn'); await expect.poll(async () => (await jobs()).length).toBe(n + 1); return (await jobs()).at(-1).once; };
  expect(await again(() => { window.__lessons = [{ period: 3 }, { period: 6 }]; })).toBe(false);
  expect(await again(() => { window.__lessons = [{ period: 3 }]; window.__err = { message: 'x' }; })).toBe(false);
  expect(await again(() => { window.__err = null; crmTimetableSlots.push(SL(2, 6)); })).toBe(false);
  expect(await page.evaluate(() => window.__calls.filter(c => c.method === 'madrasatiOpen').at(-1).args.user)).toBe('T');
  expect(j).toMatchObject({ lessonId: 'L1', dateIso: '2026-12-22', period: 3, grade: 'ثاني ثانوي', section: '1',
    students: [{ id: 'a', name: 'أ وهمي', status: 'present' }, { id: 'b', name: 'ب وهمي', status: 'late' }] });
  await page.evaluate(sig => { window.__st = JSON.stringify({ phase: 'saved', sig, left: 1 }); }, j.sig); await draw();
  await expect(page.locator('#madrasatiSendState')).toHaveText('تم الحفظ، وبقي 1 يحتاج انتباهك');
  await page.evaluate(() => { crmSheet.states.b = 'absent'; }); await draw();
  await expect(page.locator('#madrasatiSendState')).toContainText('لم يُنقل');
});

test('اعتماد أسماء مدرستي: بتأكيد واحد، الاسم فقط، ولطلاب المعلم فقط، والرفض لا يُسأل عنه ثانية', async ({ page }) => {
  await page.addInitScript(fakeBridge);
  await page.addInitScript(() => {
    const p0 = window.Capacitor.nativePromise;
    window.Capacitor.nativePromise = (pl, m, a) => { const r = p0(pl, m, a);
      if(m === 'madrasatiNames'){ const names = window.__names || null; window.__names = null; return Promise.resolve({ names }); }
      return m === 'madrasatiStatus' ? Promise.resolve({ available: true }) : m === 'madrasatiState' ? Promise.resolve({ state: null }) : r; };
  });
  await page.route('https://trial.test/', r => r.fulfill({ contentType: 'text/html', body: `<!DOCTYPE html><meta charset="utf-8"><script>${SHIM}</script>
    <div id="acctMenu"><button onclick="showSettings()">الإعدادات</button></div><div id="body"></div><script>
    window.__toasts = []; function showToast(m){ window.__toasts.push(m); }
    window.__asked = []; window.__answer = false; async function showConfirm(m){ window.__asked.push(m); return window.__answer; }
    let currentUser = { id: 'T' }, crmSheet = null;
    const db = { a: 'أحمد الوهمي', b: 'بدر التجريبي', c: 'سعد وهمي' }; window.__db = db; window.__w = [];
    let crmStudents = [];
    async function loadCrmStudents(){ crmStudents = Object.keys(db).map(id => ({ id, full_name: db[id] })); }
    loadCrmStudents();
    const sb = { from: t => ({ update: v => { const w = { t, v, eq: {} }; const q = { eq: (k, x) => { w.eq[k] = x; return q; },
      select: async () => { window.__w.push(w); const hit = db[w.eq.id] === w.eq.full_name; if(hit) db[w.eq.id] = v.full_name; return { data: hit ? [{ id: w.eq.id }] : [], error: null }; } }; return q; } }) };
    function renderCrmLessonSheet(){}
    </script>` }));
  await page.goto('https://trial.test/');
  await expect(page.locator('#madrasatiMenuBtn')).toHaveCount(1);
  const back = async (answer) => { await page.evaluate(a => { window.__answer = a;
    window.__names = JSON.stringify({ a: 'احمد سالم الوهمي', b: 'بدر علي التجريبي', c: 'سعد وهمي', z: 'ليس من طلابي' });
    document.dispatchEvent(new Event('visibilitychange')); }, answer); await page.waitForTimeout(150); };
  await back(false);
  expect(await page.evaluate(() => [window.__asked.length, window.__w.length])).toEqual([1, 0]);
  expect(await page.evaluate(() => window.__asked[0])).toContain('عدد الأسماء: 2');
  await back(true);
  expect(await page.evaluate(() => [window.__asked.length, window.__w.length])).toEqual([1, 0]);
  await page.evaluate(() => { localStorage.clear(); window.__db.b = 'اسم عُدّل من جهاز آخر'; });
  await back(true);
  expect(await page.evaluate(() => window.__db)).toEqual({ a: 'احمد سالم الوهمي', b: 'اسم عُدّل من جهاز آخر', c: 'سعد وهمي' });
  expect(await page.evaluate(() => window.__w)).toEqual([
    { t: 'classroom_students', v: { full_name: 'احمد سالم الوهمي' }, eq: { teacher_id: 'T', id: 'a', full_name: 'أحمد الوهمي' } },
    { t: 'classroom_students', v: { full_name: 'بدر علي التجريبي' }, eq: { teacher_id: 'T', id: 'b', full_name: 'بدر التجريبي' } }]);
  expect(await page.evaluate(() => window.__toasts.at(-1))).toContain('اعتُمد 1 من 2');
});

test('بلا جسر Capacitor (الموقع في المتصفح): الطبقة لا تغيّر شيئًا', async ({ page }) => {
  await open(page, { bridge: false });
  await page.evaluate(() => { document.getElementById('m1').style.display = 'none'; });
  await page.click('.google-signin-btn');
  const r = await page.evaluate(() => ({ google: !!window.__google, back: typeof window.__shBack, click: HTMLAnchorElement.prototype.click.toString().includes('native code') }));
  expect(r).toEqual({ google: true, back: 'undefined', click: true });
});

test('التطبيق الحقيقي مع الطبقة: لا Service Worker ولا زر «تثبيت»، والرجوع في شاشة الدخول يترك التطبيق للخلفية', async ({ page }) => {
  await page.addInitScript(fakeBridge);
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  await page.route(/\/index\.html$/, r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: injectShim(html) }));
  await page.route('**/android-shim.js', r => r.fulfill({ contentType: 'text/javascript', body: SHIM }));
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/index.html');
  await expect(page.locator('#authView')).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(500);
  const r = await page.evaluate(async () => ({
    sw: navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations()).length : 0,
    install: (() => { const b = document.getElementById('installAppBtn'); return b ? getComputedStyle(b).display : 'none'; })(),
    back: window.__shBack(),
    bars: window.__calls.some(c => c.method === 'bars')
  }));
  expect(r).toEqual({ sw: 0, install: 'none', back: false, bars: true });
  expect(errors).toEqual([]);
});

/* ============================================================
   جلسة الدخول تبقى رغم ضياع localStorage (2026-12-02: «كل مرة يطلب تسجيل دخول»).
   WebView يكتب localStorage على القرص متأخرًا، فإن أغلق أندرويد التطبيق قبلها ضاع رمز الجلسة المجدَّد.
   هنا: دخول حقيقي (حساب staging) بجسر بديل ذاكرته الأصلية خارج الصفحة (تبقى بعد إعادة التحميل)،
   ثم محو جلسة localStorage وإعادة الفتح ← يجب أن يفتح مسجَّل الدخول، والخروج يمحو الأصلية أيضًا.
   ============================================================ */
const STAGING_EMAIL = 'staging-test@shahid.test';
const STAGING_PASSWORD = 'ShahidStaging#2026';

test('الجلسة محفوظة في ذاكرة أندرويد: ضياع localStorage لا يُخرج المعلم، والخروج يمحوها', async ({ page }) => {
  const native = new Map();
  await page.exposeBinding('__nativeAuth', (src, op, key, value) => {
    if(!/^sb-[a-z0-9]{1,40}-auth-token(-code-verifier)?$/.test(key)) throw new Error('key not allowed');
    if(op === 'get') return native.has(key) ? native.get(key) : null;
    if(op === 'set') native.set(key, value); else native.delete(key);
    return null;
  });
  await page.addInitScript(() => {
    localStorage.setItem('shahid_onboarded_v1', '1');
    window.__calls = [];
    window.Capacitor = {
      isNativePlatform: () => true,
      nativePromise(plugin, method, args){
        window.__calls.push(method);
        if(method === 'authGet') return window.__nativeAuth('get', args.key).then(v => ({ value: v }));
        if(method === 'authSet') return window.__nativeAuth('set', args.key, args.value).then(() => ({}));
        if(method === 'authRemove') return window.__nativeAuth('remove', args.key).then(() => ({}));
        return Promise.resolve({});
      }
    };
  });
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  await page.route(/\/(index\.html)?$/, r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: injectShim(html) }));
  await page.route('**/android-shim.js', r => r.fulfill({ contentType: 'text/javascript', body: SHIM }));

  await page.goto('/index.html');
  await page.fill('#authEmail', STAGING_EMAIL);
  await page.fill('#authPassword', STAGING_PASSWORD);
  await page.click('#authSubmitBtn');
  await expect(page.locator('#appView')).toBeVisible({ timeout: 15000 });
  const key = [...native.keys()].find(k => /-auth-token$/.test(k));
  expect(key, 'الجلسة كُتبت في الذاكرة الأصلية').toBeTruthy();

  /* ما يحدث على الجوال: آخر ما كُتب في localStorage لم يصل القرص */
  await page.evaluate(() => { for(const k of Object.keys(localStorage)) if(/^sb-/.test(k)) localStorage.removeItem(k); });
  await page.reload();
  await expect(page.locator('#appView')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#authView')).toBeHidden();
  expect(await page.evaluate(k => !!localStorage.getItem(k), key), 'localStorage يُستعاد من الأصلية').toBe(true);

  await page.evaluate(() => handleLogout());
  await expect(page.locator('#authView')).toBeVisible();
  await expect.poll(() => [...native.keys()].filter(k => /-auth-token$/.test(k)).length).toBe(0);
});

/* ============================================================
   الدخول بالبصمة بعد تسجيل الخروج (2026-12-03). جسر بديل يحاكي BioLogin: bioSave يحفظ، bioUnlock يرجع المحفوظ
   (= بصمة ناجحة) أو خطأ نحدده. دخول حقيقي بحساب staging:
   الدخول بكلمة المرور ← سؤال «تفعيل» ← حفظ؛ الخروج ← زر البصمة بالبريد؛ النقر ← دخول؛ وإعادة فتح التطبيق
   على شاشة الدخول ← تُطلب البصمة تلقائيًا؛ وكلمة مرور محفوظة لم تعد صحيحة ← تُمحى ولا يدخل.
   ============================================================ */
async function openBio(page, { saved = null, unlockError = null } = {}){
  const st = { saved, unlockError, calls: [] };
  await page.exposeBinding('__bio', (src, method, args) => {
    st.calls.push(method);
    if(method === 'bioStatus') return { available: true, email: st.saved ? st.saved.email : null };
    if(method === 'bioSave'){ st.saved = { email: args.email, password: args.password }; return {}; }
    if(method === 'bioClear'){ st.saved = null; return {}; }
    if(method === 'bioUnlock'){
      if(st.unlockError) return { __err: st.unlockError };
      return st.saved ? { email: st.saved.email, password: st.saved.password } : { __err: 'no_login' };
    }
    return {};
  });
  await page.addInitScript(() => {
    localStorage.setItem('shahid_onboarded_v1', '1');
    window.__toasts = [];
    window.Capacitor = {
      isNativePlatform: () => true,
      nativePromise(plugin, method, args){
        if(/^bio/.test(method)) return window.__bio(method, args || {}).then(r => {
          if(r && r.__err){ const e = new Error(r.__err); e.code = r.__err; throw e; }
          return r;
        });
        return Promise.resolve({});
      }
    };
  });
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  await page.route(/\/(index\.html)?$/, r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: injectShim(html) }));
  await page.route('**/android-shim.js', r => r.fulfill({ contentType: 'text/javascript', body: SHIM }));
  await page.goto('/index.html');
  return st;
}

test('البصمة: الدخول بكلمة المرور يعرض التفعيل، وبعد الخروج زر البصمة يُدخل بلا كتابة', async ({ page }) => {
  const st = await openBio(page);
  await expect(page.locator('#authView')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#bioLoginBtn')).toBeHidden();   // لا تفعيل بعد
  await page.fill('#authEmail', STAGING_EMAIL);
  await page.fill('#authPassword', STAGING_PASSWORD);
  await page.click('#authSubmitBtn');
  await expect(page.locator('#appView')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#confirmOkBtn')).toHaveText('تفعيل', { timeout: 40000 });
  await page.click('#confirmOkBtn');
  await expect.poll(() => st.saved && st.saved.email).toBe(STAGING_EMAIL);
  expect(st.saved.password).toBe(STAGING_PASSWORD);
  await expect(page.locator('#confirmOkBtn')).toHaveText('تأكيد');   // الزر رجع لشكله لبقية التطبيق

  await page.evaluate(() => handleLogout());
  await expect(page.locator('#bioLoginBtn')).toBeVisible();
  await expect(page.locator('#bioLoginBtn')).toContainText(STAGING_EMAIL);
  await page.click('#bioLoginBtn');
  await expect(page.locator('#appView')).toBeVisible({ timeout: 15000 });
  expect(await page.inputValue('#authPassword')).toBe('');   // لا تبقى كلمة المرور في الحقل
  await page.waitForTimeout(2000);
  await expect(page.locator('#confirmOkBtn')).toBeHidden();   // لا يُسأل عن التفعيل بعد الدخول بالبصمة
});

test('البصمة: فتح التطبيق على شاشة الدخول يطلبها تلقائيًا، وكلمة المرور المحفوظة الخاطئة تُمحى', async ({ page }) => {
  const st = await openBio(page, { saved: { email: STAGING_EMAIL, password: 'old-wrong-password' } });
  await expect.poll(() => st.calls.includes('bioUnlock'), { timeout: 20000 }).toBe(true);
  await expect.poll(() => st.saved, { timeout: 15000 }).toBe(null);
  await expect(page.locator('#authView')).toBeVisible();
  await expect(page.locator('#bioLoginBtn')).toBeHidden();
  expect(await page.inputValue('#authPassword')).toBe('');
});

test('البصمة: إلغاء النافذة لا يُظهر خطأ، وبصمة جديدة في الجوال توقفها برسالة', async ({ page }) => {
  const st = await openBio(page, { saved: { email: STAGING_EMAIL, password: STAGING_PASSWORD }, unlockError: 'cancelled' });
  await expect.poll(() => st.calls.includes('bioUnlock'), { timeout: 20000 }).toBe(true);
  await page.waitForTimeout(500);
  await expect(page.locator('#authView')).toBeVisible();
  await expect(page.locator('#bioLoginBtn')).toBeVisible();
  expect(await page.locator('#toastContainer').innerText()).not.toMatch(/البصمة/);
  st.unlockError = 'invalidated'; st.saved = null;   // BioLogin يمحو عند الإبطال
  await page.click('#bioLoginBtn');
  await expect(page.locator('#toastContainer')).toContainText('بصمة جديدة');
  await expect(page.locator('#bioLoginBtn')).toBeHidden();
});
