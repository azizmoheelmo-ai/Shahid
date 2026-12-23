/* ============================================================
   كشف الدرجات — "الكشف الثابت"
   ------------------------------------------------------------
   - لكل شعبة ولكل فصل دراسي: الأداء 40 (أعمدته هي مكوّناته: مشاركة 10،
     واجبات 10، مهام 20 — مجموعها لا يتجاوز وزن الأداء)، والاختبارات 20.
   - الاختبارات بلا سقف ولا عدد محدد: كل عمود فيها اختبار بدرجته الكاملة،
     والمحصلة = مجموع ما أخذه ÷ مجموع الدرجات الكاملة لما رُصد له × 20.
   - الكشف المبسّط («قائمة الطلاب») سطر لكل طالب والتفاصيل بالضغط عليه؛
     وكل الأعمدة للتعديل اليدوي في «جدول كامل» (مبدّل أعلى الشاشة، وأدواته في زر ⋮).
   - الخانة الفارغة "لم تُرصد" لا صفر: النسبة من الأعمدة المرصودة فقط.
   - الإدخال بالعمود: افتح عمودًا، ارصد درجات الشعبة كلها، Enter ينقل للتالي.
   - الحماية مكررة في قاعدة البيانات (trigger): السقف، والدرجة لا تتجاوز
     القصوى، ولا تُخفض القصوى تحت درجة مرصودة — لا يكسرها جهاز ثانٍ.
   ============================================================ */

/* التوزيع الرسمي 40/20 (المجموع 60)، وللمعلم تقسيمه بحرية بشرط المجموع 60
   (تخصيص التطبيق) — القاعدة تفرض نفس السقف من نفس الإعداد */
const GRADE_CAPS_DEFAULT = { performance: 40, tests: 20 };
const GRADE_CAPS_TOTAL = 60;
const GRADE_COLUMN_MAX = 40; /* حد العمود الواحد في القاعدة */
function gradeCap(category){
  const caps = typeof appGradeCaps === 'function' ? appGradeCaps() : GRADE_CAPS_DEFAULT;
  return caps[category];
}
const GRADE_CATEGORY_LABELS = { performance: 'المهام الأدائية والمشاركة والتفاعل', tests: 'التقويمات الشفهية والتحريرية' };
const GRADE_CATEGORY_SHORT = { performance: 'أدائي', tests: 'اختبارات' };
const DEFAULT_GRADE_COLUMNS = [
  { category: 'performance', name: 'مشاركة', max_score: 10, kind: 'participation' },
  { category: 'performance', name: 'واجبات', max_score: 10, kind: 'homework' },
  { category: 'performance', name: 'مهام أدائية', max_score: 20, kind: 'task' }
];
/* الاختبارات يضيفها المعلم بنفسه (لا هيكل افتراضي)؛ الدرجة الكاملة للاختبار الواحد حتى 40 */
const GRADE_TEST_DEFAULT_MAX = 20;
/* نوع العمود: يدوي، أو مشاركة (نقرات ورقة الحصة +1)، أو واجبات/مهام أدائية (محسوبان تلقائيًا ولا يُعدَّلان يدويًا) */
const GRADE_KIND_LABELS = { manual: 'يدوي', participation: 'مشاركة — +1 بنقرة من ورقة الحصة', homework: 'واجبات — يُحسب تلقائيًا من رصد التسليم', task: 'مهام أدائية — يُحسب تلقائيًا من درجات المهام' };
function isComputedGradeKind(kind){ return kind === 'homework' || kind === 'task'; }

/* ============ دوال صرفة ============ */

function formatScore(n){
  if(n === null || n === undefined || n === '') return '';
  return String(Math.round(Number(n) * 100) / 100);
}

/* نص الإدخال → درجة. فارغ = لم تُرصد (null). يقبل الأرقام العربية و"٫" و"," */
function parseScoreInput(text, max){
  const raw = String(text == null ? '' : text).trim()
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[٫,]/g, '.');
  if(!raw) return { ok: true, value: null };
  if(!/^\d+(\.\d{1,2})?$/.test(raw)) return { ok: false, error: 'رقم غير صالح' };
  const value = Number(raw);
  if(value > Number(max)) return { ok: false, error: 'أكبر من ' + formatScore(max) };
  return { ok: true, value };
}

function gradeCategoryTotal(columns, category, exceptId){
  return (columns || []).filter(c => c.category === category && c.id !== exceptId)
    .reduce((s, c) => s + Number(c.max_score), 0);
}

/* خطأ نصي أو null. draft = { id?, category, name, max_score } */
function validateGradeColumn(columns, draft, scores){
  const name = String(draft.name || '').trim();
  if(!name) return 'اكتب اسم العمود';
  if(name.length > 60) return 'الاسم طويل (60 حرفًا كحد أقصى)';
  const max = Number(draft.max_score);
  if(!(max > 0)) return 'الدرجة القصوى يجب أن تكون أكبر من صفر';
  if(!/^\d+(\.\d{1,2})?$/.test(String(draft.max_score).trim())) return 'الدرجة القصوى رقم بمنزلتين عشريتين كحد أقصى';
  if(max > GRADE_COLUMN_MAX) return `الدرجة القصوى للعمود الواحد ${GRADE_COLUMN_MAX} كحد أقصى`;
  const cap = gradeCap(draft.category);
  const others = gradeCategoryTotal(columns, draft.category, draft.id);
  if(draft.category === 'performance' && others + max > cap){
    return `يتجاوز سقف ${GRADE_CATEGORY_LABELS[draft.category]} (${cap}): الموزّع على الأعمدة الأخرى ${formatScore(others)}، المتبقي ${formatScore(cap - others)}`;
  }
  if(draft.id){
    const over = (scores || []).filter(s => s.column_id === draft.id && Number(s.score) > max).length;
    if(over) return `لا يمكن خفض الدرجة القصوى إلى ${formatScore(max)}: ${arabicCountPhrase(over, CRM_STUDENT_COUNT_FORMS)} ${over === 1 ? 'درجته أعلى' : 'درجاتهم أعلى'} منها. عدّل درجاتهم أولًا.`;
  }
  return null;
}

/* مجموع الطالب ونسبته في كل فئة — من الأعمدة المرصودة له فقط */
function studentGradeSummary(columns, scores, studentId){
  const mine = new Map((scores || []).filter(s => s.student_id === studentId).map(s => [s.column_id, Number(s.score)]));
  const out = {};
  ['performance', 'tests'].forEach(cat => {
    let sum = 0, recordedMax = 0, count = 0;
    (columns || []).filter(c => c.category === cat).forEach(c => {
      if(!mine.has(c.id)) return;
      sum += mine.get(c.id); recordedMax += Number(c.max_score); count++;
    });
    out[cat] = { sum, recordedMax, count, pct: recordedMax ? Math.round(100 * sum / recordedMax) : null };
  });
  return out;
}

/* طريقة احتساب الاختبارات (4.21، قرار المعلم) — تُحفظ في user_app_settings.features.testsMode، والأصل لا يُخزَّن:
   - avg (الأصل): مجموع ما أخذه ÷ مجموع الكامل لما رُصد له.
   - best: أعلى اختبار واحد، ومعه الاختبارات القصيرة (كاملتها أقل من نصف كاملة أكبر اختبار، مثل القراءة من 5).
   - bestOnly: أعلى اختبار واحد فقط، والقصيرة لا تُحسب.
   القصير لا ينافس على «الأعلى» أبدًا: وإلا صار 5 من 5 في القراءة درجةً كاملة للاختبارات كلها. */
const GRADE_TESTS_MODES = {
  avg: { label: 'متوسط كل الاختبارات', note: 'مجموع ما أخذه الطالب من مجموع الدرجات الكاملة لما رُصد له.' },
  best: { label: 'أعلى اختبار + القصيرة', note: 'يُحسب أعلى اختبار واحد مهما كان عددها، ومعه الاختبارات القصيرة (كاملتها أقل من نصف أكبر اختبار، مثل القراءة من 5).' },
  bestOnly: { label: 'أعلى اختبار فقط', note: 'يُحسب أعلى اختبار واحد فقط، والاختبارات القصيرة لا تدخل في الدرجة.' }
};
function normalizeTestsMode(v){ return v === 'best' || v === 'bestOnly' ? v : null; }
function gradeTestsMode(){
  return (typeof appFeatures !== 'undefined' && appFeatures && normalizeTestsMode(appFeatures.testsMode)) || 'avg';
}

/* الاختبارات الأساسية (التي تتنافس على «الأعلى»): كاملتها نصف كاملة أكبر اختبار فأكثر. maxOf: عنصر → درجته الكاملة */
function gradeMainTests(tests, maxOf){
  const top = Math.max(0, ...(tests || []).map(maxOf));
  return (tests || []).filter(x => maxOf(x) * 2 >= top);
}

/* من اختبارات الطالب [{ id, max, score }]: ما يدخل في درجته. الأعلى بالنسبة، ثم الأكبر كاملةً، ثم الأسبق */
function gradeCountedTests(tests, mode){
  const rec = (tests || []).filter(x => x.score !== null);
  if(!normalizeTestsMode(mode)) return rec;
  const main = new Set(gradeMainTests(tests, x => x.max).map(x => x.id));
  let best = null;
  rec.filter(x => main.has(x.id)).forEach(x => {
    const d = best ? x.score / x.max - best.score / best.max : 1;
    if(!best || d > 1e-9 || (Math.abs(d) <= 1e-9 && x.max > best.max)) best = x;
  });
  return rec.filter(x => x === best || (mode === 'best' && !main.has(x.id)));
}

/* جملة تشرح الاحتساب في التقرير وصفحة الطالب؛ فارغة مع المتوسط (الأصل) */
function gradeTestsModeNote(){
  const m = gradeTestsMode();
  return m === 'best' ? 'درجة الاختبارات من أعلى اختبار، ومعه الاختبارات القصيرة.' : m === 'bestOnly' ? 'درجة الاختبارات من أعلى اختبار فقط.' : '';
}

/* نتيجة الطالب في الكشف الثابت:
   - الأداء: مجموع درجات مكوّناته (كل عمود أداء درجته من وزنه).
   - الاختبارات: مجموع ما أخذه ÷ مجموع الدرجات الكاملة لما رُصد له × وزن الاختبارات (أو أعلى اختبار: gradeTestsMode).
   ما لم يُرصد لا يُحسب (لا صفر). points = null لفئة بلا أي رصد.
   testsBonus (اختياري): زيادة أنشطة التحسين (app-56) فوق المحصلة بسقف وزن الاختبارات؛ tests.base قبلها و tests.bonus ما أُضيف فعلًا. */
function studentGradeResult(columns, scores, studentId, caps, testsBonus){
  caps = caps || { performance: gradeCap('performance'), tests: gradeCap('tests') };
  const rows = new Map((scores || []).filter(s => s.student_id === studentId).map(s => [s.column_id, s]));
  const mine = new Map([...rows].map(([k, s]) => [k, Number(s.score)]));
  const r2 = n => Math.round(n * 100) / 100;
  /* imp: إعادة/زيادة على هذا الاختبار (app-56) — للعرض فقط، والدرجة نفسها فعلية */
  const item = c => ({ id: c.id, name: c.name, max: Number(c.max_score), kind: c.kind || 'manual', tool_id: c.tool_id || null, score: mine.has(c.id) ? mine.get(c.id) : null, imp: (rows.get(c.id) || {}).imp || null, xfer: (rows.get(c.id) || {}).xfer || null });
  const parts = (columns || []).filter(c => c.category === 'performance').map(item);
  const tests = (columns || []).filter(c => c.category === 'tests').map(item);
  const pRec = parts.filter(x => x.score !== null);
  const tRec = tests.filter(x => x.score !== null);
  const mode = gradeTestsMode();
  const counted = gradeCountedTests(tests, mode);
  const earned = counted.reduce((a, x) => a + x.score, 0), possible = counted.reduce((a, x) => a + x.max, 0);
  const perf = {
    parts, count: pRec.length,
    max: r2(parts.reduce((a, x) => a + x.max, 0)),
    points: pRec.length ? r2(pRec.reduce((a, x) => a + x.score, 0)) : null
  };
  const tBase = possible ? r2(Math.min(1, earned / possible) * Number(caps.tests)) : null;
  /* لا اختبار في الكشف أصلًا (حُذف آخر اختبار): التحسين متوقف مؤقتًا — درجاته محفوظة ولا تُحسب حتى يُضاف اختبار (3.79) */
  const tSuspended = !tests.length && Number(testsBonus) > 0;
  const tPoints = !(Number(testsBonus) > 0) || tSuspended ? tBase : r2(Math.min(Number(caps.tests), (tBase || 0) + Number(testsBonus)));
  const t = {
    list: tests, mode, counted: counted.map(x => x.id), count: tRec.length, earned: r2(earned), possible: r2(possible), max: Number(caps.tests),
    pct: possible ? (tPoints !== tBase && Number(caps.tests) > 0 ? Math.round(100 * tPoints / Number(caps.tests)) : Math.round(100 * Math.min(1, earned / possible))) : null,
    points: tPoints, base: tBase, bonus: tPoints === null ? 0 : r2(tPoints - (tBase || 0)),
    fromEmpty: tBase === null && tPoints !== null, /* لا اختبار مرصود له: الدرجة من التحسين وحده */
    suspended: tSuspended
  };
  return { performance: perf, tests: t, total: (perf.points === null && t.points === null) ? null : r2((perf.points || 0) + (t.points || 0)) };
}

/* لعمود: كم طالبًا (من طلاب الشعبة الحاليين) بلا درجة، ومتوسط المرصود */
function gradeColumnStats(columnId, scores, studentIds){
  const ids = new Set(studentIds || []);
  const vals = (scores || []).filter(s => s.column_id === columnId && ids.has(s.student_id)).map(s => Number(s.score));
  return {
    missing: ids.size - vals.length,
    avg: vals.length ? Math.round(100 * vals.reduce((a, b) => a + b, 0) / vals.length) / 100 : null
  };
}

function previousGradeTerm(year, semester){
  if(Number(semester) === 2) return { year, semester: 1 };
  const m = /^(\d{4})-(\d{4})$/.exec(String(year || '').trim());
  if(!m) return null;
  return { year: (Number(m[1]) - 1) + '-' + (Number(m[2]) - 1), semester: 2 };
}

/* أعمدة الكشف الجديد: هيكل الفصل السابق لنفس الشعبة (بلا درجات)، وإلا الافتراضي */
function gradeSheetSeed(prevColumns, caps){
  caps = caps || { performance: gradeCap('performance'), tests: gradeCap('tests') };
  /* الاختبارات خاصة بكل فصل: لا تُنسخ من الفصل السابق */
  prevColumns = (prevColumns || []).filter(c => c.category !== 'tests');
  if(prevColumns.length){
    const prev = prevColumns.map(c => ({ category: c.category, name: c.name, max_score: Number(c.max_score), measures: c.measures || null, position: c.position || 0, kind: c.kind || 'manual', tool_id: c.tool_id || null }));
    return fitColumnsToCaps(prev, caps, false); /* يُصغَّر فقط إن تجاوز السقف الحالي */
  }
  const seed = DEFAULT_GRADE_COLUMNS.map((c, i) => ({ category: c.category, name: c.name, max_score: c.max_score, measures: null, position: i, kind: c.kind }));
  return fitColumnsToCaps(seed, caps, true); /* الافتراضي يملأ توزيع المعلم بنسبه */
}

/* يوزّع درجات أعمدة كل فئة على سقفها بالنسبة نفسها (بمنازل 0.5، والباقي على
   الأخير). exact=false: لا يمسّ فئة مجموعها ضمن السقف. سقف 0 = لا أعمدة للفئة. */
function fitColumnsToCaps(columns, caps, exact){
  const out = [];
  out.push(...columns.filter(c => c.category === 'tests')); /* الاختبارات بلا سقف */
  ['performance'].forEach(cat => {
    let cols = columns.filter(c => c.category === cat);
    const cap = Number(caps[cat]);
    const total = cols.reduce((t, c) => t + c.max_score, 0);
    if(!cols.length || (!exact && total <= cap)){ out.push(...cols); return; }
    if(!(cap > 0)) return;
    const n = Math.max(1, Math.min(cols.length, Math.floor(cap / 0.5))); /* لا عمود أقل من 0.5 */
    cols = cols.slice(0, n);
    const sub = cols.reduce((t, c) => t + c.max_score, 0) || n;
    const scaled = cols.map(c => Object.assign({}, c, { max_score: Math.max(0.5, Math.round(c.max_score * cap / sub * 2) / 2) }));
    const last = scaled[scaled.length - 1];
    last.max_score = Math.round((last.max_score + cap - scaled.reduce((t, c) => t + c.max_score, 0)) * 100) / 100;
    if(last.max_score <= 0 || scaled.some(c => c.max_score > GRADE_COLUMN_MAX)){
      /* حالة طرفية (نِسَب حادة): توزيع متساوٍ والباقي على الأخير */
      const each = Math.floor(cap / n * 2) / 2;
      const eq = cols.map(c => Object.assign({}, c, { max_score: each }));
      eq[n - 1].max_score = Math.round((cap - each * (n - 1)) * 100) / 100;
      out.push(...eq);
      return;
    }
    out.push(...scaled);
  });
  return out;
}

/* الكشف "موجود" بأعمدته الأساسية؛ أعمدة الأدوات الخاصة وحدها تُنشأ تلقائيًا عند الرصد ولا تكفي */
function hasBaseGradeColumns(columns){ return (columns || []).some(c => !c.tool_id); }

/* السقف المتبقي لكل فئة بعد أعمدة قائمة (أعمدة أدوات أُنشئت قبل الكشف) */
function capsAfterColumns(columns){
  const used = cat => (columns || []).filter(c => c.category === cat).reduce((t, c) => t + Number(c.max_score), 0);
  return { performance: Math.max(0, gradeCap('performance') - used('performance')), tests: Math.max(0, gradeCap('tests') - used('tests')) };
}

/* نص الهيكل الافتراضي كما سيُنشأ فعلًا بتوزيع المعلم */
function defaultGradeSeedText(){
  return gradeSheetSeed([]).map(c => `${c.name} ${formatScore(c.max_score)}`).join(' · ');
}

function sortGradeColumns(columns){
  const rank = { performance: 0, tests: 1 };
  return (columns || []).slice().sort((a, b) => rank[a.category] - rank[b.category] ||
    (a.position || 0) - (b.position || 0) || String(a.created_at || '').localeCompare(String(b.created_at || '')));
}

/* رسالة مفهومة لأخطاء حماية قاعدة البيانات */
function gradeDbErrorMessage(error){
  const msg = (error && error.message) || '';
  if(msg.indexOf('grade_cap_exceeded') !== -1) return 'يتجاوز سقف الفئة — ربما عُدّل الكشف من جهاز آخر. حدّث الصفحة.';
  if(msg.indexOf('grade_score_above_max') !== -1) return 'درجة أكبر من الدرجة القصوى للعمود — ربما عُدّل العمود من جهاز آخر.';
  if(msg.indexOf('grade_max_below_scores') !== -1) return 'توجد درجات مرصودة أعلى من الدرجة القصوى الجديدة.';
  return msg;
}

/* أي تعديل على الدرجات يغيّر بطاقات الانتباه (القاعدتان 8 و9) */
function afterCrmGradesChanged(){
  if(typeof invalidateAttention === 'function'){ invalidateAttention(); refreshAttention(); }
}

/* ============ الحالة والتحميل ============ */
let crmGradesToken = 0;
let crmGrades = null;      /* { sectionId, year, semester, columns, scores } */
let crmGradeEntry = null;  /* { columnId, saving } */
let crmGradeColumnDraft = null; /* { id?, category, saving } */
let crmGradeBusy = false;
let crmGradesDetail = false; /* الكشف التفصيلي (كل الأعمدة للتعديل اليدوي) بدل المبسّط */

function crmGradesSectionId(){
  const sorted = crmSections.slice().sort((a, b) => crmSectionOptionLabel(a).localeCompare(crmSectionOptionLabel(b), 'ar', { numeric: true }));
  let saved = null;
  try{ saved = localStorage.getItem('crm_grades_section'); } catch(e){}
  if(saved && crmSectionById(saved)) return saved;
  return sorted.length ? sorted[0].id : null;
}

/* الدرجات الفعلية من الخام: تحسين الدرجات (app-56) ثم ما رُحِّل من رصيد المشاركة الزائد (app-57) بسقف البند */
function gradeEffectiveScores(columns, raw, improve, extra){
  let out = improve && typeof improveEffectiveScores === 'function' ? improveEffectiveScores(columns, raw, improve.list, improve.scores) : raw;
  if(extra && extra.moves && extra.moves.length && typeof extraEffectiveScores === 'function') out = extraEffectiveScores(columns, out, extra.moves);
  return out;
}

async function loadCrmGradeSheet(sectionId){
  const { year, semester } = crmCurrentTerm();
  const uid = currentUser.id;
  const { data: columns, error } = await sb.from('classroom_grade_columns').select('*')
    .eq('teacher_id', uid).eq('section_id', sectionId).eq('academic_year', year).eq('semester', semester);
  if(error) return { error };
  /* عمود الواجبات المحسوب يُحدَّث قبل العرض (واجب انقضى موعده منذ آخر فتح
     يُحسب الآن). فشل المزامنة لا يمنع عرض الكشف بآخر قيم محفوظة. */
  /* أداة مخفية: عمودها لا يُعاد حسابه ولا يُعرض ولا يُحسب — بياناته باقية */
  const visible = (columns || []).filter(gradeColumnVisible);
  const term = { year, semester };
  /* تفصيل الفترات (app-27): عمود → (طالب → { p1, p2, p3 }) لعرض المكوّن الذي له أكثر من فترة */
  const breakdown = new Map();
  const ids = crmStudentsOfSection(sectionId).map(st => st.id);
  const multi = c => periodCfg(term, periodCompKeyOfColumn(c)).n > 1;
  /* أنشطة تحسين الدرجات (app-56): تُحمَّل مرة واحدة للكشف كله. فشلها لا يمنع عرض الكشف (بلا زيادات) */
  const improveP = (typeof loadImprovementsForStudents === 'function' && ids.length
    ? loadImprovementsForStudents(ids, term).then(d => ({ list: d.list, scores: d.scores, idx: improveIndex(d.list, d.scores) })) : Promise.resolve(null))
    .catch(() => null);
  let taskApplied = new Map(), taskSuspended = false;
  /* كل مكوّن مستقل عن غيره: تُحدَّث كلها معًا (لا واحدًا بعد الآخر — كان الكشف ينتظر ~10 رحلات متتالية).
     كلٌّ يكتب عموده فقط، وفشل أحدها لا يمنع عرض الكشف بآخر قيم محفوظة. معايير سلّم التقدير تُحمَّل معها. */
  const jobs = [];
  const hwCol = visible.find(c => c.kind === 'homework' && !c.tool_id);
  if(hwCol && typeof syncHomeworkColumn === 'function') jobs.push((async () => {
    try{
      const hw = await loadSectionHomework(sectionId, term);
      await syncHomeworkColumn(hwCol, sectionId, hw);
      if(multi(hwCol)){
        const counted = countedHomework(hw.homeworks, hw.statusRows, localIsoDate());
        const idx = homeworkStatusIndex(hw.statusRows), pc = periodCfg(term, 'kind:homework');
        breakdown.set(hwCol.id, new Map(ids.map(id => [id, homeworkPeriodScores(counted, idx, id, hwCol.max_score, pc)])));
      }
    } catch(e){}
  })());
  const taskCol = visible.find(c => c.kind === 'task' && !c.tool_id);
  if(taskCol && typeof syncTaskColumn === 'function') jobs.push((async () => {
    try{
      const imp = await improveP;
      const synced = await syncTaskColumn(taskCol, sectionId, term, null, imp || { idx: null, list: [], scores: [] });
      if(synced && synced.applied) taskApplied = synced.applied;
      if(synced && synced.suspended) taskSuspended = true;
      if(multi(taskCol) && ids.length){
        const { tasks, rows } = synced || await loadTaskScoresForStudents(ids, term);
        const pc = periodCfg(term, 'kind:task');
        breakdown.set(taskCol.id, new Map(ids.map(id => [id, taskPeriodScores(tasks, rows, id, taskCol.max_score, pc, imp && !taskSuspended ? improveTaskOf(imp.idx, id) : null)])));
      }
    } catch(e){}
  })());
  /* أعمدة أدوات الحالة/الدرجة الخاصة */
  for(const tc of visible.filter(c => c.tool_id)){
    const tool = typeof customToolById === 'function' ? customToolById(tc.tool_id) : null;
    if(tool && tool.tool_type !== 'counter') jobs.push((async () => {
      try{
        await syncToolColumn(tc, tool, sectionId, term);
        if(multi(tc) && ids.length){
          const byStudent = await loadToolMarksByStudent(tool, ids, term);
          const pc = periodCfg(term, 'tool:' + tool.id);
          breakdown.set(tc.id, new Map(ids.map(id => [id, toolPeriodScores(tool, byStudent.get(id), tc.max_score, pc)])));
        }
      } catch(e){}
    })());
  }
  /* المرصود مباشرة (المشاركة، العدّاد، اليدوي): درجات الفترات — للرصد اليدوي دائمًا، وللعرض متى كان له أكثر من فترة.
     فتح الكشف لا يكتب أي درجة (أُلغي ملء «يبدأ من الكاملة» — 3.61) */
  for(const c of visible.filter(isDirectPeriodColumn)) jobs.push((async () => {
    try{
      const cfg = periodCfg(term, periodCompKeyOfColumn(c));
      /* عمود أُنشئ بعد ضبط الفترات (أو من جهاز آخر): الفترات المحسوبة تُصحَّح قبل العرض */
      const want = countedPeriodsOf(cfg);
      if((c.counted_periods == null ? null : Number(c.counted_periods)) !== want){
        const { error: cErr } = await sb.rpc('set_column_counted_periods', { p_column_id: c.id, p_counted: want });
        if(!cErr) c.counted_periods = want;
      }
      const [{ data, error: mErr }, rows] = await Promise.all([
        sb.from('classroom_grade_scores').select('student_id, score').eq('teacher_id', uid).eq('column_id', c.id),
        loadPeriodRows(c.id)]);
      if(mErr) throw mErr;
      breakdown.set(c.id, participationPeriodBreakdown(new Map((data || []).map(r => [r.student_id, Number(r.score)])), rows));
    } catch(e){}
  })());
  const rubricP = rubricLoadCriteria((columns || []).filter(c => c.category === 'tests' && !c.tool_id).map(c => c.id));
  await Promise.all(jobs);
  let scores = [];
  if((columns || []).length){
    const { data, error: sErr } = await sb.from('classroom_grade_scores').select('id, column_id, student_id, score')
      .eq('teacher_id', uid).in('column_id', columns.map(c => c.id));
    if(sErr) return { error: sErr };
    scores = data || [];
  }
  const rubric = await rubricP;
  const imp = await improveP;
  /* رصيد المشاركة الزائد وترحيله (app-57): فشله لا يمنع عرض الكشف (بلا ترحيل) */
  let extra = null;
  if(typeof loadGradeExtraForColumns === 'function' && (columns || []).length){
    try{
      const d = await loadGradeExtraForColumns((columns || []).map(c => c.id));
      extra = { extras: d.extras, moves: d.moves, idx: gradeExtraIndex(d.extras, d.moves, sortGradeColumns(columns || []).map(c => c.id)) };
    } catch(e){ extra = null; }
  }
  const improve = imp ? { list: imp.list, scores: imp.scores, idx: imp.idx, taskApplied, taskSuspended } : null;
  /* scores = الدرجات الفعلية (بعد الإعادة والزيادة على اختبار معيّن — app-56) لكل عرض وحساب وتقرير وتصدير؛
     rawScores = كما رصدها المعلم، لمسارات التعديل والاستيراد وحدها (لا تُكتب درجة الإعادة مكان الأصلية) */
  return {
    sectionId, year, semester, breakdown, rubric, rawScores: scores,
    scores: gradeEffectiveScores(visible, scores, improve, extra),
    improve, extra,
    columns: sortGradeColumns(visible),
    allColumns: sortGradeColumns(columns || []), /* لسقف الفئة وفحص التكرار: القاعدة تعدّ المخفي أيضًا */
    hiddenColumns: sortGradeColumns((columns || []).filter(c => !gradeColumnVisible(c)))
  };
}

/* ============ الكشف ============ */
async function renderCrmGrades(){
  const box = document.getElementById('crmGradesBody');
  if(!box) return;
  const token = ++crmGradesToken;
  crmGradeEntry = null;
  crmGradeImport = null;
  if(!crmSections.length){
    box.innerHTML = '<div class="empty-state">أضف شعبك أولًا من تبويب "الطلاب".</div>';
    return;
  }
  const sectionId = crmGradesSectionId();
  const head = crmGradesSectionPickerHtml(sectionId) + crmGradesViewSwitchHtml();
  if(crmGradesView() === 'summary'){ renderCrmSectionSummary(sectionId, head); return; }
  crmSummaryToken++; /* ملخص قيد التحميل لا يكتب فوق الكشف */
  box.innerHTML = head + '<div class="loading-state">جارٍ التحميل...</div>';
  const res = await loadCrmGradeSheet(sectionId);
  if(token !== crmGradesToken) return; /* تغيّرت الشعبة أو الفصل أثناء التحميل */
  if(res.error){
    box.innerHTML = head + `<div class="empty-state">تعذّر تحميل الكشف. <button class="btn btn-outline crm-mini-btn" onclick="renderCrmGrades()">إعادة المحاولة</button></div>`;
    return;
  }
  crmGrades = res;
  if(typeof crmGradesSettingsOpen !== 'undefined' && crmGradesSettingsOpen){ box.innerHTML = head + crmGradeSettingsHtml(res); paintCrmGradeSettings(); return; }
  box.innerHTML = crmGradesPageHtml(res);
  crmGradeScrollHint();
}

function setCrmGradesDetail(on){
  crmGradesDetail = !!on;
  crmGradeStudentId = null;
  renderCrmGrades();
}

/* لا كشف للشعبة في هذا الفصل بعد: معالج البداية (app-28) */
function crmGradeCreateCardHtml(){
  if(typeof crmGradeWizardHtml === 'function') return crmGradeWizardHtml();
  const term = crmCurrentTerm();
  return `<div class="crm-today-card">
      <div class="crm-today-title">لا كشف درجات لهذه الشعبة في ${escapeHtml(getCrmSemesterLabel())}</div>
      <p style="font-size:12px;color:var(--muted);line-height:1.8;margin:0 0 10px;">يُنشأ الكشف بمكوّنات الأداء: ${escapeHtml(defaultGradeSeedText())}${appToolOn('tests') ? '، والاختبارات تضيفها متى شئت بأي عدد' : ''}.</p>
      <button class="btn btn-primary" id="crmGradesCreateBtn" onclick="createCrmGradeSheet()" data-year="${escapeHtml(term.year)}">إنشاء الكشف</button>
    </div>`;
}

/* ============ الكشف المبسّط: سطر لكل طالب ============ */
function crmGradeSimpleHtml(g){
  if(!hasBaseGradeColumns(g.allColumns || g.columns)) return crmGradeCreateCardHtml();
  const testsOn = appToolOn('tests');
  const caps = { performance: gradeCap('performance'), tests: gradeCap('tests') };
  const students = crmStudentsOfSection(g.sectionId);
  const ids = students.map(s => s.id);
  const perfCols = g.columns.filter(c => c.category === 'performance');
  const perfMax = perfCols.reduce((a, c) => a + Number(c.max_score), 0);
  const totalMax = perfMax + (testsOn ? caps.tests : 0);

  /* سطر توزيع قصير وترس واحد للإعداد (التفصيل كله داخل شاشة الإعداد) */
  const distHtml = `<div class="crm-gs-dist crm-gs-distline"><span>التوزيع: <b>الأداء ${formatScore(perfMax)}</b>${testsOn ? ` · <b>الاختبارات ${formatScore(caps.tests)}</b>` : ''}</span>
    <button type="button" class="crm-ic-btn" aria-label="إعداد الدرجات" title="إعداد الدرجات (يُطبَّق على كل شعبك لهذا الفصل)" onclick="openCrmGradeSettings()">⚙</button></div>` + hiddenGradeColumnsLineHtml(g.hiddenColumns);
  if(!g.columns.length && !testsOn) return distHtml + '<div class="empty-state">كل أعمدة هذا الكشف لأدوات مخفية.</div>';
  if(!students.length) return distHtml + '<div class="empty-state">لا طلاب مربوطون بهذه الشعبة.</div>';

  const rows = students.map(st => {
    const t = studentGradeTotal(studentGradeResult(g.columns, g.scores, st.id, caps, gradeImproveTests(g, st.id)), testsOn, caps);
    const r0 = studentGradeResult(g.columns, g.scores, st.id, caps, gradeImproveTests(g, st.id));
    const imp = (testsOn ? r0.tests.bonus : 0) + gradeImproveTaskApplied(g, st.id);
    const impEmpty = (testsOn && r0.tests.fromEmpty) || gradeImproveTaskEmpty(g, st.id);
    return { id: st.id, name: st.full_name, points: t.points, recordedMax: t.recordedMax, tone: gradeTone(t.points, t.recordedMax), imp, impEmpty };
  });
  const sum = gradeListSummary(rows);
  /* الشريط نفسه زر «تحليل الدرجات» (app-29): لا زر إضافي بالشاشة */
  let html = `<button type="button" class="crm-gs-strip crm-gs-strip-btn" aria-label="تحليل الدرجات" onclick="openCrmGradeAnalysis()">
    <span>متوسط الشعبة<b>${sum.avg === null ? '—' : formatScore(sum.avg)}</b></span>
    <span>تحت النصف<b class="${sum.low ? 'gs-tone-lo' : ''}">${sum.low}</b></span>
    <span>لم يُرصد<b>${sum.none}</b></span>
    <span class="crm-gs-strip-go">تحليل<b aria-hidden="true">‹</b></span></button>` + distHtml;
  /* «رصد»: أزرار الأعمدة التي تُرصد يدويًا (بديل عناوين الجدول)؛ المحسوب تلقائيًا لا يظهر هنا */
  /* اختبار بسلّم تقدير (معيار): لا يُرصد بخانة درجة هنا — زره يفتح ورقة الحصة على الاختبار نفسه (كان يغيب عن «رصد») */
  const recCols = g.columns.filter(c => crmGradeColumnEditable(c) || (c.category === 'tests' && !c.tool_id && rubricIsColumn(c.id)));
  if(recCols.length) html += `<div class="crm-gs-rec"><span>رصد:</span>${recCols.map(c => rubricIsColumn(c.id)
    ? `<button type="button" class="crm-gs-recchip" onclick="openCrmGradeRubric('${c.id}')">🎯 ${escapeHtml(c.name)}</button>`
    : `<button type="button" class="crm-gs-recchip" onclick="openCrmGradeEntry('${c.id}')">${escapeHtml(c.name)}</button>`).join('')}</div>`;
  const SORT_LABEL = { name: 'أبجدي', low: 'الأضعف أولًا', high: 'الأعلى أولًا' };
  html += `<div class="crm-gs-listrow"><div class="crm-gs-listhead">الطلاب <small>الدرجة من ${formatScore(totalMax)}</small></div><button type="button" class="crm-gs-sortbtn" aria-label="الترتيب" onclick="cycleCrmGradesSort()">${SORT_LABEL[crmGradesSortMode()]} ⇅</button></div><div class="crm-gs-list">`;
  sortGradeRows(rows, crmGradesSortMode()).forEach(r => {
    /* اللون حسب ما رُصد فقط، فإن كان الرصد ناقصًا نذكر "رُصد من كم" كي لا يُقرأ الرقم على 40 كاملة */
    const partial = r.points !== null && r.recordedMax < totalMax;
    const pct = r.points === null || !(totalMax > 0) ? 0 : Math.max(0, Math.min(100, Math.round(100 * r.points / totalMax)));
    html += `<button type="button" class="crm-gs-item" id="crmGsRow_${r.id}" onclick="openCrmGradeStudentDetail('${r.id}')">
      <span class="crm-gs-iname">${escapeHtml(r.name)}<span class="crm-gs-mini"><i class="gs-bg-${r.tone}" style="width:${pct}%"></i></span></span>
      <span class="crm-gs-itot">${r.points === null ? '<span class="crm-gs-none">— لم يُرصد</span>' : `<span class="crm-gs-score"><b class="gs-tone-${r.tone}">${formatScore(r.points)}</b>${improveMarkHtml(r.imp, r.impEmpty)}${partial ? `<small class="crm-gs-part">رُصد من ${formatScore(r.recordedMax)} فقط</small>` : ''}</span>`}<span class="crm-gs-chev" aria-hidden="true">‹</span></span>
    </button>`;
  });
  html += '</div>';
  return html;
}

/* ترتيب قائمة الكشف: أبجدي (كما وصلت)، أو الأضعف/الأعلى أولًا — من لم يُرصد له يبقى آخرًا دائمًا */
function crmGradesSortMode(){
  let m = null;
  try{ m = localStorage.getItem('crm_grades_sort'); } catch(e){}
  return m === 'low' || m === 'high' ? m : 'name';
}

function cycleCrmGradesSort(){
  setCrmGradesSort({ name: 'low', low: 'high', high: 'name' }[crmGradesSortMode()] || 'name');
}

function setCrmGradesSort(mode){
  try{ localStorage.setItem('crm_grades_sort', mode); } catch(e){}
  paintCrmGradesCached();
}

/* دالة صرفة: صفوف {points} ← نسخة مرتبة (الأصل لا يتغيّر)؛ الترتيب ثابت للمتساوين */
function sortGradeRows(rows, mode){
  const copy = rows.slice();
  if(mode !== 'low' && mode !== 'high') return copy;
  const dir = mode === 'low' ? 1 : -1;
  return copy.map((r, i) => ({ r, i })).sort((a, b) => {
    const pa = a.r.points, pb = b.r.points;
    if(pa === null && pb === null) return a.i - b.i;
    if(pa === null) return 1;
    if(pb === null) return -1;
    return (pa - pb) * dir || a.i - b.i;
  }).map(x => x.r);
}

/* دالة صرفة: متوسط من رُصد له شيء، وعدد من دون النصف (حسب ما رُصد)، وعدد من لم يُرصد له */
function gradeListSummary(rows){
  const rec = rows.filter(r => r.points !== null);
  const avg = rec.length ? Math.round(100 * rec.reduce((a, r) => a + r.points, 0) / rec.length) / 100 : null;
  return { avg, low: rec.filter(r => r.tone === 'lo').length, none: rows.length - rec.length };
}

/* مجموع الطالب، ومن كم رُصد فعلًا (لتلوين عادل: ما لم يُرصد لا يُحسب عليه) */
function studentGradeTotal(r, testsOn, caps){
  const perfRecMax = r.performance.parts.filter(x => x.score !== null).reduce((a, x) => a + x.max, 0);
  const testsRec = testsOn && r.tests.points !== null;
  const points = testsOn ? r.total : r.performance.points;
  return { points, recordedMax: perfRecMax + (testsRec ? Number(caps.tests) : 0) };
}

/* أحمر دون النصف، ذهبي دون 80%، أخضر فما فوق */
function gradeTone(points, max){
  if(points === null || !(max > 0)) return 'none';
  const pct = points / max;
  return pct < 0.5 ? 'lo' : pct < 0.8 ? 'mid' : 'hi';
}

/* ============ صفحة الطالب (من الضغط على اسمه في الكشف) ============ */
let crmGradeStudentId = null;

function resetCrmGradeStudent(){ crmGradeStudentId = null; }

function openCrmGradeStudentDetail(studentId){
  const g = crmGrades;
  if(!g || !crmStudentsOfSection(g.sectionId).some(x => x.id === studentId)) return;
  crmGradeStudentId = studentId;
  paintCrmGradesCached();
  const box = document.getElementById('crmGradesBody');
  if(box && box.scrollIntoView) box.scrollIntoView({ block: 'start' });
}

function closeCrmGradeStudent(){
  const id = crmGradeStudentId;
  crmGradeStudentId = null;
  paintCrmGradesCached();
  const row = id && document.getElementById('crmGsRow_' + id);
  if(row && row.scrollIntoView) row.scrollIntoView({ block: 'center' });
}

/* إعادة الرسم من الكشف المحمّل (بلا إعادة تحميل) — وإلا تحميل كامل */
function paintCrmGradesCached(){
  const box = document.getElementById('crmGradesBody');
  const g = crmGrades;
  if(!box || !g || g.sectionId !== crmGradesSectionId()) return renderCrmGrades();
  box.innerHTML = crmGradesPageHtml(g);
  crmGradeScrollHint();
}

function crmGradesPageHtml(g){
  if(crmGradeStudentId){
    const page = crmGradeStudentPageHtml(g, crmGradeStudentId);
    if(page) return page;
    crmGradeStudentId = null;
  }
  /* الجدول الكامل لم يعد يُعرض (مرهق على الجوال): الرصد من أزرار «رصد» وتعديل الدرجة من صفحة الطالب، والجدول الكامل في «تصدير الكشف» */
  const plus = hasBaseGradeColumns(g.allColumns || g.columns) ? '<button type="button" class="crm-gs-plus" aria-label="إضافة ونقل الدرجات" title="إضافة اختبار، استيراد، قالب، تصدير" onclick="openCrmGradeToolsMenu()">＋</button>' : '';
  /* مبدّل الفترة (app-27): «الكل» = المجاميع، أو فترة واحدة تُعرض درجاتها وتُرصد فيها */
  const vp = typeof crmGradesViewPeriod === 'function' && hasBaseGradeColumns(g.allColumns || g.columns) ? crmGradesViewPeriod(g) : null;
  return crmGradesSectionPickerHtml(g.sectionId, plus) + crmGradesViewSwitchHtml() + (typeof crmGradesPeriodBarHtml === 'function' ? crmGradesPeriodBarHtml(g) : '')
    + (vp ? crmGradePeriodViewHtml(g, vp) : crmGradeSimpleHtml(g));
}

function crmGradeBarHtml(score, max){
  if(score === null || !(max > 0)) return '<div class="crm-gs-bar"></div>';
  const pct = Math.max(0, Math.min(100, Math.round(100 * score / max)));
  return `<div class="crm-gs-bar"><i class="gs-bg-${gradeTone(score, max)}" style="width:${pct}%"></i></div>`;
}

function crmGradeStudentPageHtml(g, studentId){
  const students = crmStudentsOfSection(g.sectionId);
  const idx = students.findIndex(x => x.id === studentId);
  if(idx === -1) return null;
  const st = students[idx];
  const testsOn = appToolOn('tests');
  const caps = { performance: gradeCap('performance'), tests: gradeCap('tests') };
  const r = studentGradeResult(g.columns, g.scores, studentId, caps, gradeImproveTests(g, studentId));
  const t = studentGradeTotal(r, testsOn, caps);
  const totalMax = r.performance.max + (testsOn ? Number(caps.tests) : 0);
  const none = txt => `<span class="crm-gs-none">${txt}</span>`;
  const editOf = colId => { const col = colId ? g.columns.find(c => c.id === colId) : null; return col && crmGradeColumnEditable(col) ? col : null; };
  const row = (name, score, max, extra, colId) => {
    const col = editOf(colId);
    return `<div class="crm-gs-prow${col ? ' is-edit' : ''}"${col ? ` role="button" tabindex="0" onclick="openCrmGradeCell('${col.id}', '${studentId}')" onkeydown="if(event.key==='Enter')this.click()"` : ''}>
      <div class="crm-gs-plabel"><span>${escapeHtml(name)}</span><span>${score === null ? none('لم يُرصد بعد') : `${formatScore(score)} من ${formatScore(max)}${extra || ''}`}${col ? `<span class="crm-gs-pen" aria-hidden="true">${score === null ? '＋' : '✎'}</span>` : ''}</span></div>
      ${crmGradeBarHtml(score, max)}</div>`;
  };
  const canEdit = r.performance.parts.concat(testsOn ? r.tests.list : []).some(x => editOf(x.id));
  const prev = students[idx - 1], next = students[idx + 1];
  const perf = `<div class="crm-gs-pcard"><div class="crm-gs-phead"><b>الأداء</b><span>${r.performance.points === null ? '—' : formatScore(r.performance.points)} <small>من ${formatScore(r.performance.max)}</small></span></div>
    ${r.performance.parts.map(x => crmGradePeriodPartHtml(g, x, studentId) || row(x.name, x.score, x.max, (x.kind === 'task' && !x.tool_id ? improveTaskMarkHtml(g, studentId) : '') + gradeExtraMark(x.xfer), x.id)).join('') || '<div class="crm-today-empty">لا مكوّنات أداء.</div>'}</div>`;
  const rec = r.tests.list.filter(x => x.score !== null);
  const tests = testsOn ? `<div class="crm-gs-pcard"><div class="crm-gs-phead"><b>الاختبارات</b><span>${r.tests.points === null ? '—' : formatScore(r.tests.points)} <small>من ${formatScore(caps.tests)}</small>${improveTestsMarkHtml(r.tests)}</span></div>
    ${r.tests.list.map(x => row(x.name, x.score, x.max, x.score === null ? '' : ` · ${Math.round(100 * x.score / x.max)}%${improveCellNoteHtml(x.imp)}${gradeExtraMark(x.xfer)}${r.tests.counted.includes(x.id) ? '' : ' · لا يُحسب'}`, x.id)).join('') || '<div class="crm-today-empty">لا اختبارات بعد.</div>'}
    ${r.tests.mode !== 'avg' && rec.length ? `<p class="crm-gs-note">${gradeTestsModeNote()}</p>` : ''}
    ${r.tests.fromEmpty ? `<p class="crm-gs-note">لا اختبار مرصود له: الدرجة من نشاط التحسين وحده (${formatScore(r.tests.points)} من ${formatScore(caps.tests)}).</p>` : ''}
    ${rec.length ? (r.tests.bonus > 0
      ? `<p class="crm-gs-note">المحصلة: ${formatScore(r.tests.earned)} من ${formatScore(r.tests.possible)} × ${formatScore(caps.tests)} = ${formatScore(r.tests.base)}، + تحسين ${formatScore(r.tests.bonus)} = <b>${formatScore(r.tests.points)}</b> (بحد ${formatScore(caps.tests)})</p>`
      : `<p class="crm-gs-note">المحصلة: ${formatScore(r.tests.earned)} من ${formatScore(r.tests.possible)} = ${r.tests.pct}% × ${formatScore(caps.tests)} = <b>${formatScore(r.tests.points)}</b></p>`) : ''}</div>` : '';
  return `<div class="crm-gs-ptop"><button type="button" class="btn btn-outline crm-mini-btn" onclick="closeCrmGradeStudent()">→ قائمة الطلاب</button><span>${idx + 1} من ${students.length}</span></div>
    <h3 class="crm-gs-pname">${escapeHtml(st.full_name)}</h3>
    <div class="crm-gs-psub">${escapeHtml(crmSectionLabel(g.sectionId))}</div>
    <div class="crm-gs-ptotal"><span>المجموع</span><span><b>${t.points === null ? '—' : formatScore(t.points)}</b> <small>من ${formatScore(totalMax)}</small></span></div>
    ${canEdit ? '<p class="crm-gs-hint">اضغط على أي درجة لتعديلها</p>' : ''}
    ${perf}${tests}
    ${crmGradeExtraLineHtml(g, studentId)}
    <p class="crm-gs-note">ما لم يُرصد لا يُحسب على الطالب.</p>
    <div class="crm-gs-pnav">
      <button type="button" class="btn btn-outline"${prev ? ` onclick="openCrmGradeStudentDetail('${prev.id}')"` : ' disabled'}>‹ الطالب السابق</button>
      <button type="button" class="btn btn-outline"${next ? ` onclick="openCrmGradeStudentDetail('${next.id}')"` : ' disabled'}>الطالب التالي ›</button>
    </div>
    <button type="button" class="btn btn-outline" style="width:100%;justify-content:center;margin-top:8px;" onclick="openStudentReportChooser('${st.id}')">🖨 تقرير الطالب — طباعة / حفظ PDF</button>
    <button type="button" class="btn btn-outline" style="width:100%;justify-content:center;margin-top:8px;" onclick="openCrmStudentProfile('${st.id}', { type: 'tab', tab: 'grades' })">ملف الطالب</button>`;
}

/* علامة الترحيل من رصيد المشاركة (app-57) — فارغة إن لم يُحمَّل الملف */
function gradeExtraMark(xfer){ return xfer && typeof extraMarkHtml === 'function' ? extraMarkHtml(xfer) : ''; }

/* سطر رصيد المشاركة الزائد في صفحة الطالب: الرصيد المتاح وما رُحِّل، وزر يفتح شاشة الترحيل لهذا الطالب */
function crmGradeExtraLineHtml(g, studentId){
  const e = typeof gradeExtraOf === 'function' ? gradeExtraOf(g, studentId) : null;
  if(!e || !(e.extra > 0)) return '';
  return `<div class="crm-gs-pcard"><div class="crm-gs-phead"><b>رصيد المشاركة الزائد</b><span>${formatScore(e.avail)} <small>${e.used > 0 ? '· رُحِّل ' + formatScore(e.used) : 'نقطة متاحة'}</small></span></div>
    <button type="button" class="btn btn-outline crm-mini-btn" style="margin-top:6px;" onclick="openGradeExtra('${g.sectionId}', '${studentId}')">${e.avail > 0 ? 'رحّل الرصيد لبند آخر' : 'ما رُحِّل'}</button></div>`;
}

/* إعداد فترات عمود في الكشف المحمّل (app-27) */
function gradeColumnPeriodCfg(g, c){
  const key = periodCompKeyOfColumn(c);
  return key ? periodCfg({ year: g.year, semester: g.semester }, key) : { n: 1, starts: [] };
}

/* مكوّن بأكثر من فترة في صفحة الطالب: شريط لكل فترة، وطريقة حساب المعدّل تحتها */
function crmGradePeriodPartHtml(g, x, studentId){
  const col = (g.columns || []).find(c => c.id === x.id);
  const cfg = col ? gradeColumnPeriodCfg(g, col) : { n: 1 };
  const per = g.breakdown && g.breakdown.get(x.id);
  if(!per || cfg.n < 2) return ''; /* فترة واحدة: سطر عادي */
  const b = per.get(studentId) || { p1: null, p2: null, p3: null };
  const vals = [1, 2, 3].slice(0, cfg.n).map(p => (b['p' + p] === undefined ? null : b['p' + p]));
  if(vals.every(v => v === null) && x.score === null) return ''; /* لا رصد بعد: سطر عادي بلا تفصيل فارغ */
  const now = currentPeriodOf(cfg);
  const counted = countedPeriodsOf(cfg) || cfg.n;
  const none = txt => `<span class="crm-gs-none">${txt}</span>`;
  const sub = p => {
    const v = vals[p - 1];
    const label = p > now ? none('لم تبدأ') : v === null ? none('لم يُرصد') : `${formatScore(v)} من ${formatScore(x.max)}`;
    const tag = p === now && !cfg.ended ? ` <small>(جارية${p > counted ? ' — تُحسب عند انتهائها' : cfg.live && p > 1 ? ' — تُحسب الآن' : ''})</small>` : '';
    return `<div class="crm-gs-sub"><span>${PERIOD_NAMES[p]}${tag}</span><span>${label}</span></div>${p > now ? '' : crmGradeBarHtml(v, x.max)}`;
  };
  /* الدرجة = معدّل الفترات المحسوبة (الجارية بعد الأولى لا تُحسب حتى تنتهي) */
  const rec = vals.slice(0, counted).filter(v => v !== null);
  /* bdi: المعادلة تُقرأ كما تُكتب (لا يقلبها اتجاه الصفحة) */
  const pending = !cfg.ended && now > counted ? ` — و${PERIOD_NAMES[now]} تُحسب عند انتهائها` : '';
  const only = vals.slice(0, counted).findIndex(v => v !== null) + 1;
  const calc = rec.length > 1 ? `المعدّل: <bdi dir="ltr">(${rec.map(formatScore).join(' + ')}) ÷ ${rec.length} = <b>${formatScore(periodAverage(rec))}</b></bdi>${pending}`
    : rec.length ? `الدرجة الآن = ${PERIOD_NAMES[only]}${pending || ' (ما لم يُرصد لا يُحسب)'}` : '';
  const ed = col && crmGradeColumnEditable(col);
  return `<div class="crm-gs-prow crm-gs-per${ed ? ' is-edit' : ''}"${ed ? ` role="button" tabindex="0" onclick="openCrmGradeCell('${col.id}', '${studentId}')" onkeydown="if(event.key==='Enter')this.click()"` : ''}>
      <div class="crm-gs-plabel"><span>${escapeHtml(x.name)}</span><span>${x.score === null ? none('لم يُرصد بعد') : `${formatScore(x.score)} من ${formatScore(x.max)}${x.kind === 'task' && !x.tool_id ? improveTaskMarkHtml(g, studentId) : ''}${gradeExtraMark(x.xfer)}`}${ed ? '<span class="crm-gs-pen" aria-hidden="true">✎</span>' : ''}</span></div>
      ${[1, 2, 3].slice(0, cfg.n).map(sub).join('')}
      ${calc ? `<div class="crm-gs-calc">${calc}</div>` : ''}</div>`;
}

function crmGradesSectionPickerHtml(sectionId, extra){
  const sorted = crmSections.slice().sort((a, b) => crmSectionOptionLabel(a).localeCompare(crmSectionOptionLabel(b), 'ar', { numeric: true }));
  return `<div class="crm-sticky-sec${extra ? ' crm-gs-topbar' : ''}"><select class="goal-input" id="crmGradesSection" onchange="onCrmGradesSectionChange(this.value)">
    ${sorted.map(s => `<option value="${s.id}"${s.id === sectionId ? ' selected' : ''}>${escapeHtml(crmSectionOptionLabel(s))}</option>`).join('')}
  </select>${extra || ''}</div>`;
}

function onCrmGradesSectionChange(id){
  try{ localStorage.setItem('crm_grades_section', id); } catch(e){}
  crmGradeStudentId = null;
  renderCrmGrades();
}

/* ============ شريط الوضع: قائمة الطلاب | جدول كامل، وزر أدوات الكشف ============ */
function crmGradesModeBarHtml(){
  const seg = (detail, label) => `<button type="button" class="${crmGradesDetail === detail ? 'is-on' : ''}" aria-pressed="${crmGradesDetail === detail}" onclick="setCrmGradesDetail(${detail})">${label}</button>`;
  return `<div class="crm-gs-modebar"><div class="crm-seg">${seg(false, 'قائمة الطلاب')}${seg(true, 'جدول كامل')}</div>
    <button type="button" class="crm-ic-btn" aria-label="إعداد الدرجات" title="إعداد الدرجات: التوزيع والفترات" onclick="openCrmGradeSettings()"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" style="fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round"><path d="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg></button>
    <button type="button" class="crm-ic-btn crm-add-btn" aria-label="إضافة ونقل الدرجات" title="إضافة اختبار، استيراد، قالب، تصدير" onclick="openCrmGradeToolsMenu()">＋</button></div>`;
}

/* زر ＋: ثلاثة أسطر مطوية؛ كل سطر يفتح خياراته وحده (واحد في كل مرة) بدل أن يُعرض كل شيء معًا */
function openCrmGradeToolsMenu(){
  const g = crmGrades;
  if(!g || !hasBaseGradeColumns(g.allColumns || g.columns)) return;
  const all = g.allColumns || g.columns;
  const perfLeft = gradeCap('performance') - gradeCategoryTotal(all, 'performance');
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const ICON = {
    plus: 'M12 5v14M5 12h14',
    down: 'M12 4v11M7 10l5 5 5-5M5 20h14',
    up: 'M12 20V9M7 14l5-5 5 5M5 4h14',
    grid: 'M4 4h16v16H4zM4 10h16M10 4v16',
    swap: 'M7 4v14M3 14l4 4 4-4M17 20V6M13 10l4-4 4 4',
    clock: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z'
  };
  const ic = k => `<span class="crm-gs-ic">${svg(ICON[k])}</span>`;
  const tx = (title, sub) => `<span class="crm-gs-tx">${title}${sub ? `<small class="hb-sub">${sub}</small>` : ''}</span>`;
  const head = (key, icon, title, sub) => `<button type="button" class="crm-am-head" aria-expanded="false" onclick="crmAddMenuToggle('${key}')">${ic(icon)}${tx(title, sub)}<span class="crm-am-chev" aria-hidden="true">⌄</span></button>`;
  const opt = (icon, title, sub, attrs) => `<button type="button" class="crm-am-opt" ${attrs}>${ic(icon)}${tx(title, sub)}</button>`;
  const testsOn = appToolOn('tests');
  let html = `<div class="crm-am" style="text-align:right;"><h3 style="margin:0 0 2px;font-size:16px;color:var(--navy);">إضافة</h3>
    <div class="crm-gs-sub">${escapeHtml(crmSectionLabel(g.sectionId))}</div>`;
  if(testsOn){
    html += `<div class="crm-am-item" data-am="test">${head('test', 'plus', 'اختبار جديد', 'اسم ودرجة')}<div class="crm-am-body">${crmGradeColumnFormHtml('tests', null)}</div></div>`;
    crmGradeColumnDraft = { id: null, category: 'tests', saving: false };
  }
  /* السقف الممتلئ يبقى ظاهرًا ومعطّلًا بسببه، بدل أن يختفي */
  html += perfLeft > 0
    ? `<button type="button" class="crm-am-head crm-am-solo" onclick="closeCrmModal();openCrmGradeColumnEditor('performance', null)">${ic('plus')}${tx('عمود أداء', `المتاح من ${formatScore(gradeCap('performance'))}: ${formatScore(perfLeft)}`)}<span class="crm-am-chev" aria-hidden="true">‹</span></button>`
    : `<div class="crm-am-head crm-am-solo is-off" aria-disabled="true">${ic('plus')}${tx('عمود أداء', 'اكتمل توزيع الأداء')}<span class="crm-gs-state">مكتمل</span></div>`;
  let move = '';
  if(g.columns.length){
    move += `<label class="crm-am-opt">${ic('down')}${tx('استيراد من Excel', 'ارفع ملفك')}
      <input type="file" accept=".xlsx,.xls,.csv" style="display:none" onchange="startCrmGradeImport(event);closeCrmModal()"></label>`;
    move += opt('grid', 'قالب جاهز', 'بأسماء طلابك لتعبئته', `onclick="exportCrmGradeSheet('template', this)"`);
  }
  move += opt('up', 'تصدير الكشف', 'ملف Excel بكل الدرجات', `onclick="exportCrmGradeSheet('sheet', this)"`);
  html += `<div class="crm-am-item" data-am="move">${head('move', 'swap', 'نقل الدرجات', g.columns.length ? 'استيراد · قالب · تصدير' : 'تصدير')}<div class="crm-am-body">${move}</div></div>`;
  /* تحسين الدرجات (app-56): نشاط اختياري يرفع درجة الاختبارات أو المهام */
  html += `<button type="button" class="crm-am-head crm-am-solo" onclick="openGradeImprove('${g.sectionId}')">${ic('up')}${tx('تحسين الدرجات', 'اختبار أو مهمة اختيارية لمن يريد رفع درجته')}<span class="crm-am-chev" aria-hidden="true">‹</span></button>`;
  /* رصيد المشاركة الزائد (app-57): ما زاد بعد اكتمال المشاركة، يُرحَّل لأي بند */
  if(typeof openGradeExtra === 'function') html += `<button type="button" class="crm-am-head crm-am-solo" onclick="openGradeExtra('${g.sectionId}')">${ic('swap')}${tx('رصيد المشاركة الزائد', 'ما شارك به الطالب بعد اكتمال درجته — رحّله لأي بند')}<span class="crm-am-chev" aria-hidden="true">‹</span></button>`;
  /* سجل الدرجات (app-55): كل تغيير محفوظ 30 يومًا، والاستعادة لما قبل أي لحظة */
  html += `<button type="button" class="crm-am-head crm-am-solo" onclick="openGradeHistory('${g.sectionId}')">${ic('clock')}${tx('سجل الدرجات والاستعادة', 'رجّع درجات الشعبة كما كانت قبل أي لحظة')}<span class="crm-am-chev" aria-hidden="true">‹</span></button>`;
  /* صفحات الطلاب (app-58): نشر درجات الشعبة ليطّلع كل طالب على صفحته، ورموز الدخول */
  if(typeof openStudentPortal === 'function') html += `<button type="button" class="crm-am-head crm-am-solo" onclick="openStudentPortal('${g.sectionId}')">${ic('up')}${tx('صفحات الطلاب', 'كل طالب يطّلع على درجاته وما يخصه — نشر ورموز دخول')}<span class="crm-am-chev" aria-hidden="true">‹</span></button>`;
  showInfoModal(html + '</div>', '420px');
}

function crmAddMenuToggle(key){
  document.querySelectorAll('.crm-am-item').forEach(el => {
    const on = el.dataset.am === key && !el.classList.contains('open');
    el.classList.toggle('open', on);
    const h = el.querySelector('.crm-am-head');
    if(h) h.setAttribute('aria-expanded', String(on));
    if(on && key === 'test'){ const n = document.getElementById('crmGradeColName'); if(n) n.focus(); }
  });
}

/* ============ الكشف التفصيلي: كل الأعمدة (للتعديل اليدوي والاستيراد) ============ */
/* العمود الذي يُرصد يدويًا من الكشف؛ الباقي محسوب تلقائيًا من مصدره */
function crmGradeColumnEditable(c){
  if(c.kind === 'homework' || c.kind === 'task') return false;
  if(c.tool_id && isComputedGradeColumn(c)) return false;
  if(rubricIsColumn(c.id)) return false; /* درجته من معاييره (ورقة الحصة) */
  return true;
}

function crmGradeDetailHtml(g){
  if(!hasBaseGradeColumns(g.allColumns || g.columns)) return crmGradeCreateCardHtml();
  const testsOn = appToolOn('tests');
  const caps = { performance: gradeCap('performance'), tests: gradeCap('tests') };
  const students = crmStudentsOfSection(g.sectionId);
  const ids = students.map(s => s.id);
  const scoreOf = new Map(g.scores.map(s => [s.column_id + '|' + s.student_id, Number(s.score)]));
  const impOf = new Map(g.scores.filter(s => s.imp).map(s => [s.column_id + '|' + s.student_id, s.imp])); /* إعادة/زيادة على اختبار (app-56) */
  const xferOf = new Map(g.scores.filter(s => s.xfer).map(s => [s.column_id + '|' + s.student_id, s.xfer])); /* ترحيل من رصيد المشاركة (app-57) */

  let html = crmGradesModeBarHtml();
  {
    const used = gradeCategoryTotal(g.columns, 'performance');
    const n = g.columns.filter(c => c.category === 'tests').length;
    html += `<div class="crm-gs-dist"><div><b>${GRADE_CATEGORY_LABELS.performance}</b> · موزّع ${formatScore(used)} من ${formatScore(caps.performance)}</div>
      ${testsOn ? `<div><b>${GRADE_CATEGORY_LABELS.tests}</b> · ${n} ${n === 1 ? 'اختبار' : 'اختبارات'} — المحصلة من ${formatScore(caps.tests)}</div>` : ''}</div>`;
  }
  html += hiddenGradeColumnsLineHtml(g.hiddenColumns);
  if(!g.columns.length){
    return html + '<div class="empty-state">كل أعمدة هذا الكشف لأدوات مخفية.</div>';
  }

  if(!students.length){
    return html + '<div class="empty-state">لا طلاب مربوطون بهذه الشعبة.</div>';
  }

  const perfMax = gradeCategoryTotal(g.columns, 'performance');
  const totalMax = perfMax + (testsOn ? caps.tests : 0);
  const rows = students.map(s => {
    const res = studentGradeResult(g.columns, g.scores, s.id, caps, gradeImproveTests(g, s.id));
    const t = studentGradeTotal(res, testsOn, caps);
    return { s, res, sum: studentGradeSummary(g.columns, g.scores, s.id), points: t.points, tone: gradeTone(t.points, t.recordedMax) };
  });
  const avgAll = gradeListSummary(rows.map(r => ({ points: r.points, tone: r.tone }))).avg;

  /* شريط المجموعات فوق الأعمدة (الأداء / الاختبارات) */
  const groups = [];
  g.columns.forEach(c => {
    const last = groups[groups.length - 1];
    if(last && last.cat === c.category) last.n++; else groups.push({ cat: c.category, n: 1 });
  });
  html += '<div class="crm-grade-holder"><div class="crm-grade-wrap"><table class="crm-grade-table"><thead>';
  html += `<tr class="crm-grade-grp"><th class="crm-grade-name"></th><th class="crm-grade-gt"></th>${groups.map(x =>
    `<th colspan="${x.n}" class="grp-${x.cat}">${x.cat === 'performance' ? `الأداء · ${formatScore(perfMax)}` : `الاختبارات · ${formatScore(caps.tests)}`}</th>`).join('')}<th colspan="2" class="grp-sum">المحصّلة</th></tr>`;
  html += `<tr><th class="crm-grade-name">الطالب</th><th class="crm-grade-gt">المجموع<span class="crm-grade-max">من ${formatScore(totalMax)}</span></th>`;
  g.columns.forEach(c => {
    const st = gradeColumnStats(c.id, g.scores, ids);
    html += `<th class="crm-grade-col cat-${c.category}" onclick="openCrmGradeColumnMenu('${c.id}')" title="${escapeHtml(c.measures || '')}">
      ${escapeHtml(c.name)}${periodHelpBtnHtml(g, c)}${c.tool_id ? ' <span title="أداة خاصة">🧩</span>' : c.kind === 'homework' ? ' <span title="محسوب من الواجبات">⚙</span>' : c.kind === 'task' ? ' <span title="محسوب من المهام">⚙</span>' : c.kind === 'participation' ? ' <span title="+1 من ورقة الحصة">👆</span>' : ''}<span class="crm-grade-max">من ${formatScore(c.max_score)}</span>${st.missing ? `<span class="crm-grade-missing">${st.missing} بلا درجة</span>` : ''}</th>`;
  });
  html += `<th class="crm-grade-total">${GRADE_CATEGORY_SHORT.performance}<span class="crm-grade-max">${formatScore(perfMax)}</span></th>
    <th class="crm-grade-total">${GRADE_CATEGORY_SHORT.tests}<span class="crm-grade-max">${formatScore(caps.tests)}</span></th></tr></thead><tbody>`;
  rows.forEach(r => {
    const s = r.s;
    html += `<tr><td class="crm-grade-name" onclick="openCrmStudentProfile('${s.id}', { type: 'tab', tab: 'grades' })">${escapeHtml(s.full_name)}</td>
      <td class="crm-grade-gt gs-tone-${r.tone}">${r.points === null ? '<span class="crm-grade-empty">—</span>' : formatScore(r.points)}</td>`;
    g.columns.forEach(c => {
      const k = c.id + '|' + s.id;
      /* مكوّن بفترتين: المعدّل، وتحته درجتا الفترتين متى رُصدت الثانية */
      const pn = gradeColumnPeriodCfg(g, c).n;
      const per = pn > 1 && g.breakdown && g.breakdown.get(c.id) && g.breakdown.get(c.id).get(s.id);
      const pv = per ? [1, 2, 3].slice(0, pn).map(p => per['p' + p]) : [];
      const perTxt = pv.filter(v => v !== null && v !== undefined).length > 1 ? `<small class="crm-grade-per">${pv.map(v => v === null || v === undefined ? '—' : formatScore(v)).join(' · ')}</small>` : '';
      const has = scoreOf.has(k);
      const edit = crmGradeColumnEditable(c) ? ` data-edit="1" onclick="openCrmGradeCell('${c.id}', '${s.id}')"` : '';
      const mk = !has ? '' : (c.kind === 'task' && !c.tool_id ? improveTaskMarkHtml(g, s.id) : improveCellNoteHtml(impOf.get(k))) + gradeExtraMark(xferOf.get(k));
      html += `<td class="crm-grade-cell${has ? ' gc-' + gradeTone(scoreOf.get(k), c.max_score) : ''}"${edit}>${has ? formatScore(scoreOf.get(k)) + mk + perTxt : '<span class="crm-grade-empty">—</span>'}</td>`;
    });
    html += `<td class="crm-grade-total">${r.sum.performance.count ? formatScore(r.sum.performance.sum) : ''}</td>
      <td class="crm-grade-total">${r.res.tests.points === null ? '' : formatScore(r.res.tests.points) + improveTestsMarkHtml(r.res.tests)}</td></tr>`;
  });
  html += `</tbody><tfoot><tr class="crm-grade-avg"><td class="crm-grade-name">متوسط الشعبة</td><td class="crm-grade-gt">${avgAll === null ? '—' : formatScore(avgAll)}</td>`;
  g.columns.forEach(c => { const a = gradeColumnStats(c.id, g.scores, ids).avg; html += `<td>${a === null ? '—' : formatScore(a)}</td>`; });
  html += '<td></td><td></td></tr></tfoot></table></div></div>';
  html += `<p class="crm-gs-note">اسحب الجدول لرؤية باقي الأعمدة. اضغط خانة لتعديل درجتها، واضغط رأس العمود لإعداده أو لمعرفة مصدره. "—" = لم تُرصد (لا تُحسب صفرًا). اللون حسب نسبة الدرجة من حدّها.${g.columns.some(c => gradeColumnPeriodCfg(g, c).n > 1) ? ' المكوّن بفترات: الرقم = معدّل الفترات، وتحته درجة كل فترة.' : ''}</p>`;
  return html;
}

/* مؤشر "هناك أعمدة أخرى": ظل على حافة الجدول ما دام فيه ما يُسحب */
function crmGradeScrollHint(){
  if(typeof document === 'undefined') return;
  const wrap = document.querySelector('.crm-grade-wrap');
  if(!wrap || !wrap.parentElement) return;
  const holder = wrap.parentElement;
  const upd = () => {
    const max = wrap.scrollWidth - wrap.clientWidth;
    holder.classList.toggle('has-more', max > 4 && Math.abs(wrap.scrollLeft) < max - 4);
  };
  wrap.addEventListener('scroll', upd, { passive: true });
  upd();
}

/* إعادة رسم الصفحة المحمّلة مع حفظ موضع تمرير الجدول (بعد حفظ خانة) */
function repaintCrmGradesKeepScroll(){
  const box = document.getElementById('crmGradesBody');
  const wrap = box && box.querySelector('.crm-grade-wrap');
  if(!wrap) return; /* لا جدول معروض (انتقل لشاشة أخرى) */
  const left = wrap.scrollLeft, top = wrap.scrollTop;
  paintCrmGradesCached();
  const now = box.querySelector('.crm-grade-wrap');
  if(now){ now.scrollLeft = left; now.scrollTop = top; }
}

/* ============ تعديل درجة خانة واحدة ============ */
let crmGradeCell = null; /* { sheet, columnId, studentId, saving } */

function openCrmGradeCell(columnId, studentId){
  const g = crmGrades;
  const c = g && g.columns.find(x => x.id === columnId);
  if(!c || !crmGradeColumnEditable(c)) return;
  if(!crmStudentsOfSection(g.sectionId).some(s => s.id === studentId)) return;
  crmGradeCell = { sheet: g, columnId, studentId, saving: false };
  paintCrmGradeCell();
}

function paintCrmGradeCell(){
  const cell = crmGradeCell, g = cell && cell.sheet;
  const c = g && g.columns.find(x => x.id === cell.columnId);
  const students = g ? crmStudentsOfSection(g.sectionId) : [];
  const idx = students.findIndex(s => s.id === cell.studentId);
  if(!c || idx === -1) return;
  const st = students[idx];
  const period = crmGradeEntryPeriod(g, c);
  const multi = period && gradeColumnPeriodCfg(g, c).n > 1;
  const cur = crmGradeEntryScores(g, c, period).get(st.id);
  const max = Number(c.max_score);
  const html = `<div style="text-align:right;">
    <div class="crm-gs-cell-top"><b>${escapeHtml(st.full_name)}</b><span>${idx + 1} من ${students.length}</span></div>
    <div class="crm-gs-cell-sub">${escapeHtml(c.name)}${multi ? ' — ' + PERIOD_NAMES[period] : ''} · من ${formatScore(max)}${multi ? ' · الدرجة في الكشف = معدّل الفترات' : ''}</div>
    <input class="goal-input crm-gs-cell-input" id="crmGradeCellInput" inputmode="decimal" autocomplete="off" maxlength="6"
      value="${cur !== undefined ? formatScore(cur) : ''}" placeholder="—" onkeydown="onCrmGradeCellKey(event)" oninput="this.classList.remove('is-invalid')">
    <div class="crm-gs-cell-chips">
      <button type="button" class="crm-gs-chip" onclick="setCrmGradeCellValue('${formatScore(max)}')">الدرجة كاملة ${formatScore(max)}</button>
      <button type="button" class="crm-gs-chip" onclick="setCrmGradeCellValue('${formatScore(Math.round(max * 50) / 100)}')">النصف ${formatScore(Math.round(max * 50) / 100)}</button>
      <button type="button" class="crm-gs-chip" onclick="setCrmGradeCellValue('')">مسح (لم يُرصد)</button>
    </div>
    <div id="crmGradeCellErr" class="crm-gs-cell-err"></div>
    <div class="crm-gs-cell-btns">
      <button type="button" class="btn btn-outline crm-gs-cell-btn" onclick="saveCrmGradeCell(-1)"${idx === 0 ? ' disabled' : ''}>‹ السابق</button>
      <button type="button" class="btn btn-outline crm-gs-cell-btn" onclick="saveCrmGradeCell(0)">حفظ</button>
      <button type="button" class="btn btn-primary crm-gs-cell-btn" onclick="saveCrmGradeCell(1)"${idx === students.length - 1 ? ' disabled' : ''}>حفظ والتالي ›</button>
    </div></div>`;
  const modal = document.getElementById('confirmModal');
  if(modal && modal.style.display === 'flex') document.getElementById('confirmMsg').innerHTML = html;
  else showInfoModal(html, '380px');
  const inp = document.getElementById('crmGradeCellInput');
  if(inp){ inp.focus(); if(inp.select) inp.select(); }
}

function setCrmGradeCellValue(v){
  const inp = document.getElementById('crmGradeCellInput');
  if(inp){ inp.value = v; inp.classList.remove('is-invalid'); inp.focus(); }
}

function onCrmGradeCellKey(e){
  if(e.key !== 'Enter') return;
  e.preventDefault();
  const cell = crmGradeCell, g = cell && cell.sheet;
  const students = g ? crmStudentsOfSection(g.sectionId) : [];
  const last = students.length && students[students.length - 1].id === (cell && cell.studentId);
  saveCrmGradeCell(last ? 0 : 1);
}

/* step: 0 = حفظ وإغلاق، 1 = حفظ والتالي، -1 = حفظ والسابق. الخانة غير المتغيّرة لا تُكتب */
async function saveCrmGradeCell(step){
  const cell = crmGradeCell;
  if(!cell || cell.saving) return;
  const g = cell.sheet;
  const inp = document.getElementById('crmGradeCellInput');
  if(!inp){ crmGradeCell = null; return; } /* أُغلقت الورقة */
  const closeSheet = () => { crmGradeCell = null; closeCrmModal(); };
  if(crmGrades !== g){ closeSheet(); showToast('تغيّر الكشف — افتح الخانة من جديد', 'error'); return; }
  const c = g.columns.find(x => x.id === cell.columnId);
  if(!c){ closeSheet(); return; }
  const studentId = cell.studentId;
  const period = crmGradeEntryPeriod(g, c);
  const prev = crmGradeEntryScores(g, c, period);
  const parsed = parseScoreInput(inp.value, c.max_score);
  const errBox = document.getElementById('crmGradeCellErr');
  if(!parsed.ok){
    inp.classList.add('is-invalid');
    if(errBox) errBox.textContent = `درجة غير صالحة (الحد ${formatScore(c.max_score)})`;
    return;
  }
  const had = prev.has(studentId);
  const changed = parsed.value === null ? had : (!had || prev.get(studentId) !== parsed.value);
  if(changed){
    cell.saving = true;
    const btns = [...document.querySelectorAll('.crm-gs-cell-btn')];
    btns.forEach(b => { b.disabled = true; });
    let error = null;
    if(period){
      ({ error } = await sb.rpc('set_period_score', { p_column_id: c.id, p_student_id: studentId, p_period: period, p_score: parsed.value, p_only_missing: false }));
    } else if(parsed.value !== null){
      ({ error } = await sb.from('classroom_grade_scores').upsert(
        [{ teacher_id: currentUser.id, column_id: c.id, student_id: studentId, score: parsed.value }], { onConflict: 'column_id,student_id' }));
    } else {
      ({ error } = await sb.from('classroom_grade_scores').delete()
        .eq('teacher_id', currentUser.id).eq('column_id', c.id).eq('student_id', studentId));
    }
    cell.saving = false;
    if(error){
      /* الورقة تبقى والرقم المكتوب باقٍ — لا يضيع */
      if(crmGradeCell === cell && document.getElementById('crmGradeCellInput')){
        btns.forEach(b => { b.disabled = false; });
        const eb = document.getElementById('crmGradeCellErr');
        if(eb) eb.textContent = 'تعذّر الحفظ: ' + gradeDbErrorMessage(error);
      } else showToast('تعذّر الحفظ: ' + gradeDbErrorMessage(error), 'error');
      return;
    }
    afterCrmGradesChanged();
    if(crmGrades !== g){ if(crmGradeCell === cell) closeSheet(); return; } /* تبدّلت الشعبة أثناء الحفظ: الكتابة تمّت ولا رسم فوق شاشة أخرى */
    if(period){
      /* المعدّل تحسبه القاعدة: نعيد التحميل بدل التخمين */
      const fresh = await loadCrmGradeSheet(g.sectionId);
      if(crmGrades !== g) return;
      if(!fresh.error){ crmGrades = fresh; cell.sheet = fresh; }
    } else {
      /* يُعدَّل الخام، ثم تُعاد الدرجات الفعلية منه (الإعادة/الزيادة على هذا الاختبار تبقى مطبّقة) */
      const raw = g.rawScores || g.scores;
      const i = raw.findIndex(s => s.column_id === c.id && s.student_id === studentId);
      if(parsed.value === null){ if(i >= 0) raw.splice(i, 1); }
      else if(i >= 0) raw[i] = Object.assign({}, raw[i], { score: parsed.value });
      else raw.push({ id: null, column_id: c.id, student_id: studentId, score: parsed.value });
      g.rawScores = raw;
      g.scores = gradeEffectiveScores(g.columns, raw, g.improve, g.extra);
    }
    repaintCrmGradesKeepScroll();
  }
  if(crmGradeCell !== cell) return;
  const students = crmStudentsOfSection(cell.sheet.sectionId);
  const target = step ? students[students.findIndex(s => s.id === studentId) + step] : null;
  if(target){ cell.studentId = target.id; paintCrmGradeCell(); return; }
  closeSheet();
  if(changed) showToast('حُفظت الدرجة', 'ok');
}

async function createCrmGradeSheet(){
  if(crmGradeBusy || !crmGrades || hasBaseGradeColumns(crmGrades.allColumns || crmGrades.columns)) return;
  crmGradeBusy = true;
  const btn = document.getElementById('crmGradesCreateBtn');
  if(btn) btn.disabled = true;
  const { sectionId, year, semester } = crmGrades;
  try{
    const prev = previousGradeTerm(year, semester);
    let prevColumns = [];
    if(prev){
      const { data } = await sb.from('classroom_grade_columns').select('category, name, max_score, measures, position, kind, tool_id')
        .eq('teacher_id', currentUser.id).eq('section_id', sectionId).eq('academic_year', prev.year).eq('semester', prev.semester);
      prevColumns = data || [];
    }
    /* أُنشئ من جهاز آخر أثناء ذلك؟ لا نكرر الأعمدة. أعمدة أدوات قائمة تبقى، والهيكل يُملأ بما تبقّى من السقف */
    const { data: existing } = await sb.from('classroom_grade_columns').select('id, category, max_score, tool_id')
      .eq('teacher_id', currentUser.id).eq('section_id', sectionId).eq('academic_year', year).eq('semester', semester);
    if(!hasBaseGradeColumns(existing)){
      const have = new Set((existing || []).map(c => c.tool_id));
      const rows = gradeSheetSeed(prevColumns.filter(c => !c.tool_id || !have.has(c.tool_id)), capsAfterColumns(existing))
        .map(c => Object.assign({ teacher_id: currentUser.id, section_id: sectionId, academic_year: year, semester }, c));
      const { error } = await sb.from('classroom_grade_columns').insert(rows);
      if(error){ showToast('تعذّر إنشاء الكشف: ' + gradeDbErrorMessage(error), 'error'); return; }
    }
  } finally {
    crmGradeBusy = false;
    if(btn) btn.disabled = false;
  }
  renderCrmGrades();
}

/* ============ قائمة العمود ============ */
function openCrmGradeColumnMenu(columnId){
  const c = crmGrades && crmGrades.columns.find(x => x.id === columnId);
  if(!c) return;
  const recorded = (crmGrades.rawScores || crmGrades.scores).filter(s => s.column_id === columnId).length;
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">${escapeHtml(c.name)} · من ${formatScore(c.max_score)}</h3>
      <div style="font-size:12px;color:var(--muted);margin-bottom:12px;">${GRADE_CATEGORY_LABELS[c.category]}${c.measures ? ' · يقيس: ' + escapeHtml(c.measures) : ''} · مرصود ${recorded}</div>
      ${rubricIsColumn(c.id)
        ? `<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px;line-height:1.7;">🎯 اختبار بسلّم تقدير (${rubricCriteriaOf(c.id).length} معايير): درجته تُحسب من معاييره — ارصده من ورقة الحصة ← "اختبار".</div>`
        : c.tool_id && isComputedGradeColumn(c)
        ? `<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px;line-height:1.7;">يُحسب تلقائيًا من رصد الأداة (ورقة الحصة ← "${escapeHtml(c.name)}") — لا يُعدَّل يدويًا. ما لم يُرصد لا يُحسب.</div>`
        : c.kind === 'homework'
        ? `<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px;line-height:1.7;">يُحسب تلقائيًا من رصد تسليم الواجبات (ورقة الحصة ← "واجب") — لا يُعدَّل يدويًا.</div>
           <button class="btn btn-primary" style="width:100%;justify-content:center;margin-bottom:8px;" onclick="closeCrmModal();openCrmHomeworkManager()">الواجبات</button>`
        : c.kind === 'task'
        ? `<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px;line-height:1.7;">يُحسب تلقائيًا من درجات المهام الأدائية (ورقة الحصة ← "مهمة") — لا يُعدَّل يدويًا. كل طالب يُحسب على المهام المسندة إليه والمقيَّمة فقط.</div>
           <button class="btn btn-primary" style="width:100%;justify-content:center;margin-bottom:8px;" onclick="closeCrmModal();openCrmTaskManager()">المهام</button>`
        : `${c.kind === 'participation' ? '<div style="font-size:11.5px;color:var(--muted);margin-bottom:8px;line-height:1.7;">يُرصد بنقرة من ورقة الحصة ← "مشاركة"، ويمكن تعديله هنا يدويًا.</div>' : ''}
           <button class="btn btn-primary" style="width:100%;justify-content:center;margin-bottom:8px;" onclick="closeCrmModal();openCrmGradeEntry('${c.id}')">رصد الدرجات</button>`}
      <div style="display:flex;gap:8px;">
        <button class="btn btn-outline" style="flex:1;justify-content:center;" onclick="closeCrmModal();openCrmGradeColumnEditor('${c.category}', '${c.id}')">تعديل</button>
        <button class="btn btn-outline" style="flex:1;justify-content:center;color:#8A2C2C;" onclick="closeCrmModal();deleteCrmGradeColumn('${c.id}')">حذف</button>
      </div>
    </div>`, '400px');
}

/* ============ إضافة/تعديل عمود ============ */
/* نموذج العمود/الاختبار: يُستعمل في نافذة الإعداد وفي أدوات الكشف (الحقول بنفس المعرّفات لـsaveCrmGradeColumn) */
function crmGradeColumnFormHtml(category, c){
  const allCols = crmGrades.allColumns || crmGrades.columns;
  const isTest = category === 'tests';
  const remaining = gradeCap(category) - gradeCategoryTotal(allCols, category, c ? c.id : null);
  const hiddenHere = (crmGrades.hiddenColumns || []).filter(x => x.category === category);
  /* الاختبار الجديد يقترح درجة آخر اختبار أضفتَه */
  const lastTest = isTest && !c ? allCols.filter(x => x.category === 'tests').slice(-1)[0] : null;
  const defMax = c ? formatScore(c.max_score) : isTest ? (lastTest ? formatScore(lastTest.max_score) : GRADE_TEST_DEFAULT_MAX) : (remaining > 0 ? formatScore(remaining) : '');
  if(isTest && !c) return crmNewTestFormHtml(defMax);
  return `
      <div style="font-size:12px;color:var(--muted);margin-bottom:10px;line-height:1.7;">${isTest
        ? `يدخل محصلة الاختبارات (من ${formatScore(gradeCap('tests'))}) تلقائيًا — بلا حد لعدد الاختبارات.`
        : `المتاح من السقف (${formatScore(gradeCap(category))}): ${formatScore(remaining)}${hiddenHere.length ? ' · يشمل أعمدة مخفية: ' + hiddenHere.map(x => escapeHtml(x.name) + ' (' + formatScore(x.max_score) + ')').join('، ') : ''}`}</div>
      <label class="crm-field-label">${isTest ? 'اسم الاختبار' : 'الاسم'}</label>
      <input class="goal-input" id="crmGradeColName" maxlength="60" value="${c ? escapeHtml(c.name) : ''}" placeholder="${isTest ? 'مثال: الفترة الأولى، اختبار قصير 1' : 'مثال: مشروع'}" style="margin-bottom:8px;">
      <label class="crm-field-label">${isTest ? 'الدرجة الكاملة' : 'الدرجة القصوى'}</label>
      <input class="goal-input" id="crmGradeColMax" inputmode="decimal" value="${defMax}"${c && rubricIsColumn(c.id) ? ' disabled title="درجة اختبار السلّم ثابتة"' : ''} style="margin-bottom:8px;">
      ${category === 'performance' && !(c && c.tool_id) ? `<label class="crm-field-label">النوع</label>
      <select class="goal-input" id="crmGradeColKind" style="margin-bottom:8px;">${Object.keys(GRADE_KIND_LABELS).filter(k => k === 'manual' || (c && c.kind === k) || appToolOn(GRADE_KIND_TOOL[k])).map(k => `<option value="${k}"${(c ? (c.kind || 'manual') : 'manual') === k ? ' selected' : ''}>${GRADE_KIND_LABELS[k]}</option>`).join('')}</select>` : ''}
      ${isTest && !c ? '<label style="display:flex;gap:6px;align-items:center;font-size:12.5px;margin-bottom:8px;"><input type="checkbox" id="crmGradeColAll" checked> أضفه لكل شعبي (لها كشف هذا الفصل)</label>' : ''}
      <label class="crm-field-label">ماذا يقيس؟ (اختياري)</label>
      <input class="goal-input" id="crmGradeColMeasures" maxlength="120" value="${c && c.measures ? escapeHtml(c.measures) : ''}" placeholder="مثال: زمن الماضي البسيط" style="margin-bottom:10px;">
      ${isTest ? tlMeasureChipsHtml() + tlLinkFieldHtml(allCols, c, tlGroupsOf(appFeatures, { year: crmGrades.year, semester: crmGrades.semester })) : ''}
      <div id="crmGradeColError" style="display:none;color:#8A2C2C;font-size:12px;margin-bottom:8px;line-height:1.7;"></div>
      <button class="btn btn-primary" id="crmGradeColSaveBtn" style="width:100%;justify-content:center;" onclick="saveCrmGradeColumn()">${c ? 'حفظ' : 'إضافة'}</button>`;
}

/* اختبار جديد: اسم ودرجة وزر واحد؛ والمفتاح والوصف الاختياريان مطويان تحت «خيارات أخرى» (الحقول بنفس المعرّفات لـsaveCrmGradeColumn) */
function crmNewTestFormHtml(defMax){
  return `
      <div class="crm-nt">
        <div class="crm-nt-row">
          <div class="crm-nt-name"><label class="crm-field-label" for="crmGradeColName">الاسم</label>
            <input class="goal-input" id="crmGradeColName" maxlength="60" placeholder="مثال: الفترة الأولى" onkeydown="if(event.key==='Enter'){event.preventDefault();saveCrmGradeColumn();}"></div>
          <div class="crm-nt-max"><label class="crm-field-label" for="crmGradeColMax">الدرجة</label>
            <input class="goal-input" id="crmGradeColMax" inputmode="decimal" value="${defMax}" oninput="crmNewTestQuickSync()"></div>
        </div>
        <div class="crm-nt-quick" aria-label="درجات شائعة">${[5, 10, 20, 40].map(v => `<button type="button" class="crm-nt-q${String(defMax) === String(v) ? ' on' : ''}" onclick="setCrmNewTestMax(${v})">${v}</button>`).join('')}</div>
        ${rubricFormHtml()}
        <div id="crmGradeColError" style="display:none;color:#8A2C2C;font-size:12px;margin:8px 0;line-height:1.7;"></div>
        <button class="btn btn-primary" id="crmGradeColSaveBtn" style="width:100%;justify-content:center;margin-top:10px;" onclick="saveCrmGradeColumn()">إضافة الاختبار</button>
        <button type="button" class="crm-more" aria-expanded="false" onclick="crmNewTestMore(this)">خيارات أخرى ⌄</button>
        <div class="crm-nt-more" hidden>
          <label class="crm-switch"><input type="checkbox" id="crmGradeColAll"><span class="crm-sw" aria-hidden="true"></span><span>أضفه لكل شعبي (لها كشف هذا الفصل)</span></label>
          <label class="crm-field-label" for="crmGradeColMeasures">ماذا يقيس؟ (اختياري)</label>
          <input class="goal-input" id="crmGradeColMeasures" maxlength="120" placeholder="مثال: زمن الماضي البسيط">
          ${tlMeasureChipsHtml()}
          ${tlLinkFieldHtml(crmGrades.allColumns || crmGrades.columns, null, tlGroupsOf(appFeatures, { year: crmGrades.year, semester: crmGrades.semester }))}
        </div>
      </div>`;
}
function setCrmNewTestMax(v){
  const m = document.getElementById('crmGradeColMax');
  if(m){ m.value = String(v); crmNewTestQuickSync(); }
}
function crmNewTestQuickSync(){
  const m = document.getElementById('crmGradeColMax');
  const cur = m ? String(m.value).trim() : '';
  document.querySelectorAll('.crm-nt-q').forEach(b => b.classList.toggle('on', b.textContent === cur));
}
function crmNewTestMore(btn){
  const box = btn.parentElement.querySelector('.crm-nt-more');
  if(!box) return;
  box.hidden = !box.hidden;
  btn.setAttribute('aria-expanded', String(!box.hidden));
  btn.textContent = box.hidden ? 'خيارات أخرى ⌄' : 'خيارات أخرى ⌃';
}

function openCrmGradeColumnEditor(category, columnId){
  if(!crmGrades) return;
  const c = columnId ? crmGrades.columns.find(x => x.id === columnId) : null;
  if(columnId && !c) return;
  const isTest = category === 'tests';
  crmGradeColumnDraft = { id: columnId || null, category, saving: false };
  if(isTest && !c) rubricDraftReset();
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">${isTest ? (c ? 'تعديل اختبار' : 'اختبار جديد') : `${c ? 'تعديل عمود' : 'عمود جديد'} · ${GRADE_CATEGORY_LABELS[category]}`}</h3>
      ${crmGradeColumnFormHtml(category, c)}
    </div>`, '420px');
}

async function saveCrmGradeColumn(){
  const d = crmGradeColumnDraft;
  if(!d || d.saving || !crmGrades) return;
  const toLatin = v => String(v || '').trim().replace(/[٠-٩]/g, x => String('٠١٢٣٤٥٦٧٨٩'.indexOf(x))).replace(/[٫,]/g, '.');
  const draft = {
    id: d.id, category: d.category,
    name: document.getElementById('crmGradeColName').value.trim(),
    max_score: toLatin(document.getElementById('crmGradeColMax').value),
    measures: document.getElementById('crmGradeColMeasures').value.trim().slice(0, 120) || null
  };
  const kindEl = document.getElementById('crmGradeColKind');
  const kind = kindEl ? kindEl.value : 'manual';
  const errBox = document.getElementById('crmGradeColError');
  const allCols = crmGrades.allColumns || crmGrades.columns;
  const dup = kind !== 'manual' && allCols.find(c => c.kind === kind && c.id !== d.id);
  if(dup){ errBox.textContent = `يوجد عمود من هذا النوع أصلًا ("${dup.name}") — عمود واحد لكل نوع.`; errBox.style.display = 'block'; return; }
  const before = d.id ? crmGrades.columns.find(c => c.id === d.id) : null;
  /* المحسوب يُعاد حسابه بعد الحفظ، فدرجاته القديمة لا تمنع خفض الحد */
  const computed = isComputedGradeKind(kind) || isComputedGradeColumn(before);
  const err = validateGradeColumn(allCols, draft, computed ? [] : (crmGrades.rawScores || crmGrades.scores));
  if(err){ errBox.textContent = err; errBox.style.display = 'block'; return; }
  const rubricBuild = (!d.id && d.category === 'tests') ? rubricDraftRows(Number(draft.max_score)) : null; /* اختبار بسلّم تقدير */
  if(rubricBuild && rubricBuild.error){ errBox.textContent = rubricBuild.error; errBox.style.display = 'block'; return; }
  d.saving = true;
  const btn = document.getElementById('crmGradeColSaveBtn');
  if(btn) btn.disabled = true;
  const g = crmGrades;
  const payload = { name: draft.name, max_score: Number(draft.max_score), measures: draft.measures, kind };
  if(d.id && computed && before && (before.kind !== kind || Number(before.max_score) !== payload.max_score)){
    /* تُحذف الدرجات المحسوبة ثم تُعاد بعد الحفظ بالحد الجديد (وإلا منعت القاعدة خفض الحد) */
    const { error: dErr } = await sb.from('classroom_grade_scores').delete().eq('teacher_id', currentUser.id).eq('column_id', d.id);
    if(dErr){ errBox.textContent = 'تعذّر الحفظ: ' + dErr.message; errBox.style.display = 'block'; d.saving = false; if(btn) btn.disabled = false; return; }
  }
  const allEl = document.getElementById('crmGradeColAll');
  const sectionIds = (!d.id && d.category === 'tests' && allEl && allEl.checked) ? await gradeSheetSectionIds(g.year, g.semester, g.sectionId) : [g.sectionId];
  const position = g.columns.filter(c => c.category === d.category).length;
  let saveRes;
  if(d.id) saveRes = await sb.from('classroom_grade_columns').update(payload).eq('teacher_id', currentUser.id).eq('id', d.id);
  else {
    const insQ = sb.from('classroom_grade_columns').insert(sectionIds.map(sectionId => Object.assign({
      teacher_id: currentUser.id, section_id: sectionId, academic_year: g.year, semester: g.semester,
      category: d.category, position
    }, payload)));
    saveRes = await (rubricBuild && rubricBuild.rows ? insQ.select('id, section_id') : insQ);
  }
  const error = saveRes.error;
  if(error){
    errBox.textContent = 'تعذّر الحفظ: ' + gradeDbErrorMessage(error);
    errBox.style.display = 'block';
    d.saving = false;
    if(btn) btn.disabled = false;
    return;
  }
  if(rubricBuild && rubricBuild.rows){
    const rErr = await rubricCreateForColumns(saveRes.data || [], rubricBuild.rows);
    if(rErr){
      errBox.textContent = 'تعذّر حفظ المعايير: ' + gradeDbErrorMessage(rErr);
      errBox.style.display = 'block';
      d.saving = false;
      if(btn) btn.disabled = false;
      return;
    }
  }
  /* ربط الاختبار للمقارنة وإعادة التسمية (app-37): قبل إغلاق النموذج لقراءة اختياره؛ الفشل تنبيه فقط */
  if(d.category === 'tests') await tlApplyFromForm({ year: g.year, semester: g.semester }, before ? before.name : null, draft.name);
  closeCrmModal();
  crmGradeColumnDraft = null;
  if(typeof portalPagesStale === 'function') portalPagesStale(); /* الاسم والدرجة العظمى لا يدخلان سجل الدرجات */
  afterCrmGradesChanged();
  renderCrmGrades();
}

async function deleteCrmGradeColumn(columnId){
  if(crmGradeBusy || !crmGrades) return;
  const c = crmGrades.columns.find(x => x.id === columnId);
  if(!c) return;
  const recorded = (crmGrades.rawScores || crmGrades.scores).filter(s => s.column_id === columnId).length;
  const baseMsg = `حذف عمود "${c.name}"؟` + (recorded ? ` ستُحذف معه ${recorded} درجة مرصودة.` : '') + ` يبقى في «المحذوفات» ${TRASH_DAYS} يومًا.`;
  /* اختبار عليه تحسين (app-56): «إعادة» له ← يختار المعلم؛ آخر اختبار ← تنبيه بتوقف التحسين مؤقتًا */
  crmGradeBusy = true;
  let choice;
  try{
    choice = c.category === 'tests' && typeof improveConfirmDelete === 'function'
      ? await improveConfirmDelete('tests', columnId, `«${c.name}»`, baseMsg)
      : { ok: await showConfirm(baseMsg), withImps: [], keepIds: [] };
  } finally { crmGradeBusy = false; }
  if(!choice.ok) return;
  crmGradeBusy = true;
  const uid = currentUser.id;
  const prot = await trashProtect(async () => {
    const cap = await trashCaptureGradeColumns([columnId], uid, c.name);
    return choice.withImps.length ? improveCaptureWith(cap, choice.withImps, uid) : cap;
  });
  if(!prot){ crmGradeBusy = false; return; }
  const { error } = await sb.from('classroom_grade_columns').delete().eq('teacher_id', uid).eq('id', columnId);
  if(!error) await improveAfterItemDelete(choice);
  crmGradeBusy = false;
  if(error){ await trashDiscard(prot.id); showToast('تعذّر الحذف: ' + gradeDbErrorMessage(error), 'error'); return; }
  if(typeof portalPagesStale === 'function') portalPagesStale();
  afterCrmGradesChanged();
  renderCrmGrades();
  trashOfferUndo('حُذف العمود', prot.id, async () => { if(typeof portalPagesStale === 'function') portalPagesStale(); afterCrmGradesChanged(); if(crmGrades) await renderCrmGrades(); });
}

/* شعب المعلم التي لها كشف في هذا الفصل (أعمدة أساسية) — والحالية دائمًا */
async function gradeSheetSectionIds(year, semester, currentId){
  const { data, error } = await sb.from('classroom_grade_columns').select('section_id, tool_id')
    .eq('teacher_id', currentUser.id).eq('academic_year', year).eq('semester', semester);
  if(error) return [currentId];
  const mine = new Set(crmSections.map(s => s.id));
  const ids = new Set((data || []).filter(c => !c.tool_id && mine.has(c.section_id)).map(c => c.section_id));
  ids.add(currentId);
  return [...ids];
}

/* ============ رصد عمود ============ */
/* اختبار السلّم: رصده من ورقة الحصة (وضع «اختبار») مفتوحةً على هذا الاختبار بتاريخ اليوم؛ لا يُحفظ شيء بمجرد الفتح */
async function openCrmGradeRubric(columnId){
  const g = crmGrades;
  if(!g || !g.columns.some(x => x.id === columnId)) return;
  await openCrmLessonSheet(g.sectionId, localIsoDate(), null, 'test', columnId);
}

function openCrmGradeEntry(columnId){
  const box = document.getElementById('crmGradesBody');
  const c = crmGrades && crmGrades.columns.find(x => x.id === columnId);
  if(!box || !c) return;
  if(c.kind === 'homework'){ showToast('عمود الواجبات يُحسب تلقائيًا — ارصد التسليم من ورقة الحصة', 'error'); return; }
  if(c.kind === 'task'){ showToast('عمود المهام يُحسب تلقائيًا — ارصد درجات المهام من ورقة الحصة', 'error'); return; }
  if(rubricIsColumn(c.id)){ showToast('درجة هذا الاختبار تُحسب من معاييره — ارصده من ورقة الحصة ← اختبار', 'error'); return; }
  if(c.tool_id && isComputedGradeColumn(c)){ showToast(`عمود "${c.name}" يُحسب تلقائيًا — ارصده من ورقة الحصة`, 'error'); return; }
  /* المشاركة: الرصد اليدوي لدرجة الفترة الحالية، والكشف = معدّل الفترتين */
  const period = crmGradeEntryPeriod(crmGrades, c);
  crmGradeEntry = { columnId, saving: false, period };
  const students = crmStudentsOfSection(crmGrades.sectionId);
  const scoreOf = crmGradeEntryScores(crmGrades, c, period);
  box.innerHTML = (period && typeof gradeEditPeriodOf === 'function' && gradeEditPeriodOf(c) ? `<div class="pt-edit-banner" role="status"><b>تُرصد في ${PERIOD_NAMES[period]}</b><small>اخترتها من مبدّل الفترة أعلى الكشف.</small></div>` : '') + `
    <div class="crm-sheet-head">رصد: ${escapeHtml(c.name)}${period && gradeColumnPeriodCfg(crmGrades, c).n > 1 ? ' — ' + PERIOD_NAMES[period] : ''} <span style="font-size:12px;color:var(--muted);font-weight:400;">من ${formatScore(c.max_score)}</span></div>
    <div style="font-size:12px;color:var(--muted);margin:-4px 0 10px;">${escapeHtml(crmSectionLabel(crmGrades.sectionId))}${c.measures ? ' · يقيس: ' + escapeHtml(c.measures) : ''} · اتركها فارغة لمن لم يُرصد${period && gradeColumnPeriodCfg(crmGrades, c).n > 1 ? ' · الدرجة في الكشف = معدّل الفترات' : ''}</div>
    <div class="crm-grade-entry">
      ${students.map((s, i) => `<label class="crm-grade-entry-row">
        <span>${escapeHtml(s.full_name)}</span>
        <input class="goal-input crm-grade-input" inputmode="decimal" autocomplete="off" data-student="${s.id}" data-index="${i}"
          value="${scoreOf.has(s.id) ? formatScore(scoreOf.get(s.id)) : ''}" onkeydown="onCrmGradeInputKey(event, ${i})" oninput="this.classList.remove('is-invalid')">
      </label>`).join('')}
    </div>
    <div class="crm-grade-entry-bar">
      <button class="btn btn-outline" onclick="renderCrmGrades()">رجوع</button>
      <button class="btn btn-primary" id="crmGradeEntrySaveBtn" onclick="saveCrmGradeEntry()">حفظ الدرجات</button>
    </div>`;
  const first = box.querySelector('.crm-grade-input');
  if(first) first.focus();
}

/* فترة الرصد اليدوي لعمود يُرصد مباشرة (null لغيره) — الجارية؛ بفترة واحدة: الأولى (الرصد دائمًا بدرجة فترة) */
function crmGradeEntryPeriod(g, c){
  if(!isDirectPeriodColumn(c) || !(g.breakdown && g.breakdown.has(c.id))) return null;
  const edit = typeof gradeEditPeriodOf === 'function' ? gradeEditPeriodOf(c) : null; /* وضع تعديل فترة منتهية مفتوحة */
  if(edit) return edit;
  const cfg = gradeColumnPeriodCfg(g, c);
  return Math.min(cfg.n, periodOfDateFor(localIsoDate(), cfg.starts));
}

function crmGradeEntryScores(g, c, period){
  if(!period) return new Map((g.rawScores || g.scores).filter(s => s.column_id === c.id).map(s => [s.student_id, Number(s.score)]));
  const out = new Map();
  g.breakdown.get(c.id).forEach((b, id) => { const v = b['p' + period]; if(v !== null && v !== undefined) out.set(id, Number(v)); });
  return out;
}

function onCrmGradeInputKey(e, index){
  if(e.key !== 'Enter') return;
  e.preventDefault();
  const next = document.querySelector(`.crm-grade-input[data-index="${index + 1}"]`);
  if(next){ next.focus(); next.select && next.select(); }
  else { const btn = document.getElementById('crmGradeEntrySaveBtn'); if(btn) btn.focus(); }
}

/* دالة صرفة: ما يُحفظ وما يُحذف مقارنةً بالمحفوظ سابقًا */
function planGradeEntryChanges(entries, previous){
  const upserts = [], clears = [], invalid = [];
  entries.forEach(e => {
    if(!e.parsed.ok){ invalid.push(e.studentId); return; }
    const had = previous.has(e.studentId);
    if(e.parsed.value === null){ if(had) clears.push(e.studentId); return; }
    if(!had || previous.get(e.studentId) !== e.parsed.value) upserts.push({ student_id: e.studentId, score: e.parsed.value });
  });
  return { upserts, clears, invalid };
}

async function saveCrmGradeEntry(){
  const entry = crmGradeEntry;
  if(!entry || entry.saving || !crmGrades) return;
  const c = crmGrades.columns.find(x => x.id === entry.columnId);
  if(!c) return;
  const inputs = [...document.querySelectorAll('.crm-grade-input')];
  const entries = inputs.map(inp => ({ studentId: inp.dataset.student, input: inp, parsed: parseScoreInput(inp.value, c.max_score) }));
  const previous = crmGradeEntryScores(crmGrades, c, entry.period);
  const plan = planGradeEntryChanges(entries, previous);
  if(plan.invalid.length){
    entries.forEach(e => { if(!e.parsed.ok) e.input.classList.add('is-invalid'); });
    showToast(`${plan.invalid.length === 1 ? 'درجة غير صالحة' : plan.invalid.length + ' درجات غير صالحة'} (الحد ${formatScore(c.max_score)}) — صحّحها أولًا`, 'error');
    return;
  }
  if(!plan.upserts.length && !plan.clears.length){ renderCrmGrades(); return; }
  entry.saving = true;
  const btn = document.getElementById('crmGradeEntrySaveBtn');
  if(btn) btn.disabled = true;
  let error = null;
  if(entry.period){
    /* درجة الفترة (القاعدة تنسخ الرصد القديم للأولى أولًا، وتحدّث المعدّل) */
    const res = await Promise.all(plan.upserts.map(u => ({ id: u.student_id, score: u.score })).concat(plan.clears.map(id => ({ id, score: null })))
      .map(x => sb.rpc('set_period_score', { p_column_id: c.id, p_student_id: x.id, p_period: entry.period, p_score: x.score, p_only_missing: false })));
    const bad = res.find(r => r.error);
    error = bad ? bad.error : null;
  } else if(plan.upserts.length){
    ({ error } = await sb.from('classroom_grade_scores').upsert(
      plan.upserts.map(u => ({ teacher_id: currentUser.id, column_id: c.id, student_id: u.student_id, score: u.score })),
      { onConflict: 'column_id,student_id' }
    ));
  }
  if(!error && !entry.period && plan.clears.length){
    ({ error } = await sb.from('classroom_grade_scores').delete()
      .eq('teacher_id', currentUser.id).eq('column_id', c.id).in('student_id', plan.clears));
  }
  if(error){
    /* الإدخالات تبقى في الشاشة — لا يضيع ما كُتب */
    showToast('تعذّر الحفظ: ' + gradeDbErrorMessage(error), 'error');
    entry.saving = false;
    if(btn) btn.disabled = false;
    return;
  }
  showToast('حُفظت درجات ' + c.name, 'ok');
  afterCrmGradesChanged();
  if(crmGradeEntry === entry) renderCrmGrades(); /* لم ينتقل لشاشة أخرى أثناء الحفظ */
}

/* ============================================================
   نقل درجات الطالب مع نقله لشعبة أخرى
   ------------------------------------------------------------
   الدرجات تراكمية للفصل (بخلاف الغياب والمخالفات التي تبقى حيث وقعت)،
   فتنتقل كل درجة لعمود الاسم والفئة والفصل نفسه في الشعبة الجديدة. ما لا
   يطابق يبقى في القديمة (لا يُحذف) ويُبلَّغ المعلم بسببه. فصل بلا كشف في
   الجديدة يُنشأ بهيكل القديمة. العملية قابلة للإعادة: ما نُقل لا يُنقل مرتين.
   ============================================================ */
function normalizeGradeColumnName(name){
  return String(name || '').replace(/ـ/g, '').replace(/\s+/g, ' ').trim();
}

function planGradeTransfer(studentScores, allColumns, targetSectionId, targetColumns){
  const colById = new Map((allColumns || []).map(c => [c.id, c]));
  const termKey = c => c.academic_year + '|' + c.semester;
  const targetTerms = new Set();
  const targetByKey = new Map();
  (targetColumns || []).forEach(c => {
    targetTerms.add(termKey(c));
    targetByKey.set(termKey(c) + '|' + c.category + '|' + normalizeGradeColumnName(c.name), c);
  });
  const taken = new Set((studentScores || []).filter(s => {
    const c = colById.get(s.column_id);
    return c && c.section_id === targetSectionId;
  }).map(s => s.column_id));
  const moves = [], stay = [], missing = new Map();
  let pendingCount = 0;
  (studentScores || []).forEach(s => {
    const c = colById.get(s.column_id);
    if(!c || c.section_id === targetSectionId) return;
    const tk = termKey(c);
    if(!targetTerms.has(tk)){
      if(!missing.has(tk)) missing.set(tk, { year: c.academic_year, semester: c.semester, sourceSectionId: c.section_id });
      pendingCount++;
      return;
    }
    const t = targetByKey.get(tk + '|' + c.category + '|' + normalizeGradeColumnName(c.name));
    if(!t){ stay.push({ scoreId: s.id, name: c.name, reason: 'لا عمود بنفس الاسم في الشعبة الجديدة' }); return; }
    if(taken.has(t.id)){ stay.push({ scoreId: s.id, name: c.name, reason: 'له درجة في هذا العمود بالشعبة الجديدة' }); return; }
    /* peak: أعلى درجتي الفترتين إن وُجدتا (تنتقلان معها) */
    const top = Math.max(Number(s.score), Number(s.peak || 0));
    if(top > Number(t.max_score)){
      stay.push({ scoreId: s.id, name: c.name, reason: `درجته ${formatScore(top)} أعلى من حد العمود في الشعبة الجديدة (${formatScore(t.max_score)})` });
      return;
    }
    taken.add(t.id);
    moves.push({ scoreId: s.id, toColumnId: t.id, fromColumnId: c.id });
  });
  return { moves, stay, missingTerms: [...missing.values()], pendingCount };
}

async function loadGradeTransferData(studentId, targetSectionId){
  const uid = currentUser.id;
  const [{ data: scores, error: e1 }, { data: target, error: e2 }, { data: perRows, error: e3 }] = await Promise.all([
    sb.from('classroom_grade_scores').select('id, column_id, score').eq('teacher_id', uid).eq('student_id', studentId),
    sb.from('classroom_grade_columns').select('id, section_id, academic_year, semester, category, name, max_score').eq('teacher_id', uid).eq('section_id', targetSectionId),
    sb.from('classroom_grade_period_scores').select('column_id, score').eq('teacher_id', uid).eq('student_id', studentId)
  ]);
  if(e1 || e2 || e3) throw (e1 || e2 || e3);
  const peak = new Map();
  (perRows || []).forEach(r => peak.set(r.column_id, Math.max(peak.get(r.column_id) || 0, Number(r.score))));
  (scores || []).forEach(s => { if(peak.has(s.column_id)) s.peak = peak.get(s.column_id); });
  let columns = [];
  const ids = [...new Set((scores || []).map(s => s.column_id))];
  if(ids.length){
    const { data, error } = await sb.from('classroom_grade_columns').select('id, section_id, academic_year, semester, category, name, max_score')
      .eq('teacher_id', uid).in('id', ids);
    if(error) throw error;
    columns = data || [];
  }
  return { scores: scores || [], allColumns: columns.concat(target || []), targetColumns: target || [] };
}

/* يرمي خطأ عند الفشل — المستدعي لا يكمل نقل الطالب، وإعادة المحاولة آمنة */
async function moveStudentGrades(studentId, targetSectionId){
  const uid = currentUser.id;
  let d = await loadGradeTransferData(studentId, targetSectionId);
  let plan = planGradeTransfer(d.scores, d.allColumns, targetSectionId, d.targetColumns);
  if(plan.missingTerms.length){
    for(const m of plan.missingTerms){
      const { data: exists } = await sb.from('classroom_grade_columns').select('id')
        .eq('teacher_id', uid).eq('section_id', targetSectionId).eq('academic_year', m.year).eq('semester', m.semester).limit(1);
      if((exists || []).length) continue; /* أُنشئ من جهاز آخر للتو */
      const { data: src, error: sErr } = await sb.from('classroom_grade_columns').select('category, name, max_score, measures, position, kind, tool_id')
        .eq('teacher_id', uid).eq('section_id', m.sourceSectionId).eq('academic_year', m.year).eq('semester', m.semester);
      if(sErr) throw sErr;
      const rows = gradeSheetSeed(src || []).map(c => Object.assign({ teacher_id: uid, section_id: targetSectionId, academic_year: m.year, semester: m.semester }, c));
      const { error } = await sb.from('classroom_grade_columns').insert(rows);
      if(error) throw error;
    }
    d = await loadGradeTransferData(studentId, targetSectionId);
    plan = planGradeTransfer(d.scores, d.allColumns, targetSectionId, d.targetColumns);
  }
  for(const mv of plan.moves){
    const { error } = await sb.from('classroom_grade_scores').update({ column_id: mv.toColumnId })
      .eq('teacher_id', uid).eq('id', mv.scoreId);
    if(error) throw error;
    /* درجتا الفترتين تتبعان درجة الكشف (بعدها — وإلا كتب المشغّل درجة في الهدف قبل نقلها فتتعارض) */
    const { error: pErr } = await sb.from('classroom_grade_period_scores').update({ column_id: mv.toColumnId })
      .eq('teacher_id', uid).eq('student_id', studentId).eq('column_id', mv.fromColumnId);
    if(pErr) throw pErr;
  }
  return { moved: plan.moves.length, stay: plan.stay };
}

/* ============================================================
   استيراد الدرجات من Excel
   ------------------------------------------------------------
   - المطابقة بالاسم داخل الشعبة: تام بعد التوحيد، أو الأول والأخير إذا
     كانا فريدين. الغامض وغير الموجود يُعرض على المعلم ليختار — لا يُنشأ
     طالب تلقائيًا.
   - أعمدة الملف تُربط بأعمدة الكشف بالاسم، والمجهول "تجاهل" — لا يُنشأ عمود.
   - الخانة الفارغة لا تمسح درجة موجودة؛ غير الصالح (نص، أكبر من الحد)
     يُعرض ويُتجاهل؛ المعلم يرى قبل التأكيد كم درجة ستُستبدل.
   ============================================================ */
function normalizeGradeHeader(h){
  return normalizeStudentName(normalizeGradeColumnName(h)).split(' ')
    .map(w => (w.length > 3 && w.startsWith('ال')) ? w.slice(2) : w).join(' ');
}

function matchImportStudent(name, students){
  const k = normalizeStudentName(name);
  if(!k) return null;
  const exact = (students || []).filter(s => normalizeStudentName(s.full_name) === k);
  if(exact.length === 1) return { id: exact[0].id, how: 'exact' };
  if(exact.length > 1) return null;
  const t = k.split(' ');
  if(t.length < 2) return null;
  const cands = (students || []).filter(s => {
    const st = normalizeStudentName(s.full_name).split(' ');
    return st.length >= 2 && st[0] === t[0] && st[st.length - 1] === t[t.length - 1];
  });
  return cands.length === 1 ? { id: cands[0].id, how: 'partial' } : null;
}

function autoMapGradeHeaders(headers, columns, nameKey){
  const map = {};
  const used = new Set();
  (headers || []).forEach(h => {
    if(h === nameKey) return;
    const k = normalizeGradeHeader(h);
    const c = (columns || []).find(col => !isComputedGradeColumn(col) && !used.has(col.id) && normalizeGradeHeader(col.name) === k);
    map[h] = c ? c.id : '';
    if(c) used.add(c.id);
  });
  return map;
}

/* manual: { rowIndex: studentId | '' } — اختيار المعلم لصف (فارغ = تجاهل) */
function planGradeImport(rows, nameKey, mapping, students, columns, existing, manual){
  const colById = new Map((columns || []).map(c => [c.id, c]));
  const had = new Map((existing || []).map(e => [e.column_id + '|' + e.student_id, Number(e.score)]));
  const upserts = [], invalid = [], unmatched = [], duplicates = [], partial = [];
  const seen = new Set();
  let unchanged = 0, overwrite = 0;
  (rows || []).forEach((r, i) => {
    const name = String(r[nameKey] == null ? '' : r[nameKey]).replace(/\s+/g, ' ').trim();
    if(!name) return;
    let sid;
    if(manual && Object.prototype.hasOwnProperty.call(manual, i)){
      sid = manual[i];
      if(!sid) return;
    } else {
      const m = matchImportStudent(name, students);
      if(!m){ unmatched.push({ row: i, name }); return; }
      if(m.how === 'partial') partial.push({ row: i, name, studentId: m.id });
      sid = m.id;
    }
    if(seen.has(sid)){ duplicates.push({ row: i, name }); return; }
    seen.add(sid);
    Object.keys(mapping || {}).forEach(h => {
      const c = colById.get(mapping[h]);
      if(!c) return;
      const raw = r[h];
      const parsed = parseScoreInput(raw == null ? '' : String(raw), c.max_score);
      if(!parsed.ok){ invalid.push({ row: i, name, header: h, text: String(raw), reason: parsed.error }); return; }
      if(parsed.value === null) return;
      const k = c.id + '|' + sid;
      if(had.has(k)){
        if(had.get(k) === parsed.value){ unchanged++; return; }
        overwrite++;
      }
      upserts.push({ student_id: sid, column_id: c.id, score: parsed.value });
    });
  });
  return { upserts, invalid, unmatched, duplicates, partial, unchanged, overwrite };
}

/* ============ قالب Excel وتصدير الكشف ============ */
/* القالب: أسماء طلاب الشعبة وأعمدة الرصد اليدوي بأسمائها الدقيقة، فيُطابَق كل شيء تلقائيًا عند الاستيراد */
function gradeTemplateRows(students, columns){
  const cols = (columns || []).filter(c => !isComputedGradeColumn(c));
  return [['اسم الطالب'].concat(cols.map(c => c.name))].concat((students || []).map(s => [s.full_name]));
}

/* التصدير: كل أعمدة الكشف الظاهرة والمجاميع، والخانة غير المرصودة تبقى فارغة (لا صفرًا) */
/* testsBonusOf (اختياري): طالب → زيادة التحسين في الاختبارات (app-56)، فيطابق المصدَّر ما في الكشف */
function gradeExportRows(columns, scores, students, caps, testsOn, testsBonusOf){
  const head = ['الطالب'].concat((columns || []).map(c => c.name), ['مجموع الأداء', 'مجموع الاختبارات', 'المجموع']);
  const rows = (students || []).map(st => {
    const mine = new Map((scores || []).filter(x => x.student_id === st.id).map(x => [x.column_id, Number(x.score)]));
    const res = studentGradeResult(columns, scores, st.id, caps, testsBonusOf ? testsBonusOf(st.id) : 0);
    const sum = studentGradeSummary(columns, scores, st.id);
    const t = studentGradeTotal(res, testsOn, caps);
    return [st.full_name].concat((columns || []).map(c => mine.has(c.id) ? mine.get(c.id) : ''),
      [sum.performance.count ? sum.performance.sum : '', res.tests.points === null ? '' : res.tests.points, t.points === null ? '' : t.points]);
  });
  return [head].concat(rows);
}

/* ورقة تعريف الأعمدة: حدّها الأعلى ومصدرها (تبقى خارج الورقة الأولى فلا تدخل في الاستيراد) */
function gradeColumnsInfoRows(columns){
  return [['العمود', 'الفئة', 'الدرجة العليا', 'طريقة الرصد']].concat((columns || []).map(c =>
    [c.name, GRADE_CATEGORY_SHORT[c.category] || '', Number(c.max_score), isComputedGradeColumn(c) ? 'محسوب تلقائيًا' : 'يدوي']));
}

let crmGradeFileBusy = false;
async function exportCrmGradeSheet(kind, btn){
  const g = crmGrades;
  if(crmGradeFileBusy || !g) return;
  const students = crmStudentsOfSection(g.sectionId);
  if(!students.length){ showToast('لا طلاب مربوطون بهذه الشعبة', 'error'); return; }
  const isTemplate = kind === 'template';
  if(isTemplate && !g.columns.some(c => !isComputedGradeColumn(c))){ showToast('لا أعمدة تُرصد يدويًا في هذا الكشف', 'error'); return; }
  crmGradeFileBusy = true;
  beginExportBusy(btn, 'جارٍ التجهيز...');
  try{
    await ensureXlsxLib();
    const testsOn = appToolOn('tests');
    const caps = { performance: gradeCap('performance'), tests: gradeCap('tests') };
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    const main = XLSX.utils.aoa_to_sheet(isTemplate ? gradeTemplateRows(students, g.columns) : gradeExportRows(g.columns, g.scores, students, caps, testsOn, id => gradeImproveTests(g, id)));
    main['!cols'] = [{ wch: 28 }].concat(Array(main['!ref'] ? XLSX.utils.decode_range(main['!ref']).e.c : 0).fill({ wch: 14 }));
    XLSX.utils.book_append_sheet(wb, main, isTemplate ? 'الدرجات' : 'الكشف');
    const info = XLSX.utils.aoa_to_sheet(gradeColumnsInfoRows(isTemplate ? g.columns.filter(c => !isComputedGradeColumn(c)) : g.columns));
    info['!cols'] = [{ wch: 26 }, { wch: 12 }, { wch: 14 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, info, 'الأعمدة');
    const blob = new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${isTemplate ? 'قالب-درجات' : 'كشف-درجات'}-${String(crmSectionLabel(g.sectionId)).replace(/[\\\/:*?"<>|\s]+/g, '-')}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast(isTemplate ? 'نُزّل القالب — عبّئه ثم استورده' : 'نُزّل الكشف', 'ok');
    closeCrmModal();
  } catch(err){
    showToast('تعذّر التجهيز: ' + (err.message || ''), 'error');
  } finally {
    crmGradeFileBusy = false;
    endExportBusy(btn);
  }
}

/* ============ شاشة الاستيراد ============ */
let crmGradeImport = null; /* { sectionId, fileName, headers, rows, nameKey, mapping, manual, saving } */
let crmGradeImportReading = false;

async function startCrmGradeImport(event){
  const input = event.target;
  const file = input.files && input.files[0];
  input.value = '';
  if(!file || crmGradeImportReading || !crmGrades || !crmGrades.columns.length) return;
  crmGradeImportReading = true;
  const g = crmGrades;
  try{
    showToast('جارٍ قراءة الملف...', 'ok');
    await ensureXlsxLib();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const headerRow = (XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' })[0] || []).map(h => String(h).trim()).filter(Boolean);
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    if(crmGrades !== g) return; /* انتقل لشعبة أخرى أثناء القراءة */
    if(!rows.length || !headerRow.length){ showToast('الملف فارغ', 'error'); return; }
    const nameKey = headerRow.find(h => /اسم|name/i.test(h)) || headerRow[0];
    crmGradeImport = {
      sectionId: g.sectionId, fileName: file.name, headers: headerRow, rows, nameKey,
      mapping: autoMapGradeHeaders(headerRow, g.columns, nameKey), manual: {}, saving: false
    };
    renderCrmGradeImport();
  } catch(e){
    showToast('تعذّر قراءة الملف: ' + (e.message || ''), 'error');
  } finally {
    crmGradeImportReading = false;
  }
}

function crmGradeImportPlan(){
  const im = crmGradeImport;
  const mapping = {};
  Object.keys(im.mapping).forEach(h => { if(h !== im.nameKey && im.mapping[h]) mapping[h] = im.mapping[h]; });
  return planGradeImport(im.rows, im.nameKey, mapping, crmStudentsOfSection(im.sectionId), crmGrades.columns, crmGradeImportExisting(crmGrades), im.manual);
}

/* المقارن به عند الاستيراد: درجة الكشف، وللعمود المرصود مباشرة درجة فترته الجارية (الاستيراد يكتب فيها) */
function crmGradeImportExisting(g){
  const direct = g.columns.filter(c => crmGradeEntryPeriod(g, c));
  const raw = g.rawScores || g.scores; /* المقارنة بما رصده المعلم، لا بدرجة الإعادة */
  if(!direct.length) return raw;
  const ids = new Set(direct.map(c => c.id));
  const rest = raw.filter(x => !ids.has(x.column_id));
  direct.forEach(c => crmGradeEntryScores(g, c, crmGradeEntryPeriod(g, c)).forEach((score, id) => rest.push({ column_id: c.id, student_id: id, score })));
  return rest;
}

function renderCrmGradeImport(){
  const im = crmGradeImport;
  const box = document.getElementById('crmGradesBody');
  if(!im || !box || !crmGrades || crmGrades.sectionId !== im.sectionId) return;
  const plan = crmGradeImportPlan();
  const students = crmStudentsOfSection(im.sectionId);
  const colOpts = sel => '<option value="">تجاهل</option>' + crmGrades.columns.filter(c => !isComputedGradeColumn(c)).map(c =>
    `<option value="${c.id}"${c.id === sel ? ' selected' : ''}>${escapeHtml(c.name)} (من ${formatScore(c.max_score)})</option>`).join('');
  const stuOpts = sel => '<option value="">تجاهل هذا الصف</option>' + students.map(s =>
    `<option value="${s.id}"${s.id === sel ? ' selected' : ''}>${escapeHtml(s.full_name)}</option>`).join('');
  let html = `<div class="crm-sheet-head">استيراد درجات</div>
    <div style="font-size:12px;color:var(--muted);margin:-4px 0 10px;">${escapeHtml(im.fileName)} · ${escapeHtml(crmSectionLabel(im.sectionId))} · ${im.rows.length} صفًا</div>
    <div class="crm-today-card">
      <div class="crm-today-title">ربط أعمدة الملف</div>
      <label class="crm-field-label">عمود أسماء الطلاب</label>
      <select class="goal-input" style="margin-bottom:10px;" onchange="onCrmImportNameKey(this.value)">
        ${im.headers.map((h, i) => `<option value="${i}"${h === im.nameKey ? ' selected' : ''}>${escapeHtml(h)}</option>`).join('')}
      </select>
      ${im.headers.map((h, i) => h === im.nameKey ? '' : `<div class="crm-import-map-row"><span>${escapeHtml(h)}</span>
        <select class="goal-input" onchange="onCrmImportMap(${i}, this.value)">${colOpts(im.mapping[h])}</select></div>`).join('')}
    </div>`;

  html += `<div class="crm-today-card"><div class="crm-today-title">قبل الاستيراد</div>
    <div class="crm-import-sum"><b>سيُرصد ${plan.upserts.length} ${plan.upserts.length === 1 ? 'درجة' : 'درجات'}</b>
      ${plan.overwrite ? `<div style="color:#8A6D1F;">منها ${plan.overwrite} تستبدل درجات مرصودة سابقًا بقيمة مختلفة</div>` : ''}
      ${plan.unchanged ? `<div style="color:var(--muted);">${plan.unchanged} مطابقة لما هو مرصود (لا تتغير)</div>` : ''}
      <div style="color:var(--muted);">الخانات الفارغة في الملف لا تمسح أي درجة موجودة.</div>
    </div>`;
  if(plan.unmatched.length){
    html += `<div class="crm-field-label" style="margin-top:10px;">أسماء لم تُطابَق (${plan.unmatched.length}) — اختر الطالب أو تجاهل:</div>` +
      plan.unmatched.map(u => `<div class="crm-import-map-row"><span>${escapeHtml(u.name)}</span>
        <select class="goal-input" onchange="onCrmImportManual(${u.row}, this.value)">${stuOpts('')}</select></div>`).join('');
  }
  if(plan.partial.length){
    html += `<div class="crm-field-label" style="margin-top:10px;">مطابقة تقريبية (${plan.partial.length}) — تحقق منها:</div>` +
      plan.partial.map(p => `<div class="crm-import-map-row"><span>${escapeHtml(p.name)}</span>
        <select class="goal-input" onchange="onCrmImportManual(${p.row}, this.value)">${stuOpts(p.studentId)}</select></div>`).join('');
  }
  if(plan.invalid.length){
    html += `<div class="crm-field-label" style="margin-top:10px;color:#8A2C2C;">خانات غير صالحة تُتجاهل (${plan.invalid.length}):</div>
      <div style="font-size:11.5px;color:#8A2C2C;line-height:1.8;">${plan.invalid.slice(0, 15).map(x => `${escapeHtml(x.name)} · ${escapeHtml(x.header)}: "${escapeHtml(x.text)}" — ${escapeHtml(x.reason)}`).join('<br>')}${plan.invalid.length > 15 ? '<br>…' : ''}</div>`;
  }
  if(plan.duplicates.length){
    html += `<div style="font-size:11.5px;color:#8A6D1F;margin-top:8px;">صفوف مكررة لنفس الطالب تُتجاهل (يُعتمد أول صف): ${plan.duplicates.map(d => escapeHtml(d.name)).join('، ')}</div>`;
  }
  html += `</div>
    <div class="crm-grade-entry-bar">
      <button class="btn btn-outline" onclick="crmGradeImport = null; renderCrmGrades()">إلغاء</button>
      <button class="btn btn-primary" id="crmGradeImportBtn" onclick="saveCrmGradeImport()"${plan.upserts.length ? '' : ' disabled'}>استيراد ${plan.upserts.length} ${plan.upserts.length === 1 ? 'درجة' : 'درجات'}</button>
    </div>`;
  box.innerHTML = html;
}

function onCrmImportNameKey(index){
  const im = crmGradeImport;
  if(!im) return;
  im.nameKey = im.headers[Number(index)];
  im.manual = {};
  im.mapping = autoMapGradeHeaders(im.headers, crmGrades.columns, im.nameKey);
  renderCrmGradeImport();
}

function onCrmImportMap(index, columnId){
  const im = crmGradeImport;
  if(!im) return;
  const h = im.headers[Number(index)];
  /* عمود الكشف الواحد لا يُربط بعمودين من الملف */
  Object.keys(im.mapping).forEach(k => { if(columnId && k !== h && im.mapping[k] === columnId) im.mapping[k] = ''; });
  im.mapping[h] = columnId;
  renderCrmGradeImport();
}

function onCrmImportManual(row, studentId){
  const im = crmGradeImport;
  if(!im) return;
  im.manual[row] = studentId;
  renderCrmGradeImport();
}

async function saveCrmGradeImport(){
  const im = crmGradeImport;
  if(!im || im.saving || !crmGrades || crmGrades.sectionId !== im.sectionId) return;
  const plan = crmGradeImportPlan();
  if(!plan.upserts.length) return;
  im.saving = true;
  const btn = document.getElementById('crmGradeImportBtn');
  if(btn) btn.disabled = true;
  /* عمود المشاركة: تُكتب درجة الفترة الحالية (والقاعدة تحدّث المعدّل) */
  const periodOf = new Map(crmGrades.columns.map(c => [c.id, crmGradeEntryPeriod(crmGrades, c)]).filter(x => x[1]));
  const viaPeriod = plan.upserts.filter(u => periodOf.has(u.column_id));
  const direct = plan.upserts.filter(u => !periodOf.has(u.column_id));
  if(viaPeriod.length){
    const res = await Promise.all(viaPeriod.map(u => sb.rpc('set_period_score',
      { p_column_id: u.column_id, p_student_id: u.student_id, p_period: periodOf.get(u.column_id), p_score: u.score, p_only_missing: false })));
    const bad = res.find(r => r.error);
    if(bad){
      showToast('تعذّر إكمال الاستيراد: ' + gradeDbErrorMessage(bad.error), 'error');
      im.saving = false;
      if(btn) btn.disabled = false;
      afterCrmGradesChanged();
      return;
    }
  }
  for(const part of chunkArray(direct, 500)){
    const { error } = await sb.from('classroom_grade_scores').upsert(
      part.map(u => ({ teacher_id: currentUser.id, column_id: u.column_id, student_id: u.student_id, score: u.score })),
      { onConflict: 'column_id,student_id' });
    if(error){
      /* ما حُفظ قبل الخطأ يبقى؛ إعادة الاستيراد آمنة (المطابق للموجود لا يُعاد) */
      showToast('تعذّر إكمال الاستيراد: ' + gradeDbErrorMessage(error), 'error');
      im.saving = false;
      if(btn) btn.disabled = false;
      afterCrmGradesChanged();
      return;
    }
  }
  showToast(`استُوردت ${plan.upserts.length} ${plan.upserts.length === 1 ? 'درجة' : 'درجات'}`, 'ok');
  afterCrmGradesChanged();
  if(crmGradeImport === im){ crmGradeImport = null; renderCrmGrades(); }
}
