'use strict';
/* ============================================================
   أعمال تنتظر التوثيق — من العمل إلى الشاهد (المرحلة الأولى)
   ------------------------------------------------------------
   الفكرة (قرار المستخدم): المعلم لا يكتب الشاهد؛ ينفّذ العمل في التطبيق، والتطبيق
   يجمع ما نفّذه ويحوّله لشاهد معبّأ من بياناته، ويسأله فقط عما لا يعرفه:
   الأثر الذي لاحظه، والصورة (اختيارية)، وإظهار الأسماء (للمتابعات). الحفظ بموافقته دائمًا.

   - المصادر الأربعة القائمة كما هي (لا تغيير في منطقها): خطة درس حلّ موعدها،
     حصة برنامج نشاط حلّ أسبوعها، مهمة أدائية رُصدت درجاتها، متابعة أُغلقت بتحسّن.
     نستدعي دوالها نفسها (buildPlanShahidFields / buildTaskShahidDraft /
     buildFollowupShahidDraft) ودوال ربطها بعد الحفظ.
   - الترتيب بنواقص الخطة: العنصر الذي ينقصه شواهد عن مستهدفه أولًا.
   - «أخفِ هذا العمل»: يُحفظ بجدول التجاهل القائم (rule_key = 'shahid_inbox')، بلا مدة.
   - كل استعلام بتصفية المعلم صراحةً (CLAUDE.md §1) لا بالسياسات وحدها.
   - الحفظ بمعرّف يُولَّد عند فتح الورقة: نقرة ثانية على الورقة نفسها تصطدم بالمفتاح
     الأساسي (23505) بدل شاهد مكرر، ثم نكمل الربط على الشاهد الموجود.
   - وكل شاهد من هنا يحمل مرجع عمله (source_ref = مفتاح البند) لكل المصادر: تبويبان أو
     جهازان يحفظان العمل نفسه معًا يصطدمان بالفهرس الفريد (user_id, source_ref) فلا شاهد مكرر.
   - ختم المصدر: source_type + source_note على الشاهد (يظهر بالبطاقة والـPDF).
     لو لم يُشغَّل SQL الأعمدة بعد، يُحفظ الشاهد بدونها (لا يتعطل الحفظ).
   ============================================================ */

const INBOX_RULE_KEY = 'shahid_inbox';
/* «ذكّرني بعد أسبوع»: نفس جدول التجاهل بمفتاح آخر؛ يعود العمل تلقائيًا بعد المدة (من dismissed_at) — بلا تعديل بالقاعدة */
const INBOX_SNOOZE_KEY = 'shahid_inbox_later';
const INBOX_SNOOZE_DAYS = 7;
const INBOX_PLAN_DAYS = 60;       /* خطط حلّ موعدها خلال آخر 60 يومًا (30 كانت تُسقط خطط ما بعد الإجازات) */
const INBOX_TASK_DAYS = 180;      /* مهام أُنشئت خلال آخر 180 يومًا */
const INBOX_FOLLOWUP_DAYS = 120;  /* متابعات أُغلقت بتحسّن خلال آخر 120 يومًا */
const INBOX_MAX_FILES = 4;
const INBOX_LIST_FIRST = 4;       /* DESIGN.md ق6: أول 4 + «عرض الكل» */
const INBOX_QUAL_MAX = 2000;

/* أسماء المصادر كما تظهر في ختم الشاهد (مفتاحها يُخزَّن في shawahid.source_type) */
const SHAHID_SOURCE_LABELS = {
  lesson_plan: 'خطة درس في التطبيق',
  program_session: 'برنامج نشاط في التطبيق',
  task: 'مهمة أدائية مرصودة في التطبيق',
  followup: 'متابعة طالب في التطبيق',
  survey: 'استبانة رضا في التطبيق',
  lessons_month: 'رصد الحصص في التطبيق',
  test_analysis: 'تحليل نتائج اختبار في التطبيق',
  rubric_test: 'اختبار بسلّم تقدير في التطبيق'
};
/* مصادر المرحلة الثانية: لا عمود ربط في جداولها، فتُعرَّف بمرجع ثابت (shawahid.source_ref = مفتاح البند)
   والفهرس الفريد (user_id, source_ref) يمنع الشاهد المكرر. */
const INBOX_REF_TYPES = ['survey', 'lessons_month', 'test_analysis', 'rubric_test', 'diagnosis_result'];
/* «من التشخيص إلى النتيجة» (قرار المستخدم 2026-11-28، شاهد إضافي بجانب تحليل الاختبار): يُختم بنوع «تحليل نتائج
   اختبار» (قيد source_type بالقاعدة لا يعرف نوعًا جديدًا — بلا تعديل SQL) ومرجعه improve:<نشاط التحسين> يميّزه */
const INBOX_STAMP_TYPES = { diagnosis_result: 'test_analysis' };
function inboxStampType(type){ return INBOX_STAMP_TYPES[type] || type; }
const INBOX_TYPE_LABELS = { diagnosis_result: 'تشخيص وتدخّل ونتيجة في التطبيق' };
const INBOX_LESSON_MONTHS = 3;   /* آخر 3 أشهر منتهية */
const INBOX_LESSONS_MIN = 10;    /* شهر فيه أقل من 10 حصص مرصودة لا يُقترح */
const INBOX_TEST_MIN = 5;        /* كحدّ تقرير الشعبة (SS_MIN_STUDENTS): لا حكم على أقل من 5 طلاب */
const INBOX_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

/* أيقونات خطية (DESIGN.md ق5) لكل مصدر */
const INBOX_ICONS = {
  lesson_plan: '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9zM8.5 12l2 2 4-4"/></svg>',
  program_session: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  task: '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"/></svg>',
  followup: '<svg viewBox="0 0 24 24"><path d="M4 17l5-5 4 4 7-8"/><path d="M15 8h5v5"/></svg>',
  survey: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/></svg>',
  lessons_month: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 14h2M12 14h2M16 14h0"/></svg>',
  test_analysis: '<svg viewBox="0 0 24 24"><path d="M5 20V10M10 20V4M15 20v-7M20 20v-4"/></svg>',
  rubric_test: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/></svg>',
  diagnosis_result: '<svg viewBox="0 0 24 24"><path d="M4 19l5-6 4 3 7-9"/><path d="M15 7h5v5"/><circle cx="4" cy="19" r="1"/></svg>'
};

let inboxItems = [];          /* آخر قائمة محمّلة */
let inboxShowAll = false;     /* «عرض الكل» بمجموعة الأعمال الأخرى */
let inboxHidden = [];         /* أعمال أخفاها المعلم وما زالت قائمة — تُعاد من «الأعمال المخفية» */
let inboxHiddenOpen = false;  /* قائمة «الأعمال المخفية» مفتوحة */
let inboxSheet = null;        /* الورقة المفتوحة: { id, item, draft, showNames, files, members, actions, sectionLabel } */
let inboxBusy = false;        /* حفظ/تحضير جارٍ — يعطّل الأزرار */
let inboxViewSeq = 0;         /* يلغي نتيجة تحميل قديم لو فُتحت الشاشة ثانية */
let inboxEntrySeq = 0;        /* يلغي نتيجة تحميل قديم لبطاقات الدخول */
let inboxAutoAll = false;     /* «عرض باقي ما عبّأه التطبيق» بالورقة */
let inboxRefContext = null;   /* «تعديل كامل» لمصدر من المرحلة الثانية: { sourceType, sourceRef, sourceNote } يقرؤه saveShahid */

/* التاريخ بصيغة التطبيق المختصرة («الخميس 13/11») — لا ينقلب اتجاهه وسط النص العربي */
function inboxDateText(iso){
  return /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) && typeof shortDateAr === 'function' ? shortDateAr(iso) : '';
}

/* تصفير عند دخول حساب (onLoggedIn) — لا تبقى أعمال مستخدم سابق على نفس الصفحة */
function inboxResetState(){
  inboxItems = [];
  inboxShowAll = false;
  inboxHidden = [];
  inboxHiddenOpen = false;
  inboxSheet = null;
  inboxBusy = false;
  inboxRefContext = null;
  inboxViewSeq++;
  inboxEntrySeq++;
  inboxInvalidateEntries(); /* لا نتيجة محفوظة لمستخدم سابق */
  /* لا تبقى بطاقة المستخدم السابق (عدد أعماله وعنوان أقربها) ظاهرة حتى يكتمل تحميل الجديد */
  ['homeInboxCard', 'inboxEntry', 'inboxBody'].forEach(id => {
    const el = typeof document !== 'undefined' && document.getElementById(id);
    if(!el) return;
    el.innerHTML = '';
    if(id !== 'inboxBody') el.style.display = 'none';
  });
}

/* ============ دوال صرفة ============ */

/* كم شاهدًا ينقص العنصر عن مستهدفه بالخطة (0 = لا مستهدف أو مكتمل) */
function inboxElementGap(key, plan, counts){
  const target = Number(((plan || {})[key] || {}).target_count) || 0;
  const done = Number((counts || {})[key]) || 0;
  return Math.max(0, target - done);
}

/* الترتيب: ما ينقص الخطة أولًا (الأكبر نقصًا)، ثم الأحدث تاريخًا */
function sortInboxItems(items, gapOf){
  return (items || []).map(it => Object.assign({}, it, { gap: gapOf(it.elementKey) || 0 }))
    .sort((a, b) => (b.gap > 0) - (a.gap > 0) || b.gap - a.gap || String(b.date || '').localeCompare(String(a.date || '')));
}

function inboxIsDismissed(dismissals, key){
  return (dismissals || []).some(d => d.rule_key === INBOX_RULE_KEY && d.subject_key === key);
}

/* تاريخ عودة عمل مؤجَّل لم يحن بعد ('YYYY-MM-DD')، أو null إن لم يُؤجَّل أو انتهى تأجيله */
function inboxSnoozedUntil(dismissals, key, todayIso){
  const d = (dismissals || []).find(x => x.rule_key === INBOX_SNOOZE_KEY && x.subject_key === key);
  if(!d || !d.dismissed_at) return null;
  const t = new Date(d.dismissed_at);
  if(isNaN(t.getTime())) return null;
  const until = addDaysIso(localIsoDate(t), INBOX_SNOOZE_DAYS);
  return until > todayIso ? until : null;
}

/* بداية العام الدراسي الحالي (1 أغسطس — نفس حدّ getCycleYear): الاستبانات والمهام من عام سابق لا تُقترح */
function inboxCycleStartIso(todayIso){
  const y = Number(String(todayIso).slice(0, 4)), m = Number(String(todayIso).slice(5, 7));
  return (m >= 8 ? y : y - 1) + '-08-01';
}

/* اسم الأسبوع ← أول يوم في كل ظهور له، تصاعديًا. الاسم يتكرر بالفصلين («الأسبوع الأول» مرتين)،
   فلا يصح أخذ أول ظهور وحده (buildWeekLabelDateIndex للعرض التقريبي بالتقويم فقط). الصفوف المتتالية
   بنفس الاسم ظهور واحد. weekRows مرتبة تصاعديًا بالتاريخ (loadCalendarData). */
function inboxWeekOccurrences(weekRows){
  const idx = {};
  let prev = null;
  (weekRows || []).forEach(w => {
    const label = w && w.week_label ? String(w.week_label).trim() : '';
    if(!label || !w.gregorian_date){ prev = null; return; }
    if(label !== prev) (idx[label] = idx[label] || []).push(String(w.gregorian_date).slice(0, 10));
    prev = label;
  });
  return idx;
}

/* بداية أسبوع الحصة: أول ظهور للاسم لم ينتهِ قبل إنشاء البرنامج (null = لا نعرف) */
function inboxResolveWeekStart(weekOcc, label, createdIso){
  const list = weekOcc && weekOcc[String(label || '').trim()];
  if(!list || !list.length) return null;
  return list.find(d => !createdIso || addDaysIso(d, 6) >= createdIso) || null;
}

/* لا تُقترح إلا حصة الأسبوع الحالي والماضي: مرور الأسبوع لا يعني أن الحصة نُفّذت (تتأجل وتُلغى)،
   والأقدم يبقى «لم تُوثَّق» في «برامجي» — بيانات المستخدم الفعلية: 12 حصة قديمة اقتُرحت كأنها نُفّذت */
const INBOX_PROGRAM_RECENT_DAYS = 13;

/* حصص البرامج غير الموثّقة التي حلّ أسبوعها — برامج الدورة الحالية فقط.
   weekOcc من inboxWeekOccurrences؛ null = بلا تقويم. حصة لا يُعرف أسبوعها (بلا تقويم، أو اسم لا
   يطابق التقويم) تُقترح فقط إن كانت أول حصة ناقصة — لا نفترض أن ما بعدها حدث. */
function inboxDueProgramSessions(programs, sectionIdsMap, weekOcc, todayIso, cycleYear){
  const out = [];
  (programs || []).forEach(p => {
    if(cycleYear && p.cycle_year && p.cycle_year !== cycleYear) return;
    const createdIso = String(p.created_at || '').slice(0, 10);
    const sectionIds = (sectionIdsMap && sectionIdsMap.get(p.id)) || [];
    const slots = sectionIds.length ? sectionIds : [null];
    const sessions = (p.sessions || []).slice().sort((x, y) => (x.session_no || 0) - (y.session_no || 0));
    slots.forEach(secId => {
      /* حصة وُثّقت «كاملة» قبل ربط الشعب: لا تُقترح شعبها هنا (لا يُعرف لأي شعبة شاهدها) — تُحسم بشاشة البرنامج
         (ربط الشاهد بشعبته) كي لا يُوثَّق العمل نفسه مرتين */
      const pending = sessions.filter(s => secId
        ? !(s.section_status && s.section_status[secId] && s.section_status[secId].done)
          && !(typeof programLegacyWholeDoc === 'function' && programLegacyWholeDoc(s, sectionIds))
        : !s.done);
      pending.forEach((s, i) => {
        const start = inboxResolveWeekStart(weekOcc, s.week_label, createdIso);
        const due = start ? (start <= todayIso && start >= addDaysIso(todayIso, -INBOX_PROGRAM_RECENT_DAYS)) : i === 0;
        if(due) out.push({ programId: p.id, sessionNo: s.session_no, sectionId: secId, weekStart: start, weekLabel: s.week_label || '', createdIso });
      });
    });
  });
  return out;
}

/* كم فتحة توثيق اكتملت بالبرنامج (لشعبة بعينها أو بلا شعب) */
function inboxProgramDoneCount(program, sectionId){
  return (program.sessions || []).filter(s => sectionId
    ? !!(s.section_status && s.section_status[sectionId] && s.section_status[sectionId].done)
    : !!s.done).length;
}

/* مسودة شاهد حصة برنامج — من بيانات البرنامج وحدها (لا يُنسب للمعلم ما لم يسجّله) */
function buildProgramSessionShahidDraft(o){
  const p = o.program;
  const total = p.total_sessions || (p.sessions || []).length || 1;
  const n = o.sessionNo;
  const sec = o.sectionLabel || '';
  const done = inboxProgramDoneCount(p, o.sectionId || null);
  /* عدد الطلاب للبرنامج كله: لا يُنسب لشعبة واحدة */
  const students = sec ? 0 : (Number(p.student_count) || 0);
  /* التاريخ: أسبوع الحصة إن انتهى (أوله، ولا قبل إنشاء البرنامج)، وإلا اليوم */
  const created = o.createdIso || String(p.created_at || '').slice(0, 10);
  const start = o.weekStart && created && o.weekStart < created ? created : o.weekStart;
  const date = start && addDaysIso(o.weekStart, 6) < o.todayIso ? start : o.todayIso;
  return {
    elementKey: p.element_key || '',
    title: `${p.name} — الحصة ${n} من ${total}${sec ? ' — ' + sec : ''}`,
    classLabel: sec,
    date,
    description: `نفّذتُ الحصة ${n} من ${total} في برنامج النشاط «${p.name}»`
      + (students ? ` مع ${arabicCountPhrase(students, CRM_STUDENT_COUNT_FORMS)}` : '') + (sec ? ` في ${sec}` : '') + '.',
    goal: '',
    steps: [],
    quant: `بهذه الحصة يكتمل توثيق ${done + 1} من ${total} من حصص البرنامج${sec ? ' لهذه الشعبة' : ''}.`,
    qual: '',
    reflection: '',
    sourceNote: `الحصة ${n} من ${total} في برنامج «${p.name}»`
  };
}

/* سجل الشاهد للإدراج — نفس حقول saveShahid (app-09) */
function buildInboxShahidRecord(o){
  const d = o.draft;
  const date = d.date || null;
  const rec = {
    id: o.id,
    user_id: o.userId,
    teacher_name: o.teacherName || '',
    teacher_email: o.email || '',
    school: o.school || '',
    subject: o.subject || '',
    class_name: d.classLabel || '',
    lesson_title: d.title || '',
    lesson_date: date,
    element_key: o.elementKey,
    element_label: o.elementLabel || o.elementKey,
    description: d.description || '',
    goal: d.goal || '',
    steps: Array.isArray(d.steps) ? d.steps.filter(Boolean) : [],
    photo_urls: o.photoUrls || [],
    quant_impact: d.quant || '',
    qual_impact: String(o.qual || '').trim(),
    reflection: d.reflection || '',
    goal_id: o.goalId || null,
    cycle_year: getCycleYear(date || undefined),
    cycle_stage: getCycleStageKey(date ? new Date(date) : new Date()),
    source_type: o.sourceType,
    source_note: String(d.sourceNote || '').slice(0, 200) || null
  };
  if(o.sourceRef) rec.source_ref = o.sourceRef;
  if(o.program){
    rec.program_id = o.program.programId;
    rec.program_session_no = o.program.sessionNo;
    rec.program_section_id = o.program.sectionId || null;
  }
  return rec;
}

/* هل فشل الإدراج لأن عمودي المصدر لم يُضافا بعد (SQL لم يُشغَّل)؟ */
function isMissingSourceColumnError(err){
  if(!err) return false;
  const msg = String(err.message || '');
  return /source_(type|note|ref)/.test(msg) && (err.code === 'PGRST204' || err.code === '42703' || /schema cache|does not exist|column/i.test(msg));
}

/* إدراج شاهد مع ختم المصدر، وبدونه إن لم تُضف الأعمدة بعد */
async function insertShahidWithSource(record){
  let res = await sb.from('shawahid').insert(record).select().single();
  if(res.error && isMissingSourceColumnError(res.error)){
    const plain = Object.assign({}, record);
    delete plain.source_type;
    delete plain.source_note;
    delete plain.source_ref;
    res = await sb.from('shawahid').insert(plain).select().single();
  }
  return res;
}

/* نص الختم: «مهمة أدائية مرصودة في التطبيق — رُصدت درجات 26 من 28» ('' = بلا ختم) */
function shahidSourceStamp(rec){
  const label = rec && SHAHID_SOURCE_LABELS[rec.source_type];
  if(!label) return '';
  return label + (rec.source_note ? ' — ' + rec.source_note : '');
}

/* مرجع العمل للفهرس الفريد: مفتاح البند إن طابق قيد العمود في القاعدة، وإلا بلا مرجع */
function inboxSourceRef(key){
  const k = String(key || '');
  return /^[a-z_]{2,20}:[A-Za-z0-9:-]{1,100}$/.test(k) ? k : null;
}

function inboxNewId(){
  if(typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

function inboxSectionLabelFrom(sections, grades, id){
  const sec = (sections || []).find(s => s.id === id);
  if(!sec) return '';
  const g = (grades || []).find(x => x.id === sec.grade_level_id);
  return (g ? g.name + ' — ' : '') + 'الشعبة ' + (typeof crmDigits === 'function' ? crmDigits(sec.name) : sec.name);
}

/* ============ مسودات المرحلة الثانية (دوال صرفة) ============
   م1 (REPORTS.md): لا يُنسب للمعلم إجراء لم يُسجَّل — الوصف والخطوات مما في البيانات فقط،
   والأثر النوعي يكتبه المعلم. */

function inboxMonthLabel(ym){
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  return m ? INBOX_MONTHS[Number(m[2]) - 1] + ' ' + m[1] : String(ym || '');
}

/* الأشهر المنتهية التي رُصدت فيها حصص كافية: [{ month: 'YYYY-MM', lessons }] (الأحدث أولًا) */
function inboxLessonMonths(lessons, todayIso, minLessons){
  const cur = String(todayIso).slice(0, 7);
  const by = new Map();
  (lessons || []).forEach(l => {
    const m = String(l.lesson_date || '').slice(0, 7);
    if(!/^\d{4}-\d{2}$/.test(m) || m >= cur) return;
    if(!by.has(m)) by.set(m, []);
    by.get(m).push(l);
  });
  return [...by.entries()].filter(([, ls]) => ls.length >= (minLessons || INBOX_LESSONS_MIN))
    .sort((a, b) => b[0].localeCompare(a[0])).map(([month, ls]) => ({ month, lessons: ls }));
}

function buildLessonsMonthShahidDraft(o){
  const ls = o.lessons || [];
  const label = inboxMonthLabel(o.month);
  const days = new Set(ls.map(l => l.lesson_date)).size;
  const bySec = new Map();
  ls.forEach(l => bySec.set(l.section_id, (bySec.get(l.section_id) || 0) + 1));
  const secLabel = id => (o.sectionLabel && o.sectionLabel(id)) || 'شعبة';
  const lines = [...bySec.entries()].map(([id, n]) => `${secLabel(id)}: ${arabicCountPhrase(n, SHAHID_COUNT_FORMS.lessons)}`);
  const lessonsTxt = arabicCountPhrase(ls.length, SHAHID_COUNT_FORMS.lessons);
  const last = ls.map(l => l.lesson_date).sort().pop() || null;
  return {
    elementKey: 'أداء الواجبات الوظيفية',
    title: `رصد الحصص في ورقة الحصة — ${label}`,
    classLabel: bySec.size === 1 ? secLabel([...bySec.keys()][0]) : '',
    date: last,
    description: `رصدتُ ${lessonsTxt} في ورقة رصد الحصة خلال شهر ${label}، في ${arabicCountPhrase(days, SHAHID_COUNT_FORMS.schoolDays)} ولـ${arabicCountPhrase(bySec.size, SHAHID_COUNT_FORMS.sections)}.`,
    goal: 'الانتظام في رصد الحصص أولًا بأول لمتابعة الطلاب بدقة.',
    steps: [],
    quant: `${lessonsTxt} مرصودة في ${arabicCountPhrase(days, SHAHID_COUNT_FORMS.days)}\n` + lines.join('\n'),
    qual: '',
    reflection: '',
    sourceNote: `${lessonsTxt} مرصودة في ${label}`
  };
}

/* تحليل اختبار: scores أرقام مرصودة (null لا تُحسب)، rules { pass, top } حدود المعلم (app-31) */
function buildTestAnalysisShahidDraft(o){
  const c = o.column;
  const max = Number(c.max_score);
  const vals = (o.scores || []).filter(v => v !== null && v !== undefined && v !== '').map(Number).filter(v => isFinite(v));
  const n = vals.length;
  const pass = Number(o.rules && o.rules.pass) || 50;
  const top = Number(o.rules && o.rules.top) || 90;
  const pcts = vals.map(v => 100 * v / max);
  const low = pcts.filter(x => x < pass).length;
  const hi = pcts.filter(x => x >= top).length;
  const avg = n ? vals.reduce((a, b) => a + b, 0) / n : 0;
  const r2 = x => Math.round(x * 100) / 100;
  const sec = o.sectionLabel || '';
  return {
    elementKey: 'تحليل نتائج المتعلمين وتشخيص مستوياتهم',
    title: 'تحليل نتائج اختبار: ' + c.name + (sec ? ' — ' + sec : ''),
    classLabel: sec,
    date: o.date || null,
    description: `حلّلتُ نتائج اختبار «${c.name}»${c.measures ? ` (يقيس: ${c.measures})` : ''} لـ${evcStudents(n)}${sec ? ' في ' + sec : ''}، وصنّفتهم بحدود ثابتة: ضعاف دون ${pass}%، ومتفوقون من ${top}%.`,
    goal: 'تشخيص مستويات الطلاب بعد الاختبار لتحديد من يحتاج دعمًا ومن يحتاج إثراءً.',
    steps: ['رصد درجات الاختبار في كشف الدرجات', `تصنيف الطلاب بحدود ثابتة (ضعاف دون ${pass}%، متفوقون من ${top}%)`],
    quant: `المتوسط ${r2(avg)} من ${r2(max)} (${n ? Math.round(100 * avg / max) : 0}%) · أعلى ${n ? r2(Math.max(...vals)) : 0} · أدنى ${n ? r2(Math.min(...vals)) : 0}\n`
      + `ضعاف: ${low} · متوسطون: ${n - low - hi} · متفوقون: ${hi}`,
    qual: '',
    reflection: '',
    sourceNote: `اختبار رُصد لـ${evcStudents(n)}`
  };
}

/* اختبار بسلّم تقدير: criteria [{id, name, points}]، marks [{criterion_id, student_id, level}] (0 كامل .. 4 صفر) */
function buildRubricTestShahidDraft(o){
  const c = o.column;
  const crit = (o.criteria || []).slice().sort((a, b) => (a.position || 0) - (b.position || 0));
  const marks = o.marks || [];
  const students = new Set(marks.map(m => m.student_id)).size;
  const per = crit.map(k => {
    const ms = marks.filter(m => m.criterion_id === k.id);
    const good = ms.filter(m => Number(m.level) <= 1).length; /* كامل أو كبير */
    return { name: k.name, n: ms.length, good };
  });
  const rated = per.filter(x => x.n > 0);
  const weakest = rated.length > 1 ? rated.reduce((m, x) => (x.good / x.n < m.good / m.n ? x : m), rated[0]) : null;
  const sec = o.sectionLabel || '';
  const r2 = x => Math.round(Number(x) * 100) / 100;
  return {
    elementKey: 'تنوع أساليب التقويم',
    title: 'اختبار بسلّم تقدير: ' + c.name + (sec ? ' — ' + sec : ''),
    classLabel: sec,
    date: o.date || null,
    description: `قوّمتُ ${evcStudents(students)}${sec ? ' في ' + sec : ''} في «${c.name}» بسلّم تقدير من ${arabicCountPhrase(crit.length, SHAHID_COUNT_FORMS.criteria)}، ولكل معيار مستوى إنجاز (كامل، كبير، جزئي، بداية، صفر).`,
    goal: 'تقويم أداء الطلاب بمعايير واضحة بدل درجة واحدة، لتحديد مواطن القوة والضعف في كل معيار.',
    steps: crit.map(k => `${k.name} (${r2(k.points)} ${Number(k.points) === 1 ? 'درجة' : 'درجات'})`),
    quant: rated.map(x => `${x.name}: أتقنه ${x.good} من ${x.n} (كامل أو كبير)`).join('\n'),
    qual: '',
    reflection: weakest ? `أضعف معيار في النتائج: «${weakest.name}» (أتقنه ${weakest.good} من ${weakest.n}).` : '',
    sourceNote: `سلّم تقدير من ${arabicCountPhrase(crit.length, SHAHID_COUNT_FORMS.criteria)} لـ${evcStudents(students)}`
  };
}

const INBOX_SURVEY_ELEMENT = { guardian: 'التفاعل مع أولياء الأمور', student: 'تهيئة البيئة التعليمية', custom: '' };
const INBOX_SURVEY_GOAL = {
  guardian: 'قياس رضا أولياء الأمور عن تعليم أبنائهم والتواصل معهم، وتحديد ما يحتاج تحسينًا.',
  student: 'قياس رضا الطلاب عن بيئة التعلم، وتحديد ما يحتاج تحسينًا.',
  custom: 'قياس رضا المستفيدين، وتحديد ما يحتاج تحسينًا.'
};

/* استبانة: analysis = svAnalyze (app-44)، sent = روابط أُرسلت، total = كل الروابط */
function buildSurveyShahidDraft(o){
  const c = o.campaign;
  const an = o.analysis;
  const n = an.valid;
  const who = c.audience === 'guardian' ? 'أولياء الأمور' : c.audience === 'student' ? 'الطلاب' : 'المستفيدين';
  const qn = Array.isArray(c.questions) ? c.questions.length : 0;
  const ratings = an.items.filter(a => a.type === 'rating' && a.avg != null);
  const tfs = an.items.filter(a => a.type === 'truefalse' && a.pct != null);
  const overall = typeof svOverallPct === 'function' ? svOverallPct(an.items) : null;
  const weak = typeof svWeakestRating === 'function' ? svWeakestRating(an.items) : null;
  const rate = o.sent ? Math.min(100, Math.round(100 * n / o.sent)) : null;
  const f1 = v => (Math.round(v * 10) / 10).toFixed(1);
  const lines = [`${arabicCountPhrase(n, SHAHID_COUNT_FORMS.replies)}${o.sent ? ` من ${arabicCountPhrase(o.sent, SHAHID_COUNT_FORMS.links)} أُرسلت (${rate}%)` : ''}${overall == null ? '' : ` · متوسط التقييمات ${overall}%`}`]
    .concat(ratings.slice(0, 6).map(a => `${a.label}: ${f1(a.avg)} من 5`))
    .concat(tfs.slice(0, 3).map(a => `${a.label}: نعم ${a.pct}%`));
  return {
    elementKey: INBOX_SURVEY_ELEMENT[c.audience] || '',
    title: 'استبانة رضا: ' + c.title,
    classLabel: '',
    date: o.date || null,
    description: `أجريتُ استبانة «${c.title}» لـ${who}${o.sections ? ` في ${o.sections} ${o.sections === 1 ? 'شعبة' : 'شعب'}` : ''} برابط شخصي لكل مستفيد، ووصلني ${arabicCountPhrase(n, SHAHID_COUNT_FORMS.replies)} (الردود لا تُربط بأسماء أصحابها).`,
    goal: INBOX_SURVEY_GOAL[c.audience] || INBOX_SURVEY_GOAL.custom,
    steps: [qn ? `إعداد أسئلة الاستبانة (${arabicCountPhrase(qn, SHAHID_COUNT_FORMS.questions)})` : 'إعداد أسئلة الاستبانة',
      o.sent ? `إرسال ${arabicCountPhrase(o.sent, SHAHID_COUNT_FORMS.personalLinks)} عبر واتساب` : 'إرسال الروابط',
      'تحليل النتائج بعد اكتمال الحد الأدنى من الردود'],
    quant: lines.join('\n'),
    qual: '',
    reflection: weak ? `أضعف محور في النتائج: «${weak.label}» (${f1(weak.avg)} من 5).` : '',
    sourceNote: `${arabicCountPhrase(n, SHAHID_COUNT_FORMS.validReplies)} على الاستبانة`
  };
}

/* ============ التحميل ============ */

function inboxFlags(){
  const standalone = typeof STANDALONE_ROLES !== 'undefined' && STANDALONE_ROLES.includes(dutyType);
  const classroom = !standalone && appSectionOn('classroom');
  return {
    shahid: appSectionOn('shahid'),
    plans: classroom,
    tasks: classroom && appToolOn('tasks'),
    followups: classroom && typeof followupsOn === 'function' && followupsOn(),
    programs: appSectionOn('work'),
    lessons: classroom,
    tests: classroom && appToolOn('tests'),
    surveys: true
  };
}

/* يرجع { items, sections, grades } أو null عند الفشل (لا نقول «لا شيء» بناءً على فحص فاشل) */
async function loadInboxItems(){
  if(!currentUser) return null;
  const uid = currentUser.id;
  const f = inboxFlags();
  if(!f.shahid) return { items: [], sections: [], grades: [] };
  const todayIso = localIsoDate();
  const none = Promise.resolve({ data: [], error: null });
  const sinceIso = days => new Date(Date.now() - days * 86400000).toISOString();

  const [dRes, plRes, tRes, fRes, sRes, gRes, progOk] = await Promise.all([
    sb.from('classroom_attention_dismissals').select('rule_key, subject_key, dismissed_at').eq('teacher_id', uid).in('rule_key', [INBOX_RULE_KEY, INBOX_SNOOZE_KEY]),
    f.plans ? sb.from('lesson_plans').select('*').eq('user_id', uid).eq('status', 'planned')
      .lte('planned_date', todayIso).gte('planned_date', addDaysIso(todayIso, -INBOX_PLAN_DAYS)) : none,
    f.tasks ? sb.from('classroom_tasks').select('id, section_id, title, description, max_score, due_date, shahid_id, created_at')
      .eq('teacher_id', uid).is('shahid_id', null).gte('created_at', [sinceIso(INBOX_TASK_DAYS), inboxCycleStartIso(todayIso)].sort().pop()) : none,
    /* كل المتابعات المغلقة غير الموثّقة: المتحسّنة كما كانت، وما لم يتحسّن فيه أحد = «جهد متابعة» (بإجراء مسجّل) */
    f.followups ? sb.from('classroom_followups').select('id, student_id, group_id, section_id, reason_type, reason_text, status, outcome, closed_at, shahid_id')
      .eq('teacher_id', uid).eq('status', 'closed').is('shahid_id', null).gte('closed_at', sinceIso(INBOX_FOLLOWUP_DAYS)) : none,
    (f.plans || f.tasks || f.followups || f.programs) ? sb.from('classroom_sections').select('id, name, grade_level_id').eq('teacher_id', uid) : none,
    (f.plans || f.tasks || f.followups || f.programs) ? sb.from('classroom_grade_levels').select('id, name').eq('teacher_id', uid) : none,
    f.programs ? loadActivityPrograms() : Promise.resolve(true)
  ]);
  if(dRes.error || plRes.error || tRes.error || fRes.error || !progOk) return null;
  /* الشعب للتسمية فقط — فشلها لا يُسقط القائمة */
  const sections = sRes.error ? [] : (sRes.data || []);
  const grades = gRes.error ? [] : (gRes.data || []);
  const secLabel = id => inboxSectionLabelFrom(sections, grades, id);
  const dismissals = dRes.data || [];
  const items = [];

  (plRes.data || []).forEach(p => items.push({
    key: 'plan:' + p.id, type: 'lesson_plan', ref: { plan: p }, elementKey: p.element_key,
    title: p.title, date: p.planned_date,
    sub: 'خطة درس حلّ موعدها' + (p.section_id && secLabel(p.section_id) ? ' · ' + secLabel(p.section_id) : '')
  }));

  /* المهمة لا تصير شاهدًا قبل رصد درجة واحدة على الأقل (نفس شرط openShahidDraftFromTask) */
  const tasks = tRes.data || [];
  if(tasks.length){
    const scored = new Set();
    for(const ids of chunkArray(tasks.map(t => t.id), 100)){
      const { data, error } = await sb.from('classroom_task_students').select('task_id')
        .eq('teacher_id', uid).in('task_id', ids).not('score', 'is', null);
      if(error) return null;
      (data || []).forEach(r => scored.add(r.task_id));
    }
    tasks.filter(t => scored.has(t.id)).forEach(t => items.push({
      key: 'task:' + t.id, type: 'task', ref: { taskId: t.id }, elementKey: 'تنوع أساليب التقويم',
      title: 'مهمة أدائية: ' + t.title, date: t.due_date || String(t.created_at || '').slice(0, 10),
      sub: 'رُصدت درجاتها' + (secLabel(t.section_id) ? ' · ' + secLabel(t.section_id) : '')
    }));
  }

  /* كبطاقة الانتباه (app-16): متابعات أداة مخفية لا تظهر، والفردية لطالب غير نشط أو محذوف لا تُقترح */
  let fRows = (fRes.data || []).filter(x => typeof followupVisible !== 'function' || followupVisible(x));
  const indiv = fRows.filter(x => !x.group_id).map(x => x.student_id);
  if(indiv.length){
    const st = await sb.from('classroom_students').select('id, is_active').eq('teacher_id', uid).in('id', [...new Set(indiv)]);
    if(st.error) return null;
    const active = new Set((st.data || []).filter(x => x.is_active !== false).map(x => x.id));
    fRows = fRows.filter(x => x.group_id || active.has(x.student_id));
  }
  /* المتابعة الجماعية بند واحد (بمعرّف المجموعة) */
  const fGroups = new Map();
  fRows.forEach(x => {
    const k = x.group_id || x.id;
    if(!fGroups.has(k)) fGroups.set(k, []);
    fGroups.get(k).push(x);
  });
  /* «جهد متابعة» يحتاج إجراءً مسجّلًا واحدًا على الأقل (الشاهد يوثّق ما فُعل) */
  const effortIds = [].concat(...[...fGroups.values()].filter(l => followupIsEffort(l)).map(l => l.map(x => x.id)));
  const acted = new Map();
  for(const ids of chunkArray(effortIds, 100)){
    const { data, error } = await sb.from('classroom_followup_actions').select('followup_id').eq('teacher_id', uid).in('followup_id', ids);
    if(error) return null;
    (data || []).forEach(r => acted.set(r.followup_id, (acted.get(r.followup_id) || 0) + 1));
  }
  fGroups.forEach((list, k) => {
    const f0 = list[0];
    const effort = followupIsEffort(list);
    /* المتحسّنة: أعضاؤها المتحسّنون فقط (كما كانت)؛ الجهد: كل الأعضاء */
    const members = effort ? list : list.filter(x => x.outcome === 'improved');
    const nActs = effort ? list.reduce((n, x) => n + (acted.get(x.id) || 0), 0) : 0;
    if(effort && !nActs) return;
    const sl = secLabel(f0.section_id);
    items.push({
      key: 'followup:' + k, type: 'followup', ref: { followupIds: members.map(x => x.id), groupId: f0.group_id || null, effort },
      elementKey: f0.reason_type === 'grades' ? 'تحسين نتائج المتعلمين' : 'الإدارة الصفية',
      title: effort ? (f0.group_id ? 'جهد متابعة جماعية: ' : 'جهد متابعة: ') + f0.reason_text : (f0.group_id ? 'متابعة جماعية: ' : 'متابعة طالب: ') + f0.reason_text,
      date: String(f0.closed_at || '').slice(0, 10),
      sub: (effort ? 'أُغلقت دون تحسّن · ' + arabicCountPhrase(nActs, { one: 'إجراء واحد', two: 'إجراءان', few: '{n} إجراءات', many: '{n} إجراءً' }) : 'أُغلقت بتحسّن') + (sl ? ' · ' + sl : '')
    });
  });

  if(f.programs && activityPrograms.length){
    let weekOcc = null;
    if(calendarRegion){
      try{
        const { weeks } = await loadCalendarData(calendarRegion);
        weekOcc = inboxWeekOccurrences(weeks);
      } catch(e){ weekOcc = null; }
    }
    inboxDueProgramSessions(activityPrograms, programSectionIdsMap, weekOcc, todayIso, getCycleYear()).forEach(s => {
      const p = activityPrograms.find(x => x.id === s.programId);
      const sl = s.sectionId ? secLabel(s.sectionId) : '';
      items.push({
        key: `program:${s.programId}:${s.sessionNo}:${s.sectionId || '-'}`, type: 'program_session',
        ref: { programId: s.programId, sessionNo: s.sessionNo, sectionId: s.sectionId, weekStart: s.weekStart, createdIso: s.createdIso, sectionLabel: sl },
        /* سؤال لا افتراض: المعلم يؤكد أنها نُفّذت */
        elementKey: p.element_key || '', title: `هل نفّذت الحصة ${s.sessionNo}؟ — ${p.name}`,
        date: s.weekStart || todayIso,
        sub: 'حصة برنامج مجدولة' + (s.weekLabel ? ' · ' + s.weekLabel : '') + (sl ? ' · ' + sl : '')
      });
    });
  }

  const p2 = await inboxLoadPhase2(uid, f, todayIso, secLabel);
  if(p2 === null) return null;
  p2.forEach(it => items.push(it));

  items.forEach(it => { const u = inboxSnoozedUntil(dismissals, it.key, todayIso); if(u) it.snoozeUntil = u; });
  const visible = items.filter(it => !inboxIsDismissed(dismissals, it.key) && !it.snoozeUntil);
  /* المخفية: ما أخفاه المعلم وما زال عملًا قائمًا غير موثّق — تُعرض بقائمة «الأعمال المخفية» للإعادة */
  const hidden = items.filter(it => inboxIsDismissed(dismissals, it.key) || it.snoozeUntil)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return {
    items: sortInboxItems(visible, key => inboxElementGap(key, myPlan, planShahidCounts)),
    hidden, sections, grades
  };
}

/* المرحلة الثانية: الاستبانات، أشهر الرصد، تحليل الاختبارات، اختبارات سلّم التقدير.
   يرجع [] إن لم يُضف عمود source_ref بعد (بلا مرجع لا نعرف الموثّق فلا نقترح ما قد يتكرر)،
   وnull عند فشل استعلام آخر. */
async function inboxLoadPhase2(uid, f, todayIso, secLabel){
  const refRes = await sb.from('shawahid').select('source_ref').eq('user_id', uid).not('source_ref', 'is', null);
  if(refRes.error) return [];
  const done = new Set((refRes.data || []).map(r => r.source_ref));
  const items = [];
  const none = Promise.resolve({ data: [], error: null });
  const monthFrom = (() => { const [y, m] = todayIso.split('-').map(Number); const d = new Date(y, m - 1 - INBOX_LESSON_MONTHS, 1); return localIsoDate(d); })();
  const term = typeof crmAttentionTerm === 'function' ? crmAttentionTerm() : null;
  const [cRes, lRes, gRes] = await Promise.all([
    f.surveys ? sb.from('survey_campaigns').select('id, title, audience, questions, min_results, created_at').eq('teacher_id', uid).gte('created_at', inboxCycleStartIso(todayIso)) : none,
    f.lessons ? fetchAllRows((from, to) => sb.from('classroom_lessons').select('id, section_id, lesson_date').eq('teacher_id', uid)
      .gte('lesson_date', monthFrom).lt('lesson_date', todayIso.slice(0, 8) + '01').order('id', { ascending: true }).range(from, to)) : none,
    f.tests && term ? sb.from('classroom_grade_columns').select('*').eq('teacher_id', uid).eq('academic_year', term.year).eq('semester', term.semester).eq('category', 'tests') : none
  ]);
  if(cRes.error || lRes.error || gRes.error) return null;

  /* الاستبانات: عدد الردود الخام يكفي للاقتراح؛ الصلاحية الدقيقة (svAnalyze) عند فتح الورقة */
  const camps = cRes.data || [];
  if(camps.length){
    const counts = new Map();
    for(const ids of chunkArray(camps.map(c => c.id), 100)){
      const r = await fetchAllRows((from, to) => sb.from('survey_responses').select('id, campaign_id, answers').eq('teacher_id', uid).in('campaign_id', ids).order('id', { ascending: true }).range(from, to));
      if(r.error) return null;
      (r.data || []).forEach(x => { if(!counts.has(x.campaign_id)) counts.set(x.campaign_id, []); counts.get(x.campaign_id).push(x); });
    }
    camps.forEach(c => {
      /* الردود الصالحة بالمدقّق نفسه الذي تعرض به شاشة الاستبانة (svAnalyze) — لا بالعدد الخام،
         وإلا ظهرت استبانة لا تُفتح ورقتها أبدًا */
      const an = typeof svAnalyze === 'function' ? svAnalyze(counts.get(c.id) || [], c.questions) : { ok: false, valid: 0 };
      const n = an.ok ? an.valid : 0;
      const min = typeof svMinResults === 'function' ? svMinResults(c) : 5;
      if(n < min) return;
      const key = 'survey:' + c.id;
      if(done.has(key)) return;
      items.push({ key, type: 'survey', ref: { campaignId: c.id }, elementKey: INBOX_SURVEY_ELEMENT[c.audience] || '',
        title: 'استبانة رضا: ' + c.title, date: String(c.created_at || '').slice(0, 10), sub: 'وصل ' + arabicCountPhrase(n, SHAHID_COUNT_FORMS.replies) });
    });
  }

  inboxLessonMonths(lRes.data || [], todayIso, INBOX_LESSONS_MIN).forEach(m => {
    const key = 'lessons_month:' + m.month;
    if(done.has(key)) return;
    items.push({ key, type: 'lessons_month', ref: { month: m.month }, elementKey: 'أداء الواجبات الوظيفية',
      title: 'رصد الحصص — ' + inboxMonthLabel(m.month), date: m.lessons.map(l => l.lesson_date).sort().pop(),
      sub: `${m.lessons.length} حصة مرصودة` });
  });

  /* الاختبارات اليدوية الظاهرة في الفصل الحالي، المرصودة لـ5 طلاب فأكثر */
  const cols = (gRes.data || []).filter(c => !c.tool_id && (typeof gradeColumnVisible !== 'function' || gradeColumnVisible(c)));
  if(cols.length){
    const scored = new Map();
    const rawByCol = new Map();
    for(const ids of chunkArray(cols.map(c => c.id), 100)){
      const r = await fetchAllRows((from, to) => sb.from('classroom_grade_scores').select('id, column_id, student_id, score').eq('teacher_id', uid).in('column_id', ids)
        .not('score', 'is', null).order('id', { ascending: true }).range(from, to));
      if(r.error) return null;
      (r.data || []).forEach(x => {
        scored.set(x.column_id, (scored.get(x.column_id) || 0) + 1);
        if(!rawByCol.has(x.column_id)) rawByCol.set(x.column_id, []);
        rawByCol.get(x.column_id).push(x);
      });
    }
    const ready = cols.filter(c => (scored.get(c.id) || 0) >= INBOX_TEST_MIN);
    const rubric = new Set();
    if(ready.length){
      const r = await sb.from('classroom_rubric_criteria').select('column_id').eq('teacher_id', uid).in('column_id', ready.map(c => c.id));
      if(r.error) return null;
      (r.data || []).forEach(x => rubric.add(x.column_id));
    }
    ready.forEach(c => {
      const sl = secLabel(c.section_id);
      const n = scored.get(c.id);
      const tKey = 'test_analysis:' + c.id;
      if(!done.has(tKey)) items.push({ key: tKey, type: 'test_analysis', ref: { columnId: c.id }, elementKey: 'تحليل نتائج المتعلمين وتشخيص مستوياتهم',
        title: 'تحليل نتائج اختبار: ' + c.name + (sl ? ' — ' + sl : ''), date: String(c.created_at || '').slice(0, 10), sub: `رُصد لـ${evcStudents(n)}` + (sl ? ' · ' + sl : '') });
      const rKey = 'rubric_test:' + c.id;
      if(rubric.has(c.id) && !done.has(rKey)) items.push({ key: rKey, type: 'rubric_test', ref: { columnId: c.id }, elementKey: 'تنوع أساليب التقويم',
        title: 'اختبار بسلّم تقدير: ' + c.name + (sl ? ' — ' + sl : ''), date: String(c.created_at || '').slice(0, 10), sub: 'سلّم تقدير بمعايير' + (sl ? ' · ' + sl : '') });
    });
    /* من التشخيص إلى النتيجة: نشاط تحسين مربوط باختبار بعينه، شارك فيه طالب واحد على الأقل ممن كانوا دون الحد */
    const dr = await inboxDiagnosisItems(uid, term, ready, rawByCol, done, secLabel);
    if(dr === null) return null;
    dr.forEach(x => items.push(x));
  }
  return items;
}

/* أنشطة التحسين على اختبارات الفصل الحالي ← بنود «من التشخيص إلى النتيجة». قبل تحديث القاعدة (لا جدول/أعمدة) = لا بنود */
async function inboxDiagnosisItems(uid, term, cols, rawByCol, done, secLabel){
  const byCol = new Map((cols || []).map(c => [c.id, c]));
  if(!byCol.size) return [];
  const iRes = await sb.from('classroom_improvements').select('id, section_id, target, name, max_score, retake, column_id, created_at')
    .eq('teacher_id', uid).eq('academic_year', term.year).eq('semester', term.semester).eq('target', 'tests').not('column_id', 'is', null);
  if(iRes.error) return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(iRes.error.code) ? [] : null;
  const imps = (iRes.data || []).filter(i => byCol.has(i.column_id) && !done.has('improve:' + i.id));
  if(!imps.length) return [];
  const scoresBy = new Map();
  for(const ids of chunkArray(imps.map(i => i.id), 100)){
    const r = await fetchAllRows((a, b) => sb.from('classroom_improvement_scores').select('id, improvement_id, student_id, score').eq('teacher_id', uid)
      .in('improvement_id', ids).order('id', { ascending: true }).range(a, b));
    if(r.error) return null;
    (r.data || []).forEach(x => { if(!scoresBy.has(x.improvement_id)) scoresBy.set(x.improvement_id, []); scoresBy.get(x.improvement_id).push(x); });
  }
  const pass = Number((typeof gradeRulesNow === 'function' ? gradeRulesNow() : {}).pass) || 50;
  const out = [];
  imps.forEach(i => {
    const c = byCol.get(i.column_id);
    const st = diagnosisResultStats({ column: c, rawScores: rawByCol.get(c.id) || [], imp: i, impScores: scoresBy.get(i.id) || [], pass });
    if(!st.weak || !st.joined) return;
    const sl = secLabel(c.section_id);
    out.push({ key: 'improve:' + i.id, type: 'diagnosis_result', ref: { improvementId: i.id, columnId: c.id }, elementKey: 'تحسين نتائج المتعلمين',
      title: 'من التشخيص إلى النتيجة: ' + c.name + (sl ? ' — ' + sl : ''), date: String(i.created_at || '').slice(0, 10),
      sub: `تحليل اختبار + نشاط «${i.name}» · تجاوز الحدَّ ${st.passedAfter} من ${arabicCountPhrase(st.joined, SHAHID_COUNT_FORMS.participants)}` });
  });
  return out;
}

/* إحصاء «من التشخيص إلى النتيجة» (دالة صرفة): الضعاف = دون pass% في الاختبار الأصلي، والنتيجة = درجتهم بعد هذا النشاط
   وحده (improveApplyItem: إعادة/زيادة بسقف الاختبار). الأسماء لا تُستعمل أبدًا */
function diagnosisResultStats(o){
  const max = Number(o.column && o.column.max_score) || 0;
  if(!(max > 0)) return { weak: 0, joined: 0, passedAfter: 0, notJoined: 0, beforeAvg: 0, afterAvg: 0, stillWeak: 0, othersJoined: 0 };
  const pct = v => 100 * Number(v) / max;
  const imp = new Map((o.impScores || []).filter(x => x.score !== null && x.score !== undefined && Number(x.score) >= 0).map(x => [x.student_id, Number(x.score)]));
  const weakRows = (o.rawScores || []).filter(x => x.score !== null && x.score !== undefined && pct(x.score) < o.pass);
  const joinedRows = weakRows.filter(x => imp.has(x.student_id));
  const after = joinedRows.map(x => {
    const r = typeof improveApplyItem === 'function' ? improveApplyItem(Number(x.score), [{ imp: o.imp, score: imp.get(x.student_id) }], max) : { score: Number(x.score) };
    return pct(r.score === null ? x.score : r.score);
  });
  const avg = a => a.length ? Math.round(a.reduce((s, v) => s + v, 0) / a.length) : 0;
  const weakIds = new Set(weakRows.map(x => x.student_id));
  return {
    weak: weakRows.length, joined: joinedRows.length, notJoined: weakRows.length - joinedRows.length,
    passedAfter: after.filter(v => v >= o.pass).length, stillWeak: after.filter(v => v < o.pass).length,
    beforeAvg: avg(weakRows.map(x => pct(x.score))), joinedBeforeAvg: avg(joinedRows.map(x => pct(x.score))), afterAvg: avg(after),
    othersJoined: [...imp.keys()].filter(id => !weakIds.has(id)).length
  };
}

const INBOX_IMPROVE_KIND = { replace: 'إعادة تحلّ محل الدرجة الأصلية', max: 'إعادة يُعتمد فيها الأعلى من الدرجتين' };

/* نص «من التشخيص إلى النتيجة» — من الأرقام فقط، بلا ادّعاء سببية كاملة */
function buildDiagnosisResultShahidDraft(o){
  const c = o.column, i = o.imp, st = o.stats, pass = o.pass;
  const sec = o.sectionLabel || '';
  const kind = INBOX_IMPROVE_KIND[i.retake] || 'زيادة على درجة الاختبار';
  const students = n => arabicCountPhrase(n, CRM_STUDENT_COUNT_FORMS);
  return {
    elementKey: 'تحسين نتائج المتعلمين',
    title: 'من التشخيص إلى النتيجة: ' + c.name + (sec ? ' — ' + sec : ''),
    classLabel: sec,
    date: o.date || null,
    description: `حلّلتُ نتائج «${c.name}»${sec ? ' في ' + sec : ''} فشخّصتُ ${students(st.weak)} دون ${pass}%. نفّذتُ نشاط تحسين «${i.name}» (${kind})`
      + `${o.date ? ' يوم ' + shahidDateText(o.date) : ''}، وشارك فيه ${st.joined} منهم${st.othersJoined ? ' ومعهم ' + students(st.othersJoined) + ' آخرون' : ''}.`,
    goal: 'رفع مستوى الطلاب الذين كشف التحليل ضعفهم، والتحقق من أثر التدخّل بالأرقام.',
    steps: ['تحليل نتائج الاختبار وتصنيف الطلاب', `تحديد ${students(st.weak)} دون ${pass}% يحتاجون تدخّلًا`, `تنفيذ نشاط «${i.name}»`, 'رصد درجات النشاط ومقارنتها بالتشخيص'],
    quant: `قبل التدخّل: ${students(st.weak)} دون ${pass}% · متوسطهم ${st.beforeAvg}%\n`
      + `بعد التدخّل: تجاوز ${pass}% ${st.passedAfter} من ${arabicCountPhrase(st.joined, SHAHID_COUNT_FORMS.participants)} · متوسطهم ${st.afterAvg}% (كان ${st.joinedBeforeAvg}%)`
      + (st.notJoined ? `\nلم يشارك: ${students(st.notJoined)}` : ''),
    qual: '',
    reflection: [
      st.stillWeak ? `${students(st.stillWeak)} بقي دون ${pass}% بعد النشاط` : '',
      st.notJoined ? `${students(st.notJoined)} لم يشارك` : ''
    ].filter(Boolean).join('، ') + ((st.stillWeak || st.notJoined) ? ' — يحتاجون متابعة فردية.' : 'الأرقام تُظهر تحسّنًا بعد التدخّل ولا تثبت أنه سببه وحده.'),
    sourceNote: `تشخيص ${st.weak} دون ${pass}% ← تجاوز ${st.passedAfter} من ${st.joined} بعد «${String(i.name).slice(0, 60)}»`
  };
}

/* ============ بطاقات الدخول (الرئيسية + الشواهد) ============ */

function inboxEntryHtml(items){
  const n = items.length;
  const gapN = items.filter(it => it.gap > 0).length;
  const sub = gapN
    ? `${arabicCountPhrase(gapN, { one: 'عمل واحد', two: 'عملان', few: '{n} أعمال', many: '{n} عملًا' })} ${gapN === 1 ? 'يكمّل' : (gapN === 2 ? 'يكمّلان' : 'تكمّل')} نواقص خطتك`
    : 'أقربها: ' + items[0].title;
  return `<div class="tlx-box ibx-entry"><button type="button" class="tlx-row" onclick="showInbox()">
      <span class="tlx-ic">${INBOX_ICONS.task}</span>
      <span class="tlx-row-main"><b>${escapeHtml(arabicCountPhrase(n, { one: 'عمل واحد جاهز للتوثيق', two: 'عملان جاهزان للتوثيق', few: '{n} أعمال جاهزة للتوثيق', many: '{n} عملًا جاهزًا للتوثيق' }))}</b>
      <small>${escapeHtml(sub)}</small></span>
      <span class="tlx-chev">‹</span></button></div>`;
}

/* ============ تسريع بطاقة الدخول (قرار المستخدم 2026-11-29) ============
   جمع الأعمال = أكثر من 15 طلبًا للقاعدة، وكان يُعاد مع كل فتح للرئيسية أو الشواهد. الآن تُحفظ آخر نتيجة
   دقيقتين، وتُلغى فورًا مع **أي كتابة** بالقاعدة من أي شاشة (حفظ شاهد، رصد درجة، إغلاق متابعة، إخفاء...) —
   فلا تظهر نتيجة قديمة بعد تغيير فعله المعلم هنا. ما يُغيَّر من جهاز آخر يظهر بعد دقيقتين على الأكثر
   (ولا شاهد مكرر: حماية المرجع تمنعه). */
const INBOX_ENTRY_TTL_MS = 2 * 60 * 1000;
let inboxEntryCache = null;   /* { uid, at, ver, items } */
let inboxEntryVer = 0;        /* يزيد مع كل كتابة: نتيجة جُمعت قبل الكتابة لا تُحفظ */
function inboxInvalidateEntries(){ inboxEntryCache = null; inboxEntryVer++; }
function inboxEntryCached(uid, nowMs){
  const c = inboxEntryCache;
  return c && c.uid === uid && c.ver === inboxEntryVer && nowMs - c.at < INBOX_ENTRY_TTL_MS ? c.items : null;
}
function inboxRememberEntries(uid, ver, items){
  if(ver === inboxEntryVer) inboxEntryCache = { uid, at: Date.now(), ver, items };
}
/* كل كتابة بالقاعدة (insert/update/upsert/delete ودوال rpc) تُلغي النتيجة المحفوظة — غلاف واحد بدل نداء في كل شاشة */
(function inboxWatchWrites(){
  try{
    if(typeof sb === 'undefined' || !sb || sb.__inboxWatch || typeof sb.from !== 'function') return;
    const from = sb.from.bind(sb);
    sb.from = function(table){
      const q = from(table);
      ['insert', 'update', 'upsert', 'delete'].forEach(m => {
        if(q && typeof q[m] === 'function'){
          const orig = q[m].bind(q);
          q[m] = function(){ inboxInvalidateEntries(); return orig.apply(null, arguments); };
        }
      });
      return q;
    };
    if(typeof sb.rpc === 'function'){
      const rpc = sb.rpc.bind(sb);
      sb.rpc = function(){ inboxInvalidateEntries(); return rpc.apply(null, arguments); };
    }
    sb.__inboxWatch = true;
  } catch(e){ /* بلا غلاف: يعمل كما كان (تحميل كل مرة) */ }
})();

/* تُستدعى بلا await من showHome وshowList؛ تكتب فقط لو بقيت الشاشة نفسها ظاهرة */
async function refreshInboxEntries(){
  const seq = ++inboxEntrySeq;
  const uid = currentUser && currentUser.id;
  const ids = ['homeInboxCard', 'inboxEntry'];
  const hideAll = () => ids.forEach(id => { const el = document.getElementById(id); if(el) el.style.display = 'none'; });
  if(!uid || !appSectionOn('shahid')){ hideAll(); return; }
  let res = null;
  const cached = inboxEntryCached(uid, Date.now());
  if(cached) res = { items: cached };
  else {
    const ver = inboxEntryVer;
    try{ res = await loadInboxItems(); } catch(e){ res = null; }
    if(res && currentUser && currentUser.id === uid) inboxRememberEntries(uid, ver, res.items);
  }
  if(seq !== inboxEntrySeq || !currentUser || currentUser.id !== uid) return;
  if(!res || !res.items.length){ hideAll(); return; }
  /* لا نكتب inboxItems هنا: الشاشة المفتوحة ترسم صفوفها بفهارسها، وتحميل بطاقة متأخر
     كان سيبدّل البنود تحتها فيفتح صفٌّ عملًا غير الذي ضغطه المعلم */
  const html = inboxEntryHtml(res.items);
  ids.forEach(id => {
    const el = document.getElementById(id);
    if(!el) return;
    el.innerHTML = html;
    el.style.display = 'block';
  });
}

/* ============ الشاشة ============ */

function isInboxViewOpen(){
  const v = document.getElementById('inboxView');
  return !!v && v.style.display === 'block';
}

async function showInbox(){
  hideAllMainViews();
  setActiveBottomTab('shahid');
  document.getElementById('inboxView').style.display = 'block';
  window.scrollTo({ top: 0, behavior: 'smooth' });
  inboxSheet = null;
  inboxShowAll = false;
  inboxHiddenOpen = false;
  inboxItems = [];
  inboxHidden = []; /* فشل التحميل لا يُبقي قائمة سابقة تُرسم فوق رسالة الخطأ */
  const body = document.getElementById('inboxBody');
  body.innerHTML = '<div class="loading-state">جارِ جمع أعمالك...</div>';
  const seq = ++inboxViewSeq;
  const uid = currentUser && currentUser.id;
  if(typeof loadPlan === 'function'){ try{ await loadPlan(); } catch(e){ /* الترتيب بالنواقص يتراجع للتاريخ */ } }
  let res = null;
  const ver = inboxEntryVer;
  try{ res = await loadInboxItems(); } catch(e){ res = null; }
  /* الشاشة تحمّل دائمًا من القاعدة، ونتيجتها تحدّث المحفوظ لبطاقة الدخول */
  if(res && currentUser && currentUser.id === uid) inboxRememberEntries(uid, ver, res.items);
  if(seq !== inboxViewSeq || !isInboxViewOpen() || !currentUser || currentUser.id !== uid) return;
  if(!res){
    body.innerHTML = `<div class="tlx-box tlx-empty"><b>تعذّر جمع أعمالك</b><small>تحقق من الاتصال ثم أعد المحاولة.</small>
      <button type="button" class="tlx-btn is-ghost" onclick="showInbox()">إعادة المحاولة</button></div>`;
    return;
  }
  inboxItems = res.items;
  inboxHidden = res.hidden || [];
  renderInboxList();
}

function inboxRowHtml(it, i){
  const el = ((typeof getElementsOrder === 'function' ? getElementsOrder() : []).find(e => e.key === it.elementKey) || {}).label;
  /* النقص يخصّ عنصر الأداء لا العمل نفسه: يُكتب بجانب اسم العنصر («ينقصه 3 شواهد») بدل شارة غامضة تضيّق العنوان */
  const gap = it.gap > 0 ? ' — ينقصه ' + arabicCountPhrase(it.gap, INBOX_SHAHID_FORMS) : '';
  return `<button type="button" class="tlx-row" onclick="inboxOpen(${i})">
      <span class="tlx-ic">${INBOX_ICONS[it.type] || ''}</span>
      <span class="tlx-row-main"><b>${escapeHtml(it.title)}</b>
        <small>${escapeHtml(it.sub)}${inboxDateText(it.date) ? ' · ' + escapeHtml(inboxDateText(it.date)) : ''}</small>
        <small class="ibx-el">${escapeHtml((el ? splitLabel(el).name : 'اختر له عنصرًا') + (el ? gap : ''))}</small></span>
      <span class="tlx-chev">‹</span></button>`;
}

function renderInboxList(){
  const body = document.getElementById('inboxBody');
  if(!body) return;
  const back = '<button type="button" class="tlx-crumb" onclick="showList()">› الشواهد</button>';
  const note = '<p class="tlx-note">أعمال نفّذتها في التطبيق ولم توثّقها بعد. اختر عملًا فيُعبَّأ شاهده من بياناته، وتضيف أنت الأثر الذي لاحظته وصورة إن وُجدت، ثم تحفظ.</p>';
  if(!inboxItems.length){
    body.innerHTML = back + `<div class="tlx-box tlx-empty"><span class="tlx-ic">${INBOX_ICONS.task}</span><b>لا أعمال تنتظر التوثيق</b>
      <small>تظهر هنا: الخطط التي حلّ موعدها، وحصص برامجك، والمهام الأدائية بعد رصد درجاتها، والمتابعات التي انتهت بتحسّن، واستبانات الرضا المكتملة، ورصد الحصص لكل شهر، وتحليل نتائج اختباراتك.</small></div>`
      + inboxHiddenHtml();
    return;
  }
  const idx = inboxItems.map((it, i) => ({ it, i }));
  const gaps = idx.filter(x => x.it.gap > 0);
  const rest = idx.filter(x => !(x.it.gap > 0));
  const restShown = inboxShowAll ? rest : rest.slice(0, INBOX_LIST_FIRST);
  let html = back + note;
  if(gaps.length){
    html += `<div class="tlx-grp">تكمّل نواقص خطتك (${gaps.length})</div><div class="tlx-box">${gaps.map(x => inboxRowHtml(x.it, x.i)).join('')}</div>`;
  }
  if(rest.length){
    html += `<div class="tlx-grp is-calm">${gaps.length ? 'أعمال أخرى' : 'جاهزة للتوثيق'} (${rest.length})</div><div class="tlx-box">${restShown.map(x => inboxRowHtml(x.it, x.i)).join('')}`
      + (rest.length > restShown.length ? `<button type="button" class="tlx-more" onclick="inboxShowAll = true; renderInboxList();">عرض الكل (${rest.length})</button>` : '')
      + '</div>';
  }
  body.innerHTML = html + inboxHiddenHtml();
}

/* «الأعمال المخفية (n)»: مطوية افتراضيًا، وكل عمل بزر «إعادة» (الإخفاء لا يحذف شيئًا، فالإعادة آمنة) */
function inboxHiddenHtml(){
  if(!inboxHidden.length) return '';
  const head = `<button type="button" class="tlx-more ibx-hidden-toggle" aria-expanded="${inboxHiddenOpen}" onclick="inboxToggleHidden()">${inboxHiddenOpen ? 'طيّ الأعمال المخفية والمؤجّلة' : 'الأعمال المخفية والمؤجّلة'} (${inboxHidden.length})</button>`;
  if(!inboxHiddenOpen) return `<div class="ibx-hidden">${head}</div>`;
  const rows = inboxHidden.map((it, i) => `<div class="tlx-ind ibx-hidden-row">
      <span><b>${escapeHtml(it.title)}</b><small>${escapeHtml(it.sub)}${it.snoozeUntil ? ' · مؤجّل — يعود ' + escapeHtml(inboxDateText(it.snoozeUntil) || it.snoozeUntil) : ''}</small></span>
      <button type="button" class="tlx-chip" ${inboxBusy ? 'disabled' : ''} onclick="inboxRestoreHidden(${i})">إعادة</button></div>`).join('');
  return `<div class="ibx-hidden">${head}<div class="tlx-grp is-calm">أعمال أخفيتها أو أجّلتها — أعدها للقائمة متى شئت</div><div class="tlx-box">${rows}</div></div>`;
}

function inboxToggleHidden(){
  if(!inboxHidden.length || inboxSheet) return;
  inboxHiddenOpen = !inboxHiddenOpen;
  renderInboxList();
}

/* إعادة عمل مخفي: حذف سجل الإخفاء (باسم المعلم وبمفتاح العمل) ثم يرجع للقائمة بترتيبها */
async function inboxRestoreHidden(i){
  const it = inboxHidden[i];
  if(!it || inboxBusy || !currentUser) return;
  const uid = currentUser.id;
  const seq = inboxViewSeq;
  inboxBusy = true;
  renderInboxList();
  const { error } = await sb.from('classroom_attention_dismissals').delete()
    .eq('teacher_id', uid).in('rule_key', [INBOX_RULE_KEY, INBOX_SNOOZE_KEY]).eq('subject_key', it.key);
  inboxBusy = false;
  if(seq !== inboxViewSeq || !isInboxViewOpen() || !currentUser || currentUser.id !== uid) return;
  if(error){ showToast('تعذّرت الإعادة: ' + error.message, 'error'); renderInboxList(); return; }
  inboxHidden = inboxHidden.filter(x => x.key !== it.key);
  if(!inboxHidden.length) inboxHiddenOpen = false;
  inboxItems = sortInboxItems(inboxItems.concat([Object.assign({}, it, { snoozeUntil: undefined })]), key => inboxElementGap(key, myPlan, planShahidCounts));
  showToast('أُعيد العمل إلى القائمة', 'ok');
  renderInboxList();
}

/* ============ ورقة التوثيق السريع ============ */

/* يحمّل ما يلزم لمسودة البند ويبنيها بدوال المصادر القائمة. يرجع ورقة أو يرمي خطأ برسالة للمعلم */
async function inboxPrepareSheet(it){
  const uid = currentUser.id;
  const todayIso = localIsoDate();
  const sheet = { id: inboxNewId(), item: it, showNames: false, files: [] };
  if(it.type === 'lesson_plan'){
    const p = it.ref.plan;
    const tpl = p.template_name ? (SHAHID_TEMPLATES[p.element_key] || []).find(t => t.name === p.template_name) : null;
    const fl = buildPlanShahidFields(p, tpl, todayIso);
    /* نص النموذج الجاهز (أثر كمي/نوعي وتأمل) مثال لا بيانات: لا يُنسب للمعلم هنا (م1). يبقى بالنموذج الكامل كمثال يعدّله */
    fl.quant = ''; fl.qual = ''; fl.reflection = '';
    const sl = p.section_id ? await inboxSectionLabel(p.section_id) : '';
    sheet.draft = Object.assign({ elementKey: p.element_key, title: p.title, classLabel: sl,
      sourceNote: 'خطة سُجّلت في ' + String(p.created_at || p.planned_date || '').slice(0, 10) + ' لموعد ' + p.planned_date }, fl);
    sheet.card = evidenceCardPlan({ title: p.title, steps: fl.steps, date: p.planned_date, sectionLabel: sl });
  } else if(it.type === 'task'){
    const [tRes, rRes] = await Promise.all([
      sb.from('classroom_tasks').select('id, section_id, title, description, max_score, due_date, shahid_id').eq('teacher_id', uid).eq('id', it.ref.taskId).maybeSingle(),
      sb.from('classroom_task_students').select('student_id, score, group_no').eq('teacher_id', uid).eq('task_id', it.ref.taskId)
    ]);
    if(tRes.error || rRes.error) throw new Error('تعذّر تحميل المهمة');
    if(!tRes.data) throw new Error('المهمة غير موجودة — ربما حُذفت من جهاز آخر');
    if(tRes.data.shahid_id) throw new Error('هذه المهمة وُثّقت كشاهد من قبل');
    const rows = rRes.data || [];
    const graded = rows.filter(r => r.score !== null && r.score !== undefined).length;
    if(!graded) throw new Error('ارصد درجات المهمة أولًا — الشاهد يقوم على نتائجها');
    const sl = await inboxSectionLabel(tRes.data.section_id);
    sheet.draft = Object.assign(buildTaskShahidDraft({ task: tRes.data, rows, sectionLabel: sl, todayIso }),
      { sourceNote: `رُصدت درجات ${graded} من ${rows.length}` });
    sheet.card = evidenceCardTask({ title: tRes.data.title, max: tRes.data.max_score, rows, sectionLabel: sl });
  } else if(it.type === 'followup'){
    const q = sb.from('classroom_followups').select('*').eq('teacher_id', uid).eq('status', 'closed');
    const { data: fus, error } = it.ref.groupId ? await q.eq('group_id', it.ref.groupId) : await q.in('id', it.ref.followupIds);
    if(error || !(fus || []).length) throw new Error('تعذّر تحميل المتابعة');
    if(!it.ref.groupId && fus.some(x => x.shahid_id)) throw new Error('هذه المتابعة وُثّقت كشاهد من قبل');
    const [aRes, stRes] = await Promise.all([
      sb.from('classroom_followup_actions').select('action_type, note, action_date').eq('teacher_id', uid).in('followup_id', fus.map(x => x.id)).order('action_date', { ascending: true }),
      sb.from('classroom_students').select('id, full_name').eq('teacher_id', uid).in('id', fus.map(x => x.student_id))
    ]);
    if(aRes.error) throw new Error('تعذّر تحميل إجراءات المتابعة');
    const names = new Map(((stRes && stRes.data) || []).map(s => [s.id, s.full_name]));
    sheet.members = fus.map(x => ({ followup: x, studentName: names.get(x.student_id) || 'طالب' }));
    sheet.actions = aRes.data || [];
    sheet.sectionLabel = fus[0].section_id ? await inboxSectionLabel(fus[0].section_id) : '';
    inboxRebuildFollowupDraft(sheet);
    /* البطاقة بلا أسماء أبدًا، حتى لو اختار المعلم إظهارها في النص */
    sheet.card = evidenceCardFollowup({ members: sheet.members, reason: fus[0].reason_text, sectionLabel: sheet.sectionLabel });
  } else if(it.type === 'program_session'){
    const p = activityPrograms.find(x => x.id === it.ref.programId);
    if(!p) throw new Error('البرنامج غير موجود — ربما حُذف');
    sheet.draft = buildProgramSessionShahidDraft({ program: p, sessionNo: it.ref.sessionNo, sectionId: it.ref.sectionId,
      sectionLabel: it.ref.sectionLabel, weekStart: it.ref.weekStart, createdIso: it.ref.createdIso, todayIso });
    sheet.card = evidenceCardProgram({ name: p.name, total: p.total_sessions || (p.sessions || []).length, done: inboxProgramDoneCount(p, it.ref.sectionId || null),
      sessionNo: it.ref.sessionNo, sectionLabel: it.ref.sectionLabel });
  } else if(it.type === 'survey'){
    const [cRes, rRes, iRes, sRes] = await Promise.all([
      sb.from('survey_campaigns').select('id, title, audience, questions, min_results, created_at').eq('teacher_id', uid).eq('id', it.ref.campaignId).maybeSingle(),
      fetchAllRows((from, to) => sb.from('survey_responses').select('id, answers, created_on').eq('teacher_id', uid).eq('campaign_id', it.ref.campaignId).order('id', { ascending: true }).range(from, to)),
      fetchAllRows((from, to) => sb.from('survey_invites').select('id, sent_at, answered_on').eq('teacher_id', uid).eq('campaign_id', it.ref.campaignId).order('id', { ascending: true }).range(from, to)),
      sb.from('survey_campaign_sections').select('section_id').eq('teacher_id', uid).eq('campaign_id', it.ref.campaignId)
    ]);
    if(cRes.error || rRes.error || iRes.error) throw new Error('تعذّر تحميل الاستبانة');
    if(!cRes.data) throw new Error('الاستبانة غير موجودة — ربما حُذفت');
    const an = svAnalyze(rRes.data || [], cRes.data.questions);
    if(!an.ok || an.valid < svMinResults(cRes.data)) throw new Error('نتائج الاستبانة لم تكتمل بعد (الحد الأدنى من الردود الصالحة)');
    sheet.draft = buildSurveyShahidDraft({ campaign: cRes.data, analysis: an, sent: (iRes.data || []).filter(x => x.sent_at).length,
      sections: sRes.error ? 0 : (sRes.data || []).length, date: (rRes.data || []).map(x => x.created_on).filter(Boolean).sort().pop() || todayIso });
    sheet.card = evidenceCardSurvey({ title: cRes.data.title, analysis: an });
    sheet.report = { kind: 'survey', label: 'تقرير نتائج الاستبانة', campaign: cRes.data, analysis: an, counts: svCounts(iRes.data || []) };
  } else if(it.type === 'lessons_month'){
    const from = it.ref.month + '-01';
    const [y, m] = it.ref.month.split('-').map(Number);
    const to = localIsoDate(new Date(y, m, 1));
    const lRes = await fetchAllRows((a, b) => sb.from('classroom_lessons').select('id, section_id, lesson_date').eq('teacher_id', uid)
      .gte('lesson_date', from).lt('lesson_date', to).order('id', { ascending: true }).range(a, b));
    if(lRes.error) throw new Error('تعذّر تحميل الحصص');
    const labels = new Map();
    for(const id of new Set((lRes.data || []).map(l => l.section_id))) labels.set(id, await inboxSectionLabel(id));
    sheet.draft = buildLessonsMonthShahidDraft({ month: it.ref.month, lessons: lRes.data || [], sectionLabel: id => labels.get(id) || '' });
    sheet.card = evidenceCardLessons({ month: it.ref.month, lessons: lRes.data || [] });
  } else if(it.type === 'diagnosis_result'){
    const [cRes, scRes, iRes, isRes] = await Promise.all([
      sb.from('classroom_grade_columns').select('*').eq('teacher_id', uid).eq('id', it.ref.columnId).maybeSingle(),
      fetchAllRows((a, b) => sb.from('classroom_grade_scores').select('id, student_id, score').eq('teacher_id', uid).eq('column_id', it.ref.columnId).order('id', { ascending: true }).range(a, b)),
      sb.from('classroom_improvements').select('id, section_id, target, name, max_score, retake, column_id, created_at').eq('teacher_id', uid).eq('id', it.ref.improvementId).maybeSingle(),
      fetchAllRows((a, b) => sb.from('classroom_improvement_scores').select('id, student_id, score, updated_at').eq('teacher_id', uid).eq('improvement_id', it.ref.improvementId).order('id', { ascending: true }).range(a, b))
    ]);
    if(cRes.error || scRes.error || iRes.error || isRes.error) throw new Error('تعذّر تحميل الاختبار ونشاط التحسين');
    if(!cRes.data) throw new Error('الاختبار غير موجود — ربما حُذف');
    if(!iRes.data || iRes.data.column_id !== it.ref.columnId) throw new Error('نشاط التحسين غير موجود — ربما حُذف');
    const pass = Number((typeof gradeRulesNow === 'function' ? gradeRulesNow() : {}).pass) || 50;
    const stats = diagnosisResultStats({ column: cRes.data, rawScores: scRes.data || [], imp: iRes.data, impScores: isRes.data || [], pass });
    if(!stats.weak) throw new Error(`لم يكشف الاختبار طلابًا دون ${pass}% — لا تشخيص يُبنى عليه`);
    if(!stats.joined) throw new Error(`لم يُرصد في النشاط أحد ممن كانوا دون ${pass}%`);
    const sl = await inboxSectionLabel(cRes.data.section_id);
    const date = (isRes.data || []).map(x => String(x.updated_at || '').slice(0, 10)).filter(Boolean).sort().pop() || String(iRes.data.created_at || '').slice(0, 10) || todayIso;
    sheet.draft = buildDiagnosisResultShahidDraft({ column: cRes.data, imp: iRes.data, stats, pass, sectionLabel: sl, date });
    sheet.card = { title: 'من التشخيص إلى النتيجة: ' + cRes.data.name, sub: sl, kind: 'pairs', caption: 'قبل التدخّل ← بعده', items: [
      { label: `دون ${pass}%`, before: arabicCountPhrase(stats.weak, CRM_STUDENT_COUNT_FORMS), after: arabicCountPhrase(stats.stillWeak + stats.notJoined, CRM_STUDENT_COUNT_FORMS) },
      { label: 'متوسط المشاركين منهم', before: stats.joinedBeforeAvg + '%', after: stats.afterAvg + '%' },
      { label: `تجاوزوا ${pass}%`, before: '—', after: `${stats.passedAfter} من ${arabicCountPhrase(stats.joined, SHAHID_COUNT_FORMS.participants)}` }] };
  } else if(it.type === 'test_analysis' || it.type === 'rubric_test'){
    const [cRes, scRes] = await Promise.all([
      sb.from('classroom_grade_columns').select('*').eq('teacher_id', uid).eq('id', it.ref.columnId).maybeSingle(),
      fetchAllRows((a, b) => sb.from('classroom_grade_scores').select('id, student_id, score, updated_at').eq('teacher_id', uid).eq('column_id', it.ref.columnId).order('id', { ascending: true }).range(a, b))
    ]);
    if(cRes.error || scRes.error) throw new Error('تعذّر تحميل الاختبار');
    if(!cRes.data) throw new Error('الاختبار غير موجود — ربما حُذف');
    const scores = (scRes.data || []).filter(x => x.score !== null && x.score !== undefined);
    if(scores.length < INBOX_TEST_MIN) throw new Error(`يُحلَّل الاختبار بعد رصده لـ${INBOX_TEST_MIN} طلاب على الأقل`);
    const date = scores.map(x => String(x.updated_at || '').slice(0, 10)).filter(Boolean).sort().pop() || todayIso;
    const sl = await inboxSectionLabel(cRes.data.section_id);
    /* تقرير الشعبة لهذا البند: الطلاب بلا أسمائهم (دفاع إضافي فوق withNames: false — لا اسم يصل للتقرير أصلًا) */
    const stRes = await sb.from('classroom_students').select('id').eq('teacher_id', uid).eq('section_id', cRes.data.section_id);
    if(!stRes.error){
      const ids = new Set((stRes.data || []).map(x => x.id));
      scores.forEach(x => ids.add(x.student_id));
      sheet.report = { kind: 'section', label: 'تقرير الشعبة لهذا الاختبار', column: cRes.data, sectionLabel: sl,
        scores: scores.map(x => ({ column_id: cRes.data.id, student_id: x.student_id, score: x.score })),
        students: [...ids].map(id => ({ id, full_name: 'طالب', section_id: cRes.data.section_id })) };
    }
    if(it.type === 'test_analysis'){
      const rules = typeof gradeRulesNow === 'function' ? gradeRulesNow() : { pass: 50, top: 90 };
      sheet.draft = buildTestAnalysisShahidDraft({ column: cRes.data, scores: scores.map(x => x.score), rules, sectionLabel: sl, date });
      sheet.card = evidenceCardTest({ name: cRes.data.name, max: cRes.data.max_score, scores: scores.map(x => x.score), rules, sectionLabel: sl });
    } else {
      const [kRes, mRes] = await Promise.all([
        sb.from('classroom_rubric_criteria').select('id, name, points, position').eq('teacher_id', uid).eq('column_id', it.ref.columnId),
        fetchAllRows((a, b) => sb.from('classroom_rubric_marks').select('id, criterion_id, student_id, level').eq('teacher_id', uid).eq('column_id', it.ref.columnId).order('id', { ascending: true }).range(a, b))
      ]);
      if(kRes.error || mRes.error) throw new Error('تعذّر تحميل معايير الاختبار');
      if(!(kRes.data || []).length) throw new Error('لم تعد لهذا الاختبار معايير');
      sheet.draft = buildRubricTestShahidDraft({ column: cRes.data, criteria: kRes.data, marks: mRes.data || [], sectionLabel: sl, date });
      sheet.card = evidenceCardRubric({ name: cRes.data.name, criteria: kRes.data, marks: mRes.data || [], sectionLabel: sl });
    }
  }
  if(!sheet.draft) throw new Error('نوع عمل غير معروف');
  /* بطاقة الدليل تُرفق افتراضيًا (قرار المستخدم)، ويزيلها المعلم بنقرة */
  sheet.cardOn = !!sheet.card;
  /* صفحة التقرير الرسمي: باختيار المعلم (زر)، لا تلقائيًا */
  sheet.reportOn = false;
  /* الأثر الذي لاحظه يكتبه المعلم دائمًا: لا تعبئة مسبقة تُغني عن كتابته */
  sheet.qual = '';
  sheet.elementKey = sheet.draft.elementKey;
  return sheet;
}

function inboxRebuildFollowupDraft(sheet){
  const f0 = sheet.members[0].followup;
  const d = buildFollowupShahidDraft({ members: sheet.members, actions: sheet.actions, sectionLabel: sheet.sectionLabel,
    showNames: sheet.showNames, todayIso: localIsoDate() });
  const effort = typeof followupIsEffort === 'function' && followupIsEffort(sheet.members.map(m => m.followup));
  d.sourceNote = `متابعة فُتحت في ${shahidDateText(String(f0.created_at || '').slice(0, 10), 'short')} وأُغلقت ${effort ? 'دون تحسّن كامل' : 'بتحسّن'} في ${shahidDateText(String(f0.closed_at || '').slice(0, 10), 'short')}`;
  sheet.draft = d;
}

async function inboxSectionLabel(sectionId){
  if(!sectionId) return '';
  if(typeof crmSectionById === 'function' && crmSectionById(sectionId)) return crmSectionLabel(sectionId);
  const uid = currentUser.id;
  const { data: sec } = await sb.from('classroom_sections').select('id, name, grade_level_id').eq('teacher_id', uid).eq('id', sectionId).maybeSingle();
  if(!sec) return '';
  const { data: g } = sec.grade_level_id
    ? await sb.from('classroom_grade_levels').select('id, name').eq('teacher_id', uid).eq('id', sec.grade_level_id).maybeSingle()
    : { data: null };
  return inboxSectionLabelFrom([sec], g ? [g] : [], sectionId);
}

async function inboxOpen(i){
  const it = inboxItems[i];
  if(!it || inboxBusy) return;
  inboxBusy = true;
  const uid = currentUser.id;
  const seq = inboxViewSeq;
  const still = () => seq === inboxViewSeq && isInboxViewOpen() && !!currentUser && currentUser.id === uid;
  let sheet = null, failure = null;
  try{ sheet = await inboxPrepareSheet(it); } catch(e){ failure = e; }
  inboxBusy = false;
  if(!still()) return;
  if(failure){
    /* عمل لا تُفتح ورقته (حُذف مصدره، أو لم تعد بياناته كافية): يُعرض إخفاؤه كي لا يبقى عالقًا بالقائمة.
       خطأ التحضير وحده هنا — لا أخطاء الرسم */
    const hide = await showConfirm((failure.message || 'تعذّر تجهيز الشاهد') + '\n\nإخفاء هذا العمل من «أعمال تنتظر التوثيق»؟');
    if(hide && still()) await inboxDismissKey(it.key);
    return;
  }
  sheet.listScroll = typeof window.scrollY === 'number' ? window.scrollY : 0; /* للعودة لنفس الموضع بالقائمة */
  inboxSheet = sheet;
  inboxAutoAll = false;
  renderInboxSheet();
  if(typeof window.scrollTo === 'function') window.scrollTo({ top: 0, behavior: 'smooth' });
}

function inboxSyncInputs(){
  if(!inboxSheet) return;
  const q = document.getElementById('inboxQual');
  if(q) inboxSheet.qual = q.value;
  const el = document.getElementById('inboxElement');
  if(el) inboxSheet.elementKey = el.value;
}

function renderInboxSheet(){
  const body = document.getElementById('inboxBody');
  const s = inboxSheet;
  if(!body || !s) return;
  const d = s.draft;
  const isProg = s.item.type === 'program_session';
  const elements = typeof getElementsOrder === 'function' ? getElementsOrder() : [];
  const hasEl = elements.some(e => e.key === s.elementKey);
  const opts = `<option value=""${hasEl ? '' : ' selected'}>— اختر عنصر الأداء —</option>`
    + elements.map(e => `<option value="${escapeHtml(e.key)}"${e.key === s.elementKey ? ' selected' : ''}>${escapeHtml(e.label)}</option>`).join('');
  const has = v => typeof v === 'string' && v.trim() !== '';
  const steps = (d.steps || []).filter(Boolean);
  const autoRows = [
    has(d.description) ? { k: 'desc', html: `<div class="tlx-ans"><small>الوصف</small><span>${escapeHtml(d.description)}</span></div>` } : null,
    has(d.goal) ? { k: 'goal', html: `<div class="tlx-ans"><small>الهدف</small><span>${escapeHtml(d.goal)}</span></div>` } : null,
    steps.length ? { k: 'steps', html: `<div class="tlx-ans"><small>الخطوات</small><ol class="ibx-steps">${steps.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ol></div>` } : null,
    has(d.quant) ? { k: 'quant', html: `<div class="tlx-ans"><small>الأثر الكمي</small><span class="ibx-pre">${escapeHtml(d.quant)}</span></div>` } : null,
    has(d.reflection) ? { k: 'reflection', html: `<div class="tlx-ans"><small>التأمل</small><span>${escapeHtml(d.reflection)}</span></div>` } : null
  ].filter(Boolean);
  /* أول بند والأثر الكمي (أقوى دليل) ظاهران، والباقي بزر (DESIGN.md ق6: القوائم الطويلة تُختصر) */
  const autoShown = (inboxAutoAll ? autoRows : autoRows.filter((r, i) => i === 0 || r.k === 'quant')).map(r => r.html);
  const auto = autoShown.join('') + (autoRows.length > autoShown.length
    ? `<button type="button" class="tlx-more" onclick="inboxSyncInputs(); inboxAutoAll = true; renderInboxSheet();">عرض باقي ما عبّأه (${autoRows.length - autoShown.length})</button>` : '');
  const names = s.item.type === 'followup' ? `
    <div class="tlx-lbl">أسماء الطلاب في الشاهد <small>يطّلع عليه المقيّم والمسؤول</small></div>
    <div class="tlx-seg"><button type="button" class="${s.showNames ? '' : 'is-on'}" onclick="inboxSetNames(false)">بلا أسماء</button><button type="button" class="${s.showNames ? 'is-on' : ''}" onclick="inboxSetNames(true)">بالأسماء</button></div>` : '';
  const files = s.files.map((f, i) => `<span class="tlx-chip ibx-file">${escapeHtml(shortName(f.name, 22))}<button type="button" class="tlx-x" aria-label="إزالة" onclick="inboxRemoveFile(${i})">✕</button></span>`).join('');
  body.innerHTML = `
    <button type="button" class="tlx-crumb" onclick="inboxBackToList()">› أعمال تنتظر التوثيق</button>
    <div class="tlx-hero"><div class="tlx-hero-top"><div><b>${escapeHtml(d.title)}</b>
      <small>${escapeHtml(INBOX_TYPE_LABELS[s.item.type] || SHAHID_SOURCE_LABELS[s.item.type] || '')}${inboxDateText(d.date) ? ' · ' + escapeHtml(inboxDateText(d.date)) : ''}${d.classLabel ? ' · ' + escapeHtml(d.classLabel) : ''}</small></div></div></div>
    <div class="tlx-lbl">عنصر الأداء</div>
    <select id="inboxElement" class="tlx-inp" onchange="inboxSyncInputs()">${opts}</select>
    <div class="tlx-lbl">ما عبّأه التطبيق من بياناتك <small>تعدّله من «تعديل كامل»</small></div>
    <div class="tlx-box">${auto || '<div class="tlx-ans"><small>لا تفاصيل مسجّلة لهذا العمل — اكتب الأثر أدناه، أو أكمل الوصف من «تعديل كامل».</small></div>'}</div>
    ${names}
    <div class="tlx-lbl">الأثر الذي لاحظته <small>مطلوب — ما الذي تغيّر عند طلابك؟</small></div>
    <textarea id="inboxQual" class="tlx-inp" rows="3" maxlength="${INBOX_QUAL_MAX}" placeholder="${escapeHtml(INBOX_QUAL_HINTS[inboxHintKey(s.item)] || INBOX_QUAL_HINTS.lesson_plan)}" oninput="inboxSyncInputs()">${escapeHtml(s.qual || '')}</textarea>
    ${s.card ? `<div class="tlx-lbl">بطاقة الدليل <small>${s.cardOn ? 'تُرفق أول صورة في الشاهد' : 'لن تُرفق'}</small></div>
    ${s.cardOn ? `<div class="ibx-card-prev" aria-label="معاينة بطاقة الدليل"><div class="ibx-card-zoom">${buildEvidenceCardHtml(s.card)}</div></div>` : ''}
    <button type="button" class="tlx-chip${s.cardOn ? ' is-on' : ''}" ${inboxBusy ? 'disabled' : ''} onclick="inboxToggleCard()">${s.cardOn ? '✓ بطاقة الدليل — تُرفق (اضغط للإزالة)' : 'أرفق بطاقة الدليل'}</button>` : ''}
    ${s.report ? `<div class="tlx-lbl">صفحة التقرير الرسمي <small>${s.report.kind === 'survey' ? 'بلا التعليقات الحرة' : 'بلا أسماء طلاب'}</small></div>
    <button type="button" class="tlx-chip${s.reportOn ? ' is-on' : ''}" ${inboxBusy ? 'disabled' : ''} onclick="inboxToggleReport()">${s.reportOn ? '✓ ' + escapeHtml(s.report.label) + ' — تُرفق' : 'أرفق ' + escapeHtml(s.report.label)}</button>` : ''}
    <div class="tlx-lbl">صور أخرى أو مستند <small>اختياري — حتى ${INBOX_MAX_FILES}</small></div>
    ${INBOX_PHOTO_TIPS[inboxHintKey(s.item)] ? `<p class="ibx-tip">${escapeHtml(INBOX_PHOTO_TIPS[inboxHintKey(s.item)])}</p>` : ''}
    <div class="tlx-chips">${files}${s.files.length < INBOX_MAX_FILES && !inboxBusy
      ? `<label class="tlx-chip ibx-add">تصوير<input type="file" accept="image/*" capture="environment" hidden onchange="inboxAddFiles(this)"></label>`
      + `<label class="tlx-chip ibx-add">＋ إرفاق<input type="file" accept="image/*,application/pdf" multiple hidden onchange="inboxAddFiles(this)"></label>` : ''}</div>
    <div class="tlx-sec">خيارات أخرى</div>
    <div class="tlx-box">
      <button type="button" id="inboxFullBtn" class="tlx-mi" onclick="inboxOpenFullForm()"><i><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg></i><span>تعديل كامل في نموذج الشاهد</span></button>
      ${isProg ? `<button type="button" id="inboxLinkBtn" class="tlx-mi" onclick="inboxLinkExisting()"><i><svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg></i><span>وثّقتها سابقًا — اربطها بشاهد موجود</span></button>` : ''}
      <button type="button" id="inboxLaterBtn" class="tlx-mi" onclick="inboxSnooze()"><i><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg></i><span>ذكّرني بعد أسبوع</span></button>
      <button type="button" id="inboxHideBtn" class="tlx-mi" onclick="inboxDismiss()"><i><svg viewBox="0 0 24 24"><path d="M3 12s3.5-6 9-6c2 0 3.7.8 5 1.8M21 12s-3.5 6-9 6c-2 0-3.7-.8-5-1.8M4 4l16 16"/></svg></i><span>${isProg ? 'لم أنفّذها — أخفِها من القائمة' : 'ليس عملًا يُوثَّق — أخفِه من القائمة'}</span></button>
    </div>
    <div class="tlx-cta"><button type="button" id="inboxSaveBtn" class="tlx-btn is-navy" onclick="inboxSave()">${isProg ? 'نفّذتها — احفظ الشاهد' : 'حفظ الشاهد'}</button></div>`;
}

/* مثال خانة الأثر لكل نوع عمل، بصيغة سؤال يقود لأثر حقيقي على الطلاب (لا وصف النشاط) */
const INBOX_QUAL_HINTS = {
  lesson_plan: 'مثال: كيف استجاب الطلاب للدرس؟ ماذا أتقنوا، وأين تعثّروا؟',
  program_session: 'مثال: ماذا أنتج الطلاب في الحصة؟ وما الذي لاحظته على مشاركتهم؟',
  task: 'مثال: ماذا فعلت مع من لم يُتقن المهمة؟ وما الذي تحسّن بعدها؟',
  followup: 'مثال: ما الذي تغيّر في سلوك الطالب أو أدائه بعد المتابعة؟',
  survey: 'مثال: ما الذي غيّرته أو ستغيّره بعد نتائج الاستبانة؟',
  lessons_month: 'مثال: كيف ساعدك الرصد المنتظم في متابعة طلابك؟',
  test_analysis: 'مثال: ماذا فعلت مع الضعاف بعد الاختبار؟ وهل تحسّنوا؟',
  rubric_test: 'مثال: ما المعيار الأضعف، وكيف عالجته مع الطلاب؟',
  followup_effort: 'مثال: كيف تجاوب وليّ الأمر أو الطالب؟ وما خطوتك التالية معه؟',
  diagnosis_result: 'مثال: ماذا لاحظت على الطلاب بعد النشاط؟ ومن يحتاج متابعة بعد؟'
};
/* مفتاح الأمثلة والتلميحات: «جهد متابعة» نوعه followup لكن له أمثلته */
function inboxHintKey(item){
  return item && item.type === 'followup' && item.ref && item.ref.effort ? 'followup_effort' : (item && item.type);
}
const INBOX_SHAHID_FORMS = { one: 'شاهد واحد', two: 'شاهدان', few: '{n} شواهد', many: '{n} شاهدًا' };

/* ما يمكن تصويره بلا وجوه طلاب، لكل نوع عمل (مقترح 4) */
const INBOX_PHOTO_TIPS = {
  lesson_plan: 'تصوّر بلا وجوه: السبورة، أو ورقة العمل، أو نشاطًا كتابيًا.',
  program_session: 'تصوّر بلا وجوه: منتجات الطلاب، أو مطوية البرنامج، أو مكان النشاط.',
  task: 'تصوّر بلا وجوه: منتج المهمة، أو ورقة طالب بلا اسم.',
  followup: 'تصوّر بلا أسماء: خطة المتابعة، أو ورقة التواصل مع ولي الأمر.',
  survey: 'تصوّر: شاشة النتائج، أو رسالة الإرسال.',
  lessons_month: 'تصوّر: ورقة الرصد، أو جدول الحصص.',
  test_analysis: 'تصوّر: نموذج الاختبار، أو أوراق مصحّحة بلا أسماء.',
  rubric_test: 'تصوّر: ورقة سلّم التقدير المطبوعة، أو ورقة طالب بلا اسم.',
  followup_effort: 'تصوّر بلا أسماء: سجل التواصل مع وليّ الأمر، أو نموذج الإحالة.',
  diagnosis_result: 'تصوّر بلا أسماء: ورقة النشاط العلاجي، أو كشف المقارنة.'
};

function inboxToggleReport(){
  if(!inboxSheet || !inboxSheet.report || inboxBusy) return;
  inboxSyncInputs();
  inboxSheet.reportOn = !inboxSheet.reportOn;
  renderInboxSheet();
}

function inboxToggleCard(){
  if(!inboxSheet || !inboxSheet.card || inboxBusy) return;
  inboxSyncInputs();
  inboxSheet.cardOn = !inboxSheet.cardOn;
  renderInboxSheet();
}

/* العودة لموضع المعلم بالقائمة (لا لأعلاها) */
function inboxRestoreListScroll(pos){
  if(typeof pos === 'number' && pos > 0 && typeof window.scrollTo === 'function') window.scrollTo({ top: pos, behavior: 'auto' });
}

/* بعد حفظ شاهد: يُرفع العمل من القائمة محليًا (بلا إعادة تحميل كاملة)، وينقص «ينقصه» لعنصره بواحد،
   والمعلم يعود لنفس موضعه ليكمل التوثيق */
function inboxAfterSaved(s, elementKey){
  inboxItems = inboxItems.filter(x => x.key !== s.item.key)
    .map(x => (x.gap > 0 && x.elementKey === elementKey) ? Object.assign({}, x, { gap: x.gap - 1 }) : x);
  inboxSheet = null;
  renderInboxList();
  inboxRestoreListScroll(s.listScroll);
}

function inboxBackToList(){
  if(inboxBusy) return;
  const pos = inboxSheet && inboxSheet.listScroll;
  inboxSheet = null;
  renderInboxList();
  inboxRestoreListScroll(pos);
}

function inboxSetNames(on){
  if(!inboxSheet || inboxSheet.item.type !== 'followup' || inboxBusy) return;
  inboxSyncInputs();
  inboxSheet.showNames = !!on;
  inboxRebuildFollowupDraft(inboxSheet);
  renderInboxSheet();
}

function inboxAddFiles(input){
  if(!inboxSheet || inboxBusy){ if(input) input.value = ''; return; }
  inboxSyncInputs();
  const picked = Array.from(input.files || []);
  input.value = '';
  for(const f of picked){
    if(inboxSheet.files.length >= INBOX_MAX_FILES) break;
    if(!(f.type.startsWith('image/') || f.type === 'application/pdf')){ showToast('الصور وملفات PDF فقط هنا', 'error'); continue; }
    if(f.size > MAX_UPLOAD_MB * 1024 * 1024){ showToast(`حجم الملف كبير جدًا (الحد ${MAX_UPLOAD_MB} ميجابايت).`, 'error'); continue; }
    inboxSheet.files.push(f);
  }
  renderInboxSheet();
}

function inboxRemoveFile(i){
  if(!inboxSheet || inboxBusy) return;
  inboxSyncInputs();
  inboxSheet.files.splice(i, 1);
  renderInboxSheet();
}

/* «وثّقتها سابقًا»: نافذة الربط بشاهد قائم (app-54)، ثم تُحدَّث القائمة */
function inboxLinkExisting(){
  const s = inboxSheet;
  if(!s || inboxBusy || s.item.type !== 'program_session') return;
  const r = s.item.ref;
  openLinkShahidPicker({ programId: r.programId, sessionNo: r.sessionNo, sectionId: r.sectionId || null, sectionLabel: r.sectionLabel || '',
    onDone: () => { if(isInboxViewOpen() && inboxSheet === s) return showInbox(); } });
}

function inboxSetButtons(disabled){
  ['inboxSaveBtn', 'inboxFullBtn', 'inboxHideBtn', 'inboxLaterBtn', 'inboxLinkBtn'].forEach(id => { const b = document.getElementById(id); if(b) b.disabled = disabled; });
}

/* هل ما زال العمل بانتظار التوثيق؟ قراءة أحدث حالة من القاعدة قبل الحفظ مباشرة
   (CLAUDE.md §4): ربما وثّقه المعلم من تبويب/جهاز آخر أثناء فتح الورقة — فلا شاهد مكرر. */
async function inboxStillPending(item){
  const uid = currentUser.id;
  if(item.type === 'lesson_plan'){
    const { data, error } = await sb.from('lesson_plans').select('status, shahid_id').eq('user_id', uid).eq('id', item.ref.plan.id).maybeSingle();
    if(error) throw error;
    return !!data && data.status === 'planned' && !data.shahid_id;
  }
  if(item.type === 'task'){
    const { data, error } = await sb.from('classroom_tasks').select('shahid_id').eq('teacher_id', uid).eq('id', item.ref.taskId).maybeSingle();
    if(error) throw error;
    return !!data && !data.shahid_id;
  }
  if(item.type === 'followup'){
    const { data, error } = await sb.from('classroom_followups').select('id, shahid_id').eq('teacher_id', uid).in('id', item.ref.followupIds);
    if(error) throw error;
    return (data || []).length > 0 && (data || []).every(x => !x.shahid_id);
  }
  if(item.type === 'program_session'){
    const { data, error } = await sb.from('activity_programs').select('sessions').eq('user_id', uid).eq('id', item.ref.programId).maybeSingle();
    if(error) throw error;
    const ses = data && (data.sessions || []).find(x => x.session_no === item.ref.sessionNo);
    if(!ses) return false;
    return item.ref.sectionId
      ? !(ses.section_status && ses.section_status[item.ref.sectionId] && ses.section_status[item.ref.sectionId].done)
      : !ses.done;
  }
  if(INBOX_REF_TYPES.includes(item.type)){
    const { data, error } = await sb.from('shawahid').select('id').eq('user_id', uid).eq('source_ref', item.key).limit(1);
    if(error) throw error;
    return !(data || []).length;
  }
  return false;
}

/* بعد الإدراج: نفس دوال الربط التي يستعملها نموذج الشاهد (app-09) */
async function inboxLinkSource(item, shahidId){
  if(item.type === 'lesson_plan') await markLessonPlanDone(item.ref.plan.id, shahidId);
  else if(item.type === 'task') await linkTaskToShahid(item.ref.taskId, shahidId);
  else if(item.type === 'followup'){
    const ids = (inboxSheet && inboxSheet.item === item && inboxSheet.members) ? inboxSheet.members.map(m => m.followup.id) : item.ref.followupIds;
    await linkFollowupsToShahid(ids, shahidId);
  } else if(item.type === 'program_session') await markProgramSessionDone(item.ref.programId, item.ref.sessionNo, shahidId, undefined, item.ref.sectionId || undefined);
}

async function inboxSave(){
  const s = inboxSheet;
  if(!s || inboxBusy) return;
  inboxSyncInputs();
  if(!currentUser){ showToast('يجب تسجيل الدخول أولًا', 'error'); return; }
  if(!navigator.onLine){ showToast('لا يوجد اتصال بالإنترنت', 'error'); return; }
  const el = (getElementsOrder() || []).find(e => e.key === s.elementKey);
  if(!el){ showToast('اختر عنصر الأداء أولًا', 'error'); return; }
  if(!String(s.qual || '').trim()){ showToast('اكتب الأثر الذي لاحظته (سطر يكفي)', 'error'); const q = document.getElementById('inboxQual'); if(q) q.focus(); return; }
  const uid = currentUser.id;
  /* التعطيل قبل أي await (CLAUDE.md §6) */
  inboxBusy = true;
  inboxSetButtons(true);
  const uploaded = [];
  /* نتيجة الإدراج مجهولة (ضاع الرد وتعذّر التحقق): ربما حُفظ الصف بهذه الصور — لا نحذفها.
     صورة يتيمة بالتخزين أهون من شاهد محفوظ بصور معطوبة؛ وإعادة المحاولة تكمل على الصف الموجود */
  let outcomeUnknown = false;
  const cleanup = () => { if(uploaded.length && !outcomeUnknown) sb.storage.from('shawahid-photos').remove(uploaded.splice(0)).catch(() => {}); };
  try{
    if(!(await inboxStillPending(s.item))){
      showToast('هذا العمل وُثّق من قبل (ربما من جهاز آخر) — لا شاهد مكرر', 'ok');
      if(isInboxViewOpen() && inboxSheet === s && currentUser && currentUser.id === uid){ inboxBusy = false; await showInbox(); }
      return;
    }
    const files = await Promise.all(s.files.map(compressImage));
    /* بطاقة الدليل أول صورة؛ فشل رسمها لا يمنع حفظ الشاهد */
    /* صفحة التقرير بعد البطاقة؛ فشل رسمها لا يمنع الحفظ */
    if(s.report && s.reportOn){
      try{ files.unshift(await renderInboxReportFile(s.report)); }
      catch(e){ showToast('تعذّر تجهيز صفحة التقرير — يُحفظ الشاهد بدونها', 'error'); }
    }
    if(s.card && s.cardOn){
      try{ files.unshift(await renderEvidenceCardFile(s.card)); }
      catch(e){ showToast('تعذّر رسم بطاقة الدليل — يُحفظ الشاهد بدونها', 'error'); }
    }
    /* allSettled لا all: ننتظر كل الرفعات قبل أي تنظيف — وإلا رفعٌ ينتهي بعد فشل غيره يبقى يتيمًا */
    const ups = await Promise.allSettled(files.map(async (file) => {
      const rawExt = (file.name.split('.').pop() || 'jpg').toLowerCase();
      const ext = /^[a-z0-9]{1,5}$/.test(rawExt) ? rawExt : 'jpg';
      const path = `${uid}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
      const { error: upErr } = await sb.storage.from('shawahid-photos').upload(path, file);
      if(upErr) throw upErr;
      uploaded.push(path);
      return sb.storage.from('shawahid-photos').getPublicUrl(path).data.publicUrl;
    }));
    const upFail = ups.find(r => r.status === 'rejected');
    if(upFail) throw upFail.reason;
    const urls = ups.map(r => r.value);
    /* هدف واحد للعنصر = يُربط تلقائيًا (نفس سلوك نموذج الشاهد: updateExample بـapp-09) */
    const goals = ((typeof myPlanGoals !== 'undefined' && myPlanGoals[el.key]) || []).filter(g => g.id);
    const meta = (currentUser && currentUser.user_metadata) || {};
    const record = buildInboxShahidRecord({
      id: s.id, userId: uid, email: currentUser.email, teacherName: meta.full_name || '',
      school: getProfileSchool(), subject: getProfileSubject(),
      draft: s.draft, qual: s.qual, elementKey: el.key, elementLabel: el.label,
      goalId: goals.length === 1 ? goals[0].id : null, photoUrls: urls, sourceType: inboxStampType(s.item.type),
      sourceRef: inboxSourceRef(s.item.key),
      program: s.item.type === 'program_session' ? s.item.ref : null
    });
    let { data: inserted, error } = await insertShahidWithSource(record);
    if(error && !error.code){
      /* خطأ شبكة لا خطأ قاعدة: ربما حُفظ الصف وضاع الرد — نتحقق قبل حذف الصور المرفوعة */
      let maybe = null, maybeErr = null;
      try{ ({ data: maybe, error: maybeErr } = await sb.from('shawahid').select('*').eq('id', s.id).eq('user_id', uid).maybeSingle()); }
      catch(e){ maybeErr = e; }
      if(maybe){ inserted = maybe; error = null; }
      else if(maybeErr) outcomeUnknown = true;
    }
    if(error && error.code === '23505'){
      /* حُفظ من قبل (نقرة/تبويب آخر): لا شاهد مكرر — نكمل الربط على الموجود */
      cleanup();
      const { data: existing } = await sb.from('shawahid').select('*').eq('id', s.id).eq('user_id', uid).maybeSingle();
      if(!existing){
        /* تعارض على المرجع (source_ref) لا على المعرّف: العمل وُثّق بشاهد آخر — لا تكرار */
        if(record.source_ref){
          showToast('هذا العمل وُثّق من قبل (ربما من جهاز آخر) — لا شاهد مكرر', 'ok');
          if(isInboxViewOpen() && inboxSheet === s && currentUser && currentUser.id === uid){ inboxBusy = false; await showInbox(); }
          return;
        }
        throw error;
      }
      inserted = existing;
      error = null;
    }
    if(error) throw error;
    uploaded.length = 0; /* الصور صارت للشاهد المحفوظ: لا تُحذف لو فشل ما بعده */
    await inboxLinkSource(s.item, inserted.id);
    if(currentUser && currentUser.id === uid){
      if(typeof myRecords !== 'undefined' && Array.isArray(myRecords) && myRecords.length && !myRecords.some(r => String(r.id) === String(inserted.id))) myRecords.unshift(inserted);
      if(typeof loadPlan === 'function') loadPlan();
    }
    showToast('تم حفظ الشاهد ✓' + (inserted.ref_number ? ' — ' + inserted.ref_number : ''), 'ok');
    /* لو بقي على الشاشة نفسها: نعود للقائمة في نفس الموضع، بلا العمل المحفوظ */
    if(isInboxViewOpen() && inboxSheet === s && currentUser && currentUser.id === uid){
      inboxBusy = false;
      inboxAfterSaved(s, el.key);
    }
  } catch(err){
    cleanup();
    showToast('تعذّر الحفظ: ' + (err.message || err), 'error');
    if(inboxSheet === s) inboxSetButtons(false);
  } finally {
    inboxBusy = false;
  }
}

/* «تعديل كامل»: نفس مسارات التوثيق القائمة لكل مصدر (النموذج الكامل)، مع ما كتبه المعلم */
async function inboxOpenFullForm(){
  const s = inboxSheet;
  if(!s || inboxBusy) return;
  inboxSyncInputs();
  const it = s.item;
  /* التنبيه قبل الانتقال لا بعده: الصور وبطاقة الدليل وصفحة التقرير لا تنتقل للنموذج الكامل */
  if(s.files.length || (s.card && s.cardOn) || (s.report && s.reportOn)){
    inboxBusy = true;
    inboxSetButtons(true);
    let ok = false;
    try{ ok = await showConfirm('الصور وبطاقة الدليل وصفحة التقرير لا تنتقل للنموذج الكامل، وستحتاج إرفاق صورك فيه من جديد. متابعة إلى «تعديل كامل»؟'); }
    finally { inboxBusy = false; if(inboxSheet === s) inboxSetButtons(false); }
    if(!ok || inboxSheet !== s || !isInboxViewOpen()) return;
  }
  inboxBusy = true;
  inboxSetButtons(true);
  try{
    if(it.type === 'lesson_plan'){
      if(!crmLessonPlans.some(p => p.id === it.ref.plan.id)) crmLessonPlans.push(it.ref.plan);
      documentLessonPlan(it.ref.plan.id);
    } else if(it.type === 'task'){
      await openShahidDraftFromTask(it.ref.taskId);
    } else if(it.type === 'followup'){
      await openShahidDraftFromFollowups(it.ref.followupIds, it.ref.groupId, s.showNames === true);
    } else if(INBOX_REF_TYPES.includes(it.type)){
      /* مصادر المرحلة الثانية: النموذج المعتاد معبّأً، ومرجع المصدر يُحفظ معه (saveShahid يقرأ inboxRefContext) */
      const d = s.draft;
      startNewShahid();
      inboxRefContext = { sourceType: inboxStampType(it.type), sourceRef: it.key, sourceNote: d.sourceNote || '' };
      document.getElementById('mLesson').value = d.title || '';
      document.getElementById('mClass').value = d.classLabel || '';
      document.getElementById('mDate').value = d.date || '';
      if(d.elementKey && getElementsOrder().some(e => e.key === d.elementKey)){ elementSelect.value = d.elementKey; updateExample(); }
      fillShahidFields({ description: d.description, goal: d.goal, steps: d.steps, quant: d.quant, qual: d.qual, reflection: d.reflection });
      formDirty = true;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if(it.type === 'program_session'){
      if(it.ref.sectionId){
        if(!programDetailSections.some(x => x.id === it.ref.sectionId)) programDetailSections = [{ id: it.ref.sectionId, label: it.ref.sectionLabel || '' }];
        await documentProgramSessionForSection(it.ref.programId, it.ref.sessionNo, it.ref.sectionId);
      } else {
        documentProgramSession(it.ref.programId, it.ref.sessionNo);
      }
    }
    /* لو فُتح النموذج: نحمل ما اختاره المعلم وكتبه */
    const form = document.getElementById('formView');
    if(form && form.style.display === 'block'){
      if(s.elementKey && s.elementKey !== elementSelect.value && getElementsOrder().some(e => e.key === s.elementKey)){
        elementSelect.value = s.elementKey;
        updateExample();
      }
      if(String(s.qual || '').trim()) qualBox.value = s.qual;
      if(it.type === 'program_session' && !descBox.value.trim()){
        descBox.value = s.draft.description || '';
        quantBox.value = s.draft.quant || '';
      }
      /* المصادر الأولى: مرجع العمل يرافق النموذج (saveShahid) كما في الورقة — لا شاهد مكرر من تبويب آخر.
         (دوال فتح النموذج تبدأ بـstartNewShahid الذي يصفّر المرجع، فيُضبط بعدها) */
      if(!INBOX_REF_TYPES.includes(it.type) && inboxSourceRef(it.key)){
        inboxRefContext = { sourceType: it.type, sourceRef: inboxSourceRef(it.key), sourceNote: (s.draft && s.draft.sourceNote) || '' };
      }
      inboxSheet = null;
    }
  } catch(e){
    showToast('تعذّر فتح النموذج: ' + (e.message || ''), 'error');
  } finally {
    inboxBusy = false;
    if(inboxSheet === s) inboxSetButtons(false);
  }
}

/* يحفظ الإخفاء بجدول التجاهل باسم المعلم؛ true عند النجاح */
async function inboxDismissKey(key, later){
  if(inboxBusy || !currentUser) return false;
  inboxBusy = true;
  inboxSetButtons(true);
  const uid = currentUser.id;
  const sheet = inboxSheet;
  const { error } = await sb.from('classroom_attention_dismissals').upsert(
    { teacher_id: uid, rule_key: later ? INBOX_SNOOZE_KEY : INBOX_RULE_KEY, subject_key: key, dismissed_at: new Date().toISOString() },
    { onConflict: 'teacher_id,rule_key,subject_key' });
  inboxBusy = false;
  if(error){ showToast((later ? 'تعذّر التأجيل: ' : 'تعذّر الإخفاء: ') + error.message, 'error'); if(inboxSheet === sheet) inboxSetButtons(false); return false; }
  const until = later ? addDaysIso(localIsoDate(), INBOX_SNOOZE_DAYS) : null;
  showToast(later ? 'أُجّل — يعود للقائمة ' + (inboxDateText(until) || 'بعد أسبوع') : 'أُخفي من القائمة', 'ok');
  if(isInboxViewOpen() && inboxSheet === sheet && currentUser && currentUser.id === uid){
    const moved = inboxItems.find(x => x.key === key);
    inboxItems = inboxItems.filter(x => x.key !== key);
    if(moved && !inboxHidden.some(x => x.key === key)) inboxHidden = [Object.assign({}, moved, until ? { snoozeUntil: until } : {})].concat(inboxHidden);
    const pos = sheet && sheet.listScroll;
    inboxSheet = null;
    renderInboxList();
    inboxRestoreListScroll(pos);
  }
  return true;
}

/* «ذكّرني بعد أسبوع»: لا تأكيد — قابل للتراجع بزر «إعادة» */
async function inboxSnooze(){
  const s = inboxSheet;
  if(!s || inboxBusy) return;
  await inboxDismissKey(s.item.key, true);
}

async function inboxDismiss(){
  const s = inboxSheet;
  if(!s || inboxBusy) return;
  const ok = await showConfirm('إخفاء هذا العمل من «أعمال تنتظر التوثيق»؟ لا يُحذف شيء من بياناتك.');
  if(!ok || inboxSheet !== s) return;
  await inboxDismissKey(s.item.key);
}
