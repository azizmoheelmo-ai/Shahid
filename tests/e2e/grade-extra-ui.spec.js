'use strict';
/* ============================================================
   رصيد المشاركة الزائد (app-57) في متصفح حقيقي — بلا دخول ولا قاعدة بيانات
   ------------------------------------------------------------
   الكود والتنسيق الحقيقيان، والقاعدة وهمية داخل الصفحة. يتحقق مما لا يظهر إلا في DOM حقيقي:
   - + على طالب اكتملت درجته يُظهر «رصيد +1» داخل مستطيله ويرسل tap_period_extra.
   - شاشة الرصيد: قائمة من له رصيد، وصفحة الطالب بنموذج الترحيل وما رُحِّل (بلا تجاوز عرض الجوال).
   SHOT_DIR (اختياري): يحفظ لقطات للمراجعة البصرية.
   ============================================================ */
const { test, expect } = require('@playwright/test');

const shot = async (el, name) => { if(process.env.SHOT_DIR) await el.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }); };

async function boot(page){
  await page.setViewportSize({ width: 400, height: 860 });
  await page.addInitScript(() => localStorage.setItem('shahid_onboarded_v1', '1'));
  await page.route(/supabase\.co/, route => route.abort());
  await page.goto('/');
  await page.waitForFunction(() => typeof openGradeExtra === 'function' && typeof renderCrmParticipation === 'function');
  await page.evaluate(() => {
    currentUser = { id: 'u1' };
    const db = window.__db = {
      classroom_grade_scores: [{ teacher_id: 'u1', column_id: 'P', student_id: 'a', score: 30 }, { teacher_id: 'u1', column_id: 'P', student_id: 'b', score: 19 }],
      classroom_grade_period_scores: [],
      classroom_grade_extra: [{ teacher_id: 'u1', column_id: 'P', student_id: 'a', period: 1, extra: 2 }],
      classroom_grade_extra_moves: []
    };
    window.__rpc = [];
    sb.from = t => { const f = []; const api = { select(){ return api; }, order(){ return api; }, range(){ return api; }, limit(){ return api; },
      eq(c, v){ f.push([c, v]); return api; }, in(c, v){ f.push([c, v]); return api; },
      then(r){ return Promise.resolve({ data: (db[t] || []).filter(x => f.every(([c, v]) => Array.isArray(v) ? v.includes(x[c]) : x[c] === v)), error: null }).then(r); } }; return api; };
    sb.rpc = async (name, args) => { window.__rpc.push({ name, args }); return { data: { score: 30, extra: 3, to: 'extra' }, error: null }; };
    crmStudents = [{ id: 'a', full_name: 'سالم عبدالله بارشيد', section_id: 'S' }, { id: 'b', full_name: 'زياد متعب الزنبقي', section_id: 'S' }];
    crmSections = [{ id: 'S', name: '1', grade_level_id: 'L' }];
    findKindColumn = async () => ({ id: 'P', name: 'المشاركة', max_score: 30 });
    sheetPeriodInfo = () => null;
    crmSheet = { sectionId: 'S', dateIso: '2026-11-30', period: 1, states: {}, token: 1, mode: 'participation' };
    const m = document.getElementById('crmLessonSheetModal'); if(m) m.style.display = 'flex';
  });
}

test('ورقة الحصة: + على المكتملة يُظهر «رصيد» داخل المستطيل ويُحفظ رصيدًا', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    /* الورقة داخل شاشات تحتاج دخولًا: تُنقل حاويتها للصفحة مباشرة (الكود والتنسيق كما هما) */
    const body = document.getElementById('crmLessonSheetBody');
    const host = document.createElement('div'); host.className = 'crm-sheet'; host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:var(--paper);overflow:auto;padding:12px;';
    host.appendChild(body); document.body.appendChild(host);
    return renderCrmParticipation(crmStudentsOfSection('S'));
  });
  const tile = page.locator('#crmPart_a');
  await expect(tile.locator('.crm-part-xbadge')).toHaveText(/رصيد\s*\+2/);
  await tile.locator('.crm-part-plus').click();
  await expect(tile.locator('.crm-part-xbadge')).toHaveText(/رصيد\s*\+3/);
  await expect(tile.locator('.crm-part-val')).toContainText('30');
  expect(await page.evaluate(() => window.__rpc.map(r => r.name))).toEqual(['tap_period_extra']);
  await expect(page.locator('#crmPart_b .crm-part-xbadge')).toHaveCount(0);
  await shot(page.locator('#crmLessonSheetBody'), 'sheet');
});

test('شاشة الرصيد: القائمة وصفحة الطالب ونموذج الترحيل بعرض الجوال', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const g = { sectionId: 'S', year: '1448', semester: 1,
      columns: [{ id: 'P', name: 'المشاركة', max_score: 30 }, { id: 'H', name: 'الواجبات', max_score: 10 }, { id: 'T', name: 'اختبار الفترة', max_score: 20 }],
      rawScores: [{ column_id: 'P', student_id: 'a', score: 30 }, { column_id: 'H', student_id: 'a', score: 7 }, { column_id: 'T', student_id: 'a', score: 18 }],
      extra: { extras: [{ column_id: 'P', student_id: 'a', period: 1, extra: 5 }], moves: [{ id: 'm1', column_id: 'P', student_id: 'a', period: 1, target_column_id: 'H', used: 2, given: 2, created_at: '2026-11-29' }] } };
    g.extra.idx = gradeExtraIndex(g.extra.extras, g.extra.moves, g.columns.map(c => c.id));
    g.scores = extraEffectiveScores(g.columns, g.rawScores, g.extra.moves);
    loadCrmGradeSheet = async () => g;
  });
  await page.evaluate(() => openGradeExtra('S'));
  const box = page.locator('#confirmModal .confirm-box');
  await expect(box).toContainText('سالم عبدالله بارشيد');
  await expect(box).toContainText('رصيد 3');
  await shot(box, 'list');
  await page.locator('#gradeExtraBox .tlx-row').first().click();
  await expect(box).toContainText('الرصيد المتاح');
  await expect(box).toContainText('«الواجبات» +2');
  await page.selectOption('#gxTarget', 'T');
  await page.fill('#gxPoints', '2');
  await expect(page.locator('#gxPreview')).toContainText('18 ← 20 من 20');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
  await shot(box, 'student');
  const moves = page.locator('#gradeExtraBox .tlx-box').last();
  await expect(moves.locator('.tlx-x')).toHaveAttribute('aria-label', /تراجع/);
  await moves.scrollIntoViewIfNeeded();
  await shot(moves, 'moves');
});
