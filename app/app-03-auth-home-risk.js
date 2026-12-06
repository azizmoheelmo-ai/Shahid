/* ============ CAPTCHA (Cloudflare Turnstile) لحماية الدخول من التخمين ============
   يعمل سواء فُعّلت الحماية في Supabase أم لا: الخادم يتجاهل الرمز وهي مطفأة، فننشر هذا الكود أولًا ثم تُفعَّل.
   الرمز يُستعمل مرة واحدة فقط: بعد كل طلب دخول/تسجيل/استعادة نعيد ضبط المربع (resetCaptcha).
   لو تعذّر تحميل المربع (لا إنترنت، نطاق غير مسجّل في Cloudflare) نُكمل بلا رمز ويقرر الخادم —
   وهو مطفأ ذلك لا يمنع أحدًا، وهو مفعَّل يرفض الطلب برسالة واضحة (translateAuthError). */
const TURNSTILE_SITE_KEY = '0x4AAAAAAGia4xu90VdiAoOF';
const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const captchaWidgets = {}; /* containerId → { id, token, failed, waiters:[] } */
let turnstileLoading = null;
function loadTurnstile(){
  if(window.turnstile) return Promise.resolve(window.turnstile);
  if(turnstileLoading) return turnstileLoading;
  turnstileLoading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TURNSTILE_SCRIPT_URL;
    s.async = true;
    s.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile'));
    s.onerror = () => { turnstileLoading = null; s.remove(); reject(new Error('turnstile')); };
    document.head.appendChild(s);
  });
  return turnstileLoading;
}
function captchaSettle(w){
  const ws = w.waiters; w.waiters = [];
  ws.forEach(fn => fn());
}
/* يرسم المربع داخل الحاوية مرة واحدة (استدعاؤه أكثر من مرة آمن) */
async function ensureCaptcha(containerId){
  const el = document.getElementById(containerId);
  if(!el) return null;
  let w = captchaWidgets[containerId];
  if(w && w.id != null) return w;
  if(!w) w = captchaWidgets[containerId] = { id: null, token: null, failed: false, waiters: [], rendering: null };
  if(w.rendering) return w.rendering;
  w.rendering = (async () => {
    try{
      const ts = await loadTurnstile();
      w.failed = false;
      w.id = ts.render(el, {
        sitekey: TURNSTILE_SITE_KEY,
        language: 'ar',
        appearance: 'interaction-only', /* لا يظهر إلا لو احتاج المعلم يضغط */
        callback: (token) => { w.token = token; w.failed = false; captchaSettle(w); },
        'expired-callback': () => { w.token = null; },
        'error-callback': () => { w.token = null; w.failed = true; captchaSettle(w); return true; }
      });
    } catch(e){ w.failed = true; captchaSettle(w); }
    w.rendering = null;
    return w;
  })();
  return w.rendering;
}
/* يعيد رمزًا صالحًا أو undefined (المربع غير متاح) — ينتظر حتى يكمل المعلم التحقق إن لزم */
async function getCaptchaToken(containerId, maxWaitMs){
  const w = await ensureCaptcha(containerId);
  if(!w) return undefined;
  if(w.token) return w.token;
  if(w.failed) return undefined;
  await new Promise(resolve => {
    const t = setTimeout(done, maxWaitMs || 30000);
    function done(){ clearTimeout(t); resolve(); }
    w.waiters.push(done);
  });
  return w.token || undefined;
}
function resetCaptcha(containerId){
  const w = captchaWidgets[containerId];
  if(!w) return;
  w.token = null;
  w.failed = false;
  if(w.id != null && window.turnstile){ try{ window.turnstile.reset(w.id); } catch(e){} }
}
function isCaptchaError(msg){
  return /captcha/i.test(msg || '');
}

/* ============ تبديل تبويبات تسجيل الدخول/حساب جديد ============ */
let authMode = 'login';
function switchAuthTab(mode){
  authMode = mode;
  document.getElementById('tabLogin').classList.toggle('active', mode === 'login');
  document.getElementById('tabSignup').classList.toggle('active', mode === 'signup');
  document.getElementById('signupNameField').style.display = mode === 'signup' ? 'block' : 'none';
  document.getElementById('signupStudentActivityField').style.display = mode === 'signup' ? 'block' : 'none';
  document.getElementById('authSubmitBtn').textContent = mode === 'signup' ? 'إنشاء حساب' : 'دخول';
  document.getElementById('forgotWrap').style.display = mode === 'signup' ? 'none' : 'block';
  document.getElementById('termsWrap').style.display = mode === 'signup' ? 'block' : 'none';
  document.getElementById('pwHint').style.display = mode === 'signup' ? 'block' : 'none';
  document.getElementById('authPassword2Wrap').style.display = mode === 'signup' ? 'block' : 'none';
  hideAuthMsg();
}

/* ============ رابط تسجيل سريع قادم من تطبيق «مُصحّح» ============
   مُصحّح يفتح هذا التطبيق بـ  #signup&email=...&from=musahhih&return=...
   (الجزء بعد # لا يصل لأي خادم): نفتح تبويب «حساب جديد» ونملأ البريد، وبعد
   نجاح التسجيل نعرض زر «العودة إلى مُصحّح» الذي يفتح رابط العودة مع
   #login&email=... فيملأ مُصحّح البريد ويضع المؤشر على كلمة المرور.
   رابط العودة لا يُقبل إلا إن كان نطاقه (https) من القائمة أدناه حرفيًا —
   لا نعيد توجيه المستخدم لأي نطاق يمرّره الرابط (تحويل مفتوح/تصيّد). */
const SIGNUP_LINK_RETURN_ORIGINS = ['https://musahhih-test.vercel.app'];
let signupLinkReturn = null;
function parseSignupLink(hash, allowedOrigins){
  if(!/^#signup(&|$)/.test(hash || '')) return null;
  const allowed = allowedOrigins || SIGNUP_LINK_RETURN_ORIGINS;
  let params;
  try{ params = new URLSearchParams(String(hash).replace(/^#signup&?/, '')); } catch(e){ return null; }
  const em = (params.get('email') || '').trim();
  const email = em.length <= 120 && /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(em) ? em : '';
  let returnUrl = '';
  if(params.get('from') === 'musahhih'){
    try{
      const u = new URL(params.get('return') || '');
      if(u.protocol === 'https:' && allowed.includes(u.origin)) returnUrl = u.origin + u.pathname;
    } catch(e){}
  }
  return { email, returnUrl };
}
function buildSignupReturnHref(returnUrl, email){
  return returnUrl + '#login' + (email ? '&email=' + encodeURIComponent(email) : '');
}
function applySignupLink(){
  const hash = location.hash;
  if(!/^#signup(&|$)/.test(hash || '')) return;
  try{ history.replaceState(null, '', location.pathname + location.search); } catch(e){}
  const info = parseSignupLink(hash);
  if(!info) return;
  signupLinkReturn = info.returnUrl ? info : null;
  switchAuthTab('signup');
  if(info.email) document.getElementById('authEmail').value = info.email;
  const nameEl = document.getElementById('authName');
  if(nameEl) nameEl.focus();
}
/* شريط ثابت (لا نافذة) فوق كل شيء: نافذة الترحيب للمستخدم الجديد (onboarding) تُستبدل بها نافذة المعلومات المشتركة
   فيضيع زر العودة، أما الشريط فلا يزاحمه شيء ويبقى حتى يغلقه المستخدم أو يضغط العودة. */
function showSignupReturnBar(kind, email){
  if(!signupLinkReturn) return;
  const bar = document.getElementById('signupReturnBar'); if(!bar) return;
  const em = email || signupLinkReturn.email || '';
  document.getElementById('signupReturnMsg').textContent = kind === 'already'
    ? 'لديك حساب في شواهد بالفعل' + (em ? ' (' + em + ')' : '') + '، فلا حاجة لحساب جديد. ارجع إلى مُصحّح وسجّل الدخول بالبريد وكلمة المرور نفسيهما.'
    : '✅ تم إنشاء حسابك. ارجع الآن إلى مُصحّح وسجّل الدخول بالبريد وكلمة المرور نفسيهما (إن طُلب تأكيد البريد فأكّده أولًا).';
  document.getElementById('signupReturnLink').href = buildSignupReturnHref(signupLinkReturn.returnUrl, em);
  bar.style.display = 'flex';
}

function closeBetaNoticeBar(){
  document.documentElement.classList.add('beta-closed');
  try{ localStorage.setItem('beta_bar_closed', '1'); } catch(e){}
}

/* ============ شروط الاستخدام وسياسة الخصوصية ============ */
function showBetaInfoModal(){
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 10px;font-size:15px;color:var(--navy);">🧪 هذه نسخة تجريبية</h3>
      <p style="font-size:12.5px;line-height:1.95;margin:0 0 10px;">
        التطبيق بكل أقسامه — <b>بما في ذلك المواد والنصوص النظامية المرجعية، حسابات الدرجات والتصعيد، وصياغة الخطابات</b> — لا يزال قيد التجربة والتطوير المستمر.
      </p>
      <p style="font-size:12.5px;line-height:1.95;margin:0 0 10px;">
        قد تحدث أخطاء في العرض، الحسابات، أو صياغة المحتوى النظامي، وقد تتغيّر الميزات أو تُصحَّح لاحقًا دون إشعار مسبق.
      </p>
      <div style="background:#F7F5F0;border:1px solid var(--line);padding:10px 12px;font-size:11.5px;color:var(--muted);line-height:1.85;">
        لأي إجراء نظامي أو إداري رسمي (خطاب، حسم درجة، إحالة)، راجع دائمًا النص الأصلي في الدليل الرسمي، ولا تعتمد على التطبيق كمصدر وحيد أو نهائي.
      </div>
    </div>
  `, '400px');
}

function showAcademicInfoModal(){
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 10px;font-size:15px;color:var(--navy);">الأساس النظامي لهذه الوحدة</h3>
      <p style="font-size:12px;color:var(--muted);margin:0 0 10px;line-height:1.9;">
        دليل إجراءات عمل مدارس التعليم العام (الإصدار الرابع، 1446هـ) — مجموعة إدارة العملية التعليمية.
      </p>

      <p style="font-weight:700;color:var(--navy);margin:12px 0 4px;">الإجراء (1.9.1): تحديد الطالب الذين يعانون من ضعف أكاديمي</p>
      <p style="font-size:12.5px;line-height:1.9;margin:0 0 10px;">
        الخطوة الأولى هي دراسة حاجة الطالب لخطوات تصحيحية، بالرجوع إلى المعلم الخبير للمادة عند اللزوم — تشخيص أولًا، لا إحالة فورية.
      </p>

      <p style="font-weight:700;color:var(--navy);margin:12px 0 4px;">الإجراء (1.9.2): متابعة حالات تأخر التحصيل الدراسي</p>
      <p style="font-size:12.5px;line-height:1.9;margin:0 0 10px;">
        بعد التشخيص، يُصنَّف الطالب حسب المهارات غير المتقنة، وتُحدَّد له حصص علاجية (فردية أو جماعية) عبر "نموذج خطة علاجية". <b>تُراجَع الخطة من لجنة التوجيه الطلابي، وتُعتمَد من الوكيل للشؤون التعليمية</b> قبل التنفيذ.
      </p>
      <p style="font-size:12.5px;line-height:1.9;margin:0 0 10px;">
        بعد التنفيذ: إن لم يتقن الطالب مهارة أو أكثر من مهارات الحد الأدنى، يُحيله <b>المعلم</b> للموجه الطلابي (نموذج "إحالة الطالب"). أما تحويل من لم يتجاوب مع البرامج العلاجية إلى "البرامج المساندة" بعد إشعار ولي الأمر، فهو مسؤولية <b>الموجه الطلابي</b> لا المعلم.
      </p>

      <div style="background:#F7F5F0;border:1px solid var(--line);padding:10px 12px;font-size:11.5px;color:var(--muted);line-height:1.85;margin-top:8px;">
        <b>ما تديره هذه الوحدة فعليًا:</b> توثيق التشخيص والخطة (مع نوعها فردي/جماعي)، تسجيل تاريخ اعتماد اللجنة إن حصلت عليه خارج التطبيق، ثم إصدار خطاب الإحالة للموجه بعد ثبوت عدم إتقان المهارة. مراجعة/اعتماد اللجنة نفسها إجراء يتم خارج التطبيق — هذا الحقل للتوثيق فقط.
      </div>
    </div>
  `, '440px');
}

function showTermsModal(){
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 4px;font-size:15px;color:var(--navy);">شروط الاستخدام وسياسة الخصوصية</h3>
      <p style="font-size:11px;color:var(--muted);margin:0 0 14px;">نظام "شاهد الأداء الوظيفي" — أداة شخصية لتوثيق شواهد الأداء</p>

      <div style="font-size:12.5px;line-height:1.95;color:#413D33;">

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">1. طبيعة النظام</p>
        <p style="margin:0 0 12px;">هذا النظام أداة مساعدة شخصية لتنظيم وتوثيق شواهد الأداء الوظيفي، وليس نظامًا رسميًا معتمدًا من وزارة التعليم، ولا يُغني عن نظام فارس أو أي نظام رسمي معتمد. البيانات المدخلة فيه لا تُرحّل تلقائيًا لأي جهة رسمية.</p>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">2. مسؤولية المحتوى</p>
        <p style="margin:0 0 12px;">أنت المسؤول الكامل عن دقة وصحة ما تُدخله من بيانات وشواهد وصور. يُمنع رفع أي محتوى مخالف للأنظمة أو الآداب العامة، أو ينتهك خصوصية الآخرين، أو لا تملك حق استخدامه.</p>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">3. صور الطلاب والخصوصية</p>
        <p style="margin:0 0 12px;">عند رفع صور تتضمن طلابًا، أنت مسؤول عن الالتزام بأنظمة حماية خصوصية الطلاب والحصول على الموافقات اللازمة وفق تعليمات وزارة التعليم. يُنصح بتجنّب الصور التي تُظهر وجوه الطلاب بوضوح.</p>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">4. حماية الحساب</p>
        <p style="margin:0 0 12px;">أنت مسؤول عن سرية بيانات دخولك وعدم مشاركتها مع أحد. أي نشاط يتم عبر حسابك يُعد صادرًا منك.</p>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">5. خصوصية بياناتك</p>
        <p style="margin:0 0 6px;">بياناتك محفوظة في قاعدة بيانات محمية، ولا يمكن لأي معلم آخر الاطلاع عليها. يطّلع عليها فقط:</p>
        <ul style="margin:0 0 12px;padding-right:18px;">
          <li>أنت (صاحب الحساب)</li>
          <li>مسؤول النظام (لأغراض المتابعة الإشرافية)</li>
        </ul>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">6. التخزين المحلي في متصفحك</p>
        <p style="margin:0 0 12px;">يستخدم النظام تخزينًا محليًا في متصفحك لأغراض تشغيلية ضرورية فقط: إبقاء جلسة دخولك مفتوحة، وحفظ مسودة الشاهد الذي تكتبه حمايةً له من الفقد، وتذكّر تفضيلات العرض. <b>لا يستخدم النظام أي ملفات تعريف ارتباط (كوكيز) للتتبّع أو الإعلانات أو التحليلات الخارجية.</b></p>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">7. سجل النشاط</p>
        <p style="margin:0 0 12px;">يسجّل النظام بيانات استخدام أساسية لأغراض المتابعة الإدارية وأمن الحسابات، تشمل أوقات الدخول ومعدل النشاط، إضافةً إلى توثيق العمليات الجوهرية كحذف الشواهد. <b>لا يجمع النظام بيانات تتبّع للموقع الجغرافي أو الأجهزة.</b> يطّلع على هذه البيانات مسؤول النظام فقط، وتُستخدم حصرًا لأغراض تشغيلية.</p>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">8. الاستضافة والتخزين</p>
        <p style="margin:0 0 12px;">تُخزَّن البيانات على خوادم مزوّد خدمات سحابية عالمي (Supabase) يلتزم بمعايير الحماية الدولية. كما هو الحال في أي خدمة سحابية، تخضع البيانات لسياسات المزوّد التقنية والقانونية.</p>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">9. حقوقك في بياناتك</p>
        <p style="margin:0 0 12px;">تملك بياناتك كاملة، ويمكنك تعديلها أو حذفها أو تصديرها نسخة احتياطية في أي وقت من داخل النظام.</p>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">10. حدود المسؤولية</p>
        <p style="margin:0 0 12px;">يُقدَّم النظام "كما هو" دون ضمان توفره الدائم أو خلوه من الأخطاء. يُنصح بشدة بالاحتفاظ بنسخ احتياطية دورية عبر أداة النسخ المتاحة في النظام.</p>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">11. إيقاف الحساب</p>
        <p style="margin:0 0 12px;">يحق لمسؤول النظام تعطيل أي حساب في حال مخالفة هذه الشروط أو إساءة استخدام النظام أو انتهاء الحاجة إلى الحساب.</p>

        <p style="font-weight:700;color:var(--navy);margin:0 0 4px;">12. التعديلات</p>
        <p style="margin:0;">قد تُحدَّث هذه الشروط عند تطوير النظام، ويُعد استمرارك في الاستخدام موافقة على النسخة المحدّثة.</p>

      </div>
    </div>`, '480px');
}

function showAuthMsg(text, type){
  const el = document.getElementById('authMsg');
  el.textContent = text;
  el.className = 'auth-msg ' + type;
}
function hideAuthMsg(){
  const el = document.getElementById('authMsg');
  el.className = 'auth-msg';
  el.textContent = '';
}

/* ============ (2) التحقق من قوة كلمة المرور ============ */
function passwordStrengthError(pw){
  if(!pw || pw.length < 8) return 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.';
  if(!/[a-zA-Z\u0600-\u06FF]/.test(pw)) return 'كلمة المرور يجب أن تحتوي على حرف واحد على الأقل.';
  if(!/[0-9]/.test(pw)) return 'كلمة المرور يجب أن تحتوي على رقم واحد على الأقل.';
  /* رفض كلمات المرور الشائعة جدًا حتى لو استوفت الشروط الشكلية */
  const common = ['12345678', '123456789', 'password', 'qwerty123', '11111111', 'abcd1234', 'a1234567'];
  if(common.includes(pw.toLowerCase())) return 'كلمة المرور هذه ضعيفة وشائعة جدًا، اختر كلمة مرور أقوى.';
  return null;
}

/* ============ مؤشر قوة كلمة المرور (بصري فقط — لا يمنع من الحفظ) ============ */
function computePasswordStrength(pw){
  let score = 0;
  if(pw.length >= 8) score++;
  if(pw.length >= 12) score++;
  if(/[0-9]/.test(pw)) score++;
  if(/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if(/[^a-zA-Z0-9\u0600-\u06FF]/.test(pw)) score++;
  if(/[\u0600-\u06FF]/.test(pw) && /[a-zA-Z]/.test(pw)) score++;

  if(score <= 2) return { label: 'ضعيفة', color: '#C0392B', pct: 33 };
  if(score <= 4) return { label: 'متوسطة', color: '#C9A227', pct: 66 };
  return { label: 'قوية', color: '#215C34', pct: 100 };
}

function getPasswordHintMessage(pw){
  if(pw.length < 8) return 'أضف حتى تصل 8 أحرف على الأقل';
  if(!/[a-zA-Z\u0600-\u06FF]/.test(pw)) return 'أضف حرفًا واحدًا على الأقل';
  if(!/[0-9]/.test(pw)) return 'أضف رقمًا واحدًا على الأقل';

  const tips = [];
  if(pw.length < 12) tips.push('أطول قليلًا');
  if(!(/[a-z]/.test(pw) && /[A-Z]/.test(pw))) tips.push('حرفًا كبيرًا');
  if(!/[^a-zA-Z0-9\u0600-\u06FF]/.test(pw)) tips.push('رمزًا خاصًا (!@#...)');

  if(!tips.length) return 'ممتازة ✓';
  return 'جيدة — لتقويتها أكثر أضف ' + tips[0];
}

function updatePasswordStrengthUI(inputId, barId, labelId, boxId){
  const pw = document.getElementById(inputId).value;
  const box = document.getElementById(boxId);
  if(!pw){ box.style.display = 'none'; return; }
  box.style.display = 'block';
  const s = computePasswordStrength(pw);
  const bar = document.getElementById(barId);
  const label = document.getElementById(labelId);
  bar.style.width = s.pct + '%';
  bar.style.background = s.color;
  label.style.color = s.color;
  label.textContent = s.label + ' — ' + getPasswordHintMessage(pw);
}

async function handleAuthSubmit(){
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  const name = document.getElementById('authName').value.trim();
  const btn = document.getElementById('authSubmitBtn');

  if(!email || !password){
    showAuthMsg('الرجاء تعبئة البريد الإلكتروني وكلمة المرور.', 'error');
    return;
  }
  if(authMode === 'signup' && !name){
    showAuthMsg('الرجاء إدخال الاسم الكامل.', 'error');
    return;
  }
  if(authMode === 'signup' && !document.getElementById('agreeTerms').checked){
    showAuthMsg('يجب الموافقة على شروط الاستخدام وسياسة الخصوصية للمتابعة.', 'error');
    return;
  }
  if(authMode === 'signup'){
    const pwErr = passwordStrengthError(password);
    if(pwErr){
      showAuthMsg(pwErr, 'error');
      return;
    }
    const password2 = document.getElementById('authPassword2').value;
    if(password !== password2){
      showAuthMsg('كلمتا المرور غير متطابقتين.', 'error');
      return;
    }
  }

  btn.disabled = true;
  hideAuthMsg();

  try{
    /* نثبّت الوضع قبل انتظار التحقق: لو بدّل المعلم التبويب أثناء الانتظار لا ننفّذ عملية غير التي ضغطها
       (مثلًا إنشاء حساب تخطّى فحوص الاسم والشروط لأنها فُحصت بوضع «دخول») */
    const mode = authMode;
    const captchaToken = await getCaptchaToken('authCaptcha');
    if(mode === 'signup'){
      const { data, error } = await sb.auth.signUp({
        email, password,
        options: { data: { full_name: name }, captchaToken }
      });
      if(error) throw error;
      if(data.session){
        /* نطبّق نوع التكليف قبل onLoggedIn (لا بعده) لضمان قراءة onLoggedIn لقيمته
           الصحيحة من profiles من أول مرة، فتُحسب عناصر الشاشة الرئيسية
           والمؤشر الموزون بشكل صحيح دون حاجة لإعادة تحميل لاحقة */
        const signupDuty = document.getElementById('authDutyType').value;
        if(signupDuty && signupDuty !== 'none'){
          try{
            await sb.rpc('set_duty_type', { target_user_id: data.session.user.id, duty: signupDuty });
          } catch(e){ /* لا نمنع إكمال التسجيل — يمكنه ضبطها لاحقًا من الإعدادات */ }
        }
        onLoggedIn(data.session.user);
        showSignupReturnBar('new', email);
      } else {
        showAuthMsg('تم إنشاء الحساب. تحقق من بريدك الإلكتروني لتأكيد الحساب، ثم سجّل الدخول.', 'ok');
        switchAuthTab('login');
        showSignupReturnBar('new', email);
      }
    } else {
      /* (3) التحقق من عدم تجاوز عدد المحاولات الفاشلة المسموح بها قبل أي محاولة دخول */
      try{
        const { data: allowed } = await sb.rpc('check_login_allowed', { p_email: email });
        if(allowed === false){
          showAuthMsg('محاولات دخول فاشلة كثيرة لهذا الحساب. الرجاء الانتظار 15 دقيقة قبل المحاولة مرة أخرى.', 'error');
          btn.disabled = false;
          return;
        }
      } catch(e){ /* لو تعذّر الفحص (مثلًا قبل تشغيل سكربت SQL)، نكمل بدون حظر */ }

      const { data, error } = await sb.auth.signInWithPassword({ email, password, options: { captchaToken } });

      /* تسجيل نتيجة المحاولة بصمت (نجاح أو فشل) — لا يؤثر على تجربة المستخدم */
      try{ sb.rpc('record_login_attempt', { p_email: email, p_success: !error }); } catch(e){}

      if(error) throw error;
      onLoggedIn(data.user);
    }
  } catch(err){
    showAuthMsg(translateAuthError(err.message), 'error');
  } finally {
    resetCaptcha('authCaptcha'); /* الرمز لا يصلح إلا مرة واحدة */
    btn.disabled = false;
  }
}

function translateAuthError(msg){
  if(!msg) return 'حدث خطأ غير متوقع، حاول مرة أخرى.';
  if(msg.includes('Invalid login credentials')) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  if(msg.includes('User already registered')) return 'هذا البريد مسجّل مسبقًا، جرّب تسجيل الدخول بدلًا من إنشاء حساب.';
  if(msg.includes('Email not confirmed')) return 'يجب تأكيد بريدك الإلكتروني أولًا قبل تسجيل الدخول.';
  if(msg.includes('Password should be at least')) return 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.';
  if(isCaptchaError(msg)) return 'تعذّر التحقق من أنك لست روبوتًا. انتظر لحظة ثم حاول مرة أخرى، وتأكد من اتصالك بالإنترنت.';
  return msg;
}

let isAdmin = false;

async function onLoggedIn(user){
  currentUser = user;

  /* التحقق من كون الحساب معطّلًا من قبل المسؤول، وقراءة نوع التكليف الإضافي
     ونطاق التقويم الدراسي المختار */
  dutyType = 'none'; // إعادة الضبط صراحة: قد يبقى من جلسة سابقة على نفس الصفحة (تسجيل خروج/دخول)
  calendarRegion = null;
  calendarDataCache = null; // لا نُبقي بيانات تقويم مستخدم سابق على نفس الصفحة
  if(typeof batchResetState === 'function') batchResetState(); // ولا بطاقات «تجهيز الشواهد» لمستخدم سابق
  if(typeof inboxResetState === 'function') inboxResetState(); // ولا «أعمال تنتظر التوثيق» لمستخدم سابق
  if(typeof portfolioResetState === 'function') portfolioResetState(); // ولا روابط اطلاع لمستخدم سابق
  if(typeof linkResetState === 'function') linkResetState(); // ولا نافذة ربط لمستخدم سابق
  try{
    const { data: profile } = await sb.from('profiles').select('disabled, duty_type, calendar_region').eq('id', user.id).maybeSingle();
    if(profile && profile.disabled){
      await sb.auth.signOut();
      currentUser = null;
      endBoot();
      showAuthMsg('تم تعطيل هذا الحساب من قبل الإدارة. تواصل مع المسؤول لمزيد من المعلومات.', 'error');
      return;
    }
    dutyType = (profile && profile.duty_type) || 'none';
    calendarRegion = (profile && profile.calendar_region) || null;
  } catch(e){ /* تجاهل أي خطأ هنا حتى لا يمنع الدخول */ }

  /* تخصيص التطبيق (الأقسام والأدوات الظاهرة) — فشل التحميل = كل شيء ظاهر */
  try{ await loadAppFeatures(user.id); } catch(e){ appFeatures = {}; appFeaturesSaved = {}; }
  try{ await loadPeriodLocks(user.id); } catch(e){}
  /* أدوات المعلم الخاصة — فشل التحميل = أعمدتها ظاهرة ولا أوضاع لها في ورقة الحصة */
  try{ await loadCustomTools(user.id); } catch(e){ crmCustomTools = []; crmCustomToolsLoaded = false; }

  document.getElementById('authView').style.display = 'none';
  document.getElementById('appView').style.display = 'block';
  endBoot();
  const meta = user.user_metadata || {};
  document.getElementById('whoName').textContent = meta.full_name || user.email;
  updateAcctInitial();
  checkAdminStatus();
  renderVerifyBanner();
  applyStaffRoleVisibility();
  sb.rpc('record_login').then(() => {}).catch(() => {});  /* تسجيل النشاط بصمت */
  await loadPerformanceElements();
  /* لا حاجة لاستدعاء loadPlan() هنا بشكل منفصل — showHome() (بالأسفل) يستدعيها
     أصلًا عبر refreshPlanSummary() وينتظرها فعليًا قبل حساب الاكتمال الموزون؛
     استدعاء إضافي هنا كان يكرّر نفس 3 الاستعلامات بلا أي فائدة، ويُبطئ تسجيل
     الدخول بلا داعٍ.

     حالة سباق حقيقية (اكتُشفت أثناء اختبارات Playwright، مصادفة توقيت لا خلل
     بالاختبار نفسه): appView يظهر مبكرًا بالأعلى (قبل هذا await)، فعلى اتصال
     بطيء قد يتنقّل المستخدم فعليًا لشاشة أخرى (مثل "شواهدي") قبل اكتمال
     loadPerformanceElements — فيُعيده showHome قسرًا للرئيسية ويقاطعه
     offerDraftRestore بحوار استعادة مسودة، فوق ما يعمل عليه فعليًا الآن. لذا
     نتحقق أولًا: لو انتقل المستخدم بالفعل لأي شاشة رئيسية أخرى، لا نلمس شيئًا. */
  const alreadyNavigatedAway = [
    'formView', 'listView', 'planView', 'selfView', 'classroomView',
    'referralLetterView', 'settingsView', 'riskView', 'academicView',
    'acLetterView', 'programsView', 'adminView', 'toolsView'
  ].some(id => (document.getElementById(id) || {}).style.display === 'block');
  if(!alreadyNavigatedAway){
    if(needsCustomizeWizard(user)){
      /* حساب جديد: يختار المعلم ما يريد أولًا (الرئيسية خلفها، وجولة التعريف بعدها) */
      custWizard = { pending: true };
      pendingLaunchGo = null; clearLaunchGoFromUrl(); /* المعالج أولًا، لا اختصار فوقه */
      await showHome();
      openCustomizeWizard();
    } else {
      await openAppLanding(); /* قسم واحد مفعّل = يفتح عليه مباشرة */
    }
  } else { pendingLaunchGo = null; clearLaunchGoFromUrl(); } /* انتقل بنفسه — لا نسحبه */
  appLandingDone = true;
  runLaunchGo();
}

/* وكيل/مدير المدرسة (STANDALONE_ROLES) دور وظيفي مختلف كليًا عن المعلم — لا
   فصل ولا طلاب خاصين به، فتُخفى عنه ميزات مرتبطة تحديدًا بمعلم له فصل (إدارة
   الصف، المتابعة الأكاديمية، برامج الأنشطة الطلابية)، بينما تبقى شواهده/
   خطته/تقييمه الذاتي كما هي (بعناصره الخاصة، تُحسب عبر DB_ELEMENTS كالمعتاد). */
function applyStaffRoleVisibility(){
  const isStandaloneRole = STANDALONE_ROLES.includes(dutyType);
  ['classroomNavTab', 'classroomHomeBtn', 'workSubnavProgramsBtnTasks', 'workSubnavProgramsBtnPrograms'].forEach(id => {
    const el = document.getElementById(id);
    if(el) el.style.display = isStandaloneRole ? 'none' : '';
  });
  /* تخصيص المعلم يُطبَّق فوق ذلك (لا يُظهر ما أخفاه الدور) */
  if(typeof applyAppFeatures === 'function') applyAppFeatures();
}

/* ============ تنبيه تأكيد البريد الإلكتروني ============ */
const VERIFY_DISMISS_KEY = 'shahid_verify_dismissed';

function isEmailVerified(){
  if(!currentUser) return true;
  /* Supabase يضع تاريخ التأكيد عند تفعيل البريد */
  return !!(currentUser.email_confirmed_at || currentUser.confirmed_at);
}

function renderVerifyBanner(){
  const banner = document.getElementById('verifyBanner');
  if(!banner) return;

  if(isEmailVerified()){
    banner.style.display = 'none';
    try{ localStorage.removeItem(VERIFY_DISMISS_KEY); } catch(e){}
    return;
  }

  /* يُخفى مؤقتًا ليوم واحد إن اختار المستخدم الإخفاء */
  try{
    const t = Number(localStorage.getItem(VERIFY_DISMISS_KEY) || 0);
    if(t && (Date.now() - t) < 24 * 60 * 60 * 1000){
      banner.style.display = 'none';
      return;
    }
  } catch(e){}

  banner.style.display = 'block';
  document.getElementById('verifyMsg').textContent = '';
}

function dismissVerifyBanner(){
  try{ localStorage.setItem(VERIFY_DISMISS_KEY, String(Date.now())); } catch(e){}
  document.getElementById('verifyBanner').style.display = 'none';
  showToast('سيظهر التنبيه مرة أخرى بعد يوم', 'ok');
}

async function resendVerification(){
  const msg = document.getElementById('verifyMsg');
  msg.style.color = 'var(--muted)';
  msg.textContent = 'جارٍ الإرسال...';
  try{
    const { error } = await sb.auth.resend({
      type: 'signup',
      email: currentUser.email,
      options: { emailRedirectTo: window.location.href.split('#')[0].split('?')[0] }
    });
    if(error) throw error;
    msg.style.color = '#215C34';
    msg.textContent = 'تم إرسال رابط التفعيل إلى ' + currentUser.email + ' — افتح بريدك واضغط الرابط.';
    showToast('تحقق من بريدك الإلكتروني', 'ok');
  } catch(err){
    msg.style.color = '#8A2C2C';
    msg.textContent = 'تعذّر الإرسال: ' + err.message;
  }
}

async function checkAdminStatus(){
  try{
    const { data } = await sb.from('admins').select('user_id').eq('user_id', currentUser.id).maybeSingle();
    isAdmin = !!data;
  } catch(e){
    isAdmin = false;
  }
  document.getElementById('adminNavBtn').style.display = isAdmin ? 'inline-block' : 'none';
  if(isAdmin) refreshSupportMessagesBadge();
  if(typeof refreshLeaderBadge === 'function') refreshLeaderBadge(); /* شارة إجابات المسؤولين بدرج الحساب (app-50) */
  /* تنظيف المحذوفات المنتهية (مع صورها) بعد استقرار الدخول — لا يؤخّر شيئًا */
  if(typeof trashPurgeExpired === 'function') setTimeout(() => { trashPurgeExpired(); }, 5000);
  /* وسجل الدرجات بعد 30 يومًا (app-55) */
  if(typeof gradeHistoryCleanup === 'function') setTimeout(() => { gradeHistoryCleanup(); }, 6000);
  /* شارة "إدارة الصف" = بطاقات الانتباه العاجلة والمهمة (app-16) — مصدر
     واحد لتنبيهات الطلاب بدل تكرارها هنا وفي مركز التنبيهات */
  refreshAttention();
  if(riskCenterOn()){ buildPerformanceRisks(); buildDataRisks(); }
}

/* ============ الشريط العلوي: عنوان الصفحة + قائمة الحساب ============
   العنوان يُقرأ من الشاشة الظاهرة (لافتتها .band-title مخفية بالتنسيق، أو اسم
   ثابت للشاشات بلا لافتة) — مراقبة ظهور الشاشات بدل تعديل كل دالة showX. */
const TOP_TITLE_VIEWS = ['homeView', 'formView', 'listView', 'adminView', 'planView', 'selfView', 'classroomView',
  'referralLetterView', 'settingsView', 'toolsView', 'riskView', 'academicView', 'acLetterView', 'programsView', 'calendarView', 'tasksView', 'batchView', 'inboxView'];
const TOP_TITLE_FALLBACK = { homeView: 'الرئيسية', listView: 'الشواهد', formView: 'توثيق شاهد', programsView: 'أعمالي', tasksView: 'أعمالي', batchView: 'تجهيز الشواهد' };

function topTitleFor(view, id){
  if(!view) return 'الرئيسية';
  const h = view.querySelector && view.querySelector('.band-title h1');
  if(h && h.textContent.trim()) return h.textContent.trim();
  if(id === 'listView'){
    const t = document.getElementById('listTitle');
    if(t && t.textContent.trim()) return t.textContent.trim(); /* «الشواهد (28)» */
  }
  if(TOP_TITLE_FALLBACK[id]) return TOP_TITLE_FALLBACK[id];
  const b = view.querySelector && view.querySelector('.band h1');
  return b && b.textContent.trim() ? b.textContent.trim() : 'إدارة الأداء الوظيفي';
}

function syncTopTitle(){
  const el = document.getElementById('topTitle');
  if(!el) return;
  const id = TOP_TITLE_VIEWS.find(x => { const v = document.getElementById(x); return v && v.style.display !== 'none'; });
  el.textContent = topTitleFor(id ? document.getElementById(id) : null, id);
  /* 🔍 و⋯ الشواهد في الشريط العلوي: ظاهران بشاشة القائمة فقط، وتُغلق قائمتهما عند مغادرتها */
  const act = document.getElementById('shTopActions');
  if(act){
    const onList = id === 'listView';
    act.style.display = onList ? 'flex' : 'none';
    if(!onList && typeof closeShawahidMore === 'function') closeShawahidMore();
  }
}

(function watchTopTitle(){
  if(typeof MutationObserver !== 'function') return;
  const mo = new MutationObserver(syncTopTitle);
  TOP_TITLE_VIEWS.forEach(id => { const v = document.getElementById(id); if(v) mo.observe(v, { attributes: true, attributeFilter: ['style'] }); });
  syncTopTitle();
})();

/* أول حرف من الاسم في دائرة الحساب */
function updateAcctInitial(){
  const name = (document.getElementById('whoName') || {}).textContent || '';
  const el = document.getElementById('acctInitial');
  if(el) el.textContent = (name.trim().replace(/^(ال)/, '').charAt(0) || '؟');
}

/* نقطة على دائرة الحساب إن كان في القائمة شارة ظاهرة (رسائل الدعم للمسؤول) */
function syncAcctDot(){
  const dot = document.getElementById('acctDot');
  if(!dot) return;
  const any = ['supportMsgNavBadge', 'riskNavBadge', 'toolsNavBadge'].some(id => {
    const b = document.getElementById(id);
    const btn = b && b.closest ? b.closest('button') : null;
    return b && b.style.display !== 'none' && (!btn || btn.style.display !== 'none');
  });
  dot.style.display = any ? 'block' : 'none';
}

function toggleAcctMenu(e){
  if(e && e.stopPropagation) e.stopPropagation();
  const m = document.getElementById('acctMenu');
  if(!m) return;
  const open = m.style.display === 'none';
  m.style.display = open ? 'block' : 'none';
  const b = document.getElementById('acctBtn');
  if(b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function closeAcctMenu(){
  const m = document.getElementById('acctMenu');
  if(m) m.style.display = 'none';
  const b = document.getElementById('acctBtn');
  if(b) b.setAttribute('aria-expanded', 'false');
}

if(typeof document.addEventListener === 'function'){
  document.addEventListener('click', e => {
    const m = document.getElementById('acctMenu');
    if(m && m.style.display !== 'none' && !(e.target && e.target.closest && e.target.closest('.tb-acct'))) closeAcctMenu();
  });
  document.addEventListener('keydown', onAppShortcutKey);
}

/* اختصارات لوحة المفاتيح (للكمبيوتر): Alt+1..4 تنقل بين الأقسام الأربعة بنفس زر الشريط
   (فيسري ما يسري على النقرة: قسم مخفي بالتخصيص لا يُفتح)، وEsc تغلق قائمة الحساب.
   e.code لا e.key: يعمل مع لوحة المفاتيح العربية. لا تعمل والتطبيق غير ظاهر أو نافذة
   مفتوحة فوقه — الانتقال حينها يترك النافذة معلّقة فوق شاشة أخرى. */
/* اختصارات أيقونة التطبيق المثبّت (shortcuts بـmanifest.json): index.html?go=new|work|classroom.
   تُنفَّذ مرة واحدة بعد اكتمال الدخول والشاشة الأولى، بزر الشريط نفسه (قسم مخفي بالتخصيص
   لا يُفتح). مع launch_handler «focus-existing» يصل الطلب للنافذة المفتوحة عبر launchQueue
   بدل فتح نافذة ثانية — وحينها لا نقاطع نموذجًا مفتوحًا أو نافذة حوار (قد تضيع كتابة). */
const LAUNCH_GO = { new: 'shahid', work: 'work', classroom: 'classroom' };
function readLaunchGo(search){
  try{ const g = new URLSearchParams(search || '').get('go'); return Object.prototype.hasOwnProperty.call(LAUNCH_GO, g) ? g : null; }
  catch(e){ return null; }
}
let pendingLaunchGo = (typeof location !== 'undefined') ? readLaunchGo(location.search) : null;
let appLandingDone = false;
function clearLaunchGoFromUrl(){
  try{
    if(!/[?&]go=/.test(location.search)) return;
    const p = new URLSearchParams(location.search); p.delete('go');
    const q = p.toString();
    history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
  } catch(e){}
}
function runLaunchGo(){
  const go = pendingLaunchGo;
  pendingLaunchGo = null;
  clearLaunchGoFromUrl();
  if(!go || !currentUser) return false;
  const form = document.getElementById('formView');
  if(appOverlayOpen() || (form && form.style.display === 'block')) return false;
  const btn = document.querySelector(`#bottomTabBar .bottom-tab-btn[data-tab="${LAUNCH_GO[go]}"]`);
  if(!btn || !btn.getClientRects().length) return false;
  closeAcctMenu();
  if(go === 'new') startNewShahid(); else btn.click();
  return true;
}
if(typeof window !== 'undefined' && window.launchQueue && typeof window.launchQueue.setConsumer === 'function'){
  window.launchQueue.setConsumer(params => {
    if(!params || !params.targetURL) return;
    let go = null, u = null;
    try{ u = new URL(params.targetURL); go = readLaunchGo(u.search); } catch(e){}
    if(!go){
      /* رابط آخر وصل للنافذة المفتوحة (من فعّل «فتح الروابط في التطبيق»): رابط استعادة كلمة
         المرور أو عودة Google يحمل رموزه بـ#/?، فتجاهله يُضيعها — نفتحه كما هو. فتح الأيقونة
         العادي (بلا # ولا ?) لا يُعيد التحميل. */
      if(u && u.origin === location.origin && (u.hash || u.search) && u.href !== location.href) location.assign(u.href);
      return;
    }
    pendingLaunchGo = go;
    if(appLandingDone) runLaunchGo(); /* وإلا يُنفَّذ بعد اكتمال الدخول */
  });
}

const APP_SHORTCUT_TABS = { Digit1: 'home', Digit2: 'shahid', Digit3: 'work', Digit4: 'classroom' };
function appOverlayOpen(){
  const list = document.querySelectorAll('.confirm-overlay, .crm-bsheet-overlay, .bt-sheet-wrap, .sv-back, .upd-wrap, [role="dialog"][aria-modal="true"]');
  for(const el of list){ if(el.getClientRects().length) return true; }
  return false;
}
function onAppShortcutKey(e){
  if(e.key === 'Escape'){
    const m = document.getElementById('acctMenu');
    if(m && m.style.display !== 'none'){ closeAcctMenu(); const b = document.getElementById('acctBtn'); if(b) b.focus(); }
    return;
  }
  if(!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return;
  const tab = APP_SHORTCUT_TABS[e.code];
  if(!tab) return;
  const app = document.getElementById('appView');
  if(!app || app.style.display !== 'block' || appOverlayOpen()) return;
  const btn = document.querySelector(`#bottomTabBar .bottom-tab-btn[data-tab="${tab}"]`);
  if(!btn || !btn.getClientRects().length) return;
  e.preventDefault();
  closeAcctMenu();
  btn.click();
}

/* الخروج آخر القائمة وبتأكيد — لا يُخرج بضغطة خاطئة */
async function confirmLogout(){
  if(await showConfirm('تسجيل الخروج من حسابك؟')) handleLogout();
}

async function handleLogout(){
  await sb.auth.signOut();
  currentUser = null;
  appLandingDone = false;
  myRecords = []; myRecordsOwner = null; /* شواهد الحساب الخارج لا تظهر لمن يدخل بعده */
  document.getElementById('appView').style.display = 'none';
  document.getElementById('authView').style.display = 'block';
  ensureCaptcha('authCaptcha');
  document.getElementById('authEmail').value = '';
  document.getElementById('authPassword').value = '';
  document.getElementById('authPassword2').value = '';
  document.getElementById('verifyBanner').style.display = 'none';
  const agree = document.getElementById('agreeTerms');
  if(agree) agree.checked = false;
}

/* استعادة الجلسة تلقائيًا إن وجدت (إلا إذا كنا في تدفق استعادة كلمة المرور)

   ملاحظة مهمة: التطبيق مقسَّم لعدة ملفات <script src="app/..."> مرتّبة
   (راجع index.html)، وonLoggedIn (بهذا الملف) يستدعي دوالًا معرَّفة بملفات
   لاحقة (showHome بـ app-04، loadPlan بـ app-05، loadPerformanceElements
   بـ app-09). لو استجاب sb.auth.getSession() بسرعة كافية (وهو الحال
   الشائع فعليًا — Supabase تقرأ الجلسة من localStorage محليًا)، قد يُستدعى
   onLoggedIn() قبل ما تُحمَّل تلك الملفات اللاحقة أصلاً، فيرمي الكود خطأ
   "غير معرَّف" ويفشل تسجيل الدخول التلقائي بصمت لمعظم المستخدمين العائدين!
   الحل: تأجيل هذا الفحص حتى حدث DOMContentLoaded، الذي لا يُطلَق إلا بعد
   انتهاء تنفيذ كل وسوم <script> المتزامنة (script-01 حتى script-09)
   بالصفحة بالكامل — يضمن جهوزية كل الدوال بدون أي تأخير محسوس عمليًا
   (لا ينتظر تحميل الصور/الخطوط/المكتبات الخارجية كما لو استخدمنا حدث
   'load' بدلاً منه). */
function checkExistingSession(){
  if(isRecoveryFlow) return;
  (async () => {
    let data = null;
    try{ ({ data } = await sb.auth.getSession()); } catch(e){}
    if(data && data.session){
      /* جاء من رابط «أنشئ حساب» وهو مسجَّل الدخول أصلًا: لا نُنشئ حسابًا ثانيًا، بل نعرض له حسابه ونعيده لمُصحّح */
      const link = parseSignupLink(location.hash);
      try{ history.replaceState(null, '', location.pathname + location.search); } catch(e){}
      onLoggedIn(data.session.user);
      if(link && link.returnUrl){
        signupLinkReturn = link;
        showSignupReturnBar('already', data.session.user.email || '');
      }
    } else {
      endBoot(); /* لا جلسة صالحة: شاشة الدخول */
      applySignupLink();
      ensureCaptcha('authCaptcha'); /* نجهّز التحقق مبكرًا كي لا ينتظر المعلم عند الضغط على «دخول» */
    }
  })();
}
if(document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', checkExistingSession);
} else {
  // احتياطي: لو نُفِّذ هذا السكربت بعد انتهاء تحليل المستند لأي سبب
  checkExistingSession();
}

/* ============ نسيت كلمة المرور ============ */
/* ============ تسجيل الدخول عبر Google ============ */
async function signInWithGoogle(){
  const btn = document.querySelector('.google-signin-btn');
  if(btn) btn.disabled = true;
  try{
    const redirectUrl = window.location.href.split('#')[0].split('?')[0];
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: redirectUrl }
    });
    if(error) throw error;
    /* المتصفح سينتقل تلقائيًا لصفحة جوجل هنا؛ لا حاجة لكود إضافي بعد النجاح */
  } catch(err){
    if(btn) btn.disabled = false;
    showAuthMsg('تعذّر بدء الدخول عبر Google: ' + err.message, 'error');
  }
}

let forgotPasswordBusy = false;
async function forgotPassword(){
  if(forgotPasswordBusy) return;
  let email = document.getElementById('authEmail').value.trim();
  if(!email){
    email = prompt('اكتب بريدك الإلكتروني لإرسال رابط استعادة كلمة المرور:');
    if(!email) return;
    email = email.trim();
  }
  forgotPasswordBusy = true;
  try{
    const captchaToken = await getCaptchaToken('authCaptcha');
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.href.split('#')[0].split('?')[0],
      captchaToken
    });
    if(error) throw error;
    showAuthMsg('تم إرسال رابط استعادة كلمة المرور إلى بريدك الإلكتروني. افتح البريد واضغط الرابط.', 'ok');
  } catch(err){
    showAuthMsg(translateAuthError(err.message), 'error');
  } finally {
    resetCaptcha('authCaptcha');
    forgotPasswordBusy = false;
  }
}

/* شبكة أمان إضافية: لو Supabase أطلق الحدث مباشرة */
sb.auth.onAuthStateChange((event) => {
  if(event === 'PASSWORD_RECOVERY'){
    isRecoveryFlow = true;
    showRecoveryUI();
  }
});

async function updatePasswordAfterRecovery(){
  const p1 = document.getElementById('recoveryPassword').value;
  const p2 = document.getElementById('recoveryPassword2').value;
  const msg = document.getElementById('recoveryMsg');

  if(!p1 || p1.length < 6){
    msg.className = 'auth-msg error';
    msg.textContent = 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.';
    return;
  }
  const pwErr = passwordStrengthError(p1);
  if(pwErr){
    msg.className = 'auth-msg error';
    msg.textContent = pwErr;
    return;
  }
  if(p1 !== p2){
    msg.className = 'auth-msg error';
    msg.textContent = 'كلمتا المرور غير متطابقتين.';
    return;
  }

  try{
    const { error } = await sb.auth.updateUser({ password: p1 });
    if(error) throw error;
    msg.className = 'auth-msg ok';
    msg.textContent = 'تم تحديث كلمة المرور بنجاح ✓ جارٍ الدخول...';
    isRecoveryFlow = false;
    const { data } = await sb.auth.getSession();
    setTimeout(() => {
      document.getElementById('authTabs').style.display = 'flex';
      document.getElementById('authBody').style.display = 'block';
      document.getElementById('recoveryBody').style.display = 'none';
      if(data.session) onLoggedIn(data.session.user);
    }, 1200);
  } catch(err){
    msg.className = 'auth-msg error';
    msg.textContent = 'خطأ: ' + err.message;
  }
}

/* ============ الصفحة الرئيسية (لوحة المعلم) ============ */
/* الحقول الافتراضية عند أول استخدام — يقدر المعلم يحذفها أو يضيف غيرها */
const DEFAULT_PROFILE_FIELDS = [
  { label: 'المدرسة', value: '' },
  { label: 'المادة', value: '' },
  { label: 'الفصل', value: '' },
  { label: 'المنطقة/المحافظة', value: 'جدة' }
];

/* يقرأ الحقول المخصصة من بيانات المستخدم، مع دعم البيانات القديمة */
function getProfileFields(){
  const meta = (currentUser && currentUser.user_metadata) || {};

  if(Array.isArray(meta.custom_fields)) return meta.custom_fields;

  /* ترحيل تلقائي من الصيغة القديمة (school/subject/default_class) */
  const migrated = [];
  if(meta.school !== undefined) migrated.push({ label: 'المدرسة', value: meta.school || '' });
  if(meta.subject !== undefined) migrated.push({ label: 'المادة', value: meta.subject || '' });
  if(meta.default_class !== undefined) migrated.push({ label: 'الفصل', value: meta.default_class || '' });
  return migrated.length ? migrated : DEFAULT_PROFILE_FIELDS.map(f => ({ ...f }));
}

/* اختصارات للوصول لقيم شائعة (تُستخدم في الشواهد وملفات PDF) */
function getFieldValue(labelKeywords){
  const fields = getProfileFields();
  const f = fields.find(x => labelKeywords.some(k => (x.label || '').includes(k)));
  return f ? (f.value || '') : '';
}
function getProfileSchool(){ return getFieldValue(['مدرسة', 'المدرسة']); }
function getProfileSubject(){ return getFieldValue(['مادة', 'المادة', 'تخصص']); }
function getProfileClass(){ return getFieldValue(['فصل', 'الفصل', 'صف']); }
/* لا حقل مخصص لها بعد (حساب قديم) -> "جدة" افتراضيًا، قابل للتعديل يدويًا
   بإضافة حقل "المنطقة/المحافظة" من الإعدادات — تُستخدم بخطاب الإحالة السلوكية */
function getProfileRegion(){ return getFieldValue(['منطقة', 'محافظة']) || 'جدة'; }

/* ============ دورة الأداء الوظيفي (تخطيط / مراجعة نصف سنوية / تقييم) ============
   تقسيم تقريبي بحسب العام الدراسي — يمكن تعديله لاحقًا وفق تقويم الوزارة الرسمي
   التفاصيل والخطوات الرسمية منقولة من "الدليل الإرشادي لإدارة الأداء الوظيفي" الصادر عن وزارة التعليم */
const CYCLE_STAGES = {
  planning: {
    label: 'مرحلة التخطيط',
    timing: 'تبدأ مع بداية دورة الأداء (العام الدراسي)',
    steps: [
      'مناقشة المهام والأدوار والمسؤوليات والأهداف المتوقعة منك خلال دورة الأداء',
      'الاطلاع على عناصر تقييم الأداء الوظيفي',
      'تبادل الآراء والمقترحات حول معايير التقييم وآليات التطبيق',
      'تحديد فترة المتابعة والقياس',
      'تزويدك بصورة من نموذج تقييم الأداء الوظيفي',
      'اعتماد ميثاق الأداء الوظيفي'
    ]
  },
  midreview: {
    label: 'المراجعة نصف السنوية',
    timing: 'تبدأ في منتصف دورة الأداء',
    steps: [
      'استعراض مستويات الأداء التي أظهرتها',
      'تقبّل ما يُطرح من أفكار جديدة لتطوير العمل',
      'المناقشة البنّاءة وتقديم/تلقي التغذية الراجعة',
      'تقدير الإنجازات وتقديم الدعم المطلوب',
      'مناقشة نقاط القوة ومجالات التطوير',
      'الاستعانة بالأقران من ذوي الخبرة أو تبادل الزيارات',
      'اتخاذ الإجراءات التصحيحية المناسبة'
    ]
  },
  evaluation: {
    label: 'مرحلة التقييم',
    timing: 'تبدأ في نهاية العام الدراسي',
    steps: [
      'تعبئة التقييم الذاتي (لا يدخل في احتساب الدرجة النهائية)',
      'مناقشة نتائج تقييم الأداء الوظيفي وبيان أسبابها',
      'تقييم الأداء وفقًا لنموذج التقييم المعتمد بموضوعية وحيادية',
      'تحديد نقاط القوة ومجالات التطوير',
      'اعتماد التقييم وتزويدك بصورة منه',
      'يحق لك التظلم على النتيجة مرفقًا بالشواهد إن رأيت ضرورة لذلك'
    ]
  }
};

/* ============ سطر التاريخ (اليوم/هجري/الأسبوع الدراسي) — أعلى الشاشة الرئيسية ============
   الأسبوع الدراسي (dateInfoWeek) يُملأ من renderCurrentWeekWidget (app-12-calendar.js)
   عبر التقويم الرسمي — لا حساب تقريبي هنا. كان بهذا الشريط سابقًا حساب منفصل
   تقريبي لاسم الفصل ورقم أسبوع (تقسيم أيام الفصل على 19 أسبوعًا متساوية بلا
   وعي بالإجازات الفعلية)، يُنتج رقمًا مختلفًا فعليًا عن الرقم الرسمي المعروض
   بنفس الشاشة (تكرار وتناقض حقيقي اكتُشف أثناء دمج الشريط مع بطاقة "الأسبوع
   الحالي") — حُذف بالكامل، والأسبوع الرسمي وحده هو المصدر المعروض. */
function renderDateInfoBar(){
  const dayEl = document.getElementById('dateInfoDay');
  if(!dayEl) return;
  const now = new Date();

  dayEl.textContent = new Intl.DateTimeFormat('ar-SA', { weekday: 'long' }).format(now);
  document.getElementById('dateInfoHijri').textContent = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', { year: 'numeric', month: 'long', day: 'numeric' }).format(now);
}

function getCycleStageKey(date){
  const d = date || new Date();
  const m = d.getMonth() + 1; // 1-12
  if(m === 8 || m === 9 || m === 10 || m === 11) return 'planning';
  if(m === 12 || m === 1 || m === 2) return 'midreview';
  return 'evaluation'; // مارس حتى نهاية يوليو — تشمل إغلاق الدورة نهاية العام
}

/* ============================================
   (4) جولة تعريفية قصيرة — تظهر مرة واحدة فقط لأي معلم جديد
   ============================================ */
const ONBOARDING_KEY = 'shahid_onboarded_v1';

/* دالة صرفة (لا DOM ولا localStorage). أسماء الخطوات يجب أن تطابق أسماء
   التنقّل الفعلية بالتطبيق ("أدائي"/"الشواهد"/"التقييم الذاتي") — الجولة
   أول ما يراه المعلم الجديد، فذكر اسم لا يجده بأي زر يربكه من البداية. */
function getOnboardingSteps(){
  return [
    { title: 'مرحبًا بك في شاهد 👋', body: 'أداة بسيطة تساعدك على توثيق شواهد أدائك الوظيفي، على مدار العام.' },
    { title: '١. أدائي', body: 'ابدأ من بطاقة "أدائي" بالرئيسية — حدّد لكل عنصر أداء المستوى الذي تستهدفه وعدد الشواهد التي تنوي توثيقها. اختياري، لكنه يوجّه توثيقك.' },
    { title: '٢. الشواهد', body: 'وثّق أعمالك اليومية بالصور والوصف من زر "+ شاهد جديد" بالرئيسية، وتجدها كلها في تبويب "الشواهد". فيه نماذج جاهزة توفّر عليك وقت الكتابة.' },
    { title: '٣. التقييم الذاتي', body: 'في نهاية الدورة، قيّم نفسك من "أدائي ← التقييم الذاتي" واستعد لجلسة التقييم مع مديرك — وصدّر كل شيء كملف PDF جاهز.' }
  ];
}

let _onboardStep = 0;
let _onboardSteps = [];

function maybeShowOnboardingTour(){
  if(typeof custWizard !== 'undefined' && custWizard) return; /* أسئلة أول دخول أولًا */
  try{
    if(localStorage.getItem(ONBOARDING_KEY)) return;
  } catch(e){ return; }
  _onboardStep = 0;
  _onboardSteps = getOnboardingSteps();
  showOnboardingStep();
}

function showOnboardingStep(){
  const s = _onboardSteps[_onboardStep];
  const isLast = _onboardStep === _onboardSteps.length - 1;
  showInfoModal(`
    <div style="text-align:center;">
      <h3 style="margin:0 0 10px;font-size:16px;color:var(--navy);">${escapeHtml(s.title)}</h3>
      <p style="font-size:13px;color:#413D33;line-height:1.9;margin:0 0 16px;">${escapeHtml(s.body)}</p>
      <div style="display:flex;justify-content:center;gap:6px;margin-bottom:14px;">
        ${_onboardSteps.map((_, i) => `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${i === _onboardStep ? 'var(--gold)' : 'var(--line)'};"></span>`).join('')}
      </div>
      <button class="btn btn-primary" style="width:100%;justify-content:center;" onclick="advanceOnboarding()">${isLast ? 'ابدأ الاستخدام' : 'التالي'}</button>
    </div>`, '340px');

  const cancelBtn = document.getElementById('confirmCancelBtn');
  if(cancelBtn){
    cancelBtn.textContent = 'تخطي الجولة';
    /* نضمن تسجيل "تمت الجولة" حتى لو ضغط تخطي مباشرة، لا فقط عند الإكمال */
    cancelBtn.addEventListener('click', () => {
      try{ localStorage.setItem(ONBOARDING_KEY, '1'); } catch(e){}
    }, { once: true });
  }
}

function advanceOnboarding(){
  _onboardStep++;
  if(_onboardStep >= _onboardSteps.length){
    finishOnboarding();
  } else {
    showOnboardingStep();
  }
}

function finishOnboarding(){
  try{ localStorage.setItem(ONBOARDING_KEY, '1'); } catch(e){}
  const cancelBtn = document.getElementById('confirmCancelBtn');
  if(cancelBtn) cancelBtn.click();
}

function showInfoModal(bodyHtml, maxWidth){
  document.getElementById('confirmMsg').innerHTML = bodyHtml;
  document.getElementById('confirmCancelBtn').style.display = ''; /* بعض النوافذ (اتفاق المتابعة) تخفي زر الإغلاق */
  document.getElementById('confirmOkBtn').style.display = 'none';
  document.getElementById('confirmCancelBtn').textContent = 'إغلاق';
  document.getElementById('confirmModal').style.display = 'flex';
  document.getElementById('confirmModal').querySelector('.confirm-box').style.maxWidth = maxWidth || '480px';

  const cancelBtn = document.getElementById('confirmCancelBtn');
  const closeHandler = () => {
    document.getElementById('confirmModal').style.display = 'none';
    document.getElementById('confirmOkBtn').style.display = 'inline-block';
    document.getElementById('confirmCancelBtn').textContent = 'إلغاء';
    document.getElementById('confirmMsg').innerHTML = '';
    document.getElementById('confirmModal').querySelector('.confirm-box').style.maxWidth = '';
    cancelBtn.removeEventListener('click', closeHandler);
  };
  cancelBtn.addEventListener('click', closeHandler);
}

function showPhaseInfoModal(){
  const currentKey = getCycleStageKey();
  const order = ['planning', 'midreview', 'evaluation'];
  const body = order.map(key => {
    const s = CYCLE_STAGES[key];
    const isCurrent = key === currentKey;
    const stepsHtml = s.steps.length
      ? '<ul style="margin:8px 0 0;padding-right:18px;font-size:12.5px;line-height:1.9;color:#413D33;">' +
        s.steps.map(st => `<li>${escapeHtml(st)}</li>`).join('') + '</ul>'
      : '';
    return `
      <div style="border:1px solid ${isCurrent ? 'var(--gold)' : 'var(--line)'};background:${isCurrent ? '#F4F0E4' : '#fff'};padding:14px 16px;margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-weight:800;color:var(--navy);font-size:14px;">${escapeHtml(s.label)}${isCurrent ? ' <span style="font-size:10.5px;color:var(--gold);">(المرحلة الحالية)</span>' : ''}</span>
          <span style="font-size:11px;color:var(--muted);">${escapeHtml(s.timing)}</span>
        </div>
        ${stepsHtml}
      </div>`;
  }).join('');

  showInfoModal(`
    <div style="text-align:right;">
      <p style="font-size:12px;color:var(--muted);margin:0 0 14px;">حسب "الدليل الإرشادي لإدارة الأداء الوظيفي" الصادر عن وزارة التعليم:</p>
      ${body}
    </div>`, '480px');
}

function showPlanNoteInfo(){
  showInfoModal(`
    <div style="text-align:right;">
      <h3 style="margin:0 0 12px;font-size:15px;color:var(--navy);">مساعدك لتحقيق المستوى المستهدف لعناصر الأداء الوظيفي</h3>

      <p style="font-size:12.5px;line-height:1.95;color:#413D33;margin:0 0 10px;">
        الوزارة حدّدت لك مسبقًا <b>11 عنصر تقييم ثابتة</b> بأوزان جاهزة — أنت لا تضع أهدافًا رقمية جديدة.
      </p>

      <p style="font-size:12.5px;line-height:1.95;color:#413D33;margin:0 0 10px;">
        يوجد فعلًا <b>جلسة تخطيط رسمية</b> معتمدة (الأسئلة الشائعة الرسمية، إدارة الأداء الوظيفي، الإصدار الثاني 2026م): يتفق فيها المعلم مع مديره المباشر على الأداء المتوقع خلال العام، ويطّلع على نموذج التقييم في نظام فارس. لكنها <b>مناقشة واتفاق</b>، لا صياغة أهداف وأوزان جديدة.
      </p>

      <p style="font-size:12.5px;line-height:1.95;color:#413D33;margin:0;">
        خطتك هنا <b>ليست بديلًا عن ذلك ولا تُرفع لفارس</b> — هي أداتك الشخصية لتستعد لتلك الجلسة: تدخلها وأنت عارف أي مستوى تستهدفه في كل عنصر، وكم شاهدًا تنوي توثيقه. العدد والمستوى قرارك الشخصي، ولا يفرضهما النظام.
      </p>
    </div>`, '440px');
}

function showSettings(section){
  hideAllMainViews();
  setActiveBottomTab(null);
  document.getElementById('settingsView').style.display = 'block';
  const meta = (currentUser && currentUser.user_metadata) || {};
  document.getElementById('peName').value = meta.full_name || '';
  renderCustomFields(getProfileFields());
  document.getElementById('profileMsg').textContent = '';
  document.getElementById('peNewEmail').placeholder = 'الحالي: ' + (currentUser.email || '');
  document.getElementById('peNewEmail').value = '';
  document.getElementById('peCurrentPassword').value = '';
  document.getElementById('peNewPassword').value = '';
  document.getElementById('peNewPassword2').value = '';
  document.getElementById('peNewPwBox').style.display = 'none';
  document.getElementById('emailChangeMsg').textContent = '';
  document.getElementById('passwordChangeMsg').textContent = '';
  document.getElementById('peDutyType').value = dutyType;
  document.getElementById('dutyTypeMsg').textContent = '';
  document.getElementById('calRegionSelect').value = calendarRegion || '';
  showSettingsSection(section || 'menu');
}

/* تعديل نوع التكليف الإضافي من الإعدادات — عبر الدالة المضبوطة set_duty_type
   (لا تحديث مباشر على profiles، ولا عبر sb.auth.updateUser لأن saveProfile لا
   يلمس هذا الحقل أصلًا، تجنّبًا لتعارضه مع مُحفّز مزامنة user_metadata) */
async function saveDutyType(duty){
  const sel = document.getElementById('peDutyType');
  const msg = document.getElementById('dutyTypeMsg');
  const uid = currentUser.id; // نلتقط هوية المستخدم الحالي قبل الانتظار — لو سجّل خروجًا ودخل مستخدم آخر قبل اكتمال الطلب، لا نطبّق النتيجة على المستخدم الجديد
  const previousDuty = dutyType;
  sel.disabled = true;
  try{
    const { error } = await sb.rpc('set_duty_type', { target_user_id: uid, duty });
    if(error) throw error;
    if(!currentUser || currentUser.id !== uid) return; // تغيّر المستخدم الحالي أثناء الانتظار — تجاهل التطبيق على الحالة الجديدة
    dutyType = duty;
    applyStaffRoleVisibility(); // إظهار/إخفاء ميزات "إدارة الصف" ونحوها فورًا لو تحوّل من/إلى وكيل مدرسة
    await loadPerformanceElements(); // إعادة حساب DB_ELEMENTS فورًا بالعناصر/الأوزان الجديدة
    const label = (DUTY_TYPES.find(d => d.value === duty) || {}).label || duty;
    msg.className = 'save-msg';
    msg.textContent = `تم ضبط تكليفك: ${label}`;
    showToast(`تم ضبط تكليفك: ${label}`, 'ok');
  } catch(err){
    if(currentUser && currentUser.id === uid) sel.value = previousDuty; // التراجع عن التغيير البصري لأن الحفظ فشل
    msg.className = 'save-msg error';
    msg.textContent = 'تعذّر الحفظ: ' + err.message;
  } finally {
    sel.disabled = false;
  }
}

function showSettingsSection(name){
  const ids = { menu: 'settingsMenu', customize: 'settingsCustomizeBody', profile: 'settingsProfileBody', security: 'settingsSecurityBody', data: 'settingsDataBody', about: 'settingsAboutBody', trash: 'settingsTrashBody', connector: 'settingsConnectorBody', calendarFeed: 'settingsCalendarFeedBody' };
  Object.values(ids).forEach(id => { document.getElementById(id).style.display = 'none'; });
  document.getElementById(ids[name] || ids.menu).style.display = 'block';
  if(name === 'security') applyPasswordSectionMode();
}

/* ============ موصل الذكاء الاصطناعي (رموز وصول شخصية، قراءة فقط) ============
   الرمز الخام يُولَّد ويُعرض للمعلم مرة واحدة فقط، ولا يُخزَّن بالقاعدة إلا
   بصيغته المُجزّأة (SHA-256) — بنفس منطق مفاتيح الوصول الشخصية المعتاد
   (GitHub/Vercel وغيرها): فقدان الرمز يعني توليد رمز جديد، لا استرجاعه. */
function showConnectorSettings(){
  showSettingsSection('connector');
  loadConnectorTokens();
}

async function loadConnectorTokens(){
  const box = document.getElementById('connectorTokensList');
  box.textContent = 'جارٍ التحميل...';
  const { data, error } = await sb.from('personal_access_tokens')
    .select('id, label, token_prefix, created_at, last_used_at, revoked_at, expires_at')
    .eq('user_id', currentUser.id)
    .order('created_at', { ascending: false });
  if(error){ box.textContent = 'تعذّر تحميل الرموز: ' + error.message; return; }
  renderConnectorTokens(data || []);
}

function renderConnectorTokens(tokens){
  const box = document.getElementById('connectorTokensList');
  if(!tokens.length){ box.innerHTML = '<p style="margin:0;">لا يوجد أي رمز حتى الآن.</p>'; return; }
  box.innerHTML = tokens.map(t => {
    const expired = t.expires_at && new Date(t.expires_at).getTime() < Date.now();
    const active = !t.revoked_at && !expired;
    const created = new Date(t.created_at).toLocaleDateString('ar-SA');
    const lastUsed = t.last_used_at ? new Date(t.last_used_at).toLocaleDateString('ar-SA') : 'لم يُستخدم بعد';
    const expiryText = t.expires_at ? `— ينتهي: ${new Date(t.expires_at).toLocaleDateString('ar-SA')}` : '— بلا انتهاء';
    let statusBadge = '';
    if(t.revoked_at) statusBadge = ' — <b style="color:#B23A3A;">مُلغى</b>';
    else if(expired) statusBadge = ' — <b style="color:#B23A3A;">منتهي الصلاحية</b>';
    return `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line);">
      <div>
        <div style="font-weight:700;color:var(--navy);">${escapeHtml(t.label)} ${isWriteConnectorToken(t) ? '<span style="background:#B23A3A;color:#fff;font-size:10px;padding:1px 6px;font-weight:700;">تعديل</span>' : '<span style="background:#E6E2D6;color:#413D33;font-size:10px;padding:1px 6px;">قراءة</span>'} <span style="font-family:monospace;color:var(--muted);font-weight:400;">${escapeHtml(t.token_prefix)}…</span></div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px;">أُنشئ: ${created} ${escapeHtml(expiryText)} — آخر استخدام: ${escapeHtml(lastUsed)}${statusBadge}</div>
      </div>
      ${active ? `<button class="btn btn-outline" style="padding:5px 12px;font-size:11px;border-color:#B23A3A;color:#B23A3A;flex-shrink:0;" onclick="revokeConnectorToken('${t.id}')">إلغاء</button>` : ''}
    </div>`;
  }).join('');
}

/* kind: 'read' (shahid_pat_ — قراءة فقط) أو 'write' (shahid_rw_ — قراءة وتعديل).
   الخادم يستنتج الصلاحية من بادئة الرمز، والبادئة جزء من التجزئة المحفوظة،
   فلا يمكن ترقية رمز قراءة إلى تعديل. */
function generateRandomToken(kind){
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return (kind === 'write' ? 'shahid_rw_' : 'shahid_pat_') + b64;
}

const isWriteConnectorToken = t => !!t && String(t.token_prefix || '').startsWith('shahid_rw_');

async function sha256Hex(text){
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/* الحد الأقصى للرموز الفعّالة معًا (نفس سقف موصل مصحح) — يحدّ ضرر تراكم
   روابط منسية. فحص بالمتصفح فقط (الجدول يُدرَج منه مباشرة)، وهو حماية
   من النسيان لا حاجز أمني. */
const MAX_ACTIVE_CONNECTOR_TOKENS = 5;
/* روابط التعديل أخطر: سقف أصغر وصلاحية قصيرة ثابتة (لا "بلا انتهاء") */
const MAX_ACTIVE_WRITE_TOKENS = 2;
const WRITE_TOKEN_DAYS = 30;

/* رابط الموصل الكامل الذي يلصقه المعلم بخانة "إضافة موصل مخصص" في المساعد
   (الخانة تقبل عنوانًا فقط، فالرمز يُحمَل داخله كـ?key=) */
function buildConnectorLink(rawToken){
  return location.origin + '/api/mcp?key=' + rawToken;
}

function copyConnectorLink(){
  const el = document.getElementById('connectorLinkBox');
  const text = el ? el.textContent : '';
  navigator.clipboard.writeText(text).then(() => showToast('تم نسخ الرابط', 'ok'), () => showToast('حدّد الرابط وانسخه بيدك', 'error'));
}

async function generateConnectorToken(kind){
  const isWrite = kind === 'write';
  const btn = document.getElementById(isWrite ? 'genWriteTokenBtn' : 'genTokenBtn');
  const otherBtn = document.getElementById(isWrite ? 'genTokenBtn' : 'genWriteTokenBtn');
  if(btn.disabled) return;
  if(isWrite){
    const okWrite = await showConfirm('رابط "القراءة والتعديل" يسمح للمساعد بتعديل الحضور والغياب والدرجات وتسليم الواجبات وأنشطة تحسين الدرجات وإضافة ملاحظات ومهام — على بيانات طلاب قاصرين. كل تعديل يُعرض عليك للموافقة قبل حفظه ويُسجَّل في سجل التدقيق، ولا يمكنه الحذف. ينتهي الرابط بعد ' + WRITE_TOKEN_DAYS + ' يومًا. هل تريد المتابعة؟');
    if(!okWrite) return;
  }
  btn.disabled = true;
  if(otherBtn) otherBtn.disabled = true;
  try{
    const { data: existing, error: eList } = await sb.from('personal_access_tokens')
      .select('revoked_at, expires_at, token_prefix')
      .eq('user_id', currentUser.id);
    if(eList) throw eList;
    const activeRows = (existing || []).filter(t => !t.revoked_at && !(t.expires_at && new Date(t.expires_at).getTime() < Date.now()));
    if(activeRows.length >= MAX_ACTIVE_CONNECTOR_TOKENS){
      showToast(`وصلت الحد (${MAX_ACTIVE_CONNECTOR_TOKENS} روابط فعّالة). ألغِ رابطًا قديمًا ثم أعد المحاولة.`, 'error');
      return;
    }
    if(isWrite && activeRows.filter(isWriteConnectorToken).length >= MAX_ACTIVE_WRITE_TOKENS){
      showToast(`وصلت الحد (${MAX_ACTIVE_WRITE_TOKENS} روابط تعديل فعّالة). ألغِ رابط تعديل قديمًا ثم أعد المحاولة.`, 'error');
      return;
    }
    const raw = generateRandomToken(kind);
    const hash = await sha256Hex(raw);
    const prefix = raw.slice(0, 18);
    const expiryDays = isWrite ? WRITE_TOKEN_DAYS : parseInt(document.getElementById('connectorExpirySelect').value, 10);
    const expiresAt = expiryDays ? new Date(Date.now() + expiryDays * 86400000).toISOString() : null;
    const { error } = await sb.from('personal_access_tokens').insert({
      user_id: currentUser.id,
      label: isWrite ? 'موصل الذكاء الاصطناعي (قراءة وتعديل)' : 'موصل الذكاء الاصطناعي',
      token_hash: hash,
      token_prefix: prefix,
      expires_at: expiresAt
    });
    if(error) throw error;
    showInfoModal(`
      <div style="text-align:right;">
        <h3 style="margin:0 0 10px;font-size:15px;color:var(--navy);">${isWrite ? 'رابط الموصل الخاص بك (قراءة وتعديل)' : 'رابط الموصل الخاص بك'}</h3>
        ${isWrite ? `<p style="font-size:12px;color:#B23A3A;line-height:1.8;margin:0 0 10px;font-weight:700;">هذا الرابط يستطيع التعديل: الحضور والغياب، الدرجات اليدوية، تسليم الواجبات، درجات المهام الأدائية، أنشطة تحسين الدرجات ودرجاتها، الملاحظات الإيجابية، ومهامك الشخصية. كل تعديل يُعرض عليك قبل الحفظ ويُسجَّل، ولا حذف إطلاقًا. ينتهي بعد ${WRITE_TOKEN_DAYS} يومًا.</p>` : ''}
        <p style="font-size:12px;color:#B23A3A;line-height:1.8;margin:0 0 10px;">
          ⚠ يظهر مرة واحدة فقط. من يملك الرابط يقرأ بيانات حسابك التالية (أسماء الطلاب ودرجاتهم وحضورهم)، فلا ترسله لأحد. تستطيع إلغاءه في أي وقت من هذه الشاشة.
        </p>
        <div style="background:#F1EEE6;padding:10px;font-family:monospace;font-size:12px;word-break:break-all;user-select:all;margin-bottom:10px;direction:ltr;text-align:left;" id="connectorLinkBox">${escapeHtml(buildConnectorLink(raw))}</div>
        <button class="btn btn-outline" style="width:100%;justify-content:center;margin-bottom:12px;" onclick="copyConnectorLink()">📋 نسخ الرابط</button>
        <div style="font-size:12px;line-height:1.9;color:#413D33;background:#FBF8F0;padding:10px;margin-bottom:10px;">
          <b>ما الذي يقرؤه مساعدك؟</b>
          <ul style="margin:4px 0 0;padding-inline-start:18px;">
            <li>خطتك وشواهدك وتقييمك الذاتي</li>
            <li>أسماء طلابك ودرجاتهم وحضورهم وغيابهم وواجباتهم ومهامهم</li>
            <li>مخالفاتهم السلوكية وحالاتهم الأكاديمية ومتابعاتهم وملاحظاتك عليهم (الملاحظات الخاصة لا تُقرأ إلا بطلب صريح)</li>
            <li>جدولك ودروسك وبرامجك وخطط دروسك ومهامك</li>
          </ul>
          <div style="margin-top:4px;color:var(--muted);">${isWrite ? 'قراءة وتعديل محدود (بمعاينة وموافقة) — بلا حذف.' : 'قراءة فقط — لا يضيف ولا يعدّل ولا يحذف شيئًا.'}</div>
        </div>
        <div style="font-size:12px;line-height:1.9;color:#413D33;">
          <b>كيف تضيفه؟</b><br>
          ١ افتح تطبيق المساعد ← الإعدادات ← الموصلات ← إضافة موصل مخصص.<br>
          ٢ الصق الرابط في خانة عنوان الخادم، واترك خانات OAuth فارغة.<br>
          ٣ جرّب بعدها: «اعرض لي خطتي وشواهدي في شاهد».
        </div>
      </div>`, '420px');
    await loadConnectorTokens();
  } catch(err){
    showToast('تعذّر إنشاء الرابط: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    if(otherBtn) otherBtn.disabled = false;
  }
}

async function revokeConnectorToken(id){
  const ok = await showConfirm('إلغاء هذا الرمز؟ أي مساعد ذكاء اصطناعي يستخدمه سيتوقف عن العمل فورًا.');
  if(!ok) return;
  try{
    const { error } = await sb.from('personal_access_tokens')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', currentUser.id);
    if(error) throw error;
    await loadConnectorTokens();
    showToast('تم إلغاء الرمز', 'ok');
  } catch(err){
    showToast('تعذّر الإلغاء: ' + err.message, 'error');
  }
}

/* ============ مركز المخاطر ============ */
/* موقوف حتى إشعار آخر (بطلب صاحب التطبيق): الجرس 🔔 مخفي ولا تُفحص تنبيهاته.
   الكود باقٍ كما هو — إعادته = true هنا */
const RISK_CENTER_ON = false;
function riskCenterOn(){ return RISK_CENTER_ON; }
(function(){ const b = document.getElementById('riskNavBtn'); if(b && !RISK_CENTER_ON) b.style.display = 'none'; })();

async function showRiskCenter(){
  if(!riskCenterOn()) return;
  hideAllMainViews();
  setActiveBottomTab('risk');
  document.getElementById('riskView').style.display = 'block';
  await Promise.all([buildPerformanceRisks(), buildDataRisks()]);
}

function daysSince(dateStr){
  return (Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24);
}

/* يشغّل مصفوفة استعلامات معًا، ويتحقق من عدم وجود أي خطأ ضمنها فعليًا — لا
   يكفي فحص data فقط، لأن استعلامًا فاشلًا (خطأ شبكة، أو Supabase "بارد" لم
   يستيقظ بعد) يُرجع data:null بلا رمي استثناء، فيبدو كـ"لا توجد بيانات/لا
   تنبيهات" خطأً بدل "فشل الفحص". عند فشل أي استعلام، نعيد الكل مرة واحدة بعد
   مهلة قصيرة (كافية غالبًا لتجاوز فترة الاستيقاظ) قبل التسليم بالفشل — وحينها
   يُبقي المستدعي المحتوى المعروض حاليًا كما هو بدل استبداله بـ"لا تنبيهات ✓"
   خاطئة (نفس المبدأ المطبَّق في loadPlan). */
async function runQueriesWithRetry(queryFactories){
  const runAll = () => Promise.all(queryFactories.map(f => f()));
  let results = await runAll();
  let hadError = results.some(r => r.error);
  if(hadError){
    await new Promise(r => setTimeout(r, 1500));
    results = await runAll();
    hadError = results.some(r => r.error);
  }
  return { ok: !hadError, results };
}

function riskRow(level, text, actionLabel, actionFn){
  const colors = { high: '#8A2C2C', medium: '#6B5420', low: '#2C4A72' };
  const bgs = { high: '#FBEAEA', medium: '#FBF3E6', low: '#EDF1F7' };
  const c = colors[level] || colors.low;
  const bg = bgs[level] || bgs.low;
  const btnId = 'riskBtn' + Math.random().toString(36).slice(2, 9);
  window['_' + btnId] = actionFn;
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 12px;border-bottom:1px solid var(--line);background:${bg};">
    <span style="font-size:12.5px;color:${c};flex:1;">${escapeHtml(text)}</span>
    ${actionFn ? `<button class="btn btn-outline" style="padding:4px 10px;font-size:11px;flex-shrink:0;" onclick="window._${btnId}()">${actionLabel || 'اذهب'}</button>` : ''}
  </div>`;
}

async function buildPerformanceRisks(){
  const box = document.getElementById('riskPerfBody');
  try{
    await loadPlan();
    const elements = getElementsOrder();
    const end = getCycleEndDate();
    const daysLeft = Math.max(0, Math.round((end - new Date()) / (1000 * 60 * 60 * 24)));
    const cycleNearEnd = daysLeft <= 45;

    const rows = [];
    elements.forEach(e => {
      const w = getElementWeight(e.key);
      if(!w) return;
      const target = (myPlan[e.key] || {}).target_count || 0;
      const done = planShahidCounts[e.key] || 0;
      const ratio = target > 0 ? Math.min(1, done / target) : (done > 0 ? 1 : 0);

      if(ratio < 0.5 && w >= 10){
        rows.push({
          level: cycleNearEnd ? 'high' : 'medium',
          text: `"${e.label}" (وزن ${w}%) — ${target > 0 ? `أنجزت ${done} من ${target} فقط` : 'بلا توثيق بعد'}${cycleNearEnd ? ` — تبقّى ${daysLeft} يومًا فقط على نهاية الدورة` : ''}`,
          action: () => showPlan()
        });
      }
    });

    rows.sort((a, b) => (a.level === 'high' ? -1 : 1) - (b.level === 'high' ? -1 : 1));
    updateRiskBadges();

    box.innerHTML = rows.length
      ? rows.map(r => riskRow(r.level, r.text, 'اذهب للخطة', r.action)).join('')
      : '<div class="empty-state">لا تنبيهات أداء بارزة حاليًا ✓</div>';
  } catch(e){
    box.innerHTML = '<div class="empty-state">تعذّر فحص عناصر الأداء</div>';
  }
}

async function buildDataRisks(){
  const box = document.getElementById('riskDataBody');
  const rows = [];

  if(!getProfileSchool() || !getProfileSubject()){
    rows.push({
      level: 'low',
      text: 'الملف الشخصي ناقص (المدرسة أو المادة غير معبّأة) — يؤثر على دقة الخطابات والتقارير',
      action: () => showSettings('profile')
    });
  }

  /* مفتاح خاص بالمستخدم الحالي — على جهاز مشترك بين أكثر من حساب، مفتاح
     عام واحد كان يعني أن نسخة أحدهم الاحتياطية "تُريح" تنبيه حساب آخر لم
     يعمل نسخة قط. */
  const lastBackup = localStorage.getItem('last_personal_backup_ts:' + currentUser.id);
  const backupDays = lastBackup ? daysSince(lastBackup) : null;
  if(!lastBackup || backupDays > 30){
    rows.push({
      level: backupDays > 60 ? 'medium' : 'low',
      text: lastBackup ? `آخر نسخة احتياطية شخصية منذ ${Math.round(backupDays)} يومًا` : 'لا توجد نسخة احتياطية شخصية مسجّلة بعد',
      action: () => showSettings('data')
    });
  }

  rows.sort((a, b) => (a.level === 'medium' ? -1 : 1) - (b.level === 'medium' ? -1 : 1));
  updateRiskBadges();

  box.innerHTML = rows.length
    ? rows.map(r => riskRow(r.level, r.text, 'اذهب', r.action)).join('')
    : '<div class="empty-state">لا تنبيهات بيانات حاليًا ✓</div>';
}

let _riskBadgeDebounce = null;
function updateRiskBadges(){
  if(_riskBadgeDebounce) clearTimeout(_riskBadgeDebounce);
  _riskBadgeDebounce = setTimeout(() => {
    const boxes = ['riskPerfBody', 'riskDataBody'];
    let count = 0;
    boxes.forEach(id => {
      const el = document.getElementById(id);
      if(el && !el.querySelector('.empty-state') && !el.querySelector('.loading-state')){
        count += el.children.length;
      }
    });
    const navBadge = document.getElementById('riskNavBadge');
    if(navBadge){
      if(count > 0){ navBadge.style.display = 'block'; navBadge.textContent = count > 9 ? '9+' : String(count); }
      else { navBadge.style.display = 'none'; }
    }
  }, 300);
}

