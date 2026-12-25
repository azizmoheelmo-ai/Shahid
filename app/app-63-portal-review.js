'use strict';
/* ============================================================
   المراجعة قبل الاختبار — جهة المعلم (STUDENT-PORTAL.md §6)
   ------------------------------------------------------------
   الطالب يحل جولات تدريبية من صفحته (api/_review.js)؛ وهنا يفتحها المعلم لطلابه أو يغلقها، ويرى جولات كل طالب
   ومستواه ومواضيع ضعفه. قراءة فقط عدا «فتح/إغلاق»: لا تكتب شيئًا في الدرجات، ونتائجها تظهر في التقرير التحليلي.
   - المدخل: صف في تبويب «الطلاب» من «صفحات الطلاب» (app-61)، ويُعرض داخل الشاشة نفسها (st.tab = 'review').
   - كل استعلام بتصفية المعلم صراحةً.
   ============================================================ */

/* حدود الجاهزية من 100 — مرآة READY/NEAR في api/_review.js (اختبار يقارن) */
const RV_READY = 90, RV_NEAR = 75;
const RV_LEVELS = {
  ready: ['جاهز', 'is-ok'], near: ['قريب من الجاهزية', 'is-gold'], not: ['ليس جاهزًا بعد', 'is-red'],
  unknown: ['حلّ بمساعدة', 'is-blue'], started: ['لم يكمل', 'is-gold'], none: ['لم يبدأ', '']
};

function rvLevel(score, total, self){
  if(self !== true) return 'unknown';
  const p = Number(total) ? 100 * Number(score) / Number(total) : 0;
  return p >= RV_READY ? 'ready' : (p >= RV_NEAR ? 'near' : 'not');
}

/* يوم الجولة بتوقيت السعودية (UTC+3 طوال العام)، كما يراه الطالب في صفحته */
function rvDay(iso){ const t = Date.parse(iso); return isFinite(t) ? new Date(t + 3 * 3600000).toISOString().slice(0, 10) : ''; }

/* مواضيع الخطأ في جولة: [[الموضوع، عدد]] */
function rvTopics(round){
  const t = round && round.result && round.result.t;
  return (Array.isArray(t) ? t : []).filter(x => Array.isArray(x) && typeof x[0] === 'string' && Number(x[1]) > 0).map(x => [x[0], Number(x[1])]);
}

/* اسم موضوع مهرّب ومعزول الاتجاه: «used to» وسط سطر عربي لا ينقسم ترتيبه */
function rvBdi(t){ return `<bdi>${escapeHtml(t)}</bdi>`; }

/* دالة صرفة: حال طالب من جولاته. الحكم من آخر جولة حلّها بنفسه (الأحدث لا الأعلى: هو مستواه الآن) */
function rvStudentState(rounds, studentId){
  const mine = (rounds || []).filter(r => r && r.student_id === studentId);
  const done = mine.filter(r => r.finished_at).sort((a, b) => String(b.finished_at).localeCompare(String(a.finished_at)));
  const open = mine.find(r => !r.finished_at) || null;
  const own = done.find(r => r.self_solved === true) || null;
  const key = own ? rvLevel(own.score, own.total, true) : (done.length ? 'unknown' : (open ? 'started' : 'none'));
  return { done, open, last: done[0] || null, own, key };
}

/* دالة صرفة: ملخص الشعبة — أعداد المستويات، والمواضيع بعدد من أخطأ فيها في آخر جولة له */
function rvSummary(students, rounds){
  const list = students.map(s => Object.assign({ s }, rvStudentState(rounds, s.id)));
  const n = { ready: 0, near: 0, not: 0, unknown: 0, started: 0, none: 0 };
  const topics = new Map();
  list.forEach(x => { n[x.key]++; rvTopics(x.last).forEach(([t]) => topics.set(t, (topics.get(t) || 0) + 1)); });
  /* من يحتاج المعلم أولًا */
  const order = ['not', 'near', 'unknown', 'started', 'none', 'ready'];
  list.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key) || String(a.s.full_name).localeCompare(String(b.s.full_name), 'ar'));
  return { list, n, tried: list.filter(x => x.done.length).length, topics: [...topics.entries()].sort((a, b) => b[1] - a[1]) };
}

/* لا يرمي: قبل تحديث القاعدة لا جدول، فلا يظهر المدخل أصلًا */
async function rvLoad(uid){
  try{
    const r = await sb.from('student_portal_reviews').select('id, title, section_ids, is_open, created_at').eq('teacher_id', uid).order('created_at', { ascending: false });
    if(r.error) throw r.error;
    const reviews = r.data || [];
    if(!reviews.length) return { reviews, rounds: [], error: null };
    const d = await fetchAllRows((from, to) => sb.from('student_portal_review_rounds')
      .select('id, student_id, review_id, step, self_solved, score, total, result, started_at, updated_at, finished_at')
      .eq('teacher_id', uid).order('id', { ascending: true }).range(from, to));
    return { reviews, rounds: d.data || [], error: d.error || null };
  } catch(e){ return { reviews: [], rounds: [], error: e }; }
}

/* طلاب المراجعة: في الشعبة المختارة وحدها إن أُعطيت (المراجعة قد تكون لأكثر من شعبة)، أو كلهم */
function rvStudentsOf(review, sectionId){
  const ids = new Set((review.section_ids || []).filter(x => !sectionId || x === sectionId));
  return (typeof crmStudents !== 'undefined' ? crmStudents : []).filter(s => ids.has(s.section_id));
}
function rvRoundsOf(st, review){ return st.review.rounds.filter(r => r.review_id === review.id); }
/* المراجعات المعروضة: للشعبة المختارة، أو كلها في «كل الشعب» */
function rvVisible(st){
  return ((st.review && st.review.reviews) || []).filter(r => !st.sectionId || (r.section_ids || []).includes(st.sectionId));
}

/* صف الدخول أعلى تبويب «الطلاب» */
function rvEntryHtml(st){
  const list = rvVisible(st);
  if(!list.length) return '';
  return `<div class="tlx-box rv-entry">${list.map(r => {
    const sum = rvSummary(rvStudentsOf(r, st.sectionId), rvRoundsOf(st, r));
    const sub = sum.tried ? `أكمل جولة ${sum.tried} من ${sum.list.length} · جاهز ${sum.n.ready}` : (r.is_open ? 'لم يكمل أحد جولة بعد' : 'لا يراها الطلاب حتى تفتحها');
    return `<button type="button" class="tlx-row" onclick="rvOpen('${phId(r.id)}')"><span class="tlx-row-main"><b>${escapeHtml(r.title)}</b><small>${escapeHtml(sub)}</small></span><span class="tlx-pill ${r.is_open ? 'is-ok' : ''}">${r.is_open ? 'مفتوحة' : 'مغلقة'}</span><span class="tlx-chev" aria-hidden="true">‹</span></button>`;
  }).join('')}</div>`;
}

function rvOpen(id){
  const st = spState;
  if(!st || !spOpen() || !rvVisible(st).some(r => r.id === id)) return;
  phSetTab('students');
  st.tab = 'review'; st.rvId = id; st.rvRow = null; st.rvSure = false; st.rl = null;
  spRender();
}
function rvRow(studentId){ const st = spState; if(!st || !spOpen()) return; st.rvRow = st.rvRow === studentId ? null : studentId; spRender(); }

/* فتح/إغلاق بنقرتين: الفتح يصل للطلاب فورًا */
async function rvToggle(id){
  const st = spState;
  if(!st || !spOpen() || st.rvBusy || !currentUser) return;
  const r = rvVisible(st).find(x => x.id === id);
  if(!r) return;
  if(!st.rvSure){ st.rvSure = true; spRender(); return; }
  const uid = currentUser.id, next = !r.is_open;
  st.rvSure = false; st.rvBusy = true; /* التعطيل قبل أي await */
  spRender();
  try{
    const { data, error } = await sb.from('student_portal_reviews').update({ is_open: next }).eq('teacher_id', uid).eq('id', id).select('id, is_open');
    if(error) throw error;
    if(!data || !data.length) throw new Error('لم تُحفظ');
    r.is_open = next;
    showToast(next ? 'فُتحت المراجعة لطلابك' : 'أُغلقت المراجعة، وما أنجزوه محفوظ', 'ok');
  } catch(e){
    showToast('تعذّر الحفظ: ' + ((e && e.message) || ''), 'error');
  } finally {
    st.rvBusy = false;
    if(spState === st && spOpen()) spRender();
  }
}

function rvRoundHtml(r){
  const k = rvLevel(r.score, r.total, r.self_solved), secs = r.result && Array.isArray(r.result.s) ? r.result.s : [], t = rvTopics(r);
  return `<div class="tlx-ans"><div class="tlx-ans-top"><span>${Number(r.score) || 0} من ${Number(r.total) || 0} · ${escapeHtml(spDate(rvDay(r.finished_at)))}</span><span class="tlx-pill ${RV_LEVELS[k][1]}">${RV_LEVELS[k][0]}</span></div>
    <small>${secs.filter(Array.isArray).map(x => `${escapeHtml(x[0])} ${Number(x[1]) || 0}/${Number(x[2]) || 0}`).join(' · ')}</small>
    ${t.length ? `<small>أخطأ في: ${t.map(([n, c]) => rvBdi(n) + (c > 1 ? ` (${c})` : '')).join('، ')}</small>` : ''}</div>`;
}

function rvHtml(st){
  const r = rvVisible(st).find(x => x.id === st.rvId);
  const back = `<button type="button" class="tlx-crumb" onclick="phSetTab('students')">› الطلاب</button>`;
  if(!r) return back + (st.review && st.review.error ? '<p class="tlx-note">تعذّر تحميل المراجعة. تحقق من الاتصال وأعد فتح الشاشة.</p>' : '<div class="tlx-box tlx-empty"><b>لا مراجعة لهذه الشعبة</b></div>');
  if(st.rl && st.rl.reviewId === r.id) return rlHtml(st, r); /* الرابط المفتوح (app-64) */
  const sum = rvSummary(rvStudentsOf(r, st.sectionId), rvRoundsOf(st, r)), n = sum.n, total = sum.list.length;
  /* الفتح والإغلاق لكل شعب المراجعة، ولو كانت المعروضة واحدة */
  const secs = (r.section_ids || []).length, everyone = rvStudentsOf(r).length, sameFor = secs > 1 ? ` الفتح والإغلاق للشعب الـ${secs} معًا.` : '';
  const btn = st.rvBusy ? 'جارٍ الحفظ...' : (r.is_open ? (st.rvSure ? 'تأكيد: إغلاقها عن الطلاب' : 'إغلاق المراجعة') : (st.rvSure ? `تأكيد: تظهر الآن لـ${everyone} طالبًا` : 'فتح المراجعة للطلاب'));
  const rows = sum.list.map(x => {
    const weak = rvTopics(x.last).slice(0, 3).map(t => t[0]);
    const sub = [secs > 1 && !st.sectionId ? escapeHtml(crmSectionLabel(x.s.section_id)) : '', x.done.length ? `${x.done.length === 1 ? 'جولة واحدة' : (x.done.length === 2 ? 'جولتان' : x.done.length + ' جولات')} · آخرها ${Number(x.last.score) || 0} من ${Number(x.last.total) || 0}` : '',
      x.open ? `في جولة الآن: أنهى ${Number(x.open.step) || 0} من 4 أقسام` : '', weak.length ? 'ضعفه: ' + weak.map(rvBdi).join('، ') : ''].filter(Boolean).join(' · '); /* آمن: أرقام ونص ثابت واسم شعبة مهرّب وrvBdi */
    const on = st.rvRow === x.s.id, can = x.done.length > 0;
    return `<button type="button" class="tlx-row" ${can ? `aria-expanded="${on}" onclick="rvRow('${phId(x.s.id)}')"` : 'disabled'}><span class="tlx-row-main"><b>${escapeHtml(x.s.full_name)}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="tlx-pill ${RV_LEVELS[x.key][1]}">${RV_LEVELS[x.key][0]}</span></button>${on ? x.done.slice(0, 10).map(rvRoundHtml).join('') : ''}`;
  }).join('');
  return `${back}
    <section class="tlx-status">
      <div class="tlx-status-top"><div class="tlx-ring" role="img" aria-label="جاهز ${n.ready} من ${total}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52"/>${n.ready ? `<circle class="is-fill${n.ready === total ? ' is-ok' : ''}" cx="60" cy="60" r="52" pathLength="100" stroke-dasharray="${Math.round(n.ready / total * 1000) / 10} 100"/>` : ''}</svg><span><b>${n.ready}</b><small>من ${total}</small></span></div>
        <div><b class="tlx-status-t">${escapeHtml(r.title)}</b><small>${r.is_open ? 'مفتوحة لطلابك الآن' : 'مغلقة: لا يراها الطلاب'}</small><small>الجاهز: 36 من 40 فأكثر وحلّها بنفسه</small></div></div>
      <button type="button" id="rvToggleBtn" class="tlx-btn ${r.is_open ? 'is-ghost' : 'is-navy is-main'}${st.rvSure ? ' is-confirm' : ''}" ${st.rvBusy ? 'disabled' : ''} onclick="rvToggle('${phId(r.id)}')">${btn}</button>
      <p class="tlx-status-h">خارج الدرجات، وتظهر نتائجها في تقرير الطالب التحليلي.${sameFor}</p>
    </section>
    ${st.review.error ? '<p class="tlx-note">تعذّر تحميل جولات الطلاب. تحقق من الاتصال وأعد فتح الشاشة.</p>' : ''}
    <div class="tlx-strip"><span>أكمل جولة<b>${sum.tried}</b></span><span>بدأ ولم يكمل<b>${n.started}</b></span><span>لم يبدأ<b>${n.none}</b></span></div>
    ${sum.topics.length ? `<div class="tlx-sec">أكثر ما يحتاج شرحًا</div><div class="tlx-box">${sum.topics.slice(0, 5).map(([t, c]) => `<div class="tlx-ans"><div class="tlx-ans-top"><span>${escapeHtml(t)}</span><span class="tlx-pill">${escapeHtml(arabicCountPhrase(c, CRM_STUDENT_COUNT_FORMS))}</span></div></div>`).join('')}</div><p class="sp-txt">عدد من أخطأ في الموضوع في آخر جولة له.</p>` : ''}
    ${rlEntryHtml()}
    <div class="tlx-sec">الطلاب (${total})</div>
    <div class="tlx-box">${rows || '<div class="tlx-ans"><small>لا طلاب في الشعبة.</small></div>'}</div>`;
}

/* ============ في التقرير التحليلي (قرار المالك 2026-12-24: خارج الدرجات، وتبقى في تقرير الطالب) ============ */
const RV_REPORT_MAX = 5;

/* جولات مكتملة للطلاب في مراجعات فصل التقرير. الجدول غير موجود = لا شيء */
async function rvReportFetch(studentIds, term){
  if(!term || !studentIds.length) return [];
  const uid = currentUser.id;
  const rv = await sb.from('student_portal_reviews').select('id').eq('teacher_id', uid).eq('academic_year', term.year).eq('semester', term.semester);
  if(rv.error){ if(srPortalMissing(rv.error)) return []; throw rv.error; }
  const reviewIds = (rv.data || []).map(x => x.id);
  if(!reviewIds.length) return [];
  let out = [];
  for(const part of chunkArray(studentIds, 50)){
    const r = await fetchAllRows((from, to) => sb.from('student_portal_review_rounds').select('id, student_id, self_solved, score, total, result, finished_at')
      .eq('teacher_id', uid).in('review_id', reviewIds).in('student_id', part).order('id', { ascending: true }).range(from, to));
    if(r.error){ if(srPortalMissing(r.error)) return []; throw r.error; }
    out = out.concat((r.data || []).filter(x => x.finished_at));
  }
  return out;
}

function rvReportHtml(rounds, studentId){
  const { done } = rvStudentState(rounds, studentId);
  if(!done.length) return '';
  const e = escapeHtml;
  return `<div class="sec long"><h2>المراجعة قبل الاختبار (تدريب)</h2><table><thead><tr><th>التاريخ</th><th class="n">النتيجة</th><th class="n">الجاهزية</th><th>ما يحتاج مراجعته</th></tr></thead><tbody>${done.slice(0, RV_REPORT_MAX).map(r =>
    `<tr><td>${e(rvDay(r.finished_at))}</td><td class="n">${srNum(Number(r.score) || 0)} من ${srNum(Number(r.total) || 0)}</td><td class="n">${e(RV_LEVELS[rvLevel(r.score, r.total, r.self_solved)][0])}</td><td>${rvTopics(r).length ? rvTopics(r).slice(0, 5).map(t => rvBdi(t[0])).join('، ') : '<span class="nd">—</span>'}</td></tr>`).join('')}</tbody></table>`
    + `<div class="fn">${done.length > RV_REPORT_MAX ? `آخر ${srNum(RV_REPORT_MAX)} جولات من ${srNum(done.length)}. ` : ''}جولات تدريبية حلّها الطالب من صفحته، خارج الدرجات ولا تدخل في تحديد المستوى. «حلّ بمساعدة» كما ذكر الطالب نفسه.</div></div>`;
}
