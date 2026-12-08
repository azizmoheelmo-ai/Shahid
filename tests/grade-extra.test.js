'use strict';
/* ============================================================
   رصيد المشاركة الزائد وترحيله (app-57، 3.99)
   ------------------------------------------------------------
   باتفاق مع المعلم:
   - اكتملت درجة المشاركة ثم شارك الطالب (+): تُحفظ الزيادة رصيدًا له في الفترة نفسها، و− تُنقص الرصيد أولًا.
   - الترحيل لأي بند في الكشف، بقيمة نقطة يختارها المعلم، ومن أي فترة.
   - البند لا يتجاوز درجته العظمى: ما لا يتسع له يبقى في الرصيد.
   - يدويًا أو تلقائيًا (البنود الأقل نسبة أولًا؛ لا يملأ بندًا لم يُرصد)، وكل ترحيل يُتراجع عنه.
   - يظهر في الكشف («↑ +n رصيد») وفي تقرير الطالب التحليلي.
   والحمايات: فلترة teacher_id، التهريب، القفل، الذرّية في القاعدة، السلة، النسخ الاحتياطي، تعطيل الحساب.
   ============================================================ */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp, runInAppContext } = require('./load-app');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const J = x => JSON.parse(JSON.stringify(x));
const get = (app, e) => runInAppContext(app, e);

/* ============ الحساب ============ */
test('فهرس الرصيد: المتاح = الزيادة − ما رُحِّل لكل (عمود، فترة)، والمصادر بترتيب الصرف (العمود ثم الفترة الأقدم)', () => {
  const app = loadApp({});
  const extras = [
    { column_id: 'P', student_id: 'a', period: 2, extra: 2 },
    { column_id: 'P', student_id: 'a', period: 1, extra: 3 },
    { column_id: 'K', student_id: 'a', period: 1, extra: 1 },
    { column_id: 'P', student_id: 'b', period: 1, extra: 1 }];
  const moves = [{ id: 'm1', column_id: 'P', student_id: 'a', period: 1, target_column_id: 'H', used: 2, given: 1, created_at: '2026-11-02' }];
  const idx = app.gradeExtraIndex(extras, moves, ['P', 'K', 'H']);
  const a = J(idx.get('a'));
  assert.equal(a.extra, 6);
  assert.equal(a.used, 2);
  assert.equal(a.avail, 4);
  assert.deepEqual(a.sources.map(s => [s.column_id, s.period, s.avail]), [['P', 1, 1], ['P', 2, 2], ['K', 1, 1]]);
  assert.equal(a.moves.length, 1);
  assert.equal(J(idx.get('b')).avail, 1);
  assert.equal(idx.get('z'), undefined);
});

test('الدرجة الفعلية بعد الترحيل: فوق درجة البند بسقفه، والفارغ = المرحَّل وحده، وغير المتأثر كما هو، والبند المخفي لا يُحسب', () => {
  const app = loadApp({});
  const cols = [{ id: 'H', max_score: 10 }, { id: 'T', max_score: 20 }, { id: 'E', max_score: 5 }];
  const scores = [
    { column_id: 'H', student_id: 'a', score: 8 },
    { column_id: 'T', student_id: 'a', score: 19, imp: { add: 1 } },
    { column_id: 'H', student_id: 'b', score: 6 }];
  const moves = [
    { target_column_id: 'H', student_id: 'a', given: 1 }, { target_column_id: 'H', student_id: 'a', given: 3 },
    { target_column_id: 'T', student_id: 'a', given: 0.5 },
    { target_column_id: 'E', student_id: 'a', given: 2 },
    { target_column_id: 'HIDDEN', student_id: 'b', given: 4 }];
  const out = J(app.extraEffectiveScores(cols, scores, moves));
  const of = (c, s) => out.find(r => r.column_id === c && r.student_id === s);
  assert.equal(of('H', 'a').score, 10, '8 + 4 بسقف 10');
  assert.deepEqual(of('H', 'a').xfer, { given: 4, add: 2, orig: 8, empty: false });
  assert.equal(of('T', 'a').score, 19.5);
  assert.deepEqual(of('T', 'a').imp, { add: 1 }, 'علامة التحسين تبقى');
  assert.equal(of('E', 'a').score, 2, 'لم يُرصد: المرحَّل وحده');
  assert.equal(of('E', 'a').xfer.empty, true);
  assert.equal(of('H', 'b').score, 6, 'غير المتأثر كما هو');
  assert.equal(of('H', 'b').xfer, undefined);
  assert.equal(out.length, 4);
  assert.equal(scores[0].score, 8, 'الخام لا يُعدَّل');
  assert.equal(app.extraEffectiveScores(cols, scores, []), scores, 'بلا ترحيل: الصفوف نفسها');
});

test('خطة الترحيل: نقاط صحيحة بقيمة النقطة، لا تتجاوز متسع البند، وتصرف من المصادر بالترتيب، وتحترم عدد النقاط المطلوب', () => {
  const app = loadApp({});
  const src = [{ column_id: 'P', period: 1, avail: 2 }, { column_id: 'P', period: 2, avail: 5 }];
  /* متسع 3 بقيمة 1: 3 نقاط (2 من الأولى + 1 من الثانية) */
  assert.deepEqual(J(app.planExtraMoves(src, [{ id: 'H', room: 3 }], 1)), [
    { column_id: 'P', period: 1, target_column_id: 'H', used: 2, given: 2 },
    { column_id: 'P', period: 2, target_column_id: 'H', used: 1, given: 1 }]);
  /* قيمة النقطة 0.5 ومتسع 1.4: نقطتان فقط (1) — والكسر الباقي لا يُصرف له */
  assert.deepEqual(J(app.planExtraMoves(src, [{ id: 'H', room: 1.4 }], 0.5)).map(m => [m.used, m.given]), [[2, 1]]);
  /* قيمة النقطة أكبر من المتسع: لا ترحيل (الرصيد يبقى) */
  assert.deepEqual(J(app.planExtraMoves(src, [{ id: 'H', room: 0.5 }], 1)), []);
  /* عدد النقاط المطلوب 1 */
  assert.deepEqual(J(app.planExtraMoves(src, [{ id: 'H', room: 9 }], 1, 1)).map(m => m.used), [1]);
  /* بندان: الأول يأخذ ما يتسع له ثم الثاني */
  assert.deepEqual(J(app.planExtraMoves(src, [{ id: 'A', room: 1 }, { id: 'B', room: 10 }], 1)).map(m => [m.target_column_id, m.period, m.used]),
    [['A', 1, 1], ['B', 1, 1], ['B', 2, 5]]);
  assert.deepEqual(J(app.planExtraMoves(src, [{ id: 'H', room: 3 }], 0)), [], 'قيمة غير صالحة');
});

test('التوزيع التلقائي: البنود المرصودة فقط، فيها متسع، الأقل نسبة أولًا، ومن المختارة', () => {
  const app = loadApp({});
  const cols = [{ id: 'A', max_score: 10 }, { id: 'B', max_score: 20 }, { id: 'C', max_score: 10 }, { id: 'D', max_score: 10 }];
  const scores = [{ column_id: 'A', student_id: 's', score: 9 }, { column_id: 'B', student_id: 's', score: 10 }, { column_id: 'C', student_id: 's', score: 10 }];
  assert.deepEqual(J(app.extraAutoTargets(cols, scores, 's', null)).map(t => [t.id, t.room]), [['B', 10], ['A', 1]], 'D لم يُرصد لا يُملأ، وC مكتمل');
  assert.deepEqual(J(app.extraAutoTargets(cols, scores, 's', new Set(['A']))).map(t => t.id), ['A']);
});

test('قيمة النقطة وعدد النقاط: أرقام عربية، وحدود', () => {
  const app = loadApp({});
  assert.equal(app.parseExtraRate('٠٫٥').value, 0.5);
  assert.equal(app.parseExtraRate('1').value, 1);
  assert.ok(app.parseExtraRate('0').error);
  assert.ok(app.parseExtraRate('41').error);
  assert.ok(app.parseExtraRate('abc').error);
  assert.equal(app.parseExtraPoints('٣').value, 3);
  assert.ok(app.parseExtraPoints('1.5').error);
  assert.ok(app.parseExtraPoints('0').error);
});

/* ============ ورقة الحصة ============ */
function sheet(opts){
  opts = opts || {};
  const log = [];
  const client = {
    from(){ const a = { select: () => a, eq: () => a, in: () => a, order: () => a, limit: () => a, upsert: () => a,
      then: (r) => Promise.resolve({ data: [], error: null }).then(r) }; return a; },
    rpc(name, args){
      log.push({ name, args });
      if(opts.error) return Promise.resolve({ data: null, error: opts.error });
      return Promise.resolve({ data: opts.reply ? opts.reply(name, args) : 0, error: null });
    },
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) }, storage: { from: () => ({}) }
  };
  const app = loadApp({ supabaseClient: client, currentUser: { id: 'u1' } });
  runInAppContext(app, `
    window.__toasts = []; showToast = (m, k) => window.__toasts.push(k + ':' + m);
    window.__tiles = {};
    const _g = document.getElementById;
    document.getElementById = id => {
      if(id.indexOf('crmPart_') !== 0) return _g(id);
      if(!window.__tiles[id]){
        const val = { innerHTML: '' }, chip = { innerHTML: '' }, xtra = { innerHTML: '' }, cls = new Set();
        window.__tiles[id] = { val, chip, xtra, classList: { toggle: (c, on) => on ? cls.add(c) : cls.delete(c), contains: c => cls.has(c) },
          querySelector: q => q === '.crm-part-val' ? val : q === '.crm-part-chip' ? chip : q === '.crm-part-xtra' ? xtra : null };
      }
      return window.__tiles[id];
    };
    crmSheet = { sectionId: 'S', dateIso: '2026-10-20', period: 1, states: {}, token: 1, mode: 'participation',
      part: { column: { id: 'C', name: 'مشاركة', max_score: 10 }, scores: new Map(${JSON.stringify(opts.scores || [['a', 10]])}),
        extra: ${opts.noExtra ? 'null' : `new Map(${JSON.stringify(opts.extra || [])})`},
        today: {}, undo: [], queue: new Map(), toolId: null, full: false, step: 1, period: 2 } };`);
  return { app, log };
}
const settle = app => get(app, 'Promise.all([...crmSheet.part.queue.values()])');
const xtra = (app, id) => get(app, `window.__tiles['crmPart_${id}'] ? window.__tiles['crmPart_${id}'].xtra.innerHTML : ''`);

test('ورقة الحصة: + لمن اكتملت درجته يُحفظ رصيدًا (tap_period_extra بفترة الورقة)، ويظهر «رصيد +1»، و«ما تغيّر اليوم» +1', async () => {
  const { app, log } = sheet({ reply: () => ({ score: 10, extra: 1, to: 'extra' }) });
  app.tapCrmParticipation('a', 1);
  assert.equal(get(app, 'crmSheet.part.extra.get("a")'), 1, 'عرض فوري');
  assert.equal(get(app, 'crmSheet.part.scores.get("a")'), 10, 'الدرجة كما هي');
  assert.match(xtra(app, 'a'), /رصيد <bdi dir="ltr">\+1<\/bdi>/);
  await settle(app);
  assert.equal(log.length, 1);
  assert.equal(log[0].name, 'tap_period_extra');
  assert.deepEqual(J(log[0].args), { p_column_id: 'C', p_student_id: 'a', p_period: 2, p_delta: 1, p_full: false });
  assert.equal(get(app, 'crmSheet.part.today.a'), 1);
  assert.doesNotMatch(get(app, 'window.__toasts.join("|")'), /error:/);
});

test('ورقة الحصة: − لمن له رصيد يُنقص الرصيد لا الدرجة، والتراجع عن + المكتملة يُنقص الرصيد', async () => {
  const { app, log } = sheet({ extra: [['a', 2]], reply: (n, a) => ({ score: 10, extra: a.p_delta < 0 ? 1 : 2, to: 'extra' }) });
  app.tapCrmParticipation('a', -1);
  assert.equal(get(app, 'crmSheet.part.extra.get("a")'), 1);
  assert.equal(get(app, 'crmSheet.part.scores.get("a")'), 10);
  await settle(app);
  assert.equal(log[0].name, 'tap_period_extra');
  assert.equal(log[0].args.p_delta, -1);
  app.undoCrmParticipation(); /* تراجع عن − : + على المكتملة ← الرصيد */
  await settle(app);
  assert.equal(log[1].name, 'tap_period_extra');
  assert.equal(log[1].args.p_delta, 1);
  assert.equal(get(app, 'crmSheet.part.extra.get("a")'), 2);
  assert.equal(get(app, 'crmSheet.part.undo.length'), 0);
});

test('ورقة الحصة: نقرة عادية (لم تكتمل الدرجة ولا رصيد) تبقى على المسار القديم increment_period_score', async () => {
  const { app, log } = sheet({ scores: [['a', 5]], reply: () => 6 });
  app.tapCrmParticipation('a', 1);
  app.tapCrmParticipation('a', -1);
  await settle(app);
  assert.deepEqual(log.map(l => l.name), ['increment_period_score', 'increment_period_score']);
});

test('ورقة الحصة: قبل تحديث القاعدة (لا جدول) + على المكتملة كما كانت: رسالة «اكتملت» بلا نداء', async () => {
  const { app, log } = sheet({ noExtra: true });
  app.tapCrmParticipation('a', 1);
  assert.equal(log.length, 0);
  assert.match(get(app, 'window.__toasts.join("|")'), /اكتملت/);
});

test('انحدار: فشل حفظ الرصيد يرجع العرض والعدّاد وسجل التراجع، والدالة غير الموجودة تطفئ الرصيد برسالة واضحة', async () => {
  const { app } = sheet({ error: { code: 'PGRST202', message: 'Could not find the function' } });
  app.tapCrmParticipation('a', 1);
  await settle(app);
  await settle(app);
  assert.equal(get(app, 'crmSheet.part.extra'), null, 'الرصيد يُطفأ حتى يُحدَّث الملف');
  assert.equal(get(app, 'crmSheet.part.undo.length'), 0);
  assert.equal(get(app, 'crmSheet.part.today.a'), 0);
  assert.match(get(app, 'window.__toasts.join("|")'), /يحتاج تحديث قاعدة البيانات/);
  app.tapCrmParticipation('a', 1);
  assert.match(get(app, 'window.__toasts.join("|")'), /اكتملت/, 'بعدها: السلوك القديم');
});

test('انحدار: فشل عادي (اتصال) يُرجع الرصيد المتفائل ويُبقيه مفعّلًا', async () => {
  const { app } = sheet({ extra: [['a', 3]], error: { message: 'offline' } });
  app.tapCrmParticipation('a', 1);
  assert.equal(get(app, 'crmSheet.part.extra.get("a")'), 4);
  await settle(app);
  await settle(app);
  assert.equal(get(app, 'crmSheet.part.extra.get("a")'), 3);
});

/* ============ الشاشة ============ */
function screen(seedG){
  const log = [];
  const client = {
    from(table){ const f = []; let op = 'select'; const a = { select: () => a, eq: (c, v) => { f.push([c, v]); return a; }, in: () => a, order: () => a, range: () => a,
      delete: () => { op = 'delete'; return a; }, then: (r) => { log.push({ table, op, f: f.slice() }); return Promise.resolve({ data: [], error: null }).then(r); } }; return a; },
    rpc(name, args){ log.push({ name, args: J(args) }); return Promise.resolve({ data: 'NEW', error: null }); },
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) }, storage: { from: () => ({}) }
  };
  const app = loadApp({ supabaseClient: client, currentUser: { id: 'u1' } });
  runInAppContext(app, `
    window.__toasts = []; showToast = (m, k) => window.__toasts.push(k + ':' + m);
    showInfoModal = (h) => { window.__modal = h; }; showConfirm = async () => true; afterCrmGradesChanged = () => {};
    crmStudentsOfSection = () => [{ id: 'a', full_name: 'سالم <img src=x>' }, { id: 'b', full_name: 'خالد' }];
    crmSectionLabel = () => 'الأول/1'; getCrmSemesterLabel = () => 'الفصل الأول';
    const g = ${JSON.stringify(seedG)};
    g.extra.idx = gradeExtraIndex(g.extra.extras, g.extra.moves, g.columns.map(c => c.id));
    g.scores = extraEffectiveScores(g.columns, g.rawScores, g.extra.moves);
    loadCrmGradeSheet = async () => g;
    window.__g = g;`);
  return { app, log };
}
const G = {
  sectionId: 'S', year: '1448', semester: 1,
  columns: [{ id: 'P', name: 'المشاركة', max_score: 10 }, { id: 'H', name: 'الواجبات <b>', max_score: 10 }, { id: 'T', name: 'اختبار', max_score: 20 }],
  rawScores: [{ column_id: 'P', student_id: 'a', score: 10 }, { column_id: 'H', student_id: 'a', score: 7 }, { column_id: 'T', student_id: 'a', score: 19 }],
  extra: { extras: [{ column_id: 'P', student_id: 'a', period: 1, extra: 5 }], moves: [] }
};

test('الشاشة: قائمة من له رصيد (الاسم مُهرَّب) وصفحة الطالب بنموذج الترحيل وقائمة البنود بدرجاتها', async () => {
  const { app } = screen(G);
  await app.openGradeExtra('S');
  const list = get(app, 'window.__modal');
  assert.match(list, /سالم &lt;img src=x&gt;/);
  assert.doesNotMatch(list, /<img src=x>/);
  assert.match(list, /رصيد 5/);
  assert.doesNotMatch(list, /خالد/, 'من لا رصيد له لا يظهر');
  app.openGradeExtraStudent('a');
  const page = get(app, 'window.__modal');
  assert.match(page, /الواجبات &lt;b&gt; — 7 من 10/);
  assert.match(page, /المشاركة — 10 من 10 \(مكتمل\)/);
  assert.match(page, /value="P" disabled/, 'البند المكتمل لا يُختار');
});

test('الترحيل اليدوي: يُرفض ما يتجاوز متسع البند (والباقي يبقى)، ويُرسل المسموح بقيمة النقطة المختارة', async () => {
  const { app, log } = screen(G);
  await app.openGradeExtra('S', 'a');
  app.setGradeExtraForm('target', 'H');
  app.setGradeExtraForm('points', '4');
  app.setGradeExtraForm('rate', '1');
  await app.saveGradeExtraMove();
  assert.equal(log.filter(l => l.name).length, 0, 'المتسع 3 فقط: لا نداء');
  assert.match(get(app, 'window.__toasts.join("|")'), /لا يتسع إلا لـ3 نقاط/);
  app.setGradeExtraForm('points', '4');
  app.setGradeExtraForm('rate', '0.5');
  await app.saveGradeExtraMove();
  const calls = log.filter(l => l.name === 'move_grade_extra');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, { p_column_id: 'P', p_student_id: 'a', p_period: 1, p_target_column_id: 'H', p_used: 4, p_given: 2 });
});

test('الترحيل اليدوي: لا يتجاوز الرصيد المتاح، والزر لا يُرسل مرتين بنقرتين', async () => {
  const { app, log } = screen(G);
  await app.openGradeExtra('S', 'a');
  app.setGradeExtraForm('target', 'T');
  app.setGradeExtraForm('points', '6');
  await app.saveGradeExtraMove();
  assert.match(get(app, 'window.__toasts.join("|")'), /الرصيد المتاح 5 فقط/);
  app.setGradeExtraForm('points', '1');
  const p1 = app.saveGradeExtraMove();
  const p2 = app.saveGradeExtraMove();
  await Promise.all([p1, p2]);
  assert.equal(log.filter(l => l.name === 'move_grade_extra').length, 1);
});

test('التوزيع التلقائي للشعبة: الأقل نسبة أولًا ولا يتجاوز المتسع', async () => {
  const { app, log } = screen(G);
  await app.openGradeExtra('S');
  await app.runGradeExtraAuto(null);
  const calls = log.filter(l => l.name === 'move_grade_extra').map(l => [l.args.p_target_column_id, l.args.p_used, l.args.p_given]);
  assert.deepEqual(calls, [['H', 3, 3], ['T', 1, 1]], 'الواجبات 70% أولًا (3 تملؤها)، ثم الاختبار 95% (1)، ويبقى نقطة');
});

test('التراجع عن ترحيل: حذف بفلترة teacher_id والمعرّف', async () => {
  const g = J(G); g.extra.moves = [{ id: 'm1', column_id: 'P', student_id: 'a', period: 1, target_column_id: 'H', used: 2, given: 2, created_at: '2026-11-01' }];
  const { app, log } = screen(g);
  await app.openGradeExtra('S', 'a');
  assert.match(get(app, 'window.__modal'), /2 نقاط ← «الواجبات &lt;b&gt;» <bdi dir="ltr">\+2<\/bdi>/);
  await app.undoGradeExtraMove('m1');
  const del = log.find(l => l.op === 'delete');
  assert.equal(del.table, 'classroom_grade_extra_moves');
  assert.deepEqual(del.f, [['teacher_id', 'u1'], ['id', 'm1']]);
});

/* ============ الكشف والتقرير ============ */
test('الكشف: الدرجة الفعلية تشمل الترحيل (gradeEffectiveScores)، والعلامة «↑ +n رصيد»', () => {
  const app = loadApp({});
  const out = J(app.gradeEffectiveScores([{ id: 'H', max_score: 10 }], [{ column_id: 'H', student_id: 'a', score: 7 }], null,
    { moves: [{ target_column_id: 'H', student_id: 'a', given: 2 }] }));
  assert.equal(out[0].score, 9);
  assert.match(app.extraMarkHtml(out[0].xfer), /↑ <bdi dir="ltr">\+2<\/bdi> رصيد/);
  assert.equal(app.extraMarkHtml({ add: 0 }), '', 'لم يُضف شيء (البند مكتمل): بلا علامة');
  const src = read('app/app-17-grades.js');
  assert.match(src, /scores: gradeEffectiveScores\(visible, scores, improve, extra\)/);
  assert.match(src, /g\.scores = gradeEffectiveScores\(g\.columns, raw, g\.improve, g\.extra\)/, 'بعد تعديل خانة يبقى الترحيل مطبّقًا');
  assert.match(src, /openGradeExtra\('\$\{g\.sectionId\}'\)/, 'مدخل من قائمة ＋ في الكشف');
  assert.match(read('app/app-15-student-profile.js'), /extraEffectiveScores\(grades\.columns, grades\.scores, x\.moves\)/);
  assert.match(read('app/app-30-grade-compare.js'), /extraEffectiveScores\(columns, improved, moves\)/);
});

test('تقرير الطالب التحليلي: قسم «رصيد المشاركة الزائد» (البند مُهرَّب)، ولا قسم لمن لا رصيد له', () => {
  const app = loadApp({});
  const g = { columns: [{ id: 'H', name: 'الواجبات <i>', max_score: 10 }], extra: { idx: app.gradeExtraIndex(
    [{ column_id: 'P', student_id: 'a', period: 1, extra: 4 }], [{ column_id: 'P', student_id: 'a', period: 1, target_column_id: 'H', used: 3, given: 1.5 }], ['P', 'H']) } };
  const d = J(app.srExtraData(g, 'a'));
  assert.deepEqual(d, { extra: 4, avail: 1, used: 3, moves: [{ target: 'الواجبات <i>', used: 3, given: 1.5 }] });
  assert.equal(app.srExtraData(g, 'b'), null);
  const BASE = { version: 'analytical', student: { name: 'ط', label: 'ل' }, term: { year: '1448', semester: 1 }, date: '2026-11-30',
    prefs: {}, logo: '', schoolLogo: '', to: null, rules: { top: 90, pass: 50, low: 30 }, rows: [], overall: {}, missing: [],
    attendance: null, incidents: [], positives: [], followups: [], tasks: [], cases: [], noDx: true, partExtra: d };
  const h = runInAppContext(app, `buildStudentReportHtml2(${JSON.stringify(BASE)})`);
  assert.match(h, /<h2>رصيد المشاركة الزائد<\/h2>/);
  assert.match(h, /الواجبات &lt;i&gt;/);
  assert.doesNotMatch(h, /<i>/);
  assert.match(read('app/app-36-student-report.js'), /if\(analytic && g && typeof srExtraData === 'function'\) extra\.partExtra = srExtraData\(g, studentId\)/, 'التحليلية فقط');
});

/* ============ القاعدة والحمايات ============ */
const SQL = read('sql-updates-run-in-supabase.sql');
const APP07 = read('app/app-07-backup-export.js');
const BLOCK = SQL.slice(SQL.indexOf('-- ============ رصيد المشاركة الزائد وترحيله'), SQL.indexOf('-- النسخة الاحتياطية الشاملة للمسؤول'));
const fnBody = name => { const i = BLOCK.indexOf(`create or replace function public.${name}(`); return BLOCK.slice(i, BLOCK.indexOf('end $b$;', i)); };

test('SQL: مرآة حرفية في buildSchemaSql، وبلا ` ولا ${ ولا شرطة مائلة', () => {
  assert.ok(BLOCK.length > 1000);
  assert.ok(APP07.includes(BLOCK.trimEnd()), 'الكتلة نفسها في app-07');
  assert.doesNotMatch(BLOCK, /`|\$\{|\\/);
  const app = loadApp({});
  assert.match(app.buildSchemaSql('staging'), /create table if not exists staging\.classroom_grade_extra \(/);
});

test('SQL: الجدولان بمفتاح مركّب للمالك وحذف متتابع، وسياسة المالك، وقفل الفترات على الرصيد، وتعطيل الحساب والنسخ والسلة', () => {
  assert.match(BLOCK, /foreign key \(column_id, teacher_id\) references public\.classroom_grade_columns\(id, teacher_id\) on update cascade on delete cascade/);
  assert.match(BLOCK, /foreign key \(target_column_id, teacher_id\) references public\.classroom_grade_columns\(id, teacher_id\) on update cascade on delete cascade/);
  assert.match(BLOCK, /create policy "المعلم يدير رصيده الزائد فقط" on public\.classroom_grade_extra for all using \(auth\.uid\(\) = teacher_id\) with check \(auth\.uid\(\) = teacher_id\)/);
  assert.match(BLOCK, /create trigger trg_grade_lock before insert or update or delete on public\.classroom_grade_extra for each row execute function public\.grade_lock_guard\(\)/);
  for(const src of [SQL, APP07]){
    assert.match(src, /if p_tbl in \('classroom_grade_period_scores', 'classroom_grade_extra'\) then/, 'قفل الفترة يعرف الرصيد');
    assert.match(src, /'classroom_improvement_scores','classroom_grade_extra','classroom_grade_extra_moves'[,\]]/, 'استرجاع السلة');
  }
  const trash = read('app/app-32-trash.js');
  assert.match(trash, /trashRowsRubric\('classroom_grade_extra', f\), trashRowsRubric\('classroom_grade_extra_moves', f\)/, 'سلة الطالب');
  assert.match(trash, /trashExtraMovesOf\(ids, ownerId\)/, 'سلة العمود: الترحيل منه وإليه');
  assert.match(trash, /trashExtraMovesOf\(colIds, ownerId\)/, 'سلة الأداة');
  assert.match(read('app/app-08-admin.js'), /classroom_grade_extra_moves: gradeExtraMovesRes\.data \|\| \[\]/, 'النسخة الشخصية');
});

test('SQL: النقرة والترحيل ذرّيان تحت قفل الطالب نفسه، للمعلم المسجّل وحده، والترحيل يفحص المتاح وكشف الشعبة', () => {
  const lockKey = "perform pg_advisory_xact_lock(hashtextextended(p_column_id::text || p_student_id::text, 0));";
  for(const n of ['tap_period_extra', 'move_grade_extra']){
    const b = fnBody(n);
    assert.ok(b.includes(lockKey), n + ': القفل نفسه الذي تأخذه increment_period_score');
    assert.match(b, /security invoker set search_path = ''/);
    assert.match(b, /where id = p_column_id and teacher_id = v_uid/);
    assert.match(BLOCK, new RegExp(`revoke execute on function public\\.${n}\\([^)]*\\) from public, anon;`));
    assert.match(BLOCK, new RegExp(`grant execute on function public\\.${n}\\([^)]*\\) to authenticated;`));
  }
  const t = fnBody('tap_period_extra');
  assert.match(t, /if p_delta is null or p_delta not in \(1, -1\) then raise exception 'bad delta'/);
  assert.match(t, /if p_delta > 0 and v_cur is not null and v_cur >= v_max then/);
  assert.match(t, /v_new := public\.increment_period_score\(p_column_id, p_student_id, p_period, p_delta, p_full\);/, 'غير ذلك: النقرة العادية نفسها');
  const m = fnBody('move_grade_extra');
  assert.match(m, /if p_used > v_extra - v_used then\s+raise exception 'extra_not_enough'/);
  assert.match(m, /v_src\.section_id <> v_dst\.section_id or v_src\.academic_year <> v_dst\.academic_year or v_src\.semester <> v_dst\.semester/);
  assert.ok(m.indexOf(lockKey) < m.indexOf('if p_used > v_extra - v_used'), 'الفحص بعد القفل');
});

test('الاستعلامات: كل قراءة/حذف في app-57 تحمل teacher_id صراحةً', () => {
  const src = read('app/app-57-grade-extra.js');
  const q = src.split('sb.from(').slice(1).filter(x => /^'classroom_grade_extra(_moves)?'\)/.test(x)).map(x => x.split(/;|\n\s*sb\./)[0]);
  assert.equal(q.length, 5);
  q.forEach(s => assert.match(s, /\.eq\('teacher_id', (uid|currentUser\.id)\)/, s.slice(0, 80)));
});
