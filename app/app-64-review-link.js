'use strict';
/* ============================================================
   المراجعة برابط مفتوح — جهة المعلم (STUDENT-PORTAL.md §6)
   ------------------------------------------------------------
   رابط واحد /v/<رمز> (api/v.js) للمراجعة نفسها، لطلاب فصول ليست في شاهد: بلا حساب ولا اسم.
   المعلم يكتب أسماء الفصول وتاريخ الإغلاق، ينسخ الرابط، ويرى أعداد كل فصل ومواضيع ضعفه (قرار المالك: أعداد بلا أسماء).
   - تُعرض داخل شاشة المراجعة (app-63) حين تكون st.rl موجودة، وأرقامها منفصلة تمامًا عن أرقام طلابه وتقاريرهم.
   - الأعداد من review_link_stats: لا يقرأ التطبيق جدول الجولات ولا أرقام الأجهزة.
   ============================================================ */
const RL_MAX_GROUPS = 12, RL_MAX_NAME = 30, RL_DEFAULT_DAYS = 14, RL_MAX_DAYS = 180;
const RL_COLS = 'id, code, groups, is_open, closes_at';

function rlUrl(code){
  const origin = (typeof location !== 'undefined' && location.origin && /^https?:/.test(location.origin)) ? location.origin : '';
  return origin + '/v/' + code;
}
/* أسماء الفصول من نص المعلم: فاصلة أو سطر بين كل اسمين، بلا تكرار */
function rlParseGroups(text){
  const list = String(text || '').split(/[،,؛;\n]/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return [...new Set(list)];
}
/* يوم الإغلاق كاملًا بتوقيت السعودية */
function rlClosesAt(day){ return /^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) ? new Date(day + 'T23:59:59+03:00').toISOString() : ''; }
function rlDayAfter(n, nowMs){ return rvDay(new Date((nowMs == null ? Date.now() : nowMs) + n * 86400000).toISOString()); }
/* خطأ الإدخال، أو '' */
function rlCheck(groups, day, nowMs){
  if(!groups.length) return 'اكتب اسم فصل واحد على الأقل';
  if(groups.length > RL_MAX_GROUPS) return `الحد ${RL_MAX_GROUPS} فصلًا`;
  if(groups.some(g => g.length > RL_MAX_NAME)) return `اسم الفصل ${RL_MAX_NAME} حرفًا على الأكثر`;
  if(!rlClosesAt(day)) return 'اختر تاريخ الإغلاق';
  if(day < rlDayAfter(0, nowMs)) return 'تاريخ الإغلاق مضى';
  if(day > rlDayAfter(RL_MAX_DAYS, nowMs)) return `أبعد تاريخ بعد ${RL_MAX_DAYS} يومًا`;
  return '';
}
function rlLive(link, nowMs){ return !!link && link.is_open && Date.parse(link.closes_at) > (nowMs == null ? Date.now() : nowMs); }
function rlWaText(title, code){
  return `السلام عليكم\n${title}: أسئلة تدريبية على مواضيع الاختبار، وفي النهاية تعرف هل أنت جاهز.\n${rlUrl(code)}\nاختر فصلك وابدأ، بلا حساب ولا كلمة مرور. إجاباتك تُحفظ على جهازك فتكمل متى شئت.`;
}

/* دالة صرفة: ملخص كل فصل من صفوف review_link_stats. الجهاز هنا مكان الطالب في rvSummary، فالحكم نفسه */
function rlGroups(link, rows){
  const rounds = (rows || []).map(r => ({ student_id: r.v, g: String(r.g || ''), step: r.step, self_solved: r.self, score: r.score, total: r.total, result: { t: r.t }, finished_at: r.at }));
  const names = [...new Set((link.groups || []).concat(rounds.map(r => r.g)))]; /* فصل حُذف اسمه بعد أن حلّ طلابه يبقى ظاهرًا */
  return names.map(name => {
    const mine = rounds.filter(r => r.g === name);
    const sum = rvSummary([...new Set(mine.map(r => r.student_id))].map(id => ({ id, full_name: '' })), mine);
    return { name, count: sum.list.length, tried: sum.tried, n: sum.n, topics: sum.topics };
  });
}

function rlOpen(){
  const st = spState;
  if(!st || !spOpen() || !st.rvId) return;
  st.rvSure = false;
  st.rl = { reviewId: st.rvId, loading: true, link: null, rows: [], error: null, busy: false, sure: '', edit: false, names: '', day: rlDayAfter(RL_DEFAULT_DAYS) };
  spRender();
  return rlLoad();
}
function rlClose(){ const st = spState; if(!st || !spOpen()) return; st.rl = null; spRender(); }

async function rlLoad(){
  const st = spState, rl = st && st.rl;
  if(!rl || !currentUser) return;
  const uid = currentUser.id, writes = rl.writes || 0;
  let link = null, rows = [], error = null;
  rl.loading = true;
  try{
    const r = await sb.from('review_links').select(RL_COLS).eq('teacher_id', uid).eq('review_id', rl.reviewId).maybeSingle();
    if(r.error) throw r.error;
    link = r.data || null;
    if(link){
      const s = await sb.rpc('review_link_stats', { p_link: link.id });
      if(s.error) throw s.error;
      rows = Array.isArray(s.data) ? s.data : [];
    }
  } catch(e){ error = e; }
  if(spState !== st || st.rl !== rl) return; /* غادر الشاشة أو فتحها من جديد أثناء التحميل */
  rl.loading = false; rl.error = error;
  if((rl.writes || 0) !== writes) link = rl.link; /* حُفظ تعديل أثناء التحميل: المقروء أقدم منه */
  if(link) rl.link = link; /* تعذّر الأعداد وحدها لا يخفي الرابط، والأرقام السابقة تبقى مع التنبيه */
  if(!error){ rl.link = link; rl.rows = rows; }
  if(spOpen()) spRender();
}

function rlSet(field, value){ const rl = spState && spState.rl; if(rl && (field === 'names' || field === 'day')){ rl[field] = value; rl.sure = ''; } }
function rlEdit(on){
  const st = spState, rl = st && st.rl;
  if(!rl || !rl.link || rl.busy) return;
  rl.edit = !!on; rl.sure = '';
  if(on){ rl.names = rl.link.groups.join('، '); rl.day = rvDay(rl.link.closes_at); }
  spRender();
}

/* تأكيد بنقرتين ثم كتابة واحدة. write(uid) ← { data, error } */
async function rlRun(key, okText, write){
  const st = spState, rl = st && st.rl;
  if(!rl || !spOpen() || rl.busy || !currentUser) return;
  if(rl.sure !== key){ rl.sure = key; spRender(); return; }
  const uid = currentUser.id;
  rl.sure = ''; rl.busy = true; /* التعطيل قبل أي await */
  spRender();
  try{
    const { data, error } = await write(uid);
    if(error) throw error;
    if(!data) throw new Error('لم تُحفظ');
    rl.link = data; rl.edit = false; rl.writes = (rl.writes || 0) + 1;
    showToast(rl.found ? 'لهذه المراجعة رابط سابق. راجع فصوله وتاريخه' : okText, 'ok');
    rl.found = false;
  } catch(e){
    showToast('تعذّر الحفظ: ' + ((e && e.message) || ''), 'error');
  } finally {
    rl.busy = false;
    if(spState === st && st.rl === rl && spOpen()) spRender();
  }
}

function rlSave(){
  const rl = spState && spState.rl;
  if(!rl || rl.busy) return;
  const groups = rlParseGroups(rl.names), bad = rlCheck(groups, rl.day);
  if(bad){ showToast(bad, 'error'); return; }
  const closes_at = rlClosesAt(rl.day), link = rl.link;
  if(link) return rlRun('save', 'حُفظ التعديل، والرابط كما هو', uid => sb.from('review_links').update({ groups, closes_at }).eq('teacher_id', uid).eq('id', link.id).select(RL_COLS).maybeSingle());
  return rlRun('save', 'الرابط جاهز للإرسال', async uid => {
    const add = () => sb.from('review_links').insert({ teacher_id: uid, review_id: rl.reviewId, code: reportShareCode(), groups, closes_at }).select(RL_COLS).maybeSingle();
    const r = await add();
    if(!r.error || String(r.error.code) !== '23505') return r;
    /* أُنشئ من جهاز آخر للتو: رابط واحد لكل مراجعة، فنعرض الموجود */
    const old = await sb.from('review_links').select(RL_COLS).eq('teacher_id', uid).eq('review_id', rl.reviewId).maybeSingle();
    rl.found = !!old.data;
    return old.data ? old : add();
  });
}
function rlToggle(){
  const rl = spState && spState.rl;
  if(!rl || !rl.link) return;
  const id = rl.link.id, next = !rl.link.is_open;
  return rlRun('toggle', next ? 'فُتح الرابط' : 'أُغلق الرابط، والأعداد محفوظة', uid => sb.from('review_links').update({ is_open: next }).eq('teacher_id', uid).eq('id', id).select(RL_COLS).maybeSingle());
}
async function rlCopy(){
  const rl = spState && spState.rl;
  if(!rl || !rl.link) return;
  try{ await navigator.clipboard.writeText(rlUrl(rl.link.code)); showToast('نُسخ الرابط', 'ok'); }
  catch(e){ showToast('تعذّر النسخ. انسخ الرابط يدويًا', 'error'); }
}

/* صف الدخول من شاشة المراجعة */
function rlEntryHtml(){
  return `<div class="tlx-box"><button type="button" class="tlx-row" onclick="rlOpen()"><span class="tlx-row-main"><b>رابط مفتوح لفصول أخرى</b><small>لطلاب ليسوا في شاهد، بلا حساب ولا أسماء</small></span><span class="tlx-chev" aria-hidden="true">‹</span></button></div>`;
}

function rlFormHtml(rl){
  const dis = rl.busy ? 'disabled' : '', sure = rl.sure === 'save';
  return `<div class="tlx-box"><div class="tlx-ans">
    <label class="tlx-lbl" for="rlNames">الفصول، وبينها فاصلة</label><input id="rlNames" class="tlx-inp" type="text" maxlength="500" placeholder="ثالث 1، ثالث 2" value="${escapeHtml(rl.names)}" oninput="rlSet('names', this.value)" ${dis}>
    <label class="tlx-lbl" for="rlDay">يُغلق الرابط وحده في نهاية يوم</label><input id="rlDay" class="tlx-inp" type="date" value="${escapeHtml(rl.day)}" min="${rlDayAfter(0)}" max="${rlDayAfter(RL_MAX_DAYS)}" onchange="rlSet('day', this.value)" ${dis}>
    <div class="tlx-btns"><button type="button" id="rlSaveBtn" class="tlx-btn is-navy${sure ? ' is-confirm' : ''}" ${dis} onclick="rlSave()">${rl.busy ? 'جارٍ الحفظ...' : (sure ? (rl.link ? 'تأكيد الحفظ' : 'تأكيد: يعمل الرابط فورًا') : (rl.link ? 'حفظ' : 'إنشاء الرابط'))}</button>
    ${rl.link ? `<button type="button" class="tlx-btn is-ghost" ${dis} onclick="rlEdit(false)">إلغاء</button>` : ''}</div></div></div>`;
}

function rlGroupHtml(g){
  const n = g.n, parts = [[n.ready, 'جاهز'], [n.near, 'قريب'], [n.not, 'ليس جاهزًا'], [n.unknown, 'بمساعدة'], [n.started, 'لم يكمل']].filter(x => x[0]).map(x => `${x[1]} ${x[0]}`).join(' · ');
  return `<div class="tlx-ans"><div class="tlx-ans-top"><span>${escapeHtml(g.name)}</span><span class="tlx-pill ${n.ready ? 'is-ok' : ''}">جاهز ${n.ready} من ${g.count}</span></div>
    <small>${g.count ? parts : 'لم يبدأ أحد بعد'}</small>
    ${g.topics.length ? `<small>يحتاج شرحًا: ${g.topics.slice(0, 4).map(([t, c]) => `${rvBdi(t)} (${c})`).join('، ')}</small>` : ''}</div>`;
}

function rlHtml(st, review){
  const rl = st.rl, l = rl.link;
  const back = `<button type="button" class="tlx-crumb" onclick="rlClose()">› ${escapeHtml(review.title)}</button><div class="tlx-sec">رابط مفتوح لفصول أخرى</div>`;
  const missing = rl.error && /review_link/.test(String(rl.error.message)) && /does not exist|schema cache|could not find/i.test(String(rl.error.message));
  const err = rl.error ? `<p class="tlx-note">${missing ? 'الميزة تحتاج تحديث قاعدة البيانات أولًا.' : 'تعذّر التحميل. تحقق من الاتصال ثم أعد فتح الشاشة.'}</p>` : '';
  if(!l){
    if(rl.loading) return back + '<div class="tlx-box tlx-empty"><small>جارٍ التحميل...</small></div>';
    if(err) return back + err;
    return back + `<p class="sp-txt">المراجعة نفسها برابط واحد ترسله لفصول لا تدرّسها. يختار الطالب فصله ويبدأ، بلا حساب. وأنت ترى أعداد كل فصل بلا أسماء.</p>` + rlFormHtml(rl);
  }
  const live = rlLive(l), over = !(Date.parse(l.closes_at) > Date.now()), dis = rl.busy ? 'disabled' : '', url = rlUrl(l.code);
  const groups = rlGroups(l, rl.rows);
  return `${back}${err}
    <div class="tlx-box"><div class="tlx-ans">
      <div class="tlx-ans-top"><span>${live ? 'يعمل الآن' : (over ? 'انتهى تاريخه' : 'مغلق')}</span><span class="tlx-pill ${live ? 'is-ok' : ''}">${over ? 'أُغلق' : 'يُغلق'} ${escapeHtml(spDate(rvDay(l.closes_at)))}</span></div>
      <div class="tlx-link"><span dir="ltr">${escapeHtml(url)}</span></div>
      <div class="tlx-btns">${live ? `<a class="tlx-btn is-wa" href="${escapeHtml('https://wa.me/?text=' + encodeURIComponent(rlWaText(review.title, l.code)))}" target="_blank" rel="noopener noreferrer">إرسال بواتساب</a><button type="button" class="tlx-btn is-ghost" onclick="rlCopy()">نسخ الرابط</button>` : ''}
        <button type="button" class="tlx-btn is-ghost" ${dis} onclick="rlEdit(${rl.edit ? 'false' : 'true'})">الفصول والتاريخ</button>
        ${over ? '' : `<button type="button" id="rlToggleBtn" class="tlx-btn is-ghost${rl.sure === 'toggle' ? ' is-confirm' : ''}" ${dis} onclick="rlToggle()">${rl.busy ? 'جارٍ الحفظ...' : (rl.sure === 'toggle' ? (l.is_open ? 'تأكيد الإغلاق' : 'تأكيد الفتح') : (l.is_open ? 'إغلاق الرابط' : 'فتح الرابط'))}</button>`}</div>
      ${over ? '<small>لتشغيله من جديد غيّر تاريخ الإغلاق.</small>' : ''}</div></div>
    ${rl.edit ? rlFormHtml(rl) : ''}
    <div class="tlx-sec">أعداد الفصول</div>
    <div class="tlx-box">${groups.map(rlGroupHtml).join('')}</div>
    <p class="sp-txt">بلا أسماء، ومن آخر جولة لكل جهاز: من حلّ من جهازين يُحسب مرتين. ولا تختلط بأرقام طلابك ولا بتقاريرهم.</p>
    <button type="button" class="tlx-btn is-ghost" ${rl.loading ? 'disabled' : ''} onclick="rlReload()">${rl.loading ? 'جارٍ التحديث...' : 'تحديث الأعداد'}</button>`;
}
function rlReload(){ const rl = spState && spState.rl; if(!rl || rl.loading || rl.busy) return; const p = rlLoad(); spRender(); return p; }
