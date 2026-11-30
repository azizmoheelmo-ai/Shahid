/* ============================================================
   أوضاع ورقة الحصة: [حضور | مشاركة | واجب | مهمة] (المهمة في app-21)
   ------------------------------------------------------------
   - المشاركة: نقرة على الطالب = +1 مباشرة على عمود "مشاركة" في كشف
     الدرجات (حتى حده)، تُحفظ فورًا بدالة ذرّية في القاعدة (لا تضيع نقرة
     سريعة ثانية ولا نقرة من جهاز آخر). "تراجع" يُلغي آخر نقرة.
   - الواجب: المعلم يضيف الواجب وموعد تسليمه. الأصل "لم يسلّم"، والنقر
     يبدّل: سلّم ← ناقص ← متأخر ← لم يسلّم. يُحفظ فورًا.
   - عمود "واجبات" يُحسب تلقائيًا (لا يُعدّل يدويًا): متوسط الواجبات
     المحسوبة × حد العمود. سلّم 100% · متأخر 75% · ناقص 50% · لم يسلّم 0.
   - الدرجة النهائية تُكتب في الكشف نفسه، فتعمل معها التنبيهات والملخص
     والتقرير ونقل الطالب كما هي.
   ============================================================ */

const HOMEWORK_CYCLE = ['missing', 'submitted', 'partial', 'late'];
const HOMEWORK_LABELS = { missing: 'لم يسلّم', submitted: 'سلّم', partial: 'ناقص', late: 'متأخر' };
const HOMEWORK_CREDIT = { submitted: 1, late: 0.75, partial: 0.5, missing: 0 };

/* ============ دوال صرفة ============ */
function nextHomeworkState(state){
  const i = HOMEWORK_CYCLE.indexOf(state || 'missing');
  return HOMEWORK_CYCLE[(i + 1) % HOMEWORK_CYCLE.length];
}

function homeworkStatusIndex(rows){
  const idx = new Map();
  (rows || []).forEach(r => {
    if(!idx.has(r.homework_id)) idx.set(r.homework_id, new Map());
    idx.get(r.homework_id).set(r.student_id, r.status);
  });
  return idx;
}

/* الواجب يُحسب بعد انقضاء موعده، أو متى بدأ رصده (ولو في يومه) */
function countedHomework(homeworks, statusRows, todayIso){
  const started = new Set((statusRows || []).map(r => r.homework_id));
  return (homeworks || []).filter(h => h.due_date < todayIso || started.has(h.id));
}

function homeworkScoreFor(counted, statusIdx, studentId, max){
  if(!(counted || []).length) return null;
  const sum = counted.reduce((s, h) => {
    const st = statusIdx.get(h.id) && statusIdx.get(h.id).get(studentId);
    return s + (HOMEWORK_CREDIT[st || 'missing'] || 0);
  }, 0);
  return Math.round(100 * (sum / counted.length) * Number(max)) / 100;
}

/* ما يُكتب وما يُحذف في عمود محسوب (واجبات/مهام): wantFn(id) = الدرجة المطلوبة أو null */
function planComputedScoreSync(studentIds, wantFn, existing){
  const upserts = [], deletes = [];
  (studentIds || []).forEach(id => {
    const want = wantFn(id);
    const has = existing.has(id) ? Number(existing.get(id)) : null;
    if(want === null){ if(has !== null) deletes.push(id); return; }
    if(has === null || Math.abs(has - want) > 0.001) upserts.push({ student_id: id, score: want });
  });
  return { upserts, deletes };
}

/* الفترات (app-27): كل واجب في فترته المحفوظة (grade_period؛ القديم بموعده)، ودرجة الفترة من واجباتها، والعمود = معدّل
   الفترات التي فيها واجب محسوب. starts فارغة = فترة واحدة (الحساب القديم تمامًا) */
function homeworkPeriodScores(counted, statusIdx, studentId, max, cfg){
  return periodSplitScores(counted, h => h.due_date, list => homeworkScoreFor(list, statusIdx, studentId, max), cfg);
}

function planHomeworkScoreSync(studentIds, counted, statusIdx, max, existing, cfg){
  return planComputedScoreSync(studentIds, id => homeworkPeriodScores(counted, statusIdx, id, max, cfg).final, existing);
}

function defaultHomeworkId(homeworks, dateIso){
  const list = (homeworks || []).slice().sort((a, b) => a.due_date.localeCompare(b.due_date));
  const today = list.filter(h => h.due_date === dateIso);
  if(today.length) return today[today.length - 1].id;
  const past = list.filter(h => h.due_date < dateIso);
  if(past.length) return past[past.length - 1].id;
  return list.length ? list[0].id : null;
}

function homeworkCounts(statusMap, studentIds){
  const c = { submitted: 0, partial: 0, late: 0, missing: 0 };
  (studentIds || []).forEach(id => { c[(statusMap && statusMap.get(id)) || 'missing']++; });
  return c;
}

/* ============ تحميل ومزامنة عمود الواجبات ============ */
async function loadSectionHomework(sectionId, term){
  const uid = currentUser.id;
  /* فترة كل واجب ثابتة (app-27: grade_period)؛ قبل تحديث القاعدة: بدونها */
  const { data: homeworks, error } = await withGradePeriodCol(col => sb.from('classroom_homework').select('id, title, due_date, created_at' + (col ? ', grade_period' : ''))
    .eq('teacher_id', uid).eq('section_id', sectionId).eq('academic_year', term.year).eq('semester', term.semester)
    .order('due_date', { ascending: true }));
  if(error) throw error;
  let statusRows = [];
  for(const ids of chunkArray((homeworks || []).map(h => h.id), 100)){
    const { data, error: sErr } = await sb.from('classroom_homework_status').select('homework_id, student_id, status')
      .eq('teacher_id', uid).in('homework_id', ids);
    if(sErr) throw sErr;
    statusRows = statusRows.concat(data || []);
  }
  return { homeworks: homeworks || [], statusRows, term };
}

/* يكتب درجات عمود "واجبات" المحسوبة لطلاب الشعبة الحاليين. studentIds
   اختياري لمزامنة طالب واحد بعد نقرة (أسرع). يرمي عند الفشل. */
async function syncHomeworkColumn(column, sectionId, hw, studentIds){
  if(!column) return;
  const uid = currentUser.id;
  const ids = studentIds || crmStudentsOfSection(sectionId).map(s => s.id);
  const { data: rows, error } = await sb.from('classroom_grade_scores').select('student_id, score')
    .eq('teacher_id', uid).eq('column_id', column.id);
  if(error) throw error;
  const existing = new Map((rows || []).map(r => [r.student_id, Number(r.score)]));
  const counted = countedHomework(hw.homeworks, hw.statusRows, localIsoDate());
  const plan = planHomeworkScoreSync(ids, counted, homeworkStatusIndex(hw.statusRows), column.max_score, existing, periodCfg(hw.term || crmCurrentTerm(), 'kind:homework'));
  if(plan.upserts.length){
    const { error: uErr } = await sb.from('classroom_grade_scores').upsert(
      plan.upserts.map(u => ({ teacher_id: uid, column_id: column.id, student_id: u.student_id, score: u.score })),
      { onConflict: 'column_id,student_id' });
    if(uErr) throw uErr;
  }
  if(plan.deletes.length){
    const { error: dErr } = await sb.from('classroom_grade_scores').delete()
      .eq('teacher_id', uid).eq('column_id', column.id).in('student_id', plan.deletes);
    if(dErr) throw dErr;
  }
  if(plan.upserts.length || plan.deletes.length) afterCrmGradesChanged();
}

async function findKindColumn(sectionId, term, kind){
  const { data, error } = await sb.from('classroom_grade_columns').select('id, name, max_score, kind')
    .eq('teacher_id', currentUser.id).eq('section_id', sectionId).eq('academic_year', term.year).eq('semester', term.semester).eq('kind', kind).limit(1);
  if(error) throw error;
  return (data || [])[0] || null;
}

/* ============ مفتاح الأوضاع في ورقة الحصة ============ */
const CRM_SHEET_MODE_LABELS = { attendance: 'حضور', participation: 'مشاركة', homework: 'واجب', task: 'مهمة', test: 'اختبار' };
/* الأدوات المفعّلة فقط (تخصيص التطبيق)؛ أداة واحدة = لا حاجة لمفتاح */
function crmSheetModeSwitchHtml(){
  const m = (crmSheet && crmSheet.mode) || 'attendance';
  const modes = enabledSheetModes();
  if(modes.length < 2) return '';
  /* أسماء الأدوات الخاصة من المعلم — تُهرَّب */
  return `<div class="crm-seg${modes.length > 4 ? ' is-wrap' : ''}">${modes.map(k => `<button class="${m === k ? 'is-on' : ''}" onclick="setCrmSheetMode('${k}')">${escapeHtml(sheetModeLabel(k))}</button>`).join('')}</div>`;
}

/* ============ تذكّر التبويبات داخل نفس الحصة ============
   الرجوع لتبويب فُتح قبل قليل في نفس الورقة فوري من الذاكرة (لا تحميل). الذاكرة فيها كل ما رصده المعلم (النقرات تعدّل حالتها
   مباشرة). لا تحديث في الخلفية: كان سيكتب فوق نقرة جديدة بقيمة قديمة. تُستعمل 5 دقائق فقط، وبنفس الفترات والأقفال، وإلا تحميل جديد.
   تُمسح بإغلاق الورقة (crmSheet جديدة). الحضور حالته في الذاكرة أصلًا فلا يحتاجها. */
const CRM_MODE_CACHE_MS = 5 * 60 * 1000;
const CRM_MODE_STATE = ['part', 'card', 'hw', 'task', 'test', 'rubric', 'help', 'helpOpen', 'perExtra', 'tool'];

/* ما يغيّر شكل التبويب من خارجه: الفترة المعروضة، والأقفال، والحضور (شارة «غائب») — تغيّر أيٌّ منها: تحميل جديد */
function crmModeCacheSig(){ return JSON.stringify([crmSheet && crmSheet.viewPeriods || {}, typeof gradePeriodLocks === 'undefined' ? null : gradePeriodLocks, crmSheet && crmSheet.states || {}]); }

function saveCrmSheetModeCache(s){
  const body = document.getElementById('crmLessonSheetBody');
  if(!s || !body || !s.mode || s.mode === 'attendance' || s.mode === 'none') return;
  const html = body.innerHTML;
  if(!html || /class="loading-state"|class="empty-state">تعذّر التحميل/.test(html)) return; /* لم يكتمل تحميله: لا يُتذكَّر */
  const st = {};
  CRM_MODE_STATE.forEach(f => { st[f] = s[f]; });
  (s.modeCache = s.modeCache || {})[s.mode] = { html, st, sig: crmModeCacheSig(), at: Date.now() };
}

function restoreCrmSheetModeCache(s, mode){
  const c = s.modeCache && s.modeCache[mode];
  const body = document.getElementById('crmLessonSheetBody');
  if(!c || !body || Date.now() - c.at > CRM_MODE_CACHE_MS || c.sig !== crmModeCacheSig()) return false;
  delete s.modeCache[mode];
  body.innerHTML = c.html;
  CRM_MODE_STATE.forEach(f => { s[f] = c.st[f]; });
  s.mode = mode;
  /* القيم من الذاكرة لا من لقطة الشاشة: حفظ انتهى أو فشل بعد مغادرة التبويب يظهر صحيحًا، وخانات الكتابة تُملأ */
  const ids = crmStudentsOfSection(s.sectionId).map(st => st.id);
  if(s.part && (mode === 'participation' || mode.indexOf('tool:') === 0) && document.getElementById('crmPartUndoBtn')) ids.forEach(paintCrmParticipation);
  if(mode === 'homework' && s.hw && s.hw.statuses){ ids.forEach(paintCrmHomework); paintCrmHomeworkCounts(); }
  if(mode === 'task' && s.task && s.task.selectedId && typeof paintCrmTaskAll === 'function'){ paintCrmTaskAll(ids.filter(id => s.task.scores.has(id))); paintCrmTaskCounts(); }
  if(mode === 'test' && s.test){
    if(s.rubric && typeof rubricPaint === 'function') rubricPaint();
    else {
      document.querySelectorAll('.crm-test-input').forEach(inp => {
        const id = inp.getAttribute ? inp.getAttribute('data-student') : (inp.dataset && inp.dataset.student);
        inp.value = s.test.values.has(id) ? formatScore(s.test.values.get(id)) : '';
      });
      if(typeof paintCrmTestCounts === 'function') paintCrmTestCounts();
    }
  }
  return true;
}

function setCrmSheetMode(mode, selectId){
  if(!crmSheet) return;
  if(!enabledSheetModes().includes(mode)) mode = enabledSheetModes()[0] || 'none';
  const from = crmSheet.mode;
  if(from !== mode){
    saveCrmSheetModeCache(crmSheet);
    if(!selectId && restoreCrmSheetModeCache(crmSheet, mode)) return;
  }
  crmSheet.mode = mode;
  if(mode === 'none'){
    document.getElementById('crmLessonSheetBody').innerHTML = `<div class="crm-sheet-head">${crmSheetHeaderText(crmSheet)}</div>
      <div class="empty-state">كل أدوات ورقة الحصة مخفية. فعّل ما تحتاجه من الإعدادات ← تخصيص التطبيق.</div>
      <div class="crm-sheet-bar"><button class="btn btn-outline" style="flex:1;" onclick="closeCrmLessonSheet()">رجوع</button></div>`;
    return;
  }
  const students = crmStudentsOfSection(crmSheet.sectionId);
  if(mode.indexOf('tool:') === 0) return renderCrmToolMode(students, customToolById(mode.slice(5)));
  if(mode === 'participation') return renderCrmParticipation(students);
  if(mode === 'homework') return renderCrmHomework(students);
  if(mode === 'task') return renderCrmTasks(students);
  if(mode === 'test') return renderCrmTestMode(students, selectId);
  renderCrmLessonSheet(students, false);
}

function crmSheetHeaderText(s){
  return `${escapeHtml(crmSectionLabel(s.sectionId))} · ${CRM_WEEKDAY_NAMES[weekdayOfIso(s.dateIso)]} ${s.dateIso.slice(5).replace('-', '/')}${s.period ? ' · الحصة ' + s.period : ''}`;
}

/* ============ وضع المشاركة ============ */
/* toolId: أداة "عدّاد" خاصة (app-23) — لكل أداة سجلها؛ المفتاح ينتهي دومًا بـ شعبة|تاريخ|حصة */
function participationTodayKey(s, toolId, period){
  /* كل فترة بعد الأولى لها سجل نقرات وتراجع مستقل */
  const per = period > 1 ? 'p' + period + ':' : '';
  return 'crm_part:' + (currentUser && currentUser.id) + ':' + per + (toolId ? toolId + ':' : '') + lessonKey(s.sectionId, s.dateIso, s.period);
}

/* حالة المشاركة لكل حصة على هذا الجهاز: عدّاد اليوم + سجل التراجع، فيبقى
   التراجع بعد إغلاق الورقة أو تبديل الوضع ويعود عند فتح نفس الحصة.
   (الصيغة القديمة كانت العدّاد وحده: { studentId: n }) */
const PARTICIPATION_UNDO_MAX = 200;
const PARTICIPATION_KEEP_DAYS = 14;

function readParticipationState(s, toolId, period){
  let raw = null;
  try{ raw = JSON.parse(localStorage.getItem(participationTodayKey(s, toolId, period)) || 'null'); } catch(e){}
  if(raw && typeof raw === 'object' && raw.counts && typeof raw.counts === 'object'){
    return { counts: raw.counts, undo: Array.isArray(raw.undo) ? raw.undo.filter(x => typeof x === 'string') : [] };
  }
  return { counts: (raw && typeof raw === 'object') ? raw : {}, undo: [] };
}

function writeParticipationState(s, p){
  try{
    localStorage.setItem(participationTodayKey(s, p.toolId, p.period), JSON.stringify({ counts: p.today, undo: p.undo.slice(-PARTICIPATION_UNDO_MAX) }));
  } catch(e){}
}

/* تنظيف سجلات الحصص الأقدم من 14 يومًا (المفتاح ينتهي بـ شعبة|تاريخ|حصة) */
function pruneParticipationStates(todayIso){
  try{
    const limit = addDaysIso(todayIso || localIsoDate(), -PARTICIPATION_KEEP_DAYS);
    for(let i = localStorage.length - 1; i >= 0; i--){
      const k = localStorage.key(i);
      if(!k || k.indexOf('crm_part:') !== 0) continue;
      const date = (k.split('|')[1] || '');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < limit) localStorage.removeItem(k);
    }
  } catch(e){}
}

/* tool: أداة "عدّاد" خاصة (app-23) — نفس المحرّك على عمودها */
async function renderCrmParticipation(students, tool){
  const s = crmSheet;
  const mode = tool ? 'tool:' + tool.id : 'participation';
  const body = document.getElementById('crmLessonSheetBody');
  const head = `<div class="crm-sheet-head">${crmSheetHeaderText(s)}</div>${crmSheetModeSwitchHtml()}`;
  body.innerHTML = head + '<div class="loading-state">جارٍ التحميل...</div>';
  const token = s.token;
  let column = null, scores = new Map(), capError = null, extra = null;
  /* الرصد دائمًا بدرجة فترة (app-27) — بفترة واحدة: الأولى؛ وفترة الحصة من إعداد المكوّن */
  const pinfo = sheetPeriodInfo(s);
  const period = pinfo ? pinfo.period : 1;
  try{
    if(tool){
      const r = await ensureToolColumn(tool, s.sectionId, crmCurrentTerm());
      column = r.column || null;
      capError = r.error ? r : null;
    } else {
      column = await findKindColumn(s.sectionId, crmCurrentTerm(), 'participation');
    }
    if(column){
      /* الدرجات ودرجات الفترات معًا (لا واحدة بعد الأخرى) */
      /* رصيد الفترة الزائد (app-57): null قبل تحديث القاعدة (فالنقرة على المكتملة كما كانت)، وفشله لا يمنع الورقة */
      const [{ data, error }, rows, ex] = await Promise.all([
        sb.from('classroom_grade_scores').select('student_id, score').eq('teacher_id', currentUser.id).eq('column_id', column.id),
        loadPeriodRows(column.id),
        typeof loadGradeExtraAvail === 'function' ? loadGradeExtraAvail(column.id, period).catch(() => null) : Promise.resolve(null)]);
      if(error) throw error;
      extra = ex;
      /* فتح الورقة لا يكتب أي درجة: الفارغ يبقى فارغًا حتى يُرصد أو يُعبَّأ بزر صريح */
      scores = currentPeriodScores(new Map((data || []).map(r => [r.student_id, Number(r.score)])), rows, period);
    }
  } catch(e){
    if(crmSheet !== s || s.token !== token || s.mode !== mode) return;
    body.innerHTML = head + `<div class="empty-state">تعذّر التحميل. <button class="btn btn-outline crm-mini-btn" onclick="setCrmSheetMode('${mode}')">إعادة المحاولة</button></div>`;
    return;
  }
  if(crmSheet !== s || s.token !== token || s.mode !== mode) return; /* غيّر الوضع أو أغلق الورقة أثناء التحميل */
  if((sheetPeriodInfo(s) || { period: 1 }).period !== period) return; /* بدّل الفترة أثناء التحميل: رسمها الأحدث يكفي */
  if(!column && capError){
    body.innerHTML = head + `<div class="empty-state">${toolCapMessage(tool, capError.remaining).replace('الرصد يُحفظ ولا يُحسب في الكشف حتى', 'لا يمكن الرصد حتى')}</div>
      <div class="crm-sheet-bar"><button class="btn btn-outline" style="flex:1;" onclick="closeCrmLessonSheet()">رجوع</button></div>`;
    return;
  }
  if(!column){
    body.innerHTML = head + `<div class="empty-state">لا عمود "مشاركة" في كشف درجات هذه الشعبة لهذا الفصل.
      <button class="btn btn-outline crm-mini-btn" onclick="closeCrmLessonSheet();switchCrmTab('grades')">فتح كشف الدرجات</button></div>`;
    return;
  }
  const saved = readParticipationState(s, tool ? tool.id : null, period);
  s.part = { column, scores, extra, today: saved.counts, undo: saved.undo, queue: new Map(), toolId: tool ? tool.id : null, full: false, step: 1, period,
    chgKey: `part:${tool ? tool.id : column.id}:${lessonKey(s.sectionId, s.dateIso, s.period)}:${period}` };
  /* الشارة والشرح للمكوّن الذي له أكثر من فترة */
  const shown = pinfo && pinfo.cfg.n > 1 ? period : null;
  const lockKey = crmSheetLockedKey(s, period);
  s.part.locked = !!lockKey;
  const max = formatScore(column.max_score);
  const counted = shown && shown <= (countedPeriodsOf(pinfo.cfg) || pinfo.cfg.n);
  s.card = { kind: 'part', fill: [[Number(column.max_score), `الدرجة كاملة (${max})`], [0, '0']], help: [
    '<b>+</b> يزيد درجة، و<b>−</b> ينقص درجة، ويُحفظ فورًا.',
    `الدرجة من <b>${max}</b>، و«—» يعني لم يُرصد له بعد.`,
    shown ? `الرصد الآن في <b>${PERIOD_NAMES[shown]}</b>، و${counted ? `درجة «${escapeHtml(column.name)}» في الكشف = معدّل الفترات.` : 'تدخل درجة الكشف عند انتهائها.'}`
      : `ما ترصده هنا هو درجة «${escapeHtml(column.name)}» في الكشف.`,
    '«تعبئة الباقين» تعطي من بلا درجة فقط، ولا تغيّر من له درجة.',
    ...(extra ? ['<b>+</b> لمن اكتملت درجته يُحفظ <b>رصيدًا</b> له، تُرحّله لأي بند من كشف الدرجات ← ＋ ← «رصيد المشاركة الزائد».'] : []),
    ...(shown ? ['لعرض فترة أخرى ورصدها: اضغط اسمها أعلى الورقة. ولبدء التالية: «＋ ابدأ».'] : [])] };
  body.innerHTML = `<div class="crm-sheet-head">${crmSheetHeaderText(s)}</div>${crmSheetModeSwitchHtml()}
    ${crmSheetCardHtml(s, lockKey, shown)}
    <div class="crm-att-grid">
      ${students.map(st => `<div class="crm-att-cell">
        <div class="crm-att-btn crm-part-tile${crmAbsentClass(s, st.id)}" id="crmPart_${st.id}">
          <span class="crm-att-name"><span class="crm-att-nm">${escapeHtml(st.full_name)}</span><span class="crm-absent-badge">غائب</span><span class="crm-part-chip"></span><span class="crm-part-xtra"></span></span>
          <span class="crm-part-step">
            <button type="button" class="crm-part-plus" aria-label="+1 ${escapeHtml(st.full_name)}" onclick="tapCrmParticipation('${st.id}', 1)">+</button>
            <span class="crm-part-val"></span>
            <button type="button" class="crm-part-minus" aria-label="−1 ${escapeHtml(st.full_name)}" onclick="tapCrmParticipation('${st.id}', -1)">−</button>
          </span>
        </div>
      </div>`).join('')}
    </div>
    <div class="crm-sheet-bar">
      ${crmSheetFinishBtnHtml()}
      <button class="btn btn-outline" id="crmPartUndoBtn" style="flex:1;" onclick="undoCrmParticipation()" disabled>↶ تراجع</button>
      <button class="btn btn-outline" onclick="closeCrmLessonSheet()">رجوع</button>
    </div>`;
  students.forEach(st => paintCrmParticipation(st.id));
  crmPartCardPaint();
}

function paintCrmParticipation(studentId){
  const s = crmSheet;
  const btn = document.getElementById('crmPart_' + studentId);
  if(!btn || !s || !s.part) return;
  /* من الكاملة ولم يُرصد له في هذه الفترة: يُعرض كاملًا (لا يُكتب حتى تنتهي) */
  const score = s.part.scores.has(studentId) ? s.part.scores.get(studentId) : (s.part.full ? Number(s.part.column.max_score) : null);
  /* صافي تغيّر اليوم: today يعدّ النقرات باتجاه الوضع (+1، أو −1 لمن يبدأ من الكاملة) */
  const net = (s.part.today[studentId] || 0) * (s.part.step || 1);
  btn.querySelector('.crm-part-val').innerHTML =
    `<b>${score === null ? '—' : formatScore(score)}</b><span class="crm-grade-max"> / ${formatScore(s.part.column.max_score)}</span>`;
  const chip = btn.querySelector('.crm-part-chip');
  if(chip) chip.innerHTML = net ? `<b class="crm-part-today${net < 0 ? ' is-minus' : ''}" dir="ltr">${net < 0 ? '−' : '+'}${Math.abs(net)}</b>` : '';
  /* رصيده الزائد في هذه الفترة (app-57) */
  const xtra = btn.querySelector('.crm-part-xtra');
  const xv = s.part.extra ? s.part.extra.get(studentId) || 0 : 0;
  if(xtra) xtra.innerHTML = xv > 0 ? `<b class="crm-part-xbadge" title="رصيد زائد بعد اكتمال الدرجة — يُرحَّل من كشف الدرجات">رصيد <bdi dir="ltr">+${formatScore(xv)}</bdi></b>` : '';
  btn.classList.toggle('is-full', score !== null && score >= Number(s.part.column.max_score));
  btn.classList.toggle('is-absent', !!crmAbsentClass(s, studentId));
  const undo = document.getElementById('crmPartUndoBtn');
  if(undo) undo.disabled = !s.part.undo.length;
  crmPartCardPaint(); /* كم رُصد وزر «تعبئة الباقين» */
}

/* النقرات على نفس الطالب تُرسل بالتتابع (لا تتقاطع) — والقاعدة تجمعها ذرّيًا */
/* kind: 'tap' (نقرة + أو −) أو 'undo' (تراجع عنها) — لإرجاع العرض والسجل بدقة عند الفشل */
/* via: 'extra' = النقرة على الرصيد الزائد (app-57: + لمن اكتملت درجته، أو − لمن له رصيد)، وإلا على الدرجة */
function queueCrmParticipation(studentId, delta, kind, via){
  const s = crmSheet;
  const p = s.part;
  dismissCrmJustStarted(s);
  const prev = p.queue.get(studentId) || Promise.resolve();
  if(via === 'extra') return queueCrmPartExtra(s, p, prev, studentId, delta, kind);
  const next = prev.then(async () => {
    /* "يبدأ من الكاملة": الصفر درجة حقيقية لا "لم تُرصد" (وإلا أُعيد للكاملة).
       المشاركة: النقرة على درجة الفترة، والقاعدة تحدّث معدّل الكشف */
    const { data, error } = p.period
      ? await sb.rpc('increment_period_score', { p_column_id: p.column.id, p_student_id: studentId, p_period: p.period, p_delta: delta, p_full: !!p.full })
      : await sb.rpc('increment_grade_score', p.full
        ? { p_column_id: p.column.id, p_student_id: studentId, p_delta: delta, p_keep_zero: true }
        : { p_column_id: p.column.id, p_student_id: studentId, p_delta: delta });
    if(error) throw error;
    crmLogSaved(p, [studentId]);
    crmLogTouch(p, studentId);
    if(typeof invalidateAttention === 'function') invalidateAttention(); /* الدرجة تغيّرت: بطاقات الدرجات تُحسب من جديد عند الحاجة */
    if(crmSheet === s && s.part === p){
      const v = Number(data);
      if(v === 0 && delta < 0 && !p.full) p.scores.delete(studentId); else p.scores.set(studentId, v);
      paintCrmParticipation(studentId);
    }
  }).catch(e => {
    markCrmSheetFailure();
    const isTap = kind !== 'undo';
    crmLogFailed(p, [studentId], (isTap ? 'نقرة لم تُحفظ' : 'تراجع لم يُحفظ') + ' (' + (e.message || 'خطأ بالاتصال') + ')');
    showToast((isTap ? 'لم تُحفظ النقرة: ' : 'لم يُحفظ التراجع: ') + gradeSaveErrorText(e), 'error');
    /* إرجاع كل أثر العرض المتفائل: الدرجة والعدّاد وسجل التراجع. لو بقيت نقرة
       فاشلة في السجل، أنقص "تراجع" لاحقًا درجة حقيقية لم تُضف أصلًا */
    const cur = p.scores.has(studentId) ? p.scores.get(studentId) : 0;
    const back = cur - delta;
    if(back <= 0 && delta > 0 && !p.full) p.scores.delete(studentId); else p.scores.set(studentId, Math.max(0, Math.min(Number(p.column.max_score), back)));
    /* اتجاه النقرة الأصلية: النقرة نفسها، أو عكس التراجع */
    const dir = isTap ? delta : -delta;
    const entry = participationUndoEntry(p, studentId, dir);
    p.today[studentId] = (p.today[studentId] || 0) + (isTap ? -1 : 1) * (dir === (p.step || 1) ? 1 : -1);
    if(isTap){
      const i = p.undo.lastIndexOf(entry);
      if(i !== -1) p.undo.splice(i, 1);
    } else {
      p.undo.push(entry);
    }
    writeParticipationState(s, p);
    if(crmSheet === s && s.part === p) paintCrmParticipation(studentId);
  });
  p.queue.set(studentId, next);
  return next;
}

/* سجل التراجع: النقرة باتجاه الوضع تُحفظ بمعرّف الطالب وحده (كالصيغة القديمة المحفوظة على
   الأجهزة)، والنقرة المعاكسة بـ"~" قبله — فيُعرف عند التراجع ماذا يُعكس */
/* نقرة على الرصيد الزائد (app-57): القاعدة تقرّر ذرّيًا (الدرجة اكتملت ← الرصيد، وإلا الدرجة) وترجع الحالتين */
function queueCrmPartExtra(s, p, prev, studentId, delta, kind){
  const next = prev.then(async () => {
    const { data, error } = await sb.rpc('tap_period_extra', { p_column_id: p.column.id, p_student_id: studentId, p_period: p.period || 1, p_delta: delta, p_full: !!p.full });
    if(error) throw error;
    crmLogSaved(p, [studentId]);
    crmLogTouch(p, studentId);
    if(typeof invalidateAttention === 'function') invalidateAttention();
    if(crmSheet === s && s.part === p && data){
      const v = data.score === null || data.score === undefined ? null : Number(data.score);
      if(v === null || (v === 0 && !p.full && data.to === 'score' && delta < 0)) p.scores.delete(studentId); else p.scores.set(studentId, v);
      if(p.extra){ const x = Number(data.extra) || 0; if(x > 0) p.extra.set(studentId, x); else p.extra.delete(studentId); }
      paintCrmParticipation(studentId);
    }
  }).catch(e => {
    markCrmSheetFailure();
    const isTap = kind !== 'undo';
    const missing = typeof gradeExtraRpcMissing === 'function' && gradeExtraRpcMissing(e);
    crmLogFailed(p, [studentId], (isTap ? 'نقرة لم تُحفظ' : 'تراجع لم يُحفظ') + ' (' + (e.message || 'خطأ بالاتصال') + ')');
    showToast(missing ? 'حفظ الزيادة بعد اكتمال الدرجة يحتاج تحديث قاعدة البيانات أولًا' : (isTap ? 'لم تُحفظ النقرة: ' : 'لم يُحفظ التراجع: ') + gradeSaveErrorText(e), 'error');
    /* إرجاع أثر العرض المتفائل: الرصيد والعدّاد وسجل التراجع */
    if(p.extra){ const back = (p.extra.get(studentId) || 0) - delta; if(back > 0) p.extra.set(studentId, back); else p.extra.delete(studentId); }
    if(missing) p.extra = null; /* لا رصيد حتى يُحدَّث الملف: + على المكتملة تعود كما كانت */
    const dir = isTap ? delta : -delta;
    const entry = participationUndoEntry(p, studentId, dir);
    p.today[studentId] = (p.today[studentId] || 0) + (isTap ? -1 : 1) * (dir === (p.step || 1) ? 1 : -1);
    if(isTap){
      const i = p.undo.lastIndexOf(entry);
      if(i !== -1) p.undo.splice(i, 1);
    } else {
      p.undo.push(entry);
    }
    writeParticipationState(s, p);
    if(crmSheet === s && s.part === p) paintCrmParticipation(studentId);
  });
  p.queue.set(studentId, next);
  return next;
}

/* أين تذهب نقرة delta (+1/−1) لهذا الطالب: 'extra' (الرصيد الزائد) أو 'score' (الدرجة) */
function crmPartVia(p, studentId, delta){
  if(!p.extra) return 'score';
  const max = Number(p.column.max_score);
  const cur = p.scores.has(studentId) ? p.scores.get(studentId) : (p.full ? max : null);
  if(delta > 0) return cur !== null && cur >= max ? 'extra' : 'score';
  return (p.extra.get(studentId) || 0) > 0 ? 'extra' : 'score';
}

function participationUndoEntry(p, studentId, dir){
  return dir === (p.step || 1) ? studentId : '~' + studentId;
}

/* dir: +1 أو −1 (زرّا المستطيل)؛ بلا dir = اتجاه الوضع */
/* سطر التعبئة الصريحة (بدل «يبدأ من» الملغى) — يُستعمل في كل أوراق الرصد. buttons: [[نص، استدعاء]] */
function crmFillRowHtml(label, buttons){
  return `<div class="crm-fill-row"><span>${escapeHtml(label)}:</span>${buttons.map(([t, call]) =>
    `<button type="button" class="btn btn-outline crm-mini-btn crm-fill-btn" onclick="${call}">${escapeHtml(t)}</button>`).join('')}</div>`;
}
/* ============ بطاقة أعلى ورقة الرصد (3.62) ============
   الفترة (تفتح نافذة الفترات) · كم رُصد · زر واحد «تعبئة الباقين» (يظهر فقط إن بقي أحد) · «؟» للشرح بدل نصوص دائمة.
   s.card = { help: [html…], fill: [[value, label]…], kind: 'part'|'tool', total } */
function crmSheetCardHtml(s, lockKey, lockPeriod){
  const chip = crmPeriodChipHtml(s) || '<span></span>';
  return `<div class="csc" id="crmSheetCard">
    <div class="csc-l1">${chip}<button type="button" class="csc-q" aria-label="كيف تعمل هذه الورقة؟" aria-expanded="false" onclick="toggleCrmSheetHelp()">؟</button></div>
    ${crmStartSlotHtml(s)}
    <div class="csc-l2"><div class="csc-cnt" id="crmCardCount"></div><span id="crmCardFill"></span></div>
    <div class="csc-sub" id="crmToolCounts"></div>
    <div class="csc-bar"><i id="crmCardBar"></i></div>
    <div id="crmPerState">${lockKey ? crmLockBannerHtml(lockKey, lockPeriod) : crmSheetOpenBannerHtml(s)}</div>
  </div>
  <div id="crmSheetHelp" class="csc-help" style="display:none;"></div>
  <div id="crmFillPanel" class="csc-fill" style="display:none;"></div>`;
}

function paintCrmSheetCard(recorded, total, locked){
  const s = crmSheet;
  const cnt = document.getElementById('crmCardCount');
  if(!cnt || !s || !s.card) return;
  const missing = Math.max(0, total - recorded);
  cnt.innerHTML = `<small>رُصد</small> ${recorded} <small>من ${total}</small>${missing ? '' : ' <small class="csc-ok">✓</small>'}`;
  const bar = document.getElementById('crmCardBar');
  if(bar) bar.style.width = (total ? Math.round(100 * recorded / total) : 0) + '%';
  const fill = document.getElementById('crmCardFill');
  if(fill) fill.innerHTML = !locked && missing
    ? `<button type="button" class="csc-fillb crm-fill-btn" onclick="openCrmFillPanel()">${missing === 1 ? 'تعبئة الطالب الباقي' : `تعبئة الـ${missing} الباقين`}</button>` : '';
  s.card.missing = missing;
  if(!missing || locked) closeCrmFillPanel();
}

function toggleCrmSheetHelp(){
  const s = crmSheet;
  const box = document.getElementById('crmSheetHelp');
  /* الشرح في s.card.help (المشاركة/الأدوات) أو s.help (الواجب/المهمة) */
  /* المصدر بحسب الوضع الحالي: s.card يبقى من المشاركة بعد التبديل للواجب في نفس الحصة (كان يُعرض شرحها في الواجب) */
  const own = s && (s.mode === 'homework' || s.mode === 'task');
  const src = !s ? null : own ? (s.help ? s : null) : (s.card && s.card.help ? s.card : null);
  if(!box || !src) return;
  const open = !src.helpOpen; /* حالة صريحة (لا يُعتمد على style قبل أول رسم) */
  src.helpOpen = open;
  box.innerHTML = open ? `<button type="button" class="csc-x" aria-label="إغلاق" onclick="toggleCrmSheetHelp()">✕</button><b>كيف تعمل هذه الورقة؟</b>
    <ul>${src.help.map(h => `<li>${h}</li>`).join('')}</ul>${crmHelpPeriodsLinkHtml(s)}` : '';
  box.style.display = open ? 'block' : 'none';
  const q = document.querySelector('.csc-q');
  if(q) q.setAttribute('aria-expanded', String(open));
}

function openCrmFillPanel(){
  const s = crmSheet;
  const box = document.getElementById('crmFillPanel');
  if(!box || !s || !s.card || !s.card.missing) return;
  s.card.pick = s.card.fill[0][0];
  const n = s.card.missing;
  box.innerHTML = `<div class="csc-fill-t">${n === 1 ? 'طالب واحد' : n === 2 ? 'طالبان' : n + ' طلاب'} بلا ${s.card.kind === 'tool' && s.tool && s.tool.tool.tool_type === 'status' ? 'رصد' : 'درجة'} — ${n === 1 ? 'أعطِه' : 'أعطِهم'}:</div>
    <div class="tlx-seg" id="crmFillSeg">${s.card.fill.map(([v, l], i) => `<button type="button" class="${i ? '' : 'is-on'}" aria-pressed="${!i}" onclick="pickCrmFill(${i})">${escapeHtml(l)}</button>`).join('')}</div>
    <button type="button" class="tlx-btn is-navy crm-fill-btn" style="margin-top:8px;" onclick="confirmCrmFill()">تأكيد</button>
    <button type="button" class="tlx-btn is-ghost" style="margin-top:6px;" onclick="closeCrmFillPanel()">إلغاء</button>
    <div class="csc-fill-n">من له ${s.card.kind === 'tool' && s.tool && s.tool.tool.tool_type === 'status' ? 'رصد' : 'درجة'} لا يتغيّر.</div>`;
  box.style.display = 'block';
}
function pickCrmFill(i){
  const s = crmSheet;
  if(!s || !s.card || !s.card.fill[i]) return;
  s.card.pick = s.card.fill[i][0];
  document.querySelectorAll('#crmFillSeg button').forEach((b, j) => { b.className = j === i ? 'is-on' : ''; b.setAttribute('aria-pressed', String(j === i)); });
}
function closeCrmFillPanel(){
  const box = document.getElementById('crmFillPanel');
  if(box){ box.style.display = 'none'; box.innerHTML = ''; }
}
async function confirmCrmFill(){
  const s = crmSheet;
  if(!s || !s.card || s.card.pick === undefined) return;
  const v = s.card.pick;
  closeCrmFillPanel();
  if(s.card.kind === 'part') await fillCrmParticipationEmpty(v, true);
  else if(s.card.kind === 'tool' && typeof fillCrmToolEmpty === 'function') await fillCrmToolEmpty(v);
}

function crmPartCardPaint(){
  const s = crmSheet, p = s && s.part;
  if(!p) return;
  const ids = crmStudentsOfSection(s.sectionId).map(x => x.id);
  paintCrmSheetCard(ids.filter(id => p.scores.has(id)).length, ids.length, p.locked);
}

function setCrmFillBusy(on){
  document.querySelectorAll('.crm-fill-btn').forEach(b => { b.disabled = on; });
}

/* «أعطِه 10 / 0» لمن لا درجة له في فترة الورقة: كأنه رصد يدوي (لا يمسّ من له درجة، ويُحفظ في سجل الدرجات) */
let crmPartFillBusy = false;
async function fillCrmParticipationEmpty(value, confirmed){
  const s = crmSheet;
  const p = s && s.part;
  if(!p || crmPartFillBusy) return;
  if(p.locked){ crmLockedToast(); return; }
  const ids = crmStudentsOfSection(s.sectionId).map(x => x.id).filter(id => !p.scores.has(id));
  if(!ids.length){ showToast('لا أحد بلا درجة', 'ok'); return; }
  const where = p.period > 1 ? ' في ' + PERIOD_NAMES[p.period] : '';
  if(!confirmed && !(await showConfirm(`أعطِ ${ids.length === 1 ? 'طالبًا واحدًا' : ids.length + ' طلاب'} بلا درجة${where} ${formatScore(value)} من ${formatScore(p.column.max_score)} في "${p.column.name}"؟ تُكتب كأنك رصدتها بيدك، ولا تمسّ من له درجة.`))) return;
  if(crmSheet !== s || s.part !== p || crmPartFillBusy) return; /* أُغلقت الورقة أو تغيّرت أثناء السؤال */
  crmPartFillBusy = true;
  setCrmFillBusy(true);
  try{
    await Promise.all(ids.map(id => p.queue.get(id)).filter(Boolean)); /* نقرة معلّقة لنفس الطالب تسبق التعبئة */
    const missing = ids.filter(id => !p.scores.has(id));
    const done = await fillPeriodScoresMissing(p.column, missing, p.period, value);
    if(crmSheet === s && s.part === p){ done.forEach(id => { p.scores.set(id, Number(value)); paintCrmParticipation(id); }); crmPartCardPaint(); }
    if(typeof afterCrmGradesChanged === 'function') afterCrmGradesChanged();
    showToast(`سُجّل ${formatScore(value)} لمن لا درجة له (${done.length}) ✓`, 'ok');
  } catch(e){
    markCrmSheetFailure();
    showToast('تعذّر الحفظ: ' + gradeSaveErrorText(e), 'error');
    if(crmSheet === s) setCrmSheetMode(s.mode);
  } finally {
    crmPartFillBusy = false;
    setCrmFillBusy(false);
  }
}

function tapCrmParticipation(studentId, dir){
  const s = crmSheet;
  if(!s || !s.part) return;
  const p = s.part;
  if(p.locked){ crmLockedToast(); return; }
  const max = Number(p.column.max_score);
  const step = p.step || 1; /* اتجاه الوضع: +1 (يبدأ من 0) أو −1 (يبدأ من الكاملة) */
  dir = dir === 1 || dir === -1 ? dir : step;
  const cur = p.scores.has(studentId) ? p.scores.get(studentId) : (p.full ? max : 0);
  const via = crmPartVia(p, studentId, dir);
  if(via === 'extra'){
    /* app-57: + لمن اكتملت درجته يُحفظ رصيدًا، و− لمن له رصيد يُنقصه أولًا */
    const x = (p.extra.get(studentId) || 0) + dir;
    if(x > 0) p.extra.set(studentId, x); else p.extra.delete(studentId);
    p.today[studentId] = (p.today[studentId] || 0) + (dir === step ? 1 : -1);
    p.undo.push(participationUndoEntry(p, studentId, dir));
    writeParticipationState(s, p);
    paintCrmParticipation(studentId);
    if(dir > 0 && !p.extraHinted){ p.extraHinted = true; showToast('اكتملت درجته، فحُفظت الزيادة رصيدًا له — رحّلها من كشف الدرجات', 'ok'); }
    queueCrmParticipation(studentId, dir, 'tap', 'extra');
    return;
  }
  if(dir > 0 && cur >= max){ showToast(`اكتملت درجة "${p.column.name}" لهذا الطالب`, 'ok'); return; }
  if(dir < 0 && cur <= 0){ showToast(`درجة "${p.column.name}" لهذا الطالب صفر`, 'ok'); return; }
  p.scores.set(studentId, Math.max(0, Math.min(max, cur + dir))); /* عرض فوري */
  p.today[studentId] = (p.today[studentId] || 0) + (dir === step ? 1 : -1);
  p.undo.push(participationUndoEntry(p, studentId, dir));
  writeParticipationState(s, p);
  paintCrmParticipation(studentId);
  queueCrmParticipation(studentId, dir, 'tap');
}

function undoCrmParticipation(){
  const s = crmSheet;
  if(!s || !s.part || !s.part.undo.length) return;
  const p = s.part;
  if(p.locked){ crmLockedToast(); return; }
  const entry = p.undo.pop();
  const opposite = entry.charAt(0) === '~';
  const studentId = opposite ? entry.slice(1) : entry;
  const step = p.step || 1;
  const dir = opposite ? -step : step; /* اتجاه النقرة التي نتراجع عنها */
  if(crmPartVia(p, studentId, -dir) === 'extra'){
    const x = (p.extra.get(studentId) || 0) - dir;
    if(x > 0) p.extra.set(studentId, x); else p.extra.delete(studentId);
    p.today[studentId] = (p.today[studentId] || 0) - (opposite ? -1 : 1);
    writeParticipationState(s, p);
    paintCrmParticipation(studentId);
    queueCrmParticipation(studentId, -dir, 'undo', 'extra');
    return;
  }
  const cur = p.scores.has(studentId) ? p.scores.get(studentId) : (p.full ? Number(p.column.max_score) : 0);
  const back = cur - dir;
  if(back <= 0 && dir > 0 && !p.full) p.scores.delete(studentId); else p.scores.set(studentId, Math.max(0, Math.min(Number(p.column.max_score), back)));
  p.today[studentId] = (p.today[studentId] || 0) - (opposite ? -1 : 1);
  writeParticipationState(s, p);
  paintCrmParticipation(studentId);
  queueCrmParticipation(studentId, -dir, 'undo');
}

/* ============ الطالب الغائب (المشاركة والأدوات) ============ */
/* مسجّل غائب في الحصة: عليه "غائب" بلون واضح، ويُرصد له + و− عاديًا بلا سؤال
   (حضوره يُغيَّر من تبويب "حضور" فقط) */
function crmAbsentClass(s, studentId){
  return s && s.states && s.states[studentId] === 'absent' ? ' is-absent' : '';
}

/* سطر المبدّل مع «؟» في آخره (ورقة الواجب/المهمة)؛ بفترة واحدة: «؟» وحده. ومكان الشرح تحته */
function crmSheetQRowHtml(s){
  const q = '<button type="button" class="csc-q" aria-label="كيف تعمل هذه الورقة؟" aria-expanded="false" onclick="toggleCrmSheetHelp()">؟</button>';
  s.helpOpen = false;
  return (crmPeriodChipHtml(s, q) || `<div class="crm-per-bar crm-per-bar-q">${q}</div>`) + '<div id="crmSheetHelp" class="csc-help" style="display:none;"></div>';
}

/* ============ وضع الواجب ============ */
async function renderCrmHomework(students, selectId){
  const s = crmSheet;
  const body = document.getElementById('crmLessonSheetBody');
  const head = `<div class="crm-sheet-head">${crmSheetHeaderText(s)}</div>${crmSheetModeSwitchHtml()}`;
  body.innerHTML = head + '<div class="loading-state">جارٍ التحميل...</div>';
  const token = s.token;
  const term = crmCurrentTerm();
  let hw, column;
  try{
    [hw, column] = await Promise.all([loadSectionHomework(s.sectionId, term), findKindColumn(s.sectionId, term, 'homework')]);
  } catch(e){
    if(crmSheet !== s || s.token !== token || s.mode !== 'homework') return;
    body.innerHTML = head + `<div class="empty-state">تعذّر التحميل. <button class="btn btn-outline crm-mini-btn" onclick="setCrmSheetMode('homework')">إعادة المحاولة</button></div>`;
    return;
  }
  if(crmSheet !== s || s.token !== token || s.mode !== 'homework') return;
  /* بفترات: القائمة واجبات الفترة المعروضة فقط (بموعد التسليم)، والمبدّل أعلاها */
  const pf = sheetPeriodFilter(s, 'kind:homework', hw.homeworks, h => h.due_date, selectId);
  const list = pf.list;
  const top = `<div class="crm-sheet-head">${crmSheetHeaderText(s)}</div>${crmSheetModeSwitchHtml()}${crmSheetQRowHtml(s)}${crmStartSlotHtml(s)}${crmSheetPeriodStateHtml(s)}`;
  const selectedId = (selectId && list.some(h => h.id === selectId)) ? selectId : defaultHomeworkId(list, s.dateIso);
  s.hw = { data: hw, column, selectedId, queue: new Map(), term, chgKey: 'hw:' + selectedId };
  if(!list.length){
    body.innerHTML = top + `<div class="empty-state">${hw.homeworks.length ? `لا واجبات في ${PERIOD_NAMES[pf.period]}.` : 'لا واجبات لهذه الشعبة بعد.'}</div>
      <button class="btn btn-primary" style="width:100%;justify-content:center;" onclick="openCrmHomeworkModal()">+ واجب جديد</button>
      <div class="crm-sheet-bar"><button class="btn btn-outline" style="flex:1;" onclick="closeCrmLessonSheet()">رجوع</button></div>`;
    return;
  }
  const statuses = homeworkStatusIndex(hw.statusRows).get(selectedId) || new Map();
  /* الشرح الدائم انتقل داخل «؟» (يُقرأ مرة: الورقة اليومية لما يُستعمل كل حصة) */
  s.help = [
    ...(pf.on ? ['كل واجب في الفترة التي أُنشئ فيها، ودرجة الواجبات في الكشف = معدّل الفترات.'] : []),
    'الأصل «لم يسلّم» — اضغط على الطالب: سلّم ← ناقص ← متأخر ← لم يسلّم.',
    `يُحفظ فورًا${column ? ` ويُحسب في عمود «${escapeHtml(column.name)}»` : ''}.`];
  body.innerHTML = top + `
    <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
      <select class="goal-input" style="margin:0;flex:1;" aria-label="الواجب" onchange="renderCrmHomework(crmStudentsOfSection(crmSheet.sectionId), this.value)">
        ${list.map(h => `<option value="${h.id}"${h.id === selectedId ? ' selected' : ''}>${escapeHtml(h.title)} · ${shortDateAr(h.due_date)}</option>`).join('')}
      </select>
      <button class="btn btn-outline crm-mini-btn" title="تعديل أو حذف الواجب المختار" onclick="openCrmHomeworkEditor(crmSheet.hw && crmSheet.hw.selectedId)">✎ تعديل</button>
      <button class="btn btn-outline crm-mini-btn" onclick="openCrmHomeworkModal()">+ واجب</button>
    </div>
    <div id="crmHwCounts" class="crm-sheet-counts"></div>
    ${column ? '' : '<p class="crm-sheet-warn">لا عمود واجبات في الكشف — يُحفظ التسليم ولا يُحسب حتى تضيف العمود.</p>'}
    <div class="crm-att-grid">
      ${students.map(st => `<div class="crm-att-cell">
        <button type="button" class="crm-att-btn" id="crmHw_${st.id}" onclick="tapCrmHomework('${st.id}')">
          <span class="crm-att-name">${escapeHtml(st.full_name)}</span><span class="crm-att-state"></span></button>
      </div>`).join('')}
    </div>
    <div class="crm-sheet-bar">
      ${crmSheetFinishBtnHtml()}
      <button class="btn btn-outline" style="flex:1;" onclick="markAllCrmHomeworkSubmitted()">الكل سلّم</button>
      <button class="btn btn-outline" onclick="closeCrmLessonSheet()">رجوع</button>
    </div>`;
  s.hw.statuses = statuses;
  students.forEach(st => paintCrmHomework(st.id));
  paintCrmHomeworkCounts();
}

function paintCrmHomework(studentId){
  const s = crmSheet;
  const btn = document.getElementById('crmHw_' + studentId);
  if(!btn || !s || !s.hw) return;
  const st = s.hw.statuses.get(studentId) || 'missing';
  btn.className = 'crm-att-btn hw-' + st;
  btn.querySelector('.crm-att-state').textContent = HOMEWORK_LABELS[st];
}

function paintCrmHomeworkCounts(){
  const el = document.getElementById('crmHwCounts');
  if(!el || !crmSheet || !crmSheet.hw) return;
  const c = homeworkCounts(crmSheet.hw.statuses, crmStudentsOfSection(crmSheet.sectionId).map(x => x.id));
  el.textContent = `سلّم ${c.submitted} · ناقص ${c.partial} · متأخر ${c.late} · لم يسلّم ${c.missing}`;
}

/* حفظ حالة طالب ثم إعادة حساب درجته — بالتتابع لكل طالب */
function persistCrmHomework(studentId, state, prevState){
  const s = crmSheet;
  dismissCrmJustStarted(s);
  const h = s.hw;
  const hwId = h.selectedId;
  const prev = h.queue.get(studentId) || Promise.resolve();
  let stored = false; /* الحالة حُفظت (فشل تحديث العمود بعدها لا يجعلها "لم تُحفظ") */
  const next = prev.then(async () => {
    const uid = currentUser.id;
    const { error } = state === 'missing'
      ? await sb.from('classroom_homework_status').delete().eq('teacher_id', uid).eq('homework_id', hwId).eq('student_id', studentId)
      : await sb.from('classroom_homework_status').upsert({ teacher_id: uid, homework_id: hwId, student_id: studentId, status: state, updated_at: new Date().toISOString() },
          { onConflict: 'homework_id,student_id' });
    if(error) throw error;
    /* نسخة محلية لحساب الدرجة (لكل الواجبات، لا المختار وحده) */
    h.data.statusRows = h.data.statusRows.filter(r => !(r.homework_id === hwId && r.student_id === studentId));
    if(state !== 'missing') h.data.statusRows.push({ homework_id: hwId, student_id: studentId, status: state });
    stored = true;
    crmLogSaved(h, [studentId]);
    crmLogChange(h, studentId, prevState || 'missing', state);
    await syncHomeworkColumn(h.column, s.sectionId, h.data, [studentId]);
  }).catch(e => { markCrmSheetFailure(); if(!stored) crmLogFailed(h, [studentId], e.message || 'خطأ بالاتصال'); showToast('لم يُحفظ الواجب: ' + (e.message || 'خطأ بالاتصال') + ' — أعد النقر', 'error'); });
  h.queue.set(studentId, next);
  return next;
}

function tapCrmHomework(studentId){
  const s = crmSheet;
  if(!s || !s.hw || !s.hw.selectedId) return;
  const before = s.hw.statuses.get(studentId) || 'missing';
  const st = nextHomeworkState(before);
  if(st === 'missing') s.hw.statuses.delete(studentId); else s.hw.statuses.set(studentId, st);
  paintCrmHomework(studentId);
  paintCrmHomeworkCounts();
  persistCrmHomework(studentId, st, before);
}

let crmHwBulkBusy = false;
async function markAllCrmHomeworkSubmitted(){
  const s = crmSheet;
  if(!s || !s.hw || !s.hw.selectedId || crmHwBulkBusy) return;
  dismissCrmJustStarted(s);
  const ids = crmStudentsOfSection(s.sectionId).map(x => x.id).filter(id => !s.hw.statuses.has(id));
  if(!ids.length) return;
  crmHwBulkBusy = true;
  const uid = currentUser.id, hwId = s.hw.selectedId;
  const h = s.hw;
  let stored = false;
  ids.forEach(id => { s.hw.statuses.set(id, 'submitted'); paintCrmHomework(id); });
  paintCrmHomeworkCounts();
  try{
    const { error } = await sb.from('classroom_homework_status').upsert(
      ids.map(id => ({ teacher_id: uid, homework_id: hwId, student_id: id, status: 'submitted', updated_at: new Date().toISOString() })),
      { onConflict: 'homework_id,student_id' });
    if(error) throw error;
    ids.forEach(id => s.hw.data.statusRows.push({ homework_id: hwId, student_id: id, status: 'submitted' }));
    stored = true;
    crmLogSaved(h, ids);
    ids.forEach(id => crmLogChange(h, id, 'missing', 'submitted'));
    await syncHomeworkColumn(s.hw.column, s.sectionId, s.hw.data, ids);
    showToast('سُجّل "سلّم" للباقين — اضغط على المقصّرين لتعديلهم', 'ok');
  } catch(e){
    markCrmSheetFailure();
    if(!stored) crmLogFailed(h, ids, e.message || 'خطأ بالاتصال');
    showToast('تعذّر الحفظ: ' + gradeSaveErrorText(e), 'error');
    if(crmSheet === s) setCrmSheetMode('homework');
  } finally {
    crmHwBulkBusy = false;
  }
}

/* ============ إضافة/تعديل واجب ============ */
let crmHomeworkDraft = null; /* { sectionId, editId?, saving } */

function crmHomeworkFormHtml(sectionId, h){
  const edit = !!h;
  return `
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">${edit ? 'تعديل الواجب' : 'واجب جديد'}</h3>
      <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">${escapeHtml(crmSectionLabel(sectionId))}</div>
      <label class="crm-field-label">الواجب</label>
      <input class="goal-input" id="crmHwTitle" maxlength="200" placeholder="مثال: تمارين الوحدة 2 صفحة 34" value="${edit ? escapeHtml(h.title) : ''}" style="margin-bottom:8px;">
      <label class="crm-field-label">موعد التسليم</label>
      <input type="date" class="goal-input" id="crmHwDue" value="${escapeHtml(h ? h.due_date : (crmSheet && crmSheet.sectionId === sectionId ? crmSheet.dateIso : localIsoDate()))}" style="margin-bottom:10px;">
      ${crmHomeworkDraft ? itemPeriodFieldHtml('homework', crmHomeworkDraft.gradePeriod, crmHomeworkDraft.originalPeriod) : ''}
      ${edit ? '' : `<label class="crm-field-label">يبدأ الطلاب</label>
      <div class="crm-seg" style="margin-bottom:10px;">
        <button type="button" id="crmHwStart0" class="is-on" aria-pressed="true" onclick="setCrmHwStart(false)">لم يُرصد</button>
        <button type="button" id="crmHwStart1" aria-pressed="false" onclick="setCrmHwStart(true)">الجميع سلّم</button>
      </div>`}
      <button class="btn btn-primary" id="crmHwSaveBtn" style="width:100%;justify-content:center;" onclick="saveCrmHomework()">${edit ? 'حفظ التعديل' : 'حفظ الواجب'}</button>
      ${edit ? `<button class="btn btn-outline" id="crmHwDeleteBtn" style="width:100%;justify-content:center;margin-top:8px;color:#8A2C2C;" onclick="deleteCrmHomework('${h.id}', '${sectionId}')">حذف الواجب</button>` : ''}
    </div>`;
}

/* سؤال الإنشاء: «الجميع سلّم» يُكتب مرة واحدة عند الحفظ (ثم تضغط على المقصّرين) */
function setCrmHwStart(on){
  if(!crmHomeworkDraft || crmHomeworkDraft.editId) return;
  crmHomeworkDraft.startSubmitted = !!on;
  [['crmHwStart0', !on], ['crmHwStart1', !!on]].forEach(([id, v]) => {
    const b = document.getElementById(id);
    if(b){ b.className = v ? 'is-on' : ''; b.setAttribute('aria-pressed', String(v)); }
  });
}

function openCrmHomeworkModal(sectionIdArg){
  const sectionId = sectionIdArg || (crmSheet && crmSheet.sectionId) || (crmGrades && crmGrades.sectionId);
  if(!sectionId) return;
  crmHomeworkDraft = { sectionId, saving: false, startSubmitted: false, gradePeriod: newItemPeriod('kind:homework') };
  showInfoModal(crmHomeworkFormHtml(sectionId, null), '420px');
}

/* يقرأ الواجب من القاعدة مباشرة (لا من نسخة محلية قد تكون قديمة) */
let crmHwEditorOpening = false;
async function openCrmHomeworkEditor(hwId){
  if(!hwId || crmHwEditorOpening) return;
  crmHwEditorOpening = true;
  let res;
  try{
    res = await withGradePeriodCol(col => sb.from('classroom_homework').select('id, section_id, title, due_date' + (col ? ', grade_period' : ''))
      .eq('teacher_id', currentUser.id).eq('id', hwId).maybeSingle());
  } catch(e){ res = { error: e }; }
  finally { crmHwEditorOpening = false; }
  if(res.error){ showToast('تعذّر تحميل الواجب', 'error'); return; }
  if(!res.data){ showToast('الواجب غير موجود — ربما حُذف من جهاز آخر', 'error'); return; }
  const h = res.data;
  closeCrmModal();
  const per = itemPeriodFor(h, x => x.due_date, periodCfg(crmCurrentTerm(), 'kind:homework'));
  crmHomeworkDraft = { sectionId: h.section_id, editId: h.id, saving: false, gradePeriod: per, originalPeriod: per };
  showInfoModal(crmHomeworkFormHtml(h.section_id, h), '420px');
}

async function saveCrmHomework(){
  const d = crmHomeworkDraft;
  if(!d || d.saving) return;
  const title = document.getElementById('crmHwTitle').value.trim();
  const due = document.getElementById('crmHwDue').value;
  if(!title){ showToast('اكتب الواجب', 'error'); return; }
  if(!due){ showToast('اختر موعد التسليم', 'error'); return; }
  d.saving = true;
  const btns = ['crmHwSaveBtn', 'crmHwDeleteBtn'].map(id => document.getElementById(id)).filter(Boolean);
  btns.forEach(b => { b.disabled = true; });
  let res;
  if(d.editId){
    res = await withGradePeriodCol(col => sb.from('classroom_homework').update(Object.assign({ title, due_date: due }, col && d.gradePeriod ? { grade_period: d.gradePeriod } : {}))
      .eq('teacher_id', currentUser.id).eq('id', d.editId).select('id'));
    if(!res.error && !(res.data || []).length) res = { error: { message: 'الواجب غير موجود — ربما حُذف' } };
  } else {
    const term = crmCurrentTerm();
    res = await withGradePeriodCol(col => sb.from('classroom_homework').insert(Object.assign({
      teacher_id: currentUser.id, section_id: d.sectionId, academic_year: term.year, semester: term.semester, title, due_date: due
    }, col ? { grade_period: d.gradePeriod || 1 } : {})).select('id').single());
  }
  if(res.error){
    showToast('تعذّر حفظ الواجب: ' + gradeSaveErrorText(res.error), 'error');
    d.saving = false;
    btns.forEach(b => { b.disabled = false; });
    return;
  }
  const id = d.editId || (res.data && res.data.id);
  /* سؤال الإنشاء (بدل «يبدأ من» الملغى): «الجميع سلّم» تُكتب مرة واحدة كأنها رصد يدوي */
  if(!d.editId && id && d.startSubmitted === true){
    const ids = crmStudentsOfSection(d.sectionId).map(st => st.id);
    if(ids.length){
      const { error: sErr } = await sb.from('classroom_homework_status').upsert(
        ids.map(sid => ({ teacher_id: currentUser.id, homework_id: id, student_id: sid, status: 'submitted', updated_at: new Date().toISOString() })),
        { onConflict: 'homework_id,student_id' });
      if(sErr) showToast('أُضيف الواجب، وتعذّر تسجيل "سلّم" للكل — استخدم "الكل سلّم"', 'error');
    }
  }
  crmHomeworkDraft = null;
  closeCrmModal();
  showToast(d.editId ? 'عُدّل الواجب' : 'أُضيف الواجب', 'ok');
  /* موعد التسليم يحدّد هل يُحسب الواجب — فيُعاد حساب العمود بعد أي تغيير */
  await afterCrmHomeworkChanged(d.sectionId, id, !!d.editId || due < localIsoDate());
}

/* بعد إضافة/تعديل/حذف: إعادة حساب عمود الواجبات ثم تحديث الشاشة الظاهرة
   فعلًا الآن (ورقة الحصة بنفس الشعبة، أو الكشف) — لا الشاشة التي بدأت منها
   العملية، فالمعلم قد ينتقل أثناء الحفظ. */
async function afterCrmHomeworkChanged(sectionId, selectId, resync){
  if(resync){
    try{
      const term = crmCurrentTerm();
      const column = await findKindColumn(sectionId, term, 'homework');
      if(column) await syncHomeworkColumn(column, sectionId, await loadSectionHomework(sectionId, term));
    } catch(e){ showToast('تعذّر إعادة حساب عمود الواجبات — يُحدَّث عند فتح الكشف', 'error'); }
  }
  if(crmSheet && crmSheet.sectionId === sectionId && crmSheet.mode === 'homework'){
    renderCrmHomework(crmStudentsOfSection(sectionId), selectId);
  } else if(document.getElementById('crmTabGrades').style.display !== 'none'){
    await renderCrmGrades();
    if(crmGrades && crmGrades.sectionId === sectionId) openCrmHomeworkManager();
  }
}

/* ============ إدارة الواجبات (من عمود "واجبات" في الكشف) ============ */
async function openCrmHomeworkManager(){
  if(!crmGrades) return;
  const sectionId = crmGrades.sectionId;
  let hw;
  try{ hw = await loadSectionHomework(sectionId, crmCurrentTerm()); }
  catch(e){ showToast('تعذّر تحميل الواجبات', 'error'); return; }
  const ids = crmStudentsOfSection(sectionId).map(s => s.id);
  const idx = homeworkStatusIndex(hw.statusRows);
  const counted = new Set(countedHomework(hw.homeworks, hw.statusRows, localIsoDate()).map(h => h.id));
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">الواجبات · ${escapeHtml(crmSectionLabel(sectionId))}</h3>
      <div style="font-size:11.5px;color:var(--muted);margin-bottom:8px;line-height:1.7;">العمود يُحسب تلقائيًا: سلّم 100% · متأخر 75% · ناقص 50% · لم يسلّم 0. الواجب يُحسب بعد موعده أو متى بدأت رصده. الرصد من ورقة الحصة ← "واجب".</div>
      ${hw.homeworks.length ? periodGroupedListHtml('kind:homework', hw.homeworks.slice().reverse(), h => h.due_date, h => {
        const c = homeworkCounts(idx.get(h.id) || new Map(), ids);
        return `<div class="crm-lesson-row"><span>${escapeHtml(h.title)} <span class="crm-tl-meta">· ${shortDateAr(h.due_date)}${counted.has(h.id) ? '' : ' · لم يُحسب بعد'}</span>
          <div class="crm-tl-meta">سلّم ${c.submitted} · ناقص ${c.partial} · متأخر ${c.late} · لم يسلّم ${c.missing}</div></span>
          <span style="display:flex;gap:4px;">
            <button class="crm-icon-btn" title="تعديل" onclick="openCrmHomeworkEditor('${h.id}')">✎</button>
            <button class="crm-icon-btn" title="حذف" onclick="deleteCrmHomework('${h.id}', '${sectionId}')">🗑</button>
          </span></div>`;
      }) : '<div class="crm-today-empty">لا واجبات بعد.</div>'}
      <button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:10px;" onclick="closeCrmModal();openCrmHomeworkModal('${sectionId}')">+ واجب جديد</button>
    </div>`, '460px');
}

/* يعمل من ورقة الحصة ومن الكشف — لا يعتمد على crmGrades */
let crmHwDeleting = false;
async function deleteCrmHomework(id, sectionId){
  if(crmHwDeleting || !id || !sectionId) return;
  closeCrmModal();
  const ok = await showConfirm('حذف هذا الواجب؟ يُحذف معه رصد تسليمه، وتُعاد حساب درجات الواجبات. يبقى في «المحذوفات» ' + TRASH_DAYS + ' يومًا.');
  if(!ok) return;
  if(crmHwDeleting) return;
  crmHwDeleting = true;
  try{
    /* نقرات تسليم معلّقة على هذا الواجب تنتهي أولًا، لا تصطدم بحذفه */
    const s = crmSheet;
    if(s && s.hw && s.hw.queue) await Promise.all([...s.hw.queue.values()]);
    const uid = currentUser.id;
    const prot = await trashProtect(() => trashCaptureHomework(id, uid));
    if(!prot) return;
    const { data, error } = await sb.from('classroom_homework').delete()
      .eq('teacher_id', uid).eq('id', id).select('id');
    if(error){ await trashDiscard(prot.id); throw error; }
    if((data || []).length) trashOfferUndo('حُذف الواجب', prot.id, async () => { await afterCrmHomeworkChanged(sectionId, null, true); });
    else { await trashDiscard(prot.id); showToast('الواجب محذوف مسبقًا', 'ok'); }
  } catch(e){
    showToast('تعذّر الحذف: ' + (e.message || ''), 'error');
    return;
  } finally {
    crmHwDeleting = false;
  }
  await afterCrmHomeworkChanged(sectionId, null, true);
}
