'use strict';
/* ============================================================
   عدّاد تجهيز الرموز والنشر (app-58) في متصفح حقيقي — القاعدة وهمية داخل الصفحة
   - لا يبلغ 100% قبل نجاح آخر حفظ، ولا يتراجع، ثم يُغلق قبل الطباعة.
   - ملف البطاقات يُطبع باسمه وشعبته. - الفشل والخروج يُغلقانه (لا يبقى عالقًا).
   SHOT_DIR (اختياري): لقطات للمراجعة البصرية.
   ============================================================ */
const { test, expect } = require('@playwright/test');

async function boot(page, o = {}){
  await page.setViewportSize({ width: 400, height: 860 });
  await page.addInitScript(() => localStorage.setItem('shahid_onboarded_v1', '1'));
  await page.route(/supabase\.co/, route => route.abort());
  await page.goto('/');
  await page.waitForFunction(() => typeof spCardsAll === 'function' && typeof showPortalHub === 'function');
  await page.evaluate(async o => {
    currentUser = { id: 'u1' };
    const wait = ms => new Promise(r => setTimeout(r, ms));
    window.__saved = 0; window.__log = []; window.__print = [];
    const db = { student_portal_snapshots: [], student_portal_accounts: [] };
    sb.from = t => { let up = null; const q = {};
      ['select', 'order', 'limit', 'range', 'eq', 'in', 'is', 'lt', 'gt', 'gte', 'not', 'neq'].forEach(m => { q[m] = () => q; });
      q.upsert = r => { up = r; return q; };
      q.update = () => q;
      q.then = (a, b) => wait(up ? (o.saveMs || 500) : 60).then(() => {
        if(up && o.failSave) return { data: null, error: { message: 'x' } };
        if(up){ window.__saved += up.length; up.forEach(r => db[t].push({ student_id: r.student_id, published_at: '2026-12-22T10:00:00Z' })); }
        return { data: (db[t] || []).slice(), error: null, count: 0 };
      }).then(a, b);
      return q; };
    sb.rpc = async (name, args) => { await wait(400); return { data: name === 'portal_issue_codes' ? args.p_student_ids.map((id, i) => ({ student_id: id, login_id: 'K7Q2X9M' + (i % 9), code: '123456', expires_at: new Date(Date.now() + 30 * 864e5).toISOString() })) : [], error: null }; };
    crmGradeLevels = [{ id: 'L', name: 'الثاني الثانوي' }]; crmSections = [{ id: 'S', name: '6', grade_level_id: 'L' }];
    crmStudents = Array.from({ length: 32 }, (_, i) => ({ id: 's' + i, full_name: 'طالب ' + i, section_id: 'S' }));
    crmIncidentTypes = [{ id: 'T', problem_name: 'x' }];
    loadCrmGradeSheet = async () => { await wait(300); return { sectionId: 'S', year: '1448', semester: 1, columns: [], scores: [] }; };
    loadSectionHomework = async () => ({ homeworks: [], statusRows: [] });
    window.print = () => window.__print.push({ title: document.title, cards: document.querySelectorAll('#printArea .spc-c').length, open: !document.getElementById('spProg').hidden });
    for(const id of ['authScreen', 'loginView', 'authView']){ const el = document.getElementById(id); if(el) el.style.display = 'none'; }
    const v = document.getElementById('portalView');
    for(let p = v.parentElement; p && p !== document.body; p = p.parentElement) p.style.display = 'block';
    await showPortalHub('S', 'setup');
    const watch = () => { const el = document.getElementById('spgPct'); if(el) window.__log.push([parseInt(el.textContent, 10), window.__saved, document.getElementById('spgTitle').textContent, document.getElementById('spgSub').textContent, document.getElementById('spProg').classList.contains('is-done')]); requestAnimationFrame(watch); };
    watch();
  }, o);
}
const shot = (page, n) => process.env.SHOT_DIR ? page.screenshot({ path: `${process.env.SHOT_DIR}/${n}.png` }) : null;

test('رموز ثم نشر ثم طباعة: العدّاد يتقدّم ولا يسبق الحفظ، والملف باسم الشعبة', async ({ page }) => {
  await boot(page);
  const run = page.evaluate(() => spCardsAll('new'));
  await expect(page.locator('#spProg')).toBeVisible();
  if(process.env.SHOT_DIR){
    await page.waitForTimeout(250); await shot(page, 'codes');
    await expect(page.locator('#spgSub')).toHaveText(/^1\d من 32$/); await shot(page, 'save');
    await expect(page.locator('#spProg')).toHaveClass(/is-done/); await page.waitForTimeout(400); await shot(page, 'done');
  }
  await run;
  await expect(page.locator('#spProg')).toBeHidden();
  const { log, print } = await page.evaluate(() => ({ log: window.__log, print: window.__print }));
  log.forEach(([pct, saved, , sub, done], i) => {
    if(pct === 100 || done) expect(saved).toBe(32);
    const m = /^(\d+) من 32$/.exec(sub); if(m) expect(Number(m[1])).toBeLessThanOrEqual(saved);
    if(i) expect(pct).toBeGreaterThanOrEqual(log[i - 1][0]);
  });
  expect([...new Set(log.map(l => l[2]))]).toEqual(['نجهّز رموز الدخول', 'نجمع درجات الشعبة', 'ننشر صفحات الطلاب', 'اكتمل النشر']);
  expect(log[log.length - 1].slice(0, 5)).toEqual([100, 32, 'اكتمل النشر', '32 من 32', true]);
  expect(new Set(log.map(l => l[0])).size).toBeGreaterThan(10); /* يتحرّك، لا يقفز */
  expect(print).toHaveLength(1);
  expect(print[0].cards).toBe(32); expect(print[0].open).toBe(false);
  expect(print[0].title).toMatch(/^بطاقات-الدخول-.*6.*\d{4}-\d{2}-\d{2}$/);
  expect(print[0].title).not.toMatch(/[\\/:*?"<>|]/);
});

test('فشل الحفظ: لا ✓ ولا 100%، يُغلق العدّاد وتبقى الرموز للطباعة', async ({ page }) => {
  await boot(page, { failSave: true });
  await page.evaluate(() => spCardsAll('new'));
  await expect(page.locator('#spProg')).toBeHidden();
  const { log, print } = await page.evaluate(() => ({ log: window.__log, print: window.__print }));
  expect(Math.max(...log.map(l => l[0]))).toBeLessThan(100);
  expect(print.map(p => p.cards)).toEqual([32]);
});

test('الخروج أثناء النشر: العدّاد لا يبقى عالقًا عند العودة ولا فوق شاشة أخرى', async ({ page }) => {
  await boot(page, { saveMs: 2500 });
  await page.evaluate(() => { window.__run = spPublish(); });
  await expect(page.locator('#spProg')).toBeVisible();
  await page.evaluate(() => phExit());
  await expect(page.locator('#spProg')).toBeHidden();
  const back = await page.evaluate(async () => { await showPortalHub('S', 'setup'); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { hidden: document.getElementById('spProg').hidden, saved: window.__saved }; });
  expect(back.saved).toBeLessThan(32); /* النشر ما زال جاريًا */
  expect(back.hidden).toBe(true);
  await page.evaluate(() => window.__run);
  expect(await page.evaluate(() => window.__saved)).toBe(32); /* النشر نفسه يكتمل */
  await expect(page.locator('#spProg')).toBeHidden();
});

test('نشر وحده وبطاقات لم تُطبع: يبقى العدّاد بخيار الطباعة، و«لاحقًا» تُغلقه، والزر الرئيسي بعدها يطبع', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    const exp = new Date(Date.now() + 29 * 864e5).toISOString();
    const codes = crmStudents.map(s => ({ student_id: s.id, login_id: 'L' + s.id, code: '123456', expires_at: exp }));
    const from = sb.from; sb.from = t => { const q = from(t); if(t === 'student_portal_card_codes'){ q.update = () => q; q.then = (a, b) => Promise.resolve({ data: codes, error: null }).then(a, b); return q; }
      if(t !== 'student_portal_accounts') return q;
      q.then = (a, b) => Promise.resolve({ data: crmStudents.map(s => ({ student_id: s.id, login_id: 'L' + s.id, setup_expires_at: exp })), error: null }).then(a, b); return q; };
    await showPortalHub('S', 'setup');
  });
  await page.locator('#spPublishBtn').click();
  await expect(page.locator('#spgPrint')).toHaveText('طباعة البطاقات (32)');
  await page.waitForTimeout(700); await shot(page, 'ask');
  await page.getByRole('button', { name: 'لاحقًا' }).click();
  await expect(page.locator('#spProg')).toBeHidden();
  expect(await page.evaluate(() => window.__print.length)).toBe(0);
  await expect(page.locator('#spPrintBtn')).toHaveText('طباعة بطاقات الدخول (32)'); await shot(page, 'ready');
  await page.locator('#spPrintBtn').click();
  await expect.poll(() => page.evaluate(() => window.__print.map(p => p.cards))).toEqual([32]);
  await expect(page.locator('.tlx-steps .is-on')).toContainText('دخول الطلاب');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => phSheet('perm')); await shot(page, 'sheet');
  await page.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await expect(page.locator('#spBody .crm-bsheet')).toHaveCount(0);
});
