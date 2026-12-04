/* ============================================
   (4) مؤشر الاكتمال الموزون
   يحسب التقدم وفق الوزن النسبي لكل عنصر (10% أو 5%)
   بدل معاملة كل العناصر بالتساوي
   ============================================ */
function getElementWeight(key){
  const el = DB_ELEMENTS.find(e => e.key === key);
  return el ? (Number(el.weight) || 0) : 0;
}

function computeWeightedProgress(){
  const elements = getElementsOrder();
  let weightedDone = 0;
  let totalWeight = 0;

  elements.forEach(e => {
    const w = getElementWeight(e.key);
    if(!w) return;
    totalWeight += w;

    const target = (myPlan[e.key] || {}).target_count || 0;
    const done = planShahidCounts[e.key] || 0;

    /* نسبة إنجاز العنصر: إن لم يُحدَّد مستهدف، يُعدّ منجزًا بمجرد وجود شاهد */
    let ratio;
    if(target > 0) ratio = Math.min(1, done / target);
    else ratio = done > 0 ? 1 : 0;

    weightedDone += w * ratio;
  });

  const pct = totalWeight ? Math.round((weightedDone / totalWeight) * 100) : 0;
  return { pct, weightedDone: Math.round(weightedDone * 10) / 10, totalWeight };
}

/* ملخّص بطاقة "أدائي" بالرئيسية — سطر قصير واحد (بطاقة نصف عرض بالجوال):
   نسبة ما وُثّق من مستهدفات الخطة. loadPlan هنا مطلوبة أيضًا لما بعدها
   بـshowHome (computeWeightedProgress ببطاقة التقدّم تعتمد على myPlan). */
async function refreshPlanSummary(){
  const sub = document.getElementById('planHomeSub');
  if(!sub) return;
  try{
    await loadPlan();
    const planned = Object.values(myPlan).filter(p => p.target_count > 0);
    if(!planned.length){
      sub.textContent = 'لم تضع خطتك بعد';
    } else {
      const totalTarget = planned.reduce((s, p) => s + (p.target_count || 0), 0);
      let totalDone = 0;
      Object.keys(myPlan).forEach(k => {
        const t = myPlan[k].target_count || 0;
        if(t > 0) totalDone += Math.min(t, planShahidCounts[k] || 0);
      });
      const pct = totalTarget ? Math.round((totalDone / totalTarget) * 100) : 0;
      sub.textContent = `${pct}% من الخطة`;
    }
  } catch(e){
    sub.textContent = 'الخطة · التقييم الذاتي';
  }
}

function renderWeightedBar(){
  const box = document.getElementById('weightedProgress');
  if(!box) return;
  const wp = computeWeightedProgress();
  if(!wp.totalWeight){ box.style.display = 'none'; return; }

  const color = wp.pct >= 80 ? '#215C34' : (wp.pct >= 40 ? 'var(--gold)' : '#B23A3A');
  box.style.display = 'block';
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px;">
      <span style="font-size:12px;color:var(--muted);">الاكتمال الموزون لعناصر الأداء</span>
      <span style="font-size:15px;font-weight:800;color:${color};">${wp.pct}%</span>
    </div>
    <div style="background:#F1EEE6;height:10px;">
      <div style="background:${color};height:100%;width:${wp.pct}%;transition:width .4s;"></div>
    </div>
    <div style="font-size:10.5px;color:var(--muted);margin-top:5px;cursor:pointer;text-decoration:underline;" onclick="showWeightedInfo()">
      ما معنى "الاكتمال الموزون"؟
    </div>`;
}

/* ثلاث حالات فقط بألوان خفيفة هادئة (لا تدرّج متعدد الدرجات): أحمر فاتح
   (٠٪ — لم يبدأ)، برتقالي فاتح (بين ٠ و١٠٠٪ — قيد التقدم)، أخضر فاتح
   (١٠٠٪ — مكتمل). تُطبَّق على خلفية الصف كاملاً لا على لون النص (يبقى
   النص أسود عاديًا). */
function ratioToBgColor(ratio){
  if(ratio <= 0) return '#F7D8D6';
  if(ratio >= 1) return '#D7EFDD';
  return '#FBE4C6';
}

function showWeightedInfo(){
  const elements = getElementsOrder();
  const rows = elements.map(e => {
    const { name } = splitLabel(e.label);
    const w = getElementWeight(e.key);
    const target = (myPlan[e.key] || {}).target_count || 0;
    const done = planShahidCounts[e.key] || 0;
    const ratio = target > 0 ? Math.min(1, done / target) : (done > 0 ? 1 : 0);
    const contributed = Math.round(w * ratio * 10) / 10;
    const bg = ratioToBgColor(ratio);
    return `<tr style="background:${bg};">
      <td style="padding:6px 9px;border:1px solid var(--line);font-size:11.5px;text-align:right;color:#1A1A1A;">${escapeHtml(name)}</td>
      <td style="padding:6px 9px;border:1px solid var(--line);font-size:11.5px;text-align:center;color:#1A1A1A;">${w}%</td>
      <td style="padding:6px 9px;border:1px solid var(--line);font-size:11.5px;text-align:center;font-weight:700;color:#1A1A1A;">${Math.round(ratio*100)}%</td>
      <td style="padding:6px 9px;border:1px solid var(--line);font-size:11.5px;text-align:center;font-weight:700;color:#1A1A1A;">${contributed}</td>
    </tr>`;
  }).join('');

  const wp = computeWeightedProgress();

  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 8px;font-size:15px;color:var(--navy);">الاكتمال الموزون</h3>
      <p style="font-size:12.5px;line-height:1.9;color:#413D33;margin:0 0 12px;">
        ليست كل العناصر متساوية: بعضها بوزن <b>10%</b> وبعضها <b>5%</b>. المؤشر العادي يعاملها بالتساوي، أما الموزون فيحسب مساهمة كل عنصر بحسب وزنه الفعلي — فيعطيك صورة أقرب لواقع التقييم الرسمي.
      </p>
      <table style="width:100%;border-collapse:collapse;">
        <thead><tr style="background:#F1EEE6;">
          <th style="padding:7px;border:1px solid var(--line);font-size:11px;">العنصر</th>
          <th style="padding:7px;border:1px solid var(--line);font-size:11px;">وزنه</th>
          <th style="padding:7px;border:1px solid var(--line);font-size:11px;">إنجازك</th>
          <th style="padding:7px;border:1px solid var(--line);font-size:11px;">المحقق</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr style="background:${ratioToBgColor(wp.pct/100)};">
          <td colspan="3" style="padding:8px;border:1px solid var(--line);font-size:12px;font-weight:700;text-align:right;color:#1A1A1A;">الإجمالي الموزون</td>
          <td style="padding:8px;border:1px solid var(--line);font-size:12.5px;font-weight:800;text-align:center;color:#1A1A1A;">${wp.weightedDone} / ${wp.totalWeight}</td>
        </tr></tfoot>
      </table>
      <p style="font-size:11px;color:var(--muted);margin-top:10px;line-height:1.8;">
        هذا مؤشر شخصي لمتابعة توثيقك — وليس درجة رسمية. الدرجة النهائية يحددها مديرك المباشر وفق النموذج المعتمد.
      </p>
    </div>`, '470px');
}

function splitLabel(label){
  const m = label.match(/^(.*)\((\d+%)\)\s*$/);
  if(m) return { name: m[1].trim(), weight: m[2] };
  return { name: label, weight: '' };
}
function getElementsOrder(){
  return Array.from(elementSelect.options)
    .filter(o => o.value)
    .map(o => ({ key: o.value, label: o.textContent.trim() }));
}

/* آخر قائمة نزلت تظهر فورًا (بلا «جارِ التحميل» كل مرة يُفتح التبويب)، ثم تُحدَّث من القاعدة بالخلفية.
   - لا تُعرض إلا لصاحبها (myRecordsOwner)، والتحميل الأول لأي حساب يُظهر «جارِ التحميل» كما كان.
   - البحث والفلتر يُصفَّران عند الفتح لا بعد وصول البيانات: ما يكتبه المعلم أثناء التحديث لا يُمسح، والنتيجة تُعرض بفلتره.
   - ردّ قديم لا يكتب فوق أحدث (فتح التبويب مرتين بسرعة)، ولا ردّ وصل بعد الخروج أو تبديل الحساب.
   - فشل التحديث مع قائمة معروضة: تبقى القائمة وتنبيه صغير، بدل استبدالها برسالة خطأ. */
let myShawahidLoadSeq = 0;
async function loadMyShawahid(){
  const body = document.getElementById('listBody');
  const uid = currentUser.id;
  const seq = ++myShawahidLoadSeq;
  const cached = myRecordsOwner === uid;
  if(!cached){ myRecords = []; myRecordsOwner = null; }

  document.getElementById('shahidSearch').value = '';
  currentStageFilter = '';
  document.querySelectorAll('.stage-filter button').forEach(b => b.classList.toggle('active', b.dataset.stage === ''));
  document.getElementById('filterPanel').style.display = 'none';
  const sb2 = document.getElementById('shSearchBtn'); if(sb2 && sb2.classList) sb2.classList.remove('is-on');
  if(cached) filterMyShawahid();
  else body.innerHTML = '<div class="loading-state">جارِ التحميل...</div>';

  /* فلترة صريحة بمعرّف المستخدم ضرورية هنا: shawahid له صلاحية "المسؤول
     يشوف الكل" أيضًا، فبدونها تظهر شواهد كل المعلمين مختلطة في قائمة
     "شواهدي" الخاصة بحساب المسؤول بدل شواهده هو فقط. */
  const { data, error } = await fetchAllRows((from, to) => sb
    .from('shawahid')
    .select('*')
    .eq('user_id', uid)
    .order('created_at', { ascending: false })
    .range(from, to));

  if(seq !== myShawahidLoadSeq || !currentUser || currentUser.id !== uid) return; /* ردّ قديم، أو تغيّر الحساب */

  if(error){
    if(cached){ showToast('تعذّر تحديث الشواهد — المعروض آخر نسخة نزلت', 'error'); return; }
    body.innerHTML = '<div class="empty-state">تعذّر تحميل الشواهد: ' + escapeHtml(error.message) + '</div>';
    myRecords = [];
    return;
  }

  myRecords = data || [];
  myRecordsOwner = uid;

  /* تصنيف تلقائي للشواهد القديمة التي أُنشئت قبل إضافة ميزتي تصنيف المرحلة وسنة الدورة */
  myRecords.forEach(r => {
    if(!r.cycle_stage){
      r.cycle_stage = getCycleStageKey(new Date(r.lesson_date || r.created_at || Date.now()));
    }
    if(!r.cycle_year){
      r.cycle_year = getCycleYear(r.lesson_date || r.created_at || undefined);
    }
  });

  filterMyShawahid(); /* بالبحث/الفلتر الحالي (فارغان إن لم يكتب المعلم شيئًا) */
}

let currentStageFilter = '';
/* (5) طي/فتح لوحة البحث والفلترة، مع ملخص للحالة النشطة */
function toggleFilterPanel(){
  const panel = document.getElementById('filterPanel');
  const opening = panel.style.display === 'none';
  panel.style.display = opening ? 'block' : 'none';
  const btn = document.getElementById('shSearchBtn');
  if(btn && btn.classList) btn.classList.toggle('is-on', opening);
  if(opening){ const q = document.getElementById('shahidSearch'); if(q && q.focus) q.focus(); }
}

/* ⋯ في رأس الشواهد (تصدير الكل) — قائمة صغيرة تُغلق بأي ضغطة خارجها */
function toggleShawahidMore(e){
  if(e && e.stopPropagation) e.stopPropagation();
  const m = document.getElementById('shMoreMenu');
  if(m) m.style.display = m.style.display === 'none' ? 'block' : 'none';
}
function closeShawahidMore(){
  const m = document.getElementById('shMoreMenu');
  if(m) m.style.display = 'none';
}
if(typeof document.addEventListener === 'function'){
  document.addEventListener('click', e => {
    const m = document.getElementById('shMoreMenu');
    if(m && m.style.display !== 'none' && !(e.target && e.target.closest && e.target.closest('.sh-more'))) closeShawahidMore();
  });
}

function updateFilterSummary(){
  const el = document.getElementById('filterSummary');
  if(!el) return;
  const q = (document.getElementById('shahidSearch') || {}).value || '';
  const stageLabels = { planning: 'التخطيط', midreview: 'المراجعة نصف السنوية', evaluation: 'التقييم' };
  const parts = [];
  if(currentStageFilter) parts.push(stageLabels[currentStageFilter] || currentStageFilter);
  if(q.trim()) parts.push(`بحث: "${q.trim()}"`);
  /* سطر صغير يظهر فقط والفلترة فعّالة (لوحة البحث تُفتح من 🔍) */
  el.textContent = parts.length ? `🔍 ${parts.join(' • ')}` : '';
  el.style.display = parts.length ? 'block' : 'none';
}

function setStageFilter(stage, btnEl){
  currentStageFilter = stage;
  document.querySelectorAll('.stage-filter button').forEach(b => b.classList.remove('active'));
  btnEl.classList.add('active');
  filterMyShawahid();
  updateFilterSummary();
}

function filterMyShawahid(){
  const q = document.getElementById('shahidSearch').value.trim().toLowerCase();
  updateFilterSummary();
  let filtered = myRecords;

  if(currentStageFilter){
    filtered = filtered.filter(r => r.cycle_stage === currentStageFilter);
  }
  if(q){
    filtered = filtered.filter(r =>
      (r.lesson_title || '').toLowerCase().includes(q) ||
      (r.class_name || '').toLowerCase().includes(q) ||
      (r.description || '').toLowerCase().includes(q) ||
      (r.element_label || '').toLowerCase().includes(q) ||
      (r.ref_number || '').toLowerCase().includes(q)
    );
  }

  const isFiltering = !!(q || currentStageFilter);
  document.getElementById('listTitle').textContent = isFiltering
    ? `نتائج (${filtered.length})`
    : `الشواهد (${myRecords.length})`;
  if(typeof syncTopTitle === 'function') syncTopTitle();
  renderShawahidGroups(filtered, isFiltering);
}

function renderShawahidGroups(records, autoOpen){
  const body = document.getElementById('listBody');
  if(records.length === 0){
    if(myRecords.length === 0){
      /* (6) لا يوجد أي شاهد بعد — شاشة ترحيبية بدعوة واضحة للبدء */
      body.innerHTML = `
        <div class="friendly-empty">
          <div class="fe-icon">📝</div>
          <div class="fe-title">لسه ما وثّقت أي شاهد</div>
          <p class="fe-sub">ابدأ بتوثيق أول شاهد أداء لك — تقدر تختار من نماذج جاهزة توفّر عليك الوقت.</p>
          <button class="btn btn-primary" onclick="startNewShahid()">+ أضف أول شاهد</button>
        </div>`;
    } else {
      body.innerHTML = `
        <div class="friendly-empty">
          <div class="fe-icon">🔍</div>
          <div class="fe-title">لا توجد نتائج مطابقة</div>
          <p class="fe-sub">جرّب تعديل كلمة البحث أو الفلتر المختار.</p>
        </div>`;
    }
    return;
  }

  const elements = getElementsOrder();
  const grouped = {};
  elements.forEach(e => grouped[e.key] = []);
  records.forEach(r => {
    if(!grouped[r.element_key]) grouped[r.element_key] = [];
    grouped[r.element_key].push(r);
  });

  /* عناصر لها شواهد محفوظة لكنها لم تعد ضمن قالب التقييم الحالي للمعلم —
     أشهر سبب: كان مفعِّلًا "نشاط طلابي" وأنشأ شواهد بعناصره الأربعة، ثم ألغى
     التفعيل، فتختفي هذه العناصر من getElementsOrder() (يعتمد على DB_ELEMENTS
     الحالية). سبب آخر أقدم: حذف المسؤول لعنصر له شواهد قديمة. الشاهد نفسه لا
     يُحذف أبدًا من القاعدة في كل الحالتين — لكن بدون هذه المعالجة كان يختفي
     من "شواهدي المحفوظة" فقط لأن الحلقة أدناه كانت تكرّر elements الحالية دون
     غيرها. نعرض هذه المجموعات بعنوانها المحفوظ وقت الحفظ (element_label) —
     ثابت لكل سجل بصرف النظر عن أي تغيير لاحق بالقالب. */
  const activeKeys = new Set(elements.map(e => e.key));
  const orphanElements = Object.keys(grouped)
    .filter(k => !activeKeys.has(k))
    .map(key => ({ key, label: (grouped[key][0] && grouped[key][0].element_label) || key, active: false }));
  const allElements = elements.map(e => Object.assign({ active: true }, e)).concat(orphanElements);

  /* ملخص التغطية (بلا فلترة): كم معيارًا له شاهد من معايير القالب الحالي */
  const maxCount = Math.max(1, ...allElements.map(e => (grouped[e.key] || []).length));
  let summary = '';
  if(!autoOpen && elements.length){
    const covered = elements.filter(e => (grouped[e.key] || []).length > 0).length;
    const pct = Math.round(100 * covered / elements.length);
    summary = `<div class="sh-summary"><div class="sh-ring" style="background:conic-gradient(#1F7A6A 0 ${pct}%, #E5E0D4 0)"><i>${covered}/${elements.length}</i></div>
      <div><b>غطّيت ${covered} من ${elements.length} معيارًا</b><small>${shawahidCountText(myRecords.length)}</small>
      <div id="docProgressSlot">${typeof currentDocProgressHtml === 'function' ? currentDocProgressHtml() : ''}</div></div></div>`;
  }

  body.innerHTML = summary + allElements.map((el, idx) => {
    const { name, weight } = splitLabel(el.label);
    const recs = grouped[el.key] || [];
    const count = recs.length;
    const recsHtml = count
      ? recs.map(renderRecCard).join('')
      : '<div class="criterion-empty">لا توجد شواهد لهذا العنصر بعد.</div>';
    return `
      <div class="criterion-group ${autoOpen && count > 0 ? 'open' : ''}" id="grp-${idx}">
        <div class="criterion-head" onclick="toggleGroup('grp-${idx}')">
          <div class="left">
            <span class="name">${escapeHtml(name)}</span>
            ${el.active ? '' : '<span style="font-size:10px;color:var(--muted);margin-right:4px;">(غير مفعَّل حاليًا)</span>'}
          </div>
          <div class="left">
            <span class="weight">${escapeHtml(weight)}</span>
            <span class="count ${count === 0 ? 'zero' : ''}">${count}</span>
            <span class="chevron">▾</span>
          </div>
          <div class="sh-bar"><i style="width:${Math.round(100 * count / maxCount)}%"></i></div>
          ${count === 0 && el.active ? `<button type="button" class="sh-add-first" onclick="event.stopPropagation();addShahidForElement('${escapeHtml(el.key)}')">+ أضف أول شاهد</button>` : ''}
        </div>
        <div class="criterion-body">
          ${el.active ? `<div class="criterion-actions">
            <button class="btn btn-outline" style="padding:5px 12px;font-size:11px;" onclick="addShahidForElement('${escapeHtml(el.key)}')">+ إضافة شاهد لهذا العنصر</button>
            <button class="btn btn-outline" style="padding:5px 12px;font-size:11px;" onclick="goToPlanForElement('${escapeHtml(el.key)}')">عرض في الخطة</button>
          </div>` : ''}
          ${recsHtml}
        </div>
      </div>`;
  }).join('');
}

function shawahidCountText(n){
  return n === 0 ? 'لا شواهد بعد' : n === 1 ? 'شاهد واحد' : n === 2 ? 'شاهدان' : n <= 10 ? n + ' شواهد' : n + ' شاهدًا';
}

function toggleGroup(id){
  document.getElementById(id).classList.toggle('open');
}

function renderRecCard(r){
  const date = r.created_at ? new Date(r.created_at).toLocaleDateString('ar-SA') : '';
  const photos = (r.photo_urls || []);
  const photosHtml = photos.length
    ? '<div class="rec-photos">' + photos.map(u => `<img src="${escapeHtml(u)}">`).join('') + '</div>'
    : '';
  const descSnippet = (r.description || '').slice(0, 160);
  const title = r.lesson_title || r.class_name || 'بدون عنوان';

  const editedLater = r.updated_at && r.created_at &&
    (new Date(r.updated_at).getTime() - new Date(r.created_at).getTime() > 60000);
  const refLine = `<div class="rec-ref">${r.ref_number ? `الرقم المرجعي: <b>${escapeHtml(r.ref_number)}</b>` : ''}${editedLater ? ` — آخر تعديل: ${new Date(r.updated_at).toLocaleDateString('ar-SA')}` : ''}</div>`;
  const stageTag = r.cycle_stage && CYCLE_STAGES[r.cycle_stage]
    ? `<span class="stage-tag">${CYCLE_STAGES[r.cycle_stage].label}</span>`
    : '';
  const stamp = typeof shahidSourceStamp === 'function' ? shahidSourceStamp(r) : '';
  const stampLine = stamp ? `<div class="rec-source">مصدره: ${escapeHtml(stamp)}</div>` : '';

  return `
    <div class="rec">
      ${refLine}
      ${stageTag}
      <div class="rec-top">
        <span class="rec-title">${escapeHtml(title)}</span>
        <span class="rec-date">${date}</span>
      </div>
      <div class="rec-desc">${escapeHtml(descSnippet)}${(r.description||'').length > 160 ? '…' : ''}</div>
      ${stampLine}
      ${photosHtml}
      <div class="rec-actions">
        <button class="btn btn-outline" onclick="editRecord('${r.id}')">تعديل</button>
        <button class="btn btn-outline" onclick="printRecord('${r.id}', event)">طباعة</button>
        <button class="btn btn-danger" onclick="deleteRecord('${r.id}')">حذف</button>
        <button class="btn btn-whatsapp" onclick="shareWhatsApp('${r.id}', event)">إرسال واتساب</button>
      </div>
    </div>`;
}

function escapeHtml(str){
  /* تهريب كامل يشمل علامتي الاقتباس (المفردة والمزدوجة) لأن الدالة تُستخدم
     داخل نصوص HTML وداخل قيم الخصائص (attributes) على حد سواء — النسخة
     السابقة (المعتمدة على textContent/innerHTML) كانت تهرّب < > & فقط،
     فأي قيمة تحتوي على " كانت تكسر خصائص مثل value="..." أو src="..." */
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ============ الخطوات ============ */
const stepsList = document.getElementById('stepsList');
function renumberSteps(){
  stepsList.querySelectorAll('li .num').forEach((el, i) => { el.textContent = i + 1; });
}
function addStep(){
  const li = document.createElement('li');
  const n = stepsList.children.length + 1;
  li.innerHTML = `<span class="num">${n}</span><textarea rows="1" maxlength="500" placeholder="اكتب الخطوة..."></textarea><button class="remove-step" title="حذف الخطوة" onclick="removeStep(this)">×</button>`;
  stepsList.appendChild(li);
  li.querySelector('textarea').focus();
}
function removeStep(btn){
  const li = btn.closest('li');
  if(stepsList.children.length > 1){ li.remove(); renumberSteps(); }
  else { li.querySelector('textarea').value = ''; }
}

/* ============ عنصر الأداء ============ */
const elementSelect = document.getElementById('elementSelect');
const elementExample = document.getElementById('elementExample');
const elementExampleWrap = document.getElementById('elementExampleWrap');
const restSections = document.getElementById('restSections');
const descHeading = document.getElementById('descHeading');
const descBox = document.getElementById('descBox');
const goalBox = document.getElementById('goalBox');
const quantBox = document.getElementById('quantBox');
const qualBox = document.getElementById('qualBox');
const reflectionBox = document.getElementById('reflectionBox');
const templatePickerWrap = document.getElementById('templatePickerWrap');
const templateSelect = document.getElementById('templateSelect');

function populateTemplateOptions(elementKey){
  templateSelect.innerHTML = '<option value="">— أكتب بنفسي (بدون نموذج) —</option>';
  const list = SHAHID_TEMPLATES[elementKey];
  if(!list || !list.length){
    templatePickerWrap.hidden = true;
    return;
  }
  list.forEach((tpl, i) => {
    const o = document.createElement('option');
    o.value = i;
    o.textContent = tpl.name;
    templateSelect.appendChild(o);
  });
  templateSelect.value = '';
  templatePickerWrap.hidden = false;
  updateTemplateHint();
}

/* هل توجد كتابة فعلية في حقول الشاهد الآن (بصرف النظر عن مصدرها)؟ */
function hasExistingShahidContent(){
  const stepsText = Array.from(stepsList.querySelectorAll('textarea')).map(t => t.value.trim()).join('');
  return !!(descBox.value.trim() || goalBox.value.trim() || quantBox.value.trim() ||
            qualBox.value.trim() || reflectionBox.value.trim() || stepsText);
}

/* تعبئة كل حقول الشاهد (الوصف/الهدف/الخطوات/الأثر/التأمل) من نموذج مُعطى،
   أو من نموذج فارغ بالكامل لو تُرك بلا وسيط — يشترك فيها كل من applyTemplate
   (اختيار نموذج جاهز) والتفريغ عند اختيار "أكتب بنفسي". */
function fillShahidFields(tpl){
  descBox.value = (tpl && tpl.description) || '';
  goalBox.value = (tpl && tpl.goal) || '';
  quantBox.value = (tpl && tpl.quant) || '';
  qualBox.value = (tpl && tpl.qual) || '';
  reflectionBox.value = (tpl && tpl.reflection) || '';

  stepsList.innerHTML = '';
  const steps = (tpl && tpl.steps && tpl.steps.length) ? tpl.steps : [''];
  steps.forEach((s, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="num">${i+1}</span><textarea rows="1" maxlength="500" placeholder="اكتب الخطوة..."></textarea><button class="remove-step" title="حذف الخطوة" onclick="removeStep(this)">×</button>`;
    li.querySelector('textarea').value = s;
    stepsList.appendChild(li);
  });
}

function applyTemplate(){
  const elementKey = elementSelect.value;
  const idx = templateSelect.value;
  const prevValue = applyTemplate._lastValue || '';

  if(idx === ''){
    /* "أكتب بنفسي" تعني صفحة فارغة فعلاً لأكتب فيها — لا الإبقاء الصامت
       على نص نموذج سابق كما كان يحدث سابقًا (وهذا بالضبط ما كان يجعل
       المعلم يشعر أنه "لا يقدر يكتب": الحقول تبقى معبأة بنص النموذج
       القديم بصمت، ولازم يمسحه هو بنفسه أولًا قبل ما يقدر يكتب مكانه). */
    if(prevValue !== '' && hasExistingShahidContent()){
      const ok = window.confirm('اخترت "أكتب بنفسي" — سيُفرَّغ محتوى النموذج الحالي من كل الحقول أدناه لتبدأ من صفحة فارغة.\n\nهل تريد المتابعة؟');
      if(!ok){
        templateSelect.value = prevValue;
        updateTemplateHint();
        return;
      }
    }
    fillShahidFields(null);
    applyTemplate._lastValue = '';
    formDirty = true;
    scheduleDraftSave();
    updateTemplateHint();
    return;
  }

  const tpl = (SHAHID_TEMPLATES[elementKey] || [])[Number(idx)];
  if(!tpl) return;

  if(hasExistingShahidContent()){
    /* نافذة تأكيد النظام الأساسية في المتصفح — لا تعتمد على أي حالة مشتركة قد تتعارض */
    const ok = window.confirm('عندك محتوى مكتوب في هذا الشاهد.\nاختيار نموذج جديد سيستبدل كل الحقول أدناه بمحتوى النموذج، وتفقد ما كتبته.\n\nهل تريد المتابعة؟');
    if(!ok){
      templateSelect.value = prevValue;
      updateTemplateHint();
      return;
    }
  }

  fillShahidFields(tpl);

  applyTemplate._lastValue = idx;
  formDirty = true;
  scheduleDraftSave();
  updateTemplateHint();
  showToast('تم تطبيق النموذج', 'ok');
}
templateSelect.addEventListener('change', applyTemplate);

async function loadPerformanceElements(){
  try{
    const { data, error } = await sb.from('performance_elements')
      .select('*')
      .eq('active', true)
      .order('sort_order', { ascending: true });
    if(error || !data || !data.length){
      ALL_PERFORMANCE_ELEMENTS = Object.keys(ELEMENT_META).map((key, i) => ({ key, label: key, weight: 10, sort_order: i, weight_with_duty: null, required_duty_type: null }));
    } else {
      ALL_PERFORMANCE_ELEMENTS = data;
    }
  } catch(e){
    ALL_PERFORMANCE_ELEMENTS = Object.keys(ELEMENT_META).map((key, i) => ({ key, label: key, weight: 10, sort_order: i, weight_with_duty: null, required_duty_type: null }));
  }
  DB_ELEMENTS = computeEffectiveElements(ALL_PERFORMANCE_ELEMENTS, dutyType);
  populateElementSelect();
}

function populateElementSelect(){
  const select = document.getElementById('elementSelect');
  if(!select) return;
  const currentVal = select.value;
  select.innerHTML = '<option value="" selected>— اختر عنصر الأداء —</option>';
  DB_ELEMENTS.forEach(el => {
    const meta = ELEMENT_META[el.key] || {};
    const opt = document.createElement('option');
    opt.value = el.key;
    opt.textContent = `${el.label} (${el.weight}%)`;
    opt.setAttribute('data-example', meta.example || '');
    opt.setAttribute('data-heading', meta.heading || 'وصف الإجراء / الممارسة');
    opt.setAttribute('data-placeholder', meta.placeholder || 'اكتب وصفًا تفصيليًا للإجراء أو الممارسة المرتبطة بهذا العنصر...');
    opt.setAttribute('data-goal', meta.goal || 'اكتب الهدف الذي تسعى لتحقيقه من هذا الإجراء...');
    opt.setAttribute('data-quant', meta.quant || 'مثال: نسبة أو عدد يوضح الأثر الكمي');
    opt.setAttribute('data-qual', meta.qual || 'مثال: ملاحظة نوعية توضح الأثر');
    opt.setAttribute('data-reflection', meta.reflection || 'ما الذي نجح في هذا الإجراء؟ وما الذي سأطوّره لاحقًا؟');
    select.appendChild(opt);
  });
  if(currentVal){ select.value = currentVal; }
}

function updateExample(){
  const opt = elementSelect.options[elementSelect.selectedIndex];
  const text = opt.getAttribute('data-example') || '';
  const heading = opt.getAttribute('data-heading') || '';
  const placeholder = opt.getAttribute('data-placeholder') || '';
  const goal = opt.getAttribute('data-goal') || '';
  const quant = opt.getAttribute('data-quant') || '';
  const qual = opt.getAttribute('data-qual') || '';
  const reflection = opt.getAttribute('data-reflection') || '';

  if(text){ elementExample.textContent = text; elementExampleWrap.hidden = false; }
  else { elementExample.textContent = ''; elementExampleWrap.hidden = true; }

  if(opt.value){
    restSections.hidden = false;
    descHeading.textContent = heading;
    descBox.placeholder = placeholder;
    goalBox.placeholder = goal;
    quantBox.placeholder = quant;
    qualBox.placeholder = qual;
    reflectionBox.placeholder = reflection;
    populateTemplateOptions(opt.value);
    showPlanReminder(opt.value);
  } else {
    restSections.hidden = true;
    templatePickerWrap.hidden = true;
    document.getElementById('planReminder').hidden = true;
    document.getElementById('goalPickerWrap').hidden = true;
  }
}

function showPlanReminder(elementKey){
  const box = document.getElementById('planReminder');
  const plan = myPlan[elementKey];
  if(!plan || (!plan.target_level && !plan.target_count)){
    box.hidden = true;
  } else {
    const done = planShahidCounts[elementKey] || 0;
    const target = plan.target_count || 0;
    const parts = [];
    if(plan.target_level) parts.push(`مستهدفك: <b>${plan.target_level} — ${LEVEL_NAMES[plan.target_level]}</b>`);
    if(target > 0) parts.push(`وثّقت <b>${done}</b> من <b>${target}</b> شاهد`);
    let html = 'من خطتك: ' + parts.join(' — ');
    if(plan.personal_note){
      html += `<div style="margin-top:5px;font-size:11.5px;color:#3E6B4A;">${escapeHtml(plan.personal_note)}</div>`;
    }
    box.innerHTML = html;
    box.hidden = false;
  }

  /* تعبئة قائمة الأهداف المتاحة لهذا العنصر، إن وُجدت */
  const wrap = document.getElementById('goalPickerWrap');
  const picker = document.getElementById('goalPicker');
  const goals = (myPlanGoals[elementKey] || []).filter(g => g.id);
  if(!goals.length){
    wrap.hidden = true;
    picker.innerHTML = '<option value="">— بدون تحديد —</option>';
    return;
  }
  picker.innerHTML = '<option value="">— بدون تحديد —</option>' + goals.map((g, i) => {
    const done = goalShahidCounts[g.id] || 0;
    const lvl = g.target_level ? `مستوى ${g.target_level}` : 'بلا مستوى محدد';
    const cnt = g.target_count ? ` — ${done}/${g.target_count} شواهد` : '';
    const label = goalDisplayName(g, i);
    return `<option value="${g.id}">${escapeHtml(label)} (${lvl}${cnt})</option>`;
  }).join('');
  wrap.hidden = false;

  /* لو الهدف واحد بس لهذا العنصر، نختاره تلقائيًا بدل ما نضيف خطوة يدوية */
  if(goals.length === 1){
    picker.value = goals[0].id;
  }
  updateGoalPickerHint();
}

/* توضيح مكان الكتابة اليدوية عند اختيار "بدون تحديد"/"أكتب بنفسي" — لا
   تعطيل أي حقل، فقط إشارة صريحة لمكان الحقل الحر الموجود أصلاً بالأسفل،
   لأن غياب هذا التوضيح كان يوهم بعض المعلمين أن لا مجال للكتابة اليدوية
   إطلاقًا هنا رغم أن الحقول الفعلية بالأسفل تقبل الكتابة دائمًا. */
function updateGoalPickerHint(){
  const hint = document.getElementById('goalPickerHint');
  if(hint) hint.hidden = !!document.getElementById('goalPicker').value;
}
function updateTemplateHint(){
  const hint = document.getElementById('templateSelectHint');
  if(hint) hint.hidden = !!templateSelect.value;
}
document.getElementById('goalPicker').addEventListener('change', updateGoalPickerHint);

elementSelect.addEventListener('change', updateExample);
updateExample();

/* ============ الصور (مع ضغط تلقائي قبل الرفع لتوفير المساحة) ============ */
const grid = document.getElementById('photoGrid');
const selectedPhotoFiles = [];

/* أقصى حجم ملف مقبول قبل الضغط — مطابق فعليًا لحد حجم الملف المضبوط على
   حاوية "shawahid-photos" بلوحة Supabase (تحقّقنا منه مباشرة: 8MB)، لا رقم
   افتراضي عشوائي. كان مضبوطًا هنا على 15 سابقًا رغم أن الحاوية تحدّه فعليًا
   بـ8 — فارق يعني أن ملفًا بين 8 و15 ميجا يمر من فحص التطبيق، يُعرض
   "جارٍ الرفع"، ثم يُرفَض من الخادم في اللحظة الأخيرة برسالة أقل وضوحًا. */
const MAX_UPLOAD_MB = 8;
const MAX_IMAGE_DIM = 1600;    // أقصى بُعد للصورة بعد الضغط (بكسل)
const JPEG_QUALITY = 0.82;

/* يضغط الصورة داخل المتصفح: يصغّر الأبعاد ويحوّلها JPEG */
function compressImage(file){
  return new Promise((resolve) => {
    if(!file.type.startsWith('image/')) return resolve(file);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if(width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM){
          const scale = MAX_IMAGE_DIM / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => {
          if(!blob || blob.size >= file.size) return resolve(file);
          resolve(new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }));
        }, 'image/jpeg', JPEG_QUALITY);
      };
      img.onerror = () => resolve(file);
      img.src = ev.target.result;
    };
    reader.onerror = () => resolve(file);
    reader.readAsDataURL(file);
  });
}

/* أيقونة معبّرة حسب نوع الملف */
function fileTypeIcon(type, name){
  const n = (name || '').toLowerCase();
  if(type === 'application/pdf' || n.endsWith('.pdf')) return '📕';
  if(/word|document/.test(type) || /\.(doc|docx)$/.test(n)) return '📘';
  if(/sheet|excel/.test(type) || /\.(xls|xlsx|csv)$/.test(n)) return '📗';
  if(/presentation|powerpoint/.test(type) || /\.(ppt|pptx)$/.test(n)) return '📙';
  return '📄';
}
function shortName(name, max = 22){
  if(!name) return 'ملف';
  if(name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > -1 ? name.slice(dot) : '';
  return name.slice(0, max - ext.length - 2) + '…' + ext;
}
function humanSize(bytes){
  if(bytes < 1024) return bytes + ' بايت';
  if(bytes < 1024*1024) return Math.round(bytes/1024) + ' ك.ب';
  return (bytes/(1024*1024)).toFixed(1) + ' م.ب';
}

function makeSlot(source){
  const label = document.createElement('label');
  label.className = 'photo-slot';

  /* مصادر المرفق الثلاثة:
     camera → الكاميرا | gallery → ألبوم الصور | file → أي مستند (PDF، Word، Excel...) */
  let attrs = 'accept="image/*"';
  let hint = '+ إضافة صورة';
  if(source === 'camera'){
    attrs += ' capture="environment"';
  } else if(source === 'file'){
    attrs = 'accept="image/*,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt"';
    hint = '+ إضافة مرفق';
  }

  label.innerHTML = `<span class="ph-text">${hint}</span><button type="button" class="remove" title="إلغاء">×</button><input type="file" ${attrs}>`;
  const input = label.querySelector('input');

  /* زر حذف متاح من اللحظة الأولى — يعالج حالة إلغاء المستخدم لمربع اختيار الصور
     دون اختيار شيء، فلا تبقى خانة فارغة عالقة بلا طريقة لإزالتها */
  label.querySelector('.remove').addEventListener('click', (ev2) => {
    ev2.preventDefault();
    ev2.stopPropagation();
    const idx = selectedPhotoFiles.findIndex(p => p.slot === label);
    if(idx > -1) selectedPhotoFiles.splice(idx, 1);
    label.remove();
  });

  input.addEventListener('change', async () => {
    const original = input.files && input.files[0];
    if(!original) return;

    if(original.size > MAX_UPLOAD_MB * 1024 * 1024){
      showToast(`حجم الملف كبير جدًا (الحد ${MAX_UPLOAD_MB} ميجابايت).`, 'error');
      return;
    }

    const isImage = original.type.startsWith('image/');

    /* ── مستند غير صورة: يُرفع كما هو ويُعرض ببطاقة ── */
    if(!isImage){
      label.classList.add('filled', 'is-doc');
      label.innerHTML = `
        <div class="doc-card">
          <div class="doc-icon">${fileTypeIcon(original.type, original.name)}</div>
          <div class="doc-name">${escapeHtml(shortName(original.name))}</div>
          <div class="doc-size">${humanSize(original.size)}</div>
        </div>
        <button type="button" class="remove" title="حذف">×</button>`;
      label._file = original;
      selectedPhotoFiles.push({ slot: label, file: original });
      label.querySelector('.remove').addEventListener('click', (ev2) => {
        ev2.preventDefault();
        ev2.stopPropagation();
        const idx = selectedPhotoFiles.findIndex(p => p.slot === label);
        if(idx > -1) selectedPhotoFiles.splice(idx, 1);
        label.remove();
      });
      showToast('تم إرفاق الملف', 'ok');
      return;
    }

    /* ── صورة: تُضغط ثم تُعرض ── */
    label.querySelector('.ph-text').textContent = 'جارٍ المعالجة...';
    const file = await compressImage(original);

    const savedPct = original.size > file.size
      ? Math.round((1 - file.size / original.size) * 100) : 0;

    const reader = new FileReader();
    reader.onload = (ev) => {
      label.classList.add('filled');
      label.innerHTML = `<img src="${escapeHtml(ev.target.result)}"><button type="button" class="remove" title="حذف">×</button>`;
      label._file = file;
      selectedPhotoFiles.push({ slot: label, file });
      label.querySelector('.remove').addEventListener('click', (ev2) => {
        ev2.preventDefault();
        ev2.stopPropagation();
        const idx = selectedPhotoFiles.findIndex(p => p.slot === label);
        if(idx > -1) selectedPhotoFiles.splice(idx, 1);
        label.remove();
      });
      if(savedPct >= 15){
        showToast(`تم ضغط الصورة (توفير ${savedPct}% من الحجم)`, 'ok');
      }
    };
    reader.readAsDataURL(file);
  });
  return label;
}
/* نافذة اختيار مصدر الصورة: ألبوم / كاميرا */
function showPhotoSourcePicker(){
  const box = document.getElementById('photoSourceModal');
  box.style.display = 'flex';
}
function closePhotoSourcePicker(){
  document.getElementById('photoSourceModal').style.display = 'none';
}
function pickPhotoSource(source){
  closePhotoSourcePicker();
  const slot = makeSlot(source);
  grid.appendChild(slot);
  /* فتح مربع الاختيار مباشرة دون أن يضغط المستخدم مرة أخرى */
  setTimeout(() => {
    const input = slot.querySelector('input[type=file]');
    if(input) input.click();
  }, 60);
}

/* مراقبة أي تعديل داخل نموذج الشاهد لتفعيل تحذير المغادرة والحفظ التلقائي */
document.getElementById('formView').addEventListener('input', () => { formDirty = true; scheduleDraftSave(); });
document.getElementById('formView').addEventListener('change', () => { formDirty = true; scheduleDraftSave(); });

function isImageUrl(url){
  return /\.(jpe?g|png|gif|webp|heic|bmp)(\?|$)/i.test(url || '');
}

function makeExistingSlot(url){
  const label = document.createElement('label');
  label.className = 'photo-slot filled';
  label.dataset.existingUrl = url;

  if(isImageUrl(url)){
    label.innerHTML = `<img src="${escapeHtml(url)}"><button type="button" class="remove" title="حذف">×</button>`;
  } else {
    /* مستند محفوظ سابقًا: يُعرض كبطاقة قابلة للفتح */
    const name = decodeURIComponent((url.split('/').pop() || 'ملف').split('?')[0]);
    label.classList.add('is-doc');
    label.innerHTML = `
      <div class="doc-card">
        <div class="doc-icon">${fileTypeIcon('', name)}</div>
        <div class="doc-name">${escapeHtml(shortName(name))}</div>
        <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="doc-open" onclick="event.stopPropagation();">فتح الملف</a>
      </div>
      <button type="button" class="remove" title="حذف">×</button>`;
  }

  label.querySelector('.remove').addEventListener('click', (ev2) => {
    ev2.preventDefault();
    ev2.stopPropagation();
    label.remove();
  });
  return label;
}

/* ============ حفظ الشاهد ============ */
function showSaveMsg(text, type){
  const el = document.getElementById('saveMsg');
  el.textContent = text;
  el.className = 'save-msg ' + type;
}

async function saveShahid(){
  if(!currentUser){ showSaveMsg('يجب تسجيل الدخول أولًا.', 'error'); return; }

  if(!navigator.onLine){
    showSaveMsg('لا يوجد اتصال بالإنترنت — بياناتك لم تُفقد، أعد المحاولة بعد عودة الاتصال.', 'error');
    showToast('لا يوجد اتصال بالإنترنت', 'error');
    return;
  }

  const opt = elementSelect.options[elementSelect.selectedIndex];
  if(!opt.value){ showSaveMsg('الرجاء اختيار عنصر الأداء أولًا.', 'error'); return; }

  const saveBtn = document.getElementById('saveBtn');
  saveBtn.disabled = true;
  showSaveMsg('جارٍ الحفظ...', 'ok');

  /* شاهد جديد من عمل: هل وُثّق العمل نفسه من قبل (من شاشة أو جهاز آخر)؟ قبل رفع أي صورة.
     العمل الواحد لا يُوثَّق مرتين — والسبب يُشرح للمعلم */
  if(!editingId && shahidContextSourceRef() && !(await draftWorkStillPending())){
    showSaveMsg(SHAHID_DUP_MSG, 'error');
    showToast('هذا العمل موثّق بشاهد من قبل — لا يُوثَّق مرتين', 'error');
    saveBtn.disabled = false;
    return;
  }

  /* مسارات الصور المرفوعة في هذه المحاولة: تُحذف إن فشل الحفظ (لا صور يتيمة بالتخزين)،
     وتُترك بعد نجاح الكتابة بالقاعدة، أو حين تكون النتيجة مجهولة (ضاع الرد: ربما حُفظ الشاهد بها) */
  const newPaths = [];

  try{
    /* الصور المحفوظة سابقًا والباقية بعد أي حذف */
    const existingUrls = Array.from(grid.querySelectorAll('.photo-slot[data-existing-url]'))
      .map(el => el.dataset.existingUrl);

    /* رفع الصور الجديدة فقط — بالتوازي بدل التتابع لتسريع الحفظ عند إرفاق
       أكثر من صورة (المسارات فريدة أصلاً عبر الوقت + رقم عشوائي فلا خطر تعارض) */
    /* allSettled لا all: ننتظر كل الرفعات قبل أي تنظيف — وإلا رفعٌ ينتهي بعد فشل غيره يبقى يتيمًا */
    const ups = await Promise.allSettled(selectedPhotoFiles.map(async (item) => {
      const rawExt = (item.file.name.split('.').pop() || 'jpg').toLowerCase();
      const ext = /^[a-z0-9]{1,5}$/.test(rawExt) ? rawExt : 'jpg';
      const path = `${currentUser.id}/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
      const { error: upErr } = await sb.storage.from('shawahid-photos').upload(path, item.file);
      if(upErr) throw upErr;
      newPaths.push(path);
      const { data: pub } = sb.storage.from('shawahid-photos').getPublicUrl(path);
      return pub.publicUrl;
    }));
    const upFail = ups.find(r => r.status === 'rejected');
    if(upFail) throw upFail.reason;
    const newUrls = ups.map(r => r.value);
    const photoUrls = existingUrls.concat(newUrls);

    /* جمع الخطوات */
    const steps = Array.from(stepsList.querySelectorAll('textarea'))
      .map(t => t.value.trim())
      .filter(Boolean);

    const record = {
      user_id: currentUser.id,
      teacher_name: document.getElementById('mTeacher').value.trim(),
      teacher_email: currentUser.email,
      school: document.getElementById('mSchool').value.trim(),
      subject: document.getElementById('mSubject').value.trim(),
      class_name: document.getElementById('mClass').value.trim(),
      lesson_title: document.getElementById('mLesson').value.trim(),
      lesson_date: document.getElementById('mDate').value || null,
      element_key: opt.value,
      element_label: opt.textContent.trim(),
      description: descBox.value.trim(),
      goal: goalBox.value.trim(),
      steps: steps,
      photo_urls: photoUrls,
      quant_impact: quantBox.value.trim(),
      qual_impact: qualBox.value.trim(),
      reflection: reflectionBox.value.trim(),
      goal_id: document.getElementById('goalPicker').value || null,
      cycle_year: getCycleYear(document.getElementById('mDate').value || undefined)
    };

    /* لو هذا الشاهد يوثّق حصة من برنامج نشاط طلابي متعدد الحصص، نربطه بالبرنامج
       وبرقم الحصة — يُستخدم بعد الحفظ لتحديث تقدّم البرنامج (انظر أسفل) */
    if(programSessionContext){
      record.program_id = programSessionContext.programId;
      record.program_session_no = programSessionContext.sessionNo;
      record.program_section_id = programSessionContext.sectionId || null;
    }

    if(!editingId){
      const dateForStage = record.lesson_date ? new Date(record.lesson_date) : new Date();
      record.cycle_stage = getCycleStageKey(dateForStage);
      /* ختم المصدر (app-51): شاهد فُتح من عمل مسجّل بالتطبيق. التعديل لاحقًا لا يمسّه */
      const sourceType = programSessionContext ? 'program_session' : planShahidContext ? 'lesson_plan'
        : taskShahidContext ? 'task' : followupShahidContext ? 'followup' : null;
      if(sourceType) record.source_type = sourceType;
      /* مرجع العمل من «أعمال تنتظر التوثيق» (كل المصادر): الفهرس الفريد يمنع أن يصير العمل الواحد شاهدين.
         مع سياق مصدر (خطة/مهمة/متابعة/حصة) يُقبل المرجع فقط إن كان لنفس النوع */
      /* مرجع مصدر أوّل (خطة/مهمة/متابعة/حصة) بلا سياقه = لا ربط بعده، فيبقى العمل معلّقًا بمرجع محجوز — لا يُقبل */
      if(typeof inboxRefContext !== 'undefined' && inboxRefContext && (sourceType ? inboxRefContext.sourceType === sourceType
        : (typeof INBOX_REF_TYPES !== 'undefined' && INBOX_REF_TYPES.includes(inboxRefContext.sourceType)))){
        record.source_type = inboxRefContext.sourceType;
        record.source_ref = inboxRefContext.sourceRef;
        record.source_note = String(inboxRefContext.sourceNote || '').slice(0, 200) || null;
      }
      /* كل شاهد من عمل يحمل مرجعه، من أي شاشة (لا من «أعمال تنتظر التوثيق» وحدها) */
      if(sourceType && !record.source_ref){
        const ref = shahidContextSourceRef();
        if(ref) record.source_ref = ref;
      }
    }

    if(editingId){
      /* تصفية المعلم صراحةً (CLAUDE.md §1) — المعلم لا يعدّل إلا شواهده (myRecords مصفّاة به).
         صفر صفوف = الشاهد حُذف (من جهاز آخر غالبًا): خطأ واضح لا «نجاح» وهمي */
      const { data: upd, error } = await sb.from('shawahid').update(record).eq('id', editingId).eq('user_id', currentUser.id).select('id');
      if(error && !error.code) newPaths.length = 0; /* نتيجة مجهولة: لا نحذف صورًا ربما صارت للشاهد */
      if(error) throw error;
      if(!(upd || []).length) throw new Error('هذا الشاهد لم يعد موجودًا — ربما حُذف من جهاز آخر');
      newPaths.length = 0; /* الصور صارت للشاهد */
      /* «الشواهد» تُظهر آخر قائمة فورًا قبل تحديثها: النسخة المعدّلة لا القديمة */
      const edited = myRecords.find(r => String(r.id) === String(editingId));
      if(edited) Object.assign(edited, record);
      formDirty = false;
      clearDraft();
      showSaveMsg('تم تحديث الشاهد بنجاح ✓', 'ok');
      showToast('تم تحديث الشاهد بنجاح', 'ok');
      setTimeout(() => { showList(); }, 700);
    } else {
      const { data: inserted, error } = record.source_type
        ? await insertShahidWithSource(record)
        : await sb.from('shawahid').insert(record).select().single();
      if(error && !error.code) newPaths.length = 0; /* نتيجة مجهولة: لا نحذف صورًا ربما صارت للشاهد */
      if(error && error.code === '23505' && record.source_ref) throw new Error(SHAHID_DUP_MSG);
      if(error) throw error;
      newPaths.length = 0; /* الصور صارت للشاهد: لا تُحذف لو فشل ما بعده */
      if(typeof inboxRefContext !== 'undefined') inboxRefContext = null;
      formDirty = false;
      clearDraft();
      const refText = inserted && inserted.ref_number ? ` — الرقم المرجعي: ${inserted.ref_number}` : '';
      showSaveMsg('تم حفظ الشاهد بنجاح ✓' + refText, 'ok');
      showToast('تم حفظ الشاهد بنجاح' + refText, 'ok');
      loadPlan();
      if(planShahidContext){
        const pctx = planShahidContext;
        planShahidContext = null;
        await markLessonPlanDone(pctx.planId, inserted.id);
      }
      if(followupShahidContext){
        const fctx = followupShahidContext;
        followupShahidContext = null;
        await linkFollowupsToShahid(fctx.followupIds, inserted.id);
      }
      if(taskShahidContext){
        const tctx = taskShahidContext;
        taskShahidContext = null;
        await linkTaskToShahid(tctx.taskId, inserted.id);
      }
      if(programSessionContext){
        const ctx = programSessionContext;
        programSessionContext = null;
        /* أضفه فورًا لقائمة myRecords المحمَّلة بالذاكرة — لو تركناها كما هي،
           showProgramDetail لا يُعيد تحميلها إلا لو كانت فارغة، فيفشل زر
           "عرض الشاهد" بحثه عن هذا الشاهد المُنشأ للتو (myRecords.find) رغم
           نجاح الحفظ فعليًا بقاعدة البيانات. */
        myRecords.unshift(inserted);
        await markProgramSessionDone(ctx.programId, ctx.sessionNo, inserted.id, undefined, ctx.sectionId);
        setTimeout(() => { showProgramDetail(ctx.programId); }, 900);
      } else {
        setTimeout(() => { showList(); }, 900);
      }
    }
  } catch(err){
    /* لا نعيد تفعيل الزر إلا هنا (عند الفشل) — عند النجاح نتركه معطَّلاً
       عمدًا حتى ينتقل المستخدم فعليًا للشاشة التالية (بعد 700-900ms أعلاه):
       لو أعدنا تفعيله فورًا كما كان سابقًا، تبقى نافذة زمنية قصيرة والنموذج
       لا يزال ظاهرًا بنفس بياناته — نقرة "حفظ" ثانية خلالها (خصوصًا لو تأخر
       الانتقال أو لم يلاحظ المستخدم رسالة النجاح) تُنشئ شاهدًا مكررًا. */
    if(newPaths.length) sb.storage.from('shawahid-photos').remove(newPaths.splice(0)).catch(() => {});
    saveBtn.disabled = false;
    showSaveMsg('حدث خطأ أثناء الحفظ: ' + err.message, 'error');
    showToast('حدث خطأ أثناء الحفظ', 'error');
  }
}

/* ============ حذف شاهد محفوظ ============ */
/* afterDelete اختياري: يُستدعى فورًا بعد نجاح الحذف وتفريغ ربط البرنامج
   (لو وُجد) — يُستخدم من شاشة "برامجي" (deleteProgramSessionShahid) لإعادة
   رسم تفاصيل البرنامج مباشرة بدل انتظار انتهاء مهلة التراجع كاملة. */
/* معرّفات الخطط والمهام والمتابعات المربوطة بشاهد (null = لا شيء أو تعذّرت القراءة — غير حرج) */
async function readShahidSourceLinks(shahidId, uid){
  try{
    const [pl, tk, fu] = await Promise.all([
      sb.from('lesson_plans').select('id').eq('user_id', uid).eq('shahid_id', shahidId),
      sb.from('classroom_tasks').select('id').eq('teacher_id', uid).eq('shahid_id', shahidId),
      sb.from('classroom_followups').select('id').eq('teacher_id', uid).eq('shahid_id', shahidId)
    ]);
    const ids = r => (!r || r.error) ? [] : (r.data || []).map(x => x.id);
    const out = { planIds: ids(pl), taskIds: ids(tk), followupIds: ids(fu) };
    return (out.planIds.length || out.taskIds.length || out.followupIds.length) ? out : null;
  } catch(e){ return null; }
}

async function deleteRecord(id, afterDelete){
  return trashRunOnce('shahid:' + id, async () => {
    const rec = myRecords.find(r => String(r.id) === String(id));
    if(!rec || !currentUser) return;

    const ok = await showConfirm('حذف هذا الشاهد؟ يبقى في «المحذوفات» ' + TRASH_DAYS + ' يومًا فتستطيع استرجاعه (مع صوره).');
    if(!ok) return;
    const uid = currentUser.id;

    /* لو يوثّق حصة من برنامج: نلتقط تاريخ توثيقها الأصلي قبل التفريغ لنعيد ربطها بنفس
       التاريخ عند الاسترجاع (لا تاريخ اليوم) */
    let meta = {};
    if(rec.program_id && rec.program_session_no != null){
      let prev = null;
      try{ prev = await readProgramSessionLink(rec.program_id, rec.program_session_no, rec.program_section_id); } catch(e){ /* غير حرج */ }
      meta = { shahidId: rec.id, programSession: { programId: rec.program_id, sessionNo: rec.program_session_no, sectionId: rec.program_section_id || null, doneDate: (prev && prev.done_date) || null } };
    }
    /* الأعمال المرتبطة به (خطة/مهمة/متابعة): الحذف يفرّغ ربطها بالقاعدة (on delete set null)،
       فنلتقطها لنعيد ربطها عند الاسترجاع — وإلا يعود العمل «ينتظر التوثيق» فيُوثَّق ثانيةً */
    const links = await readShahidSourceLinks(id, uid);
    if(links){ meta.shahidId = rec.id; meta.sourceLinks = links; }

    /* لا حذف قبل نجاح حفظ اللقطة (السجل + صوره) بسلة المحذوفات */
    const prot = await trashProtect(() => trashCaptureShahid(id, uid, meta));
    if(!prot) return;

    /* الحذف الفعلي فوري (لا حذف مؤجَّل يعتمد على بقاء الصفحة). التراجع = استرجاع من السلة */
    try{
      const { error } = await sb.from('shawahid').delete().eq('id', id).eq('user_id', uid);
      if(error) throw error;
    } catch(err){
      await trashDiscard(prot.id);
      showToast('تعذّر حذف الشاهد: ' + err.message, 'error');
      return;
    }

    /* لو كان يوثّق حصة من برنامج، نفرّغ ربطها بالبرنامج (تعود "لم تُوثَّق بعد") وإلا
       تبقى عالقة على شاهد غير موجود. best-effort: الحذف نفسه منجَز أعلاه. */
    if(rec.program_id && rec.program_session_no != null){
      try{ await clearProgramSessionLink(rec.program_id, rec.program_session_no, rec.program_section_id); } catch(e){ /* غير حرج */ }
    }
    /* خطة كان هذا شاهدها: تعود «مخطّطة» (فرّغت القاعدة ربطها) فتظهر بـ«أعمال تنتظر التوثيق» —
       لا تبقى «منفّذة» بلا شاهد. الاسترجاع من السلة يعيدها «منفّذة» بربطها (trashRelinkShahidSources) */
    if(links && links.planIds.length){
      try{
        await sb.from('lesson_plans').update({ status: 'planned', updated_at: new Date().toISOString() })
          .eq('user_id', uid).in('id', links.planIds).eq('status', 'done').is('shahid_id', null);
      } catch(e){ /* غير حرج */ }
    }

    const originalIndex = myRecords.findIndex(r => String(r.id) === String(id));
    if(originalIndex > -1) myRecords.splice(originalIndex, 1);
    if(editingId === id){ startNewShahid(); }
    filterMyShawahid();
    if(afterDelete){ try{ afterDelete(); } catch(e){ /* غير حرج */ } }

    if(!prot.id){
      /* prot.gone: السجل محذوف أصلًا (من جهاز آخر) فصوره في سلة ذلك الحذف — لا نمسحها.
         وإلا (تعذّرت السلة وأكّد المعلم): حذف نهائي، نمسح الصور فورًا كما كان */
      if(!prot.gone) await trashRemovePhotos(trashPhotoPaths(rec.photo_urls));
      showToast('تم حذف الشاهد', 'ok');
      return;
    }
    /* الصور تبقى بالتخزين حتى انتهاء مدة السلة أو «حذف نهائي» */
    trashOfferUndo('تم حذف الشاهد', prot.id, async () => {
      await loadMyShawahid();
      filterMyShawahid();
      if(afterDelete){ try{ afterDelete(); } catch(e){ /* غير حرج */ } }
    });
  });
}

/* ============ التعديل على شاهد محفوظ ============ */
function editRecord(id){
  const rec = myRecords.find(r => String(r.id) === String(id));
  if(!rec) return;

  editingId = rec.id;
  /* لو كان فيه سياق "توثيق حصة برنامج" معلَّق من قبل (مثلًا المستخدم فتح
     "توثيق هذه الحصة" ثم غادر النموذج دون حفظ وفتح شاهدًا آخر للتعديل)،
     يجب إلغاؤه هنا — وإلا سيُنسب هذا الشاهد المختلف تمامًا لتلك الحصة عن
     طريق الخطأ عند الحفظ (انظر saveShahid). */
  programSessionContext = null;
  followupShahidContext = null; /* نفس السبب: لا يُربط شاهد آخر بمتابعة بالخطأ */
  planShahidContext = null;
  taskShahidContext = null;
  document.getElementById('planBtn').style.display = 'none'; /* تعديل شاهد قائم لا يُحفظ كخطة */
  document.getElementById('saveBtn').textContent = 'تحديث الشاهد';
  document.getElementById('cancelEditBtn').style.display = 'inline-block';

  document.getElementById('mSchool').value = rec.school || '';
  document.getElementById('mSubject').value = rec.subject || '';
  document.getElementById('mTeacher').value = rec.teacher_name || '';
  document.getElementById('mClass').value = rec.class_name || '';
  document.getElementById('mDate').value = rec.lesson_date || '';
  document.getElementById('mLesson').value = rec.lesson_title || '';

  elementSelect.value = rec.element_key || '';
  updateExample();
  document.getElementById('goalPicker').value = rec.goal_id || '';

  descBox.value = rec.description || '';
  goalBox.value = rec.goal || '';
  quantBox.value = rec.quant_impact || '';
  qualBox.value = rec.qual_impact || '';
  reflectionBox.value = rec.reflection || '';

  stepsList.innerHTML = '';
  const steps = (rec.steps && rec.steps.length) ? rec.steps : [''];
  steps.forEach((s, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="num">${i+1}</span><textarea rows="1" maxlength="500" placeholder="اكتب الخطوة..."></textarea><button class="remove-step" title="حذف الخطوة" onclick="removeStep(this)">×</button>`;
    li.querySelector('textarea').value = s;
    stepsList.appendChild(li);
  });

  grid.innerHTML = '';
  selectedPhotoFiles.length = 0;
  (rec.photo_urls || []).forEach(url => grid.appendChild(makeExistingSlot(url)));

  showSaveMsg('', '');
  document.getElementById('saveMsg').className = 'save-msg';
  showForm();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ============ نسخ شاهد كنقطة بداية لشاهد جديد ============ */
/* ============ بدء شاهد جديد (إلغاء وضع التعديل) ============ */
/* ============ إلغاء النموذج والخروج بدون حفظ ============ */
async function cancelForm(){
  const draft = collectFormDraft();
  const hasContent = !isDraftEmpty(draft);

  if(hasContent){
    const ok = await showConfirm('سيتم إلغاء ما كتبته دون حفظه. هل أنت متأكد؟');
    if(!ok) return;
  }

  editingId = null;
  formDirty = false;
  clearDraft();

  document.getElementById('saveBtn').textContent = 'حفظ الشاهد';
  document.getElementById('cancelEditBtn').style.display = 'none';

  elementSelect.value = '';
  updateExample();

  descBox.value = '';
  goalBox.value = '';
  quantBox.value = '';
  qualBox.value = '';
  reflectionBox.value = '';
  document.getElementById('mClass').value = '';
  document.getElementById('mDate').value = '';
  document.getElementById('mLesson').value = '';

  stepsList.innerHTML = '<li><span class="num">1</span><textarea rows="1" maxlength="500" placeholder="اكتب الخطوة الأولى..."></textarea><button class="remove-step" title="حذف الخطوة" onclick="removeStep(this)">×</button></li>';

  grid.innerHTML = '';
  selectedPhotoFiles.length = 0;

  document.getElementById('saveMsg').className = 'save-msg';
  document.getElementById('saveMsg').textContent = '';
  document.getElementById('draftIndicator').textContent = '';

  showList();
}

function startNewShahid(){
  editingId = null;
  formDirty = false;
  programSessionContext = null;
  followupShahidContext = null;
  planShahidContext = null;
  taskShahidContext = null;
  if(typeof inboxRefContext !== 'undefined') inboxRefContext = null;
  clearDraft();
  document.getElementById('planBtn').style.display = '';
  document.getElementById('saveBtn').textContent = 'حفظ الشاهد';
  document.getElementById('cancelEditBtn').style.display = 'none';

  const meta = (currentUser && currentUser.user_metadata) || {};
  document.getElementById('mTeacher').value = meta.full_name || '';
  document.getElementById('mSchool').value = getProfileSchool();
  document.getElementById('mSubject').value = getProfileSubject();
  document.getElementById('mClass').value = getProfileClass();
  document.getElementById('mDate').value = '';
  document.getElementById('mLesson').value = '';

  elementSelect.value = '';
  updateExample();

  descBox.value = '';
  goalBox.value = '';
  quantBox.value = '';
  qualBox.value = '';
  reflectionBox.value = '';

  stepsList.innerHTML = '<li><span class="num">1</span><textarea rows="1" maxlength="500" placeholder="اكتب الخطوة الأولى..."></textarea><button class="remove-step" title="حذف الخطوة" onclick="removeStep(this)">×</button></li>';

  grid.innerHTML = '';
  selectedPhotoFiles.length = 0;

  document.getElementById('saveMsg').className = 'save-msg';
  document.getElementById('saveMsg').textContent = '';

  showForm();
}

/* فتح "شاهد جديد" مع تعبئة عنصر الأداء مسبقًا — يُستخدم من زر "+" داخل مجموعة عنصر معيّن في شواهدي */
function addShahidForElement(elementKey){
  startNewShahid();
  elementSelect.value = elementKey;
  updateExample();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* الانتقال من مجموعة شواهد عنصر معيّن إلى بطاقة نفس العنصر في خطتي (عكس goToShahidForElement) */
async function goToPlanForElement(elementKey){
  await showPlan();
  const elements = getElementsOrder();
  const idx = elements.findIndex(e => e.key === elementKey);
  if(idx > -1){
    const row = document.getElementById('planRow-' + idx);
    if(row){
      row.classList.remove('plan-collapsed');
      const chev = document.getElementById('planRowChev-' + idx);
      if(chev) chev.textContent = '▴';
      setTimeout(() => row.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    }
  }
}

/* ============ طباعة شاهد محفوظ بعينه ============ */
async function printCurrentForm(evt){
  const btn = evt ? evt.target.closest('button') : null;
  beginExportBusy(btn, 'جارٍ التجهيز...');
  try{
  await shahidWarmLogos();
  const opt = elementSelect.options[elementSelect.selectedIndex];
  const steps = Array.from(stepsList.querySelectorAll('textarea'))
    .map(t => t.value.trim())
    .filter(Boolean);
  const photoSrcs = Array.from(grid.querySelectorAll('.photo-slot img')).map(img => img.src);

  const draft = {
    teacher_name: document.getElementById('mTeacher').value.trim(),
    school: document.getElementById('mSchool').value.trim(),
    subject: document.getElementById('mSubject').value.trim(),
    class_name: document.getElementById('mClass').value.trim(),
    lesson_title: document.getElementById('mLesson').value.trim(),
    lesson_date: document.getElementById('mDate').value || '',
    element_key: opt.value,
    element_label: opt.value ? opt.textContent.trim() : '',
    description: descBox.value.trim(),
    goal: goalBox.value.trim(),
    steps: steps,
    quant_impact: quantBox.value.trim(),
    qual_impact: qualBox.value.trim(),
    reflection: reflectionBox.value.trim()
  };

  await printShahidRecord(draft, photoSrcs);
  } finally { endExportBusy(btn); }
}

async function printRecord(id, evt){
  const rec = myRecords.find(r => String(r.id) === String(id));
  if(!rec) return;
  const btn = evt ? evt.target.closest('button') : null;
  beginExportBusy(btn, 'جارٍ التجهيز...');
  try{
    await shahidWarmLogos();
    await printShahidRecord(rec, rec.photo_urls || []);
  } finally { endExportBusy(btn); }
}

/* ============ تحويل رابط صورة إلى Data URL (لتفادي مشاكل CORS داخل PDF) ============ */
async function toDataUrl(url){
  try{
    const res = await fetch(url);
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch(e){
    return null;
  }
}

/* ============ قالب الشاهد بهوية وزارة التعليم (صفحة A4 واحدة) ============
   قالب واحد (ق14 في REPORTS.md): استُبدل به «هوية شاهد» الكحلي/الذهبي و«الكلاسيكي» وحُذف اختيار التصميم.
   شعار الوزارة وخطها وألوانها كتقارير الدرجات؛ الأقسام الفارغة تُحذف. أنماط مضمَّنة بعرض 794px ثابت
   (يلتقطه التصدير كصورة ويُضبط على الصفحة في app-35). الشعاران يُحمَّلان مسبقًا بـshahidWarmLogos. */
const SH_FONT = "'Helvetica Neue W23 for SKY',Cairo,sans-serif";
const SH_LINE = '#d3dee6', SH_TINT = '#f4f8fb';
let shahidLogos = { moe: '', school: '' };

/* يُستدعى قبل بناء الشاهد: الخط والشعاران كـdata URL (الفشل لا يمنع الشاهد: خانة فارغة) */
async function shahidWarmLogos(){
  try{
    if(typeof srEnsureFonts === 'function') await srEnsureFonts();
    const moe = await gradeReportLogoData();
    let school = '';
    try{ school = await gradeReportSchoolLogoData(); } catch(e){}
    shahidLogos = { moe: moe || '', school: GRADE_REPORT_DATA_RE.test(school || '') ? school : '' };
  } catch(e){ /* بلا شعار */ }
}

function idSectionPdf(title, bodyHtml, extraStyle){
  return `<div style="${extraStyle || ''}">
    <div style="font-size:12.5px;font-weight:700;color:#15445a;margin-bottom:5px;display:flex;align-items:center;gap:7px;">
      <span style="width:4px;height:14px;background:#3d7eb9;border-radius:2px;display:inline-block;"></span>${escapeHtml(title)}
    </div>
    ${bodyHtml}
  </div>`;
}
function idBoxPdf(text){
  return `<div style="font-size:11.5px;line-height:1.8;background:${SH_TINT};border:1px solid ${SH_LINE};border-radius:4px;padding:8px 12px;">${escapeHtml(text).replace(/\r?\n/g, '<br>')}</div>`;
}
function idMetaPdf(label, value, flex){
  return `<div style="flex:${flex || 1};padding:7px 12px;border-left:1px solid ${SH_LINE};box-sizing:border-box;">
    <div style="font-size:9px;color:#51636d;margin-bottom:2px;">${escapeHtml(label)}</div>
    <div style="font-size:11.5px;font-weight:700;color:#15445a;">${escapeHtml(value || '—')}</div>
  </div>`;
}
/* التاريخ بصيغة واحدة لاتينية (2026-10-05) بكل مسارات الشاهد المطبوع؛ قبلها كان البديل toLocaleDateString('ar-SA') بأرقام هندية */
function shahidDateDisplay(rec){
  const v = rec && (rec.lesson_date || rec.created_at);
  if(!v) return '';
  if(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return isNaN(d) ? '' : d.toLocaleDateString('en-CA');
}
/* أعمدة شبكة الصور: صورة بعرض كامل · 2–4 بعمودين · 5–6 بثلاثة (الحدّ الأقصى 6) */
const shahidPhotoCols = n => n <= 1 ? 1 : (n <= 4 ? 2 : 3);
const SHAHID_FRAME_SCALES = [1, 0.85, 0.7, 0.58, 0.48]; /* درجات تصغير إطارات الصور قبل تصغير الصفحة كلها */

/* opts.frameScale: معامل تصغير ارتفاع إطارات الصور (يحدّده shahidFitPage بالقياس)؛ بدونه يُقدَّر من طول النص */
function buildPdfHtml(rec, photoDataUrls, opts){
  const dateDisplay = shahidDateDisplay(rec);
  const has = v => typeof v === 'string' && v.trim() !== '';
  const steps = (rec.steps || []).filter(has);

  /* الصور: حتى ٦ بمربعات تتناسب مع عددها ومع طول النص كي تبقى الصفحة واحدة */
  const imgItems = photoDataUrls.filter(u => typeof u === 'string' && (u.startsWith('data:image') || isImageUrl(u)));
  const docItems = (rec.photo_urls || []).filter(u => !isImageUrl(u));
  const shown = imgItems.slice(0, 6);
  const textLen = [rec.description, rec.goal, rec.quant_impact, rec.qual_impact, rec.reflection].concat(steps)
    .reduce((n, v) => n + (v ? String(v).length : 0), 0);
  const squeeze = opts && opts.frameScale ? opts.frameScale : (textLen > 1100 ? 0.7 : (textLen > 600 ? 0.85 : 1));
  const cols = shahidPhotoCols(shown.length);
  const rows = Math.ceil(shown.length / cols);
  const baseH = shown.length === 1 ? 240 : (rows === 1 ? 210 : (cols === 2 ? 128 : 100));
  const frameH = Math.round(baseH * squeeze);
  const frameW = cols === 1 ? '100%' : (cols === 2 ? 'calc(50% - 5px)' : 'calc(33.333% - 7px)');
  const frame = inner => `<div style="box-sizing:border-box;border:1px solid #3d7eb9;border-radius:4px;background:${SH_TINT};height:${frameH}px;padding:5px;width:${frameW};display:flex;align-items:center;justify-content:center;">${inner}</div>`;
  const framesHtml = shown.map(u => frame(`<img src="${escapeHtml(u)}" style="max-width:100%;max-height:100%;display:block;">`)).join('');
  const photosBody = shown.length
    ? `<div style="display:flex;flex-wrap:wrap;gap:10px;">${framesHtml}</div>`
    : ''; /* بلا صور: لا يُطبع «لا توجد صور مرفقة» (REPORTS.md ق31) — القسم يُحذف أو يحل محله «الدليل من بيانات التطبيق» */
  const photosNote = (imgItems.length > shown.length
      ? `<div style="font-size:10px;color:#51636d;margin-top:5px;">+ ${imgItems.length - shown.length} صور أخرى محفوظة في التطبيق</div>` : '')
    + (docItems.length
      ? `<div style="font-size:10.5px;color:#15445a;margin-top:5px;"><b>مستندات مرفقة:</b> ${docItems.map(u => escapeHtml(decodeURIComponent((u.split('/').pop() || 'ملف').split('?')[0]))).join(' • ')}</div>` : '');

  const stepsHtml = steps.map((st, i) => `
      <div style="display:flex;gap:7px;margin-bottom:4px;align-items:flex-start;font-size:11.5px;line-height:1.7;">
        <span style="flex:0 0 17px;height:17px;border-radius:50%;background:#15445a;color:#fff;font-size:9px;display:flex;align-items:center;justify-content:center;margin-top:2px;">${i+1}</span>
        <span style="flex:1;">${escapeHtml(st)}</span>
      </div>`).join('');
  const impactCells = [
    has(rec.quant_impact) ? `<div style="flex:1;"><div style="font-size:9.5px;color:#3d7eb9;font-weight:700;margin-bottom:3px;">مؤشر كمي</div>${idBoxPdf(rec.quant_impact)}</div>` : '',
    has(rec.qual_impact) ? `<div style="flex:1;"><div style="font-size:9.5px;color:#3d7eb9;font-weight:700;margin-bottom:3px;">ملاحظة نوعية</div>${idBoxPdf(rec.qual_impact)}</div>` : ''
  ].join('');

  const stamp = typeof shahidSourceStamp === 'function' ? shahidSourceStamp(rec) : '';
  const hasMedia = shown.length > 0 || docItems.length > 0;
  const sections = [
    has(rec.description) ? idSectionPdf('الوصف', idBoxPdf(rec.description)) : '',
    has(rec.goal) ? idSectionPdf('الهدف من هذا الإجراء', idBoxPdf(rec.goal)) : '',
    steps.length ? idSectionPdf('خطوات التنفيذ الفعلية', stepsHtml) : '',
    impactCells ? idSectionPdf('الأثر / النتيجة الملاحظة', `<div style="display:flex;gap:10px;">${impactCells}</div>`) : '',
    has(rec.reflection) ? idSectionPdf('تأمل المعلم', idBoxPdf(rec.reflection)) : '',
    hasMedia ? idSectionPdf('الشاهد المصوّر', photosBody + photosNote)
      : (stamp ? idSectionPdf('الدليل من بيانات التطبيق', idBoxPdf('هذا الشاهد مبني على عمل مسجّل في التطبيق: ' + stamp)) : '')
  ].filter(Boolean).map(h => `<div style="padding:0 30px;margin-top:13px;">${h}</div>`).join('');

  const moe = shahidLogos.moe ? `<img src="${escapeHtml(shahidLogos.moe)}" alt="" style="width:83px;display:block;">` : '';
  const sch = shahidLogos.school ? `<img src="${escapeHtml(shahidLogos.school)}" alt="" style="max-width:64px;max-height:64px;display:block;">` : '';
  const subline = [rec.school, rec.subject].filter(has).join(' — ');
  const metaExtra = (has(rec.ref_number) || has(dateDisplay))
    ? `<div style="display:flex;border-top:1px solid ${SH_LINE};">${idMetaPdf('الرقم المرجعي', rec.ref_number)}${idMetaPdf('التاريخ', dateDisplay)}</div>` : '';
  /* ختم المصدر (REPORTS.md ق29): الشاهد مبني على عمل مسجّل في التطبيق */
  /* بلا صور ومع مصدر: يظهر المصدر في قسم «الدليل من بيانات التطبيق» بدل صف البيانات (لا تكرار) */
  const sourceRow = stamp && hasMedia ? `<div style="display:flex;border-top:1px solid ${SH_LINE};">${idMetaPdf('مصدر الشاهد', stamp)}</div>` : '';

  return `
  <div dir="rtl" style="width:794px;background:#fff;font-family:${SH_FONT};color:#15445a;box-sizing:border-box;padding-top:22px;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
    <div style="position:relative;display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 30px;padding-bottom:9px;">
      <div style="width:83px;flex:none;">${moe}</div>
      <div style="flex:1;text-align:center;">
        ${subline ? `<div style="font-size:11px;color:#51636d;">${escapeHtml(subline)}</div>` : ''}
        <div style="font-size:22px;font-weight:700;color:#15445a;line-height:1.4;margin-top:2px;">شاهد الأداء الوظيفي</div>
      </div>
      <div style="width:83px;flex:none;display:flex;justify-content:flex-start;">${sch}</div>
      <div style="position:absolute;right:0;left:0;bottom:0;height:3px;border-radius:2px;background:linear-gradient(90deg,#3B83B7,#4CB176);"></div>
    </div>
    <div style="background:#15445a;margin:12px 30px 0;border-radius:4px;padding:9px 14px;display:flex;align-items:center;gap:10px;">
      <span style="font-size:11px;color:#cfe3f1;font-weight:700;">عنصر الأداء</span>
      <span style="font-size:14px;font-weight:700;color:#fff;">${escapeHtml(rec.element_label || '—')}</span>
    </div>
    <div style="margin:12px 30px 0;border:1px solid ${SH_LINE};border-radius:4px;overflow:hidden;">
      <div style="display:flex;border-bottom:1px solid ${SH_LINE};">
        ${idMetaPdf('المعلم', rec.teacher_name)}${idMetaPdf('المدرسة', rec.school)}${idMetaPdf('المادة', rec.subject)}
      </div>
      <div style="display:flex;">
        ${idMetaPdf('عنوان الدرس / الوحدة', rec.lesson_title, 2)}${idMetaPdf('الصف / الفصل', rec.class_name)}
      </div>
      ${metaExtra}${sourceRow}
    </div>
    ${sections}
    <div style="display:flex;gap:40px;margin:26px 30px 0;">
      <div style="flex:1;border-top:1px solid #15445a;padding-top:5px;font-size:10px;color:#51636d;">توقيع المعلم${has(rec.teacher_name) ? ' — ' + escapeHtml(rec.teacher_name) : ''}</div>
      <div style="flex:1;border-top:1px solid #15445a;padding-top:5px;font-size:10px;color:#51636d;">مدير المدرسة</div>
    </div>
    <div style="margin:16px 30px 0;height:5px;border-radius:3px;background:linear-gradient(90deg,#3B83B7,#4CB176);"></div>
    <div style="height:14px;"></div>
  </div>`;
}

/* صفحة الشاهد الواحدة بالقياس لا بالتخمين: تُقاس بعرض التصميم، فإن زادت عن A4 صُغّرت إطارات الصور درجةً درجة
   (حتى حدّ مقروء)، وما بقي زائدًا تُصغّره fit:'page' (printPages) كاملًا — فتبقى صفحة واحدة مهما زاد المحتوى */
async function shahidFitPage(rec, photoDataUrls){
  const maxH = (PRINT_PAGE_H - PRINT_PAGE_SLACK) / Math.min(1, PRINT_PAGE_W / PRINT_DESIGN_W);
  let html = '';
  for(const sc of SHAHID_FRAME_SCALES){
    html = buildPdfHtml(rec, photoDataUrls, { frameScale: sc });
    if(await printMeasureHeight(html, PRINT_DESIGN_W) <= maxH) break;
  }
  return { html, fit: 'page' };
}
/* طباعة شاهد واحد بنص حقيقي: صفحة واحدة مضبوطة (بلا قصّ الحافة ولا صفحة ثانية) */
async function printShahidRecord(rec, photoDataUrls){
  const page = await shahidFitPage(rec, photoDataUrls);
  await printPages([page], printFileTitle('شاهد'));
}

/* ============ توليد PDF للشاهد (لاستخدامه في المشاركة) ============ */
async function buildRecordPdfBlob(rec){
  await ensurePdfLibs();
  const area = document.getElementById('pdfRenderArea');

  let photoDataUrls = [];
  if(rec.photo_urls && rec.photo_urls.length){
    const results = await Promise.all(rec.photo_urls.filter(isImageUrl).map(toDataUrl));
    photoDataUrls = results.filter(Boolean);
  }

  await shahidWarmLogos();
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF('p', 'pt', 'a4');
  /* addPdfPage معرَّفة في app-08-admin.js (تُحمَّل قبل هذا الملف) — تضيف
     هامش صفحة حقيقي بدل لصق المحتوى بحافة الورقة تمامًا */
  await addPdfPage(pdf, area, (await shahidFitPage(rec, photoDataUrls)).html, { firstPage: true });
  return pdf.output('blob');
}

/* ============ طباعة كل الشواهد المحفوظة / حفظها PDF واحدًا بنص حقيقي (app-35) ============ */
async function exportAllShawahid(){
  if(!myRecords.length){
    showToast('لا توجد شواهد محفوظة للتصدير بعد.', 'error');
    return;
  }

  const btn = document.getElementById('exportAllBtn');
  beginExportBusy(btn, 'جارٍ التجهيز...');

  try{
    const elements = getElementsOrder();
    const orderIndex = {};
    elements.forEach((e, i) => orderIndex[e.key] = i);

    const sorted = [...myRecords].sort((a, b) => {
      const oa = orderIndex[a.element_key] ?? 999;
      const ob = orderIndex[b.element_key] ?? 999;
      if(oa !== ob) return oa - ob;
      return new Date(a.created_at) - new Date(b.created_at);
    });

    const pages = [];
    await shahidWarmLogos();
    for(let i = 0; i < sorted.length; i++){
      const rec = sorted[i];
      setExportBusyText(btn, `جارٍ التجهيز (${i + 1}/${sorted.length})...`);

      let photoDataUrls = [];
      if(rec.photo_urls && rec.photo_urls.length){
        const results = await Promise.all(rec.photo_urls.filter(isImageUrl).map(toDataUrl));
        photoDataUrls = results.filter(Boolean);
      }
      /* كل شاهد صفحة كاملة تُضبط على A4 (fit:'page') كما كان في التصدير القديم */
      pages.push(await shahidFitPage(rec, photoDataUrls));
    }

    await printPages(pages, printFileTitle('كل-الشواهد'));
    showToast(`جُهّز ${sorted.length} شاهدًا للطباعة`, 'ok');
  } catch(err){
    showToast('تعذّر التجهيز: ' + err.message, 'error');
  } finally {
    endExportBusy(btn);
  }
}

/* ============ إرسال شاهد كملف PDF عبر واتساب ============ */
async function shareWhatsApp(id, evt){
  const rec = myRecords.find(r => String(r.id) === String(id));
  if(!rec) return;

  const btn = evt ? evt.target.closest('button') : null;
  const originalText = btn ? btn.textContent : '';
  if(btn){ btn.disabled = true; btn.textContent = 'جارٍ التجهيز...'; }
  activeExportCount++;

  try{
    const blob = await buildRecordPdfBlob(rec);
    const elementSlugs = {
      'أداء الواجبات الوظيفية': 'job-duties',
      'التفاعل مع المجتمع المهني': 'professional-community',
      'التفاعل مع أولياء الأمور': 'parents',
      'التنويع في استراتيجيات التدريس': 'teaching-strategies',
      'تحسين نتائج المتعلمين': 'student-outcomes',
      'إعداد وتنفيذ خطة التعلم': 'lesson-plan',
      'توظيف تقنيات ووسائل التعلم المناسبة': 'tech-tools',
      'تهيئة البيئة التعليمية': 'learning-environment',
      'الإدارة الصفية': 'classroom-management',
      'تحليل نتائج المتعلمين وتشخيص مستوياتهم': 'results-analysis',
      'تنوع أساليب التقويم': 'assessment'
    };
    const slug = elementSlugs[rec.element_key] || 'shahid';
    const dateStr = new Date().toISOString().slice(0, 10);
    const fileName = `Shahid-${slug}-${dateStr}.pdf`;
    const file = new File([blob], fileName, { type: 'application/pdf' });

    if(navigator.canShare && navigator.canShare({ files: [file] })){
      await navigator.share({
        files: [file],
        title: 'شاهد الأداء الوظيفي',
        text: `شاهد أداء: ${rec.element_label || ''}`
      });
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);

      showToast('تم تنزيل ملف PDF — افتح واتساب وأرفقه يدويًا من الملفات المُنزّلة.', 'ok');
      window.open('https://wa.me/', '_blank');
    }
  } catch(err){
    if(err.name !== 'AbortError'){
      showToast('تعذّر تجهيز الملف: ' + err.message, 'error');
    }
  } finally {
    activeExportCount = Math.max(0, activeExportCount - 1);
    if(btn){ btn.disabled = false; btn.textContent = originalText; }
  }
}

/* ============ حذف شاهد محفوظ ============ */