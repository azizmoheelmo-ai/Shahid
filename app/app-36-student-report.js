/* ============================================================
   تقرير الطالب الفردي — نسختان بهوية وزارة التعليم (انظر REPORTS.md §4.0)
   ------------------------------------------------------------
   - «الدرجات»: أرقام ومستويات (متفوق · جيد · يحتاج تحسين) فقط.
   - «التحليلي»: كل ما يخص الطالب (حضور، مخالفات، متابعات، حالات أكاديمية، مهام، إيجابيات) + تشخيص
     على مستويين (تحصيلي · تعلّمي) + توصيات. كل قسم يظهر فقط إن وُجدت بياناته، بلا اختصار ولا حدّ للصفحات.
   - لا حكم دون دليل، ولا توصية دون تشخيص، ولا يُنسب للمعلم إجراء غير مسجَّل. ما لم يُرصد لا يُحسب.
   - ملاحظات المعلم الخاصة لا تدخل التقرير أبدًا.
   - الاستعلامات كلها بفلترة teacher_id صريحة، وكل نص من المستخدم/القاعدة يمرّ عبر escapeHtml.
   - الطباعة عبر gradeReportRun/gradeReportPrint (app-34): نص حقيقي، ترويسة/تذييل @page.
   ============================================================ */

const SR_MIN_TAHSILI = 2;       /* بنود تحصيلية مرصودة على الأقل للحكم على التحصيل */
const SR_MIN_HOMEWORK = 3;      /* واجبات محسوبة على الأقل للحكم على الإنجاز */
const SR_MIN_LESSONS = 3;       /* حصص منعقدة للشعبة على الأقل للحكم على المشاركة والالتزام */
const SR_MIN_OVERALL = 2;       /* بنود مرصودة على الأقل للحكم على المستوى العام */
const SR_PROGRESS_DELTA = 10;   /* نقاط مئوية فأكثر ليُسمّى تحسّنًا أو تراجعًا */
const SR_SEVERE_DEFAULT = 30;
const SR_NEAR_CLASS = 10;       /* فارق عن متوسط الشعبة */
const SR_DOMAIN_LABELS = { tahsili: 'تحصيلي', taalumi: 'تعلّمي' };
const SR_STAGE_LABELS = { warning_1: 'إنذار أول', warning_2: 'إنذار ثانٍ', referred: 'تحويل' };
const SR_ACASE_LABELS = { plan_active: 'خطة علاجية جارية', referred: 'محال للموجه' };
const SR_FOLLOWUP_OUTCOMES = { improved: 'تحسّن', partial: 'تحسّن جزئي', not_improved: 'لم يتحسّن' };
const SR_TO_LABELS = { guardian: 'ولي الأمر', counselor: 'الموجه الطلابي', vice: 'وكيل شؤون الطلاب', staff: 'وكيل شؤون المعلمين' };

/* ============ دوال صرفة: المستوى والتصنيف ============ */

function srLevel(pct, rules){
  if(pct === null || pct === undefined || Number.isNaN(Number(pct))) return null;
  const r = rules || { pass: 50, top: 90 };
  return pct < r.pass ? { key: 'w', label: 'يحتاج تحسين' } : pct >= r.top ? { key: 'm', label: 'متفوق' } : { key: 'j', label: 'جيد' };
}

function srPct(score, max){
  return score === null || score === undefined || !(Number(max) > 0) ? null : 100 * Number(score) / Number(max);
}

const srRound = n => Math.round(n);

/* عتبة التعثر الشديد: إعداد المعلم (app-31) وإلا 30%؛ لا تزيد عن حدّ الضعف */
function srSevereOf(rules){
  const v = Number(rules && rules.severe);
  const s = Number.isFinite(v) && v > 0 ? v : SR_SEVERE_DEFAULT;
  return rules && Number(rules.pass) ? Math.min(s, Number(rules.pass)) : s;
}

/* تصنيف المكوّن تلقائيًا بنوعه: tahsili | taalumi | null (غير مصنَّف فلا يُحكم عليه).
   toolTypeOf(toolId) = 'counter' | 'status' | 'score' | null */
function srDomainOf(c, toolTypeOf){
  if(!c) return null;
  if(c.category === 'tests') return 'tahsili';
  if(c.tool_id){
    const t = toolTypeOf ? toolTypeOf(c.tool_id) : null;
    return t === 'score' ? 'tahsili' : (t === 'status' || t === 'counter') ? 'taalumi' : null;
  }
  if(c.kind === 'task') return 'tahsili';
  if(c.kind === 'homework' || c.kind === 'participation') return 'taalumi';
  return null;
}

/* متوسط الشعبة لفترة مكوّن (نسبة من درجته الكاملة): من breakdown الكشف المحمَّل (Map مكوّن ← Map طالب ← {p1,p2,p3})،
   ومن لم تُرصد له الفترة لا يُحسب. null إن لم يوجد أحد */
function srPeriodClassPct(breakdown, compId, k, max){
  const m = breakdown && breakdown.get(compId);
  if(!m || !(Number(max) > 0)) return null;
  const vals = [];
  m.forEach(v => {
    const x = v ? v['p' + k] : null;
    if(x !== null && x !== undefined && Number.isFinite(Number(x))) vals.push(Number(x));
  });
  return vals.length ? 100 * vals.reduce((a, b) => a + b, 0) / vals.length / Number(max) : null;
}

/* ============ دوال صرفة: صفوف البنود (والفترات) ============
   items: [{ id, name, max, score, kind, tool_id, category }]
   breakdown: Map(columnId → Map(studentId → {p1,p2,p3})) أو null
   cfgOf(item) → إعداد الفترات { n, starts, ended? } ؛ classPctOf(id) → متوسط الشعبة % أو null
   الناتج: { rows, missing } — البند غير المرصود للطالب لا يظهر في الجدول، وmissing للفحص فقط: لا يُعرض ولا يُسمّى بالتقرير (م9) */
function srBuildRows(items, studentId, breakdown, cfgOf, classPctOf, toolTypeOf){
  const rows = [], missing = [];
  (items || []).forEach(x => {
    if(x.score === null || x.score === undefined){ missing.push(x.name); return; }
    const domain = srDomainOf(x, toolTypeOf);
    const base = { id: x.id, name: x.name, max: Number(x.max), domain, category: x.category, kind: x.kind || 'manual', tool_id: x.tool_id || null, measures: x.measures || null };
    const cfg = x.category === 'performance' && cfgOf ? cfgOf(x) : null;
    const bd = cfg && cfg.n > 1 && breakdown && breakdown.get(x.id) ? breakdown.get(x.id).get(studentId) : null;
    const periodRows = [];
    if(bd){
      const counted = countedPeriodsOf(cfg);
      for(let k = 1; k <= cfg.n; k++){
        const sc = bd['p' + k];
        if(sc === null || sc === undefined) continue;
        if(counted !== null && k > counted) continue; /* فترة لم تبدأ/لم تنتهِ: لا أثر لها فلا تُعرض ولا يُشار إليها (م9) */
        periodRows.push(Object.assign({}, base, { row: 'period', period: k, label: `${x.name} — ${PERIOD_NAMES[k]}`, score: Number(sc), pct: srPct(sc, x.max), classPct: srPeriodClassPct(breakdown, x.id, k, x.max) }));
      }
    }
    const classPct = classPctOf ? classPctOf(x.id) : null;
    if(periodRows.length >= 2){
      periodRows.forEach(r => rows.push(r));
      rows.push(Object.assign({}, base, { row: 'sub', label: `${x.name} — المحسوب في المجموع`, score: Number(x.score), pct: srPct(x.score, x.max), classPct }));
    } else if(periodRows.length === 1){
      /* فترة واحدة معدودة: صف واحد باسم الفترة، بلا صف مجموع مكرَّر */
      rows.push(Object.assign({}, base, { row: 'item', period: periodRows[0].period, label: periodRows[0].label, score: Number(x.score), pct: srPct(x.score, x.max), classPct }));
    } else {
      rows.push(Object.assign({}, base, { row: 'item', label: x.name, score: Number(x.score), pct: srPct(x.score, x.max), classPct }));
    }
  });
  return { rows, missing };
}

/* صفوف المكوّن الواحد (بند أو مجموعه): نستعملها في التشخيص بدل صفوف الفترات */
const srComponentRows = rows => (rows || []).filter(r => r.row === 'item' || r.row === 'sub');

/* ============ دوال صرفة: السلاسل القابلة للمقارنة والتقدّم ============
   م2 (قابلية المقارنة): لا يُقارَن إلا ما قاس الشيء نفسه:
   - فترات المكوّن نفسه (المنتهية).
   - اختبارات رُبطت أو تطابق «يقيس» فيها (app-37، ق4). الاختبارات بلا علاقة لا تُقارَن (ق3).
   سلسلة = { name, kind: 'periods'|'tests', label (سبب المقارنة)، domain, points: [{ label, pct }] } بترتيب الكشف/الفترات */
function srSeries(rows, groups){
  const series = [];
  const byComp = new Map();
  (rows || []).filter(r => r.row === 'period').forEach(r => {
    if(!byComp.has(r.id)) byComp.set(r.id, []);
    byComp.get(r.id).push(r);
  });
  byComp.forEach(list => {
    if(list.length < 2) return;
    series.push({ name: list[0].name, kind: 'periods', label: list.length === 2 ? 'بين فترتين منتهيتين' : 'بين فترات منتهية', domain: list[0].domain,
      points: list.map(r => ({ label: r.label, pct: srPct(r.score, r.max) })) });
  });
  if(typeof tlComparableClasses === 'function'){
    const tests = srComponentRows(rows).filter(r => r.category === 'tests').map(r => ({ name: r.name, measures: r.measures, row: r }));
    tlComparableClasses(tests, groups).forEach(cl => {
      series.push({ name: cl.members.map(m => m.name).join('، '), kind: 'tests', label: cl.label, domain: 'tahsili',
        points: cl.members.map(m => ({ label: m.name, pct: srPct(m.row.score, m.row.max) })) });
    });
  }
  return series.filter(x => x.points.every(p => p.pct !== null));
}

function srProgress(rows, groups){
  return srSeries(rows, groups).filter(x => x.points.length >= 2).map(x => {
    const a = x.points[0], b = x.points[x.points.length - 1];
    const d = b.pct - a.pct;
    return { name: x.name, kind: x.kind, label: x.label, domain: x.domain, from: a.pct, to: b.pct, fromLabel: a.label, toLabel: b.label, delta: d,
      trend: d >= SR_PROGRESS_DELTA ? 'up' : d <= -SR_PROGRESS_DELTA ? 'down' : 'flat' };
  });
}

/* ============ دوال صرفة: التشخيص (سلّم الأدلة) ============
   m = { rows, rules, homework: {total, submitted, partial, late, missing} | null, lessonsHeld, overall: { pct, incomplete } }
   الأحكام ثلاثة مختلفة: نتيجة منخفضة (واقعة) ← ضعف مثبت في مجال ← ضعف مستمر. التوصية لا تُبنى إلا على الأخيرين. */
function srDiagnose(m){
  const rules = m.rules || { pass: 50, top: 90 };
  const comps = srComponentRows(m.rows).filter(r => r.domain);
  const lvl = r => srLevel(r.pct, rules);
  const nearClass = r => r.classPct !== null && r.classPct !== undefined && r.pct !== null;

  /* ---- التحصيلي ---- */
  const tRows = comps.filter(r => r.domain === 'tahsili');
  const tah = { enough: tRows.length >= SR_MIN_TAHSILI, recorded: tRows.length, strengths: [], facts: [], weak: null, persistent: false, severe: false, avg: null };
  if(tRows.length) tah.avg = tRows.reduce((a, r) => a + r.pct, 0) / tRows.length;
  if(tah.enough){
    tRows.forEach(r => {
      const l = lvl(r);
      if(l.key === 'm') tah.strengths.push({ name: r.name, text: `${r.name} ${srRound(r.pct)}% (متفوق)` });
      else if(nearClass(r) && r.pct - r.classPct >= SR_NEAR_CLASS && l.key !== 'w') tah.strengths.push({ name: r.name, text: `${r.name} ${srRound(r.pct)}% — أعلى من متوسط الشعبة (${srRound(r.classPct)}%)`, classOnly: true });
      if(l.key === 'w') tah.facts.push({ name: r.name, text: `${r.name} ${srRound(r.pct)}% — دون حدّ الضعف (${rules.pass}%)` });
      else if(nearClass(r) && r.classPct - r.pct >= SR_NEAR_CLASS) tah.facts.push({ name: r.name, text: `${r.name} ${srRound(r.pct)}% — دون متوسط الشعبة (${srRound(r.classPct)}%)`, classOnly: true });
    });
    const lows = tRows.filter(r => lvl(r).key === 'w');
    if(lows.length >= 2 && lows.length * 2 >= tRows.length){
      tah.weak = { names: lows.map(r => `${r.name} ${srRound(r.pct)}%`) };
    }
    /* ضعف مستمر: قياسان متتاليان دون حدّ الضعف داخل سلسلة قابلة للمقارنة فقط (م2) */
    srSeries(m.rows, m.testGroups).filter(x => x.domain === 'tahsili').forEach(sr => {
      for(let i = 0; i + 1 < sr.points.length && !tah.persistent; i++){
        const p = sr.points[i], q = sr.points[i + 1];
        if(lvl({ pct: p.pct }).key === 'w' && lvl({ pct: q.pct }).key === 'w'){
          tah.persistent = true;
          tah.persistentInfo = { text: `«${p.label}» ${srRound(p.pct)}% ثم «${q.label}» ${srRound(q.pct)}%`, label: sr.label };
        }
      }
    });
    tah.severe = tah.persistent && tah.avg !== null && tah.avg < srSevereOf(rules);
  }

  /* ---- التعلّمي: مؤشر لكل مكوّن ---- */
  const hw = m.homework || null;
  const lessonsOk = Number(m.lessonsHeld) >= SR_MIN_LESSONS;
  const indicators = [];
  comps.filter(r => r.domain === 'taalumi').forEach(r => {
    const l = lvl(r);
    const isHw = r.kind === 'homework';
    const ind = { name: r.name, pct: r.pct, kind: isHw ? 'homework' : r.kind === 'participation' ? 'participation' : 'tool', status: 'ok', text: '' };
    const enough = isHw ? !!hw && hw.total >= SR_MIN_HOMEWORK : lessonsOk;
    if(!enough){
      ind.status = 'nodata';
      ind.text = isHw ? `${r.name}: لا بيانات كافية للحكم (أقل من ${SR_MIN_HOMEWORK} واجبات محسوبة)` : `${r.name}: لا بيانات كافية للحكم (أقل من ${SR_MIN_LESSONS} حصص منعقدة)`;
    } else if(l.key === 'm'){
      ind.status = 'strength';
      ind.text = isHw ? `${r.name} ${srRound(r.pct)}% — سلّم ${hw.submitted} من ${hw.total} واجبات` : `${r.name} ${srRound(r.pct)}% (متفوق)`;
    } else if(l.key === 'w'){
      ind.status = 'weak';
      if(isHw){
        const extra = [hw.partial ? `سلّم ${hw.partial} ناقصًا` : '', hw.late ? `${hw.late} متأخرًا` : ''].filter(Boolean).join('، ');
        ind.text = `${r.name} — لم يسلّم ${hw.missing} من ${hw.total} واجبات${extra ? '، و' + extra : ''} (${srRound(r.pct)}%)`;
        ind.evidence = `لم يسلّم ${hw.missing} من ${hw.total} واجبات (${r.name} ${srRound(r.pct)}%)`;
        ind.diagnosis = 'ضعف في انتظام إنجاز الواجبات';
        ind.action = 'متابعة تسليم الواجبات أسبوعيًا مع تذكير مبكر بموعد التسليم';
      } else if(r.kind === 'participation'){
        ind.text = `${r.name} ${srRound(r.pct)}% — دون حدّ الضعف (${rules.pass}%)`;
        ind.evidence = `${r.name} ${srRound(r.score)} من ${srRound(r.max)} (${srRound(r.pct)}%)`;
        ind.diagnosis = 'ضعف في المشاركة الصفية';
        ind.action = 'إتاحة فرص مشاركة قصيرة ومنتظمة داخل الحصة وتشجيعه عليها';
      } else {
        ind.text = `${r.name} ${srRound(r.pct)}% — دون حدّ الضعف (${rules.pass}%)`;
        ind.evidence = `${r.name} ${srRound(r.score)} من ${srRound(r.max)} (${srRound(r.pct)}%)`;
        ind.diagnosis = `ضعف في ${r.name}`;
        ind.action = `متابعة «${r.name}» مع تذكير مبكر وتعزيز عند الالتزام`;
      }
    } else {
      ind.text = `${r.name} ${srRound(r.pct)}%`;
    }
    indicators.push(ind);
  });
  const taal = { indicators, weak: indicators.filter(i => i.status === 'weak'), strengths: indicators.filter(i => i.status === 'strength') };

  /* ---- التقدّم ---- */
  const progress = srProgress(m.rows, m.testGroups);

  /* ---- التوصيات: الدليل ← التشخيص ← الإجراء؛ تُحذف إن تعذّر بناء أحدها ---- */
  const recs = [];
  if(tah.weak){
    recs.push({ evidence: tah.weak.names.join('، '), diagnosis: 'ضعف تحصيلي في البنود المذكورة', action: 'مراجعة المهارات التي فقد فيها الدرجات وتكليفه بتدريبات قصيرة عليها، ثم إعادة تقييمها' });
  }
  if(tah.persistent && !tah.weak){
    recs.push({ evidence: `${tah.persistentInfo.text} — دون حدّ الضعف في قياسين متتاليين (${tah.persistentInfo.label})`, diagnosis: 'ضعف تحصيلي مستمر', action: 'خطة علاجية قصيرة بمتابعة أسبوعية' });
  }
  taal.weak.forEach(i => recs.push({ evidence: i.evidence, diagnosis: i.diagnosis, action: i.action }));
  /* التواصل مع ولي الأمر: أحد ثلاثة شروط */
  const overall = m.overall || {};
  const overallJudged = overall.pct !== null && overall.pct !== undefined && !overall.incomplete && srComponentRows(m.rows).length >= SR_MIN_OVERALL;
  let parent = null;
  if(tah.weak && taal.weak.length) parent = 'ضعف مثبت في التحصيل وفي التعلّم معًا';
  else if(overallJudged && lvl({ pct: overall.pct }).key === 'w') parent = `المستوى العام ${srRound(overall.pct)}% (يحتاج تحسين) ببيانات كافية`;
  else if(tah.severe) parent = `ضعف تحصيلي مستمر شديد (متوسط البنود التحصيلية ${srRound(tah.avg)}%)`;
  if(parent) recs.push({ evidence: parent, diagnosis: 'يستدعي تدخلًا بالتعاون مع ولي الأمر', action: 'التواصل مع ولي الأمر ووضع خطة علاجية بمتابعة أسبوعية', parent: true });
  const valid = recs.filter(r => r.evidence && r.diagnosis && r.action);

  return { tahsili: tah, taalumi: taal, progress, recommendations: valid, overallJudged, parentContact: !!parent };
}

/* ============ دوال صرفة: الحضور ============
   att: [{ status, lesson: { lesson_date, period, section_id } | null }] — يُخزَّن الاستثناء فقط (غائب · متأخر · مستأذن)،
   وغيابُ السجل = حاضر؛ فالحاضر = الحصص المرصودة لشعبته الحالية − استثناءاته فيها (كما في ملف الطالب).
   استثناءات شعبة سابقة تُعرض بقائمتها وتُعدّ في prev ولا تُطرح من حصص شعبته الحالية. */
function srAttendanceSummary(att, currentSectionId, recorded){
  const counts = { present: null, absent: 0, late: 0, permitted_exit: 0 };
  const prev = { absent: 0, late: 0, permitted_exit: 0 };
  const list = [];
  (att || []).forEach(a => {
    if(a.status !== 'absent' && a.status !== 'late' && a.status !== 'permitted_exit') return;
    const isPrev = !!(currentSectionId && a.lesson && a.lesson.section_id && a.lesson.section_id !== currentSectionId);
    (isPrev ? prev : counts)[a.status]++;
    list.push({ status: a.status, date: a.lesson ? a.lesson.lesson_date : '', period: a.lesson ? a.lesson.period : null, prevSection: isPrev });
  });
  const n = Number(recorded) || 0;
  if(n > 0) counts.present = Math.max(0, n - counts.absent - counts.late - counts.permitted_exit);
  list.sort((x, y) => String(y.date).localeCompare(String(x.date)));
  return { counts, prev, list };
}

/* ============ HTML ============ */
const SR_CSS = `
.sr,.sr *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sr{font-family:'Helvetica Neue W23 for SKY','Cairo',sans-serif;color:#15445a;direction:rtl;background:#fff;font-size:11px;line-height:1.65}
.sr *{box-sizing:border-box}
.sr .hd{display:flex;align-items:center;justify-content:space-between;gap:10px;padding-bottom:6px;margin-bottom:8px;position:relative}
.sr .hd:after{content:'';position:absolute;right:0;left:0;bottom:0;height:3px;border-radius:2px;background:linear-gradient(90deg,#3B83B7,#4CB176)}
.sr .hd .mo{width:22mm;flex:none}.sr .hd .mo img{width:22mm;display:block}
.sr .hd .tt{flex:1;text-align:center;min-width:0}.sr .hd .sch{font-size:11px;color:#51636d}
.sr .hd h1{margin:2px 0 0;font-size:20px;font-weight:700;color:#15445a;line-height:1.4}
.sr .hd .sl{width:17mm;height:17mm;flex:none;display:flex;align-items:center;justify-content:center}.sr .hd .sl img{max-width:17mm;max-height:17mm}
.sr .mt{display:flex;flex-wrap:wrap;border:1px solid #c2c1c1;border-radius:6px;margin-bottom:8px}
.sr .mt div{flex:0 0 33.3333%;padding:3px 8px;border-left:1px solid #c2c1c1;border-bottom:1px solid #c2c1c1;min-height:35px}.sr .mt div:nth-child(3n){border-left:0}.sr .mt div:nth-last-child(-n+3){border-bottom:0}.sr .mt small{display:block;color:#6b7c86;font-size:9px}
.sr .kp{display:flex;gap:7px;margin-bottom:8px}.sr .kp>div{flex:1;border:1.5px solid #dfe6ea;border-radius:9px;text-align:center;padding:3px}
.sr .kp b{display:block;font-size:19px;line-height:1.4}.sr .kp span{font-size:10px;color:#51636d}.sr .kp .chip{color:#fff;font-size:13px;padding:1px 14px}
.sr h2{display:flex;align-items:center;gap:7px;font-size:12.5px;margin:10px 0 4px;font-weight:700;break-after:avoid}
.sr h2:before{content:'';width:4px;height:15px;border-radius:2px;background:linear-gradient(180deg,#3B83B7,#4CB176)}
.sr .sec{break-inside:avoid}.sr .sec.long{break-inside:auto}
.sr table{width:100%;border-collapse:collapse;font-size:10.5px}
.sr thead{display:table-header-group}.sr tr{break-inside:avoid}
.sr th{background:#15445a;color:#fff;padding:3px 7px;text-align:right;font-weight:700}
.sr td{padding:3px 7px;border-bottom:1px solid #e3e9ec;vertical-align:top}.sr tr:nth-child(even) td{background:#f3f6f8}
.sr .n{text-align:center}.sr table.itm tbody.grp{break-inside:avoid}.sr table.itm tbody.grp td{background:#fff}.sr table.itm tbody.grp:nth-of-type(even) td{background:#f3f6f8}.sr table.itm td.gn{border-left:1px solid #e3e9ec}.sr table.itm tbody.grp td.cnt{background:#eaf1f5;border-right:1px solid #e3e9ec}.sr table.two td:nth-child(3){border-left:2px solid #c2c1c1}.sr table.two th:nth-child(3){border-left:2px solid #fff}.sr tr.sub td{font-weight:700;background:#eaf1f5}
.sr .chip{display:inline-block;border-radius:9px;padding:0 9px;font-size:10px;color:#fff;font-weight:700;line-height:1.7}
.sr .m{background:#07a869}.sr .j{background:#3d7eb9}.sr .w{background:#7258a4}
.sr .bar{height:8px;background:#e8eef1;border-radius:4px;min-width:80px}.sr .bar i{display:block;height:100%;border-radius:4px}
.sr .box{border:1px solid #c2c1c1;border-radius:7px;padding:4px 9px;margin-bottom:4px;break-inside:avoid}
.sr .box.s{border-right:4px solid #07a869}.sr .box.p{border-right:4px solid #7258a4}.sr .box.f{border-right:4px solid #3d7eb9}
.sr .nd{color:#6b7c86}.sr .ev{font-size:9.5px;color:#51636d}
.sr .rc{border:1px solid #c2c1c1;border-radius:7px;margin-bottom:5px;break-inside:avoid}
.sr .rc div{padding:2px 9px;border-bottom:1px dashed #e3e9ec}.sr .rc div:last-child{border:0}.sr .rc b{color:#3d7eb9}
.sr .lines div{border-bottom:1px solid #c2c1c1;height:20px}
.sr .sgn{display:flex;gap:16px;margin-top:12px;text-align:center;break-inside:avoid}.sr .sgn div{flex:1;border-top:1px solid #15445a;padding-top:3px;font-size:10.5px}
.sr .sgn small{display:block;color:#51636d;min-height:14px;font-size:10px}
.sr .fn{font-size:9px;color:#6b7c86;margin-top:4px}
.sr .strip{height:5px;background:linear-gradient(90deg,#3B83B7,#4CB176);margin-top:10px;border-radius:3px}

.sr table.dxt td{vertical-align:top;padding-top:3px;padding-bottom:3px}.sr table.dxt td:nth-child(1){white-space:nowrap;color:#51636d}.sr table.dxt td:nth-child(3){white-space:nowrap}.sr table.dxt tr{break-inside:avoid}.sr table.dxt .chip{white-space:nowrap}`;

/* صندوق البيانات: يُكمَّل بخلايا فارغة لمضاعف الثلاثة فتكتمل خطوطه (بلا فراغ بلا خطوط بآخر صف) */
const srMetaBox = cells => { const n = (cells.match(/<div><small>/g) || []).length; return `<div class="mt">${cells}${'<div></div>'.repeat((3 - n % 3) % 3)}</div>`; };
const srNum = v => `<bdi dir="ltr">${v}</bdi>`;
const srScore = (s, max) => srNum(`${formatScore(s)} / ${formatScore(max)}`);
const srChip = (lv, extra) => lv ? `<span class="chip ${lv.key}"${extra || ''}>${lv.label}</span>` : '';

function srItemsTableHtml(rows, rules, analytic){
  if(analytic) return srItemsGroupedHtml(rows, rules);
  const e = escapeHtml;
  const head = '<tr><th>البند</th><th class="n">الدرجة</th><th class="n">النسبة</th><th class="n">المستوى</th><th style="width:28%"></th></tr>';
  /* صف المكوّن الكلي (row: 'sub') بيانات داخلية للتشخيص ولا يُرسم في نسخة الدرجات (ق6) */
  const body = rows.filter(r => r.row !== 'sub').map(r => {
    const lv = srLevel(r.pct, rules);
    const bar = !lv ? '' : `<div class="bar"><i class="${lv.key}" style="width:${Math.max(0, Math.min(100, r.pct))}%"></i></div>`;
    return `<tr><td>${e(r.label)}</td><td class="n">${srScore(r.score, r.max)}</td><td class="n">${srNum(srRound(r.pct) + '%')}</td><td class="n">${srChip(lv)}</td><td>${bar}</td></tr>`;
  }).join('');
  return `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

/* الجدول التحليلي (ق7، الخيار ج): البند · الفترة · الدرجة · المستوى · متوسط الشعبة · الداخل في المجموع.
   المكوّن ذو الفترات المنتهية (اثنتين فأكثر) خلية مدمجة باسمه وتحته صف لكل فترة، وعمود «الداخل في المجموع» مدمج بدرجة المكوّن
   ومستواه ومتوسط الشعبة له؛ وغيره صف واحد تتكرر درجته بالعمود الأخير */
function srItemsGroupedHtml(rows, rules){
  const e = escapeHtml;
  const avg = v => v === null || v === undefined ? '—' : srNum(srRound(v) + '%');
  const short = k => String(PERIOD_NAMES[k] || '').replace('الفترة ', '');
  const head = '<tr><th>البند</th><th class="n">الفترة</th><th class="n">الدرجة</th><th class="n">المستوى</th><th class="n">متوسط الشعبة</th><th class="n">الداخل في المجموع</th></tr>';
  const groups = [];
  for(let i = 0; i < rows.length; i++){
    const r = rows[i];
    if(r.row === 'period'){
      let j = i; const periods = [];
      while(j < rows.length && rows[j].row === 'period' && rows[j].id === r.id){ periods.push(rows[j]); j++; }
      const total = rows[j] && rows[j].row === 'sub' && rows[j].id === r.id ? rows[j] : null;
      groups.push({ name: r.name, periods, total });
      i = total ? j : j - 1;
    } else if(r.row === 'item'){
      groups.push({ name: r.name, measures: r.measures, single: r });
    }
  }
  const body = groups.map(g => {
    if(g.single){
      const r = g.single;
      const meas = r.measures ? `<div class="ev">يقيس: ${e(r.measures)}</div>` : '';
      return `<tbody class="grp"><tr><td><b>${e(g.name)}</b>${meas}</td><td class="n">${r.period ? e(short(r.period)) : '—'}</td><td class="n">${srScore(r.score, r.max)}</td><td class="n">${srChip(srLevel(r.pct, rules))}</td><td class="n">${avg(r.classPct)}</td><td class="n cnt"><b>${srScore(r.score, r.max)}</b></td></tr></tbody>`;
    }
    const n = g.periods.length;
    const t = g.total;
    const cnt = t ? `<td rowspan="${n}" class="n cnt"><b>${srScore(t.score, t.max)}</b><div class="ev">${srChip(srLevel(t.pct, rules))}</div>${t.classPct === null || t.classPct === undefined ? '' : `<div class="ev">الشعبة ${srNum(srRound(t.classPct) + '%')}</div>`}</td>` : `<td rowspan="${n}" class="n cnt">—</td>`;
    return `<tbody class="grp">${g.periods.map((p, k) =>
      `<tr>${k === 0 ? `<td rowspan="${n}" class="gn"><b>${e(g.name)}</b></td>` : ''}<td class="n">${e(short(p.period))}</td><td class="n">${srScore(p.score, p.max)}</td><td class="n">${srChip(srLevel(p.pct, rules))}</td><td class="n">${avg(p.classPct)}</td>${k === 0 ? cnt : ''}</tr>`).join('')}</tbody>`;
  }).join('');
  return `<table class="itm">${`<thead>${head}</thead>`}${body}</table>`;
}

function srBoxes(items, cls){ return items.map(t => `<div class="box ${cls}">${t}</div>`).join(''); }

/* التشخيص والتوصيات بالجدول الموحَّد (ssDxTableHtml في app-38 — الشكل «أ»): المجال · البند · الحكم · الدليل · الإجراء المقترح.
   الإجراء لحكم الضعف المثبت فقط؛ «نتيجة منخفضة» واقعة بلا توصية، وتبقى سلسلة الدليل ← التشخيص ← الإجراء (التشخيص في الحكم) */
function srDiagnosisHtml(dx, showClass){
  const e = escapeHtml;
  const rows = [];
  const recBy = d => (dx.recommendations || []).find(r => r.diagnosis === d);
  const tah = dx.tahsili;
  if(tah.recorded){
    if(!tah.enough) rows.push({ domain: 'تحصيلي', noteHtml: `لا بيانات كافية للحكم على التحصيل (أقل من ${SR_MIN_TAHSILI} بنود تحصيلية مرصودة).` });
    else {
      const keep = x => showClass || !x.classOnly;
      const start = rows.length;
      if(tah.weak){
        const rec = recBy('ضعف تحصيلي في البنود المذكورة');
        rows.push({ domain: 'تحصيلي', item: 'عدة بنود', cls: 'w', label: 'ضعف مثبت', evidenceHtml: e(tah.weak.names.join('، ')), action: rec && rec.action });
      }
      if(tah.persistent){
        const rec = recBy('ضعف تحصيلي مستمر');
        rows.push({ domain: 'تحصيلي', item: tah.persistentInfo.label, cls: 'w', label: 'ضعف مستمر', evidenceHtml: `${e(tah.persistentInfo.text)} — دون حدّ الضعف`, action: rec && rec.action });
      }
      tah.strengths.filter(keep).forEach(x => rows.push({ domain: 'تحصيلي', item: x.name || '—', cls: 'm', label: 'نقطة قوة', evidenceHtml: e(x.text) }));
      tah.facts.filter(keep).forEach(x => rows.push({ domain: 'تحصيلي', item: x.name || '—', cls: 'j', label: 'نتيجة منخفضة', evidenceHtml: `${e(x.text)} <span class="nd">(واقعة لا حكم)</span>` }));
      if(rows.length === start) rows.push({ domain: 'تحصيلي', noteHtml: 'لا نقاط قوة ولا ضعف مثبتة في التحصيل.' });
    }
  }
  dx.taalumi.indicators.forEach(i => {
    if(i.status === 'strength') rows.push({ domain: 'تعلّمي', item: i.name, cls: 'm', label: 'نقطة قوة', evidenceHtml: e(i.text) });
    else if(i.status === 'weak') rows.push({ domain: 'تعلّمي', item: i.name, cls: 'w', label: 'ضعف مثبت', evidenceHtml: e(i.evidence || i.text), action: i.action });
    else if(i.status === 'nodata') rows.push({ domain: 'تعلّمي', noteHtml: e(i.text) });
  });
  dx.progress.forEach(p => {
    const t = p.trend === 'up' ? 'تحسّن' : p.trend === 'down' ? 'تراجع' : 'مستقر';
    const body = p.kind === 'tests'
      ? `من «${e(p.fromLabel)}» ${srNum(srRound(p.from) + '%')} إلى «${e(p.toLabel)}» ${srNum(srRound(p.to) + '%')}`
      : `${e(p.name)} من ${srNum(srRound(p.from) + '%')} إلى ${srNum(srRound(p.to) + '%')}`;
    rows.push({ domain: 'التقدّم', item: p.label, cls: 'j', label: t, evidenceHtml: body });
  });
  (dx.recommendations || []).filter(r => r.parent).forEach(r => rows.push({ domain: 'عام', item: 'التواصل مع ولي الأمر', cls: 'j', label: 'توصية', evidenceHtml: `${e(r.evidence)}<div class="ev">${e(r.diagnosis)}</div>`, action: r.action }));
  if(!rows.length) return '';
  const foot = 'ضعف مثبت: بندان فأكثر دون حدّ الضعف يمثلان نصف المرصود فأكثر، أو مؤشر تعلّمي دونه ببيانات كافية · نتيجة منخفضة: واقعة بلا توصية · تحصيلي: ماذا يتقن الطالب · تعلّمي: الإنجاز والمشاركة والالتزام.';
  return ssDxTableHtml(rows, foot);
}

/* الجهة الموجَّه إليها: اسمها تحت خانة توقيعها فقط (لا في الترويسة) */
function srSignHtml(version, to, prefs, teacher){
  const e = escapeHtml;
  const cell = (role, name) => `<div><small>${e(name || '')}</small>${e(role)}</div>`;
  if(version === 'analytical'){
    return `<div class="sgn">${cell('المعلم', teacher)}${cell('الموجه الطلابي', prefs.counselor)}${cell('وكيل شؤون الطلاب', prefs.vice)}</div>`;
  }
  const t = to || 'ولي الأمر';
  const name = t === 'الموجه الطلابي' ? prefs.counselor : t === 'وكيل شؤون الطلاب' ? prefs.vice : t === 'وكيل شؤون المعلمين' ? prefs.staff : '';
  return `<div class="sgn">${cell('المعلم', teacher)}${cell(t, name)}</div>`;
}

/* ctx: { version, student:{name,label}, term:{year,semester}, date, prefs, logo, schoolLogo, to,
          rows, rules, overall:{pts,max,pct,incomplete,classPts}, dx,
          attendance:{counts,list,recorded}, incidents, positives, followups, tasks, cases } */
function buildStudentReportHtml2(ctx){
  const e = escapeHtml;
  const analytic = ctx.version === 'analytical';
  const prefs = ctx.prefs || {};
  const school = typeof gradeReportSchool === 'function' ? gradeReportSchool(prefs) : '';
  const subject = typeof gradeReportSubject === 'function' ? gradeReportSubject(prefs) : '';
  const teacher = typeof gradeReportTeacherName === 'function' ? gradeReportTeacherName(prefs) : '';
  const sem = Number(ctx.term && ctx.term.semester) === 2 ? 'الثاني' : 'الأول';
  const logo = ctx.logo && GRADE_REPORT_DATA_RE.test(ctx.logo) ? `<img src="${ctx.logo}" alt="">` : '';
  const slogo = ctx.schoolLogo && GRADE_REPORT_DATA_RE.test(ctx.schoolLogo) ? `<img src="${ctx.schoolLogo}" alt="">` : '';
  const title = analytic ? 'تقرير أداء الطالب التحليلي' : 'تقرير أداء الطالب';
  const meta = (k, v) => `<div><small>${k}</small><b>${e(v || '—')}</b></div>`;
  const o = ctx.overall || {};
  const dx = ctx.dx;
  const hasRows = ctx.rows && ctx.rows.length;
  const lv = dx && dx.overallJudged ? srLevel(o.pct, ctx.rules) : null;
  const diff = analytic && o.pts !== null && o.pts !== undefined && o.classPts !== null && o.classPts !== undefined && !o.incomplete ? Math.round((o.pts - o.classPts) * 10) / 10 : null;
  const kp = [];
  if(hasRows){
    kp.push(`<div><b>${o.pts === null || o.pts === undefined ? '—' : srScore(o.pts, o.max)}</b><span>${o.incomplete ? 'الدرجة المرصودة' : 'مجموع الدرجات'}</span></div>`);
    kp.push(`<div><b>${o.pct === null || o.pct === undefined ? '—' : srNum(srRound(o.pct) + '%')}</b><span>النسبة المئوية</span></div>`);
    kp.push(`<div><b>${lv ? srChip(lv) : '—'}</b><span>المستوى العام</span></div>`);
    if(analytic && diff !== null) kp.push(`<div><b>${srNum((diff > 0 ? '+' : '') + formatScore(diff))}</b><span>الفارق عن متوسط الشعبة (${srNum(formatScore(Math.round(o.classPts * 10) / 10))})</span></div>`);
  }
  let body = '';
  if(hasRows){
    body += `<div class="sec long"><h2>${analytic ? 'درجات البنود مقارنةً بمتوسط الشعبة' : 'درجات البنود'}</h2>${srItemsTableHtml(ctx.rows, ctx.rules, analytic)}`;
    const notes = ['ما لم يُرصد لا يُحسب على الطالب.'];
    if(gradeTestsModeNote() && ctx.rows.some(r => r.category === 'tests')) notes.push(gradeTestsModeNote());
    if(!ctx.noDx && dx && !dx.overallJudged) notes.push('لا أدلة كافية للحكم على المستوى العام' + (o.incomplete ? ' (الرصد غير مكتمل).' : '.'));
    notes.push(`المستوى: متفوق ${srNum(ctx.rules.top + '%')} فأكثر · يحتاج تحسين أقل من ${srNum(ctx.rules.pass + '%')} (حدّان يضبطهما المعلم).`);
    body += `<div class="fn">${notes.join(' ')}</div></div>`;
  } else {
    body += '<div class="box"><span class="nd">لا درجات مرصودة لهذا الطالب في الفصل الحالي.</span></div>';
  }
  if(analytic){
    if(hasRows && !ctx.noDx) body += srDiagnosisHtml(dx, true);
    if(ctx.tasks && ctx.tasks.length){
      body += `<div class="sec long"><h2>المهام الأدائية</h2><table><thead><tr><th>المهمة</th><th class="n">الموعد</th><th class="n">النتيجة</th></tr></thead><tbody>${ctx.tasks.map(t =>
        `<tr><td>${e(t.title)}</td><td class="n">${e(t.due || '—')}</td><td class="n">${e(t.result)}</td></tr>`).join('')}</tbody></table></div>`;
    }
    if(ctx.improve && ctx.improve.items.length){
      /* تحسين الدرجات (app-56): أنشطة اختيارية شارك فيها الطالب، وما أُضيف فعلًا لكل بند (بسقفه) — م9: لا يظهر لمن لم يشارك */
      const ip = ctx.improve;
      const added = [ip.tests > 0 ? `الاختبارات +${srNum(formatScore(ip.tests))}` : '', ip.task > 0 ? `المهام الأدائية +${srNum(formatScore(ip.task))}` : ''].filter(Boolean);
      body += `<div class="sec long"><h2>أنشطة تحسين الدرجات</h2><table><thead><tr><th>النشاط</th><th>نوعه</th><th class="n">درجته</th></tr></thead><tbody>${ip.items.map(x =>
        `<tr><td>${e(x.name)}</td><td>${e(x.type || x.targetLabel)}</td><td class="n">${srNum(formatScore(x.score))} من ${srNum(formatScore(x.max))}</td></tr>`).join('')}</tbody></table>
        <div class="fn">شارك الطالب اختياريًا لتحسين درجته: الزيادة تُضاف فوق الدرجة ولا تتجاوز درجتها العظمى، والإعادة تُحتسب كما اختار المعلم (الأعلى أو تحلّ محلها) وتظهر في درجة الاختبار نفسه.${added.length ? ' أُضيف فعلًا: ' + e(added.join('، ')) + '.' : ' لم يُضف شيء (البند بدرجته العظمى).'}${ip.testsEmpty || ip.taskEmpty ? ' لم تكن له درجة في ' + e([ip.testsEmpty ? 'الاختبارات' : '', ip.taskEmpty ? 'المهام الأدائية' : ''].filter(Boolean).join(' ولا ')) + '، فحُسبت درجة التحسين وحدها.' : ''}</div></div>`;
    }
    if(ctx.partExtra){
      /* رصيد المشاركة الزائد (app-57): ما شارك به بعد اكتمال درجة المشاركة، وأين رُحِّل (قرار المستخدم: يظهر في التحليلي) */
      const px = ctx.partExtra;
      const pn = n => srNum(formatScore(n));
      body += `<div class="sec long"><h2>رصيد المشاركة الزائد</h2>${px.moves.length ? `<table><thead><tr><th>البند المرحَّل إليه</th><th class="n">من الرصيد</th><th class="n">أُضيف للبند</th></tr></thead><tbody>${px.moves.map(m =>
        `<tr><td>${e(m.target)}</td><td class="n">${pn(m.used)}</td><td class="n">+${pn(m.given)}</td></tr>`).join('')}</tbody></table>` : ''}
        <div class="fn">شارك الطالب بعد اكتمال درجة المشاركة ${pn(px.extra)} ${px.extra === 1 ? 'مرة' : 'مرات'}، فحُفظت الزيادة رصيدًا له.${px.used > 0 ? ' رُحِّل منها ' + pn(px.used) + ' إلى بنود أخرى بقيمة يحددها المعلم، ولا يتجاوز البند درجته العظمى.' : ''}${px.avail > 0 ? ' المتبقي في رصيده: ' + pn(px.avail) + '.' : ''}</div></div>`;
    }
    if(ctx.rubric && ctx.rubric.length) body += rubricReportHtml(ctx.rubric); /* سلّم التقدير (app-41): تجربة لحساب مفعَّل فقط */
    const at = ctx.attendance;
    if(at && (at.recorded || at.list.length)){
      const c = at.counts;
      body += `<div class="sec long"><h2>الحضور</h2><table><thead><tr><th class="n">حاضر</th><th class="n">متأخر</th><th class="n">غائب</th><th class="n">مستأذن</th></tr></thead><tbody><tr><td class="n">${c.present === null || c.present === undefined ? '—' : srNum(c.present)}</td><td class="n">${srNum(c.late)}</td><td class="n">${srNum(c.absent)}</td><td class="n">${srNum(c.permitted_exit)}</td></tr></tbody></table>`;
      if(at.list.length){
        /* قائمتان متجاورتان بجدول واحد (صف = سجلان): توفّر نصف المساحة، ويبقى الجدول قابلًا للانقسام بين الصفحات */
        const half = Math.ceil(at.list.length / 2);
        const cells = a => a ? `<td>${e(a.date || '—')}</td><td class="n">${a.period ? srNum(a.period) : '—'}</td><td class="n">${e(ATTENDANCE_LABELS[a.status] || '')}${a.prevSection ? ' <span class="nd">(شعبة سابقة)</span>' : ''}</td>` : '<td></td><td></td><td></td>';
        const pair = [];
        for(let i = 0; i < half; i++) pair.push(`<tr>${cells(at.list[i])}${cells(at.list[i + half])}</tr>`);
        const th = '<th>التاريخ</th><th class="n">الحصة</th><th class="n">الحالة</th>';
        body += `<table class="two" style="margin-top:4px"><thead><tr>${th}${th}</tr></thead><tbody>${pair.join('')}</tbody></table>`;
      }
      const pv = at.prev ? [['absent', 'غاب'], ['late', 'تأخر'], ['permitted_exit', 'استأذن']].filter(([k]) => at.prev[k]).map(([k, w]) => `${w} ${srNum(at.prev[k])}`).join(' · ') : '';
      body += `<div class="fn">${at.recorded ? `وقائع من ${srNum(at.recorded)} حصة مرصودة لشعبته الحالية، دون حكم (الحاضر = الحصص المرصودة − الغياب والتأخر والاستئذان).` : 'وقائع من الرصد داخل الحصة، دون حكم.'}${pv ? ` وفي شعبة سابقة: ${pv}.` : ''}</div></div>`;
    }
    if(ctx.incidents && ctx.incidents.length){
      body += `<div class="sec long"><h2>المواقف السلوكية</h2><table><thead><tr><th>التاريخ</th><th>الموقف</th><th class="n">المرحلة</th></tr></thead><tbody>${ctx.incidents.map(i =>
        `<tr><td>${e(i.incident_date)}</td><td>${e(i.typeName || 'مخالفة')}${i.occurrence_number ? ' <span class="nd">(المرة ' + srNum(i.occurrence_number) + ')</span>' : ''}${i.notes ? ' — ' + e(i.notes) : ''}${i.referral_letter_generated ? ' <span class="nd">· صدر خطاب إحالة</span>' : ''}</td><td class="n">${e(SR_STAGE_LABELS[i.current_stage] || '')}</td></tr>`).join('')}</tbody></table><div class="fn">قسم مستقل، ولا يدخل في تحديد المستوى الدراسي.</div></div>`;
    }
    if(ctx.cases && ctx.cases.length){
      body += `<div class="sec long"><h2>حالات المتابعة الأكاديمية</h2><table><thead><tr><th>المادة</th><th>وصف الضعف والخطة</th><th class="n">الحالة</th></tr></thead><tbody>${ctx.cases.map(c =>
        `<tr><td>${e(c.subject)}</td><td>${e(c.weakness_description)}${c.plan_description ? '<div class="ev">الخطة: ' + e(c.plan_description) + '</div>' : ''}${c.plan_started_at ? '<div class="ev">بدأت: ' + e(c.plan_started_at) + '</div>' : ''}</td><td class="n">${e(SR_ACASE_LABELS[c.status] || '')}${c.referral_letter_generated ? '<div class="ev">صدر خطاب إحالة</div>' : ''}</td></tr>`).join('')}</tbody></table></div>`;
    }
    if(ctx.positives && ctx.positives.length){
      body += `<div class="sec long"><h2>الملاحظات الإيجابية</h2><table><tbody>${ctx.positives.map(p =>
        `<tr><td style="width:80px">${e(p.note_date)}</td><td>${e(p.note_text || 'ملاحظة إيجابية')}</td></tr>`).join('')}</tbody></table></div>`;
    }
    if(ctx.followups && ctx.followups.length){
      body += `<div class="sec long"><h2>المتابعات المسجلة</h2><table><thead><tr><th>التاريخ</th><th>السبب</th><th class="n">الحالة</th></tr></thead><tbody>${ctx.followups.map(f => {
        const ba = typeof followupBeforeAfter === 'function' ? followupBeforeAfter(f) : { before: null, after: null };
        const nums = (ba.before || ba.after) ? `<div class="ev">قبل: ${e(ba.before || '—')} · بعد: ${e(ba.after || 'لا بيانات كافية')}</div>` : '';
        const next = f.next_step ? `<div class="ev">الخطوة التالية: ${e(f.next_step)}</div>` : '';
        const st = f.status === 'open' ? 'مفتوحة · المراجعة ' + e(f.review_date || '') : e(SR_FOLLOWUP_OUTCOMES[f.outcome] || 'مغلقة');
        return `<tr><td>${e(String(f.created_at || '').slice(0, 10))}</td><td>${e(f.reason_text)}${nums}${next}</td><td class="n">${st}</td></tr>`;
      }).join('')}</tbody></table></div>`;
    }
    if(ctx.reviewHtml) body += ctx.reviewHtml; /* المراجعة قبل الاختبار (app-63) */
    if(ctx.portal) body += srPortalHtml(ctx.portal, ctx.portalNoNote);
    body += `<div class="sec"><h2>الخطوة التالية المتفق عليها</h2><div class="lines"><div></div><div></div><div></div></div></div>`;
    body += srSignHtml('analytical', ctx.to, prefs, teacher);
    body += '<div class="fn">الأرقام وقائع من الرصد داخل الحصة. التغيّر بعد أي متابعة لا يثبت أنها سببه وحده.</div>';
  } else {
    body += srSignHtml('grades', ctx.to, prefs, teacher);
  }
  const head = `<div class="hd"><div class="mo">${logo}</div><div class="tt"><div class="sch">${school ? e(school) : 'اسم المدرسة'}</div><h1>${title}</h1></div><div class="sl">${slogo}</div></div>`;
  const metaHtml = srMetaBox(`${meta('الطالب', ctx.student.name)}${meta('الصف والشعبة', ctx.student.label)}${meta('الفصل الدراسي', `${sem} ${ctx.term ? ctx.term.year : ''}`)}${meta('المعلم', teacher)}${meta('المادة', subject)}${meta('التاريخ', ctx.date)}`);
  return `<style>${SR_CSS}</style><div class="sr">${head}${metaHtml}${kp.length ? `<div class="kp">${kp.join('')}</div>` : ''}${body}<div class="strip"></div></div>`;
}

/* ============ التحميل والتجميع ============ */

/* حدّا الضعف والتفوق (app-29/31) + عتبة التعثر الشديد */
function srRulesNow(){
  const r = typeof gradeAnalysisRulesNow === 'function' ? gradeAnalysisRulesNow() : { pass: 50, edge: 10, top: 90 };
  const sv = typeof gradeSevereNow === 'function' ? gradeSevereNow() : SR_SEVERE_DEFAULT;
  return { pass: Number(r.pass), edge: Number(r.edge), top: Number(r.top), severe: srSevereOf({ pass: r.pass, severe: sv }) };
}

function srToolTypeOf(id){
  const t = typeof customToolById === 'function' ? customToolById(id) : null;
  return t ? t.tool_type : null;
}

/* الخط يُحمَّل عند أول استعمال؛ ننتظره قبل الطباعة وإلا خرج الخط البديل */
async function srEnsureFonts(){
  if(typeof document === 'undefined' || !document.fonts || !document.fonts.load) return;
  try{ await Promise.all(['400', '700'].map(w => document.fonts.load(`${w} 12px 'Helvetica Neue W23 for SKY'`, 'شاهد الأداء الوظيفي'))); } catch(e){ /* الاحتياطي Cairo */ }
}

function srStudentById(id){
  const a = typeof crmStudents !== 'undefined' ? crmStudents.find(s => s.id === id) : null;
  if(a) return a;
  return typeof crmArchivedStudents !== 'undefined' ? (crmArchivedStudents.find(s => s.id === id) || null) : null;
}

/* عدّاد حالات واجبات الطالب المحسوبة (انقضى موعدها أو بدأ رصدها) */
async function srHomeworkCounts(sectionId, term, studentId){
  return srHomeworkCountsFrom(await loadSectionHomework(sectionId, term), studentId, localIsoDate());
}

/* صرفة: نفس العدّاد من واجبات شعبة محمَّلة مرة واحدة (للمقترحات: طالب بعد طالب بلا تحميل متكرر) */
function srHomeworkCountsFrom(hw, studentId, todayIso){
  const counted = countedHomework(hw.homeworks, hw.statusRows, todayIso);
  const idx = homeworkStatusIndex(hw.statusRows);
  const c = { total: counted.length, submitted: 0, partial: 0, late: 0, missing: 0 };
  counted.forEach(h => {
    const st = (idx.get(h.id) && idx.get(h.id).get(studentId)) || 'missing';
    c[st] = (c[st] || 0) + 1;
  });
  return c;
}

/* صفوف البنود ومجموع الطالب من كشف محمَّل — مشتركة بين التقرير ومقترحات المتابعة (app-49)،
   فما يُقترح للمتابعة هو ما يشخّصه التقرير حرفيًا. { rows: [], overall: {} } إن لم يُرصد له شيء */
function srGradeRowsFor(g, studentId, term){
  const d = gradeReportStudentData(g, studentId);
  if(!d || d.pts === null) return { rows: [], overall: {} };
  const caps = { performance: gradeCap('performance'), tests: gradeCap('tests') };
  const testsOn = appToolOn('tests');
  const res = studentGradeResult(g.columns, g.scores, studentId, caps, gradeImproveTests(g, studentId));
  const adm = new Set(gradeAdministeredColumns(g.columns, g.scores, testsOn).map(c => c.id));
  const meas = new Map(g.columns.map(c => [c.id, c.measures || null]));
  const items = res.performance.parts.map(x => Object.assign({}, x, { category: 'performance' }))
    .concat(testsOn ? res.tests.list.map(x => Object.assign({}, x, { category: 'tests' })) : [])
    .map(x => Object.assign({}, x, { measures: meas.get(x.id) || null }))
    .filter(x => x.score !== null || adm.has(x.id));
  const classPctOf = id => {
    const col = g.columns.find(c => c.id === id);
    const list = (g.scores || []).filter(s => s.column_id === id);
    return col && list.length && Number(col.max_score) > 0 ? 100 * list.reduce((a, s) => a + Number(s.score), 0) / list.length / Number(col.max_score) : null;
  };
  const rows = srBuildRows(items, studentId, g.breakdown || null, x => periodCfg(term, periodCompKeyOfColumn(x)), classPctOf, srToolTypeOf).rows;
  const overall = { pts: d.pts, max: d.max, pct: d.pct, incomplete: d.incomplete, classPts: d.classPts };
  return { rows, overall };
}

/* أنشطة تحسين الدرجات للطالب من كشف محمَّل (app-56): ما شارك فيه، وما أُضيف فعلًا لكل بند بعد السقف */
function srImproveData(g, studentId){
  const testsOn = appToolOn('tests');
  const caps = { performance: gradeCap('performance'), tests: gradeCap('tests') };
  const res = studentGradeResult(g.columns, g.scores, studentId, caps, gradeImproveTests(g, studentId));
  /* المتوقف مؤقتًا (لا اختبار/مهمة في الشعبة) لا أثر له فلا يُذكر (م9) */
  const taskOff = !!(g.improve && g.improve.taskSuspended);
  const items = (typeof improveStudentItems === 'function' ? improveStudentItems(g, studentId) : [])
    .filter(x => !x.suspended && (x.target === 'tests' ? testsOn && !res.tests.suspended : !taskOff));
  if(!items.length) return null;
  return {
    items: items.map(x => Object.assign({}, x, { targetLabel: IMPROVE_TARGET_LABELS[x.target] || '' })),
    tests: testsOn ? res.tests.bonus : 0,
    task: gradeImproveTaskApplied(g, studentId),
    testsEmpty: testsOn && !!res.tests.fromEmpty,
    taskEmpty: gradeImproveTaskEmpty(g, studentId)
  };
}

/* حالات المتابعة الأكاديمية للطالب — فلترة teacher_id صريحة */
async function srLoadCases(studentId){
  const { data, error } = await sb.from('academic_cases')
    .select('id, subject, weakness_description, plan_description, status, plan_started_at, referral_letter_generated')
    .eq('teacher_id', currentUser.id).eq('student_id', studentId).order('plan_started_at', { ascending: false });
  if(error) throw error;
  return data || [];
}

/* ============ ما أرسله الطالب من صفحته (STUDENT-PORTAL.md §د) ============
   يدخل التقرير التحليلي بخيار المعلم فقط: تقييمه لنفسه (آخر SR_PORTAL_WEEKS أسابيع)، حلول الواجبات المرفوعة
   لواجبات الفصل المعروض، واتفاقه على المتابعة من صفحته. الرسائل لا تدخل أبدًا (محادثة خاصة بين الطالب ومعلمه). */
const SR_PORTAL_WEEKS = 8;
/* الجدول غير موجود بعد (لم يُشغَّل SQL المرحلة 2 بعد): كأن لا شيء أُرسل، لا خطأ يُفشل التقرير كله */
function srPortalMissing(err){ return !!err && ['42P01', 'PGRST205', 'PGRST200'].includes(err.code); }

/* بداية نافذة التقييم الذاتي: أحد قبل SR_PORTAL_WEEKS أسابيع (بتوقيت الرياض كما يحسبه الخادم) */
function srPortalSince(today){
  const x = new Date((today || localIsoDate()) + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() - x.getUTCDay() - 7 * (SR_PORTAL_WEEKS - 1));
  return x.toISOString().slice(0, 10);
}

/* تحميل واحد لطالب أو لدفعة كاملة (in) — لا استعلامات لكل طالب في تقارير الشعبة.
   التقييم الذاتي بلا فصل في جدوله: يُقرأ فقط حين يكون فصل التقرير هو الفصل المعروض حاليًا (آخر أسابيعه) */
async function srPortalFetch(studentIds, term){
  const uid = currentUser.id;
  const out = { self: [], files: [], hws: [] };
  const cur = typeof crmCurrentTerm === 'function' ? crmCurrentTerm() : null;
  const sameTerm = !!(term && cur && String(cur.year) === String(term.year) && String(cur.semester) === String(term.semester));
  for(const part of chunkArray(studentIds, 100)){
    if(sameTerm){
      const sRes = await sb.from('student_portal_self_assessments').select('student_id, week_start, answers, note')
        .eq('teacher_id', uid).in('student_id', part).gte('week_start', srPortalSince()).order('week_start', { ascending: false });
      if(sRes.error && !srPortalMissing(sRes.error)) throw sRes.error;
      out.self = out.self.concat(sRes.data || []);
    }
    const fRes = await sb.from('student_portal_homework_files').select('student_id, homework_id, review_status')
      .eq('teacher_id', uid).in('student_id', part);
    if(fRes.error && !srPortalMissing(fRes.error)) throw fRes.error;
    out.files = out.files.concat(fRes.data || []);
  }
  const ids = [...new Set(out.files.map(f => f.homework_id).filter(Boolean))];
  if(ids.length && term){
    for(const part of chunkArray(ids, 100)){
      const { data, error } = await sb.from('classroom_homework').select('id, title, due_date')
        .eq('teacher_id', uid).eq('academic_year', term.year).eq('semester', term.semester).in('id', part);
      if(error) throw error;
      out.hws = out.hws.concat(data || []);
    }
  }
  return out;
}

/* صرفة: نصيب طالب واحد من التحميل. الاتفاق من متابعاته الفردية التي وافق عليها من صفحته (لا وجهًا لوجه) */
function srPortalPick(bundle, studentId, followups){
  const out = { self: [], hw: [], agree: [] };
  if(!bundle) return out;
  out.self = bundle.self.filter(r => r && r.student_id === studentId && r.answers && typeof r.answers === 'object')
    .sort((a, b) => String(b.week_start).localeCompare(String(a.week_start))).slice(0, SR_PORTAL_WEEKS);
  const files = bundle.files.filter(f => f && f.student_id === studentId);
  out.hw = bundle.hws.filter(h => files.some(f => f.homework_id === h.id)).map(h => {
    const mine = files.filter(f => f.homework_id === h.id);
    const n = k => mine.filter(f => f.review_status === k).length;
    return { title: h.title || 'واجب', due: h.due_date || '', files: mine.length, accepted: n('accepted'), returned: n('returned'), pending: n('pending') };
  }).sort((a, b) => String(b.due).localeCompare(String(a.due)));
  out.agree = (followups || []).filter(f => f && !f.group_id && f.agreement && f.agreement.mode === 'portal'
    && (f.agreement.status === 'agreed' || f.agreement.status === 'wants_talk'))
    .map(f => ({ date: f.agreement.agreed_on || String(f.created_at || '').slice(0, 10),
      line: typeof faSummaryLine === 'function' ? faSummaryLine(Object.assign({}, f.agreement, { mode: '' })) : '' }))
    .filter(x => x.line);
  return out;
}

async function srPortalData(studentId, term, followups){
  return srPortalPick(await srPortalFetch([studentId], term), studentId, followups);
}

/* متوسط جزء من التقييم الذاتي (c = الالتزام، u = الفهم) بلا اعتماد على تحميل app-60 */
function srSelfAvg(answers, keys){
  const v = keys.map(k => answers && answers[k]).filter(x => [1, 2, 3, 4].includes(x));
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null;
}
const SR_SELF_C = ['c_attend', 'c_hw', 'c_part', 'c_rules'];
const SR_SELF_U = ['u_lessons', 'u_alone', 'u_test'];

function srPortalHtml(p, noNote){
  if(!p || (!p.self.length && !p.hw.length && !p.agree.length)) return '';
  const e = escapeHtml;
  const avg = v => v === null ? '—' : srNum(formatScore(v)) + ' من ' + srNum(4);
  let h = '<div class="sec long"><h2>ما أرسله الطالب من صفحته</h2>';
  if(p.self.length){
    h += `<table><thead><tr><th>تقييمه لنفسه (أسبوع)</th><th class="n">التزامه</th><th class="n">فهمه</th>${noNote ? '' : '<th>ملاحظته</th>'}</tr></thead><tbody>${p.self.map(r =>
      `<tr><td>${e(r.week_start || '')}</td><td class="n">${avg(srSelfAvg(r.answers, SR_SELF_C))}</td><td class="n">${avg(srSelfAvg(r.answers, SR_SELF_U))}</td>${noNote ? '' : `<td>${r.note ? e(r.note) : '<span class="nd">—</span>'}</td>`}</tr>`).join('')}</tbody></table>`;
  }
  if(p.hw.length){
    const st = x => [x.accepted ? 'قُبل ' + srNum(x.accepted) : '', x.returned ? 'أُعيد للتصحيح ' + srNum(x.returned) : '', x.pending ? 'لم يُراجَع ' + srNum(x.pending) : ''].filter(Boolean).join(' · ');
    h += `<table style="margin-top:4px"><thead><tr><th>الواجب (حلّ رفعه)</th><th class="n">الموعد</th><th class="n">الملفات</th><th class="n">المراجعة</th></tr></thead><tbody>${p.hw.map(x =>
      `<tr><td>${e(x.title)}</td><td class="n">${e(x.due || '—')}</td><td class="n">${srNum(x.files)}</td><td class="n">${st(x)}</td></tr>`).join('')}</tbody></table>`;
  }
  if(p.agree.length){
    h += `<table style="margin-top:4px"><thead><tr><th>التاريخ</th><th>اتفاقه على المتابعة من صفحته</th></tr></thead><tbody>${p.agree.map(a =>
      `<tr><td>${e(a.date)}</td><td>${e(a.line)}</td></tr>`).join('')}</tbody></table>`;
  }
  const notes = ['ما كتبه الطالب بنفسه في صفحته، كما كتبه، دون حكم، ولا يدخل في تحديد المستوى.'];
  if(p.self.length) notes.push(`التقييم الذاتي من آخر ${srNum(SR_PORTAL_WEEKS)} أسابيع (من ${srNum(1)} إلى ${srNum(4)}).`);
  return h + `<div class="fn">${notes.join(' ')}</div></div>`;
}

/* يبني HTML تقرير طالب واحد. opts.g = كشف درجات محمَّل (للدفعة)؛ وإلا يُحمَّل كشف شعبته.
   يرجع { html, mark } كما يتوقعه gradeReportRun */
async function srBuildReport(studentId, version, to, opts){
  opts = opts || {};
  const c = await srCollect(studentId, version, opts);
  const { student, term, rows, overall, dx, prefs, rules, extra } = c;
  const analytic = version === 'analytical';
  await srEnsureFonts();
  const label = studentClassLabel(student, crmGradeLevels, crmSections);
  /* ما أرسله الطالب من صفحته (المرحلة 2-د): للنسخة التحليلية فقط، وبخيار المعلم (الأصل بدونه) */
  const wantPortal = analytic && (opts.portal !== undefined ? !!opts.portal : (typeof reportPortalOn === 'function' && reportPortalOn()));
  const portal = !wantPortal ? null : opts.portalPre ? srPortalPick(opts.portalPre, studentId, extra.followups) : await srPortalData(studentId, term, extra.followups);
  /* جولات المراجعة قبل الاختبار (app-63): في التحليلية دائمًا بقرار المالك، خارج الدرجات والتشخيص */
  const reviewHtml = analytic && typeof rvReportFetch === 'function' ? rvReportHtml(opts.reviewPre || await rvReportFetch([studentId], term), studentId) : '';
  const html = buildStudentReportHtml2(Object.assign({
    version, student: { name: student.full_name, label: label.grade + ' — الشعبة ' + label.section }, term, date: localIsoDate(), prefs,
    logo: await gradeReportLogoData(), schoolLogo: await gradeReportSchoolLogoData(), to, rows, rules, overall, dx,
    noDx: opts.noDx !== undefined ? !!opts.noDx : !(typeof reportDxOn === 'function' ? reportDxOn() : true)
  }, extra, { portal, reviewHtml, portalNoNote: !!opts.portalNoNote }));
  return { html, mark: gradeReportMark(prefs, analytic ? 'تقرير أداء الطالب التحليلي' : 'تقرير أداء الطالب', student.full_name) };
}

/* جمع بيانات تقرير طالب واحد (بلا رسم) — يشترك فيه التقرير وصفحة الطالب المنشورة (app-58)، فما يراه الطالب
   هو ما يحسبه تقريره حرفيًا. opts.g = كشف محمَّل، opts.hw = واجبات الشعبة المحمَّلة، opts.profiles/opts.marks = سجلات
   طلاب الشعبة ومستويات معاييرهم (للدفعة: تحميل واحد) */
async function srCollect(studentId, version, opts){
  opts = opts || {};
  const analytic = version === 'analytical';
  const student = srStudentById(studentId);
  if(!student) throw new Error('الطالب غير موجود في السنة المعروضة');
  if(typeof currentUser === 'undefined' || !currentUser) throw new Error('انتهت الجلسة');
  const prefs = gradeReportPrefsNow();
  const rules = srRulesNow();
  let g = opts.g || null;
  if(!g && student.section_id){
    g = await loadCrmGradeSheet(student.section_id);
    if(g && g.error) throw g.error;
  }
  const term = g ? { year: g.year, semester: g.semester } : crmCurrentTerm();
  const gr = g ? srGradeRowsFor(g, studentId, term) : { rows: [], overall: {} };
  const rows = gr.rows, overall = gr.overall;
  let homework = null;
  if(analytic && rows.some(r => r.kind === 'homework')) homework = opts.hw ? srHomeworkCountsFrom(opts.hw, studentId, localIsoDate()) : await srHomeworkCounts(g.sectionId, term, studentId);
  let extra = { attendance: null, incidents: [], positives: [], followups: [], tasks: [], cases: [] };
  let lessonsHeld = 0;
  if(analytic){
    if(!crmIncidentTypes.length) await loadCrmIncidentTypes();
    const data = (opts.profiles && opts.profiles.get(studentId)) || await loadCrmStudentProfileData(student); /* ملاحظات المعلم الخاصة (privateNotes) لا تُستعمل هنا أبدًا */
    lessonsHeld = data.recordedLessons || 0;
    const sum = srAttendanceSummary(data.attendance, data.currentSectionId, data.recordedLessons);
    /* مفاتيح التشغيل كما في بقية التطبيق: أداة موقوفة (الحضور/السلوك) أو ميزة موقوفة (المتابعات/المتابعة الأكاديمية)
       لا يظهر شيء منها في التقرير، ولا يُقرأ جدول الموقوف */
    const toolOn = k => typeof appToolOn === 'function' ? appToolOn(k) : true;
    const follOn = typeof followupsOn === 'function' && followupsOn();
    const acadOn = typeof ACADEMIC_ON !== 'undefined' && ACADEMIC_ON === true;
    extra = {
      attendance: toolOn('attendance') ? { counts: sum.counts, prev: sum.prev, list: sum.list, recorded: data.recordedLessons || 0 } : null,
      incidents: toolOn('behavior') ? (data.incidents || []).slice().sort((a, b) => String(b.incident_date).localeCompare(String(a.incident_date))) : [],
      positives: (data.positives || []).slice().sort((a, b) => String(b.note_date).localeCompare(String(a.note_date))),
      followups: follOn ? (data.followups || []).slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) : [],
      tasks: (data.tasks || []).map(t => { const l = studentTaskLines([t])[0]; return { title: l.title, result: l.result, due: t.due_date || '' }; }),
      cases: acadOn ? await srLoadCases(studentId) : []
    };
  }
  if(analytic && g) extra.rubric = await rubricReportRows(g, studentId, opts.marks && opts.marks.get(studentId));
  if(analytic && g) extra.improve = srImproveData(g, studentId);
  if(analytic && g && typeof srExtraData === 'function') extra.partExtra = srExtraData(g, studentId); /* رصيد المشاركة الزائد (app-57) */
  const testGroups = typeof tlGroupsOf === 'function' ? tlGroupsOf(typeof appFeatures !== 'undefined' ? appFeatures : null, term) : [];
  const dx = srDiagnose({ rows, rules, homework, lessonsHeld, overall, testGroups });
  return { student, g, term, rows, overall, homework, extra, lessonsHeld, dx, prefs, rules };
}

/* ============ التصدير والواجهة ============ */
async function srRun(studentId, version, to, btn, g){
  const st = srStudentById(studentId);
  if(!st) return;
  await gradeReportRun(btn, () => srBuildReport(studentId, version, to, { g }), gradeReportFile(version === 'analytical' ? 'تقرير-طالب-تحليلي' : 'تقرير-طالب', st.full_name));
}

/* نافذة اختيار النسخة (من ملف الطالب ومن صفحته في الكشف) */
function openStudentReportChooser(studentId){
  const st = srStudentById(studentId);
  if(!st) return;
  const toOpts = GA_REPORT_TO.map(f => `<option value="${escapeHtml(f[1])}">${escapeHtml(f[1])}</option>`).join('');
  showInfoModal(`<div class="crm-ga">
    <div style="font-weight:700;margin-bottom:8px;">تقرير الطالب: ${escapeHtml(st.full_name)}</div>
    <button type="button" class="btn btn-primary" style="width:100%;justify-content:center;margin-bottom:6px;" onclick="srChooserGo('${escapeHtml(st.id)}','analytical')">النسخة التحليلية — كل ما يخص الطالب</button>
    <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">الدرجات والتشخيص والتوصيات، مع الحضور والمخالفات والمتابعات والحالات الأكاديمية.</div>
    <button type="button" class="btn btn-outline" style="width:100%;justify-content:center;margin-bottom:6px;" onclick="srChooserGo('${escapeHtml(st.id)}','grades')">نسخة الدرجات — أرقام ومستويات</button>
    <label style="font-size:12px;color:var(--muted);">الموجّه إليها (لنسخة الدرجات؛ اسمها تحت خانة توقيعها)</label>
    <select id="srToSel" class="crm-input" style="width:100%;margin-top:4px;">${toOpts}</select>
    <label class="crm-ga-chk"><input type="checkbox" id="srDxChk"${typeof reportDxOn === 'function' && !reportDxOn() ? '' : ' checked'} onchange="setReportDx(this.checked)"> مع التشخيص والتوصيات (في النسخة التحليلية)</label>
    <label class="crm-ga-chk"><input type="checkbox" id="srPortalChk"${typeof reportPortalOn === 'function' && reportPortalOn() ? ' checked' : ''} onchange="setReportPortal(this.checked)"> مع ما أرسله الطالب من صفحته: تقييمه لنفسه واتفاقه وحلول واجباته (في النسخة التحليلية)</label>
    ${srLinkHintHtml(st)}
  </div>`, '420px');
}

function srChooserGo(studentId, version){
  const sel = document.getElementById('srToSel');
  const to = version === 'grades' && sel && sel.value ? sel.value : null;
  const close = document.getElementById('confirmCancelBtn');
  if(close && close.click) close.click();
  showToast('جارٍ تجهيز التقرير...', 'ok');
  return srRun(studentId, version, to, null, null);
}

/* تنبيه للمعلم على الشاشة فقط (لا في الـPDF الذي قد يصل لولي الأمر): اختبارات الطالب بلا مقارنة بينها */
function srLinkHintHtml(st){
  try{
    if(typeof crmGrades === 'undefined' || !crmGrades || crmGrades.sectionId !== st.section_id || typeof tlComparableClasses !== 'function') return '';
    const mine = new Set((crmGrades.scores || []).filter(x => x.student_id === st.id).map(x => x.column_id));
    const tests = (crmGrades.columns || []).filter(c => c.category === 'tests' && mine.has(c.id)).map(c => ({ name: c.name, measures: c.measures }));
    if(tests.length < 2) return '';
    const groups = tlGroupsOf(appFeatures, { year: crmGrades.year, semester: crmGrades.semester });
    if(tlComparableClasses(tests, groups).length) return '';
    return '<div style="font-size:12px;color:var(--muted);margin-top:10px;line-height:1.7;">اختباراته غير مقارَنة ببعضها. لتظهر مقارنتها في التقرير: عدّل الاختبار واختر «قارنه مع»، أو اختر الشيء نفسه في «ماذا يقيس؟».</div>';
  } catch(e){ return ''; }
}
