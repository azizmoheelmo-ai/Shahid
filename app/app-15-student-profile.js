'use strict';
/* ============================================================
   (15) إدارة الصف — ملف الطالب + الموقف السريع + ⭐ + ملاحظاتي
   ------------------------------------------------------------
   الدفعة 3 من إعادة تصميم إدارة الصف. الهدف: يفهم المعلم حال الطالب خلال
   30 ثانية من "بطاقة حال" قصيرة (وقائع لا أحكام)، والتفاصيل مطوية تحتها.

   ضوابط عدالة مقصودة:
   - لا ألوان تحذير على المواقف الرسمية في بطاقة الحال: إنذار أول واحد لا
     يجعل الطالب "مشكلة" (21 طالبًا فعليًا لدى المعلم الحالي بإنذار واحد).
   - الإيجابي والرسمي بنفس الخط الزمني وبنفس الوزن البصري.
   - "منذ آخر موقف X يومًا" ظاهر دائمًا — التحسّن واقعة تُرى لا تُستنتج.
   - "ملاحظاتي" رأي المعلم لا واقعة: منفصلة بصريًا، لا تدخل أي حساب، لا
     يراها المسؤول (لا سياسة RLS له) ولا تُعرض عبر موصل الذكاء الاصطناعي.

   كل استعلام هنا مُقيَّد صراحة بـ.eq('teacher_id', currentUser.id).
   ============================================================ */

let crmIncidentTypeUsage = null; /* Map<typeId, count> — يُصفَّر بعد تسجيل مخالفة */
let crmProfile = null; /* { studentId, returnTo, token } */
let crmProfileToken = 0;

/* ============================================================
   دوال صرفة
   ============================================================ */

/* الأنواع الأكثر استخدامًا لدى هذا المعلم أولًا (المعلم الحالي يستخدم 6 من
   51 نوعًا) — لاختيار المخالفة بنقرة بدل البحث في القائمة كاملة */
function topIncidentTypes(types, usage, limit){
  return (types || [])
    .filter(t => usage && usage.get(t.id))
    .sort((a, b) => usage.get(b.id) - usage.get(a.id) || a.problem_name.localeCompare(b.problem_name, 'ar'))
    .slice(0, limit || 5);
}

function daysBetweenIso(fromIso, toIso){
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

/* بطاقة الحال: وقائع فقط، بلا تصنيف للطالب */
function buildStudentStatusLines(data, todayIso){
  const att = data.attendance || [];
  /* المنقول بين الشعب: عدد الحصص لشعبته الحالية فقط، فاستثناءات شعبته
     السابقة تُعرض منفصلة — لا تُقسم على حصص لم يكن فيها */
  const isPrev = a => data.currentSectionId && a.lesson && a.lesson.section_id && a.lesson.section_id !== data.currentSectionId;
  const counts = { absent: 0, late: 0, permitted_exit: 0 };
  const prev = { absent: 0, late: 0, permitted_exit: 0 };
  att.forEach(a => { const c = isPrev(a) ? prev : counts; if(c[a.status] !== undefined) c[a.status]++; });
  let attendanceLine = data.recordedLessons
    ? `غاب ${counts.absent} · تأخر ${counts.late} · مستأذن ${counts.permitted_exit} — من ${data.recordedLessons} حصة مرصودة`
    : 'لا حصص مرصودة لشعبته بعد';
  const prevParts = [['absent', 'غاب'], ['late', 'تأخر'], ['permitted_exit', 'مستأذن']]
    .filter(([k]) => prev[k]).map(([k, w]) => `${w} ${prev[k]}`);
  if(prevParts.length) attendanceLine += ' · وفي شعبة سابقة: ' + prevParts.join(' · ');

  /* الدرجات: نسبة كل فئة من الأعمدة المرصودة له فقط (الفارغ ليس صفرًا) */
  let gradesLine = '';
  const gr = data.grades;
  if(gr){
    if(!gr.columns.length) gradesLine = 'لا كشف درجات لشعبته هذا الفصل';
    else {
      const sum = studentGradeSummary(gr.columns, gr.scores, data.studentId);
      /* «أعلى اختبار»: النسبة مما يُحسب له لا من كل اختباراته (فتطابق الكشف) */
      if(sum.tests.count && gradeTestsMode() !== 'avg') sum.tests.pct = studentGradeResult(gr.columns, gr.scores, data.studentId).tests.pct;
      if(!sum.performance.count && !sum.tests.count) gradesLine = 'لا درجات مرصودة له بعد';
      else gradesLine = [['performance', 'أدائي'], ['tests', 'اختبارات']]
        .map(([k, w]) => sum[k].pct === null ? `${w} لم تُرصد` : `${w} ${sum[k].pct}%${k === 'performance' ? ' مما رُصد' : ''}`).join(' · ');
    }
  }

  const incidents = (data.incidents || []).slice().sort((a, b) => b.incident_date.localeCompare(a.incident_date));
  const positives = data.positives || [];
  let behaviorLine;
  if(incidents.length){
    const last = incidents[0];
    const since = daysBetweenIso(last.incident_date, todayIso);
    behaviorLine = `مواقف رسمية: ${incidents.length} · آخرها ${last.typeName || 'مخالفة'} (${last.incident_date}) · منذ ${since} ${since === 1 ? 'يوم' : 'يومًا'}`;
  } else {
    behaviorLine = 'لا مواقف رسمية';
  }
  behaviorLine += ` · ⭐ ${positives.length}`;

  const fus = data.followups || [];
  const open = fus.filter(f => f.status === 'open').sort((a, b) => a.review_date.localeCompare(b.review_date));
  const closed = fus.filter(f => f.status === 'closed').sort((a, b) => String(b.closed_at).localeCompare(String(a.closed_at)));
  const outcomeLabels = { improved: 'تحسّن', partial: 'تحسّن جزئي', not_improved: 'لم يتحسّن' };
  let followupLine;
  if(open.length){
    followupLine = `مفتوحة: ${open[0].reason_text} — المراجعة ${open[0].review_date}${open.length > 1 ? ` (+${open.length - 1})` : ''}`;
  } else if(closed.length){
    followupLine = `آخر متابعة: ${closed[0].reason_text} — ${outcomeLabels[closed[0].outcome] || ''}`;
  } else {
    followupLine = 'لا متابعات';
  }
  return { attendanceLine, behaviorLine, followupLine, gradesLine };
}

/* خط زمني واحد للمواقف الرسمية والإيجابية، الأحدث أولًا */
function buildBehaviorTimeline(incidents, positives){
  const items = [];
  (incidents || []).forEach(i => items.push({ kind: 'incident', date: i.incident_date, ref: i }));
  (positives || []).forEach(p => items.push({ kind: 'positive', date: p.note_date, ref: p }));
  return items.sort((a, b) => b.date.localeCompare(a.date) || (a.kind === 'positive' ? -1 : 1));
}

/* ============================================================
   فتح/إغلاق ملف الطالب
   ============================================================ */
function showCrmOverlayPane(name){
  const panes = { sheet: 'crmLessonSheet', profile: 'crmStudentProfile' };
  Object.keys(panes).forEach(k => {
    const el = document.getElementById(panes[k]);
    if(el) el.style.display = k === name ? 'block' : 'none';
  });
  document.getElementById('crmTabsBar').style.display = name ? 'none' : '';
  if(name){
    Object.values(CRM_TAB_PANES).map(p => p[1]).concat('crmLinkBanner').forEach(id => {
      const el = document.getElementById(id);
      if(el) el.style.display = 'none';
    });
  }
}

/* returnTo: { type:'sheet', sectionId, dateIso, period } أو { type:'tab', tab } */
async function openCrmStudentProfile(studentId, returnTo){
  if(document.getElementById('classroomView').style.display === 'none'){
    await showClassroomManagement();
  }
  const token = ++crmProfileToken;
  crmProfile = { studentId, returnTo: returnTo || { type: 'tab', tab: 'students' }, token };
  showCrmOverlayPane('profile');
  window.scrollTo(0, 0);
  await renderCrmStudentProfile();
}

/* تصفير حالة الملف دون رسم — عند فتح شاشة إدارة الصف من جديد */
function resetCrmStudentProfile(){
  crmProfileToken++;
  crmProfile = null;
}

function closeCrmStudentProfile(){
  const back = crmProfile ? crmProfile.returnTo : { type: 'tab', tab: 'students' };
  crmProfileToken++;
  crmProfile = null;
  showCrmOverlayPane(null);
  renderCrmLinkBanner();
  if(back.type === 'sheet'){
    openCrmLessonSheet(back.sectionId, back.dateIso, back.period);
  } else {
    switchCrmTab(back.tab || 'students');
  }
}

/* الحصص التي كان الطالب في قائمتها: ما أُنشئ رصده بعد إضافته، وما رُصد له فيه استثناء. يُخزَّن الغياب وحده، فبدون هذا
   يُحسب طالب أُضيف في منتصف الفصل «حاضرًا» في حصص سبقته (قرار المالك 2026-12-22). بلا تاريخ إضافة: كل الحصص. */
function lessonsBeforeStudent(oldLessonIds, attendance){
  const mine = new Set((attendance || []).map(a => a.lesson_id));
  return (oldLessonIds || []).filter(id => !mine.has(id)).length;
}

async function loadCrmStudentProfileData(student){
  const uid = currentUser.id;
  const queries = [
    sb.from('classroom_attendance').select('lesson_id, status').eq('teacher_id', uid).eq('student_id', student.id),
    sb.from('classroom_incidents').select('id, incident_date, occurrence_number, current_stage, incident_type_id, notes, referral_letter_generated, referral_receipt_photo_url')
      .eq('teacher_id', uid).eq('student_id', student.id),
    sb.from('classroom_positive_notes').select('id, note_date, note_text').eq('teacher_id', uid).eq('student_id', student.id),
    sb.from('classroom_private_notes').select('id, body, created_at, updated_at').eq('teacher_id', uid).eq('student_id', student.id).order('created_at', { ascending: false }),
    sb.from('classroom_followups').select('id, group_id, reason_type, reason_text, review_date, status, outcome, next_step, closed_at, created_at, agreement, result').eq('teacher_id', uid).eq('student_id', student.id),
    student.section_id
      ? sb.from('classroom_lessons').select('id', { count: 'exact', head: true }).eq('teacher_id', uid).eq('section_id', student.section_id)
      : Promise.resolve({ count: 0, error: null }),
    student.section_id && student.created_at
      ? sb.from('classroom_lessons').select('id').eq('teacher_id', uid).eq('section_id', student.section_id).lt('created_at', student.created_at)
      : Promise.resolve({ data: [], error: null })
  ];
  const [attRes, incRes, posRes, privRes, fuRes, lessonsRes, oldRes] = await Promise.all(queries);
  const failed = [attRes, incRes, posRes, privRes, fuRes, lessonsRes, oldRes].find(r => r && r.error);
  if(failed) throw failed.error;

  const attendance = attRes.data || [];
  let lessonDates = new Map();
  if(attendance.length){
    const { data: lessons, error } = await sb.from('classroom_lessons').select('id, section_id, lesson_date, period')
      .eq('teacher_id', uid).in('id', [...new Set(attendance.map(a => a.lesson_id))]);
    if(error) throw error;
    lessonDates = new Map((lessons || []).map(l => [l.id, l]));
  }
  /* كشف درجات شعبته الحالية للفصل المعروض (الأعمدة + درجات الشعبة لمتوسط كل عمود) */
  let grades = { columns: [], scores: [] };
  if(student.section_id && typeof crmCurrentTerm === 'function'){
    const { year, semester } = crmCurrentTerm();
    const { data: allCols, error: cErr } = await sb.from('classroom_grade_columns').select('id, category, name, max_score, measures, position, created_at, kind')
      .eq('teacher_id', uid).eq('section_id', student.section_id).eq('academic_year', year).eq('semester', semester);
    if(cErr) throw cErr;
    const cols = (allCols || []).filter(gradeColumnVisible); /* أداة مخفية: عمودها لا يُعرض ولا يُحسب */
    if(cols.length){
      const { data: sc, error: gErr } = await sb.from('classroom_grade_scores').select('column_id, student_id, score')
        .eq('teacher_id', uid).in('column_id', cols.map(c => c.id));
      if(gErr) throw gErr;
      grades = { columns: sortGradeColumns(cols), scores: sc || [] };
      /* إعادة الاختبار والزيادة على اختبار معيّن (app-56): يظهر في الملف ما يظهر في الكشف. فشلها لا يمنع الملف */
      if(typeof loadImprovementsForStudents === 'function'){
        try{
          const ids = [...new Set((sc || []).map(r => r.student_id).concat([student.id]))];
          const d = await loadImprovementsForStudents(ids, { year, semester });
          if(d.list.length) grades.scores = improveEffectiveScores(grades.columns, grades.scores, d.list, d.scores);
        } catch(e){}
      }
      /* ما رُحِّل من رصيد المشاركة الزائد (app-57): يظهر في الملف ما يظهر في الكشف. فشله لا يمنع الملف */
      if(typeof loadGradeExtraForColumns === 'function'){
        try{
          const x = await loadGradeExtraForColumns(cols.map(c => c.id));
          if(x.moves.length) grades.scores = extraEffectiveScores(grades.columns, grades.scores, x.moves);
        } catch(e){}
      }
    }
  }
  /* المهام الأدائية المكلَّف بها في الفصل المعروض */
  let tasks = [];
  if(typeof loadStudentTasks === 'function' && typeof crmCurrentTerm === 'function' && appToolOn('tasks')) tasks = await loadStudentTasks(student.id, crmCurrentTerm());
  return Object.assign(crmProfileRecord(student, { attendance, lessonDates, lessons: lessonsRes.count, oldLessons: (oldRes.data || []).map(l => l.id), incidents: incRes.data, positives: posRes.data, followups: fuRes.data, tasks }),
    { grades, privateNotes: privRes.data || [] });
}

/* تجميع سجل الطالب من صفوفه — مشترك بين ملف طالب واحد وقراءة الشعبة دفعة واحدة، فلا يختلف الحساب بينهما */
function crmProfileRecord(student, d){
  return {
    attendance: d.attendance.map(a => Object.assign({}, a, { lesson: d.lessonDates.get(a.lesson_id) || null })),
    recordedLessons: Math.max(0, (d.lessons || 0) - lessonsBeforeStudent(d.oldLessons, d.attendance)),
    currentSectionId: student.section_id || null,
    studentId: student.id,
    tasks: d.tasks,
    incidents: (d.incidents || []).map(i => {
      const type = crmIncidentTypes.find(t => t.id === i.incident_type_id);
      return Object.assign({}, i, { typeName: type ? type.problem_name : 'مخالفة' });
    }),
    positives: d.positives || [],
    followups: (d.followups || []).filter(followupVisible) /* متابعات أداة مخفية لا تظهر */
  };
}

/* سجلات طلاب شعبة واحدة معًا (Map: الطالب ← سجله) لنشر صفحاتهم (app-58): كانت تُقرأ طالبًا طالبًا، نحو 2.3 ثانية
   لكل طالب، فيخرج المعلم قبل اكتمال النشر (فيديو المالك 2026-12-22). بلا كشف الدرجات ولا الملاحظات الخاصة: لا يحتاجهما النشر.
   القراءة على صفحات (fetchAllRows): حضور شعبة قد يتجاوز حدّ الألف صف. يرمي عند أي فشل. */
async function loadCrmSectionProfiles(sectionId, students){
  const uid = currentUser.id;
  const parts = chunkArray(students.map(s => s.id), 100);
  const all = async (table, cols) => {
    const res = await Promise.all(parts.map(part => fetchAllRows((from, to) => sb.from(table).select('student_id, ' + cols)
      .eq('teacher_id', uid).in('student_id', part).order('id', { ascending: true }).range(from, to))));
    const bad = res.find(r => r.error);
    if(bad) throw bad.error;
    const by = new Map();
    res.forEach(r => r.data.forEach(({ student_id, ...row }) => { if(!by.has(student_id)) by.set(student_id, []); by.get(student_id).push(row); }));
    return by;
  };
  const withLessons = async () => {
    const by = await all('classroom_attendance', 'lesson_id, status');
    const ids = [...new Set([...by.values()].flat().map(a => a.lesson_id))];
    const res = await Promise.all(chunkArray(ids, 100).map(part => sb.from('classroom_lessons').select('id, section_id, lesson_date, period').eq('teacher_id', uid).in('id', part)));
    const bad = res.find(r => r.error);
    if(bad) throw bad.error;
    return [by, new Map(res.flatMap(r => r.data || []).map(l => [l.id, l]))];
  };
  const [[att, lessonDates], inc, pos, fu, held, tasks] = await Promise.all([
    withLessons(),
    all('classroom_incidents', 'id, incident_date, occurrence_number, current_stage, incident_type_id, notes, referral_letter_generated, referral_receipt_photo_url'),
    all('classroom_positive_notes', 'id, note_date, note_text'),
    all('classroom_followups', 'id, group_id, reason_type, reason_text, review_date, status, outcome, next_step, closed_at, created_at, agreement, result'),
    fetchAllRows((from, to) => sb.from('classroom_lessons').select('id, created_at').eq('teacher_id', uid).eq('section_id', sectionId).order('id', { ascending: true }).range(from, to)),
    typeof loadTasksOfStudents === 'function' && typeof crmCurrentTerm === 'function' && appToolOn('tasks') ? loadTasksOfStudents(students.map(s => s.id), crmCurrentTerm()) : new Map()
  ]);
  if(held.error) throw held.error;
  return new Map(students.map(s => [s.id, crmProfileRecord(s, { attendance: att.get(s.id) || [], lessonDates, lessons: held.data.length,
    oldLessons: s.created_at ? held.data.filter(l => Date.parse(l.created_at) < Date.parse(s.created_at)).map(l => l.id) : [], incidents: inc.get(s.id), positives: pos.get(s.id), followups: fu.get(s.id), tasks: tasks.get(s.id) || [] })]));
}

async function renderCrmStudentProfile(){
  if(!crmProfile) return;
  if(typeof reportShareCleanup === 'function') reportShareCleanup(); /* روابط التقارير المنتهية: تنظيف مرة بالجلسة */
  const { studentId, token } = crmProfile;
  const body = document.getElementById('crmStudentProfileBody');
  /* المنقول خارج المدرسة: ملفه للاطلاع (سجله محفوظ) */
  const student = crmStudents.find(s => s.id === studentId) || crmArchivedStudents.find(s => s.id === studentId);
  if(!student){
    body.innerHTML = '<div class="empty-state">الطالب غير موجود في السنة المعروضة.</div><button class="btn btn-outline" onclick="closeCrmStudentProfile()">رجوع</button>';
    return;
  }
  if(!body.innerHTML.trim() || !body.dataset.studentId || body.dataset.studentId !== studentId){
    body.innerHTML = '<div class="loading-state">جارٍ التحميل...</div>';
  }
  body.dataset.studentId = studentId;
  if(!crmIncidentTypes.length) await loadCrmIncidentTypes();

  let data;
  try{ data = await loadCrmStudentProfileData(student); }
  catch(e){
    if(!crmProfile || crmProfile.token !== token) return;
    body.innerHTML = `<div class="empty-state">تعذّر تحميل ملف الطالب: ${escapeHtml(e.message || '')} <button class="btn btn-outline crm-mini-btn" onclick="renderCrmStudentProfile()">إعادة المحاولة</button></div>
      <button class="btn btn-outline" onclick="closeCrmStudentProfile()">رجوع</button>`;
    return;
  }
  if(!crmProfile || crmProfile.token !== token) return; /* انتقل لطالب/شاشة أخرى أثناء التحميل */

  const label = studentClassLabel(student, crmGradeLevels, crmSections);
  const lines = buildStudentStatusLines(data, localIsoDate());
  const stageLabel = { warning_1: 'إنذار أول', warning_2: 'إنذار ثانٍ', referred: 'تحويل' };

  const attendanceRows = data.attendance
    .filter(a => a.lesson)
    .sort((a, b) => b.lesson.lesson_date.localeCompare(a.lesson.lesson_date))
    .map(a => `<div class="crm-tl-row"><span>${a.lesson.lesson_date}${a.lesson.period ? ' · الحصة ' + a.lesson.period : ''}${student.section_id && a.lesson.section_id !== student.section_id ? ' <span class="crm-tl-meta">(شعبة سابقة)</span>' : ''}</span><b>${ATTENDANCE_LABELS[a.status] || ''}</b></div>`)
    .join('') || '<div class="crm-today-empty">لا غياب ولا تأخر ولا استئذان مسجّل.</div>';

  const timeline = buildBehaviorTimeline(data.incidents, data.positives).map(item => {
    if(item.kind === 'positive'){
      const p = item.ref;
      return `<div class="crm-tl-row"><span>⭐ ${p.note_text ? escapeHtml(p.note_text) : 'ملاحظة إيجابية'}</span>
        <span class="crm-tl-meta">${p.note_date} <button class="crm-icon-btn" title="حذف" onclick="deleteCrmPositiveNote('${p.id}')">🗑</button></span></div>`;
    }
    const i = item.ref;
    const letter = i.current_stage === 'referred'
      ? (i.referral_letter_generated ? ' · خطاب ✓' : ' · بلا خطاب بعد')
      : '';
    return `<div class="crm-tl-row"><span>${escapeHtml(i.typeName)}${i.notes ? ' — ' + escapeHtml(i.notes) : ''}</span>
      <span class="crm-tl-meta">${i.incident_date} · ${stageLabel[i.current_stage] || ''}${letter}</span></div>`;
  }).join('') || '<div class="crm-today-empty">لا مواقف مسجّلة.</div>';

  const sectionIds = student.section_id ? crmStudentsOfSection(student.section_id).map(s => s.id) : [];
  const myScore = new Map(data.grades.scores.filter(s => s.student_id === student.id).map(s => [s.column_id, Number(s.score)]));
  const gradeRows = data.grades.columns.map(c => {
    const st = gradeColumnStats(c.id, data.grades.scores, sectionIds);
    return `<div class="crm-tl-row"><span>${escapeHtml(c.name)}${c.measures ? ' <span class="crm-tl-meta">(' + escapeHtml(c.measures) + ')</span>' : ''}</span>
      <span class="crm-tl-meta">${myScore.has(c.id) ? '<b>' + formatScore(myScore.get(c.id)) + '</b> من ' + formatScore(c.max_score) : 'لم تُرصد'}${st.avg !== null ? ' · متوسط الشعبة ' + formatScore(st.avg) : ''}</span></div>`;
  }).join('') || '<div class="crm-today-empty">لا كشف درجات لشعبته هذا الفصل.</div>';

  const outcomeLabels = { improved: 'تحسّن', partial: 'تحسّن جزئي', not_improved: 'لم يتحسّن' };
  const followupsHtml = data.followups.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(f => `
    <div class="crm-tl-row"><span>${f.group_id ? '👥 ' : ''}${escapeHtml(f.reason_text)}</span>
      <span class="crm-tl-meta">${f.status === 'open'
        ? `مفتوحة · المراجعة ${f.review_date} <button class="btn btn-outline crm-mini-btn" style="min-height:28px;padding:2px 8px;" onclick="openCrmReviewModal('${f.id}')">مراجعة</button>`
        : escapeHtml((outcomeLabels[f.outcome] || '') + (typeof faCommitSummary === 'function' && faCommitSummary(f.result) ? ' · ' + faCommitSummary(f.result) : ''))}</span></div>
    ${typeof faInlineHtml === 'function' ? faInlineHtml(f) : ''}`).join('') || '<div class="crm-today-empty">لا متابعات لهذا الطالب.</div>';

  const privateRows = data.privateNotes.map(n => `<div class="crm-private-note">
      <div style="white-space:pre-wrap;">${escapeHtml(n.body)}</div>
      <div class="crm-tl-meta" style="margin-top:4px;">${localIsoDate(new Date(n.updated_at || n.created_at))}
        <button class="crm-icon-btn" title="حذف" onclick="deleteCrmPrivateNote('${n.id}')">🗑</button></div>
    </div>`).join('');

  body.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
      <div class="crm-sheet-head">${escapeHtml(student.full_name)}</div>
      <div style="display:flex;gap:6px;align-items:center;">
        <button class="btn btn-outline crm-mini-btn" onclick="openStudentReportChooser('${student.id}')" title="تقرير الطالب: نسخة الدرجات أو التحليلية">🖨 تقرير</button>
        ${student.is_active === false ? '' : `<button type="button" class="crm-ic-btn" aria-label="خيارات الطالب" title="نقل أو حذف" onclick="openCrmProfileMenu('${student.id}')">⋯</button>`}
      </div>
    </div>
    <div style="font-size:12px;color:var(--muted);margin:-4px 0 10px;">${escapeHtml(label.grade)} — الشعبة ${escapeHtml(label.section)}</div>

    <div class="crm-today-card">
      ${appToolOn('attendance') ? `<div class="crm-status-line"><span class="crm-status-key">الحضور</span><span>${lines.attendanceLine}</span></div>` : ''}
      <div class="crm-status-line"><span class="crm-status-key">الدرجات</span><span>${escapeHtml(lines.gradesLine)}</span></div>
      ${appToolOn('behavior') ? `<div class="crm-status-line"><span class="crm-status-key">المواقف</span><span>${escapeHtml(lines.behaviorLine)}</span></div>` : ''}
      ${followupsOn() ? `<div class="crm-status-line"><span class="crm-status-key">المتابعة</span><span>${escapeHtml(lines.followupLine)}</span></div>` : ''}
    </div>

    ${typeof crmContactCardHtml === 'function' ? crmContactCardHtml(student) : ''}

    ${student.is_active === false ? `<div class="crm-today-card" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
      <span style="font-size:12px;color:var(--muted);">نُقل خارج المدرسة — سجله محفوظ للاطلاع</span>
      <button class="crm-transfer-btn" onclick="restoreCrmStudent('${student.id}')">إعادة</button>
    </div>` : `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
      ${appToolOn('behavior') ? `<button class="btn btn-outline crm-mini-btn" onclick="openCrmIncidentModal('${student.id}')">موقف رسمي</button>` : ''}
      <button class="btn btn-outline crm-mini-btn" onclick="openCrmPositiveModal('${student.id}')">⭐ ملاحظة إيجابية</button>
      ${followupsOn() ? `<button class="btn btn-outline crm-mini-btn" onclick="openCrmFollowupModal('${student.id}')">فتح متابعة</button>` : ''}
    </div>`}

    ${appToolOn('attendance') ? crmProfileSection('crmProfAtt', 'الحضور (الاستثناءات فقط)', attendanceRows) : ''}
    ${crmProfileSection('crmProfGrades', 'الدرجات', gradeRows)}
    ${(data.tasks || []).length ? crmProfileSection('crmProfTasks', 'المهام الأدائية', studentTaskLines(data.tasks).map(l => `<div class="crm-tl-row"><span>${escapeHtml(l.title)}</span><span class="crm-tl-meta">${escapeHtml(l.result)}</span></div>`).join('')) : ''}
    ${appToolOn('behavior') ? crmProfileSection('crmProfBeh', 'المواقف', timeline) : ''}
    ${followupsOn() ? crmProfileSection('crmProfFu', 'المتابعات', followupsHtml) : ''}
    ${crmProfileSection('crmProfPriv', 'ملاحظاتي', `
      <p style="font-size:11px;color:var(--muted);margin:0 0 8px;line-height:1.7;">رأيك أنت لا واقعة — لا يراها غيرك (ولا المسؤول)، ولا تدخل في أي حساب أو تقرير.</p>
      <textarea class="goal-input" id="crmPrivateNoteInput" maxlength="2000" rows="2" placeholder="اكتب ملاحظة خاصة..." style="margin-bottom:6px;"></textarea>
      <button class="btn btn-outline crm-mini-btn" id="crmPrivateNoteBtn" onclick="saveCrmPrivateNote('${student.id}')">حفظ الملاحظة</button>
      <div style="margin-top:10px;">${privateRows}</div>`)}

    <div style="margin-top:12px;"><button class="btn btn-outline" onclick="closeCrmStudentProfile()">رجوع</button></div>`;
}

function crmProfileSection(id, title, inner){
  return `<div class="crm-today-card">
    <div style="display:flex;justify-content:space-between;align-items:center;cursor:pointer;" onclick="toggleCrmGroup('${id}')">
      <span class="crm-today-title" style="margin:0;">${title}</span>
      <span id="${id}_arrow" style="font-size:11px;color:var(--muted);">▸</span>
    </div>
    <div id="${id}" style="display:none;margin-top:8px;">${inner}</div>
  </div>`;
}

/* ============================================================
   نافذة الموقف الرسمي (من ورقة الحصة أو ملف الطالب)
   ============================================================ */
let crmQuickIncident = null; /* { studentId, incidentDate, saving } */

async function loadCrmIncidentTypeUsage(){
  if(crmIncidentTypeUsage) return crmIncidentTypeUsage;
  const { data, error } = await sb.from('classroom_incidents').select('incident_type_id').eq('teacher_id', currentUser.id);
  const usage = new Map();
  if(!error) (data || []).forEach(r => usage.set(r.incident_type_id, (usage.get(r.incident_type_id) || 0) + 1));
  crmIncidentTypeUsage = usage;
  return usage;
}

async function openCrmIncidentModal(studentId, incidentDate){
  const student = crmStudents.find(s => s.id === studentId);
  if(!student) return;
  if(!crmIncidentTypes.length) await loadCrmIncidentTypes();
  const usage = await loadCrmIncidentTypeUsage();
  const top = topIncidentTypes(crmIncidentTypes, usage, 5);
  const degreeLabels = { 1: 'الدرجة الأولى', 2: 'الدرجة الثانية', 3: 'الدرجة الثالثة', 4: 'الدرجة الرابعة', 5: 'الدرجة الخامسة' };
  const groups = {};
  crmIncidentTypes.forEach(t => { (groups[t.problem_degree] = groups[t.problem_degree] || []).push(t); });
  let options = '<option value="">اختر نوع المخالفة</option>';
  if(top.length){
    options += '<optgroup label="الأكثر استخدامًا لديك">' + top.map(t => `<option value="${t.id}">${escapeHtml(t.problem_name)}</option>`).join('') + '</optgroup>';
  }
  Object.keys(groups).sort((a, b) => a - b).forEach(deg => {
    options += `<optgroup label="${degreeLabels[deg] || ('الدرجة ' + deg)}">` +
      groups[deg].map(t => `<option value="${t.id}">${escapeHtml(t.problem_name)}</option>`).join('') + '</optgroup>';
  });
  crmQuickIncident = { studentId, incidentDate: incidentDate || localIsoDate(), saving: false };
  crmQiDetail = { typeId: '', picked: [], prefix: '' };
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">موقف رسمي</h3>
      <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">${escapeHtml(student.full_name)} · ${crmQuickIncident.incidentDate}</div>
      <select class="goal-input" id="crmQiType" style="margin-bottom:8px;" onchange="previewCrmQuickIncident();renderCrmQiDetailChips()">${options}</select>
      <div id="crmQiDetailBox" class="crm-detail-box" style="display:none;margin:0 0 8px;"></div>
      <div id="crmQiPreview" style="font-size:12px;line-height:1.8;margin-bottom:8px;"></div>
      <textarea class="goal-input" id="crmQiNotes" maxlength="2000" rows="2" placeholder="ملاحظة (اختياري)" style="margin-bottom:8px;"></textarea>
      <button class="btn btn-primary" id="crmQiSaveBtn" style="width:100%;justify-content:center;" onclick="saveCrmQuickIncident()">حفظ الموقف</button>
    </div>`, '440px');
}

/* السلوك الدقيق في «موقف رسمي» — نفس قواعد لوحة «تسجيل مخالفة» (app-04): يُكتب بالملاحظة،
   اختيار متعدد، وتغيير المخالفة يمسح اختيار السابقة */
let crmQiDetail = { typeId: '', picked: [], prefix: '' };

function crmQiDetailWrite(picked){
  const notes = document.getElementById('crmQiNotes');
  const prefix = picked.join('، ');
  if(notes) notes.value = crmComposeDetailNotes(notes.value, crmQiDetail.prefix, prefix);
  crmQiDetail.picked = picked;
  crmQiDetail.prefix = prefix;
}

function renderCrmQiDetailChips(){
  const box = document.getElementById('crmQiDetailBox');
  const sel = document.getElementById('crmQiType');
  if(!box || !sel) return;
  const typeId = sel.value;
  if(typeId !== crmQiDetail.typeId){
    if(crmQiDetail.prefix) crmQiDetailWrite([]);
    crmQiDetail = { typeId, picked: [], prefix: '' };
  }
  const opts = crmIncidentDetailOptions(crmIncidentTypes.find(t => t.id === typeId));
  if(!opts.length){ box.style.display = 'none'; box.innerHTML = ''; return; }
  box.style.display = 'block';
  box.innerHTML = `<div class="crm-detail-k">ما الذي حدث بالضبط؟ <span>(اختياري)</span></div>
    <div class="crm-detail-chips">${opts.map((o, i) => {
      const on = crmQiDetail.picked.includes(o);
      return `<button type="button" class="crm-pill${on ? ' is-on' : ''}" aria-pressed="${on}" onclick="toggleCrmQiDetail(${i})">${escapeHtml(o)}${on ? ' ✓' : ''}</button>`;
    }).join('')}</div>
    <div class="crm-detail-hint">المرّات والمراحل تُحسب للمخالفة كلها كما في اللائحة</div>`;
}

function toggleCrmQiDetail(i){
  const sel = document.getElementById('crmQiType');
  const opts = crmIncidentDetailOptions(crmIncidentTypes.find(t => t.id === (sel && sel.value)));
  const o = opts[i];
  if(!o) return;
  const cur = crmQiDetail.picked;
  crmQiDetailWrite(cur.includes(o) ? cur.filter(x => x !== o) : opts.filter(x => x === o || cur.includes(x)));
  renderCrmQiDetailChips();
}

async function previewCrmQuickIncident(){
  const qi = crmQuickIncident;
  const typeId = document.getElementById('crmQiType').value;
  const box = document.getElementById('crmQiPreview');
  if(!qi || !typeId){ box.textContent = ''; return; }
  try{
    const occurrence = await computeIncidentOccurrence(qi.studentId, typeId, getCrmSemesterLabel());
    if(crmQuickIncident !== qi || document.getElementById('crmQiType').value !== typeId) return;
    const { stage, actionText } = incidentStageFor(crmIncidentTypes.find(t => t.id === typeId), occurrence);
    box.innerHTML = `<b>المرة ${occurrence}</b> لهذه المخالفة هذا الفصل — ${escapeHtml(actionText || '')}` +
      (stage === 'referred' ? '<div style="color:#8A2C2C;font-weight:700;">تتطلب خطاب تحويل (من تبويب "تسجيل مخالفة")</div>' : '');
  } catch(e){ box.textContent = ''; }
}

async function saveCrmQuickIncident(){
  const qi = crmQuickIncident;
  if(!qi || qi.saving) return;
  const typeId = document.getElementById('crmQiType').value;
  if(!typeId){ showToast('اختر نوع المخالفة', 'error'); return; }
  const btn = document.getElementById('crmQiSaveBtn');
  qi.saving = true;
  btn.disabled = true;
  try{
    const { stage } = await insertClassroomIncident({ studentId: qi.studentId, typeId, notes: document.getElementById('crmQiNotes').value.trim(), incidentDate: qi.incidentDate });
    closeCrmModal();
    showToast(stage === 'referred' ? 'حُفظ الموقف — يتطلب خطاب تحويل' : 'حُفظ الموقف', 'ok');
    refreshCrmPendingBadges();
    if(crmProfile && crmProfile.studentId === qi.studentId) renderCrmStudentProfile();
  } catch(e){
    showToast('تعذّر الحفظ: ' + (e.message || ''), 'error');
    qi.saving = false;
    btn.disabled = false;
  }
}

function closeCrmModal(){
  crmQuickIncident = null;
  crmQuickPositive = null;
  crmTransfer = null;
  crmLessonSkip = null;
  if(typeof crmPlanDraft !== 'undefined') crmPlanDraft = null;
  if(typeof crmHomeworkDraft !== 'undefined') crmHomeworkDraft = null;
  if(typeof crmTaskDraft !== 'undefined') crmTaskDraft = null;
  if(typeof crmGradeColumnDraft !== 'undefined') crmGradeColumnDraft = null;
  const cancelBtn = document.getElementById('confirmCancelBtn');
  if(cancelBtn) cancelBtn.click();
}

/* ============================================================
   ⭐ الملاحظة الإيجابية — نقرة واحدة، والنص اختياري
   ============================================================ */
let crmQuickPositive = null;

function openCrmPositiveModal(studentId, noteDate){
  const student = crmStudents.find(s => s.id === studentId);
  if(!student) return;
  crmQuickPositive = { studentId, noteDate: noteDate || localIsoDate(), saving: false };
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">⭐ ملاحظة إيجابية</h3>
      <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">${escapeHtml(student.full_name)} · ${crmQuickPositive.noteDate}</div>
      <input class="goal-input" id="crmQpText" maxlength="300" placeholder="ماذا فعل؟ (اختياري)" style="margin-bottom:8px;">
      <button class="btn btn-primary" id="crmQpSaveBtn" style="width:100%;justify-content:center;" onclick="saveCrmQuickPositive()">⭐ حفظ</button>
    </div>`, '400px');
}

async function saveCrmQuickPositive(){
  const qp = crmQuickPositive;
  if(!qp || qp.saving) return;
  const student = crmStudents.find(s => s.id === qp.studentId);
  const btn = document.getElementById('crmQpSaveBtn');
  qp.saving = true;
  btn.disabled = true;
  const text = document.getElementById('crmQpText').value.trim();
  const { error } = await sb.from('classroom_positive_notes').insert({
    teacher_id: currentUser.id,
    student_id: qp.studentId,
    section_id: (student && student.section_id) || null,
    note_date: qp.noteDate,
    note_text: text || null
  });
  if(error){
    showToast('تعذّر الحفظ: ' + error.message, 'error');
    qp.saving = false;
    btn.disabled = false;
    return;
  }
  closeCrmModal();
  showToast('⭐ حُفظت', 'ok');
  if(crmProfile && crmProfile.studentId === qp.studentId) renderCrmStudentProfile();
}

async function deleteCrmPositiveNote(id){
  return trashRunOnce('pnote:' + id, async () => {
    const ok = await showConfirm('حذف هذه الملاحظة الإيجابية؟ تبقى في «المحذوفات» ' + TRASH_DAYS + ' يومًا.');
    if(!ok || !currentUser) return;
    const uid = currentUser.id;
    const prot = await trashProtect(() => trashCaptureSingle('positive_note', 'classroom_positive_notes', 'teacher_id', id, uid, r => 'ملاحظة إيجابية: ' + String(r.note_text || '').slice(0, 40)));
    if(!prot) return;
    const { error } = await sb.from('classroom_positive_notes').delete().eq('teacher_id', uid).eq('id', id);
    if(error){ await trashDiscard(prot.id); showToast('تعذّر الحذف: ' + error.message, 'error'); return; }
    renderCrmStudentProfile();
    trashOfferUndo('تم حذف الملاحظة', prot.id, async () => { if(crmProfile) await renderCrmStudentProfile(); });
  });
}

/* ============================================================
   ملاحظاتي (خاصة)
   ============================================================ */
let crmPrivateSaving = false;

async function saveCrmPrivateNote(studentId){
  const input = document.getElementById('crmPrivateNoteInput');
  const text = (input.value || '').trim();
  if(!text){ showToast('اكتب الملاحظة أولًا', 'error'); return; }
  if(crmPrivateSaving) return;
  crmPrivateSaving = true;
  const btn = document.getElementById('crmPrivateNoteBtn');
  if(btn) btn.disabled = true;
  const { error } = await sb.from('classroom_private_notes').insert({ teacher_id: currentUser.id, student_id: studentId, body: text });
  crmPrivateSaving = false;
  if(btn) btn.disabled = false;
  if(error){ showToast('تعذّر الحفظ: ' + error.message, 'error'); return; }
  showToast('حُفظت الملاحظة', 'ok');
  if(crmProfile && crmProfile.studentId === studentId){
    await renderCrmStudentProfile();
    const sec = document.getElementById('crmProfPriv');
    if(sec){ sec.style.display = 'block'; document.getElementById('crmProfPriv_arrow').textContent = '▾'; }
  }
}

async function deleteCrmPrivateNote(id){
  return trashRunOnce('prnote:' + id, async () => {
    const ok = await showConfirm('حذف هذه الملاحظة الخاصة؟ تبقى في «المحذوفات» ' + TRASH_DAYS + ' يومًا.');
    if(!ok || !currentUser) return;
    const uid = currentUser.id;
    const prot = await trashProtect(() => trashCaptureSingle('private_note', 'classroom_private_notes', 'teacher_id', id, uid, r => 'ملاحظة خاصة: ' + String(r.body || '').slice(0, 40)));
    if(!prot) return;
    const { error } = await sb.from('classroom_private_notes').delete().eq('teacher_id', uid).eq('id', id);
    if(error){ await trashDiscard(prot.id); showToast('تعذّر الحذف: ' + error.message, 'error'); return; }
    await renderCrmStudentProfile();
    const sec = document.getElementById('crmProfPriv');
    if(sec){ sec.style.display = 'block'; document.getElementById('crmProfPriv_arrow').textContent = '▾'; }
    trashOfferUndo('تم حذف الملاحظة', prot.id, async () => { if(crmProfile) await renderCrmStudentProfile(); });
  });
}

/* ============================================================
   قائمة ⋯ لطالب داخل ورقة الحصة
   ============================================================ */
function openCrmStudentActions(studentId){
  const student = crmStudents.find(s => s.id === studentId);
  if(!student || !crmSheet) return;
  const s = crmSheet;
  const mark = s.markers && s.markers.get(studentId);
  const actionLabels = { review: 'سجّل النتيجة', review_group: 'سجّل النتيجة', open_followup: 'فتح متابعة' };
  const why = mark ? `<div class="crm-why">
      <div class="crm-field-label">لماذا العلامة؟</div>
      ${mark.reasons.map((r, i) => `<div class="crm-why-row"><span class="crm-mark mark-${r.priority}" aria-hidden="true"></span>
        <span style="flex:1;">${escapeHtml(r.text)}</span>
        ${actionLabels[r.action && r.action.kind] ? `<button class="btn btn-outline crm-mini-btn" onclick="closeCrmModal();runCrmSheetMarkAction('${studentId}', ${i})">${actionLabels[r.action.kind]}</button>` : ''}
      </div>`).join('')}
    </div>` : '';
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 10px;font-size:15px;color:var(--navy);">${escapeHtml(student.full_name)}</h3>
      ${why}
      <div style="display:flex;flex-direction:column;gap:8px;">
        <button class="btn btn-outline" style="justify-content:center;" onclick="closeCrmModal();openCrmIncidentModal('${studentId}','${s.dateIso}')">موقف رسمي</button>
        <button class="btn btn-outline" style="justify-content:center;" onclick="closeCrmModal();openCrmPositiveModal('${studentId}','${s.dateIso}')">⭐ ملاحظة إيجابية</button>
        <button class="btn btn-outline" style="justify-content:center;" onclick="closeCrmModal();openCrmStudentProfileFromSheet('${studentId}')">ملف الطالب</button>
      </div>
    </div>`, '360px');
}

/* إجراء سبب العلامة من داخل ورقة الرصد: فتح متابعة أو تسجيل نتيجتها — دون
   مغادرة الورقة (نافذة فوقها؛ حالات الرصد غير المحفوظة باقية) */
function runCrmSheetMarkAction(studentId, index){
  const mark = crmSheet && crmSheet.markers && crmSheet.markers.get(studentId);
  const r = mark && mark.reasons[index];
  if(!r || !r.action) return;
  if(r.action.kind === 'review') openCrmReviewModal(r.action.followupId);
  else if(r.action.kind === 'open_followup') openCrmFollowupModal(studentId, { reasonType: r.action.reasonType, reasonText: r.text, baseline: r.baseline });
  else if(r.action.kind === 'review_group') openCrmGroupReviewModal(r.action.groupId);
}

/* من الورقة إلى الملف ثم العودة لنفس الحصة: الحالات غير المحفوظة باقية
   كمسودة محلية وتُستعاد عند الرجوع */
function openCrmStudentProfileFromSheet(studentId){
  if(!crmSheet) return;
  const back = { type: 'sheet', sectionId: crmSheet.sectionId, dateIso: crmSheet.dateIso, period: crmSheet.period };
  resetCrmLessonSheet();
  openCrmStudentProfile(studentId, back);
}

/* ============================================================
   نقل الطالب بسجله — بديل الحذف لمن انتقل
   ------------------------------------------------------------
   - إلى شعبة أخرى: يتغيّر section_id فقط. غيابه ومخالفاته وملاحظاته السابقة
     تبقى مرتبطة بالشعبة التي وقعت فيها (كل حدث يحفظ شعبته وقت وقوعه)،
     ومتابعاته المفتوحة تنتقل معه — وإلا قيست نتيجتها من حصص شعبة لم يعد فيها.
   - خارج المدرسة: is_active = false — يختفي من القوائم وأوراق الرصد وقواعد
     الحضور، وسجله كاملًا محفوظ، ويُعاد بنقرة من قائمة "نُقلوا خارج المدرسة".
   ============================================================ */

/* دالة صرفة: الشعب المتاحة للنقل (كلها عدا شعبته الحالية)، مرتبة بالاسم */
function transferTargetSections(sections, gradeLevels, currentSectionId){
  return (sections || [])
    .filter(sec => sec.id !== currentSectionId)
    .map(sec => {
      const grade = (gradeLevels || []).find(g => g.id === sec.grade_level_id);
      return { id: sec.id, label: (grade ? grade.name + ' — ' : '') + 'الشعبة ' + crmDigits(sec.name), gradeName: grade ? grade.name : '', sectionName: sec.name };
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'ar', { numeric: true }));
}

let crmTransfer = null;

function openCrmTransferModal(studentId){
  const student = crmStudents.find(s => s.id === studentId);
  if(!student) return;
  const targets = transferTargetSections(crmSections, crmGradeLevels, student.section_id);
  const label = studentClassLabel(student, crmGradeLevels, crmSections);
  crmTransfer = { studentId, saving: false };
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">نقل الطالب</h3>
      <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">${escapeHtml(student.full_name)} · حاليًا في ${escapeHtml(label.grade)} — الشعبة ${escapeHtml(label.section)}</div>
      <label class="crm-field-label">إلى شعبة أخرى</label>
      <select class="goal-input" id="crmTransferTarget" style="margin-bottom:6px;" onchange="previewCrmTransferGrades()">
        <option value="">اختر الشعبة</option>
        ${targets.map(t => `<option value="${t.id}">${escapeHtml(t.label)}</option>`).join('')}
      </select>
      <button class="btn btn-primary" id="crmTransferBtn" style="width:100%;justify-content:center;margin-bottom:6px;" onclick="transferCrmStudent()">نقل إلى الشعبة</button>
      <div id="crmTransferGradesNote" style="display:none;font-size:11.5px;line-height:1.7;margin:0 0 6px;"></div>
      <p style="font-size:11px;color:var(--muted);margin:0 0 12px;line-height:1.7;">يبقى غيابه ومخالفاته وملاحظاته السابقة مسجلة في شعبته القديمة حيث وقعت، وتنتقل معه متابعاته المفتوحة ودرجاته.</p>
      <div style="border-top:1px solid var(--line);padding-top:10px;">
        <button class="btn btn-outline" id="crmArchiveBtn" style="width:100%;justify-content:center;" onclick="archiveCrmStudent()">نُقل خارج المدرسة</button>
        <p style="font-size:11px;color:var(--muted);margin:6px 0 0;line-height:1.7;">يختفي من القوائم وأوراق الرصد، ويبقى سجله كاملًا. تستطيع إعادته من "نُقلوا خارج المدرسة" أسفل قائمة الطلاب.</p>
      </div>
    </div>`, '430px');
}

/* معاينة قبل التأكيد: كم درجة تنتقل معه، وما يبقى في القديمة ولماذا */
let crmTransferPreviewToken = 0;
async function previewCrmTransferGrades(){
  const tr = crmTransfer;
  const box = document.getElementById('crmTransferGradesNote');
  const targetId = document.getElementById('crmTransferTarget').value;
  const token = ++crmTransferPreviewToken;
  if(!tr || !box) return;
  if(!targetId){ box.style.display = 'none'; return; }
  let html;
  try{
    const d = await loadGradeTransferData(tr.studentId, targetId);
    if(token !== crmTransferPreviewToken || crmTransfer !== tr) return; /* اختار شعبة أخرى أثناء التحميل */
    const plan = planGradeTransfer(d.scores, d.allColumns, targetId, d.targetColumns);
    const n = plan.moves.length + plan.pendingCount;
    html = n ? `<b style="color:#215C34;">تنتقل معه ${n} ${n === 1 ? 'درجة' : n === 2 ? 'درجتان' : n <= 10 ? 'درجات' : 'درجة'}</b>` : (plan.stay.length ? '' : '<span style="color:var(--muted);">لا درجات مرصودة له.</span>');
    if(plan.stay.length){
      html += `<div style="color:#8A6D1F;">تبقى في شعبته القديمة (لا تُحذف): ${plan.stay.map(x => escapeHtml(x.name) + ' — ' + escapeHtml(x.reason)).join('؛ ')}</div>`;
    }
  } catch(e){
    if(token !== crmTransferPreviewToken) return;
    html = '<span style="color:var(--muted);">تعذّر حساب الدرجات الآن — ستُنقل عند التأكيد.</span>';
  }
  box.innerHTML = html;
  box.style.display = html ? 'block' : 'none';
}

async function afterCrmStudentMoved(){
  await loadCrmStudents();
  renderCrmStudentsList();
  renderCrmLinkBanner();
  if(crmProfile) renderCrmStudentProfile(); /* أُعيد من داخل ملفه */
  if(typeof invalidateAttention === 'function'){ invalidateAttention(); refreshAttention(); }
}

/* نقل طالب واحد (للنقل الفردي والجماعي معًا). يرجع { error: { stage, message } }
   أو { gradesRes, fErr }. الدرجات أولًا: لو فشل نقلها لا يُنقل الطالب، وإعادة
   النقل تكمل ما بقي (ما نُقل لا يُنقل مرتين) — فلا يصير طالب في شعبة ودرجاته
   في أخرى بصمت. المتابعات المفتوحة تتبعه: نتيجتها تُقاس من حصص شعبته الجديدة. */
async function moveCrmStudentToSection(student, target){
  let gradesRes;
  try{ gradesRes = await moveStudentGrades(student.id, target.id); }
  catch(e){ return { error: { stage: 'grades', message: gradeDbErrorMessage(e) } }; }
  const { error } = await sb.from('classroom_students')
    .update({ section_id: target.id, grade_level: target.gradeName, section_number: target.sectionName })
    .eq('teacher_id', currentUser.id).eq('id', student.id);
  if(error) return { error: { stage: 'student', message: error.message } };
  const { error: fErr } = await sb.from('classroom_followups').update({ section_id: target.id })
    .eq('teacher_id', currentUser.id).eq('student_id', student.id).eq('status', 'open');
  return { gradesRes, fErr };
}

async function transferCrmStudent(){
  const tr = crmTransfer;
  if(!tr || tr.saving) return;
  const targetId = document.getElementById('crmTransferTarget').value;
  const student = crmStudents.find(s => s.id === tr.studentId);
  if(!targetId){ showToast('اختر الشعبة', 'error'); return; }
  if(!student) return;
  const target = transferTargetSections(crmSections, crmGradeLevels, student.section_id).find(t => t.id === targetId);
  if(!target) return;
  tr.saving = true;
  document.getElementById('crmTransferBtn').disabled = true;
  const moved = await moveCrmStudentToSection(student, target);
  if(moved.error){
    showToast(moved.error.stage === 'grades'
      ? 'تعذّر نقل درجاته، فلم يُنقل الطالب. أعد المحاولة: ' + moved.error.message
      : 'تعذّر نقل الطالب — أعد المحاولة لإكمال النقل: ' + moved.error.message, 'error');
    tr.saving = false;
    document.getElementById('crmTransferBtn').disabled = false;
    return;
  }
  const { gradesRes, fErr } = moved;
  closeCrmModal();
  const gradesNote = gradesRes.moved ? ' مع ' + gradesRes.moved + ' ' + (gradesRes.moved === 1 ? 'درجة' : 'درجات') : '';
  showToast(fErr ? 'نُقل الطالب، لكن تعذّر تحديث متابعاته المفتوحة' : 'نُقل ' + student.full_name + ' إلى ' + target.label + gradesNote, fErr ? 'error' : 'ok');
  if(gradesRes.stay.length){
    showInfoModal(`<div style="text-align:right;"><h3 style="margin:0 0 6px;font-size:15px;color:var(--navy);">درجات بقيت في شعبته القديمة</h3>
      <p style="font-size:12px;color:var(--muted);margin:0 0 8px;line-height:1.7;">لم تُحذف. أضف في الشعبة الجديدة عمودًا بنفس الاسم (أو عدّل حدّه) ثم أدخلها، أو اتركها.</p>
      ${gradesRes.stay.map(x => `<div class="crm-tl-row"><span>${escapeHtml(x.name)}</span><span class="crm-tl-meta">${escapeHtml(x.reason)}</span></div>`).join('')}</div>`, '420px');
  }
  await afterCrmStudentMoved();
}

async function archiveCrmStudent(){
  const tr = crmTransfer;
  if(!tr || tr.saving) return;
  const student = crmStudents.find(s => s.id === tr.studentId);
  if(!student) return;
  tr.saving = true;
  document.getElementById('crmArchiveBtn').disabled = true;
  const { error } = await sb.from('classroom_students').update({ is_active: false })
    .eq('teacher_id', currentUser.id).eq('id', student.id);
  if(error){
    showToast('تعذّر الحفظ: ' + error.message, 'error');
    tr.saving = false;
    document.getElementById('crmArchiveBtn').disabled = false;
    return;
  }
  closeCrmModal();
  showToast(student.full_name + ': نُقل خارج المدرسة — سجله محفوظ', 'ok');
  await afterCrmStudentMoved();
}

/* النقل والحذف: من ملف الطالب فقط (لا زر ⋯ في كل صف قائمة) */
function openCrmProfileMenu(studentId){
  const st = crmStudents.find(x => x.id === studentId);
  if(!st) return;
  showInfoModal(`<div style="text-align:right;">
    <h3 style="margin:0 0 12px;font-size:15px;color:var(--navy);">${escapeHtml(st.full_name)}</h3>
    <div style="display:flex;flex-direction:column;gap:8px;">
      <button class="btn btn-outline" style="justify-content:center;" onclick="closeCrmModal();openCrmTransferModal('${st.id}')">⇄ نقل لشعبة أخرى</button>
      <button class="btn btn-outline" style="justify-content:center;color:#8A2C2C;" onclick="closeCrmModal();deleteCrmStudent('${st.id}')">🗑 حذف الطالب</button>
    </div>
    <p style="font-size:11px;color:var(--muted);margin:10px 0 0;line-height:1.7;text-align:center;">الحذف يطلب تأكيدًا ويوضح ما سيُفقد، ويبقى المحذوف في «المحذوفات» (الإعدادات) 30 يومًا لتسترجعه.</p>
  </div>`, '360px');
}

/* ============ النقل الجماعي (من وضع التحديد ☑ في صفحة الشعبة) ============ */
let crmBulk = null;

function openCrmBulkTransfer(){
  if(crmStuView.mode !== 'section' || !crmStuSel.ids.size) return;
  const from = crmStuView.sectionId === CRM_UNLINKED ? null : crmStuView.sectionId;
  const targets = transferTargetSections(crmSections, crmGradeLevels, from);
  const ids = [...crmStuSel.ids];
  crmBulk = { ids, saving: false };
  showInfoModal(`<div style="text-align:right;">
    <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">نقل ${escapeHtml(arabicCountPhrase(ids.length, CRM_STUDENT_COUNT_FORMS))}</h3>
    <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">يُنقلون معًا إلى شعبة واحدة.</div>
    <label class="crm-field-label">إلى شعبة</label>
    <select class="goal-input" id="crmBulkTarget" style="margin-bottom:8px;">
      <option value="">اختر الشعبة</option>
      ${targets.map(t => `<option value="${t.id}">${escapeHtml(t.label)}</option>`).join('')}
    </select>
    <button class="btn btn-primary" id="crmBulkBtn" style="width:100%;justify-content:center;margin-bottom:6px;" onclick="transferCrmBulk()">نقل المحدّدين</button>
    <p style="font-size:11px;color:var(--muted);margin:0;line-height:1.7;">يبقى غياب كل طالب ومخالفاته السابقة في شعبته القديمة، وتنتقل معه متابعاته المفتوحة ودرجاته. لا يُحذف أحد.</p>
  </div>`, '430px');
}

async function transferCrmBulk(){
  const bulk = crmBulk;
  if(!bulk || bulk.saving) return;
  const targetId = document.getElementById('crmBulkTarget').value;
  if(!targetId){ showToast('اختر الشعبة', 'error'); return; }
  const target = transferTargetSections(crmSections, crmGradeLevels, null).find(t => t.id === targetId);
  if(!target) return;
  bulk.saving = true;
  document.getElementById('crmBulkBtn').disabled = true;
  let moved = 0, stayCount = 0, followErr = 0;
  const failed = [];
  for(const id of bulk.ids){
    const st = crmStudents.find(x => x.id === id); /* أحدث نسخة: قد يكون نُقل/حُذف من جهاز آخر */
    if(!st || st.section_id === target.id) continue;
    const r = await moveCrmStudentToSection(st, target);
    if(r.error){ failed.push(id); continue; }
    moved++;
    if(r.gradesRes && r.gradesRes.stay && r.gradesRes.stay.length) stayCount++;
    if(r.fErr) followErr++;
  }
  closeCrmModal();
  crmBulk = null;
  /* من فشل يبقى محدّدًا لإعادة المحاولة؛ والبقية يخرجون من التحديد */
  crmStuSel = { on: failed.length > 0, ids: new Set(failed) };
  let msg = moved ? 'نُقل ' + moved + ' إلى ' + target.label : '';
  if(failed.length) msg += (msg ? ' — ' : '') + 'تعذّر نقل ' + failed.length + '، أعد المحاولة (ما زالوا محدّدين)';
  if(followErr) msg += ' — تعذّر تحديث متابعات بعضهم المفتوحة';
  if(!moved && !failed.length) msg = 'لا أحد للنقل';
  showToast(msg, failed.length || followErr ? 'error' : 'ok');
  if(stayCount){
    showInfoModal(`<div style="text-align:right;"><h3 style="margin:0 0 6px;font-size:15px;color:var(--navy);">درجات بقيت في الشعبة القديمة</h3>
      <p style="font-size:12px;color:var(--muted);margin:0;line-height:1.7;">لـ ${stayCount} من الطلاب درجات لم تُنقل لأن الشعبة الجديدة لا تملك عمودًا بنفس الاسم — لم تُحذف. افتح ملف الطالب لمراجعتها، أو أضف العمود في الشعبة الجديدة.</p></div>`, '420px');
  }
  await afterCrmStudentMoved();
}

let crmRestoring = false;
async function restoreCrmStudent(studentId){
  if(crmRestoring) return;
  crmRestoring = true;
  const { error } = await sb.from('classroom_students').update({ is_active: true })
    .eq('teacher_id', currentUser.id).eq('id', studentId);
  crmRestoring = false;
  if(error){ showToast('تعذّر الإعادة: ' + error.message, 'error'); return; }
  showToast('أُعيد الطالب لقائمة شعبته', 'ok');
  await afterCrmStudentMoved();
}
