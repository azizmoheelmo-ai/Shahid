'use strict';
/* ============================================================
   رابط الاطلاع على الشواهد للإدارة (المرحلة الثالثة)
   ------------------------------------------------------------
   المعلم ينشئ رابط قراءة فقط /p/<رمز> (api/p.js) لشواهد دورة الأداء الحالية مرتبة بالعناصر،
   ويرسله لمديره أو مشرفه بنفسه (نسخ أو واتساب). لا يحتاج المستلم حسابًا ولا يستطيع التعديل.
   - الدخول: «⋯» بشاشة الشواهد ← «رابط اطلاع للإدارة».
   - المدة 7 أو 30 أو 90 يومًا (القاعدة تقبل حتى 120)، والإلغاء بحذف السجل (لا توابع: بلا سلة — DELETE-POLICY.md)
     بنقرتين داخل النافذة نفسها (تأكيد فوق النافذة كان يستبدلها: درس 3.38).
   - الروابط المنتهية تُحذف عند فتح النافذة. كل استعلام بتصفية المعلم صراحةً.
   - (2026-11-29) رسالة اختيارية تظهر أعلى الصفحة (note)، وعدّاد فتح يكتبه الخادم (view_count/last_viewed_at)؛
     قاعدة بلا هذا التحديث: القائمة تُقرأ بالأعمدة القديمة، والرابط بلا رسالة يُنشأ كالمعتاد.
   ============================================================ */

const PORTFOLIO_DAYS = [7, 30, 90];
const PORTFOLIO_LABEL_MAX = 60;
const PORTFOLIO_NOTE_MAX = 300;
const PF_COLS = 'id, code, label, cycle_year, expires_at, created_at';
const PF_COLS_FULL = PF_COLS + ', note, view_count, last_viewed_at';

let pfState = null;   /* { token, links, days, busy, confirmId, draftLabel, draftNote } — null = النافذة مغلقة */
let pfToken = 0;

function portfolioResetState(){ pfState = null; pfToken++; }

function portfolioLinkUrl(code){
  const origin = (typeof location !== 'undefined' && location.origin && /^https?:/.test(location.origin)) ? location.origin : '';
  return origin + '/p/' + code;
}

/* دالة صرفة: نص رسالة واتساب للمستلم */
function portfolioWaText(url, cycle){
  return `السلام عليكم، هذا رابط للاطلاع على شواهد أدائي الوظيفي لدورة ${cycle} (للقراءة فقط):\n${url}`;
}

function pfMissingColumn(e){
  const m = String((e && e.message) || '');
  return String(e && e.code) === '42703' || /column .* does not exist|could not find the .* column/i.test(m);
}

/* دالة صرفة: «فُتح 3 مرات · آخرها أمس» / «لم يُفتح بعد» — '' إن لم تُحدَّث القاعدة (لا عدّاد) */
function portfolioViewsText(l, nowMs){
  if(!l || typeof l.view_count !== 'number') return '';
  const n = l.view_count;
  if(n <= 0) return 'لم يُفتح بعد';
  const times = n === 1 ? 'فُتح مرة واحدة' : n === 2 ? 'فُتح مرتين' : (n <= 10 ? `فُتح ${n} مرات` : `فُتح ${n} مرة`);
  const t = Date.parse(l.last_viewed_at || '');
  if(!isFinite(t)) return times;
  const day = ms => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  const diff = Math.round((day(nowMs) - day(t)) / 86400000);
  const when = diff <= 0 ? 'اليوم' : diff === 1 ? 'أمس' : (diff === 2 ? 'قبل يومين' : (diff <= 10 ? `قبل ${diff} أيام` : `قبل ${diff} يومًا`));
  return `${times} · ${n === 1 ? '' : 'آخرها '}${when}`;
}

/* دالة صرفة: المتبقي للانتهاء إن كان قريبًا (3 أيام فأقل)، وإلا '' */
function portfolioExpirySoon(iso, nowMs){
  const left = Date.parse(iso || '') - nowMs;
  if(!isFinite(left) || left <= 0 || left > 3 * 86400000) return '';
  const d = Math.ceil(left / 86400000);
  return d <= 1 ? 'ينتهي خلال يوم' : (d === 2 ? 'ينتهي بعد يومين' : 'ينتهي بعد 3 أيام');
}

/* دالة صرفة: صف الرابط الجديد (الرسالة تُرسل فقط إن كُتبت: قاعدة بلا العمود تقبل الرابط بلا رسالة) */
function buildPortfolioShareRow(o){
  const days = PORTFOLIO_DAYS.includes(o.days) ? o.days : 30;
  const note = String(o.note || '').trim().slice(0, PORTFOLIO_NOTE_MAX);
  return Object.assign({
    teacher_id: o.uid,
    code: o.code,
    label: String(o.label || '').trim().slice(0, PORTFOLIO_LABEL_MAX) || null,
    cycle_year: o.cycleYear,
    expires_at: new Date(o.nowMs + days * 86400000).toISOString()
  }, note ? { note } : {});
}

function pfOpen(){ return !!pfState && pfState.token === pfToken; }

async function showPortfolioLinks(){
  if(!currentUser) return;
  pfToken++;
  pfState = { token: pfToken, links: null, days: 30, busy: false, confirmId: null, error: false, draftLabel: '', draftNote: '' };
  showInfoModal('<div id="pfBody" style="text-align:right;"><div class="loading-state">جارِ التحميل...</div></div>', '460px');
  /* إغلاق النافذة ينهي الحالة: أي نتيجة متأخرة تُهمل */
  const cancel = document.getElementById('confirmCancelBtn');
  const tok = pfToken;
  const onClose = () => { if(pfState && pfState.token === tok) pfState = null; cancel.removeEventListener('click', onClose); };
  cancel.addEventListener('click', onClose);
  await pfLoad();
}

async function pfLoad(){
  const st = pfState;
  if(!st) return;
  const uid = currentUser.id;
  /* تنظيف المنتهي (غير حرج) ثم القائمة */
  try{ await sb.from('portfolio_shares').delete().eq('teacher_id', uid).lt('expires_at', new Date().toISOString()); } catch(e){}
  const q = cols => sb.from('portfolio_shares').select(cols).eq('teacher_id', uid).order('created_at', { ascending: false });
  let { data, error } = await q(PF_COLS_FULL);
  let full = !error;
  if(error && pfMissingColumn(error)) ({ data, error } = await q(PF_COLS));
  if(pfState !== st || !pfOpen() || !currentUser || currentUser.id !== uid) return;
  st.links = error ? [] : (data || []);
  st.fullCols = full;
  st.error = !!error;
  pfRender();
}

function pfDateText(iso){
  const d = String(iso || '').slice(0, 10);
  return typeof shortDateAr === 'function' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? shortDateAr(d) : d;
}

function pfRender(){
  const st = pfState;
  const box = document.getElementById('pfBody');
  if(!st || !box) return;
  /* ما كتبه المعلم يبقى عبر إعادة الرسم (تغيير المدة، تأكيد الإلغاء، فشل الإنشاء) */
  const lblEl = document.getElementById('pfLabel'), noteEl = document.getElementById('pfNote');
  if(lblEl) st.draftLabel = lblEl.value;
  if(noteEl) st.draftNote = noteEl.value;
  const nowMs = Date.now();
  const cycle = getCycleYear();
  const links = st.links || [];
  const rows = links.map(l => {
    const url = portfolioLinkUrl(l.code);
    const confirming = st.confirmId === l.id;
    const soon = portfolioExpirySoon(l.expires_at, nowMs);
    const views = portfolioViewsText(l, nowMs);
    return `<div class="tlx-ans">
        <div class="tlx-ans-top"><span>${escapeHtml(l.label || 'رابط بلا اسم')}</span>${soon ? `<span class="tlx-pill is-gold">${escapeHtml(soon)}</span>` : `<span class="tlx-pill is-ok">حتى ${escapeHtml(pfDateText(l.expires_at))}</span>`}</div>
        <small>دورة ${escapeHtml(l.cycle_year)}${views ? ' · ' + escapeHtml(views) : ''}</small>
        <div class="tlx-link"><span>${escapeHtml(url)}</span><button type="button" onclick="pfCopy('${escapeHtml(l.id)}')">نسخ</button></div>
        <div class="tlx-btns pf-acts">
          <a class="tlx-btn is-wa" href="https://wa.me/?text=${encodeURIComponent(portfolioWaText(url, l.cycle_year))}" target="_blank" rel="noopener noreferrer">إرسال واتساب</a>
          <button type="button" class="tlx-btn is-ghost pf-revoke${confirming ? ' is-confirm' : ''}" ${st.busy ? 'disabled' : ''} onclick="pfRevoke('${escapeHtml(l.id)}')">${confirming ? 'تأكيد الإلغاء' : 'إلغاء الرابط'}</button>
        </div>
      </div>`;
  }).join('');
  box.innerHTML = `
    <h3 style="margin:0 0 6px;font-size:15px;color:var(--navy);">رابط اطلاع للإدارة</h3>
    <p class="tlx-note">رابط للقراءة فقط يفتح شواهد دورة ${escapeHtml(cycle)} مرتبة بعناصر الأداء، لمديرك أو مشرفك. لا يحتاج حسابًا، ولا يستطيع أحد التعديل، وتلغيه متى شئت. يرى المستلم شواهدك كما هي (بصورها ونصوصها).</p>
    ${st.error ? '<p class="tlx-note">تعذّر تحميل روابطك السابقة — تحقق من الاتصال.</p>' : ''}
    ${links.length ? `<div class="tlx-sec">روابطك الحالية (${links.length})</div><div class="tlx-box">${rows}</div>` : ''}
    <div class="tlx-sec">رابط جديد</div>
    <div class="tlx-lbl">لمن؟ <small>اختياري — يساعدك تميّز الروابط</small></div>
    <input id="pfLabel" class="tlx-inp" maxlength="${PORTFOLIO_LABEL_MAX}" placeholder="مثال: مدير المدرسة" value="${escapeHtml(st.draftLabel || '')}">
    <div class="tlx-lbl">رسالة تظهر أعلى الصفحة <small>اختياري</small></div>
    <textarea id="pfNote" class="tlx-inp" rows="3" maxlength="${PORTFOLIO_NOTE_MAX}" placeholder="مثال: هذه شواهدي للفصل الأول، وأبرزها الخطة العلاجية في عنصر تحسين النتائج.">${escapeHtml(st.draftNote || '')}</textarea>
    <div class="tlx-lbl">مدة الرابط</div>
    <div class="tlx-seg">${PORTFOLIO_DAYS.map(d => `<button type="button" class="${st.days === d ? 'is-on' : ''}" onclick="pfSetDays(${d})">${d} يومًا</button>`).join('')}</div>
    <button type="button" id="pfCreateBtn" class="tlx-btn is-navy" style="margin-top:12px;" ${st.busy ? 'disabled' : ''} onclick="pfCreate()">إنشاء الرابط</button>`;
}

function pfSetDays(d){
  if(!pfState || !PORTFOLIO_DAYS.includes(d)) return;
  pfState.days = d;
  pfRender();
}

async function pfCreate(){
  const st = pfState;
  if(!st || st.busy || !currentUser) return;
  if(!navigator.onLine){ showToast('لا يوجد اتصال بالإنترنت', 'error'); return; }
  const uid = currentUser.id;
  const lbl = document.getElementById('pfLabel'), noteEl = document.getElementById('pfNote');
  const label = lbl ? lbl.value : '';
  const note = noteEl ? noteEl.value : '';
  /* التعطيل قبل أي await (CLAUDE.md §6) */
  st.busy = true;
  const btn = document.getElementById('pfCreateBtn');
  if(btn) btn.disabled = true;
  try{
    const row = () => buildPortfolioShareRow({ uid, code: reportShareCode(), label, note, cycleYear: getCycleYear(), days: st.days, nowMs: Date.now() });
    /* الأعمدة الجديدة تُطلب فقط مع رسالة أو قاعدة محدَّثة؛ بلا رسالة وقاعدة قديمة: الأعمدة القديمة */
    const cols = st.fullCols || String(note).trim() ? PF_COLS_FULL : PF_COLS;
    let ins = await sb.from('portfolio_shares').insert(row()).select(cols).single();
    if(ins.error && String(ins.error.code) === '23505') ins = await sb.from('portfolio_shares').insert(row()).select(cols).single();
    if(ins.error) throw ins.error;
    if(pfState !== st || !currentUser || currentUser.id !== uid) return;
    st.links = [ins.data].concat(st.links || []);
    st.draftLabel = ''; st.draftNote = '';
    ['pfLabel', 'pfNote'].forEach(id => { const el = document.getElementById(id); if(el) el.value = ''; });
    showToast('أُنشئ الرابط — انسخه أو أرسله بواتساب', 'ok');
  } catch(e){
    const missing = /portfolio_shares/.test(String(e && e.message)) && /does not exist|schema cache/i.test(String(e && e.message));
    showToast(missing ? 'الميزة تحتاج تحديث قاعدة البيانات أولًا (تواصل مع المسؤول)' : 'تعذّر إنشاء الرابط: ' + ((e && e.message) || ''), 'error');
  } finally {
    st.busy = false;
    if(pfState === st) pfRender();
  }
}

async function pfCopy(id){
  const st = pfState;
  const l = st && (st.links || []).find(x => x.id === id);
  if(!l) return;
  const url = portfolioLinkUrl(l.code);
  try{
    await navigator.clipboard.writeText(url);
    showToast('نُسخ الرابط', 'ok');
  } catch(e){
    showToast('تعذّر النسخ — انسخ الرابط يدويًا', 'error');
  }
}

/* الإلغاء بنقرتين داخل النافذة: الأولى تحوّل الزر لـ«تأكيد الإلغاء»، والثانية تحذف */
async function pfRevoke(id){
  const st = pfState;
  if(!st || st.busy || !currentUser) return;
  if(st.confirmId !== id){ st.confirmId = id; pfRender(); return; }
  const uid = currentUser.id;
  st.busy = true;
  pfRender();
  const { error } = await sb.from('portfolio_shares').delete().eq('teacher_id', uid).eq('id', id);
  st.busy = false;
  st.confirmId = null;
  if(pfState !== st) return;
  if(error){ showToast('تعذّر الإلغاء: ' + error.message, 'error'); pfRender(); return; }
  st.links = (st.links || []).filter(x => x.id !== id);
  showToast('أُلغي الرابط — لم يعد يفتح', 'ok');
  pfRender();
}
