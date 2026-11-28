/* ============================================
   برامج الأنشطة الطلابية متعددة الحصص
   ============================================
   كيان خفيف يسمح للمعلم بتخطيط برنامج (مثل "الإسعافات الأولية") يُنفَّذ عبر
   عدة حصص موزّعة على أسابيع الفصل، ثم توثيق كل حصة تدريجيًا كشاهد مستقل —
   دون فقد تقدّم الحصص السابقة. البرنامج نفسه لا يُحسب كشاهد، فقط الحصص
   الموثَّقة فعليًا (عبر shawahid.program_id/program_session_no). */

let activityPrograms = [];
let currentProgramId = null;       // البرنامج المفتوح حاليًا في شاشة التفاصيل/تعديل الجدول
let editingProgramScheduleOnly = false; // true = نعدّل جدول برنامج موجود بدل إنشاء برنامج جديد

/* معرّفات الشُعب المرتبطة بكل برنامج (Map<programId, sectionId[]>) — محمَّلة
   هنا مرة واحدة مع كل البرامج، لا استعلام منفصل لكل برنامج بالقائمة (N+1).
   برنامج بلا شُعب مرتبطة (القيمة الافتراضية لأي برنامج قديم سابق لهذه
   الميزة) يحافظ على السلوك الأصلي بالكامل: شاهد واحد لكل حصة، بلا تغيير. */
let programSectionIdsMap = new Map();

async function loadActivityPrograms(){
  /* فلترة صريحة بمعرّف المستخدم ضرورية — نفس سبب فلترة loadMyShawahid */
  const [{ data, error }, linksRes] = await Promise.all([
    fetchAllRows((from, to) => sb
      .from('activity_programs')
      .select('*')
      .eq('user_id', currentUser.id)
      .order('created_at', { ascending: false })
      .range(from, to)),
    sb.from('program_sections').select('program_id, section_id').eq('teacher_id', currentUser.id)
  ]);
  activityPrograms = error ? [] : (data || []);
  programSectionIdsMap = new Map();
  (linksRes.data || []).forEach(l => {
    if(!programSectionIdsMap.has(l.program_id)) programSectionIdsMap.set(l.program_id, []);
    programSectionIdsMap.get(l.program_id).push(l.section_id);
  });
  return !error;
}

let programsFilter = 'all'; /* all | active | done — فلتر قائمة البرامج */
let programsWeekLabelCache = { key: '', label: '' };

/* نص "الأسبوع" الحالي حسب التقويم الرسمي لنطاق المعلم ('' لو لم يُحدَّد النطاق
   أو تعذّر الجلب — فتختفي مؤشرات "هذا الأسبوع" بصمت كما بالرئيسية). */
async function resolveProgramsWeekLabel(){
  if(!calendarRegion) return '';
  const todayIso = new Date().toISOString().slice(0, 10);
  const key = calendarRegion + '|' + todayIso;
  if(programsWeekLabelCache.key === key) return programsWeekLabelCache.label;
  let label = '';
  try{
    const { weeks, holidays } = await loadCalendarData(calendarRegion);
    const info = resolveCurrentWeekInfo(weeks, holidays, todayIso);
    if(info.status === 'ok') label = info.weekLabel || '';
  } catch(e){ label = ''; }
  programsWeekLabelCache = { key, label };
  return label;
}

function programsListIsVisible(){
  const v = document.getElementById('programsView');
  const l = document.getElementById('programsListSection');
  return !!(v && l && v.style.display === 'block' && l.style.display === 'block');
}

async function showPrograms(){
  hideAllMainViews();
  setActiveBottomTab('work');
  document.getElementById('programsView').style.display = 'block';
  showProgramsSection('list');
  closeProgramMenus();
  document.getElementById('programsListBody').innerHTML = '<div class="loading-state">جارِ التحميل...</div>';
  await loadActivityPrograms();
  if(!programsListIsVisible()) return; /* انتقل المعلم لشاشة أخرى أثناء التحميل */
  renderProgramsList('');
  /* مؤشرات "هذا الأسبوع" تحتاج التقويم — لا تؤخّر ظهور القائمة، وتُرسم بعد وصولها */
  const weekLabel = await resolveProgramsWeekLabel();
  if(weekLabel && programsListIsVisible()) renderProgramsList(weekLabel);
}

function showProgramsSection(section){
  document.getElementById('programsListSection').style.display = section === 'list' ? 'block' : 'none';
  document.getElementById('programsFormSection').style.display = section === 'form' ? 'block' : 'none';
  document.getElementById('programsDetailSection').style.display = section === 'detail' ? 'block' : 'none';
}

/* دالة صرفة: sectionIds فارغة (أو غير مُمرَّرة) = السلوك الأصلي بالكامل
   (قبل ميزة ربط الشُعب) — حصة واحدة = فتحة توثيق واحدة. لو البرنامج مرتبط
   بشُعب، كل حصة تحوي (عدد الشُعب) فتحات توثيق مستقلة (section_status)،
   فالإجمالي = عدد الحصص × عدد الشُعب — نسبة أدق تعكس التقدّم الحقيقي فورًا
   بدل انتظار اكتمال كل شُعب حصة واحدة (باتفاق صريح مع المستخدم). */
function programProgress(program, sectionIds){
  const sessions = program.sessions || [];
  const secCount = (sectionIds && sectionIds.length) || 0;
  if(!secCount){
    const total = program.total_sessions || sessions.length || 1;
    const done = sessions.filter(s => s.done).length;
    const pct = Math.round((done / total) * 100);
    return { done, total, pct, isDone: total > 0 && done >= total };
  }
  const total = (program.total_sessions || sessions.length || 1) * secCount;
  const done = sessions.reduce((sum, s) => sum + sectionIds.filter(id =>
    s.section_status && s.section_status[id] && s.section_status[id].done
  ).length, 0);
  const pct = Math.round((done / total) * 100);
  return { done, total, pct, isDone: total > 0 && done >= total };
}

/* عدد "فتحات التوثيق" غير المكتملة لحصص تقع تحديدًا بالأسبوع الحالي
   (مطابقة نصية لـweek_label — نفس تبسيط findSectionWeekConflicts المتفَق
   عليه مسبقًا)، لبطاقة "يحتاج إجراء الآن" بالرئيسية. برنامج بلا شُعب
   مرتبطة = فتحة واحدة لكل حصة غير موثَّقة؛ برنامج بشُعب = فتحة لكل شعبة
   غير موثَّقة ضمن الحصة. دالة صرفة: weekLabel فارغ (لم يُحدَّد النطاق
   الجغرافي بعد) = صفر بلا أي خطأ. */
function countUndocumentedSessionsForWeek(programs, sectionIdsMap, weekLabel){
  if(!weekLabel) return 0;
  let count = 0;
  (programs || []).forEach(p => {
    const sectionIds = (sectionIdsMap && sectionIdsMap.get(p.id)) || [];
    (p.sessions || []).forEach(s => {
      if((s.week_label || '').trim() !== weekLabel) return;
      if(sectionIds.length){
        count += sectionIds.filter(id => !(s.section_status && s.section_status[id] && s.section_status[id].done)).length;
      } else if(!s.done){
        count += 1;
      }
    });
  });
  return count;
}

/* شاهد «الحصة كاملة» في برنامج صار بشُعب: وُثّقت الحصة قبل ربط البرنامج بالشعب، فلا يُعرف لأي شعبة هو.
   بدون التنبيه تُعرض كل الشعب «غير موثّقة» فيوثّق المعلم الحصة نفسها مرتين (وُجد فعلًا بالقاعدة 2026-11-28).
   يُرجع معرّف الشاهد، أو null إن لم توجد الحالة أو كان الشاهد مربوطًا بشعبة أصلًا. دالة صرفة. */
function programLegacyWholeDoc(s, sectionIds){
  if(!(sectionIds && sectionIds.length) || !s || !s.done || !s.shahid_id) return null;
  const st = s.section_status || {};
  if(Object.keys(st).some(k => st[k] && String(st[k].shahid_id) === String(s.shahid_id))) return null;
  return String(s.shahid_id);
}

/* هل الحصة ناقصة التوثيق؟ برنامج بشُعب: ناقصة لو أي شعبة لم تُوثَّق. */
function programSessionIncomplete(s, sectionIds){
  if(sectionIds && sectionIds.length){
    return sectionIds.some(id => !(s.section_status && s.section_status[id] && s.section_status[id].done));
  }
  return !s.done;
}

function programSessionsSorted(p){
  return (p.sessions || []).slice().sort((x, y) => (x.session_no || 0) - (y.session_no || 0));
}

function closeProgramMenus(){
  document.querySelectorAll('.pg-menu').forEach(m => { m.style.display = 'none'; });
}
function toggleProgramMenu(menuId, evt){
  if(evt) evt.stopPropagation();
  const m = document.getElementById(menuId);
  if(!m) return;
  const wasOpen = m.style.display !== 'none';
  closeProgramMenus();
  m.style.display = wasOpen ? 'none' : 'block';
}
if(typeof document.addEventListener === 'function'){
  document.addEventListener('click', e => {
    if(!(e.target && e.target.closest && e.target.closest('.pg-menu-wrap'))) closeProgramMenus();
  });
}

function setProgramsFilter(f){
  programsFilter = f;
  renderProgramsList(programsWeekLabelCache.label);
}

function programsWeekNowText(count){
  if(count === 1) return 'حصة واحدة تنتظر التوثيق هذا الأسبوع';
  if(count === 2) return 'حصتان تنتظران التوثيق هذا الأسبوع';
  return count + (count <= 10 ? ' حصص' : ' حصة') + ' تنتظر التوثيق هذا الأسبوع';
}

function programCardHtml(p, weekLabel){
  const sectionIds = programSectionIdsMap.get(p.id) || [];
  const { done, total, pct, isDone } = programProgress(p, sectionIds);
  const elLabel = (DB_ELEMENTS.find(e => e.key === p.element_key) || {}).label;
  const idAttr = escapeHtml(String(p.id));
  const menu = `<div class="pg-menu-wrap">
      <button type="button" class="sh-icon-btn" style="width:34px;height:34px;" aria-label="المزيد" onclick="toggleProgramMenu('pgMenu-${idAttr}', event)">⋯</button>
      <div class="pg-menu" id="pgMenu-${idAttr}" style="display:none;" onclick="event.stopPropagation()">
        <button type="button" onclick="closeProgramMenus(); showProgramDetail('${idAttr}')">فتح البرنامج</button>
        <button type="button" class="dng" onclick="closeProgramMenus(); deleteActivityProgram('${idAttr}')">🗑 حذف البرنامج</button>
      </div></div>`;
  const open = `onclick="showProgramDetail('${idAttr}')"`;

  if(isDone){
    return `<div class="pg-card is-done" ${open}><div class="pg-card-hd">
      <div class="pg-card-ttl">${escapeHtml(p.name)}</div>
      <span class="pg-chip done">✓ ${done}/${total}</span>${menu}</div></div>`;
  }

  const sessions = programSessionsSorted(p);
  const thisWeek = weekLabel ? sessions.find(s => (s.week_label || '').trim() === weekLabel && programSessionIncomplete(s, sectionIds)) : null;
  const next = sessions.find(s => programSessionIncomplete(s, sectionIds));
  let nextHtml = '';
  if(thisWeek){
    /* برنامج بلا شُعب: توثيق مباشر من القائمة. برنامج بشُعب: نفتح التفاصيل لاختيار الشعبة. */
    const act = sectionIds.length
      ? `showProgramDetail('${idAttr}')`
      : `documentProgramSession('${idAttr}', ${thisWeek.session_no})`;
    nextHtml = `<div class="pg-next is-warn"><span>⏰ الحصة ${thisWeek.session_no} (${escapeHtml(thisWeek.week_label || '')}) — لم تُوثَّق</span>
      <button type="button" onclick="event.stopPropagation(); ${act}">وثّق</button></div>`;
  } else if(next && done > 0){
    nextHtml = `<div class="pg-next"><span>القادمة: الحصة ${next.session_no}${next.week_label ? ' — ' + escapeHtml(next.week_label) : ''}</span></div>`;
  }
  const meta = [elLabel ? escapeHtml(elLabel) : 'غير مرتبط بعنصر أداء', sectionIds.length ? sectionIds.length + ' شُعب' : ''].filter(Boolean).join(' · ');
  const body = done === 0
    ? `<div class="pg-meta" style="margin-bottom:0;">${meta} · ${total === 1 ? 'حصة واحدة' : total + ' حصص'}</div>`
    : `<div class="pg-meta">${meta}</div>
       <div class="pg-bar"><i style="width:${pct}%;"></i></div>
       <div class="pg-bar-l"><span><b>${done}</b> من ${total} ${sectionIds.length ? 'فتحة توثيق' : 'حصص'}</span><span>${pct}%</span></div>`;
  return `<div class="pg-card" ${open}><div class="pg-card-hd">
      <div class="pg-card-ttl">${escapeHtml(p.name)}</div>
      ${done === 0 ? '<span class="pg-chip new">لم يبدأ</span>' : ''}${menu}</div>
    ${body}${nextHtml}</div>`;
}

function renderProgramsList(weekLabel){
  const body = document.getElementById('programsListBody');
  weekLabel = weekLabel || '';
  if(!activityPrograms.length){
    body.innerHTML = `<div class="friendly-empty"><div class="fe-icon">🎯</div>
      <div class="fe-title">لا توجد برامج بعد</div>
      <p class="fe-sub">أضف برنامجك الأول لتخطيط حصصه وتوثيقها تدريجيًا.</p></div>`;
    return;
  }
  const info = activityPrograms.map(p => ({ p, prog: programProgress(p, programSectionIdsMap.get(p.id)) }));
  const active = info.filter(x => !x.prog.isDone).map(x => x.p);
  const finished = info.filter(x => x.prog.isDone).map(x => x.p);
  const needsNow = p => weekLabel && countUndocumentedSessionsForWeek([p], programSectionIdsMap, weekLabel) > 0;
  active.sort((a, b) => (needsNow(b) ? 1 : 0) - (needsNow(a) ? 1 : 0)); /* مستقر: يحافظ على ترتيب الباقي */

  let nowHtml = '';
  const nowPrograms = active.filter(needsNow);
  if(nowPrograms.length){
    const count = countUndocumentedSessionsForWeek(nowPrograms, programSectionIdsMap, weekLabel);
    const names = nowPrograms.map(p => escapeHtml(p.name)).join(' · ');
    nowHtml = `<div class="pg-now"><div class="pg-now-t"><b>${programsWeekNowText(count)}</b><small>${names}</small></div>
      <button type="button" onclick="showProgramDetail('${escapeHtml(String(nowPrograms[0].id))}')">وثّق ←</button></div>`;
  }

  const pill = (key, label, n) => `<button type="button" class="pg-pill ${programsFilter === key ? 'is-on' : ''}" onclick="setProgramsFilter('${key}')">${label} ${n}</button>`;
  const pills = `<div class="pg-pills">${pill('all', 'الكل', activityPrograms.length)}${pill('active', 'جارية', active.length)}${pill('done', 'مكتملة', finished.length)}</div>`;

  let cards = '';
  if(programsFilter !== 'done') cards += active.map(p => programCardHtml(p, weekLabel)).join('');
  if(finished.length && programsFilter !== 'active'){
    if(programsFilter === 'all') cards += `<div class="pg-sechd">مكتملة (${finished.length})</div>`;
    cards += finished.map(p => programCardHtml(p, weekLabel)).join('');
  }
  if(!cards) cards = `<div class="empty-state">لا توجد برامج في هذا التصنيف.</div>`;
  body.innerHTML = nowHtml + pills + cards;
}

/* ============ إنشاء برنامج جديد / تعديل جدول برنامج قائم ============ */
/* المسودة الحالية لحصص النموذج المفتوح (إنشاء أو تعديل جدول) — تبدأ بحصة
   واحدة فقط، والمعلم يضيف حصصًا أخرى براحته بزر "+ إضافة حصة" بدل إلزامه
   بعدد مسبق. session_no ثابت لكل حصة ولا يُعاد ترقيمه عند حذف حصة أخرى،
   حتى لا ينكسر ربط الحصص الموثَّقة فعليًا (shahid_id) بأرقامها. */
let pgSessionsDraft = [];

/* ============ ربط البرنامج بالشُعب (اختياري) ============
   استخدام فعلي للتخطيط لا مجرد توثيق: (1) عدّ الطلبة يُحسب تلقائيًا من
   عدد طلاب الشُعب المختارة النشطين، مع إمكانية التعديل اليدوي بعدها،
   (2) تحذير (لا منع) لو تكرر ربط نفس الشعبة ببرنامج آخر بنفس نص الأسبوع
   المخطَّط. الربط بمستوى البرنامج كاملاً (لا لكل حصة بمفردها) — نفس
   الشُعب تنطبق على كل حصصه عبر كل الأسابيع، باتفاق صريح مع المستخدم.
   لا نفلتر الشُعب بالسنة الدراسية هنا: classroom_sections.academic_year
   نص حر هجري ("1448-1449") يُدخله المعلم بنفسه، بينما activity_programs
   .cycle_year محسوب تلقائيًا بصيغة ميلادية مختلفة كليًا ("2026/2027") —
   مطابقتهما كانت ستُخفي شُعبًا حقيقية بصمت بسبب اختلاف الصيغة لا غيابها
   فعليًا، فنعرض كل شُعب المعلم بلا فلترة بالسنة. */
let pgCrmGradeLevels = [];
let pgCrmSections = [];
let pgSelectedSectionIds = [];

async function loadProgramFormSections(){
  const [{ data: grades, error: gErr }, { data: sections, error: sErr }] = await Promise.all([
    sb.from('classroom_grade_levels').select('*').eq('teacher_id', currentUser.id).order('created_at'),
    sb.from('classroom_sections').select('*').eq('teacher_id', currentUser.id).order('created_at')
  ]);
  pgCrmGradeLevels = gErr ? [] : (grades || []);
  pgCrmSections = sErr ? [] : (sections || []);
}

function renderProgramSectionPicker(){
  const box = document.getElementById('pgSectionsPicker');
  if(!box) return;
  if(!pgCrmSections.length){
    box.innerHTML = '<div style="font-size:11.5px;color:var(--muted);">لا توجد شُعب مسجَّلة بعد — يمكنك إضافتها من "إدارة الصف ← المراحل والشُعب"، أو تجاهل هذا الحقل والمتابعة بلا ربط.</div>';
    return;
  }
  box.innerHTML = pgCrmGradeLevels.map(g => {
    const secs = pgCrmSections.filter(s => s.grade_level_id === g.id);
    if(!secs.length) return '';
    return `<div class="pg-grade">${escapeHtml(g.name)}</div>
      <div>${secs.map(s => `<button type="button" class="pg-sp ${pgSelectedSectionIds.includes(s.id) ? 'is-on' : ''}" aria-pressed="${pgSelectedSectionIds.includes(s.id)}" onclick="toggleProgramSectionPill('${escapeHtml(String(s.id))}', this)">الشعبة ${escapeHtml(s.name)}</button>`).join('')}</div>`;
  }).join('') || '<div style="font-size:11.5px;color:var(--muted);">لا توجد شُعب مسجَّلة بعد.</div>';
}

function toggleProgramSectionPill(sectionId, btn){
  const on = !pgSelectedSectionIds.includes(sectionId);
  btn.classList.toggle('is-on', on);
  btn.setAttribute('aria-pressed', String(on));
  return toggleProgramSection(sectionId, on);
}

async function toggleProgramSection(sectionId, checked){
  pgSelectedSectionIds = checked
    ? [...new Set([...pgSelectedSectionIds, sectionId])]
    : pgSelectedSectionIds.filter(id => id !== sectionId);
  await recomputeProgramStudentCountFromSections();
}

/* دالة صرفة: الطالب المربوط بشعبته بالمعرّف (section_id) يُعدّ بالمعرّف
   فقط — لا بالنص، لأن النص المكتوب له قد يختلف عن اسم الشعبة بالقائمة
   ("ثاني"/"3" مقابل "ثاني ثانوي"/"٣") فلا يُعدّ إطلاقًا. المطابقة النصية
   تبقى احتياطًا لطالب قديم لم يُربط بعد (شاشة "ربط الطلاب بشعبهم"). */
function countActiveStudentsInSections(students, selectedSections){
  return (students || []).filter(s => s.is_active && (selectedSections || []).some(sel =>
    s.section_id
      ? s.section_id === sel.id
      : (s.grade_level || '') === sel.grade_level_name && (s.section_number || '') === sel.section_name
  )).length;
}

async function recomputeProgramStudentCountFromSections(){
  const input = document.getElementById('pgStudentCount');
  if(!input) return;
  if(!pgSelectedSectionIds.length) return; /* لا نمسح رقمًا أدخله المعلم يدويًا لو أزال آخر شعبة محدَّدة */
  const selectionAtCallTime = pgSelectedSectionIds; /* احتياطًا: لو بدّل المعلم الاختيار بسرعة قبل
    اكتمال هذا الاستعلام (نقر عدة مربّعات متتالية)، لا نطبّق نتيجة اختيار قديم فوق اختيار أحدث منه */
  const selectedSections = selectionAtCallTime.map(id => {
    const sec = pgCrmSections.find(s => s.id === id);
    const grade = sec ? pgCrmGradeLevels.find(g => g.id === sec.grade_level_id) : null;
    return { id, grade_level_name: grade ? grade.name : '', section_name: sec ? sec.name : '' };
  });
  const { data: students, error } = await sb.from('classroom_students').select('section_id, grade_level, section_number, is_active').eq('teacher_id', currentUser.id);
  if(error) return; /* فشل صامت — لا نمنع المتابعة، المعلم يقدر يُدخل الرقم يدويًا */
  if(pgSelectedSectionIds !== selectionAtCallTime) return; /* تغيّر الاختيار أثناء الانتظار — نداء أحدث سيتولى التحديث الصحيح */
  input.value = countActiveStudentsInSections(students || [], selectedSections);
}

/* دالة صرفة: تحذير فقط (لا منع حفظ) — مطابقة نصية مباشرة لـweek_label
   بين برامج مختلفة تشترك بنفس الشعبة. لا حل للتاريخ الفعلي عبر التقويم
   الرسمي عمدًا (تبسيط مقبول لتحذير استرشادي): لو برنامجان كتبا نفس نص
   الأسبوع ("الأسبوع الخامس") لنفس الشعبة، هذا تعارض محتمل يستحق تنبيهًا،
   بصرف النظر عن أي حل دقيق للتاريخ. */
function findSectionWeekConflicts(currentProgramId, currentSectionIds, currentWeekLabels, otherProgramsWithSections){
  const weekSet = new Set((currentWeekLabels || []).map(w => (w || '').trim()).filter(Boolean));
  const sectionSet = new Set(currentSectionIds || []);
  if(!weekSet.size || !sectionSet.size) return [];
  const conflicts = [];
  (otherProgramsWithSections || []).forEach(p => {
    if(String(p.id) === String(currentProgramId)) return;
    const sharedSection = (p.sectionIds || []).some(id => sectionSet.has(id));
    if(!sharedSection) return;
    const sharedWeeks = [...new Set((p.sessions || [])
      .map(s => (s.week_label || '').trim())
      .filter(w => w && weekSet.has(w)))];
    if(sharedWeeks.length) conflicts.push({ programName: p.name, weeks: sharedWeeks });
  });
  return conflicts;
}

/* يُستدعى قبل الحفظ مباشرة — يجلب روابط بقية برامج نفس المعلم بالشُعب
   (جدول program_sections) ليبني مدخلات findSectionWeekConflicts، ثم
   يعرض تحذيرًا (Toast) لو وُجد تعارض بلا أي منع للحفظ. */
async function warnOnSectionWeekConflicts(programId, sessionsPlan){
  if(!pgSelectedSectionIds.length) return;
  const { data: links, error } = await sb.from('program_sections').select('program_id, section_id').eq('teacher_id', currentUser.id);
  if(error) return; /* تحذير استرشادي فقط — فشل الفحص لا يوقف الحفظ */
  const sectionIdsByProgram = new Map();
  (links || []).forEach(l => {
    if(!sectionIdsByProgram.has(l.program_id)) sectionIdsByProgram.set(l.program_id, []);
    sectionIdsByProgram.get(l.program_id).push(l.section_id);
  });
  const otherProgramsWithSections = activityPrograms.map(p => ({
    id: p.id, name: p.name, sessions: p.sessions, sectionIds: sectionIdsByProgram.get(p.id) || []
  }));
  const conflicts = findSectionWeekConflicts(programId, pgSelectedSectionIds, sessionsPlan.map(s => s.week_label), otherProgramsWithSections);
  if(conflicts.length){
    const detail = conflicts.map(c => `"${c.programName}" (${c.weeks.join('، ')})`).join(' — ');
    showToast(`تنبيه تعارض جدولة: شعبة مرتبطة أيضًا ببرنامج آخر بنفس الأسبوع: ${detail}`, 'error');
  }
}

/* يحفظ ربط البرنامج بالشُعب فعليًا بعد نجاح حفظ البرنامج نفسه — حذف كامل
   ثم إعادة إدراج (بسيط وآمن لجدول ربط صغير)، بفلترة teacher_id صريحة
   إضافية رغم اعتماد RLS أصلًا (نفس نمط بقية حذف/إدراج هذا الملف). */
async function saveProgramSectionLinks(programId){
  const { error: delErr } = await sb.from('program_sections').delete().eq('program_id', programId).eq('teacher_id', currentUser.id);
  if(delErr) return; /* فشل تحديث الربط لا يجب أن يُفشل رسالة نجاح حفظ البرنامج نفسه */
  if(!pgSelectedSectionIds.length) return;
  await sb.from('program_sections').insert(
    pgSelectedSectionIds.map(sectionId => ({ teacher_id: currentUser.id, program_id: programId, section_id: sectionId }))
  );
}

function populateProgramElementSelect(){
  const select = document.getElementById('pgElementSelect');
  select.innerHTML = '<option value="">— بلا ربط —</option>' +
    DB_ELEMENTS.map(el => `<option value="${escapeHtml(el.key)}">${escapeHtml(el.label)} (${el.weight}%)</option>`).join('');
}

async function showNewProgramForm(){
  currentProgramId = null;
  editingProgramScheduleOnly = false;
  document.getElementById('programFormTitle').textContent = 'برنامج جديد';
  document.getElementById('pgName').value = '';
  document.getElementById('pgName').disabled = false;
  document.getElementById('pgStudentCount').value = '';
  populateProgramElementSelect();
  document.getElementById('pgElementSelect').disabled = false;
  document.getElementById('pgSaveMsg').textContent = '';
  document.getElementById('pgSaveMsg').className = 'save-msg';
  pgSessionsDraft = [{ session_no: 1, week_label: '', done: false, done_date: null, shahid_id: null }];
  renderProgramScheduleRows();
  pgSelectedSectionIds = [];
  document.getElementById('pgSectionsPicker').textContent = 'جارٍ التحميل...';
  showProgramsSection('form');
  await loadProgramFormSections();
  if(currentProgramId !== null) return; /* المعلم فتح برنامجًا آخر للتعديل أثناء الانتظار */
  renderProgramSectionPicker();
}

function cancelProgramForm(){
  showProgramsSection(currentProgramId ? 'detail' : 'list');
}

function renderProgramScheduleRows(){
  const rows = document.getElementById('pgScheduleRows');
  rows.innerHTML = pgSessionsDraft.map((s, i) => `
    <li>
      <span class="num">${s.session_no}</span>
      <input type="text" class="goal-input pg-week-input" placeholder="مثال: الأسبوع الأول" value="${escapeHtml(s.week_label || '')}" oninput="updateProgramSessionWeek(${i}, this.value)">
      ${s.done
        ? `<span class="plan-badge-count done" style="flex:0 0 auto;">✓ موثَّقة</span>`
        : (pgSessionsDraft.length > 1 ? `<button type="button" class="remove-step" title="حذف الحصة" onclick="removeProgramSessionRow(${i})">×</button>` : '')}
    </li>`).join('');
}

function updateProgramSessionWeek(idx, value){
  if(pgSessionsDraft[idx]) pgSessionsDraft[idx].week_label = value;
}

function addProgramSessionRow(){
  /* يطابق قيد قاعدة البيانات check(total_sessions between 1 and 30) — بدون
     هذا التحقق هنا، تجاوز الحد يفشل عند الحفظ برسالة قاعدة بيانات خام غير
     مفهومة بدل رسالة عربية واضحة */
  if(pgSessionsDraft.length >= 30){
    showToast('الحد الأقصى لعدد حصص البرنامج الواحد هو 30 حصة', 'error');
    return;
  }
  const nextNo = pgSessionsDraft.length ? Math.max(...pgSessionsDraft.map(s => s.session_no)) + 1 : 1;
  pgSessionsDraft.push({ session_no: nextNo, week_label: '', done: false, done_date: null, shahid_id: null });
  renderProgramScheduleRows();
  const inputs = document.querySelectorAll('.pg-week-input');
  if(inputs.length) inputs[inputs.length - 1].focus();
}

function removeProgramSessionRow(idx){
  const s = pgSessionsDraft[idx];
  if(!s || s.done) return; /* لا يمكن حذف حصة موثَّقة فعلاً بشاهد */
  if(pgSessionsDraft.length <= 1) return; /* يبقى حصة واحدة على الأقل */
  pgSessionsDraft.splice(idx, 1);
  renderProgramScheduleRows();
}

async function editProgramSchedule(programId){
  const p = activityPrograms.find(x => String(x.id) === String(programId));
  if(!p) return;

  currentProgramId = p.id;
  editingProgramScheduleOnly = true;
  document.getElementById('programFormTitle').textContent = 'تعديل جدول: ' + p.name;
  document.getElementById('pgName').value = p.name;
  document.getElementById('pgName').disabled = true;
  document.getElementById('pgStudentCount').value = p.student_count || '';
  populateProgramElementSelect();
  document.getElementById('pgElementSelect').value = p.element_key || '';
  document.getElementById('pgElementSelect').disabled = true;
  document.getElementById('pgSaveMsg').textContent = '';
  document.getElementById('pgSaveMsg').className = 'save-msg';
  pgSessionsDraft = (p.sessions || []).map(s => ({ ...s }));
  renderProgramScheduleRows();
  pgSelectedSectionIds = [];
  document.getElementById('pgSectionsPicker').textContent = 'جارٍ التحميل...';
  showProgramsSection('form');

  const [, { data: links }] = await Promise.all([
    loadProgramFormSections(),
    sb.from('program_sections').select('section_id').eq('program_id', p.id).eq('teacher_id', currentUser.id)
  ]);
  if(currentProgramId !== p.id) return; /* المعلم فتح برنامجًا آخر للتعديل أثناء الانتظار */
  pgSelectedSectionIds = (links || []).map(l => l.section_id);
  renderProgramSectionPicker();
}

async function saveProgramForm(){
  const msg = document.getElementById('pgSaveMsg');
  msg.className = 'save-msg';
  msg.textContent = '';

  const isScheduleEditOnly = editingProgramScheduleOnly && currentProgramId;

  if(!isScheduleEditOnly){
    const name = document.getElementById('pgName').value.trim();
    if(!name){ msg.textContent = 'الرجاء كتابة اسم البرنامج.'; msg.className = 'save-msg error'; return; }
  }

  if(pgSessionsDraft.some(s => !s.week_label || !s.week_label.trim())){
    msg.textContent = 'الرجاء تحديد الأسبوع المخطَّط لكل حصة.';
    msg.className = 'save-msg error';
    return;
  }

  const sessionsPlan = pgSessionsDraft.map(s => ({ ...s, week_label: s.week_label.trim() }));

  const btn = document.getElementById('pgSaveBtn');
  btn.disabled = true;

  try{
    if(isScheduleEditOnly){
      /* نعيد قراءة الحالة الحالية من القاعدة مباشرة قبل الحفظ — لا نعتمد على
         المسودة المحلية وحدها (pgSessionsDraft نسخة أُخذت وقت فتح "تعديل
         الجدول"): لو وُثّقت حصة من جهاز/تبويب آخر بعد فتح النموذج وقبل حفظه،
         الحفظ بالمسودة القديمة فقط كان سيُصفّر تلك الحصة الموثَّقة حديثًا
         ويفقد ربطها بشاهدها الفعلي (بيانات ضائعة صامتة). */
      const { data: freshProg, error: fetchErr } = await sb.from('activity_programs').select('sessions').eq('id', currentProgramId).maybeSingle();
      if(fetchErr) throw fetchErr;
      const freshSessions = (freshProg && freshProg.sessions) || [];
      const freshBySessionNo = new Map(freshSessions.map(s => [s.session_no, s]));
      /* أي تقدّم فعلي بالحصة — إما الشكل القديم (s.done، برنامج بلا شُعب
         مرتبطة) أو الجديد (section_status، لأي شعبة واحدة على الأقل).
         بدون تغطية section_status هنا، نفس حادثة "بيانات ضائعة صامتة"
         الموثَّقة أعلاه تتكرر فعليًا لكل برنامج مرتبط بشُعب. */
      const hasProgress = s => !!s.done || Object.values(s.section_status || {}).some(v => v && v.done);

      const merged = sessionsPlan.map(s => {
        const fresh = freshBySessionNo.get(s.session_no);
        if(!fresh) return s;
        if(fresh.done) return { ...s, done: fresh.done, done_date: fresh.done_date, shahid_id: fresh.shahid_id };
        if(fresh.section_status) return { ...s, section_status: { ...(s.section_status || {}), ...fresh.section_status } };
        return s;
      });

      /* لو وُثّقت حصة (أو شعبة منها) من مكان آخر ثم أزالها المستخدم من هذا
         الجدول قبل الحفظ (لم يكن يعلم بتوثيقها وقت فتح التعديل)، لا نفقدها
         بصمت — نُعيدها بنهاية القائمة بدل حذفها فعليًا */
      const mergedSessionNos = new Set(merged.map(s => s.session_no));
      const reintroduced = freshSessions.filter(s => hasProgress(s) && !mergedSessionNos.has(s.session_no));
      const finalSessions = merged.concat(reintroduced);
      if(reintroduced.length){
        showToast('تنبيه: حصة تم توثيقها حديثًا من مكان آخر — أُعيدت للجدول تلقائيًا كي لا تُفقد', 'error');
      }

      /* student_count يُحفظ هنا أيضًا — خلل حقيقي سابق: الحقل ظاهر وقابل
         للتعديل بشاشة "تعديل الجدول" لكن لم يكن يُحفَظ إطلاقًا (الحفظ هنا
         كان يحدِّث sessions/total_sessions فقط)، فأي تعديل يدوي عليه، أو
         القيمة المحسوبة تلقائيًا من الشُعب أدناه، كانت تُفقد بصمت. */
      const studentCount = document.getElementById('pgStudentCount').value ? Number(document.getElementById('pgStudentCount').value) : null;
      const { error } = await sb.from('activity_programs')
        .update({ sessions: finalSessions, total_sessions: finalSessions.length, student_count: studentCount })
        .eq('id', currentProgramId);
      if(error) throw error;
      await warnOnSectionWeekConflicts(currentProgramId, finalSessions);
      await saveProgramSectionLinks(currentProgramId);
      await loadActivityPrograms();
      msg.textContent = 'تم تحديث الجدول ✓';
      msg.className = 'save-msg ok';
      showToast('تم تحديث الجدول بنجاح', 'ok');
      setTimeout(() => showProgramDetail(currentProgramId), 600);
    } else {
      const record = {
        user_id: currentUser.id,
        name: document.getElementById('pgName').value.trim(),
        total_sessions: sessionsPlan.length,
        student_count: document.getElementById('pgStudentCount').value ? Number(document.getElementById('pgStudentCount').value) : null,
        element_key: document.getElementById('pgElementSelect').value || null,
        cycle_year: getCycleYear(),
        sessions: sessionsPlan
      };
      const { data: inserted, error } = await sb.from('activity_programs').insert(record).select().single();
      if(error) throw error;
      await warnOnSectionWeekConflicts(inserted.id, sessionsPlan);
      await saveProgramSectionLinks(inserted.id);
      await loadActivityPrograms();
      msg.textContent = 'تم إنشاء البرنامج ✓';
      msg.className = 'save-msg ok';
      showToast('تم إنشاء البرنامج بنجاح', 'ok');
      setTimeout(() => showProgramDetail(inserted.id), 600);
    }
  } catch(err){
    msg.textContent = 'حدث خطأ أثناء الحفظ: ' + err.message;
    msg.className = 'save-msg error';
    showToast('حدث خطأ أثناء الحفظ', 'error');
  } finally {
    btn.disabled = false;
  }
}

/* ============ تفاصيل البرنامج ============ */
/* {id, label}[] — لا نكتفي بالتسمية النصية هنا (خلافًا للإصدار السابق)
   لأن توثيق كل شعبة بمفردها (documentProgramSessionForSection) يحتاج
   معرّف الشعبة الفعلي، لا نصًا فقط. */
let programDetailSections = [];

async function loadProgramDetailSections(programId){
  const [{ data: links }] = await Promise.all([
    sb.from('program_sections').select('section_id').eq('program_id', programId).eq('teacher_id', currentUser.id),
    pgCrmSections.length ? Promise.resolve() : loadProgramFormSections()
  ]);
  const ids = (links || []).map(l => l.section_id);
  programDetailSections = ids.map(id => {
    const sec = pgCrmSections.find(s => s.id === id);
    const grade = sec ? pgCrmGradeLevels.find(g => g.id === sec.grade_level_id) : null;
    return sec ? { id, label: `${grade ? grade.name + ' - ' : ''}شعبة ${sec.name}` } : null;
  }).filter(Boolean);
}

async function showProgramDetail(programId){
  /* لازم hideAllMainViews + إظهار #programsView هنا صراحة (مثل showPrograms
     تمامًا) — لا نعتمد على كون #programsView ظاهرة أصلًا: هذي الدالة تُستدعى
     أيضًا من نموذج الشاهد (بعد توثيق حصة) وهو شاشة مختلفة تمامًا (#formView).
     بدون هذا، يبقى نموذج الشاهد ظاهرًا كما هو رغم نجاح الحفظ فعليًا، فيظن
     المستخدم أن الحفظ لم يتم ويضغط "حفظ" مرة أخرى — يحفظ شاهدًا مكررًا. */
  hideAllMainViews();
  setActiveBottomTab('work');
  document.getElementById('programsView').style.display = 'block';
  currentProgramId = programId;
  showProgramsSection('detail');
  document.getElementById('programDetailBody').innerHTML = '<div class="loading-state">جارِ التحميل...</div>';
  /* استعلامات مستقلة — بالتوازي بدل التتابع لتقليل زمن الانتظار على جلسة باردة */
  await Promise.all([
    activityPrograms.length ? Promise.resolve() : loadActivityPrograms(),
    myRecords.length ? Promise.resolve() : loadMyShawahid(),
    loadProgramDetailSections(programId),
  ]);
  if(String(currentProgramId) !== String(programId)) return; /* انتقل المعلم لبرنامج آخر أثناء الانتظار */
  renderProgramDetail(programId, programsWeekLabelCache.label);
  /* مؤشر "هذا الأسبوع" يحتاج التقويم — يُرسم بعد وصوله لو ما زال نفس البرنامج مفتوحًا */
  const weekLabel = await resolveProgramsWeekLabel();
  if(weekLabel && String(currentProgramId) === String(programId) &&
     document.getElementById('programsDetailSection').style.display === 'block'){
    renderProgramDetail(programId, weekLabel);
  }
}

function renderProgramDetail(programId, weekLabel){
  const p = activityPrograms.find(x => String(x.id) === String(programId));
  const body = document.getElementById('programDetailBody');
  if(!p){ body.innerHTML = '<div class="empty-state">تعذّر إيجاد هذا البرنامج.</div>'; return; }
  weekLabel = weekLabel || programsWeekLabelCache.label || '';

  document.getElementById('programDetailTitle').textContent = p.name;
  const sectionIds = programDetailSections.map(sec => sec.id);
  const { done, total, pct, isDone } = programProgress(p, sectionIds);
  const elLabel = (DB_ELEMENTS.find(e => e.key === p.element_key) || {}).label;
  const pid = escapeHtml(String(p.id));

  /* كل حصة: دائرة حالة (✓ مكتملة / ذهبية = الحالية / رمادية = قادمة) + بطاقة.
     برنامج بشُعب: كبسولة لكل شعبة — خضراء = وُثّقت (لمسة = عرض الشاهد)، منقّطة =
     توثيق بلمسة واحدة. بلا شُعب: زر واحد للحصة. حذف الشاهد بقي متاحًا لكن
     كأيقونة 🗑 منفصلة صغيرة (بعد التأكيد + مهلة التراجع الموجودتين). */
  const sessions = programSessionsSorted(p);
  const firstIncomplete = sessions.find(s => programSessionIncomplete(s, sectionIds));
  const sessionsHtml = sessions.map(s => {
    const incomplete = programSessionIncomplete(s, sectionIds);
    const isThisWeek = !!weekLabel && (s.week_label || '').trim() === weekLabel && incomplete;
    const isCur = incomplete && (isThisWeek || (!weekLabel && firstIncomplete === s));
    const numCls = !incomplete ? 'ok' : (isCur ? 'cur' : '');
    const title = `الحصة ${s.session_no}${s.week_label ? ' — ' + escapeHtml(s.week_label) : ''}`;
    const weekChip = isThisWeek ? '<span class="pg-chip warn">هذا الأسبوع</span>' : '';
    let inner;
    if(sectionIds.length){
      const doneCount = sectionIds.filter(id => s.section_status && s.section_status[id] && s.section_status[id].done).length;
      const chips = programDetailSections.map(sec => {
        const st = (s.section_status && s.section_status[sec.id]) || {};
        return st.done
          ? `<span class="pg-sc-grp"><button type="button" class="pg-sc ok" onclick="viewProgramSessionShahid('${escapeHtml(String(st.shahid_id || ''))}')">✓ ${escapeHtml(sec.label)}</button><button type="button" class="pg-del" aria-label="حذف الشاهد" title="حذف الشاهد" onclick="deleteProgramSessionShahid('${escapeHtml(String(st.shahid_id || ''))}', '${pid}')">🗑</button></span>`
          : `<span class="pg-sc-grp"><button type="button" class="pg-sc todo" onclick="documentProgramSessionForSection('${pid}', ${s.session_no}, '${escapeHtml(String(sec.id))}')">+ وثّق ${escapeHtml(sec.label)}</button><button type="button" class="pg-sc pg-link" title="وثّقتها سابقًا — اربطها بشاهد موجود" onclick="linkProgramSessionFromDetail('${pid}', ${s.session_no}, '${escapeHtml(String(sec.id))}', '${escapeHtml(String(sec.label).replace(/'/g, ''))}')">ربط</button></span>`;
      }).join('');
      const legacy = programLegacyWholeDoc(s, sectionIds);
      const legacyHtml = legacy ? `<div class="pg-legacy">هذه الحصة وُثّقت «كاملة» بشاهد قبل ربط البرنامج بالشعب — لأي شعبة هو؟ اربطه بها بدل توثيقها مرتين، أو احذفه إن كان مكررًا.</div>
        <div class="pg-secrow"><span class="pg-sc-grp"><button type="button" class="pg-sc" onclick="viewProgramSessionShahid('${escapeHtml(legacy)}')">عرض الشاهد</button><button type="button" class="pg-del" aria-label="حذف الشاهد" title="حذف الشاهد" onclick="deleteProgramSessionShahid('${escapeHtml(legacy)}', '${pid}')">🗑</button></span>${programDetailSections
          .filter(sec => !(s.section_status && s.section_status[sec.id] && s.section_status[sec.id].done))
          .map(sec => `<button type="button" class="pg-sc todo" onclick="assignWholeSessionShahid('${pid}', ${s.session_no}, '${escapeHtml(String(sec.id))}')">هو لـ${escapeHtml(sec.label)}</button>`).join('')}</div>` : '';
      inner = `<div class="pg-sbox-h"><b>${title}</b>${weekChip}<small>${doneCount} من ${sectionIds.length} شُعب</small></div><div class="pg-secrow">${chips}</div>${legacyHtml}`;
    } else {
      const act = s.done
        ? `<button type="button" class="pg-sbtn o" onclick="viewProgramSessionShahid('${escapeHtml(String(s.shahid_id || ''))}')">عرض الشاهد</button><button type="button" class="pg-del" aria-label="حذف الشاهد" title="حذف الشاهد" onclick="deleteProgramSessionShahid('${escapeHtml(String(s.shahid_id || ''))}', '${pid}')">🗑</button>`
        : `<button type="button" class="pg-sbtn" onclick="documentProgramSession('${pid}', ${s.session_no})">وثّق</button><button type="button" class="pg-sbtn o pg-link" title="وثّقتها سابقًا — اربطها بشاهد موجود" onclick="linkProgramSessionFromDetail('${pid}', ${s.session_no})">ربط</button>`;
      const sub = s.done ? `<small>✓ وُثّقت${s.done_date ? ' — ' + escapeHtml(s.done_date) : ''}</small>` : '<small>لم تُوثَّق بعد</small>';
      inner = `<div class="pg-sbox-h"><b>${title}</b>${weekChip}${sub}${act}</div>`;
    }
    return `<div class="pg-ses"><div class="pg-num ${numCls}">${!incomplete ? '✓' : s.session_no}</div>
      <div class="pg-sbox ${isCur ? 'cur' : ''} ${incomplete && !isCur ? 'future' : ''}">${inner}</div></div>`;
  }).join('');

  const left = total - done;
  const sumSub = isDone ? 'اكتمل توثيق كل الحصص' : `تبقّى ${left} ${sectionIds.length ? 'فتحة توثيق' : (left === 1 ? 'حصة' : 'حصص')}`;
  body.innerHTML = `
    <div class="pg-sum"><div class="pg-ring" style="background:conic-gradient(#1F7A6A 0 ${pct}%, #E5E0D4 0)"><i>${done}/${total}</i></div>
      <div><b>${isDone ? '✓ اكتمل البرنامج' : pct + '% من التوثيق'}</b><small>${sumSub}</small></div></div>
    <div class="pg-chips">
      ${p.student_count ? `<span class="pg-mc">👥 ${escapeHtml(String(p.student_count))} طالبًا</span>` : ''}
      ${elLabel ? `<span class="pg-mc">🎯 ${escapeHtml(elLabel)}</span>` : ''}
      ${p.cycle_year ? `<span class="pg-mc">📅 ${escapeHtml(p.cycle_year)}</span>` : ''}
      ${programDetailSections.length ? `<span class="pg-mc">🏫 ${escapeHtml(programDetailSections.map(sec => sec.label).join('، '))}</span>` : ''}
    </div>
    ${sessionsHtml}`;
}

/* ============ توثيق حصة من برنامج — يفتح نموذج الشاهد المعتاد مُعبَّأ مسبقًا ============ */
function documentProgramSession(programId, sessionNo){
  const p = activityPrograms.find(x => String(x.id) === String(programId));
  if(!p) return;

  startNewShahid();
  programSessionContext = { programId: p.id, sessionNo };
  document.getElementById('mLesson').value = `${p.name} — الحصة ${sessionNo} من ${p.total_sessions}`;
  if(p.element_key){
    elementSelect.value = p.element_key;
    updateExample();
  }
  formDirty = true;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* توثيق حصة لشعبة واحدة بعينها — لبرنامج مرتبط بأكثر من شعبة، حيث كل
   شعبة تُوثَّق بوقتها الخاص بشاهد مستقل (باتفاق صريح مع المستخدم). يملأ
   "الصف/الفصل" تلقائيًا باسم الشعبة المحدَّدة — بدل الصف الافتراضي
   بالإعدادات الشخصية الذي لا علاقة له بالشعبة الفعلية المُدرَّسة. */
async function documentProgramSessionForSection(programId, sessionNo, sectionId){
  const p = activityPrograms.find(x => String(x.id) === String(programId));
  if(!p) return;
  const sec = programDetailSections.find(s => s.id === sectionId);
  /* الحصة موثّقة «كاملة» قبل ربط الشعب: ربما هذا شاهد هذه الشعبة — نسأل قبل شاهد ثانٍ لنفس العمل */
  const ses = (p.sessions || []).find(x => x.session_no === sessionNo);
  if(programLegacyWholeDoc(ses, programDetailSections.map(x => x.id))){
    const label = sec ? sec.label : 'هذه الشعبة';
    if(await showConfirm(`هذه الحصة وُثّقت «كاملة» بشاهد سابق قبل ربط البرنامج بالشعب.\nإن كان هو شاهد ${label} فاربطه بها، فالعمل الواحد لا يُوثَّق مرتين.\n\nربط الشاهد السابق بـ${label}؟`)){
      await assignWholeSessionShahid(programId, sessionNo, sectionId);
      return;
    }
    if(!(await showConfirm(`توثيق الحصة ${sessionNo} لـ${label} بشاهد جديد؟ (الشاهد السابق لشعبة أخرى)`))) return;
  }

  startNewShahid();
  programSessionContext = { programId: p.id, sessionNo, sectionId };
  document.getElementById('mClass').value = sec ? sec.label : '';
  document.getElementById('mLesson').value = `${p.name} — الحصة ${sessionNo} من ${p.total_sessions}${sec ? ' — ' + sec.label : ''}`;
  if(p.element_key){
    elementSelect.value = p.element_key;
    updateExample();
  }
  formDirty = true;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ربط شاهد «الحصة كاملة» بشعبته (برنامج رُبط بالشعب بعد التوثيق): يُقرأ البرنامج من القاعدة أولًا
   (لا النسخة المحلية — CLAUDE.md §4)، والشعبة يجب أن تبقى غير موثّقة. الشاهد ينتقل لشعبته فتُحسب له،
   ويُفرَّغ ربط «الحصة كاملة» فلا يُعرض التنبيه ثانية */
let programAssignBusy = false;
async function assignWholeSessionShahid(programId, sessionNo, sectionId){
  if(programAssignBusy || !currentUser) return;
  programAssignBusy = true;
  const uid = currentUser.id;
  try{
    const { data: prog, error } = await sb.from('activity_programs').select('sessions').eq('id', programId).eq('user_id', uid).maybeSingle();
    if(error || !prog){ showToast('تعذّر تحميل البرنامج', 'error'); return; }
    const ses = (prog.sessions || []).find(x => x.session_no === sessionNo);
    const shahidId = programLegacyWholeDoc(ses, [sectionId]);
    if(!shahidId){ showToast('تغيّرت حالة الحصة — أعد فتح البرنامج', 'error'); return; }
    if(ses.section_status && ses.section_status[sectionId] && ses.section_status[sectionId].done){
      showToast('هذه الشعبة موثّقة بشاهد آخر — احذف المكرر بدل ربطه', 'error'); return;
    }
    const sessions = (prog.sessions || []).map(x => x.session_no !== sessionNo ? x : {
      ...x, done: false, done_date: null, shahid_id: null,
      section_status: { ...(x.section_status || {}), [sectionId]: { done: true, done_date: x.done_date || localIsoDate(), shahid_id: shahidId } }
    });
    const { error: upErr } = await sb.from('activity_programs').update({ sessions }).eq('id', programId).eq('user_id', uid);
    if(upErr){ showToast('تعذّر الربط: ' + upErr.message, 'error'); return; }
    /* الشاهد نفسه يعرف شعبته (للختم والمرجع) — best-effort: الربط بالبرنامج تمّ أعلاه */
    const ref = `program:${programId}:${sessionNo}:${sectionId}`;
    let { error: shErr } = await sb.from('shawahid').update({ program_section_id: sectionId, source_ref: ref }).eq('id', shahidId).eq('user_id', uid);
    if(shErr) await sb.from('shawahid').update({ program_section_id: sectionId }).eq('id', shahidId).eq('user_id', uid);
    const local = activityPrograms.find(x => String(x.id) === String(programId));
    if(local) local.sessions = sessions;
    const rec = (typeof myRecords !== 'undefined' ? myRecords : []).find(r => String(r.id) === shahidId);
    if(rec) rec.program_section_id = sectionId;
    showToast('رُبط الشاهد بشعبته ✓', 'ok');
    if(String(currentProgramId) === String(programId)) renderProgramDetail(programId);
  } finally {
    programAssignBusy = false;
  }
}

/* تُستدعى من saveShahid (app-09) بعد نجاح إدراج شاهد يوثّق حصة من برنامج،
   ومن التراجع عن حذف شاهد كان موثِّقًا لحصة (deleteRecord) — تُحدِّث حالة
   الحصة في activity_programs.sessions دون التأثير على غيرها. doneDate
   اختياري (لتاريخ اليوم افتراضيًا) — يُستخدم للتراجع عن الحذف بنفس تاريخ
   التوثيق الأصلي بدل تاريخ اليوم. sectionId اختياري: لو موجود (برنامج
   مرتبط بشُعب)، التحديث يذهب لـsection_status[sectionId] بدل الحقول
   العلوية للحصة — بلا أي أثر على برامج بلا شُعب مرتبطة (سلوك أصلي كامل).
   نقرأ الحالة الحالية من القاعدة مباشرة (لا من activityPrograms المحمَّلة
   بالذاكرة) حتى تعمل الدالة حتى لو لم تُفتح شاشة "برامجي" أصلًا بهذه
   الجلسة، وحتى لا تُكتب فوق أي تعديل حصل على الجدول من مكان آخر (تبويب/جهاز
   آخر) بين وقت تحميل البرنامج ووقت حفظ الشاهد. */
/* يُرجع true عند النجاح وfalse عند الفشل (يستعمله ربط شاهد قائم بحصة، app-54، ليتراجع عن الربط) */
async function markProgramSessionDone(programId, sessionNo, shahidId, doneDate, sectionId){
  const uid = currentUser && currentUser.id;
  const { data: prog, error: fetchErr } = await sb.from('activity_programs').select('sessions').eq('id', programId).eq('user_id', uid).maybeSingle();
  if(fetchErr || !prog){
    showToast('تم حفظ الشاهد، لكن تعذّر تحديث تقدّم البرنامج.', 'error');
    return false;
  }
  const resolvedDate = doneDate || new Date().toISOString().slice(0, 10);

  const sessions = (prog.sessions || []).map(s => {
    if(s.session_no !== sessionNo) return s;
    if(sectionId){
      const section_status = { ...(s.section_status || {}), [sectionId]: { done: true, done_date: resolvedDate, shahid_id: shahidId } };
      return { ...s, section_status };
    }
    return { ...s, done: true, done_date: resolvedDate, shahid_id: shahidId };
  });

  const { error } = await sb.from('activity_programs').update({ sessions }).eq('id', programId).eq('user_id', uid);
  if(error){
    showToast('تم حفظ الشاهد، لكن تعذّر تحديث تقدّم البرنامج: ' + error.message, 'error');
    return false;
  }
  const local = activityPrograms.find(p => String(p.id) === String(programId));
  if(local) local.sessions = sessions;
  return true;
}

/* قراءة فقط: حالة الحصة (أو شعبتها) كما هي الآن بالقاعدة — {done, done_date, shahid_id} أو null.
   تُستعمل قبل حذف شاهد لحفظ تاريخ توثيقه الأصلي بسلة المحذوفات. */
async function readProgramSessionLink(programId, sessionNo, sectionId){
  const { data: prog, error } = await sb.from('activity_programs').select('sessions').eq('id', programId).maybeSingle();
  if(error || !prog) return null;
  const session = (prog.sessions || []).find(s => s.session_no === sessionNo) || null;
  return sectionId ? ((session && session.section_status && session.section_status[sectionId]) || null) : session;
}

/* تُستدعى من deleteRecord (app-09) عند حذف شاهد كان يوثّق حصة من برنامج —
   تُعيد تلك الحصة (أو شعبتها المحدَّدة، لو sectionId موجودة) لحالة "لم
   تُوثَّق بعد" حتى تبقى قابلة لإعادة التوثيق، بدل أن تبقى عالقة للأبد على
   أنها موثَّقة بشاهد لم يعد موجودًا. تُرجع {done, done_date, shahid_id}
   كما كانت قبل التفريغ (لاستخدامها بالتراجع عن الحذف إن حصل) — نفس الشكل
   بالحالتين (الحصة كاملة أو شعبة بعينها) حتى يبقى المستدعي (deleteRecord)
   موحَّدًا بلا تفرّع. */
async function clearProgramSessionLink(programId, sessionNo, sectionId){
  const { data: prog, error: fetchErr } = await sb.from('activity_programs').select('sessions').eq('id', programId).maybeSingle();
  if(fetchErr || !prog) return null;

  const sessions = prog.sessions || [];
  const session = sessions.find(s => s.session_no === sessionNo) || null;
  const previous = sectionId
    ? (session && session.section_status && session.section_status[sectionId]) || null
    : session;

  const updated = sessions.map(s => {
    if(s.session_no !== sessionNo) return s;
    if(sectionId){
      const section_status = { ...(s.section_status || {}) };
      delete section_status[sectionId];
      return { ...s, section_status };
    }
    return { ...s, done: false, done_date: null, shahid_id: null };
  });

  const { error } = await sb.from('activity_programs').update({ sessions: updated }).eq('id', programId);
  if(error) return previous; /* حتى لو فشل التحديث، previous معروفة فعلًا من الجلب أعلاه —
    تفيد المتصل (تراجع عن الحذف) باستعادة التاريخ الأصلي بدل تاريخ اليوم، حتى لو تعذّر
    تفريغ الحصة فعليًا بالقاعدة (فشل مستقل عن مجرد معرفة قيمتها السابقة) */

  const local = activityPrograms.find(p => String(p.id) === String(programId));
  if(local) local.sessions = updated;
  return previous;
}

function viewProgramSessionShahid(shahidId){
  if(!shahidId){ showToast('تعذّر إيجاد هذا الشاهد', 'error'); return; }
  const rec = myRecords.find(r => String(r.id) === String(shahidId));
  if(!rec){ showToast('تعذّر إيجاد هذا الشاهد', 'error'); return; }
  editRecord(shahidId);
}

/* حذف شاهد يوثّق حصة من برنامج، مباشرة من شاشة "برامجي" — بلا حاجة للذهاب
   إلى "شواهدي". تُعيد استخدام deleteRecord (app-09) بكل منطقها الحالي
   (تأكيد، تراجع لبضع ثوانٍ، تنظيف الصور) بدل تكرارها، مع afterDelete
   لإعادة رسم تفاصيل البرنامج فورًا فتظهر الحصة "لم تُوثَّق بعد" مباشرة —
   بدل انتظار انتهاء مهلة التراجع كاملة (٥ ثوانٍ). */
function deleteProgramSessionShahid(shahidId, programId){
  if(!shahidId){ showToast('تعذّر إيجاد هذا الشاهد', 'error'); return; }
  /* afterDelete قد يُستدعى بعد ثوانٍ (خصوصًا لو تراجع المستخدم خلال مهلة
     التراجع الخمس)، وخلالها قد يكون المستخدم انتقل لتفاصيل برنامج آخر —
     re-render بلا هذا التحقق يستبدل شاشة البرنامج المفتوحة فعليًا حاليًا
     ببيانات البرنامج القديم بالخطأ (نفس #programDetailBody للجميع). */
  return deleteRecord(shahidId, () => {
    if(String(currentProgramId) === String(programId)) renderProgramDetail(programId);
  });
}

let programDeleting = false; /* يمنع حذفًا مزدوجًا بنقرتين متتاليتين */
async function deleteActivityProgram(id){
  if(programDeleting) return;
  programDeleting = true;
  try{ await deleteActivityProgramConfirmed(id); } finally { programDeleting = false; }
}
async function deleteActivityProgramConfirmed(id){
  const ok = await showConfirm('حذف هذا البرنامج؟ الشواهد المرتبطة بحصصه المُوثَّقة تبقى محفوظة في "الشواهد". يبقى البرنامج في «المحذوفات» ' + TRASH_DAYS + ' يومًا (يُعاد ربط شواهده عند الاسترجاع).');
  if(!ok || !currentUser) return;
  const uid = currentUser.id;

  const prot = await trashProtect(() => trashCaptureProgram(id, uid));
  if(!prot) return;
  const { error } = await sb.from('activity_programs').delete().eq('id', id).eq('user_id', uid);
  if(error){ await trashDiscard(prot.id); showToast('تعذّر الحذف: ' + error.message, 'error'); return; }

  activityPrograms = activityPrograms.filter(p => String(p.id) !== String(id));
  showPrograms();
  trashOfferUndo('تم حذف البرنامج', prot.id, async () => {
    if(document.getElementById('programsView').style.display !== 'none') await showPrograms();
  });
}

/* ============ تصدير ملخص البرنامج — تصميم أصلي خفيف واحترافي (ليس نسخة من النموذج الرسمي) ============ */
function metaCellProgram(label, value){
  return `<div style="flex:1 1 33%;padding:8px 12px;border-left:1px solid #d3dee6;box-sizing:border-box;">
    <div style="font-size:8.5px;color:#51636d;margin-bottom:3px;">${escapeHtml(label)}</div>
    <div style="font-size:11px;font-weight:700;color:#15445a;">${escapeHtml(value || '—')}</div>
  </div>`;
}
function sectionProgram(title, bodyHtml){
  return `<div style="margin:14px 28px 0;">
    <div style="font-size:11.5px;font-weight:700;color:#15445a;margin-bottom:6px;display:flex;align-items:center;gap:6px;">
      <span style="width:4px;height:12px;background:#3d7eb9;display:inline-block;"></span>${escapeHtml(title)}
    </div>
    ${bodyHtml}
  </div>`;
}
function buildProgramSummaryHtml(program){
  const sectionIds = programDetailSections.map(sec => sec.id);
  const { done, total, pct, isDone } = programProgress(program, sectionIds);
  const elLabel = (DB_ELEMENTS.find(e => e.key === program.element_key) || {}).label;
  const teacherName = (currentUser.user_metadata && currentUser.user_metadata.full_name) || '';

  const rowsHtml = sectionIds.length
    ? (program.sessions || []).flatMap(s => programDetailSections.map(sec => {
        const st = (s.section_status && s.section_status[sec.id]) || {};
        return `<tr style="border-bottom:1px solid #d3dee6;">
          <td style="padding:8px 10px;font-size:10.5px;text-align:center;">${s.session_no}</td>
          <td style="padding:8px 10px;font-size:10.5px;">${escapeHtml(s.week_label || '—')}</td>
          <td style="padding:8px 10px;font-size:10.5px;">${escapeHtml(sec.label)}</td>
          <td style="padding:8px 10px;font-size:10.5px;text-align:center;">${st.done ? '✓ وُثّقت' : '—'}</td>
          <td style="padding:8px 10px;font-size:10.5px;text-align:center;">${escapeHtml(st.done_date || '—')}</td>
        </tr>`;
      })).join('')
    : (program.sessions || []).map(s => `
      <tr style="border-bottom:1px solid #d3dee6;">
        <td style="padding:8px 10px;font-size:10.5px;text-align:center;">${s.session_no}</td>
        <td style="padding:8px 10px;font-size:10.5px;">${escapeHtml(s.week_label || '—')}</td>
        <td style="padding:8px 10px;font-size:10.5px;text-align:center;">${s.done ? '✓ وُثّقت' : '—'}</td>
        <td style="padding:8px 10px;font-size:10.5px;text-align:center;">${escapeHtml(s.done_date || '—')}</td>
      </tr>`).join('');

  return `
  <div dir="rtl" style="width:794px;background:#fff;font-family:${MOE_FONT};color:#232323;box-sizing:border-box;">
    <div style="padding-top:22px;">${moeHeaderHtml('ملخص برنامج نشاط طلابي', isDone ? 'مكتمل ✓' : pct + '% مكتمل')}</div>
    <div style="display:flex;flex-wrap:wrap;margin:12px 28px 0;border:1px solid #d3dee6;border-radius:4px;overflow:hidden;">
      ${metaCellProgram('اسم البرنامج', program.name)}
      ${metaCellProgram('المعلم', teacherName)}
      ${metaCellProgram('عدد الحصص', String(program.total_sessions))}
      ${metaCellProgram('عدد الطلبة', program.student_count ? String(program.student_count) : '—')}
      ${metaCellProgram('العنصر المرتبط', elLabel || '—')}
      ${metaCellProgram('السنة الدراسية', program.cycle_year || '—')}
      ${metaCellProgram('الشُعب', programDetailSections.length ? programDetailSections.map(sec => sec.label).join('، ') : '—')}
    </div>
    ${sectionProgram('جدول الحصص وحالة التوثيق', `
      <table style="width:100%;border-collapse:collapse;background:#f4f8fb;">
        <thead>
          <tr style="border-bottom:1px solid #d3dee6;">
            <th style="padding:8px 10px;font-size:9.5px;color:#51636d;text-align:center;">الحصة</th>
            <th style="padding:8px 10px;font-size:9.5px;color:#51636d;text-align:right;">الأسبوع المخطَّط</th>
            ${sectionIds.length ? '<th style="padding:8px 10px;font-size:9.5px;color:#51636d;text-align:right;">الشعبة</th>' : ''}
            <th style="padding:8px 10px;font-size:9.5px;color:#51636d;text-align:center;">الحالة</th>
            <th style="padding:8px 10px;font-size:9.5px;color:#51636d;text-align:center;">تاريخ التوثيق</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>`)}
    ${sectionProgram('التقدّم الإجمالي', `<div style="font-size:11px;">تم توثيق <b>${done}</b> من إجمالي <b>${total}</b> ${sectionIds.length ? 'فتحة توثيق' : 'حصص'} (${pct}%).</div>`)}
    ${moeSignHtml(['توقيع المعلم'], '22px 28px 0')}
    ${moeStripHtml('16px 28px 14px')}
  </div>`;
}

async function printProgramSummary(programId, evt){
  const p = activityPrograms.find(x => String(x.id) === String(programId));
  if(!p) return;
  const btn = evt ? evt.target.closest('button') : null;
  beginExportBusy(btn, 'جارٍ التجهيز...');
  try{
    /* نص حقيقي (app-35): الملخص صفحة واحدة تُضبط على A4 كما كان تصدير PDF */
    await shahidWarmLogos();
    await printPages([{ html: buildProgramSummaryHtml(p), fit: 'page' }], printFileTitle('ملخص-البرنامج'));
  } catch(err){
    showToast('تعذّر تجهيز الطباعة: ' + err.message, 'error');
  } finally {
    endExportBusy(btn);
  }
}
