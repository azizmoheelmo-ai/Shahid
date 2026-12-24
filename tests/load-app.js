'use strict';
/* ============================================================
   أداة تحميل تطبيق "شاهد" داخل بيئة اختبار (Node.js)
   ------------------------------------------------------------
   الهدف: تنفيذ سكربت index.html *الفعلي* (نفس الكود المنشور، بدون نسخ أو
   إعادة كتابة أي منطق) داخل بيئة معزولة (vm) توفّر واجهات DOM/متصفح وهمية
   كافية لتشغيل كود التحميل الأولي (top-level) بدون أخطاء، حتى نقدر نستدعي
   الدوال "الصرفة" منه مباشرة بالاختبارات ونتأكد إنها فعلاً تطابق الكود
   المنشور — بدل اختبار نسخة منفصلة قد تنحرف عن التطبيق الحقيقي بمرور الوقت.

   ملاحظة مهمة: الدوال المعرَّفة بصيغة `function name(){}` بأعلى المستوى
   تُصبح خصائص فعلية على كائن الـ sandbox (نفس سلوك المتصفح مع window)،
   لذلك تُستدعى مباشرة كـ sandbox.escapeHtml(...) إلخ. أما متغيرات
   `let`/`const` بأعلى المستوى فلا تظهر كخصائص على sandbox (نفس سلوك
   المتصفح مع window) — الوصول لها ممكن فقط عبر vm.runInContext إضافي
   بنفس الـ context، وهذا غير مستخدم حاليًا لأن كل الدوال المختبَرة هنا
   لا تعتمد على حالة عامة متغيّرة (pure أو شبه-pure).
   ============================================================ */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* عنصر DOM وهمي "متسامح" — أي قراءة خاصية غير معروفة تُعيد قيمة آمنة بدل
   رمي استثناء، وأي نداء دالة غير معروف يكون no-op. يكفي لتشغيل كود تحميل
   الصفحة الأولي (تعريف الدوال) دون الحاجة لمحاكاة DOM حقيقي كامل. */
function makeFakeElement() {
  const store = { style: {}, dataset: {}, classList: makeClassList(), selectedIndex: 0 };
  const handler = {
    get(target, prop) {
      if (prop in store) return store[prop];
      if (prop === 'addEventListener' || prop === 'removeEventListener') return () => {};
      if (['appendChild', 'removeChild', 'remove', 'click', 'focus', 'blur', 'scrollIntoView', 'submit'].includes(prop)) {
        return () => {};
      }
      if (['getAttribute'].includes(prop)) return () => null;
      if (['setAttribute', 'removeAttribute'].includes(prop)) return () => {};
      if (prop === 'hasAttribute') return () => false;
      if (prop === 'querySelector') return () => makeFakeElement();
      if (prop === 'querySelectorAll') return () => [];
      if (prop === 'closest') return () => null;
      if (['value', 'textContent', 'innerText'].includes(prop)) return '';
      if (prop === 'innerHTML') return '';
      // خيار وهمي واحد كافٍ حتى لا ينهار كود يقرأ options[selectedIndex] عند التحميل الأولي
      if (prop === 'options') return [makeFakeElement()];
      if (['children', 'files'].includes(prop)) return [];
      if (prop === Symbol.toPrimitive || prop === 'toString') return () => '[FakeElement]';
      return undefined;
    },
    set(target, prop, value) {
      store[prop] = value;
      return true;
    },
  };
  return new Proxy({}, handler);
}

function makeClassList() {
  const classes = new Set();
  return { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), contains: (c) => classes.has(c), toggle: (c) => (classes.has(c) ? classes.delete(c) : classes.add(c)) };
}

/* عميل Supabase وهمي — لا يُستدعى فعليًا بأي من اختبارات الدوال الصرفة،
   فقط يلزم لمنع رمي استثناء عند `supabase.createClient(...)` بأعلى الملف */
function makeFakeSupabaseClient() {
  const chain = {
    select() { return chain; }, eq() { return chain; }, neq() { return chain; },
    order() { return chain; }, limit() { return chain; }, range() { return chain; },
    is() { return chain; }, in() { return chain; }, lt() { return chain; }, gt() { return chain; },
    insert() { return chain; }, update() { return chain; }, upsert() { return chain; }, delete() { return chain; },
    maybeSingle: async () => ({ data: null, error: null }),
    then(resolve) { resolve({ data: [], error: null }); return Promise.resolve({ data: [], error: null }); },
  };
  return {
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithPassword: async () => ({ data: null, error: null }),
      signInWithOAuth: async () => ({ data: null, error: null }),
      signUp: async () => ({ data: null, error: null }),
      signOut: async () => ({ error: null }),
      getSession: async () => ({ data: { session: null } }),
      setSession: async () => ({ error: null }),
      updateUser: async () => ({ error: null }),
      resetPasswordForEmail: async () => ({ error: null }),
    },
    from: () => chain,
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: '' } }), remove: async () => ({ error: null }) }) },
    rpc: async () => ({ data: null, error: null }),
  };
}

/* يجمع كود التطبيق الفعلي كما يُحمَّل فعليًا بالمتصفح:
   - محتوى أي وسم <script> داخلي (بدون src)، أو
   - محتوى ملفات <script src="..."> محلية (نفس الأصل)، بنفس ترتيب ورودها
     بالملف تمامًا — التطبيق مقسَّم لعدة ملفات JS مرتّبة بـ app/ (راجع
     index.html)، وهذا يضمن أن الاختبارات تعكس دومًا نفس ترتيب التحميل
     الحقيقي بدل الاعتماد على قائمة ملفات مكرَّرة يدويًا قد تنحرف عن الواقع. */
function extractAppScript(htmlDir, html) {
  const matches = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
  const parts = [];
  for (const [, attrsStr, body] of matches) {
    const srcMatch = attrsStr.match(/\bsrc=["']([^"']+)["']/);
    if (!srcMatch) {
      if (body.trim()) parts.push(body);
      continue;
    }
    const src = srcMatch[1];
    if (/^https?:\/\//.test(src) || /^(\.\/)?vendor\//.test(src)) continue; // مكتبة خارجية أو محلية (vendor/) — غير مطلوبة لهذه الاختبارات، وعميل Supabase وهمي
    parts.push(fs.readFileSync(path.join(htmlDir, src), 'utf-8'));
  }
  if (!parts.length) throw new Error('لم يُعثر على أي كود تطبيق (لا <script> داخلي ولا ملفات محلية) بـ index.html');
  return parts.join('\n');
}

/* يحمّل ويشغّل تطبيق شاهد، ويُرجع كائن sandbox — استدعِ الدوال المُعرَّفة
   بصيغة function عليه مباشرة، مثل: app.escapeHtml('<b>')
   opts.supabaseClient: عميل Supabase وهمي بديل (بدل makeFakeSupabaseClient
   الافتراضي) — يفيد لاختبار سلوك عند فشل استعلام معيّن، دون التأثير على بقية
   الاختبارات التي لا تمرّره. */
function loadApp(opts) {
  const htmlDir = path.join(__dirname, '..');
  const htmlPath = path.join(htmlDir, 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf-8');
  const script = extractAppScript(htmlDir, html);

  /* عنصر واحد ثابت لكل id عبر كل نداءات getElementById بنفس الجلسة (كسلوك
     المتصفح الحقيقي تمامًا) — ضروري لاختبار أي حالة سباق يفحص فيها كود
     التطبيق نفسه حالة عنصر (مثل style.display) كان اختبار آخر قد عدّلها على
     نفس id مسبقًا؛ بدون هذا الكاش كل نداء getElementById كان يُرجع عنصرًا
     جديدًا منفصلًا فيضيع أي تعديل سابق. */
  const elementCache = new Map();
  function getCachedElement(id){
    if(!elementCache.has(id)) elementCache.set(id, makeFakeElement());
    return elementCache.get(id);
  }
  const fakeDocument = {
    getElementById: (id) => getCachedElement(id),
    createElement: () => makeFakeElement(),
    querySelector: () => makeFakeElement(),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    body: makeFakeElement(),
    documentElement: makeFakeElement(),
  };

  const sandbox = {
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: (id) => clearTimeout(id),
    URLSearchParams,
    Promise, Date, Math, JSON, Array, Object, String, Number, Boolean, RegExp, Map, Set, Symbol,
    document: fakeDocument,
    navigator: { onLine: true, canShare: undefined, share: undefined, serviceWorker: undefined },
    location: Object.assign({ protocol: 'file:', hash: '', pathname: '/index.html', href: 'file:///index.html' }, (opts && opts.location) || {}),
    history: { replaceState: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    open: () => {},
    window: undefined, // يُملأ أدناه بعد الإنشاء (يشير لنفس sandbox)
    /* يسجّل آخر استدعاء (url, key, options) — يتيح للاختبارات التحقق من أي
       schema اختارها التطبيق (public/staging) بدل قراءة متغيّر داخلي. */
    supabase: {
      createClient: (...args) => {
        sandbox.__lastCreateClientArgs = args;
        return (opts && opts.supabaseClient) || makeFakeSupabaseClient();
      }
    },
    localStorage: makeFakeStorage(),
    /* URL حقيقية (قابلة للإنشاء بـ new URL(...) لتحليل الروابط) مع إبقاء دالتي الـblob وهميتين */
    URL: Object.assign(class extends URL {}, { createObjectURL: () => 'blob:fake', revokeObjectURL: () => {} }),
  };
  sandbox.window = sandbox; // كما بالمتصفح: window === global scope
  sandbox.globalThis = sandbox;
  /* opts.windowProps: خصائص على window قبل تشغيل الكود (مثل __shAuthStorage من طبقة تطبيق أندرويد) */
  if(opts && opts.windowProps) Object.assign(sandbox, opts.windowProps);

  const context = vm.createContext(sandbox);
  vm.runInContext(script, context, { filename: 'index.html-inline-script.js' });

  /* currentUser مُعرَّف بـ let بأعلى مستوى التطبيق — لا يظهر كخاصية على
     sandbox (نفس قيد let/const الموثَّق أعلى الملف)، فلا يمكن ضبطه مباشرة
     كـ sandbox.currentUser = ... من هنا. الحل: نضع القيمة كخاصية عادية على
     sandbox (لا تصطدم بـ let)، ثم نُنفّذ سطرًا إضافيًا بنفس الـ context
     يُسنِدها لمتغيّر currentUser الموجود أصلًا — نداءا vm.runInContext على
     نفس الـ context يتشاركان نفس نطاق let/const بأعلى المستوى. */
  if(opts && opts.currentUser){
    sandbox.__testCurrentUser = opts.currentUser;
    vm.runInContext('currentUser = window.__testCurrentUser;', context);
  }

  return sandbox;
}

/* تنفيذ كود إضافي بنفس سياق (context) تطبيق مُحمَّل مسبقًا بـ loadApp() —
   يتيح قراءة/كتابة متغيّرات let/const بأعلى المستوى (مثل dutyType)
   لا تظهر كخصائص عادية على app (راجع الملاحظة أعلى الملف). app هو نفس
   الكائن الذي أعادته loadApp()، وهو محتوًى (contextified) فعليًا فيصلح
   تمريره مباشرة لـ vm.runInContext من هنا. */
function runInAppContext(app, code){
  return vm.runInContext(code, app);
}

function makeFakeStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
    /* كواجهة المتصفح: تعداد المفاتيح (تستخدمه دوال التنظيف) */
    get length(){ return store.size; },
    key: (i) => [...store.keys()][i] ?? null,
  };
}

module.exports = { loadApp, extractAppScript, makeFakeSupabaseClient, runInAppContext };
