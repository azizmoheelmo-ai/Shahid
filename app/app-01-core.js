/* ============ إعداد Supabase ============ */
const SUPABASE_URL = "https://urpsznuywezkqxhnwkyo.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_YsdvYhGJq9UUCiFaB4JPvQ_iZj5JSsF";

/* بيئة تجريبية (staging): نفس مشروع Supabase بالضبط (نفس URL/المفتاح — علنيان
   أصلًا، لا سرّ بمشاركتهما)، لكن schema منفصلة تمامًا ("staging" بدل
   "public") — بلا أي تكلفة مشروع إضافي (راجع buildSchemaSql بـ
   app-07-backup-export.js لتوليدها). الاختيار بالـhostname حصرًا، بقائمة
   "سماح" (allow-list) لنطاقات الإنتاج المعروفة فقط — أي نطاق آخر (بما فيها
   localhost أو أي معاينة Vercel أخرى لم تُدرَج بعد) يقع افتراضيًا على
   staging لا public، عمدًا: الخطأ الآمن هنا هو "اعتقاد خاطئ أننا بالإنتاج
   فنكتب لـstaging"، لا العكس (كتابة بيانات اختبار بالخطأ على قاعدة حقيقية
   فيها معلمون وطلاب حقيقيون). حدِّث هذه القائمة فقط لو أُضيف نطاق إنتاج جديد
   فعليًا (مثل دومين مخصص) — لا توسّعها بلا داعٍ. */
const PRODUCTION_HOSTNAMES = [
  'shahid-classroom.vercel.app',
  'shahid-classroom-shahid-3eaf.vercel.app',
  'shahid-classroom-git-main-shahid-3eaf.vercel.app'
];
const IS_PRODUCTION_HOST = typeof location !== 'undefined' && PRODUCTION_HOSTNAMES.includes(location.hostname);
/* تطبيق أندرويد فقط (android-app/android-shim.js): الجلسة تُحفظ في ذاكرة أندرويد فورًا، لا في localStorage وحده
   الذي قد يضيع آخر ما كُتب فيه إن أُغلق التطبيق — فكان يطلب الدخول كل مرة. في المتصفح: undefined = كما كان تمامًا. */
const SB_APP_AUTH_STORAGE = (typeof window !== 'undefined' && window.__shAuthStorage) || undefined;
function sbClientOptions(isProduction, appStorage){
  const o = {};
  if(!isProduction) o.db = { schema: 'staging' };
  if(appStorage) o.auth = { storage: appStorage };
  return Object.keys(o).length ? o : undefined; /* الموقع بالإنتاج: undefined كما كان تمامًا */
}
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, sbClientOptions(IS_PRODUCTION_HOST, SB_APP_AUTH_STORAGE));

/* ============ تحميل كسول للمكتبات الثقيلة (تُحمّل فقط وقت الحاجة الفعلية) ============ */
const _loadedScripts = {};
function loadScriptOnce(src){
  if(_loadedScripts[src]) return _loadedScripts[src];
  _loadedScripts[src] = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => { delete _loadedScripts[src]; reject(new Error('تعذّر تحميل مكتبة مطلوبة')); };
    document.head.appendChild(s);
  });
  return _loadedScripts[src];
}

/* ============ طباعة موحّدة (تُستخدم لكل زر "طباعة" بالتطبيق) ============ */
/* تضيف class="printing-record" على body (تُظهر #printArea فقط أثناء الطباعة عبر CSS داخل @media print)،
   ثم تستدعي window.print(). التنظيف (إزالة الكلاس + تفريغ #printArea + إعادة عنوان الصفحة) يُؤجَّل عمدًا
   PRINT_KEEP_MS ولا يُربط بحدث 'afterprint' ولا بمهلة قصيرة: معاينة الطباعة على الجوال (وعند تغيير ورق/مقياس
   المعاينة) تُعيد توليد الصفحة من الوثيقة الحيّة بعد أن يُطلَق afterprint أحيانًا؛ فإن كانت #printArea فُرّغت
   حينها خرجت شاشة التطبيق نفسها بدل التقرير (حادثة حقيقية: PDF بشريط التطبيق ورأس/ذيل المتصفح الافتراضيين).
   الكلاس وحتى #printArea لا يؤثران على الشاشة (قواعدهما داخل @media print و#printArea مخفيّة)، فبقاؤهما آمن.
   طباعة جديدة تنفّذ التنظيف المعلَّق فورًا قبل أن تضع محتواها. */
const PRINT_KEEP_MS = 300000;
let printKeepTimer = null, printKeepCleanup = null;
function printCleanupNow(){
  if(printKeepTimer !== null){ clearTimeout(printKeepTimer); printKeepTimer = null; }
  const fn = printKeepCleanup; printKeepCleanup = null;
  document.body.classList.remove('printing-record');
  if(fn){ try{ fn(); } catch(e){ /* لا يمنع الطباعة التالية */ } }
}
function printNow(cleanup){
  document.body.classList.add('printing-record');
  if(printKeepTimer !== null) clearTimeout(printKeepTimer);
  if(cleanup) printKeepCleanup = cleanup;
  printKeepTimer = setTimeout(printCleanupNow, PRINT_KEEP_MS);
  window.print();
}
async function ensureZipLib(){
  await loadScriptOnce('vendor/jszip.min.js');
}
async function ensureXlsxLib(){
  await loadScriptOnce('vendor/xlsx.full.min.js');
}
async function ensureQrLib(){
  await loadScriptOnce('vendor/qrcode.js');
}
async function ensurePdfLibs(){
  await loadScriptOnce('vendor/html2canvas.min.js');
  await loadScriptOnce('vendor/jspdf.umd.min.js');
  /* الخطوط العربية (Cairo/Amiri) تُحمَّل من Google Fonts — لو صادف أن مستخدمًا
     صدّر PDF قبل ما يكتمل تحميلها (اتصال بطيء، أو خلال أول ثانية من فتح
     الصفحة)، يلتقط html2canvas خطًا بديلًا بدل الخط الفعلي. ننتظر اكتمال كل
     الخطوط هنا مرة واحدة، بدل تكرار الانتظار بكل دالة تصدير على حدة. */
  if(document.fonts && document.fonts.ready){
    try{ await document.fonts.ready; } catch(e){ /* تجاهل — لا يمنع التصدير */ }
  }
}

/* ============ التنبيهات المنبثقة (Toast) ============ */
/* أداة عامة لتأخير تنفيذ دالة حتى يتوقف المستخدم عن الكتابة لفترة قصيرة —
   تقلل عمليات إعادة العرض/الاستعلام غير الضرورية أثناء الكتابة السريعة
   بحقول البحث. */
function debounce(fn, delay){
  let timer = null;
  return function(...args){
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

/* يجلب كل صفوف استعلام عبر صفحات متتالية (range) بدل الاعتماد على استعلام
   واحد بحد أقصى — Supabase/PostgREST يحدّ عدد الصفوف بالاستعلام الواحد
   افتراضيًا (1000 صف)، فأي جدول يكبر مع الوقت (كل شواهد كل المعلمين مثلاً)
   قد يفقد بيانات بصمت دون هذه الدالة. `queryFactory(from, to)` يجب أن يبني
   ويُرجع استعلامًا جديدًا في كل مرة (لا يعاد استخدام نفس الكائن). */
async function fetchAllRows(queryFactory, pageSize = 1000){
  let all = [];
  let from = 0;
  while(true){
    const { data, error } = await queryFactory(from, from + pageSize - 1);
    if(error) return { data: null, error };
    all = all.concat(data || []);
    if(!data || data.length < pageSize) break;
    from += pageSize;
  }
  return { data: all, error: null };
}

/* نسخ مؤخّرة (debounced) من دوال البحث الفوري — تُستدعى من oninput بحقول
   البحث بدل الدالة الأصلية مباشرة، لتقليل إعادة العرض/الاستعلام أثناء
   الكتابة السريعة. الأسماء الأصلية تبقى كما هي (تُستخدم أيضًا بأماكن أخرى
   مثل onfocus حيث نريد استجابة فورية بلا تأخير). */
const debouncedRenderAcStudentResults = debounce(() => renderAcStudentResults(), 250);
const debouncedRenderAcCases = debounce(() => renderAcCases(), 250);
const debouncedRenderCrmIncidentStudentResults = debounce(() => renderCrmIncidentStudentResults(), 250);
const debouncedRenderCrmRecentIncidents = debounce(() => renderCrmRecentIncidents(), 250);
const debouncedRenderCrmStudentsList = debounce(() => renderCrmStudentsList(), 250);
const debouncedFilterMyShawahid = debounce(() => filterMyShawahid(), 250);

function showToast(msg, type){
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast' + (type ? ' ' + type : '');
  el.textContent = msg;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, 3200);
}

/* توست بزر "تراجع" — تُستخدم قبل تنفيذ إجراء حساس (كالحذف) بدل تنفيذه فورًا:
   الاستدعاء يُعيد Promise<boolean> يتحلّل بعد `delaySeconds` — true إذا لم
   يتراجع المستخدم (نفّذ الإجراء الفعلي)، أو false فور الضغط على "تراجع"
   (ألغِ الإجراء). لا تنفّذ أي عملية غير قابلة للتراجع بنفسك — فقط انتظر
   النتيجة قبل تنفيذها. */
function showUndoToast(msg, delaySeconds){
  return new Promise((resolve) => {
    const container = document.getElementById('toastContainer');
    if(!container){
      /* حالة دفاعية: لو تعذّر إيجاد حاوية التنبيهات لأي سبب، لا نُعلّق
         الاستدعاء الأصلي إلى الأبد — نعتبر الأمر كأن المهلة انتهت بلا تراجع */
      console.error('showUndoToast: #toastContainer not found');
      resolve(true);
      return;
    }
    const el = document.createElement('div');
    el.className = 'toast toast-undo';
    el.innerHTML = `<span>${escapeHtml(msg)}</span><button type="button" class="toast-undo-btn">تراجع</button>`;
    container.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));

    let settled = false;
    const finish = (undone) => {
      if(settled) return;
      settled = true;
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
      resolve(!undone);
    };

    const timer = setTimeout(() => finish(false), delaySeconds * 1000);
    const btn = el.querySelector('.toast-undo-btn');
    if(btn){
      btn.addEventListener('click', () => {
        clearTimeout(timer);
        finish(true);
      });
    }
  });
}

/* ============ نافذة تأكيد مخصصة (بديل confirm الافتراضي) ============ */
function showConfirm(message){
  return new Promise((resolve) => {
    const overlay = document.getElementById('confirmModal');
    document.getElementById('confirmMsg').textContent = message;
    overlay.style.display = 'flex';

    const okBtn = document.getElementById('confirmOkBtn');
    const cancelBtn = document.getElementById('confirmCancelBtn');
    /* الإطار نفسه تستعمله showInfoModal (تخفي «موافق» وتسمّي الإلغاء «إغلاق»): تأكيد يُفتح فوقها يجب أن يعرض زرّيه دائمًا */
    okBtn.style.display = '';
    cancelBtn.style.display = '';
    cancelBtn.textContent = 'إلغاء';

    function cleanup(result){
      overlay.style.display = 'none';
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      resolve(result);
    }
    function onOk(){ cleanup(true); }
    function onCancel(){ cleanup(false); }

    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
  });
}

let currentUser = null;
let editingId = null;
let formDirty = false;  // هل يوجد تعديلات غير محفوظة في نموذج الشاهد؟
let programSessionContext = null; // { programId, sessionNo } لو الشاهد الحالي يوثّق حصة من برنامج نشاط طلابي
let planShahidContext = null; // { planId } لو الشاهد الحالي توثيق لخطة حصة نُفّذت
let followupShahidContext = null; // { followupIds } لو الشاهد الحالي مسودة من متابعة انتهت بتحسّن (إدارة الصف)
let taskShahidContext = null; // { taskId } لو الشاهد الحالي مسودة من مهمة أدائية (إدارة الصف)

/* العمل الواحد لا يُوثَّق بشاهدين (قرار المستخدم 2026-11-28) — رسالة المنع موحّدة بكل المسارات */
const SHAHID_DUP_MSG = 'هذا العمل موثّق بشاهد من قبل، والعمل الواحد لا يُوثَّق مرتين حتى لا يُحسب لك مكررًا عند المقيّم. لتعديله افتح شاهده من «شواهدي»، أو احذفه أولًا إن أردت توثيقه من جديد.';

/* مرجع العمل الذي يوثّقه النموذج (نفس مفاتيح «أعمال تنتظر التوثيق»): الفهرس الفريد (user_id, source_ref)
   يرفض شاهدًا ثانيًا للعمل نفسه من أي شاشة أو جهاز. null = شاهد عادي بلا عمل */
function shahidContextSourceRef(){
  let ref = null;
  if(programSessionContext) ref = `program:${programSessionContext.programId}:${programSessionContext.sessionNo}:${programSessionContext.sectionId || '-'}`;
  else if(planShahidContext) ref = 'plan:' + planShahidContext.planId;
  else if(taskShahidContext) ref = 'task:' + taskShahidContext.taskId;
  else if(followupShahidContext) ref = 'followup:' + (followupShahidContext.groupId || (followupShahidContext.followupIds || [])[0]);
  return ref && /^[a-z_]{2,20}:[A-Za-z0-9:-]{1,100}$/.test(ref) ? ref : null;
}

/* ============ حالة "جاري تصدير/طباعة" موحّدة لكل أزرار الطباعة والتصدير ============ */
/* عدّاد لا قيمة منطقية — نظريًا قد تكون أكثر من عملية شغّالة معًا. تُستخدم
   لإبقاء الزر المضغوط معطّلاً وبنص "جارٍ التجهيز..." طوال مدة العملية
   الفعلية (بدل توست يختفي تلقائيًا بعد ثوانٍ بغضّ النظر عن طول العمل
   الحقيقي خلفه — مزعج خصوصًا لملفات كبيرة فيها صور كثيرة)، ولتحذير
   المستخدم لو حاول مغادرة الصفحة قبل اكتمال التصدير (نفس فكرة تحذير
   formDirty أدناه، تحسبًا لضياع وقت التجهيز لو أعاد تحميل الصفحة بالخطأ). */
let activeExportCount = 0;

/* بعض الأزرار (مثل "home-btn" ببطاقات الرئيسية) تحتوي عناصر <span> فرعية
   للعنوان والوصف (.hb-title/.hb-sub) — استبدال textContent الزر كاملًا بها
   يُسطِّح هذا التركيب ولا يُعاد بناؤه صحيحًا عند "الاستعادة". فنحدّث نص
   العنصر الفرعي .hb-sub لو وُجد (يبقى العنوان كما هو، فقط الوصف يتحوّل
   لرسالة التقدّم)، وإلا الزر نفسه لو كان نصًا مسطّحًا عاديًا. */
function exportBusyTextTarget(btn){
  return btn ? (btn.querySelector('.hb-sub') || btn) : null;
}

/* busyText اختياري — التعطيل (disabled) وحده كافٍ لو لم يُطلب نص محدّد
   (مثلًا لو للزر أصلًا مؤشر تقدّم منفصل بجانبه). */
function beginExportBusy(btn, busyText){
  activeExportCount++;
  if(btn){
    btn.disabled = true;
    if(busyText !== undefined) setExportBusyText(btn, busyText);
  }
}

/* تحديث نص "جارٍ التجهيز..." أثناء العملية (مثلًا "جارٍ التجهيز (٣/١٠)...")
   — يُستدعى بين beginExportBusy وendExportBusy لنفس الزر. */
function setExportBusyText(btn, text){
  const target = exportBusyTextTarget(btn);
  if(!target) return;
  if(target.dataset.origText === undefined) target.dataset.origText = target.textContent;
  target.textContent = text;
}

function endExportBusy(btn){
  activeExportCount = Math.max(0, activeExportCount - 1);
  if(btn){
    btn.disabled = false;
    const target = exportBusyTextTarget(btn);
    if(target && target.dataset.origText !== undefined){
      target.textContent = target.dataset.origText;
      delete target.dataset.origText;
    }
  }
}

/* صياغة العدد مع المعدود حسب قواعد العربية: 1 مفرد، 2 مثنى، 3-10 جمع،
   11 فأكثر مفرد منصوب ("3 مهام" لكن "11 مهمة"). دالة صرفة. few/many قوالب
   يُستبدل فيها {n} بالعدد. */
function arabicCountPhrase(n, forms){
  if(n === 1) return forms.one;
  if(n === 2) return forms.two;
  const tpl = (n >= 3 && n <= 10) ? forms.few : forms.many;
  return tpl.replace('{n}', String(n));
}

/* تاريخ داخل نص الشاهد: «24/11/2026». صيغة 2026-11-24 تنقلب وتنكسر بين السطرين وسط النص
   العربي (والشاهد يصل للمقيّم وملف PDF)؛ الأرقام بالشرطة المائلة تبقى كتلة واحدة صحيحة الاتجاه */
/* والهجري تلقائيًا بجانبه (قرار المستخدم 2026-11-28): «24/11/2026م (14/6/1448هـ)». حرف «م» بعد الميلادي
   ضروري: بدونه تنقلب الأقواس وترتيب التاريخين وسط النص العربي (جُرّب).
   mode: 'paren' داخل قوسين قائمين («24/11/2026م — 14/6/1448هـ»)، 'short' الميلادي وحده (ختم المصدر القصير).
   بيئة بلا تقويم أم القرى (Intl) = الميلادي وحده بلا خطأ */
function shahidHijriText(iso){
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if(!m) return '';
  try{
    const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'numeric', year: 'numeric' })
      .formatToParts(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
    const get = t => (parts.find(p => p.type === t) || {}).value;
    const d = Number(get('day')), mo = Number(get('month')), y = Number(get('year'));
    return d && mo && y > 1300 ? d + '/' + mo + '/' + y + 'هـ' : '';
  } catch(e){ return ''; }
}
function shahidDateText(iso, mode){
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if(!m) return String(iso || '');
  const g = Number(m[3]) + '/' + Number(m[2]) + '/' + m[1];
  if(mode === 'short') return g;
  const h = shahidHijriText(iso);
  if(!h) return g;
  return mode === 'paren' ? g + 'م — ' + h : g + 'م (' + h + ')';
}

/* صيغ العدد والمعدود لنصوص الشواهد المولَّدة (arabicCountPhrase) */
const SHAHID_COUNT_FORMS = {
  replies: { one: 'ردّ واحد', two: 'ردّان', few: '{n} ردود', many: '{n} ردًا' },
  validReplies: { one: 'ردّ واحد صالح', two: 'ردّان صالحان', few: '{n} ردود صالحة', many: '{n} ردًا صالحًا' },
  links: { one: 'رابط واحد', two: 'رابطين', few: '{n} روابط', many: '{n} رابطًا' },
  personalLinks: { one: 'رابط شخصي واحد', two: 'رابطين شخصيين', few: '{n} روابط شخصية', many: '{n} رابطًا شخصيًا' },
  questions: { one: 'سؤال واحد', two: 'سؤالان', few: '{n} أسئلة', many: '{n} سؤالًا' },
  lessons: { one: 'حصة واحدة', two: 'حصتان', few: '{n} حصص', many: '{n} حصة' },
  days: { one: 'يوم واحد', two: 'يومين', few: '{n} أيام', many: '{n} يومًا' },
  schoolDays: { one: 'يوم دراسي واحد', two: 'يومين دراسيين', few: '{n} أيام دراسية', many: '{n} يومًا دراسيًا' },
  sections: { one: 'شعبة واحدة', two: 'شعبتين', few: '{n} شعب', many: '{n} شعبة' },
  criteria: { one: 'معيار واحد', two: 'معيارين', few: '{n} معايير', many: '{n} معيارًا' },
  participants: { one: 'مشارك واحد', two: 'مشاركَين', few: '{n} مشاركين', many: '{n} مشاركًا' }
};

/* تحذير المعلم قبل مغادرة الصفحة بتعديلات غير محفوظة، أو أثناء عملية طباعة/تصدير لم تكتمل بعد */
window.addEventListener('beforeunload', (e) => {
  const hasUnsavedForm = formDirty && document.getElementById('formView').style.display !== 'none';
  if(hasUnsavedForm || activeExportCount > 0){
    e.preventDefault();
    e.returnValue = '';
  }
});

/* مراقبة الاتصال بالإنترنت */
window.addEventListener('offline', () => {
  showToast('انقطع الاتصال بالإنترنت — عملك محفوظ محليًا، أعد المحاولة عند عودة الاتصال.', 'error');
});
window.addEventListener('online', () => {
  showToast('عاد الاتصال بالإنترنت ✓', 'ok');
});

/* تسجيل Service Worker: يخزّن شكل التطبيق الثابت (الصفحة والأيقونات) على
   جهاز المستخدم لفتح أسرع ولتجنّب صفحة فارغة/خطأ عند انقطاع الإنترنت —
   لا يخزّن أي بيانات من Supabase ولا يتدخل بأي طلب شبكة غير GET لنفس
   أصل الصفحة (راجع sw.js). Service Worker يعمل فقط على HTTPS حقيقي (أو
   localhost)، لذا يُتجاهل بصمت تمامًا لو فُتح الملف مباشرة (file://) —
   هذا متوقّع وليس خطأ. */
if('serviceWorker' in navigator && location.protocol.startsWith('http')){
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* فشل التسجيل لا يجب أن يوقف التطبيق — يستمر العمل بشكل طبيعي مع الإنترنت فقط */
    });
  });
}

/* تثبيت التطبيق على الجهاز (PWA): كروم/أندرويد/ويندوز يطلقون beforeinstallprompt
   فنحفظه ونُظهر زر التثبيت بقائمة الحساب. سفاري آيفون لا يدعم هذا الحدث، فيظهر
   الزر مع تعليمات "إضافة إلى الشاشة الرئيسية". يُخفى الزر كليًا إن كان التطبيق
   مثبّتًا ومفتوحًا كتطبيق (standalone). */
let deferredInstallPrompt = null;
function isStandaloneApp(){
  return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
}
function setInstallBtnVisible(show){
  const b = document.getElementById('installAppBtn');
  if(b) b.style.display = show ? '' : 'none';
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if(!isStandaloneApp()) setInstallBtnVisible(true);
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  setInstallBtnVisible(false);
  showToast('تم تثبيت التطبيق ✓', 'ok');
});
/* الزر ظاهر دائمًا ما لم يكن التطبيق مثبّتًا: حدث beforeinstallprompt لا يصل أبدًا في
   سفاري الماك وفايرفوكس، ولا يصل في كروم/إيدج الكمبيوتر فترةً بعد إغلاق عرض التثبيت مرة —
   فكان الزر يختفي ولا يعرف المعلم كيف يثبّت على الكمبيوتر رغم أن التطبيق قابل للتثبيت. */
document.addEventListener('DOMContentLoaded', () => {
  setInstallBtnVisible(!isStandaloneApp());
});
/* خطوات التثبيت اليدوي حسب المتصفح والجهاز (دالة صرفة للاختبار) */
function installHelpText(ua, touchPoints){
  ua = String(ua || '');
  const ios = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1); /* آيباد يتنكّر كماك */
  if(ios) return { title: 'التثبيت على الآيفون/الآيباد', steps: ['افتح الموقع من متصفح سفاري', 'اضغط زر المشاركة (المربع والسهم)', 'اختر «إضافة إلى الشاشة الرئيسية»'] };
  if(/Android/i.test(ua)) return { title: 'التثبيت على أندرويد', steps: ['اضغط قائمة المتصفح ⋮ أعلى الشاشة', 'اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية»'] };
  if(/Edg\//.test(ua)) return { title: 'التثبيت من متصفح Edge', steps: ['اضغط أيقونة التثبيت في شريط العنوان (يمين الرابط)', 'أو: القائمة ⋯ ← التطبيقات ← «تثبيت هذا الموقع كتطبيق»'] };
  if(/Firefox\//.test(ua)) return { title: 'متصفح Firefox لا يدعم التثبيت', steps: ['افتح الموقع نفسه من Google Chrome أو Microsoft Edge', 'ثم اضغط «تثبيت التطبيق على جهازك» من قائمة الحساب'] };
  if(/OPR\/|SamsungBrowser/.test(ua)) return { title: 'التثبيت', steps: ['افتح الموقع من Google Chrome أو Microsoft Edge لأسهل تثبيت', 'ثم اضغط «تثبيت التطبيق على جهازك» من قائمة الحساب'] };
  if(/Chrome\//.test(ua)) return { title: 'التثبيت من Google Chrome', steps: ['اضغط أيقونة التثبيت (شاشة صغيرة بسهم) في شريط العنوان يمين الرابط', 'أو: القائمة ⋮ ← «الإرسال والحفظ والمشاركة» ← «تثبيت الصفحة كتطبيق»'] };
  if(/Macintosh/.test(ua) && /Safari\//.test(ua)) return { title: 'التثبيت من سفاري على الماك', steps: ['من قائمة «ملف» أعلى الشاشة', 'اختر «إضافة إلى Dock» (يحتاج macOS Sonoma أو أحدث)', 'أو افتح الموقع من Google Chrome وثبّته من هناك'] };
  return { title: 'التثبيت', steps: ['افتح الموقع من Google Chrome أو Microsoft Edge', 'ثم اضغط «تثبيت التطبيق على جهازك» من قائمة الحساب'] };
}
async function installApp(){
  if(deferredInstallPrompt){
    const p = deferredInstallPrompt;
    deferredInstallPrompt = null;
    try{
      p.prompt();
      const choice = await p.userChoice;
      if(choice && choice.outcome === 'accepted') setInstallBtnVisible(false);
    }catch(e){ /* تجاهل — المتصفح يتعامل مع الرفض */ }
    return;
  }
  const h = installHelpText(navigator.userAgent, navigator.maxTouchPoints || 0);
  showInfoModal(`<div style="text-align:right;">
    <h3 style="margin:0 0 10px;font-size:15px;color:var(--navy);">📲 ${h.title}</h3>
    <ol style="margin:0;padding-right:20px;font-size:13px;line-height:2;">${h.steps.map(x => `<li>${x}</li>`).join('')}</ol>
    <p style="margin:10px 0 0;font-size:12px;color:var(--muted);line-height:1.8;">بعد التثبيت يفتح التطبيق في نافذة مستقلة ويتحدّث تلقائيًا.</p>
  </div>`);
}

/* ============================================
   (1) الحفظ التلقائي للمسودة محليًا
   يحمي عمل المعلم من: انقطاع النت، إغلاق الصفحة بالخطأ، نفاد بطارية الجوال
   ============================================ */
const DRAFT_KEY_PREFIX = 'shahid_draft_v1:';
let draftTimer = null;

/* مفتاح المسودة خاص بالمستخدم الحالي — كان قبل هذا الإصلاح مفتاحًا واحدًا
   مشتركًا لكل من يستخدم نفس المتصفح/الجهاز. هذا خطير تحديدًا لأن جهازًا
   مشتركًا بين أكثر من معلم (جهاز لوحي بغرفة المعلمين مثلاً) يعني: معلم
   يبدأ شاهدًا ولا يحفظه، يسجّل خروجه (أو يقفل التبويب فقط بدون تسجيل
   خروج)، ثم يسجّل معلم آخر دخوله على نفس الجهاز — فتُعرض عليه تلقائيًا
   (عبر offerDraftRestore التي تعمل بعد كل تسجيل دخول) استعادة مسودة
   المعلم الأول الخاصة (اسمه ومدرسته ووصف/تأمل شخصي)، وإن وافق قد تُحفظ
   لاحقًا باسم حساب المعلم الثاني. المفتاح الآن مربوط بمعرّف المستخدم فلا
   يظهر لأي حساب سوى مسودته هو. */
function draftKey(){
  return currentUser ? DRAFT_KEY_PREFIX + currentUser.id : null;
}

/* تنظيف لمرة واحدة لأي مسودة محفوظة بالمفتاح المشترك القديم (قبل هذا
   الإصلاح) — تُمسح بصمت دون عرضها على أي أحد، لأنه لا يمكن التأكد أنها
   تخص المستخدم الحالي فعلاً. */
function purgeLegacyUnscopedDraft(){
  try{ localStorage.removeItem('shahid_draft_v1'); } catch(e){}
}

/* معرّف من مسودة محفوظة محليًا: نص قصير بلا رموز غريبة (uuid أو رقم) */
function draftIdOk(v){
  return typeof v === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(v);
}

function collectFormDraft(){
  const stepsList = document.getElementById('stepsList');
  const elementSelect = document.getElementById('elementSelect');
  if(!stepsList || !elementSelect) return null;

  return {
    savedAt: Date.now(),
    editingId: editingId,
    /* لو كانت المسودة توثّق حصة من برنامج نشاط طلابي، لازم نحفظ هذا الربط
       ضمن المسودة نفسها — وإلا لو استُعيدت المسودة لاحقًا (بعد إغلاق التبويب
       مثلًا)، يُفقَد ربطها ببرنامجها رغم بقاء نص عنوانها يوحي بذلك، ويُحفظ
       كشاهد عادي منفصل بينما تبقى حصة البرنامج المقابلة "لم تُوثَّق بعد". */
    program_id: programSessionContext ? programSessionContext.programId : null,
    program_session_no: programSessionContext ? programSessionContext.sessionNo : null,
    /* شعبة الحصة (برنامج متعدد الشعب): بدونها تُعلَّم الحصة كلها موثّقة بدل شعبتها */
    program_section_id: programSessionContext ? (programSessionContext.sectionId || null) : null,
    /* ربط الشاهد الجديد بعمله (خطة/مهمة/متابعة): بدونه تُحفظ المسودة المستعادة شاهدًا بلا ربط
       فيبقى العمل «ينتظر التوثيق» ويُوثَّق مرة ثانية (مراجعة أعمال تنتظر التوثيق) */
    plan_ctx: planShahidContext ? { planId: planShahidContext.planId } : null,
    task_ctx: taskShahidContext ? { taskId: taskShahidContext.taskId } : null,
    followup_ctx: followupShahidContext ? { followupIds: (followupShahidContext.followupIds || []).slice(), groupId: followupShahidContext.groupId || null } : null,
    /* مرجع عمل من «أعمال تنتظر التوثيق» (app-51): يُحفظ مع المسودة كي لا يُفقد بعد إعادة تحميل الصفحة
       فيُحفظ الشاهد بلا مرجع ويُقترح العمل نفسه ثانية */
    inbox_ref: (typeof inboxRefContext !== 'undefined' && inboxRefContext) ? inboxRefContext : null,
    element_key: elementSelect.value,
    teacher: document.getElementById('mTeacher').value,
    school: document.getElementById('mSchool').value,
    subject: document.getElementById('mSubject').value,
    class_name: document.getElementById('mClass').value,
    lesson_date: document.getElementById('mDate').value,
    lesson_title: document.getElementById('mLesson').value,
    description: document.getElementById('descBox').value,
    goal: document.getElementById('goalBox').value,
    quant: document.getElementById('quantBox').value,
    qual: document.getElementById('qualBox').value,
    reflection: document.getElementById('reflectionBox').value,
    steps: Array.from(stepsList.querySelectorAll('textarea')).map(t => t.value),
    template_idx: (document.getElementById('templateSelect') || {}).value || ''
  };
}

function isDraftEmpty(d){
  if(!d) return true;
  const textFields = [d.description, d.goal, d.quant, d.qual, d.reflection, d.lesson_title];
  const hasText = textFields.some(v => v && v.trim());
  const hasSteps = (d.steps || []).some(s => s && s.trim());
  return !hasText && !hasSteps && !d.element_key;
}

function saveDraftNow(){
  try{
    const key = draftKey();
    if(!key) return;
    const draft = collectFormDraft();
    if(isDraftEmpty(draft)){ localStorage.removeItem(key); return; }
    localStorage.setItem(key, JSON.stringify(draft));
    const ind = document.getElementById('draftIndicator');
    if(ind){
      ind.textContent = 'حُفظت مسودة محليًا ✓';
      ind.style.opacity = '1';
      setTimeout(() => { ind.style.opacity = '0.45'; }, 1600);
    }
  } catch(e){ /* قد تكون الذاكرة ممتلئة — نتجاهل بهدوء */ }
}

function scheduleDraftSave(){
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraftNow, 900);
}

function clearDraft(){
  try{ const key = draftKey(); if(key) localStorage.removeItem(key); } catch(e){}
  const ind = document.getElementById('draftIndicator');
  if(ind) ind.textContent = '';
}

function getSavedDraft(){
  try{
    const key = draftKey();
    if(!key) return null;
    const raw = localStorage.getItem(key);
    if(!raw) return null;
    const d = JSON.parse(raw);
    return isDraftEmpty(d) ? null : d;
  } catch(e){ return null; }
}

function applyDraft(d){
  document.getElementById('mTeacher').value = d.teacher || '';
  document.getElementById('mSchool').value = d.school || '';
  document.getElementById('mSubject').value = d.subject || '';
  document.getElementById('mClass').value = d.class_name || '';
  document.getElementById('mDate').value = d.lesson_date || '';
  document.getElementById('mLesson').value = d.lesson_title || '';

  const elementSelect = document.getElementById('elementSelect');
  if(d.element_key){
    elementSelect.value = d.element_key;
    updateExample();
    /* نعيد ضبط القائمة على نفس النموذج الذي كان مختارًا، بصريًا فقط —
       بدون استدعاء applyTemplate() حتى لا يُستبدل المحتوى المستعاد بالفعل */
    const tplSelect = document.getElementById('templateSelect');
    if(tplSelect && d.template_idx){
      tplSelect.value = d.template_idx;
      applyTemplate._lastValue = d.template_idx;
    }
  }

  document.getElementById('descBox').value = d.description || '';
  document.getElementById('goalBox').value = d.goal || '';
  document.getElementById('quantBox').value = d.quant || '';
  document.getElementById('qualBox').value = d.qual || '';
  document.getElementById('reflectionBox').value = d.reflection || '';

  const stepsList = document.getElementById('stepsList');
  const steps = (d.steps && d.steps.length) ? d.steps : [''];
  stepsList.innerHTML = '';
  steps.forEach((s, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="num">${i+1}</span><textarea rows="1" maxlength="500" placeholder="اكتب الخطوة..."></textarea><button class="remove-step" title="حذف الخطوة" onclick="removeStep(this)">×</button>`;
    li.querySelector('textarea').value = s;
    stepsList.appendChild(li);
  });

  editingId = d.editingId || null;
  if(editingId){
    document.getElementById('saveBtn').textContent = 'تحديث الشاهد';
    document.getElementById('cancelEditBtn').style.display = 'inline-block';
  }
  /* استعادة ربط "توثيق حصة برنامج" إن كانت المسودة تحمله (انظر collectFormDraft) —
     وإلا يُحفظ عند الضغط على "حفظ" كشاهد عادي منفصل عن البرنامج بالخطأ */
  programSessionContext = (d.program_id && d.program_session_no != null)
    ? Object.assign({ programId: d.program_id, sessionNo: d.program_session_no },
      draftIdOk(d.program_section_id) ? { sectionId: d.program_section_id } : {})
    : null;
  /* سياق العمل (خطة/مهمة/متابعة) لشاهد جديد فقط — saveShahid لا يربط إلا عند الإدراج.
     القيم من التخزين المحلي: تُقبل معرّفات نصية فقط */
  const pc = !editingId && d.plan_ctx, tc = !editingId && d.task_ctx, fc = !editingId && d.followup_ctx;
  planShahidContext = pc && draftIdOk(pc.planId) ? { planId: pc.planId } : null;
  taskShahidContext = tc && draftIdOk(tc.taskId) ? { taskId: tc.taskId } : null;
  const fIds = fc && Array.isArray(fc.followupIds) ? fc.followupIds.filter(draftIdOk).slice(0, 200) : [];
  followupShahidContext = fIds.length ? Object.assign({ followupIds: fIds }, draftIdOk(fc.groupId) ? { groupId: fc.groupId } : {}) : null;
  if(typeof inboxRefContext !== 'undefined'){
    const r = d.inbox_ref;
    inboxRefContext = (!editingId && r && typeof r.sourceRef === 'string' && /^[a-z_]{2,20}:[A-Za-z0-9:-]{1,100}$/.test(r.sourceRef)
      && typeof SHAHID_SOURCE_LABELS !== 'undefined' && Object.prototype.hasOwnProperty.call(SHAHID_SOURCE_LABELS, r.sourceType)
      && (r.sourceRef.indexOf(r.sourceType === 'lesson_plan' ? 'plan:' : r.sourceType === 'program_session' ? 'program:' : r.sourceType + ':') === 0
        || (r.sourceType === 'test_analysis' && r.sourceRef.indexOf('improve:') === 0)))
      ? { sourceType: r.sourceType, sourceRef: r.sourceRef, sourceNote: String(r.sourceNote || '') } : null;
  }
  formDirty = true;
}

/* هل ما زال عمل النموذج (خطة/مهمة/متابعة/حصة برنامج) بلا شاهد؟ يُستدعى عند استعادة مسودة
   وقبل كل حفظ شاهد جديد (saveShahid). تصفية المعلم صراحةً (CLAUDE.md §1).
   تعذّر التحقق (شبكة) = نكمل، والفهرس الفريد على المرجع حارس ثانٍ */
async function draftWorkStillPending(){
  if(!currentUser) return true;
  const uid = currentUser.id;
  try{
    if(planShahidContext){
      const { data, error } = await sb.from('lesson_plans').select('status, shahid_id').eq('user_id', uid).eq('id', planShahidContext.planId).maybeSingle();
      if(!error && (!data || data.shahid_id)) return false;
    }
    if(taskShahidContext){
      const { data, error } = await sb.from('classroom_tasks').select('shahid_id').eq('teacher_id', uid).eq('id', taskShahidContext.taskId).maybeSingle();
      if(!error && (!data || data.shahid_id)) return false;
    }
    if(followupShahidContext){
      const { data, error } = await sb.from('classroom_followups').select('shahid_id').eq('teacher_id', uid).in('id', followupShahidContext.followupIds);
      if(!error && (!(data || []).length || data.some(x => x.shahid_id))) return false;
    }
    if(programSessionContext){
      const { data, error } = await sb.from('activity_programs').select('sessions').eq('user_id', uid).eq('id', programSessionContext.programId).maybeSingle();
      if(!error && data){
        const ses = (data.sessions || []).find(x => x.session_no === programSessionContext.sessionNo);
        const sec = programSessionContext.sectionId;
        if(ses && (sec ? !!(ses.section_status && ses.section_status[sec] && ses.section_status[sec].done) : !!ses.done)) return false;
      }
    }
  } catch(e){ /* غير حرج */ }
  return true;
}

/* عرض عرض استعادة المسودة عند فتح التطبيق */
async function offerDraftRestore(){
  purgeLegacyUnscopedDraft();
  const d = getSavedDraft();
  if(!d) return;

  const mins = Math.round((Date.now() - d.savedAt) / 60000);
  const when = mins < 1 ? 'قبل أقل من دقيقة'
    : mins < 60 ? `قبل ${mins} دقيقة`
    : `قبل ${Math.round(mins/60)} ساعة`;

  const ok = await showConfirm(`لديك شاهد لم يُحفظ (${when}). هل تريد استعادته ومتابعة العمل عليه؟`);
  if(ok){
    showForm();
    applyDraft(d);
    /* لو كانت المسودة تتبع حصة من برنامج نشاط طلابي، تأكّد أن البرنامج ما
       زال موجودًا فعلاً — لو حُذف (من جهاز/تبويب آخر مثلاً) بين حفظ
       المسودة واستعادتها، الحفظ لاحقًا كان سيفشل بخطأ قاعدة بيانات خام
       (foreign key) عالقًا عند كل محاولة إعادة حفظ. */
    if(programSessionContext){
      try{
        const { data: prog } = await sb.from('activity_programs').select('id').eq('id', programSessionContext.programId).maybeSingle();
        if(!prog){
          programSessionContext = null;
          showToast('البرنامج المرتبط بهذه المسودة لم يعد موجودًا — استُعيد الشاهد كشاهد عادي غير مرتبط ببرنامج', 'error');
        }
      } catch(e){ /* تعذّر التحقق لا يمنع الاستعادة — لو حصل فشل حقيقي لاحقًا، رسالة الخطأ عندها ستوضّح السبب */ }
    }
    /* العمل المرتبط (خطة/مهمة/متابعة) ربما وُثّق من مكان آخر أو حُذف بعد حفظ المسودة:
       لا نربط الشاهد الجديد به (كان يكتب فوق ربط الشاهد الأول) — يُستعاد شاهدًا عاديًا */
    if(!(await draftWorkStillPending())){
      planShahidContext = null; taskShahidContext = null; followupShahidContext = null; programSessionContext = null;
      if(typeof inboxRefContext !== 'undefined') inboxRefContext = null;
      showToast('العمل المرتبط بهذه المسودة وُثّق من قبل أو لم يعد موجودًا — استُعيدت كشاهد عادي', 'error');
    }
    showToast('تمت استعادة المسودة', 'ok');
  } else {
    clearDraft();
  }
}

let myRecords = [];
/* صاحب myRecords: تعرض «الشواهد» آخر قائمة نزلت فورًا ثم تحدّثها (loadMyShawahid)، فلا تُعرض إلا لصاحبها —
   لا لحساب آخر دخل بعد الخروج على الجهاز نفسه (handleLogout يفرّغها). */
let myRecordsOwner = null;

/* ============ بيانات وصفية لكل عنصر أداء (fallback + المحتوى الغني) ============ */
const ELEMENT_META = {
  "أداء الواجبات الوظيفية": {
    "example": "توثيق التزامك بتنفيذ المهام والواجبات الوظيفية (الخطط، التصحيح، المواعيد) وفق الأنظمة المعتمدة.",
    "heading": "وصف الإجراء / الالتزام الوظيفي",
    "placeholder": "مثال: التزمت بإعداد خطة الدرس وتنفيذها في وقتها المحدد، وطبّقت السياسات والإجراءات المدرسية المعتمدة دون تأخير.",
    "goal": "مثال: ضمان تنفيذ المهام الوظيفية المسندة إليّ بدقة وفي وقتها المحدد، امتثالًا للأنظمة المعتمدة.",
    "quant": "مثال: نسبة إنجاز المهام في وقتها 100% خلال الفصل الدراسي.",
    "qual": "مثال: عدم تسجيل أي ملاحظة تأخير أو تقصير من إدارة المدرسة خلال الفترة.",
    "reflection": "ما مدى التزامي بالمواعيد والإجراءات؟ وما الذي يمكن تحسينه في تنظيم وقتي مستقبلًا؟"
  },
  "التفاعل مع المجتمع المهني": {
    "example": "توثيق مشاركتك لتجربة أو ممارسة مهنية مع زملائك (ورشة، اجتماع مجتمع تعلم مهني، تبادل خبرة).",
    "heading": "وصف المشاركة المهنية",
    "placeholder": "مثال: عرضت تجربتي في تطبيق استراتيجية ابحث وتعرف على زملاء المادة ضمن اجتماع مجتمع التعلم المهني، وتبادلنا الملاحظات لتطويرها.",
    "goal": "مثال: تعزيز تبادل الخبرات مع الزملاء ونشر ممارسة تدريسية فعالة داخل المدرسة.",
    "quant": "مثال: حضر اللقاء 6 من زملاء المادة.",
    "qual": "مثال: أبدى الزملاء اهتمامًا بالتجربة وناقشوا إمكانية تطبيقها في موادهم.",
    "reflection": "هل أضافت هذه المشاركة قيمة حقيقية للزملاء؟ وكيف يمكن تطوير أسلوب تبادل الخبرات لاحقًا؟"
  },
  "التفاعل مع أولياء الأمور": {
    "example": "توثيق تواصلك مع أولياء الأمور حول أداء أبنائهم أو نشاط تعليمي معين.",
    "heading": "وصف التواصل مع أولياء الأمور",
    "placeholder": "مثال: أطلعت أولياء الأمور عبر قناة التواصل المدرسي على نشاط الطلبة ونتائجهم، وقدمت توصيات عملية لدعمهم في المنزل.",
    "goal": "مثال: إشراك أولياء الأمور في متابعة تعلم أبنائهم وتعزيز الشراكة بين المدرسة والأسرة.",
    "quant": "مثال: تفاعل 30 من أصل 35 ولي أمر مع الرسالة المرسلة.",
    "qual": "مثال: وردت استفسارات إيجابية من عدد من أولياء الأمور حول متابعة أبنائهم.",
    "reflection": "هل كان التواصل واضحًا ومفيدًا لأولياء الأمور؟ وما الطريقة الأنسب لتكرار هذا التواصل بانتظام؟"
  },
  "التنويع في استراتيجيات التدريس": {
    "example": "توظيف استراتيجية ابحث وتعرف كأسلوب نشط بديل عن الشرح المباشر، لتنمية مهارة البحث الذاتي لدى الطلبة.",
    "heading": "وصف الاستراتيجية",
    "placeholder": "مثال: استراتيجية \"ابحث وتعرف\" استراتيجية تدريسية نشطة تقوم على طرح سؤال أو مشكلة على الطلبة، ثم قيامهم بالبحث الفردي أو الجماعي عن المعلومة، يليها عرض ما توصلوا إليه ومناقشته، وصولًا إلى تثبيت المفهوم المستهدف.",
    "goal": "مثال: تنمية مهارة البحث الذاتي لدى الطلبة، وتعزيز مشاركتهم الفاعلة داخل الحصة.",
    "quant": "مثال: شارك 85% من الطلبة بفاعلية في نشاط البحث.",
    "qual": "مثال: تحسّن واضح في قدرة الطلبة على استخلاص المعلومة ومناقشتها.",
    "reflection": "ما الذي نجح في تطبيق الاستراتيجية؟ وما الذي سأطوّره في المرة القادمة؟"
  },
  "تحسين نتائج المتعلمين": {
    "example": "ارتفاع درجات الطلبة في اختبار المفردات القصير عقب تطبيق الاستراتيجية مقارنة بالحصص السابقة.",
    "heading": "وصف الإجراء العلاجي / التحسيني",
    "placeholder": "مثال: طبّقت خطة علاجية قصيرة لمجموعة من الطلبة الأضعف في المفردات، تضمنت تدريبات مركزة ومتابعة أسبوعية.",
    "goal": "مثال: رفع مستوى تحصيل الطلبة ذوي الأداء المنخفض في مهارة محددة خلال فترة زمنية قصيرة.",
    "quant": "مثال: ارتفاع متوسط الدرجات من 65% إلى 80% بعد التدخل.",
    "qual": "مثال: زيادة ملحوظة في ثقة الطلبة المستهدفين بالمشاركة داخل الحصة.",
    "reflection": "هل تحقق التحسن المستهدف؟ وما الخطوة التالية لدعم الطلبة الذين لم يتحسنوا بعد؟"
  },
  "إعداد وتنفيذ خطة التعلم": {
    "example": "تضمين خطوات الاستراتيجية ضمن خطة الدرس اليومية بصورة واضحة ومتسلسلة قبل التنفيذ.",
    "heading": "وصف عملية التخطيط",
    "placeholder": "مثال: أعددت خطة الدرس بأهداف واضحة تراعي الفروق الفردية، وتضمنت أنشطة متنوعة ووسائل تقييم مناسبة.",
    "goal": "مثال: ضمان تنظيم الحصة وتحقيق الأهداف التعليمية المخطط لها بكفاءة.",
    "quant": "مثال: تم تنفيذ 100% من عناصر الخطة الموضوعة خلال الحصة.",
    "qual": "مثال: سار تنفيذ الحصة وفق التسلسل المخطط له دون الحاجة لتعديل جوهري.",
    "reflection": "هل خدمت الخطة تحقيق الأهداف فعليًا؟ وما التعديلات المطلوبة للخطط القادمة؟"
  },
  "توظيف تقنيات ووسائل التعلم المناسبة": {
    "example": "استخدام أجهزة لوحية أو مصادر إلكترونية موثوقة ليبحث الطلبة من خلالها عن المعلومة المستهدفة.",
    "heading": "وصف الوسيلة / التقنية المستخدمة",
    "placeholder": "مثال: استخدمت تطبيقًا تفاعليًا لعرض المفردات الجديدة أثناء نشاط البحث، مما ساعد الطلبة على الفهم والمشاركة بفاعلية.",
    "goal": "مثال: توظيف وسيلة تقنية تدعم نشاط البحث وتزيد من تفاعل الطلبة مع المحتوى.",
    "quant": "مثال: استخدم 90% من الطلبة الجهاز أو التطبيق بشكل مستقل.",
    "qual": "مثال: لاحظت تحمسًا أكبر من الطلبة عند استخدام الوسيلة التقنية مقارنة بالطريقة التقليدية.",
    "reflection": "هل خدمت الوسيلة الهدف التعليمي فعليًا؟ وهل هناك أداة أنسب يمكن تجربتها لاحقًا؟"
  },
  "تهيئة البيئة التعليمية": {
    "example": "إعادة تنظيم جلوس الطلبة في مجموعات بحث صغيرة داخل الصف بما يخدم تنفيذ الاستراتيجية.",
    "heading": "وصف تهيئة البيئة الصفية",
    "placeholder": "مثال: أعدت الصف بترتيب يسمح بالعمل الجماعي، ووفرت مصادر تعلم متنوعة تشجع الطلبة على المشاركة والبحث.",
    "goal": "مثال: توفير بيئة صفية آمنة ومحفزة تدعم العمل الجماعي والمشاركة الفاعلة.",
    "quant": "مثال: تم تقسيم الصف إلى 6 مجموعات عمل متكافئة.",
    "qual": "مثال: لاحظت تفاعلًا إيجابيًا وتعاونًا واضحًا بين أفراد كل مجموعة.",
    "reflection": "هل ساعد ترتيب البيئة الصفية على تحقيق الهدف؟ وما الذي يمكن تعديله في التنظيم لاحقًا؟"
  },
  "الإدارة الصفية": {
    "example": "ضبط زمن كل مرحلة من مراحل الاستراتيجية (بحث / عرض / تثبيت) دون حدوث فوضى أو تشتت.",
    "heading": "وصف ممارسة الإدارة الصفية",
    "placeholder": "مثال: وضعت قواعد واضحة لسير نشاط البحث داخل المجموعات، وتابعت التزام الطلبة بها أثناء التنفيذ.",
    "goal": "مثال: ضبط سير الحصة زمنيًا وسلوكيًا لضمان تنفيذ النشاط بفاعلية دون تشتت.",
    "quant": "مثال: التزمت جميع المجموعات (6 من 6) بالوقت المحدد لكل مرحلة.",
    "qual": "مثال: لم تُسجَّل أي حالة تشتت أو خروج عن النظام أثناء تنفيذ النشاط.",
    "reflection": "هل كانت إدارتي لوقت الحصة وسلوك الطلبة فعالة؟ وما الذي سأعدّله لضبط أفضل لاحقًا؟"
  },
  "تحليل نتائج المتعلمين وتشخيص مستوياتهم": {
    "example": "رصد الفروق الفردية بين الطلبة أثناء مرحلة البحث، وتصنيفهم وفق مستوى أدائهم الفعلي.",
    "heading": "وصف عملية التحليل والتشخيص",
    "placeholder": "مثال: حللت أداء الطلبة أثناء نشاط البحث لتحديد من يحتاج دعمًا إضافيًا في مهارة استخلاص المعلومة.",
    "goal": "مثال: تشخيص مستويات الطلبة الفعلية في مهارة محددة لتوجيه الدعم اللاحق بدقة.",
    "quant": "مثال: تم تصنيف الطلبة إلى 3 مستويات أداء بناءً على نتائج النشاط.",
    "qual": "مثال: تبيّن أن الفجوة الأكبر لدى الطلبة تكمن في مهارة اختيار المصدر المناسب للبحث.",
    "reflection": "هل ساعد التحليل على فهم احتياجات الطلبة بدقة؟ وما خطة الدعم المقترحة بناءً عليه؟"
  },
  "تنوع أساليب التقويم": {
    "example": "تقويم الطلبة من خلال عرض نتائج بحثهم شفهيًا، إضافة إلى ورقة عمل مكتوبة قصيرة.",
    "heading": "وصف أسلوب التقويم",
    "placeholder": "مثال: قوّمت الطلبة بعرض شفهي لنتائج بحثهم، إضافة إلى ورقة عمل كتابية قصيرة لقياس الفهم من زاويتين مختلفتين.",
    "goal": "مثال: قياس فهم الطلبة للمحتوى المستهدف من زوايا متعددة (شفهيًا وكتابيًا).",
    "quant": "مثال: أنهى 32 من 35 طالبًا التقويم الكتابي والشفهي بنجاح.",
    "qual": "مثال: أظهر التقويم الشفهي فهمًا أعمق لدى الطلبة مقارنة بالتقويم الكتابي فقط.",
    "reflection": "هل عكس التقويم فهم الطلبة الحقيقي؟ وهل يحتاج التنويع لتعديل في المرة القادمة؟"
  }
};

let DB_ELEMENTS = []; // العناصر الفعّالة للمعلم الحالي فقط (بعد تطبيق computeEffectiveElements)
let ALL_PERFORMANCE_ELEMENTS = []; // كل العناصر كما في القاعدة، بدون فلترة/إعادة وزن — لأي حساب يشمل عدة معلمين
let dutyType = 'none'; // نوع تكليف/دور المعلم الحالي: 'none' | 'student_activity' | 'health_guidance' | 'vice_principal' | 'school_principal' | 'student_counselor' | 'lab_technician' | ...
let calendarRegion = null; // نطاق التقويم الدراسي الرسمي الذي اختاره المعلم: 'makkah_group' | 'other_regions' | null (لم يُحدَّد بعد)
const DUTY_TYPES = [
  { value: 'none', label: 'بلا تكليف إضافي (معلم)' },
  { value: 'student_activity', label: 'معلم — نشاط طلابي' },
  { value: 'health_guidance', label: 'معلم — توجيه صحي' },
  { value: 'vice_principal', label: 'وكيل مدرسة' },
  { value: 'school_principal', label: 'مدير مدرسة' },
  { value: 'student_counselor', label: 'موجه طلابي' },
  { value: 'lab_technician', label: 'محضر مختبر' },
];
/* أدوار مستقلة كليًا عن نموذج المعلم (لا "تكليف إضافي" فوقه) — عناصرها
   الخاصة تحل محل عناصر المعلم بالكامل بدل الإضافة إليها. أي دور جديد من
   هذا النوع يُضاف هنا فقط، دون لمس بقية computeEffectiveElements. */
const STANDALONE_ROLES = ['vice_principal', 'school_principal', 'student_counselor', 'lab_technician'];
let isRecoveryFlow = false;

/* عناصر التقييم الفعّالة لحساب معيّن حسب نوع تكليفه/دوره: تستبعد عناصر
   مخصَّصة لتكليف آخر (required_duty_type لا يطابق forDutyType)، وتستبدل الوزن
   العادي بـ weight_with_duty لأي معلم عليه أي تكليف إضافي (forDutyType != 'none')
   — الأحد عشر عنصرًا الأساسية تُخفَّض لنفس القيمة بصرف النظر عن نوع التكليف
   تحديدًا (النماذج الرسمية المختلفة تتفق على نفس التخفيض لهذه العناصر، ولا
   تختلف إلا بالعناصر الإضافية الخاصة بكل تكليف).
   أدوار STANDALONE_ROLES حالة خاصة: ليست "معلمًا بتكليف إضافي" بل دور مختلف
   كليًا، فعناصرها (required_duty_type = قيمة الدور نفسها) تُعرض وحدها بوزنها
   المكتوب مباشرة، دون أي مزج بعناصر المعلم الأساسية أو منطق weight_with_duty.
   لا تعتمد على أي حالة ضمنية (currentUser/dutyType) عمدًا — لتصلح لحساب
   عناصر حساب آخر غير الحساب الحالي (شاشات المسؤول). */
function computeEffectiveElements(rawElements, forDutyType){
  const duty = forDutyType || 'none';
  if(STANDALONE_ROLES.includes(duty)){
    return (rawElements || []).filter(el => el.required_duty_type === duty);
  }
  const hasDuty = duty !== 'none';
  return (rawElements || [])
    .filter(el => !STANDALONE_ROLES.includes(el.required_duty_type) && (!el.required_duty_type || el.required_duty_type === duty))
    .map(el => {
      const w = (hasDuty && el.weight_with_duty != null) ? el.weight_with_duty : el.weight;
      return Object.assign({}, el, { weight: w });
    });
}

/* انتهاء "جارٍ الدخول…" (index.html): يظهر ما تقرر — التطبيق أو شاشة الدخول */
function endBoot(){
  document.documentElement.classList.remove('booting');
}

/* ============ فحص مباشر لرابط استعادة كلمة المرور (لا نعتمد فقط على حدث Supabase) ============ */
function showRecoveryUI(){
  endBoot();
  document.getElementById('authTabs').style.display = 'none';
  document.getElementById('authBody').style.display = 'none';
  document.getElementById('recoveryBody').style.display = 'block';
}

(function checkRecoveryLink(){
  const raw = window.location.hash ? window.location.hash.slice(1) : '';
  const params = new URLSearchParams(raw);
  const type = params.get('type');
  const access_token = params.get('access_token');
  const refresh_token = params.get('refresh_token');

  if(type === 'recovery' && access_token && refresh_token){
    isRecoveryFlow = true;
    showRecoveryUI();
    sb.auth.setSession({ access_token, refresh_token }).then(({ error }) => {
      if(error){
        document.getElementById('recoveryMsg').className = 'auth-msg error';
        document.getElementById('recoveryMsg').textContent = 'الرابط منتهي الصلاحية أو غير صالح، اطلب رابطًا جديدًا.';
      }
      history.replaceState(null, '', window.location.pathname);
    });
  }
})();

