'use strict';
/* ============================================================
   «أعلى اختبار» (4.21) — قرار المعلم 2026-12-23:
   - تُحسب درجة الاختبارات من أعلى اختبار واحد مهما كان عددها، باختياره من إعداد الدرجات (الأصل المتوسط كما كان).
   - الاختبار القصير (كالقراءة من 5) لا ينافس على الأعلى: يُحسب مع الأعلى، أو لا يُحسب، حسب الاختيار.
   - رصيد المشاركة يُنقل إلى أعلى اختبار للطالب، وما رُحِّل لاختبار آخر يُسحب أولًا فلا يُحسب مرتين.
   ============================================================ */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp, runInAppContext } = require('./load-app');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const J = x => JSON.parse(JSON.stringify(x));
const get = (app, e) => runInAppContext(app, e);

const T = (id, max) => ({ id, name: id, category: 'tests', kind: 'manual', max_score: max });
const COLS = [{ id: 'p', name: 'مشاركة', category: 'performance', kind: 'manual', max_score: 40 }, T('t1', 20), T('t2', 20), T('t3', 20), T('r', 5)];
const S = (column_id, score, student_id) => ({ column_id, student_id: student_id || 'a', score });
const CAPS = { performance: 40, tests: 20 };
const app = mode => { const a = loadApp({ currentUser: { id: 'u1' } }); if(mode) runInAppContext(a, `appFeatures = Object.assign({}, appFeatures, { testsMode: '${mode}' });`); return a; };
const pts = (mode, scores) => J(app(mode).studentGradeResult(COLS, scores, 'a', CAPS)).tests;

test('الأصل متوسط كما كان، و«أعلى اختبار» يأخذ الأعلى وحده مع القصيرة أو بدونها', () => {
  const sc = [S('t1', 14), S('t2', 0), S('t3', 18), S('r', 3)];
  assert.equal(pts(null, sc).points, Math.round(35 / 65 * 2000) / 100);
  assert.equal(pts('best', sc).points, 16.8, '(18+3) من 25');
  assert.equal(pts('bestOnly', sc).points, 18);
  assert.deepEqual(pts('best', sc).counted, ['t3', 'r']);
});

test('القصير الكامل (5 من 5) لا يصير هو «الأعلى»، ومن ليس له إلا القصير', () => {
  assert.equal(pts('bestOnly', [S('t1', 6), S('r', 5)]).points, 6);
  assert.equal(pts('best', [S('t1', 6), S('r', 5)]).points, 8.8);
  assert.equal(pts('best', [S('r', 4)]).points, 16, 'كما كان: ما رُصد له فقط');
  assert.equal(pts('bestOnly', [S('r', 4)]).points, null, 'لا اختبار أساسي: لم يُرصد (لا صفر)');
  assert.equal(pts('best', []).points, null);
  assert.equal(pts('bestOnly', [S('t1', 0)]).points, 0);
});

test('اختبار من 15 ينافس اختبارًا من 20 بالنسبة', () => {
  const a = app('bestOnly');
  const cols = [T('x', 20), T('y', 15)];
  assert.equal(J(a.studentGradeResult(cols, [S('x', 15), S('y', 12)], 'a', CAPS)).tests.points, 16);
});

test('الإعداد: يُقبل المعروف فقط والأصل لا يُخزَّن، ويبقى مع حفظ أي تخصيص آخر', () => {
  const a = app();
  assert.equal(a.normalizeFeatures({ testsMode: 'best' }).testsMode, 'best');
  assert.equal('testsMode' in a.normalizeFeatures({ testsMode: 'avg' }), false);
  assert.equal('testsMode' in a.normalizeFeatures({ testsMode: '<b>' }), false);
});

test('تحليل الدرجات: من فاته اختبار غير الأعلى رصده مكتمل، ومن لا اختبار أساسي له يبقى غير مكتمل', () => {
  const g = { columns: COLS, scores: [S('p', 30), S('t1', 10), S('r', 5), S('p', 30, 'b'), S('r', 5, 'b'), S('t2', 9, 'c')] };
  const st = [{ id: 'a', full_name: 'أ' }, { id: 'b', full_name: 'ب' }];
  const rows = m => J(app(m).gradeAnalysisRows(g, st, 'total', CAPS, true)).rows.map(r => r.missing);
  assert.deepEqual(rows(null), [['t2'], ['t1', 't2']]);
  assert.deepEqual(rows('best'), [[], ['t1', 't2']]);
});

/* ============ حفظ الاختيار ============ */
function client(log, fail){
  return {
    from(table){ const f = []; let op = 'select', row = null;
      const a = { select: () => a, eq: (c, v) => { f.push([c, v]); return a; }, in: (c, v) => { f.push([c, J(v)]); return a; }, order: () => a, range: () => a,
        delete: () => { op = 'delete'; return a; }, upsert: r => { op = 'upsert'; row = J(r); return a; },
        then: r => { log.push({ table, op, f, row }); return Promise.resolve({ data: [], error: op !== 'select' && fail && fail(op) ? { message: 'x' } : null }).then(r); } }; return a; },
    rpc(name, args){ log.push({ name, args: J(args) }); return Promise.resolve({ data: 'N', error: fail && fail('rpc') ? { message: 'x' } : null }); },
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) }, storage: { from: () => ({}) }
  };
}

test('اختيار الطريقة: يُحفظ لصاحب الحساب فورًا، والنقرة الثانية أثناء الحفظ لا تُرسل، والفشل يعيد السابق', async () => {
  const log = [];
  const a = loadApp({ supabaseClient: client(log), currentUser: { id: 'u1' } });
  runInAppContext(a, 'showToast = () => {}; afterCrmGradesChanged = () => {};');
  await Promise.all([a.setGradeTestsMode('best'), a.setGradeTestsMode('bestOnly')]);
  const up = log.filter(l => l.op === 'upsert');
  assert.equal(up.length, 1);
  assert.equal(up[0].row.user_id, 'u1');
  assert.equal(up[0].row.features.testsMode, 'best');
  assert.equal(a.gradeTestsMode(), 'best');
  await a.setGradeTestsMode('avg');
  assert.equal('testsMode' in log.filter(l => l.op === 'upsert')[1].row.features, false);

  const b = loadApp({ supabaseClient: client([], () => true), currentUser: { id: 'u1' } });
  runInAppContext(b, 'window.__t = []; showToast = (m, k) => window.__t.push(k); afterCrmGradesChanged = () => {}; afterAppFeaturesChanged = () => {};');
  await b.setGradeTestsMode('best');
  assert.equal(b.gradeTestsMode(), 'avg');
  assert.deepEqual(J(get(b, 'window.__t')), ['error']);
});

/* ============ الرصيد إلى أعلى اختبار ============ */
function planOf(a, raw, extra, moves, rate){
  const entry = a.gradeExtraIndex([{ column_id: 'p', student_id: 'a', period: 1, extra }], moves, ['p']).get('a');
  return J(a.planBestTestMoves(COLS, a.extraEffectiveScores(COLS, raw, moves), 'a', entry, rate || 1));
}
const mv = (id, target, n) => ({ id, column_id: 'p', student_id: 'a', period: 1, target_column_id: target, used: n, given: n });

test('الخطة: إلى الأعلى لا الأقل، بسقف الاختبار، والقراءة لا تُختار', () => {
  const p = planOf(app('best'), [S('t1', 14), S('t2', 17), S('t3', 5), S('r', 5)], 7, []);
  assert.deepEqual([p.target, p.moves.map(m => [m.target_column_id, m.used]), p.undo], ['t2', [['t2', 3]], []]);
});

test('الخطة: ما رُحِّل لاختبار آخر أو لبند مكتمل يُسحب ثم يُنقل، ولا يُحسب مرتين', () => {
  const a = app('best');
  /* مثال حقيقي: 14.67 / 11 / 9 ورُحِّلت 10 إلى الثالث */
  let p = planOf(a, [S('t1', 14.67), S('t2', 11), S('t3', 9)], 10, [mv('m', 't3', 10)]);
  assert.equal(p.target, 't1', 'الأعلى قبل الترحيل لا بعده');
  assert.deepEqual([p.undo.map(m => m.id), p.moves[0].used], [['m'], 5]);
  assert.equal(planOf(a, [S('t1', 14.67), S('t2', 11), S('t3', 9)], 10, [mv('m', 't3', 10)]).to > 0.95, true);
  /* رُحِّلت 3 إلى بند مكتمل: بلا أثر */
  p = planOf(a, [S('p', 40), S('t2', 8), S('t1', 6)], 3, [mv('m', 'p', 3)]);
  assert.deepEqual([p.undo.length, p.moves[0].used, p.target], [1, 3, 't2']);
  /* إلى بند أداء استفاد منه: لا يُمسّ */
  assert.equal(planOf(a, [S('p', 30), S('t2', 8)], 3, [mv('m', 'p', 3)]), null);
});

test('الخطة: لا شيء لمن أعلى اختباره مكتمل، أو لا اختبار أساسي له، ولا سحب إن كفى المتاح', () => {
  const a = app('best');
  assert.equal(planOf(a, [S('t1', 20), S('t2', 3)], 9, [mv('m', 't2', 4)]), null);
  assert.equal(planOf(a, [S('r', 2)], 9, []), null);
  assert.deepEqual(planOf(a, [S('t1', 18), S('t2', 3)], 9, [mv('m', 't2', 4)]).undo, []);
});

function screen(log, fail, mode){
  const a = loadApp({ supabaseClient: client(log, fail), currentUser: { id: 'u1' } });
  runInAppContext(a, `
    appFeatures = Object.assign({}, appFeatures, { testsMode: '${mode || 'best'}' });
    window.__t = []; showToast = (m, k) => window.__t.push(k + ':' + m); showInfoModal = h => { window.__modal = h; }; showConfirm = async m => { window.__q = m; return true; };
    afterCrmGradesChanged = () => {}; crmStudentsOfSection = () => [{ id: 'a', full_name: 'سالم' }]; crmSectionLabel = () => 'ش'; getCrmSemesterLabel = () => 'ف';
    const g = { sectionId: 'S', year: '1448', semester: 1, columns: ${JSON.stringify(COLS)}, extra: {} };
    g.extra.idx = gradeExtraIndex([{ column_id: 'p', student_id: 'a', period: 1, extra: 10 }], ${JSON.stringify([mv('m', 't3', 10)])}, ['p']);
    g.scores = extraEffectiveScores(g.columns, ${JSON.stringify([S('t1', 14.67), S('t3', 9)])}, ${JSON.stringify([mv('m', 't3', 10)])});
    loadCrmGradeSheet = async () => g;`);
  return a;
}

test('الشاشة: الزر يظهر مع «أعلى اختبار» فقط، ويسحب بفلترة المالك ثم يرحّل، ولا يُرسل مرتين', async () => {
  const log = [];
  const a = screen(log);
  await a.openGradeExtra('S');
  assert.match(get(a, 'window.__modal'), /رحّل إلى أعلى اختبار \(1\)/, 'ولو لم يبقَ له رصيد متاح');
  await Promise.all([a.runGradeExtraBest(null), a.runGradeExtraBest(null)]);
  assert.deepEqual(log.find(l => l.op === 'delete').f, [['teacher_id', 'u1'], ['id', ['m']]]);
  const calls = log.filter(l => l.name === 'move_grade_extra');
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].args.p_target_column_id, calls[0].args.p_used], ['t1', 5]);
  assert.ok(log.findIndex(l => l.op === 'delete') < log.indexOf(calls[0]));
  const avg = screen([], null, 'avg');
  await avg.openGradeExtra('S');
  assert.doesNotMatch(get(avg, 'window.__modal'), /إلى أعلى اختبار/, 'مع المتوسط: السحب من اختبار آخر يُنقص الدرجة');
});

test('الشاشة: فشل السحب لا يرحّل شيئًا ويُبلَّغ', async () => {
  const log = [];
  const a = screen(log, op => op === 'delete');
  await a.openGradeExtra('S');
  await a.runGradeExtraBest(null);
  assert.equal(log.filter(l => l.name === 'move_grade_extra').length, 0);
  assert.match(get(a, 'window.__t.join("|")'), /error:تعذّر إكمال الترحيل/);
});

test('التقرير وصفحة الطالب: جملة توضّح طريقة الاحتساب، ولا جملة مع المتوسط', () => {
  assert.equal(app().gradeTestsModeNote(), '');
  assert.match(app('best').gradeTestsModeNote(), /أعلى اختبار/);
  assert.match(read('app/app-36-student-report.js'), /notes\.push\(gradeTestsModeNote\(\)\)/);
  assert.match(read('api/m.js'), /escapeHtml\(d\.testsNote\)/);
});
