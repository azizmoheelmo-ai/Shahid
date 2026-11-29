'use strict';
/* ============================================================
   أعمال تنتظر التوثيق (app-51) — من العمل إلى الشاهد
   ------------------------------------------------------------
   باتفاق مع المعلم: التطبيق يجمع ما نفّذه (خطة، حصة برنامج، مهمة مرصودة، متابعة
   تحسّنت) ويعبّئ شاهده من بياناته، ويسأله عن الأثر والصورة فقط، والحفظ بموافقته.
   ============================================================ */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const { loadApp, runInAppContext } = require('./load-app');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const J = x => JSON.parse(JSON.stringify(x)); /* مصفوفات سياق vm لها نموذج أولي مختلف */

/* عميل وهمي: فلاتر eq/in/is/not/gte/lte، ويسجّل كل استعلام وكتابة */
function fakeClient(seed, log, opts){
  opts = opts || {};
  const match = (rows, f) => (rows || []).filter(r => f.every(([op, c, v]) => {
    if(op === 'eq') return r[c] === v;
    if(op === 'in') return v.includes(r[c]);
    if(op === 'is') return r[c] === v || (v === null && r[c] === undefined);
    if(op === 'not') return !(r[c] === null || r[c] === undefined);
    if(op === 'gte') return String(r[c]) >= String(v);
    if(op === 'lte') return String(r[c]) <= String(v);
    if(op === 'lt') return String(r[c]) < String(v);
    return true;
  }));
  return {
    from(table){
      const f = [];
      let op = 'select', values = null, single = false, maybe = false;
      const result = () => {
        const forced = opts.fail ? opts.fail(table, op, values) : null;
        if(forced) return forced;
        if(op === 'insert'){
          const rows = Array.isArray(values) ? values : [values];
          log.push({ table, op, rows });
          const out = rows.map(r => Object.assign({ ref_number: 'SH-1' }, r));
          return { data: single ? out[0] : out, error: null };
        }
        if(op === 'upsert'){ log.push({ table, op, rows: [values] }); return { data: null, error: null }; }
        const rows = match(seed[table], f);
        if(op === 'update' || op === 'delete'){ log.push({ table, op, filters: f.slice(), values }); return { data: rows, error: null }; }
        log.push({ table, op: 'select', filters: f.slice() });
        if(single || maybe) return { data: rows[0] || null, error: null };
        return { data: rows, error: null };
      };
      const api = {
        select(){ return api; }, order(){ return api; }, limit(){ return api; }, range(){ return api; },
        eq(c, v){ f.push(['eq', c, v]); return api; }, in(c, v){ f.push(['in', c, v]); return api; },
        is(c, v){ f.push(['is', c, v]); return api; }, not(c){ f.push(['not', c]); return api; },
        gte(c, v){ f.push(['gte', c, v]); return api; }, lte(c, v){ f.push(['lte', c, v]); return api; }, lt(c, v){ f.push(['lt', c, v]); return api; },
        insert(r){ op = 'insert'; values = r; return api; },
        upsert(r){ op = 'upsert'; values = r; return api; },
        update(r){ op = 'update'; values = r; return api; },
        delete(){ op = 'delete'; return api; },
        single(){ single = true; return Promise.resolve(result()); },
        maybeSingle(){ maybe = true; return Promise.resolve(result()); },
        then(res, rej){ return Promise.resolve(result()).then(res, rej); },
      };
      return api;
    },
    rpc: async () => ({ data: null, error: null }),
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }) },
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: p => ({ data: { publicUrl: 'https://x.supabase.co/storage/v1/object/public/shawahid-photos/' + p } }), remove: async () => ({}) }) },
  };
}

const TODAY = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function inboxApp(seed, log, opts){
  const app = loadApp({ supabaseClient: fakeClient(seed, log, opts), currentUser: { id: 'u1', email: 't@x', user_metadata: { full_name: 'معلم' } } });
  runInAppContext(app, `
    window.__toasts = [];
    showToast = (m, k) => window.__toasts.push(k + ':' + m);
    showConfirm = async () => true;
    appSectionOn = () => true;
    appToolOn = () => true;
    followupsOn = () => true;
    calendarRegion = null;
    getElementsOrder = () => [{ key: 'تنوع أساليب التقويم', label: 'تنوع أساليب التقويم (10%)' }, { key: 'الإدارة الصفية', label: 'الإدارة الصفية (5%)' }, { key: 'نشاط', label: 'نشاط (10%)' }];
    getProfileSchool = () => 'مدرسة'; getProfileSubject = () => 'مادة';
    loadPlan = async () => ({ ok: true });
    myPlan = {}; planShahidCounts = {};
    /* بيانات الاختبارات نسبية لليوم (daysAgo): حدّ العام الدراسي ثابت هنا كي لا تفشل في أوائل أغسطس */
    inboxCycleStartIso = () => '2000-08-01';
  `);
  return app;
}

const SEED = () => ({
  classroom_attention_dismissals: [
    { teacher_id: 'u1', rule_key: 'shahid_inbox', subject_key: 'task:t-hidden' },
    { teacher_id: 'u2', rule_key: 'shahid_inbox', subject_key: 'task:t1' }
  ],
  lesson_plans: [
    { id: 'p1', user_id: 'u1', status: 'planned', planned_date: daysAgo(2), title: 'خطة الكسور', element_key: 'تنوع أساليب التقويم', steps: ['أ'], created_at: daysAgo(9) + 'T08:00:00Z' },
    { id: 'p-future', user_id: 'u1', status: 'planned', planned_date: '2999-01-01', title: 'قادمة', element_key: 'x' },
    { id: 'p-other', user_id: 'u2', status: 'planned', planned_date: daysAgo(1), title: 'لغيري', element_key: 'x' }
  ],
  classroom_tasks: [
    { id: 't1', teacher_id: 'u1', section_id: 'S', title: 'مشروع', max_score: 10, due_date: daysAgo(3), shahid_id: null, created_at: daysAgo(10) + 'T00:00:00Z' },
    { id: 't-unscored', teacher_id: 'u1', section_id: 'S', title: 'بلا رصد', max_score: 10, shahid_id: null, created_at: daysAgo(10) + 'T00:00:00Z' },
    { id: 't-hidden', teacher_id: 'u1', section_id: 'S', title: 'مخفية', max_score: 10, shahid_id: null, created_at: daysAgo(10) + 'T00:00:00Z' },
    { id: 't-done', teacher_id: 'u1', section_id: 'S', title: 'موثّقة', max_score: 10, shahid_id: 'sh', created_at: daysAgo(10) + 'T00:00:00Z' }
  ],
  classroom_task_students: [
    { teacher_id: 'u1', task_id: 't1', student_id: 'a', score: 8, group_no: null },
    { teacher_id: 'u1', task_id: 't1', student_id: 'b', score: null, group_no: null },
    { teacher_id: 'u1', task_id: 't-unscored', student_id: 'a', score: null },
    { teacher_id: 'u1', task_id: 't-hidden', student_id: 'a', score: 5 }
  ],
  classroom_followups: [
    { id: 'f1', teacher_id: 'u1', group_id: 'g1', section_id: 'S', reason_type: 'grades', reason_text: 'ضعف القراءة', status: 'closed', outcome: 'improved', closed_at: daysAgo(5) + 'T00:00:00Z', created_at: daysAgo(30) + 'T00:00:00Z', shahid_id: null, student_id: 'a' },
    { id: 'f2', teacher_id: 'u1', group_id: 'g1', section_id: 'S', reason_type: 'grades', reason_text: 'ضعف القراءة', status: 'closed', outcome: 'improved', closed_at: daysAgo(5) + 'T00:00:00Z', created_at: daysAgo(30) + 'T00:00:00Z', shahid_id: null, student_id: 'b' }
  ],
  classroom_sections: [{ id: 'S', teacher_id: 'u1', name: '2', grade_level_id: 'G' }],
  classroom_grade_levels: [{ id: 'G', teacher_id: 'u1', name: 'الرابع' }],
  activity_programs: [{ id: 'PR', user_id: 'u1', name: 'نادي القراءة', element_key: 'نشاط', total_sessions: 3, student_count: 12,
    sessions: [{ session_no: 1, done: true, week_label: 'الأسبوع 1' }, { session_no: 2, done: false, week_label: 'الأسبوع 2' }, { session_no: 3, done: false, week_label: 'الأسبوع 3' }] }],
  program_sections: [],
  classroom_students: [{ id: 'a', teacher_id: 'u1', full_name: 'سالم' }, { id: 'b', teacher_id: 'u1', full_name: 'فهد' }],
  classroom_followup_actions: []
});

/* ============ دوال صرفة ============ */

test('inboxElementGap: النقص عن مستهدف الخطة فقط', () => {
  const app = loadApp();
  assert.equal(app.inboxElementGap('a', { a: { target_count: 3 } }, { a: 1 }), 2);
  assert.equal(app.inboxElementGap('a', { a: { target_count: 3 } }, { a: 5 }), 0);
  assert.equal(app.inboxElementGap('b', { a: { target_count: 3 } }, {}), 0, 'بلا مستهدف = لا نقص');
});

test('sortInboxItems: ما ينقص الخطة أولًا (الأكبر نقصًا)، ثم الأحدث', () => {
  const app = loadApp();
  const gaps = { A: 0, B: 2, C: 1 };
  const out = app.sortInboxItems([
    { key: 'old', elementKey: 'A', date: '2026-01-01' }, { key: 'new', elementKey: 'A', date: '2026-02-01' },
    { key: 'c', elementKey: 'C', date: '2026-01-05' }, { key: 'b', elementKey: 'B', date: '2025-01-01' }
  ], k => gaps[k]);
  assert.deepEqual(J(out.map(x => x.key)), ['b', 'c', 'new', 'old']);
  assert.equal(out[0].gap, 2);
});

test('inboxDueProgramSessions: ما حلّ أسبوعه فقط، وكل شعبة فتحة مستقلة', async (t) => {
  const app = loadApp();
  const p = { id: 'P', created_at: '2026-08-20T00:00:00Z', sessions: [
    { session_no: 2, week_label: 'و2', section_status: { s1: { done: true } } },
    { session_no: 1, week_label: 'و1' }, { session_no: 3, week_label: 'و3' }, { session_no: 4 }
  ] };
  const occ = { 'و1': ['2026-09-01'], 'و2': ['2026-09-08'], 'و3': ['2026-09-15'] };
  await t.test('بلا شعب: الحصص التي بدأ أسبوعها وغير الموثّقة، مرتبة', () => {
    const out = app.inboxDueProgramSessions([p], new Map(), occ, '2026-09-10');
    assert.deepEqual(J(out.map(x => x.sessionNo)), [1, 2]);
    assert.equal(out[0].weekStart, '2026-09-01');
  });
  await t.test('بشعب: الحصة الموثّقة لشعبة تبقى ناقصة للأخرى', () => {
    const out = app.inboxDueProgramSessions([p], new Map([['P', ['s1', 's2']]]), occ, '2026-09-10');
    assert.deepEqual(J(out.map(x => x.sessionNo + x.sectionId)), ['1s1', '1s2', '2s2']);
  });
  await t.test('بلا تقويم: أول حصة ناقصة فقط (لا نعرف ما حلّ غيرها)', () => {
    const out = app.inboxDueProgramSessions([p], new Map(), null, '2026-09-10');
    assert.deepEqual(J(out.map(x => x.sessionNo)), [1]);
  });
});

/* المراجع المستقل (2): اسم الأسبوع يتكرر بالفصلين؛ أول ظهوره وحده جعل حصص برنامج الفصل الثاني «حلّت»
   فورًا بتاريخ قبل إنشاء البرنامج، ونسب للمعلم «نفّذتُ» حصصًا لم تأتِ بعد */
test('inboxWeekOccurrences + inboxDueProgramSessions: الاسم المكرر بالفصلين يُحسب من ظهوره بعد إنشاء البرنامج', () => {
  const app = loadApp();
  const weeks = [
    { week_label: 'الأسبوع الأول', gregorian_date: '2026-08-23' }, { week_label: 'الأسبوع الأول', gregorian_date: '2026-08-24' },
    { week_label: 'الأسبوع الثاني', gregorian_date: '2026-08-30' }, { week_label: 'الأسبوع الثالث', gregorian_date: '2026-09-06' },
    { week_label: 'الأسبوع الأول', gregorian_date: '2027-01-10' }, { week_label: 'الأسبوع الثاني', gregorian_date: '2027-01-17' },
    { week_label: 'الأسبوع الثالث', gregorian_date: '2027-01-24' }
  ];
  const occ = app.inboxWeekOccurrences(weeks);
  assert.deepEqual(J(occ['الأسبوع الأول']), ['2026-08-23', '2027-01-10'], 'الصفوف المتتالية ظهور واحد');
  const p = { id: 'P', created_at: '2027-01-05T08:00:00Z', cycle_year: '2026/2027', sessions: [
    { session_no: 1, week_label: 'الأسبوع الأول' }, { session_no: 2, week_label: 'الأسبوع الثاني' }, { session_no: 3, week_label: 'الأسبوع الثالث' }] };
  const out = app.inboxDueProgramSessions([p], new Map(), occ, '2027-01-11', '2026/2027');
  assert.deepEqual(J(out.map(x => [x.sessionNo, x.weekStart])), [[1, '2027-01-10']]);
});

test('inboxDueProgramSessions: برامج الدورات السابقة لا تُقترح، والاسم غير المطابق للتقويم = أول حصة ناقصة فقط', () => {
  const app = loadApp();
  const occ = { 'و1': ['2026-09-01'] };
  const old = { id: 'O', cycle_year: '2025/2026', created_at: '2025-09-01', sessions: [{ session_no: 1, week_label: 'و1' }] };
  const odd = { id: 'X', cycle_year: '2026/2027', created_at: '2026-08-20', sessions: [{ session_no: 1, week_label: 'الاسبوع الاول' }, { session_no: 2, week_label: 'غيره' }] };
  const out = app.inboxDueProgramSessions([old, odd], new Map(), occ, '2026-10-01', '2026/2027');
  assert.deepEqual(J(out.map(x => x.programId + x.sessionNo)), ['X1']);
});

test('buildProgramSessionShahidDraft: من بيانات البرنامج فقط، والتاريخ أول أسبوع منتهٍ', () => {
  const app = loadApp();
  const program = { name: 'نادي القراءة', element_key: 'نشاط', total_sessions: 4, student_count: 12,
    sessions: [{ session_no: 1, done: true }, { session_no: 2 }] };
  const d = app.buildProgramSessionShahidDraft({ program, sessionNo: 2, sectionLabel: 'الرابع — الشعبة 2', weekStart: '2026-09-01', todayIso: '2026-09-20' });
  assert.equal(d.title, 'نادي القراءة — الحصة 2 من 4 — الرابع — الشعبة 2');
  assert.equal(d.date, '2026-09-01');
  assert.doesNotMatch(d.description, /12 طالبًا/, 'عدد طلاب البرنامج كله لا يُنسب لشعبة واحدة');
  assert.match(app.buildProgramSessionShahidDraft({ program, sessionNo: 2, weekStart: '2026-09-01', todayIso: '2026-09-20' }).description, /12 طالبًا/);
  assert.equal(app.buildProgramSessionShahidDraft({ program, sessionNo: 2, weekStart: '2026-09-01', createdIso: '2026-09-03', todayIso: '2026-09-20' }).date, '2026-09-03', 'لا تاريخ قبل إنشاء البرنامج');
  assert.match(d.quant, /يكتمل توثيق 2 من 4/);
  assert.equal(d.steps.length, 0, 'لا خطوات مخترعة');
  const cur = app.buildProgramSessionShahidDraft({ program, sessionNo: 2, weekStart: '2026-09-15', todayIso: '2026-09-17' });
  assert.equal(cur.date, '2026-09-17', 'الأسبوع الجاري = اليوم');
});

test('buildInboxShahidRecord: نفس حقول الشاهد + ختم المصدر + ربط البرنامج', () => {
  const app = loadApp();
  const rec = app.buildInboxShahidRecord({
    id: 'ID', userId: 'u1', email: 'e', teacherName: 'م', school: 'س', subject: 'ع',
    draft: { title: 'ع', classLabel: 'ش', date: '2026-10-01', description: 'و', goal: 'ه', steps: ['أ', '', 'ب'], quant: 'ك', reflection: 'ت', sourceNote: 'x'.repeat(300) },
    qual: '  أثر  ', elementKey: 'k', elementLabel: 'k (10%)', photoUrls: ['u'], sourceType: 'program_session',
    program: { programId: 'P', sessionNo: 2, sectionId: 'S' }
  });
  assert.equal(rec.id, 'ID');
  assert.equal(rec.user_id, 'u1');
  assert.deepEqual([...rec.steps], ['أ', 'ب']);
  assert.equal(rec.qual_impact, 'أثر');
  assert.equal(rec.source_type, 'program_session');
  assert.equal(rec.source_note.length, 200, 'يطابق قيد القاعدة (200)');
  assert.equal(rec.program_id, 'P');
  assert.equal(rec.program_session_no, 2);
  assert.equal(rec.program_section_id, 'S');
  assert.equal(rec.lesson_date, '2026-10-01');
  assert.ok(rec.cycle_year && rec.cycle_stage);
});

test('ختم المصدر: نصه، وظهوره مهرّبًا بالبطاقة والـPDF، ولا شيء بلا مصدر', () => {
  const app = loadApp();
  assert.equal(app.shahidSourceStamp({ source_type: 'task', source_note: 'رُصدت درجات 3 من 4' }), 'مهمة أدائية مرصودة في التطبيق — رُصدت درجات 3 من 4');
  assert.equal(app.shahidSourceStamp({ source_type: 'evil' }), '');
  assert.equal(app.shahidSourceStamp({}), '');
  const rec = { id: '1', source_type: 'followup', source_note: '<img src=x onerror=1>', steps: [], photo_urls: [] };
  const card = app.renderRecCard(rec);
  assert.match(card, /rec-source/);
  assert.doesNotMatch(card, /<img src=x/);
  const pdf = app.buildPdfHtml(rec, []);
  assert.match(pdf, /الدليل من بيانات التطبيق/, 'بلا صور: المصدر في قسم الدليل (ق31)');
  assert.doesNotMatch(pdf, /مصدر الشاهد/, 'لا تكرار في صف البيانات');
  assert.doesNotMatch(pdf, /<img src=x/);
  const withPhoto = app.buildPdfHtml(Object.assign({}, rec, { photo_urls: ['https://x.supabase.co/storage/v1/object/public/shawahid-photos/u/a.jpg'] }), ['data:image/jpeg;base64,AA']);
  assert.match(withPhoto, /مصدر الشاهد/);
  assert.doesNotMatch(withPhoto, /الدليل من بيانات التطبيق/);
  assert.doesNotMatch(app.buildPdfHtml({ id: '2', steps: [], photo_urls: [] }, []), /مصدر الشاهد/);
});

test('isMissingSourceColumnError: يميّز غياب عمودي المصدر فقط', () => {
  const app = loadApp();
  assert.equal(app.isMissingSourceColumnError({ code: 'PGRST204', message: "Could not find the 'source_type' column of 'shawahid' in the schema cache" }), true);
  assert.equal(app.isMissingSourceColumnError({ code: 'PGRST204', message: "Could not find the 'goal' column" }), false);
  assert.equal(app.isMissingSourceColumnError({ code: '23505', message: 'duplicate key' }), false);
  assert.equal(app.isMissingSourceColumnError(null), false);
});

test('insertShahidWithSource: قبل تشغيل SQL الأعمدة يُحفظ الشاهد بلا ختم (لا يتعطل الحفظ)', async () => {
  const log = [];
  let calls = 0;
  const app = inboxApp({}, log, { fail: (table, op, values) => {
    if(table !== 'shawahid' || op !== 'insert') return null;
    calls++;
    return values.source_type ? { data: null, error: { code: 'PGRST204', message: "Could not find the 'source_type' column of 'shawahid' in the schema cache" } } : null;
  } });
  const res = await app.insertShahidWithSource({ id: 'x', user_id: 'u1', source_type: 'task', source_note: 'n', element_key: 'k' });
  assert.equal(res.error, null);
  assert.equal(calls, 2);
  const ins = log.filter(l => l.table === 'shawahid' && l.op === 'insert');
  assert.equal(ins.length, 1);
  assert.equal(ins[0].rows[0].source_type, undefined);
  assert.equal(ins[0].rows[0].element_key, 'k');
});

/* ============ جمع الأعمال ============ */

test('loadInboxItems: المصادر الأربعة، بتصفية المعلم صراحةً، وبلا المخفي والموثّق وغير المرصود', async () => {
  const log = [];
  const app = inboxApp(SEED(), log);
  const res = await runInAppContext(app, 'loadInboxItems()');
  const keys = res.items.map(i => i.key);
  assert.ok(keys.includes('plan:p1'));
  assert.ok(!keys.includes('plan:p-future'), 'خطة لم يحلّ موعدها');
  assert.ok(!keys.includes('plan:p-other'), 'خطة معلم آخر');
  assert.ok(keys.includes('task:t1'));
  assert.ok(!keys.includes('task:t-unscored'), 'مهمة بلا درجة مرصودة');
  assert.ok(!keys.includes('task:t-hidden'), 'أخفاها المعلم');
  assert.ok(!keys.includes('task:t-done'), 'موثّقة مسبقًا');
  assert.ok(keys.includes('followup:g1'), 'المتابعة الجماعية بند واحد');
  assert.equal(keys.filter(k => k.startsWith('followup:')).length, 1);
  assert.ok(keys.includes('program:PR:2:-'), 'بلا تقويم: أول حصة ناقصة');
  assert.equal(res.items.find(i => i.key === 'task:t1').sub, 'رُصدت درجاتها · الرابع — الشعبة 2');
  /* CLAUDE.md §1: كل قراءة من جدول شخصي تحمل تصفية المعلم */
  const owner = { lesson_plans: 'user_id', activity_programs: 'user_id', shawahid: 'user_id' };
  log.filter(l => l.op === 'select').forEach(l => {
    const col = owner[l.table] || 'teacher_id';
    assert.ok(l.filters.some(([op, c, v]) => op === 'eq' && c === col && v === 'u1'), 'تصفية المعلم: ' + l.table);
  });
});

test('loadInboxItems: الترتيب بنواقص الخطة، وفشل استعلام = null لا «لا شيء»', async () => {
  const app = inboxApp(SEED(), []);
  runInAppContext(app, `myPlan = { 'تحسين نتائج المتعلمين': { target_count: 4 } }; planShahidCounts = { 'تحسين نتائج المتعلمين': 1 };`);
  const res = await runInAppContext(app, 'loadInboxItems()');
  assert.equal(res.items[0].key, 'followup:g1');
  assert.equal(res.items[0].gap, 3);
  const bad = inboxApp(SEED(), [], { fail: (table) => table === 'classroom_tasks' ? { data: null, error: { message: 'x' } } : null });
  assert.equal(await runInAppContext(bad, 'loadInboxItems()'), null);
});

test('loadInboxItems: قسم الشواهد مخفي = لا أعمال ولا استعلامات', async () => {
  const log = [];
  const app = inboxApp(SEED(), log);
  runInAppContext(app, `appSectionOn = k => k !== 'shahid';`);
  const res = await runInAppContext(app, 'loadInboxItems()');
  assert.equal(res.items.length, 0);
  assert.equal(log.length, 0);
});

/* ============ الحفظ ============ */

async function openTaskSheet(app){
  await runInAppContext(app, `(async () => { const r = await loadInboxItems(); inboxItems = r.items; document.getElementById('inboxView').style.display = 'block'; await inboxOpen(inboxItems.findIndex(i => i.key === 'task:t1')); document.getElementById('inboxElement').value = inboxSheet.elementKey; })()`);
}

test('inboxSave: يحفظ بموافقة المعلم، بالأثر المطلوب، ويربط المهمة بالشاهد', async () => {
  const log = [];
  const app = inboxApp(SEED(), log);
  await openTaskSheet(app);
  assert.ok(runInAppContext(app, 'inboxSheet && inboxSheet.draft.title'), 'الورقة مفتوحة');
  /* بلا أثر: لا حفظ */
  await runInAppContext(app, `document.getElementById('inboxQual').value = ''; inboxSave()`);
  assert.equal(log.filter(l => l.table === 'shawahid' && l.op === 'insert').length, 0);
  assert.ok(app.__toasts.some(t => /الأثر/.test(t)));
  await runInAppContext(app, `document.getElementById('inboxQual').value = 'تفاعل الطلاب'; inboxSave()`);
  const ins = log.filter(l => l.table === 'shawahid' && l.op === 'insert');
  assert.equal(ins.length, 1);
  const rec = ins[0].rows[0];
  assert.equal(rec.user_id, 'u1');
  assert.equal(rec.source_type, 'task');
  assert.equal(rec.qual_impact, 'تفاعل الطلاب');
  assert.equal(rec.element_key, 'تنوع أساليب التقويم');
  assert.match(rec.source_note, /رُصدت درجات 1 من 2/);
  const link = log.find(l => l.table === 'classroom_tasks' && l.op === 'update');
  assert.equal(link.values.shahid_id, rec.id);
  assert.ok(link.filters.some(([op, c, v]) => op === 'eq' && c === 'teacher_id' && v === 'u1'));
});

test('inboxSave: نقرتان متتاليتان = إدراج واحد، و23505 (حُفظ من تبويب آخر) يكمل الربط بلا تكرار', async () => {
  const log = [];
  const app = inboxApp(SEED(), log);
  await openTaskSheet(app);
  await runInAppContext(app, `document.getElementById('inboxQual').value = 'أثر'; Promise.all([inboxSave(), inboxSave()])`);
  assert.equal(log.filter(l => l.table === 'shawahid' && l.op === 'insert').length, 1, 'الحارس inboxBusy');

  const log2 = [];
  const seed = SEED();
  seed.shawahid = [];
  const app2 = inboxApp(seed, log2, { fail: (table, op, values) => {
    if(table === 'shawahid' && op === 'insert'){ seed.shawahid.push(Object.assign({}, values)); return { data: null, error: { code: '23505', message: 'duplicate key' } }; }
    return null;
  } });
  await openTaskSheet(app2);
  await runInAppContext(app2, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  const read = log2.find(l => l.table === 'shawahid' && l.op === 'select');
  assert.ok(read && read.filters.some(([op, c, v]) => op === 'eq' && c === 'user_id' && v === 'u1'), 'قراءة الموجود بتصفية المعلم');
  assert.ok(log2.some(l => l.table === 'classroom_tasks' && l.op === 'update'), 'الربط اكتمل على الشاهد الموجود');
});

test('إخفاء عمل: يُحفظ بجدول التجاهل باسم المعلم وبمفتاح البند', async () => {
  const log = [];
  const app = inboxApp(SEED(), log);
  await openTaskSheet(app);
  await runInAppContext(app, 'inboxDismiss()');
  const up = log.find(l => l.table === 'classroom_attention_dismissals' && l.op === 'upsert');
  assert.deepEqual({ t: up.rows[0].teacher_id, r: up.rows[0].rule_key, s: up.rows[0].subject_key }, { t: 'u1', r: 'shahid_inbox', s: 'task:t1' });
});

/* ============ الشاشة والتكامل ============ */

test('الشاشة: hideAllMainViews وإظهار حاويتها صراحةً، ومسجّلة بالعنوان والإخفاء', () => {
  const src = read('app/app-51-shahid-inbox.js');
  const show = src.slice(src.indexOf('async function showInbox'), src.indexOf('function inboxRowHtml'));
  assert.match(show, /hideAllMainViews\(\)/);
  assert.match(show, /getElementById\('inboxView'\)\.style\.display = 'block'/);
  assert.match(read('app/app-04-academic-crm.js'), /getElementById\('inboxView'\)\.style\.display = 'none'/);
  assert.match(read('app/app-03-auth-home-risk.js'), /TOP_TITLE_VIEWS = \[[^\]]*'inboxView'/);
  assert.match(read('app/app-03-auth-home-risk.js'), /inboxResetState\(\)/, 'تصفير عند دخول حساب');
  assert.match(read('index.html'), /id="inboxView"/);
});

test('saveShahid: الشاهد المفتوح من عمل (المسارات الأربعة) يحمل نوع مصدره', () => {
  const src = read('app/app-09-shahid-form.js');
  assert.match(src, /programSessionContext \? 'program_session' : planShahidContext \? 'lesson_plan'\s*: taskShahidContext \? 'task' : followupShahidContext \? 'followup'/);
  assert.match(src, /insertShahidWithSource\(record\)/);
});

test('SQL: عمودا المصدر بقيدهما في ملف التحديثات ومرآة buildSchemaSql', () => {
  const sql = read('sql-updates-run-in-supabase.sql');
  const blk = sql.slice(sql.indexOf('-- ============ ختم مصدر الشاهد'), sql.indexOf('-- ============ استبانة رضا المستفيدين'));
  assert.match(blk, /add column if not exists source_type text/);
  assert.match(blk, /source_type in \('lesson_plan', 'program_session', 'task', 'followup', 'survey', 'lessons_month', 'test_analysis', 'rubric_test'\)/);
  assert.match(blk, /create unique index if not exists shawahid_source_ref_key on public\.shawahid\(user_id, source_ref\) where source_ref is not null/);
  assert.match(blk, /char_length\(source_note\) <= 200/);
  const app = loadApp();
  assert.ok(app.buildSchemaSql().includes(blk.trim()), 'المرآة حرفية');
  /* القيد يطابق ما يكتبه التطبيق */
  const types = Object.keys(runInAppContext(app, 'SHAHID_SOURCE_LABELS'));
  types.forEach(t => assert.match(blk, new RegExp(`'${t}'`)));
});

test('سباق: عمل وُثّق من جهاز آخر أثناء فتح الورقة = لا شاهد مكرر (قراءة أحدث حالة قبل الحفظ)', async () => {
  const log = [];
  const seed = SEED();
  const app = inboxApp(seed, log);
  await openTaskSheet(app);
  seed.classroom_tasks.find(t => t.id === 't1').shahid_id = 'from-other-device';
  await runInAppContext(app, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  assert.equal(log.filter(l => l.table === 'shawahid' && l.op === 'insert').length, 0);
  assert.ok(app.__toasts.some(t => /وُثّق من قبل/.test(t)));
});

test('سباق: تحميل بطاقة الدخول المتأخر لا يبدّل بنود القائمة المرسومة', async () => {
  const app = inboxApp(SEED(), []);
  await runInAppContext(app, `(async () => { inboxItems = [{ key: 'drawn' }]; await refreshInboxEntries(); })()`);
  assert.equal(runInAppContext(app, 'inboxItems.length === 1 && inboxItems[0].key'), 'drawn');
  assert.equal(runInAppContext(app, `document.getElementById('homeInboxCard').style.display`), 'block', 'البطاقة نفسها تُرسم');
});

/* ============ المرحلة الثانية: مصادر بمرجع (استبانة، شهر رصد، تحليل اختبار، سلّم تقدير) ============ */

test('inboxLessonMonths: الأشهر المنتهية فقط وبحدّ أدنى من الحصص', () => {
  const app = loadApp();
  const ls = [];
  for(let i = 1; i <= 12; i++) ls.push({ section_id: 'S', lesson_date: '2026-09-' + String(i).padStart(2, '0') });
  for(let i = 1; i <= 4; i++) ls.push({ section_id: 'S', lesson_date: '2026-10-0' + i });
  for(let i = 1; i <= 15; i++) ls.push({ section_id: 'S', lesson_date: '2026-11-' + String(i).padStart(2, '0') });
  const out = app.inboxLessonMonths(ls, '2026-11-16', 10);
  assert.deepEqual(J(out.map(m => m.month)), ['2026-09'], 'أكتوبر أقل من الحد، ونوفمبر لم ينتهِ');
});

test('buildLessonsMonthShahidDraft: أرقام الرصد فقط، بلا إجراء غير مسجّل', () => {
  const app = loadApp();
  const d = app.buildLessonsMonthShahidDraft({ month: '2026-09', lessons: [
    { section_id: 'A', lesson_date: '2026-09-01' }, { section_id: 'A', lesson_date: '2026-09-02' }, { section_id: 'B', lesson_date: '2026-09-02' }
  ], sectionLabel: id => 'ش' + id });
  assert.match(d.title, /سبتمبر 2026/);
  assert.match(d.description, /رصدتُ 3 حصص .*في يومين دراسيين ولـشعبتين\./);
  assert.match(d.quant, /^3 حصص مرصودة في يومين/);
  assert.match(d.quant, /شA: حصتان/);
  assert.doesNotMatch(d.description + d.quant + d.sourceNote, /\d+ (حصة|يومًا|شعب)\b/, 'لا «3 حصة» ولا «2 يومًا»');
  assert.equal(d.date, '2026-09-02');
  assert.equal(d.steps.length, 0);
});

test('buildTestAnalysisShahidDraft: التصنيف بحدود المعلم، والفارغ لا يُحسب صفرًا', () => {
  const app = loadApp();
  const d = app.buildTestAnalysisShahidDraft({ column: { name: 'اختبار 1', max_score: 10, measures: 'القراءة' },
    scores: [2, 5, 6, 9, 10, null], rules: { pass: 60, top: 90 }, sectionLabel: 'ش', date: '2026-10-01' });
  assert.match(d.description, /لـ5 طلاب/);
  assert.match(d.description, /يقيس: القراءة/);
  assert.match(d.quant, /ضعاف: 2 · متوسطون: 1 · متفوقون: 2/);
  assert.match(d.quant, /المتوسط 6.4 من 10 \(64%\)/);
  assert.equal(d.reflection, '', 'لا تفسير ولا توصية مخترعة');
});

test('buildRubricTestShahidDraft: الإتقان لكل معيار (كامل أو كبير) وأضعف معيار', () => {
  const app = loadApp();
  const d = app.buildRubricTestShahidDraft({ column: { name: 'قراءة' }, criteria: [{ id: 'k1', name: 'الطلاقة', points: 2, position: 1 }, { id: 'k2', name: 'الدقة', points: 1, position: 0 }],
    marks: [{ criterion_id: 'k1', student_id: 'a', level: 0 }, { criterion_id: 'k1', student_id: 'b', level: 1 }, { criterion_id: 'k2', student_id: 'a', level: 3 }, { criterion_id: 'k2', student_id: 'b', level: 0 }] });
  assert.deepEqual(J(d.steps), ['الدقة (1 درجة)', 'الطلاقة (2 درجات)']);
  assert.match(d.quant, /الطلاقة: أتقنه 2 من 2/);
  assert.match(d.reflection, /«الدقة» \(أتقنه 1 من 2\)/);
});

test('buildSurveyShahidDraft: من التحليل نفسه (svAnalyze)، والعنصر بحسب الجهة', () => {
  const app = loadApp();
  const questions = [{ id: 'q1', type: 'rating', label: 'التواصل' }, { id: 'q2', type: 'rating', label: 'الواجبات' }];
  const an = { ok: true, valid: 6, invalid: 0, items: [
    { id: 'q1', type: 'rating', label: 'التواصل', n: 6, avg: 4.5 }, { id: 'q2', type: 'rating', label: 'الواجبات', n: 6, avg: 3.2 }] };
  const d = app.buildSurveyShahidDraft({ campaign: { title: 'رضا الفصل الأول', audience: 'guardian', questions }, analysis: an, sent: 20, sections: 2, date: '2026-10-05' });
  assert.equal(d.elementKey, 'التفاعل مع أولياء الأمور');
  assert.match(d.quant, /6 ردود من 20 رابطًا أُرسلت \(30%\)/);
  assert.match(d.quant, /التواصل: 4.5 من 5/);
  assert.match(d.reflection, /«الواجبات» \(3.2 من 5\)/);
  assert.match(d.description, /لا تُربط بأسماء/);
});

function seedPhase2(){
  const s = SEED();
  s.shawahid = [{ user_id: 'u1', source_ref: 'survey:old' }, { user_id: 'u2', source_ref: 'survey:c1' }];
  const Q = [{ id: 'q1', type: 'rating', label: 'التواصل', required: true }];
  s.survey_campaigns = [
    { id: 'c1', teacher_id: 'u1', title: 'رضا', audience: 'guardian', questions: Q, min_results: 3, created_at: '2026-10-01T00:00:00Z' },
    { id: 'old', teacher_id: 'u1', title: 'موثّقة', audience: 'guardian', questions: Q, min_results: 1, created_at: '2026-09-01T00:00:00Z' },
    { id: 'few', teacher_id: 'u1', title: 'قليلة', audience: 'guardian', questions: Q, min_results: 5, created_at: '2026-09-01T00:00:00Z' },
    { id: 'bad', teacher_id: 'u1', title: 'ردود غير صالحة', audience: 'guardian', questions: Q, min_results: 3, created_at: '2026-09-01T00:00:00Z' }
  ];
  s.survey_responses = [1, 2, 3].map(i => ({ id: 'r' + i, teacher_id: 'u1', campaign_id: 'c1', answers: { q1: 4 } }))
    .concat([{ id: 'r9', teacher_id: 'u1', campaign_id: 'old', answers: { q1: 5 } }, { id: 'r8', teacher_id: 'u1', campaign_id: 'few', answers: { q1: 5 } }])
    .concat([1, 2, 3].map(i => ({ id: 'b' + i, teacher_id: 'u1', campaign_id: 'bad', answers: { q1: 9 } })));
  s.classroom_lessons = [];
  const last = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d; })();
  const ym = last.getFullYear() + '-' + String(last.getMonth() + 1).padStart(2, '0');
  for(let i = 1; i <= 10; i++) s.classroom_lessons.push({ id: 'l' + i, teacher_id: 'u1', section_id: 'S', lesson_date: ym + '-' + String(i).padStart(2, '0') });
  s.classroom_grade_columns = [
    { id: 'T1', teacher_id: 'u1', section_id: 'S', academic_year: '1448-1449', semester: 1, category: 'tests', name: 'اختبار', max_score: 10, tool_id: null, created_at: '2026-10-01T00:00:00Z' },
    { id: 'T2', teacher_id: 'u1', section_id: 'S', academic_year: '1448-1449', semester: 1, category: 'tests', name: 'قليل', max_score: 10, tool_id: null }
  ];
  s.classroom_grade_scores = [1, 2, 3, 4, 5].map(i => ({ id: 'g' + i, teacher_id: 'u1', column_id: 'T1', student_id: 's' + i, score: i * 2 }))
    .concat([{ id: 'g9', teacher_id: 'u1', column_id: 'T2', student_id: 's1', score: 5 }]);
  s.classroom_rubric_criteria = [{ id: 'k1', teacher_id: 'u1', column_id: 'T1', name: 'الدقة', points: 10 }];
  return { s, ym };
}

function phase2App(seed, log, opts){
  const app = inboxApp(seed, log, opts);
  runInAppContext(app, `crmAttentionTerm = () => ({ year: '1448-1449', semester: 1 }); gradeColumnVisible = () => true;
    const els = getElementsOrder(); getElementsOrder = () => els.concat([{ key: 'تحليل نتائج المتعلمين وتشخيص مستوياتهم', label: 'تحليل النتائج (10%)' }]);`);
  return app;
}

test('المرحلة الثانية: الاستبانة المكتملة، الشهر المنتهي، الاختبار وسلّمه — والموثّق بمرجعه يُستبعد', async () => {
  const log = [];
  const { s, ym } = seedPhase2();
  const app = phase2App(s, log);
  const res = await runInAppContext(app, 'loadInboxItems()');
  const keys = J(res.items.map(i => i.key));
  assert.ok(keys.includes('survey:c1'), 'وصلت ردودها للحد');
  assert.ok(!keys.includes('survey:old'), 'موثّقة بمرجعها');
  assert.ok(!keys.includes('survey:few'), 'لم تبلغ الحد');
  assert.ok(!keys.includes('survey:bad'), 'المراجع المستقل (3): ثلاثة ردود غير صالحة لا تُحسب — وإلا ظهرت استبانة لا تُفتح ورقتها');
  assert.ok(keys.includes('lessons_month:' + ym));
  assert.ok(keys.includes('test_analysis:T1'));
  assert.ok(keys.includes('rubric_test:T1'));
  assert.ok(!keys.includes('test_analysis:T2'), 'أقل من 5 طلاب');
  const owner = { lesson_plans: 'user_id', activity_programs: 'user_id', shawahid: 'user_id' };
  log.filter(l => l.op === 'select').forEach(l => {
    const col = owner[l.table] || 'teacher_id';
    assert.ok(l.filters.some(([op, c, v]) => op === 'eq' && c === col && v === 'u1'), 'تصفية المعلم: ' + l.table);
  });
});

test('المرحلة الثانية: قبل إضافة عمود المرجع لا تُقترح مصادرها (لا تكرار) وتبقى المصادر الأربعة', async () => {
  const { s } = seedPhase2();
  const app = phase2App(s, [], { fail: (table, op) => table === 'shawahid' && op === 'select' ? { data: null, error: { code: '42703', message: 'column shawahid.source_ref does not exist' } } : null });
  const res = await runInAppContext(app, 'loadInboxItems()');
  const keys = J(res.items.map(i => i.key));
  assert.ok(!keys.some(k => /^(survey|lessons_month|test_analysis|rubric_test):/.test(k)));
  assert.ok(keys.includes('task:t1'));
});

test('حفظ مصدر بمرجع: source_ref = مفتاح البند، والموثّق من جهاز آخر لا يُكرَّر', async () => {
  const log = [];
  const { s } = seedPhase2();
  const app = phase2App(s, log);
  await runInAppContext(app, `(async () => { const r = await loadInboxItems(); inboxItems = r.items; document.getElementById('inboxView').style.display = 'block';
    await inboxOpen(inboxItems.findIndex(i => i.key === 'test_analysis:T1')); document.getElementById('inboxElement').value = inboxSheet.elementKey; })()`);
  assert.ok(runInAppContext(app, 'inboxSheet && inboxSheet.draft.title'), 'الورقة مفتوحة');
  await runInAppContext(app, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  const ins = log.filter(l => l.table === 'shawahid' && l.op === 'insert');
  assert.equal(ins.length, 1);
  assert.equal(ins[0].rows[0].source_ref, 'test_analysis:T1');
  assert.equal(ins[0].rows[0].source_type, 'test_analysis');

  const log2 = [];
  const p2 = seedPhase2();
  const app2 = phase2App(p2.s, log2);
  await runInAppContext(app2, `(async () => { const r = await loadInboxItems(); inboxItems = r.items; document.getElementById('inboxView').style.display = 'block';
    await inboxOpen(inboxItems.findIndex(i => i.key === 'test_analysis:T1')); document.getElementById('inboxElement').value = inboxSheet.elementKey; })()`);
  p2.s.shawahid.push({ id: 'other', user_id: 'u1', source_ref: 'test_analysis:T1' });
  await runInAppContext(app2, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  assert.equal(log2.filter(l => l.table === 'shawahid' && l.op === 'insert').length, 0);
});

test('«تعديل كامل» لمصدر بمرجع: saveShahid يحمل المرجع ويُصفَّر مع شاهد جديد', () => {
  const src = read('app/app-09-shahid-form.js');
  assert.match(src, /record\.source_ref = inboxRefContext\.sourceRef/);
  const start = src.slice(src.indexOf('function startNewShahid'), src.indexOf('function addShahidForElement'));
  assert.match(start, /inboxRefContext = null/);
});


/* ============ إصلاحات المراجعة المستقلة ============ */

test('مراجعة (2): نص النموذج الجاهز لا يُعبَّأ في ورقة الخطة، والأثر يبدأ فارغًا لكل مصدر', async () => {
  const seed = SEED();
  seed.lesson_plans[0].template_name = 'تصحيح الأعمال ورصد الدرجات في وقتها';
  seed.lesson_plans[0].element_key = 'أداء الواجبات الوظيفية';
  const app = inboxApp(seed, []);
  runInAppContext(app, `SHAHID_TEMPLATES['أداء الواجبات الوظيفية'] = [{ name: 'تصحيح الأعمال ورصد الدرجات في وقتها', quant: 'رصد 35 طالبًا', qual: 'لا استفسارات', reflection: 'مثال' }];`);
  const sheet = await runInAppContext(app, `(async () => { const r = await loadInboxItems(); return inboxPrepareSheet(r.items.find(i => i.key === 'plan:p1')); })()`);
  assert.equal(sheet.draft.quant, '');
  assert.equal(sheet.draft.qual, '');
  assert.equal(sheet.draft.reflection, '');
  assert.equal(sheet.qual, '');
  const fsheet = await runInAppContext(app, `(async () => { const r = await loadInboxItems(); return inboxPrepareSheet(r.items.find(i => i.key === 'followup:g1')); })()`);
  assert.equal(fsheet.qual, '', 'لا «النتيجة بحكم المعلم» تغني عن كتابة الأثر');
});

test('مراجعة (9): متابعة فردية لطالب غير نشط لا تُقترح، كبطاقة الانتباه', async () => {
  const seed = SEED();
  seed.classroom_followups.push({ id: 'f9', teacher_id: 'u1', group_id: null, section_id: 'S', reason_type: 'absence', reason_text: 'غياب', status: 'closed', outcome: 'improved', closed_at: daysAgo(3) + 'T00:00:00Z', shahid_id: null, student_id: 'gone' });
  seed.classroom_followups.push({ id: 'f8', teacher_id: 'u1', group_id: null, section_id: 'S', reason_type: 'absence', reason_text: 'غياب', status: 'closed', outcome: 'improved', closed_at: daysAgo(3) + 'T00:00:00Z', shahid_id: null, student_id: 'a' });
  seed.classroom_students.push({ id: 'gone', teacher_id: 'u1', full_name: 'منقول', is_active: false });
  const app = inboxApp(seed, []);
  const keys = J((await runInAppContext(app, 'loadInboxItems()')).items.map(i => i.key));
  assert.ok(!keys.includes('followup:f9'));
  assert.ok(keys.includes('followup:f8'));
});

test('مراجعة (3): عمل لا تُفتح ورقته يُعرض إخفاؤه (لا يبقى عالقًا)', async () => {
  const log = [];
  const seed = SEED();
  const app = inboxApp(seed, log);
  await runInAppContext(app, `(async () => { const r = await loadInboxItems(); inboxItems = r.items; document.getElementById('inboxView').style.display = 'block'; })()`);
  seed.classroom_tasks = seed.classroom_tasks.filter(t => t.id !== 't1'); /* حُذفت المهمة بعد عرض القائمة */
  await runInAppContext(app, `inboxOpen(inboxItems.findIndex(i => i.key === 'task:t1'))`);
  const up = log.find(l => l.table === 'classroom_attention_dismissals' && l.op === 'upsert');
  assert.ok(up && up.rows[0].subject_key === 'task:t1' && up.rows[0].teacher_id === 'u1');
  assert.equal(runInAppContext(app, 'inboxSheet'), null);
});

test('مراجعة (5): خطأ شبكة بعد حفظ فعلي = لا حذف للصور المرفوعة، ويُكمل الربط', async () => {
  const log = [];
  const seed = SEED();
  seed.shawahid = [];
  const removed = [];
  const app = inboxApp(seed, log, { fail: (table, op, values) => {
    if(table === 'shawahid' && op === 'insert'){ seed.shawahid.push(Object.assign({}, values)); return { data: null, error: { message: 'Failed to fetch' } }; }
    return null;
  } });
  runInAppContext(app, `compressImage = async f => f;`);
  const sb = runInAppContext(app, 'sb');
  sb.storage.from = () => ({ upload: async () => ({ error: null }), getPublicUrl: p => ({ data: { publicUrl: 'https://x.supabase.co/storage/v1/object/public/shawahid-photos/' + p } }), remove: async (paths) => { removed.push(...paths); return {}; } });
  await openTaskSheet(app);
  await runInAppContext(app, `inboxSheet.files.push({ name: 'a.jpg', type: 'image/jpeg', size: 10 }); document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  assert.equal(removed.length, 0, 'الصور لشاهد محفوظ فعلًا');
  assert.ok(log.some(l => l.table === 'classroom_tasks' && l.op === 'update'), 'الربط اكتمل');
});

test('مراجعة (6): لا إرفاق ولا تبديل ولا رجوع أثناء الحفظ', () => {
  const app = inboxApp(SEED(), []);
  runInAppContext(app, `inboxSheet = { item: { type: 'followup', key: 'k' }, files: [], draft: { title: 't', steps: [] }, showNames: false, members: [], actions: [] }; inboxBusy = true;`);
  runInAppContext(app, `inboxAddFiles({ files: [{ name: 'x.jpg', type: 'image/jpeg', size: 1 }], value: 'x' }); inboxSetNames(true); inboxBackToList();`);
  assert.equal(runInAppContext(app, 'inboxSheet.files.length'), 0);
  assert.equal(runInAppContext(app, 'inboxSheet.showNames'), false);
  assert.ok(runInAppContext(app, 'inboxSheet !== null'));
});

test('مراجعة (7): «تعديل كامل» للمتابعة يحمل اختيار الأسماء، والمرجع يُحفظ مع مسودة النموذج ويُستعاد', () => {
  assert.match(read('app/app-51-shahid-inbox.js'), /openShahidDraftFromFollowups\(it\.ref\.followupIds, it\.ref\.groupId, s\.showNames === true\)/);
  assert.match(read('app/app-16-attention-followups.js'), /const showNames = forceShowNames === true \|\|/);
  const app = loadApp({ currentUser: { id: 'u1' } });
  runInAppContext(app, `inboxRefContext = { sourceType: 'survey', sourceRef: 'survey:c1', sourceNote: 'n' };`);
  const d = runInAppContext(app, 'collectFormDraft()');
  assert.equal(d.inbox_ref.sourceRef, 'survey:c1');
  runInAppContext(app, `inboxRefContext = null; applyDraft(${JSON.stringify({ steps: [], inbox_ref: { sourceType: 'survey', sourceRef: 'survey:c1' } })});`);
  assert.equal(runInAppContext(app, 'inboxRefContext && inboxRefContext.sourceRef'), 'survey:c1');
  runInAppContext(app, `inboxRefContext = null; applyDraft(${JSON.stringify({ steps: [], inbox_ref: { sourceType: 'evil', sourceRef: 'x' } })});`);
  assert.equal(runInAppContext(app, 'inboxRefContext'), null, 'نوع غير معروف لا يُقبل من التخزين المحلي');
});

test('مراجعة (أ4): تبديل الحساب يفرّغ بطاقات المستخدم السابق فورًا', () => {
  const app = inboxApp(SEED(), []);
  runInAppContext(app, `document.getElementById('homeInboxCard').innerHTML = 'عمل سابق'; document.getElementById('homeInboxCard').style.display = 'block'; inboxResetState();`);
  assert.equal(runInAppContext(app, `document.getElementById('homeInboxCard').innerHTML`), '');
  assert.equal(runInAppContext(app, `document.getElementById('homeInboxCard').style.display`), 'none');
});

test('مراجعة (4): استرجاع شاهد وُثّق عمله ثانيةً يقول السبب الحقيقي', () => {
  const app = loadApp();
  assert.match(app.trashRestoreErrorMessage({ code: '23505', message: 'duplicate key value violates unique constraint "shawahid_source_ref_key"' }), /وُثّق بشاهد آخر بعد الحذف/);
  assert.match(app.trashRestoreErrorMessage({ code: '23505', message: 'duplicate key value violates unique constraint "shawahid_pkey"' }), /بنفس المعرّف/);
});

test('مراجعة (أ3): حلقة «تعطيل الحساب» في buildSchemaSql بعد إنشاء كل جداولها (التثبيت الجديد)', () => {
  const sql = loadApp().buildSchemaSql();
  const blkAt = sql.indexOf('-- فرض «تعطيل الحساب» من القاعدة نفسها');
  const loopAt = sql.indexOf("execute format('create policy %I on public.%I as restrictive", blkAt);
  const list = [...(/foreach v_t in array array\[([\s\S]*?)\] loop/.exec(sql.slice(blkAt))[1]).matchAll(/'([a-z_]+)'/g)].map(m => m[1]);
  assert.ok(blkAt > 0 && loopAt > blkAt && list.includes('portfolio_shares'));
  list.forEach(t => {
    const at = sql.indexOf('create table if not exists public.' + t + ' ');
    const at2 = sql.indexOf('create table if not exists public.' + t + '(');
    const created = Math.max(at, at2);
    if(created >= 0) assert.ok(created < loopAt, t + ' يُنشأ قبل الحلقة');
  });
});

/* ============ الأعمال المخفية: الإعادة ============ */

test('الأعمال المخفية: المخفي القائم يُعاد بقائمته، ولا يظهر بالقائمة الرئيسية', async () => {
  const seed = SEED();
  seed.classroom_attention_dismissals.push({ teacher_id: 'u1', rule_key: 'shahid_inbox', subject_key: 'plan:p1' });
  const app = inboxApp(seed, []);
  const res = await runInAppContext(app, 'loadInboxItems()');
  assert.ok(!J(res.items.map(i => i.key)).includes('plan:p1'));
  assert.deepEqual(J(res.hidden.map(i => i.key)).sort(), ['plan:p1', 'task:t-hidden'], 'المخفيان قائمان (المهمة مرصودة)');
});

test('إعادة عمل مخفي: حذف الإخفاء باسم المعلم وبمفتاحه، ويرجع للقائمة؛ ونقرتان = طلب واحد', async () => {
  const log = [];
  const seed = SEED();
  seed.classroom_attention_dismissals.push({ teacher_id: 'u1', rule_key: 'shahid_inbox', subject_key: 'plan:p1' });
  const app = inboxApp(seed, log);
  await runInAppContext(app, `(async () => { const r = await loadInboxItems(); inboxItems = r.items; inboxHidden = r.hidden; document.getElementById('inboxView').style.display = 'block'; })()`);
  await runInAppContext(app, `Promise.all([inboxRestoreHidden(0), inboxRestoreHidden(0)])`);
  const dels = log.filter(l => l.table === 'classroom_attention_dismissals' && l.op === 'delete');
  assert.equal(dels.length, 1);
  const f = dels[0].filters;
  [['teacher_id', 'u1'], ['subject_key', 'plan:p1']].forEach(([c, v]) =>
    assert.ok(f.some(([op, cc, vv]) => op === 'eq' && cc === c && vv === v), c));
  assert.ok(f.some(([op, cc, vv]) => op === 'in' && cc === 'rule_key' && J(vv).join() === 'shahid_inbox,shahid_inbox_later'), 'الإخفاء والتأجيل معًا');
  assert.ok(J(runInAppContext(app, 'inboxItems.map(i => i.key)')).includes('plan:p1'));
  assert.deepEqual(J(runInAppContext(app, 'inboxHidden.map(i => i.key)')), ['task:t-hidden'], 'المعاد وحده يخرج');
});

test('الإخفاء ينقل العمل لقائمة «الأعمال المخفية» فورًا (يمكن إعادته بلا إعادة تحميل)', async () => {
  const app = inboxApp(SEED(), []);
  await openTaskSheet(app);
  await runInAppContext(app, 'inboxDismiss()');
  assert.ok(J(runInAppContext(app, 'inboxHidden.map(i => i.key)')).includes('task:t1'));
  assert.ok(!J(runInAppContext(app, 'inboxItems.map(i => i.key)')).includes('task:t1'));
});

/* ============ بطاقة الدليل في الحفظ ============ */

async function saveWithCard(setup){
  const log = [];
  const uploads = [];
  const app = inboxApp(SEED(), log);
  runInAppContext(app, `compressImage = async f => f;`);
  const sbo = runInAppContext(app, 'sb');
  sbo.storage.from = () => ({ upload: async (path, file) => { uploads.push(file.name); return { error: null }; }, getPublicUrl: p => ({ data: { publicUrl: 'https://x.supabase.co/storage/v1/object/public/shawahid-photos/' + p } }), remove: async () => ({}) });
  await openTaskSheet(app);
  runInAppContext(app, setup);
  await runInAppContext(app, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  return { app, log, uploads };
}

test('بطاقة الدليل: تُرفق افتراضيًا أول صورة', async () => {
  const { uploads, log, app } = await saveWithCard(`renderEvidenceCardFile = async () => ({ name: 'evidence-card.jpg', type: 'image/jpeg' }); inboxSheet.files.push({ name: 'mine.jpg', type: 'image/jpeg', size: 1 });`);
  assert.deepEqual(uploads, ['evidence-card.jpg', 'mine.jpg']);
  assert.equal(log.filter(l => l.table === 'shawahid' && l.op === 'insert')[0].rows[0].photo_urls.length, 2);
  assert.equal(runInAppContext(app, 'true'), true);
});

test('بطاقة الدليل: إزالتها = لا تُرفع، وفشل رسمها لا يمنع الحفظ', async () => {
  const off = await saveWithCard(`renderEvidenceCardFile = async () => ({ name: 'evidence-card.jpg' }); inboxBusy = false; inboxToggleCard();`);
  assert.deepEqual(off.uploads, []);
  assert.equal(off.log.filter(l => l.table === 'shawahid' && l.op === 'insert').length, 1);
  const bad = await saveWithCard(`renderEvidenceCardFile = async () => { throw new Error('no canvas'); };`);
  assert.equal(bad.log.filter(l => l.table === 'shawahid' && l.op === 'insert').length, 1, 'الشاهد حُفظ');
  assert.ok(bad.app.__toasts.some(t => /تعذّر رسم بطاقة الدليل/.test(t)));
});

test('بطاقة الدليل: لكل مصدر بطاقة، ومفعّلة افتراضيًا', async () => {
  const app = inboxApp(SEED(), []);
  const kinds = await runInAppContext(app, `(async () => { const r = await loadInboxItems(); const out = {};
    for(const it of r.items){ const s = await inboxPrepareSheet(it); out[it.type] = !!(s.card && s.cardOn); } return out; })()`);
  assert.deepEqual(J(kinds), { task: true, lesson_plan: true, followup: true, program_session: true });
});

test('صفحة التقرير: غير مُرفقة افتراضيًا، وعند اختيارها تأتي بعد البطاقة وقبل صور المعلم، وفشلها لا يمنع الحفظ', async () => {
  const log = [];
  const uploads = [];
  const { s } = seedPhase2();
  const app = phase2App(s, log);
  runInAppContext(app, `compressImage = async f => f; renderEvidenceCardFile = async () => ({ name: 'evidence-card.jpg' }); renderInboxReportFile = async () => ({ name: 'report-page.jpg' });`);
  const sbo = runInAppContext(app, 'sb');
  sbo.storage.from = () => ({ upload: async (p, f) => { uploads.push(f.name); return { error: null }; }, getPublicUrl: p => ({ data: { publicUrl: 'https://x.supabase.co/storage/v1/object/public/shawahid-photos/' + p } }), remove: async () => ({}) });
  await runInAppContext(app, `(async () => { const r = await loadInboxItems(); inboxItems = r.items; document.getElementById('inboxView').style.display = 'block';
    await inboxOpen(inboxItems.findIndex(i => i.key === 'test_analysis:T1')); document.getElementById('inboxElement').value = inboxSheet.elementKey; })()`);
  assert.equal(runInAppContext(app, 'inboxSheet.report.kind'), 'section');
  assert.equal(runInAppContext(app, 'inboxSheet.reportOn'), false, 'باختيار المعلم');
  assert.ok(J(runInAppContext(app, 'inboxSheet.report.students.map(x => x.full_name)')).every(n => n === 'طالب'), 'لا أسماء تصل للتقرير');
  runInAppContext(app, `inboxToggleReport(); inboxSheet.files.push({ name: 'mine.jpg', type: 'image/jpeg', size: 1 });`);
  await runInAppContext(app, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  assert.deepEqual(uploads, ['evidence-card.jpg', 'report-page.jpg', 'mine.jpg']);

  const log2 = [];
  const p2 = seedPhase2();
  const app2 = phase2App(p2.s, log2);
  runInAppContext(app2, `renderEvidenceCardFile = async () => { throw new Error('x'); }; renderInboxReportFile = async () => { throw new Error('x'); };`);
  await runInAppContext(app2, `(async () => { const r = await loadInboxItems(); inboxItems = r.items; document.getElementById('inboxView').style.display = 'block';
    await inboxOpen(inboxItems.findIndex(i => i.key === 'test_analysis:T1')); document.getElementById('inboxElement').value = inboxSheet.elementKey; inboxToggleReport(); })()`);
  await runInAppContext(app2, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  assert.equal(log2.filter(l => l.table === 'shawahid' && l.op === 'insert').length, 1);
  assert.ok(app2.__toasts.some(t => /تعذّر تجهيز صفحة التقرير/.test(t)));
});

/* ============ مراجعة شاملة (2026-11-28): لا شاهد مكرر لعمل واحد ============ */

test('مسودة النموذج تحفظ ربط الخطة/المهمة/المتابعة وشعبة الحصة، وتستعيدها لشاهد جديد فقط وبمعرّفات سليمة', () => {
  const app = loadApp({ currentUser: { id: 'u1' } });
  runInAppContext(app, `planShahidContext = { planId: 'p1' }; taskShahidContext = { taskId: 't1' };
    followupShahidContext = { followupIds: ['f1', 'f2'] }; programSessionContext = { programId: 'PR', sessionNo: 2, sectionId: 'S' };`);
  const d = J(runInAppContext(app, 'collectFormDraft()'));
  assert.deepEqual(d.plan_ctx, { planId: 'p1' });
  assert.deepEqual(d.task_ctx, { taskId: 't1' });
  assert.deepEqual(d.followup_ctx, { followupIds: ['f1', 'f2'], groupId: null });
  assert.equal(d.program_section_id, 'S');

  runInAppContext(app, `planShahidContext = null; taskShahidContext = null; followupShahidContext = null; programSessionContext = null;
    applyDraft(${JSON.stringify(Object.assign({}, d, { editingId: null }))});`);
  assert.equal(runInAppContext(app, 'planShahidContext && planShahidContext.planId'), 'p1');
  assert.equal(runInAppContext(app, 'taskShahidContext && taskShahidContext.taskId'), 't1');
  assert.deepEqual(J(runInAppContext(app, 'followupShahidContext.followupIds')), ['f1', 'f2']);
  assert.equal(runInAppContext(app, 'programSessionContext.sectionId'), 'S', 'الحصة لشعبتها لا كلها');

  /* تعديل شاهد قائم: لا ربط جديد؛ ومعرّف غير سليم من التخزين المحلي لا يُقبل */
  runInAppContext(app, `applyDraft(${JSON.stringify(Object.assign({}, d, { editingId: 'old' }))});`);
  assert.equal(runInAppContext(app, 'planShahidContext'), null);
  assert.equal(runInAppContext(app, 'taskShahidContext'), null);
  runInAppContext(app, `editingId = null; applyDraft(${JSON.stringify({ steps: [], task_ctx: { taskId: "x');alert(1)//" }, followup_ctx: { followupIds: [{}, 'f9'] } })});`);
  assert.equal(runInAppContext(app, 'taskShahidContext'), null);
  assert.deepEqual(J(runInAppContext(app, 'followupShahidContext.followupIds')), ['f9']);

  /* مرجع المصادر الأولى يُستعاد بنوعه، ومرجع لا يطابق نوعه يُرفض */
  runInAppContext(app, `editingId = null; inboxRefContext = null; applyDraft(${JSON.stringify({ steps: [], inbox_ref: { sourceType: 'task', sourceRef: 'task:t1' } })});`);
  assert.equal(runInAppContext(app, 'inboxRefContext && inboxRefContext.sourceRef'), 'task:t1');
  runInAppContext(app, `editingId = null; inboxRefContext = null; applyDraft(${JSON.stringify({ steps: [], inbox_ref: { sourceType: 'task', sourceRef: 'plan:p1' } })});`);
  assert.equal(runInAppContext(app, 'inboxRefContext'), null);
});

test('استعادة مسودة: عمل وُثّق من مكان آخر بعد حفظها لا يُربط ثانية (تصفية المعلم صراحةً)', async () => {
  const log = [];
  const seed = SEED();
  seed.classroom_tasks.find(t => t.id === 't-done').shahid_id = 'sh';
  const app = inboxApp(seed, log);
  runInAppContext(app, `taskShahidContext = { taskId: 't1' };`);
  assert.equal(await runInAppContext(app, 'draftWorkStillPending()'), true);
  runInAppContext(app, `taskShahidContext = { taskId: 't-done' };`);
  assert.equal(await runInAppContext(app, 'draftWorkStillPending()'), false);
  runInAppContext(app, `taskShahidContext = null; planShahidContext = { planId: 'p-other' };`);
  assert.equal(await runInAppContext(app, 'draftWorkStillPending()'), false, 'خطة معلم آخر = غير موجودة');
  const q = log.filter(l => l.op === 'select' && (l.table === 'classroom_tasks' || l.table === 'lesson_plans'));
  assert.ok(q.length && q.every(l => l.filters.some(([op, c, v]) => op === 'eq' && (c === 'teacher_id' || c === 'user_id') && v === 'u1')));
});

test('حذف شاهد ثم استرجاعه: يُلتقط عمله المربوط ويُعاد ربطه — فقط ما بقي بلا شاهد وبتصفية المعلم', async () => {
  const log = [];
  const seed = SEED();
  seed.lesson_plans.push({ id: 'pd', user_id: 'u1', status: 'done', shahid_id: 'SH1' });
  seed.classroom_tasks.push({ id: 'tl', teacher_id: 'u1', shahid_id: 'SH1' });
  seed.classroom_followups.push({ id: 'fl', teacher_id: 'u1', shahid_id: 'SH1' }, { id: 'fx', teacher_id: 'u2', shahid_id: 'SH1' });
  const app = inboxApp(seed, log);
  const links = J(await runInAppContext(app, `readShahidSourceLinks('SH1', 'u1')`));
  assert.deepEqual(links, { planIds: ['pd'], taskIds: ['tl'], followupIds: ['fl'] }, 'أعمال المعلم فقط');
  assert.equal(await runInAppContext(app, `readShahidSourceLinks('none', 'u1')`), null);
  assert.match(read('app/app-09-shahid-form.js'), /const links = await readShahidSourceLinks\(id, uid\);\s*if\(links\)\{ meta\.shahidId = rec\.id; meta\.sourceLinks = links; \}/);

  log.length = 0;
  await runInAppContext(app, `trashAfterRestore({ kind: 'shahid', meta: { shahidId: 'SH1', sourceLinks: ${JSON.stringify(links)} } }, 'u1')`);
  const ups = log.filter(l => l.op === 'update');
  assert.deepEqual(ups.map(u => u.table).sort(), ['classroom_followups', 'classroom_tasks', 'lesson_plans']);
  ups.forEach(u => {
    assert.equal(u.values.shahid_id, 'SH1');
    assert.ok(u.filters.some(([op, c, v]) => op === 'eq' && (c === 'teacher_id' || c === 'user_id') && v === 'u1'), u.table + ': تصفية المعلم');
    assert.ok(u.filters.some(([op, c, v]) => op === 'is' && c === 'shahid_id' && v === null), u.table + ': لا كتابة فوق ربط شاهد آخر');
  });
  const pu = ups.find(u => u.table === 'lesson_plans');
  assert.equal(pu.values.status, 'done', 'الاسترجاع يعيد الخطة منفّذة');
  assert.ok(pu.filters.some(([op, c, v]) => op === 'in' && c === 'status' && J(v).join() === 'planned,done'), 'خطة ألغاها المعلم لا تُمسّ');

  /* استرجاع المسؤول لمعلم آخر: لا كتابة من هذا الجهاز؛ ومعرّفات غير سليمة تُتجاهل */
  log.length = 0;
  await runInAppContext(app, `trashAfterRestore({ kind: 'shahid', meta: { shahidId: 'SH1', sourceLinks: ${JSON.stringify(links)} } }, 'u2')`);
  await runInAppContext(app, `trashAfterRestore({ kind: 'shahid', meta: { shahidId: 'SH1', sourceLinks: { taskIds: ["a,b"], planIds: 'x' } } }, 'u1')`);
  assert.equal(log.filter(l => l.op === 'update').length, 0);
});

test('المصادر الأولى تحمل مرجع عملها: تبويب آخر وثّقه = تعارض على المرجع بلا شاهد مكرر ولا ربط فوقه', async () => {
  const log = [];
  const app = inboxApp(SEED(), log);
  await openTaskSheet(app);
  await runInAppContext(app, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  assert.equal(log.find(l => l.table === 'shawahid' && l.op === 'insert').rows[0].source_ref, 'task:t1');

  const log2 = [];
  const seed = SEED();
  seed.shawahid = [];
  const app2 = inboxApp(seed, log2, { fail: (table, op) => (table === 'shawahid' && op === 'insert')
    ? { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "shawahid_source_ref_key"' } } : null });
  runInAppContext(app2, `window.scrollTo = () => {};`);
  await openTaskSheet(app2);
  await runInAppContext(app2, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  assert.ok(!log2.some(l => l.table === 'classroom_tasks' && l.op === 'update'), 'لا ربط فوق شاهد التبويب الآخر');
  assert.ok(app2.__toasts.some(t => /^ok:.*وُثّق من قبل/.test(t)));
  assert.ok(!app2.__toasts.some(t => /تعذّر الحفظ/.test(t)), JSON.stringify(app2.__toasts));

  assert.equal(runInAppContext(app, `inboxSourceRef('program:PR:2:-')`), 'program:PR:2:-');
  assert.equal(runInAppContext(app, `inboxSourceRef('task:a b')`), null, 'ما لا يقبله قيد العمود = بلا مرجع');
  /* «تعديل كامل» يحمل المرجع للنموذج، وsaveShahid يقبله لنفس النوع فقط */
  assert.match(read('app/app-51-shahid-inbox.js'), /inboxRefContext = \{ sourceType: it\.type, sourceRef: inboxSourceRef\(it\.key\)/);
  assert.match(read('app/app-09-shahid-form.js'), /inboxRefContext && \(sourceType \? inboxRefContext\.sourceType === sourceType\s*: \(typeof INBOX_REF_TYPES !== 'undefined' && INBOX_REF_TYPES\.includes\(inboxRefContext\.sourceType\)\)\)/);
});

test('الصور: نتيجة حفظ مجهولة (ضاع الرد وتعذّر التحقق) = لا حذف؛ وفشل رفع لا يترك صورًا يتيمة', async () => {
  const seed = SEED();
  const removed = [];
  const app = inboxApp(seed, [], { fail: (table, op) => {
    if(table === 'shawahid' && op === 'insert') return { data: null, error: { message: 'Failed to fetch' } };
    if(table === 'shawahid' && op === 'select') return { data: null, error: { message: 'Failed to fetch' } };
    return null;
  } });
  runInAppContext(app, `compressImage = async f => f; renderEvidenceCardFile = async () => { throw new Error('x'); };`);
  runInAppContext(app, 'sb').storage.from = () => ({ upload: async () => ({ error: null }), getPublicUrl: p => ({ data: { publicUrl: 'u/' + p } }), remove: async (paths) => { removed.push(...paths); return {}; } });
  await openTaskSheet(app);
  await runInAppContext(app, `inboxSheet.files.push({ name: 'a.jpg', type: 'image/jpeg', size: 10 }); document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  assert.equal(removed.length, 0, 'ربما حُفظ الشاهد بهذه الصور');
  assert.ok(app.__toasts.some(t => /تعذّر الحفظ/.test(t)));

  /* رفع يفشل سريعًا وآخر ينجح متأخرًا: يُحذف المتأخر أيضًا */
  const removed2 = [];
  const app2 = inboxApp(SEED(), []);
  runInAppContext(app2, `compressImage = async f => f; renderEvidenceCardFile = async () => { throw new Error('x'); };`);
  runInAppContext(app2, 'sb').storage.from = () => ({
    upload: (p, f) => f.name === 'bad.jpg' ? Promise.resolve({ error: { message: 'boom' } }) : new Promise(r => setTimeout(() => r({ error: null }), 30)),
    getPublicUrl: p => ({ data: { publicUrl: 'u/' + p } }), remove: async (paths) => { removed2.push(...paths); return {}; } });
  await openTaskSheet(app2);
  await runInAppContext(app2, `inboxSheet.files.push({ name: 'bad.jpg', type: 'image/jpeg', size: 1 }, { name: 'slow.jpg', type: 'image/jpeg', size: 1 }); document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  assert.equal(removed2.length, 1, 'الرفع المتأخر حُذف بعد اكتماله');
});

/* ============ المكاسب السريعة (2026-11-28): نصوص الورقة والقائمة ============ */

test('الورقة: مثال الأثر خاص بكل نوع، والأثر الكمي ظاهر افتراضيًا، وإبراز البطاقة = مُرفقة، و«أخفِه» محايد', async () => {
  const app = inboxApp(SEED(), []);
  await openTaskSheet(app);
  const html0 = runInAppContext(app, `document.getElementById('inboxBody').innerHTML`);
  assert.ok(html0.includes(`placeholder="${runInAppContext(app, 'INBOX_QUAL_HINTS.task')}"`), 'مثال المهمة');
  assert.doesNotMatch(html0, /تفاعل الطلاب أكثر/);
  const types = ['lesson_plan', 'program_session', 'task', 'followup', 'survey', 'lessons_month', 'test_analysis', 'rubric_test'];
  assert.ok(types.every(t => runInAppContext(app, `typeof INBOX_QUAL_HINTS[${JSON.stringify(t)}] === 'string'`)), 'مثال لكل مصدر');
  const html = runInAppContext(app, `document.getElementById('inboxBody').innerHTML`);
  assert.match(html, /<small>الأثر الكمي<\/small>/, 'أقوى دليل ظاهر بلا ضغط');
  assert.match(html, /class="tlx-chip is-on"[^>]*onclick="inboxToggleCard\(\)">✓ بطاقة الدليل/, 'المُبرز = المُرفق، كزر التقرير');
  assert.match(html, /id="inboxHideBtn" class="tlx-mi"/);
  assert.doesNotMatch(html, /id="inboxHideBtn" class="tlx-mi is-danger"/, 'الإخفاء يُستعاد — ليس أحمر');
  runInAppContext(app, `inboxToggleCard()`);
  assert.match(runInAppContext(app, `document.getElementById('inboxBody').innerHTML`), /class="tlx-chip"[^>]*onclick="inboxToggleCard\(\)">أرفق بطاقة الدليل/);
});

test('القائمة: النقص يُكتب بجانب عنصره («ينقصه 3 شواهد») بلا شارة غامضة، والحالة الفارغة تذكر كل المصادر', () => {
  const app = inboxApp(SEED(), []);
  const row = runInAppContext(app, `inboxRowHtml({ type: 'task', title: 'مهمة', sub: 'س', date: null, elementKey: 'تنوع أساليب التقويم', gap: 3 }, 0)`);
  assert.match(row, /تنوع أساليب التقويم — ينقصه 3 شواهد/);
  assert.doesNotMatch(row, /tlx-pill/);
  assert.match(runInAppContext(app, `inboxRowHtml({ type: 'task', title: 'مهمة', sub: 'س', date: null, elementKey: 'تنوع أساليب التقويم', gap: 1 }, 0)`), /ينقصه شاهد واحد/);
  assert.doesNotMatch(runInAppContext(app, `inboxRowHtml({ type: 'task', title: 'م', sub: 'س', date: null, elementKey: 'تنوع أساليب التقويم', gap: 0 }, 0)`), /ينقصه/);
  runInAppContext(app, `inboxItems = []; inboxHidden = []; renderInboxList();`);
  const empty = runInAppContext(app, `document.getElementById('inboxBody').innerHTML`);
  assert.match(empty, /استبانات الرضا/);
  assert.match(empty, /رصد الحصص/);
  assert.match(empty, /تحليل نتائج اختباراتك/);
});

test('«تعديل كامل» مع صور أو بطاقة: تأكيد قبل الانتقال، والرفض يُبقي الورقة كما هي', async () => {
  const app = inboxApp(SEED(), []);
  await openTaskSheet(app);
  runInAppContext(app, `window.__asked = []; showConfirm = async (m) => { window.__asked.push(m); return false; };
    openShahidDraftFromTask = async () => { window.__opened = true; };`);
  await runInAppContext(app, `inboxOpenFullForm()`);
  assert.equal(runInAppContext(app, 'window.__asked.length'), 1);
  assert.match(runInAppContext(app, 'window.__asked[0]'), /لا تنتقل للنموذج الكامل/);
  assert.equal(runInAppContext(app, 'window.__opened === true'), false, 'لا انتقال بلا موافقة');
  assert.ok(runInAppContext(app, 'inboxSheet !== null && inboxBusy === false'));
  /* بلا صور ولا بطاقة: لا سؤال */
  runInAppContext(app, `inboxSheet.cardOn = false;`);
  await runInAppContext(app, `inboxOpenFullForm()`);
  assert.equal(runInAppContext(app, 'window.__asked.length'), 1);
  assert.equal(runInAppContext(app, 'window.__opened === true'), true);
});

/* ============ المستوى المتوسط (2026-11-28): التأجيل، العام الحالي، البقاء في الموضع ============ */

test('«ذكّرني بعد أسبوع»: يُحفظ تأجيلًا باسم المعلم، ينتقل للمخفية بتاريخ عودته، ويعود تلقائيًا بعد 7 أيام', async () => {
  const log = [];
  const app = inboxApp(SEED(), log);
  runInAppContext(app, `window.scrollTo = () => {};`);
  await openTaskSheet(app);
  assert.match(runInAppContext(app, `document.getElementById('inboxBody').innerHTML`), /id="inboxLaterBtn"[^>]*>.*ذكّرني بعد أسبوع/s);
  runInAppContext(app, `inboxHidden = [];`);
  await runInAppContext(app, `Promise.all([inboxSnooze(), inboxSnooze()])`);
  const ups = log.filter(l => l.table === 'classroom_attention_dismissals' && l.op === 'upsert');
  assert.equal(ups.length, 1, 'نقرتان = طلب واحد');
  assert.deepEqual({ t: ups[0].rows[0].teacher_id, r: ups[0].rows[0].rule_key, s: ups[0].rows[0].subject_key }, { t: 'u1', r: 'shahid_inbox_later', s: 'task:t1' });
  assert.ok(!J(runInAppContext(app, 'inboxItems.map(i => i.key)')).includes('task:t1'));
  const h = J(runInAppContext(app, 'inboxHidden'));
  assert.equal(h[0].key, 'task:t1');
  assert.equal(h[0].snoozeUntil, daysAgo(-7));
  assert.match(runInAppContext(app, `inboxHiddenOpen = true; renderInboxList(); document.getElementById('inboxBody').innerHTML`), /مؤجّل — يعود/);

  /* من القاعدة: تأجيل اليوم مخفي، وتأجيل قبل 8 أيام انتهى فيظهر العمل */
  const seed = SEED();
  seed.classroom_attention_dismissals.push({ teacher_id: 'u1', rule_key: 'shahid_inbox_later', subject_key: 'task:t1', dismissed_at: new Date().toISOString() });
  const r1 = J(await runInAppContext(inboxApp(seed, []), 'loadInboxItems()'));
  assert.ok(!r1.items.some(i => i.key === 'task:t1'));
  assert.ok(r1.hidden.some(i => i.key === 'task:t1' && i.snoozeUntil));
  seed.classroom_attention_dismissals[seed.classroom_attention_dismissals.length - 1].dismissed_at = new Date(Date.now() - 8 * 86400000).toISOString();
  const r2 = J(await runInAppContext(inboxApp(seed, []), 'loadInboxItems()'));
  assert.ok(r2.items.some(i => i.key === 'task:t1'), 'انتهى التأجيل');
  assert.ok(!r2.hidden.some(i => i.key === 'task:t1'));
});

test('العام الدراسي الحالي: المهام والاستبانات من عام سابق لا تُقترح (الحد 1 أغسطس)', async () => {
  const pure = loadApp();
  assert.equal(pure.inboxCycleStartIso('2026-11-28'), '2026-08-01');
  assert.equal(pure.inboxCycleStartIso('2027-03-01'), '2026-08-01');
  assert.equal(pure.inboxCycleStartIso('2026-07-31'), '2025-08-01');
  assert.equal(pure.inboxCycleStartIso('2026-08-01'), '2026-08-01');
  const log = [];
  const app = inboxApp(SEED(), log);
  runInAppContext(app, `inboxCycleStartIso = () => '2999-08-01';`);
  const r = J(await runInAppContext(app, 'loadInboxItems()'));
  assert.ok(!r.items.some(i => i.type === 'task'), 'مهام قبل بداية العام لا تظهر');
  const q = log.find(l => l.table === 'classroom_tasks' && l.op === 'select');
  assert.ok(q.filters.some(([op, c, v]) => op === 'gte' && c === 'created_at' && v === '2999-08-01'));
  assert.match(read('app/app-51-shahid-inbox.js'), /from\('survey_campaigns'\)[^\n]*\.gte\('created_at', inboxCycleStartIso\(todayIso\)\)/);
});

test('بعد الحفظ: يبقى المعلم في موضعه بالقائمة، بلا إعادة تحميل، وينقص «ينقصه» لعنصره', async () => {
  const log = [];
  const app = inboxApp(SEED(), log);
  runInAppContext(app, `window.__scroll = []; window.scrollTo = (o) => window.__scroll.push(o.top); window.scrollY = 640;`);
  await runInAppContext(app, `(async () => { const r = await loadInboxItems(); inboxItems = r.items.map(i => Object.assign({}, i, { gap: i.elementKey === 'تنوع أساليب التقويم' ? 3 : 0 }));
    document.getElementById('inboxView').style.display = 'block'; await inboxOpen(inboxItems.findIndex(i => i.key === 'task:t1')); document.getElementById('inboxElement').value = inboxSheet.elementKey; })()`);
  const before = log.length;
  await runInAppContext(app, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  assert.equal(runInAppContext(app, 'inboxSheet'), null);
  const keys = J(runInAppContext(app, 'inboxItems.map(i => i.key)'));
  assert.ok(!keys.includes('task:t1'), 'المحفوظ رُفع');
  assert.ok(keys.includes('plan:p1'), 'الباقي كما هو');
  assert.equal(runInAppContext(app, `inboxItems.find(i => i.key === 'plan:p1').gap`), 2, 'خطة نفس العنصر: ينقصه 3 ← 2');
  assert.ok(!log.slice(before).some(l => l.op === 'select' && l.table === 'lesson_plans'), 'لا إعادة تحميل للقائمة');
  assert.equal(J(runInAppContext(app, 'window.__scroll')).pop(), 640, 'نفس الموضع');
});

/* ============ العمل الواحد لا يُوثَّق مرتين — من أي شاشة (2026-11-28) ============ */

test('مرجع العمل من سياق النموذج: نفس مفاتيح «أعمال تنتظر التوثيق» لكل مسار', () => {
  const app = loadApp({ currentUser: { id: 'u1' } });
  const ref = ctx => runInAppContext(app, `programSessionContext = null; planShahidContext = null; taskShahidContext = null; followupShahidContext = null; ${ctx}; shahidContextSourceRef()`);
  assert.equal(ref(''), null, 'شاهد عادي بلا عمل');
  assert.equal(ref(`planShahidContext = { planId: 'p1' }`), 'plan:p1');
  assert.equal(ref(`taskShahidContext = { taskId: 't1' }`), 'task:t1');
  assert.equal(ref(`followupShahidContext = { followupIds: ['f1', 'f2'], groupId: 'g1' }`), 'followup:g1', 'الجماعية بمعرّف مجموعتها');
  assert.equal(ref(`followupShahidContext = { followupIds: ['f1'] }`), 'followup:f1');
  assert.equal(ref(`programSessionContext = { programId: 'PR', sessionNo: 2, sectionId: 'S' }`), 'program:PR:2:S');
  assert.equal(ref(`programSessionContext = { programId: 'PR', sessionNo: 2 }`), 'program:PR:2:-');
  assert.equal(ref(`taskShahidContext = { taskId: 'a b' }`), null, 'ما لا يقبله قيد العمود = بلا مرجع');
});

test('saveShahid: شاهد جديد من عمل موثّق يُمنع قبل رفع الصور، برسالة تشرح السبب، ويحمل مرجع عمله', () => {
  const src = read('app/app-09-shahid-form.js');
  const body = src.slice(src.indexOf('async function saveShahid'), src.indexOf('async function deleteRecord'));
  const guard = body.indexOf('!(await draftWorkStillPending())');
  assert.ok(guard > 0 && guard < body.indexOf('selectedPhotoFiles.map'), 'الفحص قبل رفع الصور');
  assert.match(body, /if\(!editingId && shahidContextSourceRef\(\) && !\(await draftWorkStillPending\(\)\)\)\{\s*showSaveMsg\(SHAHID_DUP_MSG/);
  assert.match(body, /if\(sourceType && !record\.source_ref\)\{\s*const ref = shahidContextSourceRef\(\);/);
  assert.match(body, /error\.code === '23505' && record\.source_ref\) throw new Error\(SHAHID_DUP_MSG\)/);
  const app = loadApp();
  assert.match(runInAppContext(app, 'SHAHID_DUP_MSG'), /لا يُوثَّق مرتين/);
  assert.match(runInAppContext(app, 'SHAHID_DUP_MSG'), /مكررًا عند المقيّم/, 'السبب');
});

test('حصة برنامج وُثّقت (لشعبتها) = لم تعد بانتظار التوثيق؛ وغيرها ما زال', async () => {
  const seed = SEED();
  seed.activity_programs[0].sessions[1].section_status = { S: { done: true } };
  const app = inboxApp(seed, []);
  const pend = ctx => runInAppContext(app, `planShahidContext = null; taskShahidContext = null; followupShahidContext = null; programSessionContext = ${ctx}; draftWorkStillPending()`);
  assert.equal(await pend(`{ programId: 'PR', sessionNo: 1 }`), false, 'الحصة 1 موثّقة');
  assert.equal(await pend(`{ programId: 'PR', sessionNo: 3 }`), true);
  assert.equal(await pend(`{ programId: 'PR', sessionNo: 2, sectionId: 'S' }`), false, 'شعبة S موثّقة');
  assert.equal(await pend(`{ programId: 'PR', sessionNo: 2, sectionId: 'T' }`), true, 'شعبة أخرى لا');
});

test('فتح توثيق متابعة أو خطة موثّقة: يُمنع برسالة السبب، ولا نموذج', async () => {
  const seed = SEED();
  seed.classroom_followups[0].shahid_id = 'SH';
  const app = inboxApp(seed, []);
  runInAppContext(app, `window.__started = 0; startNewShahid = () => { window.__started++; }; closeCrmModal = () => {};`);
  await runInAppContext(app, `openShahidDraftFromFollowups(['f1', 'f2'], 'g1')`);
  assert.equal(runInAppContext(app, 'window.__started'), 0);
  assert.ok(app.__toasts.some(t => /لا يُوثَّق مرتين/.test(t)));
  runInAppContext(app, `crmLessonPlans = [{ id: 'pd', status: 'done', shahid_id: 'SH', title: 'خ', element_key: 'x' }]; documentLessonPlan('pd');`);
  assert.equal(runInAppContext(app, 'window.__started'), 0, 'الخطة الموثّقة لا تُفتح');
});

/* ============ صغيرة (2026-11-28): خطة بلا شاهد، صور النموذج، مدة الخطط ============ */

test('حذف شاهد خطة: تعود الخطة «مخطّطة» فتظهر بـ«أعمال تنتظر التوثيق» (لا تبقى منفّذة بلا شاهد)', async () => {
  const log = [];
  const seed = SEED();
  seed.lesson_plans.push({ id: 'pd', user_id: 'u1', status: 'done', shahid_id: 'SH1', planned_date: daysAgo(3), title: 'خطة', element_key: 'x' });
  seed.shawahid = [{ id: 'SH1', user_id: 'u1', photo_urls: [] }];
  const app = inboxApp(seed, log);
  runInAppContext(app, `myRecords = [{ id: 'SH1', user_id: 'u1', photo_urls: [] }];
    trashProtect = async () => ({ id: 'TR1' }); trashOfferUndo = () => {}; filterMyShawahid = () => {}; loadMyShawahid = async () => {};`);
  await runInAppContext(app, `deleteRecord('SH1')`);
  assert.ok(log.some(l => l.table === 'shawahid' && l.op === 'delete'), 'حُذف الشاهد');
  const up = log.find(l => l.table === 'lesson_plans' && l.op === 'update');
  assert.ok(up, 'الخطة حُدّثت');
  assert.equal(up.values.status, 'planned');
  [['eq', 'user_id', 'u1'], ['eq', 'status', 'done'], ['is', 'shahid_id', null]].forEach(([o, c, v]) =>
    assert.ok(up.filters.some(([op, cc, vv]) => op === o && cc === c && vv === v), c));
  assert.ok(up.filters.some(([op, c, v]) => op === 'in' && c === 'id' && J(v).join() === 'pd'));
});

test('نموذج الشاهد: فشل الحفظ لا يترك صورًا يتيمة، والنتيجة المجهولة لا تحذفها، والنجاح يثبّتها', () => {
  const src = read('app/app-09-shahid-form.js');
  const body = src.slice(src.indexOf('async function saveShahid'), src.indexOf('async function readShahidSourceLinks'));
  assert.match(body, /const ups = await Promise\.allSettled\(selectedPhotoFiles\.map/);
  assert.match(body, /newPaths\.push\(path\)/);
  assert.equal((body.match(/if\(error && !error\.code\) newPaths\.length = 0;/g) || []).length, 2, 'التحديث والإدراج');
  assert.equal((body.match(/if\(error\) throw error;\s*(if\(!\(upd \|\| \[\]\)\.length\) throw new Error\([^)]*\);\s*)?newPaths\.length = 0;/g) || []).length, 2, 'بعد نجاح الكتابة');
  assert.match(body, /\} catch\(err\)\{[\s\S]*if\(newPaths\.length\) sb\.storage\.from\('shawahid-photos'\)\.remove\(newPaths\.splice\(0\)\)/);
});

test('مدة الخطط 60 يومًا: خطة حلّ موعدها قبل 45 يومًا ما زالت تُقترح، وقبل 70 لا', async () => {
  const seed = SEED();
  seed.lesson_plans.push({ id: 'p45', user_id: 'u1', status: 'planned', planned_date: daysAgo(45), title: 'قديمة', element_key: 'x' },
    { id: 'p70', user_id: 'u1', status: 'planned', planned_date: daysAgo(70), title: 'أقدم', element_key: 'x' });
  const keys = J(await runInAppContext(inboxApp(seed, []), 'loadInboxItems()')).items.map(i => i.key);
  assert.ok(keys.includes('plan:p45'));
  assert.ok(!keys.includes('plan:p70'));
});

/* ============ حصة وُثّقت «كاملة» قبل ربط البرنامج بالشعب (وُجد مكررًا بالقاعدة 2026-11-28) ============ */

test('programLegacyWholeDoc: شاهد «الحصة كاملة» غير مربوط بشعبة في برنامج صار بشُعب', () => {
  const app = loadApp();
  const s = { session_no: 1, done: true, shahid_id: 'W', section_status: { B: { done: true, shahid_id: 'SB' } } };
  assert.equal(app.programLegacyWholeDoc(s, ['A', 'B']), 'W');
  assert.equal(app.programLegacyWholeDoc(s, []), null, 'برنامج بلا شعب: التوثيق الكامل طبيعي');
  assert.equal(app.programLegacyWholeDoc({ session_no: 1, done: true, shahid_id: 'W', section_status: { A: { done: true, shahid_id: 'W' } } }, ['A']), null, 'مربوط بشعبة');
  assert.equal(app.programLegacyWholeDoc({ session_no: 1, done: false }, ['A']), null);
});

test('ربط شاهد «الحصة كاملة» بشعبته: من أحدث نسخة بالقاعدة، يُحسب لها ويختفي التنبيه، والشعبة الموثّقة تُرفض', async () => {
  const log = [];
  const seed = SEED();
  seed.activity_programs[0].sessions[0] = { session_no: 1, done: true, done_date: '2026-09-17', shahid_id: 'W', week_label: 'الأسبوع 1', section_status: { B: { done: true, shahid_id: 'SB' } } };
  const app = inboxApp(seed, log);
  runInAppContext(app, `window.__rendered = 0; renderProgramDetail = () => { window.__rendered++; }; currentProgramId = 'PR';`);
  await runInAppContext(app, `assignWholeSessionShahid('PR', 1, 'B')`);
  assert.ok(!log.some(l => l.op === 'update'), 'شعبة موثّقة بشاهد آخر: لا ربط (المكرر يُحذف لا يُربط)');
  await runInAppContext(app, `Promise.all([assignWholeSessionShahid('PR', 1, 'A'), assignWholeSessionShahid('PR', 1, 'A')])`);
  const pu = log.filter(l => l.table === 'activity_programs' && l.op === 'update');
  assert.equal(pu.length, 1, 'نقرتان = ربط واحد');
  assert.ok(pu[0].filters.some(([op, c, v]) => op === 'eq' && c === 'user_id' && v === 'u1'));
  const s1 = J(pu[0].values.sessions).find(x => x.session_no === 1);
  assert.deepEqual(s1.section_status.A, { done: true, done_date: '2026-09-17', shahid_id: 'W' });
  assert.equal(s1.section_status.B.shahid_id, 'SB', 'الشعبة الأخرى كما هي');
  assert.equal(s1.done, false);
  assert.equal(s1.shahid_id, null);
  assert.equal(runInAppContext(app, `programLegacyWholeDoc(${JSON.stringify(s1)}, ['A', 'B'])`), null, 'لا تنبيه بعد الربط');
  const su = log.find(l => l.table === 'shawahid' && l.op === 'update');
  assert.deepEqual(J(su.values), { program_section_id: 'A', source_ref: 'program:PR:1:A' });
  assert.ok(su.filters.some(([op, c, v]) => op === 'eq' && c === 'user_id' && v === 'u1'));
  assert.equal(runInAppContext(app, 'window.__rendered'), 1);
});

test('«وثّق» لشعبة في حصة موثّقة «كاملة»: يسأل أولًا عن ربط الشاهد السابق بدل شاهد ثانٍ', async () => {
  const seed = SEED();
  seed.activity_programs[0].sessions[0] = { session_no: 1, done: true, shahid_id: 'W', section_status: {} };
  const run = async (answers) => {
    const app = inboxApp(seed, []);
    runInAppContext(app, `activityPrograms = ${JSON.stringify(seed.activity_programs)}; programDetailSections = [{ id: 'A', label: 'ش1' }, { id: 'B', label: 'ش2' }];
      window.__answers = ${JSON.stringify(answers)}; window.__asked = 0; showConfirm = async () => window.__answers[window.__asked++];
      window.__assigned = 0; assignWholeSessionShahid = async () => { window.__assigned++; };
      window.__started = 0; startNewShahid = () => { window.__started++; }; updateExample = () => {}; window.scrollTo = () => {};`);
    await runInAppContext(app, `documentProgramSessionForSection('PR', 1, 'A')`);
    return { assigned: runInAppContext(app, 'window.__assigned'), started: runInAppContext(app, 'window.__started'), ctx: J(runInAppContext(app, 'programSessionContext')) };
  };
  assert.deepEqual(await run([true]), { assigned: 1, started: 0, ctx: null }, 'ربطه بها');
  assert.deepEqual(await run([false, false]), { assigned: 0, started: 0, ctx: null }, 'تراجع');
  const r = await run([false, true]);
  assert.equal(r.started, 1, 'شاهد جديد لشعبة أخرى بعد التأكيد');
  assert.deepEqual(r.ctx, { programId: 'PR', sessionNo: 1, sectionId: 'A' });
});

test('«أعمال تنتظر التوثيق» لا تقترح شعب حصة وُثّقت «كاملة» قبل ربط الشعب (تُحسم بشاشة البرنامج)', () => {
  const app = loadApp();
  const p = { id: 'P', created_at: '2026-08-20T00:00:00Z', sessions: [
    { session_no: 1, week_label: 'و1', done: true, shahid_id: 'W' }, { session_no: 2, week_label: 'و2' }
  ] };
  const out = app.inboxDueProgramSessions([p], new Map([['P', ['A', 'B']]]), { 'و1': ['2026-09-01'], 'و2': ['2026-09-08'] }, '2026-09-10');
  assert.deepEqual(J(out.map(x => x.sessionNo + x.sectionId)), ['2A', '2B']);
});

test('شاهد الاختبار: العنوان يذكر الشعبة (اختبار واحد لشعبتين لا يبدو مكررًا)، و«معيارين» لا «2 معايير»', () => {
  const app = loadApp();
  const d = app.buildRubricTestShahidDraft({ column: { name: 'القراءة' }, sectionLabel: 'ثاني ثانوي — الشعبة 7',
    criteria: [{ id: 'k1', name: 'الطلاقة', points: 2, position: 1 }, { id: 'k2', name: 'الدقة', points: 1, position: 0 }],
    marks: [{ criterion_id: 'k1', student_id: 'a', level: 0 }, { criterion_id: 'k2', student_id: 'a', level: 3 }] });
  assert.equal(d.title, 'اختبار بسلّم تقدير: القراءة — ثاني ثانوي — الشعبة 7');
  assert.match(d.description, /من معيارين،/);
  assert.match(d.sourceNote, /^سلّم تقدير من معيارين لـ/);
  assert.doesNotMatch(d.description + d.sourceNote, /\d+ معايير/);
  assert.match(read('app/app-51-shahid-inbox.js'), /title: 'تحليل نتائج اختبار: ' \+ c\.name \+ \(sec \? ' — ' \+ sec : ''\)/);
});

/* ============ التاريخ الهجري، جهد المتابعة، من التشخيص إلى النتيجة، حفظ التعديل (2026-11-28) ============ */

test('التاريخ الهجري تلقائيًا بجانب الميلادي في نص الشاهد («م» يمنع انقلاب الأقواس)', () => {
  const app = loadApp();
  assert.equal(app.shahidDateText('2026-11-24'), '24/11/2026م (14/6/1448هـ)');
  assert.equal(app.shahidDateText('2026-10-14', 'paren'), '14/10/2026م — 3/5/1448هـ');
  assert.equal(app.shahidDateText('2026-11-24', 'short'), '24/11/2026');
  assert.equal(app.shahidDateText(''), '');
  assert.equal(app.shahidDateText('x'), 'x');
});

test('حفظ تعديل شاهد: بتصفية المعلم صراحةً، وشاهد حُذف من جهاز آخر = خطأ واضح لا نجاح وهمي', () => {
  const src = read('app/app-09-shahid-form.js');
  assert.match(src, /from\('shawahid'\)\.update\(record\)\.eq\('id', editingId\)\.eq\('user_id', currentUser\.id\)\.select\('id'\)/);
  assert.match(src, /if\(!\(upd \|\| \[\]\)\.length\) throw new Error\('هذا الشاهد لم يعد موجودًا/);
});

test('جهد متابعة: متابعة أُغلقت بلا تحسّن وبإجراء مسجّل تُقترح بعنصرها حسب السبب، وبلا إجراء لا', async () => {
  const seed = SEED();
  seed.classroom_followups.push(
    { id: 'fe', teacher_id: 'u1', group_id: null, student_id: 'a', section_id: 'S', reason_type: 'absence', reason_text: 'غاب 4 من 8', status: 'closed', outcome: 'not_improved', closed_at: daysAgo(3) + 'T00:00:00Z', created_at: daysAgo(40) + 'T00:00:00Z', shahid_id: null },
    { id: 'fg', teacher_id: 'u1', group_id: null, student_id: 'b', section_id: 'S', reason_type: 'grades', reason_text: 'ضعف', status: 'closed', outcome: 'partial', closed_at: daysAgo(3) + 'T00:00:00Z', created_at: daysAgo(40) + 'T00:00:00Z', shahid_id: null },
    { id: 'fn', teacher_id: 'u1', group_id: null, student_id: 'a', section_id: 'S', reason_type: 'behavior', reason_text: 'بلا إجراء', status: 'closed', outcome: 'not_improved', closed_at: daysAgo(3) + 'T00:00:00Z', created_at: daysAgo(40) + 'T00:00:00Z', shahid_id: null });
  seed.classroom_students.forEach(x => { x.is_active = true; });
  seed.classroom_followup_actions = [
    { id: 'a1', teacher_id: 'u1', followup_id: 'fe', action_type: 'guardian_contact', note: null, action_date: daysAgo(30) },
    { id: 'a2', teacher_id: 'u1', followup_id: 'fe', action_type: 'individual_session', note: null, action_date: daysAgo(20) },
    { id: 'a3', teacher_id: 'u1', followup_id: 'fg', action_type: 'individual_session', note: null, action_date: daysAgo(20) }];
  const r = J(await runInAppContext(inboxApp(seed, []), 'loadInboxItems()'));
  const fe = r.items.find(i => i.key === 'followup:fe');
  assert.ok(fe, 'جهد متابعة مقترح');
  assert.equal(fe.ref.effort, true);
  assert.match(fe.title, /^جهد متابعة: /);
  assert.match(fe.sub, /أُغلقت دون تحسّن · إجراءان/);
  assert.equal(fe.elementKey, 'الإدارة الصفية', 'الغياب ← الإدارة الصفية');
  assert.equal(r.items.find(i => i.key === 'followup:fg').elementKey, 'تحسين نتائج المتعلمين', 'الدرجات ← تحسين النتائج');
  assert.ok(!r.items.some(i => i.key === 'followup:fn'), 'بلا إجراء مسجّل لا جهد يُوثَّق');
  const g = r.items.find(i => i.key === 'followup:g1');
  assert.ok(g && !g.ref.effort && /^متابعة جماعية/.test(g.title), 'المتحسّنة كما كانت');
});

test('نص «جهد متابعة»: صادق بلا ادّعاء تحسّن، ويعدّ الإجراءات، والبطاقة بعنوانه', () => {
  const app = loadApp();
  const f = { id: 'F', reason_type: 'absence', reason_text: 'غاب 4 من 8', outcome: 'not_improved', baseline: { count: 4, of: 8 }, result: { sufficient: true, count: 3, of: 8 },
    created_at: '2026-10-12T08:00:00Z', closed_at: '2026-11-20T08:00:00Z' };
  const actions = [{ action_type: 'individual_session', note: null, action_date: '2026-10-19' }, { action_type: 'counselor', note: null, action_date: '2026-11-03' }];
  const d = app.buildFollowupShahidDraft({ members: [{ followup: f, studentName: 'خالد' }], actions, sectionLabel: 'ثاني — 6' });
  assert.equal(d.title, 'جهد متابعة: غاب 4 من 8');
  assert.match(d.description, /فتحتُ متابعة في 12\/10\/2026م \(1\/5\/1448هـ\) وأغلقتها في 20\/11\/2026م \(10\/6\/1448هـ\)، ونفّذتُ خلالها إجراءين\./);
  assert.equal(d.qual, 'النتيجة بحكم المعلم: لم يتحسّن.');
  assert.match(d.reflection, /لم يتحقق التحسّن المطلوب بعد/);
  assert.doesNotMatch(JSON.stringify(d), /خالد/);
  const card = app.evidenceCardFollowup({ members: [{ followup: f }], reason: f.reason_text });
  assert.match(card.title, /^جهد متابعة: /);
  assert.equal(app.followupIsEffort([{ outcome: 'partial' }, { outcome: 'improved' }]), false, 'عضو متحسّن = متابعة متحسّنة');
});

test('من التشخيص إلى النتيجة: الإحصاء من الأرقام (إعادة بالأعلى)، وبلا أسماء', () => {
  const app = loadApp();
  const st = J(app.diagnosisResultStats({ column: { max_score: 10 }, pass: 50, imp: { retake: 'max', max_score: 10 },
    rawScores: [{ student_id: 's1', score: 2 }, { student_id: 's2', score: 4 }, { student_id: 's3', score: 6 }, { student_id: 's4', score: 3 }],
    impScores: [{ student_id: 's1', score: 7 }, { student_id: 's2', score: 4 }, { student_id: 's3', score: 9 }] }));
  assert.deepEqual(st, { weak: 3, joined: 2, notJoined: 1, passedAfter: 1, stillWeak: 1, beforeAvg: 30, joinedBeforeAvg: 30, afterAvg: 55, othersJoined: 1 });
  const d = app.buildDiagnosisResultShahidDraft({ column: { name: 'الوحدة 3' }, imp: { name: 'إعادة الوحدة 3', retake: 'max' }, stats: st, pass: 50, sectionLabel: 'ثاني — 7', date: '2026-11-24' });
  assert.equal(d.title, 'من التشخيص إلى النتيجة: الوحدة 3 — ثاني — 7');
  assert.equal(d.elementKey, 'تحسين نتائج المتعلمين');
  assert.match(d.description, /فشخّصتُ 3 طلاب دون 50%\. نفّذتُ نشاط تحسين «إعادة الوحدة 3» \(إعادة يُعتمد فيها الأعلى من الدرجتين\) يوم 24\/11\/2026م \(14\/6\/1448هـ\)، وشارك فيه 2 منهم ومعهم طالب واحد آخرون\./);
  assert.match(d.quant, /قبل التدخّل: 3 طلاب دون 50% · متوسطهم 30%/);
  assert.match(d.quant, /بعد التدخّل: تجاوز 50% 1 من مشاركَين · متوسطهم 55% \(كان 30%\)/);
  assert.match(d.quant, /لم يشارك: طالب واحد/);
  assert.ok(d.sourceNote.length <= 200);
});

test('من التشخيص إلى النتيجة: يُقترح لنشاط تحسين على اختبار شارك فيه ضعيف، ويُحفظ بختم «تحليل اختبار» ومرجع improve:', async () => {
  const log = [];
  const { s } = seedPhase2();
  s.classroom_improvements = [
    { id: 'I1', teacher_id: 'u1', section_id: 'S', academic_year: '1448-1449', semester: 1, target: 'tests', name: 'إعادة الاختبار', max_score: 10, retake: 'max', column_id: 'T1', created_at: '2026-11-01T00:00:00Z' },
    { id: 'I2', teacher_id: 'u1', section_id: 'S', academic_year: '1448-1449', semester: 1, target: 'tests', name: 'بلا ضعاف مشاركين', max_score: 10, retake: 'max', column_id: 'T1', created_at: '2026-11-01T00:00:00Z' },
    { id: 'I3', teacher_id: 'u2', section_id: 'S', academic_year: '1448-1449', semester: 1, target: 'tests', name: 'لغيري', max_score: 10, retake: 'max', column_id: 'T1' }];
  s.classroom_improvement_scores = [
    { id: 'x1', teacher_id: 'u1', improvement_id: 'I1', student_id: 's1', score: 7, updated_at: '2026-11-24T08:00:00Z' },
    { id: 'x2', teacher_id: 'u1', improvement_id: 'I2', student_id: 's5', score: 10 }];
  const app = phase2App(s, log);
  runInAppContext(app, `gradeRulesNow = () => ({ pass: 50, top: 90 }); window.scrollTo = () => {};
    const els2 = getElementsOrder(); getElementsOrder = () => els2.concat([{ key: 'تحسين نتائج المتعلمين', label: 'تحسين نتائج المتعلمين (10%)' }]);`);
  const r = J(await runInAppContext(app, 'loadInboxItems()'));
  const it = r.items.find(i => i.key === 'improve:I1');
  assert.ok(it, 'نشاط شارك فيه ضعيف');
  assert.equal(it.type, 'diagnosis_result');
  assert.ok(!r.items.some(i => i.key === 'improve:I2'), 'لم يشارك فيه ضعيف');
  assert.ok(!r.items.some(i => i.key === 'improve:I3'), 'نشاط معلم آخر');
  assert.ok(r.items.some(i => i.key === 'test_analysis:T1'), 'شاهد إضافي: تحليل الاختبار باقٍ');
  const q = log.find(l => l.table === 'classroom_improvements');
  assert.ok(q.filters.some(([op, c, v]) => op === 'eq' && c === 'teacher_id' && v === 'u1'));
  await runInAppContext(app, `(async () => { inboxItems = (await loadInboxItems()).items; document.getElementById('inboxView').style.display = 'block';
    await inboxOpen(inboxItems.findIndex(i => i.key === 'improve:I1')); document.getElementById('inboxElement').value = inboxSheet.elementKey; })()`);
  assert.match(runInAppContext(app, 'inboxSheet.draft.quant'), /تجاوز 50% 1 من مشارك واحد/);
  await runInAppContext(app, `document.getElementById('inboxQual').value = 'أثر'; inboxSave()`);
  const ins = log.filter(l => l.table === 'shawahid' && l.op === 'insert');
  assert.equal(ins.length, 1);
  assert.equal(ins[0].rows[0].source_type, 'test_analysis', 'قيد القاعدة لا يعرف نوعًا جديدًا');
  assert.equal(ins[0].rows[0].source_ref, 'improve:I1');
  /* مسودة «تعديل كامل» تستعيد المرجع */
  const app2 = loadApp({ currentUser: { id: 'u1' } });
  runInAppContext(app2, `editingId = null; inboxRefContext = null; applyDraft(${JSON.stringify({ steps: [], inbox_ref: { sourceType: 'test_analysis', sourceRef: 'improve:I1' } })});`);
  assert.equal(runInAppContext(app2, 'inboxRefContext && inboxRefContext.sourceRef'), 'improve:I1');
});

/* ============ تسريع بطاقة الدخول (2026-11-29): نتيجة محفوظة دقيقتين، وتُلغى مع أي كتابة ============ */

test('بطاقة الدخول: فتح الرئيسية مرة ثانية خلال دقيقتين لا يعيد جمع الأعمال (لا طلبات)، وأي كتابة تُلغي المحفوظ', async () => {
  const log = [];
  const app = inboxApp(SEED(), log);
  await runInAppContext(app, 'refreshInboxEntries()');
  const first = log.length;
  assert.ok(first > 5, 'الأولى تجمع من القاعدة');
  await runInAppContext(app, 'refreshInboxEntries()');
  assert.equal(log.length, first, 'الثانية من المحفوظ: صفر طلبات');
  assert.equal(runInAppContext(app, `document.getElementById('homeInboxCard').style.display`), 'block');
  /* أي كتابة (حتى من شاشة أخرى) تُلغي المحفوظ — عبر الغلاف على sb */
  runInAppContext(app, `inboxInvalidateEntries(); inboxEntryCache = { uid: 'u1', at: Date.now(), ver: inboxEntryVer, items: [{ key: 'x', title: 'ت', gap: 0 }] };`);
  assert.ok(runInAppContext(app, `!!inboxEntryCached('u1', Date.now())`));
  await runInAppContext(app, `sb.from('classroom_grade_scores').upsert({ x: 1 })`);
  assert.equal(runInAppContext(app, `inboxEntryCached('u1', Date.now())`), null, 'كتابة = إلغاء');
  runInAppContext(app, `inboxEntryCache = { uid: 'u1', at: Date.now(), ver: inboxEntryVer, items: [] };`);
  await runInAppContext(app, `sb.rpc('restore_deleted_item', { p_id: 'x' })`);
  assert.equal(runInAppContext(app, `inboxEntryCached('u1', Date.now())`), null, 'دالة rpc = إلغاء');
  /* القراءة لا تُلغي، والمدة تنتهي بعد دقيقتين، ولمستخدم آخر لا */
  runInAppContext(app, `inboxEntryCache = { uid: 'u1', at: Date.now(), ver: inboxEntryVer, items: [] };`);
  await runInAppContext(app, `sb.from('shawahid').select('id').eq('user_id', 'u1')`);
  assert.ok(runInAppContext(app, `!!inboxEntryCached('u1', Date.now())`), 'القراءة لا تُلغي');
  assert.equal(runInAppContext(app, `inboxEntryCached('u1', Date.now() + 2 * 60 * 1000 + 1)`), null, 'انتهت المدة');
  assert.equal(runInAppContext(app, `inboxEntryCached('u2', Date.now())`), null, 'مستخدم آخر');
  /* نتيجة جُمعت قبل كتابة حدثت أثناء الجمع لا تُحفظ */
  runInAppContext(app, `inboxInvalidateEntries(); const v = inboxEntryVer; inboxInvalidateEntries(); inboxRememberEntries('u1', v, []);`);
  assert.equal(runInAppContext(app, `inboxEntryCached('u1', Date.now())`), null);
  /* تبديل الحساب يمسح المحفوظ */
  runInAppContext(app, `inboxEntryCache = { uid: 'u1', at: Date.now(), ver: inboxEntryVer, items: [] }; inboxResetState();`);
  assert.equal(runInAppContext(app, 'inboxEntryCache'), null);
});
