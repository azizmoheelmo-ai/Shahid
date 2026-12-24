'use strict';
/* صفحة الطالب — المرحلة 2 (د): ما أرسله الطالب من صفحته في التقرير التحليلي بخيار المعلم (STUDENT-PORTAL.md §د). */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { loadApp, runInAppContext } = require('./load-app');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

/* جداول ما أرسله الطالب (بخيار المعلم). جولات المراجعة قبل الاختبار مستثناة: تدخل التقرير دائمًا (app-63، قرار 2026-12-24) */
const PORTAL_T = /^student_portal_(?!review)/;
/* sb مزيّف: يسجّل كل استعلام بفلاتره، ويرجع بيانات الجدول بعد تطبيق eq/in عليها */
const FAKE = `
  window.__q = [];
  window.__data = window.__data || {};
  sb.from = function(t){
    const q = { t, eqs: [], ins: [], gtes: [], lim: null };
    window.__q.push(q);
    const api = {
      select(){ return api; }, order(){ return api; }, range(){ return api; }, gte(c, v){ q.gtes.push([c, v]); return api; },
      eq(c, v){ q.eqs.push([c, v]); return api; },
      in(c, v){ q.ins.push([c, v]); return api; },
      limit(n){ q.lim = n; return api; },
      then(res, rej){
        const d = window.__data[t];
        if(d && d.error) return Promise.resolve({ data: null, error: d.error }).then(res, rej);
        let rows = (d || []).filter(r => q.eqs.every(([c, v]) => r[c] === undefined || r[c] === v) && q.ins.every(([c, v]) => v.includes(r[c])));
        if(q.lim) rows = rows.slice(0, q.lim);
        return Promise.resolve({ data: rows, error: null }).then(res, rej);
      }
    };
    return api;
  };`;

function e2e(setup, opts){
  const app = loadApp({ currentUser: { id: 'u1', user_metadata: { full_name: 'م' } } });
  runInAppContext(app, `
    crmStudents = [{ id: 's', full_name: 'طالب', section_id: null }]; crmGradeLevels = []; crmSections = []; crmIncidentTypes = [{ id: 't' }];
    studentClassLabel = () => ({ grade: 'غ', section: 'ش' });
    crmCurrentTerm = () => ({ year: '1448', semester: 1 });
    appToolOn = () => true; followupsOn = () => true;
    loadCrmStudentProfileData = async () => ({ studentId: 's', currentSectionId: null, recordedLessons: 0, attendance: [], incidents: [], positives: [], tasks: [],
      followups: [
        { created_at: '2026-10-04', reason_text: 'تأخر <b>الواجبات</b>', status: 'open', review_date: '2026-11-01', agreement: { v: 1, mode: 'portal', status: 'agreed', commitment: 'أسلّم في الموعد', support: 'تذكير', agreed_on: '2026-10-05' } },
        { created_at: '2026-10-06', reason_text: 'وجهًا لوجه', status: 'open', agreement: { v: 1, mode: 'live', status: 'agreed', commitment: 'التزام حي', support: 'x' } }
      ] });
    gradeReportLogoData = async () => ''; gradeReportSchoolLogoData = async () => '';
    window.__data = {
      student_portal_self_assessments: [{ teacher_id: 'u1', student_id: 's', week_start: '2026-11-29', answers: { c_attend: 4, c_hw: 2, c_part: 3, c_rules: 3, u_lessons: 1, u_alone: 2, u_test: 3 }, note: '<img src=x onerror=alert(1)>' }],
      student_portal_homework_files: [
        { teacher_id: 'u1', student_id: 's', homework_id: 'h1', review_status: 'accepted' },
        { teacher_id: 'u1', student_id: 's', homework_id: 'h1', review_status: 'returned' },
        { teacher_id: 'u1', student_id: 's', homework_id: 'hOld', review_status: 'pending' }
      ],
      classroom_homework: [
        { teacher_id: 'u1', academic_year: '1448', semester: 1, id: 'h1', title: 'تمارين <i>ص 20</i>', due_date: '2026-11-20' },
        { teacher_id: 'u1', academic_year: '1447', semester: 2, id: 'hOld', title: 'واجب العام الماضي', due_date: '2026-03-01' }
      ]
    };
    ${FAKE}
    ${setup || ''}
    window.__p = srBuildReport('s', ${JSON.stringify((opts && opts.version) || 'analytical')}, null, ${JSON.stringify((opts && opts.o) || {})});`);
  return app;
}

test('الخيار: الأصل «بدون»، ويُحفظ بالجهاز، وخانة في نوافذ التقرير الثلاث', () => {
  const app = loadApp();
  assert.equal(runInAppContext(app, 'reportPortalOn()'), false, 'الأصل بدون — قرار المعلم');
  runInAppContext(app, 'setReportPortal(true)');
  assert.equal(runInAppContext(app, 'reportPortalOn()'), true);
  assert.equal(app.localStorage.getItem('shahid_report_portal'), 'with');
  runInAppContext(app, 'setReportPortal(false)');
  assert.equal(runInAppContext(app, 'reportPortalOn()'), false);
  assert.match(read('app/app-36-student-report.js'), /id="srPortalChk"[^>]*onchange="setReportPortal\(this\.checked\)"/);
  assert.match(read('app/app-29-grade-analysis.js'), /id="crmGaPopPortal"/);
  const share = read('app/app-43-report-share.js');
  assert.match(share, /id="rsPortal"/);
  assert.match(share, /\{ noDx, portal, portalNoNote: who === 'guardian' \}\)/, 'الإرسال لولي الأمر يمرّر اختيار الخانة صراحةً');
});

test('الخيار مطفأ: لا قسم ولا استعلام لجداول صفحة الطالب', async () => {
  const app = e2e('');
  const out = await app.__p;
  assert.doesNotMatch(out.html, /ما أرسله الطالب من صفحته/);
  assert.ok(!app.__q.some(q => PORTAL_T.test(q.t)), 'لا يُقرأ شيء من جداول الصفحة');
});

test('الخيار مفعّل: القسم في التحليلي بفلترة صريحة، والواجبات بفصل التقرير فقط، والنص مُهرَّب', async () => {
  const app = e2e('setReportPortal(true);');
  const out = await app.__p;
  const h = out.html;
  assert.match(h, /<h2>ما أرسله الطالب من صفحته<\/h2>/);
  for(const t of ['student_portal_self_assessments', 'student_portal_homework_files', 'classroom_homework']){
    const q = app.__q.find(x => x.t === t);
    assert.ok(q, t);
    assert.ok(q.eqs.some(([c, v]) => c === 'teacher_id' && v === 'u1'), t + ': teacher_id صريح');
    if(t !== 'classroom_homework') assert.ok(q.ins.some(([c, v]) => c === 'student_id' && JSON.stringify(v) === '["s"]'), t + ': student_id صريح');
  }
  const hq = app.__q.find(x => x.t === 'classroom_homework');
  assert.ok(hq.eqs.some(([c, v]) => c === 'academic_year' && v === '1448') && hq.eqs.some(([c, v]) => c === 'semester' && v === 1), 'فصل التقرير');
  assert.ok(app.__q.find(x => x.t === 'student_portal_self_assessments').gtes.some(([c]) => c === 'week_start'), 'آخر 8 أسابيع فقط');
  /* التقييم: التزام (4+2+3+3)/4 = 3، فهم (1+2+3)/3 = 2 */
  assert.match(h, /<td>2026-11-29<\/td><td class="n"><bdi dir="ltr">3<\/bdi> من <bdi dir="ltr">4<\/bdi><\/td><td class="n"><bdi dir="ltr">2<\/bdi> من <bdi dir="ltr">4<\/bdi><\/td>/);
  assert.doesNotMatch(h, /<img src=x/);
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
  /* الواجبات */
  assert.match(h, /تمارين &lt;i&gt;ص 20&lt;\/i&gt;/);
  assert.match(h, /قُبل <bdi dir="ltr">1<\/bdi> · أُعيد للتصحيح <bdi dir="ltr">1<\/bdi>/);
  assert.doesNotMatch(h, /واجب العام الماضي/, 'واجب فصل آخر لا يظهر');
  /* الاتفاق من صفحته فقط، لا وجهًا لوجه */
  assert.match(h, /اتفقنا: أسلّم في الموعد — ودعمك له: تذكير/);
  assert.doesNotMatch(h, /المتابعة: تأخر/, 'سبب المتابعة (صياغة المعلم) لا يتكرر في القسم');
  assert.doesNotMatch(h, /التزام حي/);
  assert.match(h, /ما كتبه الطالب بنفسه في صفحته، كما كتبه، دون حكم/);
  assert.doesNotMatch(h, /student_portal_messages|الرسائل/, 'الرسائل لا تدخل');
  assert.ok(!app.__q.some(q => q.t === 'student_portal_messages'));
});

test('نسخة الدرجات لا تتأثر بالخيار، وopts.portal يتقدّم على تفضيل الجهاز', async () => {
  let app = e2e('setReportPortal(true);', { version: 'grades' });
  let out = await app.__p;
  assert.doesNotMatch(out.html, /ما أرسله الطالب/);
  assert.ok(!app.__q.some(q => PORTAL_T.test(q.t)));
  app = e2e('setReportPortal(true);', { o: { portal: false } });
  out = await app.__p;
  assert.doesNotMatch(out.html, /ما أرسله الطالب/);
  app = e2e('', { o: { portal: true } });
  out = await app.__p;
  assert.match(out.html, /ما أرسله الطالب/);
});

test('قبل تشغيل SQL المرحلة 2 (الجدول غير موجود): التقرير يُبنى بلا القسم؛ وأي خطأ آخر يُفشله', async () => {
  let app = e2e(`setReportPortal(true); window.__data.student_portal_self_assessments = { error: { code: '42P01', message: 'x' } }; window.__data.student_portal_homework_files = { error: { code: 'PGRST205', message: 'x' } };
    loadCrmStudentProfileData = async () => ({ studentId: 's', currentSectionId: null, recordedLessons: 0, attendance: [], incidents: [], positives: [], tasks: [], followups: [] });`);
  const out = await app.__p;
  assert.doesNotMatch(out.html, /ما أرسله الطالب/);
  app = e2e(`setReportPortal(true); window.__data.student_portal_self_assessments = { error: { code: '42501', message: 'denied' } };`);
  await assert.rejects(app.__p);
});

test('صفحة الطالب المنشورة (srCollect) لا تقرأ ما أرسله الطالب', () => {
  const src = read('app/app-36-student-report.js');
  const collect = src.slice(src.indexOf('async function srCollect('), src.indexOf('/* ============ التصدير والواجهة'));
  assert.doesNotMatch(collect, /srPortalData|student_portal_/);
});

test('ولي الأمر: بلا ملاحظات الطالب المكتوبة؛ وفصل غير المعروض: بلا التقييم الذاتي (لا فصل في جدوله)', async () => {
  let app = e2e('', { o: { portal: true, portalNoNote: true } });
  let h = (await app.__p).html;
  assert.match(h, /تقييمه لنفسه/);
  assert.doesNotMatch(h, /ملاحظته|onerror/);
  assert.match(read('app/app-43-report-share.js'), /portalNoNote: who === 'guardian'/);
  runInAppContext(app, `crmCurrentTerm = () => ({ year: '1448', semester: 2 }); window.__q = []; window.__b = srPortalFetch(['s'], { year: '1448', semester: 1 });`);
  const b = JSON.parse(JSON.stringify(await app.__b));
  assert.equal(b.self.length, 0, 'تقرير فصل غير المعروض: بلا تقييم ذاتي');
  assert.ok(!app.__q.some(q => q.t === 'student_portal_self_assessments'), 'لا يُقرأ');
  assert.equal(b.hws.length, 1, 'الواجبات بفصل التقرير باقية');
});

test('الدفعة: تحميل واحد لكل الطلاب (in) ثم نصيب كل طالب بلا استعلام لجداول الصفحة', async () => {
  const app = e2e('', { o: { portal: true } });
  await app.__p;
  runInAppContext(app, `window.__q = []; window.__b = srPortalFetch(['s', 'z'], { year: '1448', semester: 1 });`);
  const b = await app.__b;
  const portalQs = app.__q.filter(q => PORTAL_T.test(q.t));
  assert.equal(portalQs.length, 2);
  assert.ok(portalQs.every(q => q.ins.some(([c, v]) => c === 'student_id' && v.length === 2)));
  app.__bres = b;
  runInAppContext(app, `window.__q = []; window.__p2 = srBuildReport('s', 'analytical', null, { portal: true, portalPre: window.__bres });`);
  const h = (await app.__p2).html;
  assert.match(h, /ما أرسله الطالب من صفحته/);
  assert.ok(!app.__q.some(q => PORTAL_T.test(q.t)));
  assert.match(read('app/app-34-grade-report.js'), /srPortalFetch\(list\.map\(st => st\.id\)/);
  assert.equal(JSON.parse(JSON.stringify(app.srPortalPick(b, 'z', []))).self.length, 0, 'طالب آخر لا يأخذ بيانات غيره');
});
