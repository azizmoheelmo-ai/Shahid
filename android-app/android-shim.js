/* إدارة الأداء على أندرويد: ما لا يستطيعه WebView وحده يُرسَل إلى الجانب الأصلي (ShahidNative).
   يُحمَّل أول سكربت في www/index.html (build-www.js)؛ الموقع نفسه لا يتغيّر.
   - <a download> لملف blob/data (تصدير PDF وExcel والنسخ الاحتياطية): الملف يُحفظ في «التنزيلات/Shahid».
   - window.print(): نافذة الطباعة في أندرويد (ومنها الحفظ PDF).
   - window.open وروابط target=_blank (واتساب، روابط الطلاب والتقارير): تُفتح في تطبيقها أو المتصفح.
   - «الدخول عبر Google»: Google يمنع الدخول داخل التطبيقات، فيظهر شرح بدل المحاولة.
   - زر الرجوع في الجوال (MainActivity يسأل window.__shBack): يغلق النافذة المفتوحة، وإلا يرجع للرئيسية،
     وفي الرئيسية يذهب التطبيق للخلفية كباقي التطبيقات.
   - ما خلف شريط الحالة وشريط التنقل بلون خلفية الصفحة.
   - بلا Service Worker وبلا زر «تثبيت التطبيق» (هو مثبّت أصلًا).
   - جلسة الدخول تُحفظ في ذاكرة أندرويد فورًا (__shAuthStorage) كي لا يطلب الدخول كل مرة.
   - الدخول بالبصمة بعد تسجيل الخروج (BioLogin بالأصلي): يُعرض بعد الدخول بكلمة المرور، وزر في شاشة الدخول. */
(function(){
  'use strict';
  var C = window.Capacitor;
  if(!C || !C.isNativePlatform || !C.isNativePlatform() || typeof C.nativePromise !== 'function') return;   // بلا جسر: الموقع كما هو تمامًا
  // الـAPK فيه جسر Capacitor الأصلي وحده (nativePromise)، لا @capacitor/core، فلا registerPlugin (درس مُصحّح 2026-12-02).
  var N = {};
  ['begin', 'chunk', 'finish', 'abort', 'print', 'openExternal', 'bars', 'authGet', 'authSet', 'authRemove', 'bioStatus', 'bioSave', 'bioUnlock', 'bioClear', 'madrasatiStatus', 'madrasatiState', 'madrasatiNames', 'madrasatiOpen'].forEach(function(m){
    N[m] = function(a){ return C.nativePromise('ShahidNative', m, a || {}); };
  });
  var say = function(m, t){ try{ if(typeof window.showToast === 'function') window.showToast(m, t); else alert(m); }catch(e){} };

  // ---- جلسة الدخول --------------------------------------------------------------------------------
  // app-01 يمرّرها لـSupabase (auth.storage). localStorage في WebView يُكتب على القرص متأخرًا، فإن أغلق أندرويد التطبيق
  // قبلها ضاع رمز الجلسة المجدَّد وبقي القديم المستعمَل، فيرفضه الخادم ويطلب الدخول كل مرة (2026-12-02).
  // الأصلي يكتب فورًا وهو المرجع؛ localStorage نسخة ثانية (شاشة «جارٍ الدخول…» تقرؤها) واحتياط إن تعذّر الأصلي.
  var lsGet = function(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } };
  var lsSet = function(k, v){ try{ localStorage.setItem(k, v); }catch(e){} };
  var lsDel = function(k){ try{ localStorage.removeItem(k); }catch(e){} };
  window.__shAuthStorage = {
    getItem: async function(k){
      var local = lsGet(k);
      try{
        var r = await N.authGet({key: k}), v = r && typeof r.value === 'string' ? r.value : null;
        if(v !== null){ if(v !== local) lsSet(k, v); return v; }
        if(local !== null) N.authSet({key: k, value: local}).catch(function(){});   // جلسة قبل هذا الإصدار: تُنقل للأصلي
        return local;
      }catch(e){ return local; }
    },
    setItem: async function(k, v){
      lsSet(k, v);
      try{ await N.authSet({key: k, value: String(v)}); }catch(e){}
    },
    removeItem: async function(k){
      lsDel(k);
      try{ await N.authRemove({key: k}); }catch(e){}
    }
  };

  // ---- Service Worker وزر التثبيت ------------------------------------------------------------------
  try{
    if(window.ServiceWorkerContainer && ServiceWorkerContainer.prototype.register){
      ServiceWorkerContainer.prototype.register = function(){ return Promise.reject(new Error('no service worker inside the Android app')); };
    }
  }catch(e){}
  try{
    var st = document.createElement('style');
    st.textContent = '#installAppBtn{display:none!important}';
    (document.head || document.documentElement).appendChild(st);
  }catch(e){}

  // ---- الملفات -----------------------------------------------------------------------------------
  var CH = 3 * 256 * 1024;   // بايتات كل دفعة (مضاعف 3: كل دفعة نص base64 كامل)
  function b64(buf){
    var u = new Uint8Array(buf), s = '', i, step = 0x8000;
    for(i = 0; i < u.length; i += step) s += String.fromCharCode.apply(null, u.subarray(i, i + step));
    return btoa(s);
  }
  // الـBlob خلف كل رابط blob: يُحفظ حتى يُلغى (التطبيق يُلغيه أحيانًا فور النقر، والقراءة تكون بعده)
  var blobs = new Map(), mk0 = URL.createObjectURL, rv0 = URL.revokeObjectURL;
  URL.createObjectURL = function(o){ var u = mk0.call(URL, o); if(o instanceof Blob) blobs.set(u, o); return u; };
  URL.revokeObjectURL = function(u){ blobs.delete(u); return rv0.call(URL, u); };
  function toBlob(href){
    if(/^blob:/i.test(href)){ var b = blobs.get(href); if(!b) throw new Error('unknown blob URL'); return b; }
    var m = /^data:([^;,]*)(;base64)?,(.*)$/i.exec(href); if(!m) throw new Error('not a data URL');
    var raw = m[2] ? atob(m[3]) : decodeURIComponent(m[3]), u = new Uint8Array(raw.length);
    for(var i = 0; i < raw.length; i++) u[i] = raw.charCodeAt(i) & 255;
    return new Blob([u], {type: m[1] || 'application/octet-stream'});
  }
  async function save(blob, name){
    var r = await N.begin({name: name, mime: blob.type || 'application/octet-stream'});
    try{
      for(var i = 0; i < blob.size; i += CH) await N.chunk({id: r.id, data: b64(await blob.slice(i, i + CH).arrayBuffer())});
      return await N.finish({id: r.id});
    }catch(e){ try{ await N.abort({id: r.id}); }catch(x){} throw e; }
  }
  function saveLater(href, name){
    var blob;
    try{ blob = toBlob(href); }catch(e){ console.error(e); say('تعذّر حفظ الملف على الجهاز: ' + name, 'error'); return; }   // يُقرأ الآن، قبل أن يُلغى الرابط
    save(blob, name).then(function(r){
      if(r && r.where === 'downloads') say('حُفظ الملف في «التنزيلات» ← Shahid', 'ok');
    }, function(e){ console.error(e); say('تعذّر حفظ الملف على الجهاز: ' + name, 'error'); });
  }
  function isDl(a){ return !!(a && a.hasAttribute && a.hasAttribute('download') && /^(blob|data):/i.test(a.href || '')); }
  function isExt(u){ return /^(https?|mailto|tel|sms|whatsapp):/i.test(u || ''); }
  function handleAnchor(a){
    if(isDl(a)){ saveLater(a.href, a.getAttribute('download') || 'file'); return true; }
    if(a.target === '_blank' && isExt(a.href)){ N.openExternal({url: a.href}).catch(function(){ say('لا يوجد تطبيق يفتح هذا الرابط', 'error'); }); return true; }
    return false;
  }

  var click0 = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function(){
    if(handleAnchor(this)) return;
    return click0.apply(this, arguments);
  };
  // نقرة مُرسَلة برمجيًا على رابط غير مُلحق بالصفحة (مكتبات مثل FileSaver) لا تمرّ بمستمع document أدناه
  var disp0 = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(ev){
    if(ev && ev.type === 'click' && this instanceof HTMLAnchorElement && !this.isConnected && handleAnchor(this)) return false;
    return disp0.apply(this, arguments);
  };
  // رابط يضغطه المعلم بيده
  document.addEventListener('click', function(e){
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if(!a || e.defaultPrevented) return;
    if(handleAnchor(a)) e.preventDefault();
  }, true);

  // ---- الروابط إلى تطبيقات/مواقع أخرى ---------------------------------------------------------------
  var open0 = window.open;
  window.open = function(url){
    var u = String(url || '');
    try{ u = new URL(u, location.href).href; }catch(e){}
    if(isExt(u)){ N.openExternal({url: u}).catch(function(){ say('لا يوجد تطبيق يفتح هذا الرابط', 'error'); }); return null; }
    return open0.apply(window, arguments);
  };

  // ---- الطباعة ----------------------------------------------------------------------------------
  // printNow (app-01) يؤجّل تنظيف #printArea خمس دقائق ولا ينتظر afterprint، فلا شيء يُطلَق هنا مبكرًا.
  window.print = function(){
    try{ window.dispatchEvent(new Event('beforeprint')); }catch(e){}
    N.print({title: document.title || 'إدارة الأداء'}).catch(function(e){ console.error(e); say('تعذّرت الطباعة من هنا. احفظ الملف PDF ثم اطبعه', 'error'); })
      .then(function(){ try{ window.dispatchEvent(new Event('afterprint')); }catch(e){} });
  };

  // ---- شريط الحالة وشريط التنقل --------------------------------------------------------------------
  var lastBars = '';
  function bars(){
    try{
      var m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(document.body || document.documentElement).backgroundColor || '');
      if(!m) return;
      var r = +m[1], g = +m[2], b = +m[3], light = (0.299 * r + 0.587 * g + 0.114 * b) > 140, key = r + ',' + g + ',' + b;
      if(key === lastBars) return;
      lastBars = key;
      N.bars({r: r, g: g, b: b, light: light}).catch(function(){ lastBars = ''; });
    }catch(e){}
  }
  var barsSoon = function(){ setTimeout(bars, 50); };
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', barsSoon); else barsSoon();
  try{ new MutationObserver(barsSoon).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'class', 'style']}); }catch(e){}
  try{ var mq = matchMedia('(prefers-color-scheme: dark)'), resend = function(){ lastBars = ''; setTimeout(bars, 300); }; if(mq.addEventListener) mq.addEventListener('change', resend); else if(mq.addListener) mq.addListener(resend); }catch(e){}
  document.addEventListener('visibilitychange', function(){ if(!document.hidden){ lastBars = ''; barsSoon(); } });

  // ---- زر الرجوع في الجوال -------------------------------------------------------------------------
  // يستعمل طرق التطبيق نفسها (زر الإغلاق/الإلغاء في النافذة، النقر خارجها، زر «الرئيسية»)،
  // فلا يفعل شيئًا لا يستطيعه المعلم بيده. وإن لم يجد طريقة آمنة لا يفعل شيئًا (لا يخرج من التطبيق ونافذة مفتوحة).
  var OVER = '.confirm-overlay, .crm-bsheet-overlay, .bt-sheet-wrap, .sv-back, .upd-wrap, [role="dialog"][aria-modal="true"]';
  var CLOSE_TXT = /^(?:[×✕✖]|إغلاق|إلغاء|رجوع|تراجع|لاحقًا|ليس الآن|حسنًا)$/;
  function shown(el){
    if(!el || el.hidden || !el.getClientRects().length) return false;
    var cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none';
  }
  function topOverlay(){
    var best = null, bz = -Infinity;
    Array.prototype.forEach.call(document.querySelectorAll(OVER), function(el){
      if(!shown(el)) return;
      var outer = el.parentElement && el.parentElement.closest(OVER);
      if(outer && shown(outer)) return;   // النافذة الخارجية هي ما يُحسب
      var z = parseInt(getComputedStyle(el).zIndex, 10); if(isNaN(z)) z = 0;
      if(z >= bz){ bz = z; best = el; }   // تساوي الطبقة: الأحدث فوق
    });
    return best;
  }
  function closeButton(el){
    var list = el.querySelectorAll('button, [role="button"], .close, .xbtn');
    for(var i = 0; i < list.length; i++){
      var b = list[i];
      if(!shown(b) || b.disabled) continue;
      var lbl = (b.getAttribute('aria-label') || '').trim(), t = (b.textContent || '').replace(/\s+/g, ' ').trim();
      if(lbl === 'إغلاق' || CLOSE_TXT.test(t) || /(^|\s)(close|xbtn)(\s|$)/.test(b.className || '')) return b;
    }
    return null;
  }
  function closeOverlay(el){
    var b = closeButton(el);
    if(b){ b.click(); return; }
    // نافذة تُغلق بالنقر خارجها (onclick="if(event.target===this)…")
    if(/event\.target\s*===?\s*this/.test(el.getAttribute('onclick') || '')){ el.click(); return; }
    el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true}));
  }
  function visibleId(id){ return shown(document.getElementById(id)); }
  window.__shBack = function(){
    var menu = document.getElementById('acctMenu');
    if(menu && menu.style.display !== 'none' && shown(menu) && typeof window.closeAcctMenu === 'function'){ window.closeAcctMenu(); return true; }
    var o = topOverlay();
    if(o){ closeOverlay(o); return true; }
    if(!visibleId('appView')) return false;   // شاشة الدخول: للخلفية
    if(visibleId('formView')){
      // نموذج الشاهد: لا نغادره وفيه كتابة لم تُحفظ (المعلم يختار «حفظ» أو «إلغاء وخروج» بنفسه)
      try{ if(formDirty){ say('احفظ الشاهد، أو اضغط «إلغاء وخروج» أسفل النموذج', 'error'); return true; } }catch(e){}
    }
    if(!visibleId('homeView') && typeof window.showHome === 'function'){
      try{ window.showHome(); window.scrollTo({top: 0}); return true; }catch(e){}
    }
    return false;   // الرئيسية: التطبيق إلى الخلفية
  };

  // ---- الدخول بالبصمة -----------------------------------------------------------------------------
  // بعد الدخول بالبريد وكلمة المرور يُعرض «تفعيل الدخول بالبصمة»؛ كلمة المرور تُحفظ مشفّرة في Android Keystore ولا تُفتح
  // إلا ببصمة قوية (BioLogin.java). بعد تسجيل الخروج: زر «الدخول بالبصمة» في شاشة الدخول (ويُطلب تلقائيًا عند فتح التطبيق)
  // يملأ البريد وكلمة المرور ويستدعي handleAuthSubmit نفسها — فعدّاد المحاولات وفحص الحساب المعطّل كما هما.
  var bio = {available: false, email: null}, bioBusy = false, bioViaPrompt = false;
  var $ = function(id){ return document.getElementById(id); };
  var mode = function(){ try{ return authMode; }catch(e){ return 'login'; } };
  var loggedIn = function(){ try{ return !!currentUser; }catch(e){ return false; } };

  function bioRender(){
    var submit = $('authSubmitBtn');
    var b = $('bioLoginBtn');
    if(!b && submit){
      b = document.createElement('button');
      b.type = 'button'; b.id = 'bioLoginBtn'; b.className = 'google-signin-btn'; b.style.marginTop = '10px';
      var t = document.createElement('span'); t.textContent = '🔐 الدخول بالبصمة';
      var em = document.createElement('span'); em.className = 'bio-email'; em.style.cssText = 'font-size:11px;color:var(--muted);font-weight:400;direction:ltr;';
      b.appendChild(t); b.appendChild(em);
      b.addEventListener('click', function(){ bioLogin(); });
      submit.insertAdjacentElement('afterend', b);
    }
    if(b){
      b.style.display = bio.available && bio.email && mode() !== 'signup' ? '' : 'none';
      b.querySelector('.bio-email').textContent = bio.email || '';   // نص لا HTML
    }
    var settings = document.querySelector('#acctMenu button[onclick*="showSettings"]');
    var m = $('bioMenuBtn');
    if(!m && settings){
      m = document.createElement('button');
      m.type = 'button'; m.id = 'bioMenuBtn'; m.className = 'ghost'; m.textContent = '🔐 إيقاف الدخول بالبصمة';
      m.addEventListener('click', bioTurnOff);
      settings.insertAdjacentElement('beforebegin', m);
    }
    if(m) m.style.display = bio.available && bio.email ? '' : 'none';
  }
  function bioRefresh(){
    return N.bioStatus().then(function(r){
      bio.available = !!(r && r.available);
      bio.email = r && typeof r.email === 'string' ? r.email : null;
    }, function(){ bio.available = false; bio.email = null; }).then(bioRender);
  }
  function errCode(e){ return String((e && (e.code || e.message)) || ''); }

  async function bioLogin(){
    if(bioBusy || loggedIn() || !bio.email) return;
    var b = $('bioLoginBtn');
    bioBusy = true; if(b) b.disabled = true;
    try{
      var r = await N.bioUnlock();
      if(!r || typeof r.password !== 'string' || !r.password) throw new Error('failed');
      if(mode() === 'signup' && typeof window.switchAuthTab === 'function') window.switchAuthTab('login');
      $('authEmail').value = r.email || bio.email;
      $('authPassword').value = r.password;
      bioViaPrompt = true;
      try{ await window.handleAuthSubmit(); }
      finally{ bioViaPrompt = false; $('authPassword').value = ''; }
      if(!loggedIn()){
        var msg = ($('authMsg') || {}).textContent || '';
        if(/غير صحيحة/.test(msg)){   // تغيّرت كلمة المرور من مكان آخر: المحفوظة لا تصلح
          await N.bioClear().catch(function(){});
          await bioRefresh();
          say('تغيّرت كلمة مرورك؟ ادخل بكلمة المرور الجديدة، ثم فعّل البصمة من جديد', 'error');
        }
      }
    }catch(e){
      var c = errCode(e);
      if(c === 'invalidated'){
        await bioRefresh();
        say('أُضيفت بصمة جديدة للجوال، فأُوقف الدخول بالبصمة للأمان. ادخل بكلمة المرور مرة وفعّله من جديد', 'error');
      }else if(c !== 'cancelled') say('تعذّر الدخول بالبصمة. ادخل بالبريد وكلمة المرور', 'error');
    }finally{ bioBusy = false; if(b) b.disabled = false; }
  }

  function waitNoOverlay(ms){
    return new Promise(function(res){
      var t0 = Date.now();
      (function tick(){
        var open = false; try{ open = typeof appOverlayOpen === 'function' && appOverlayOpen(); }catch(e){}
        if(!open || Date.now() - t0 > ms) return res(!open);
        setTimeout(tick, 400);
      })();
    });
  }
  async function bioOffer(email, password){
    await new Promise(function(r){ setTimeout(r, 1200); });   // بعد استقرار الشاشة الأولى
    if(!(await waitNoOverlay(30000)) || !loggedIn() || typeof window.showConfirm !== 'function') return;
    var ok = $('confirmOkBtn'), cls = ok ? ok.className : '', txt = ok ? ok.textContent : '';
    if(ok){ ok.className = 'btn btn-primary'; ok.textContent = 'تفعيل'; }
    var yes;
    try{
      yes = await window.showConfirm((bio.email ? 'الدخول بالبصمة مفعّل الآن لحساب ' + bio.email + '. تجعله لهذا الحساب؟\n\n' : 'تفعيل الدخول بالبصمة؟\n\n')
        + 'بعد تسجيل الخروج تدخل ببصمتك بدل البريد وكلمة المرور. كلمة مرورك تُحفظ مشفّرة في جوالك، ولا تُفتح إلا ببصمتك.');
    }finally{ if(ok){ ok.className = cls; ok.textContent = txt; } }
    if(!yes) return;
    try{ await N.bioSave({email: email, password: password}); await bioRefresh(); say('فُعّل الدخول بالبصمة ✓', 'ok'); }
    catch(e){ say('تعذّر تفعيل الدخول بالبصمة على هذا الجوال', 'error'); }
  }
  async function afterPasswordLogin(email, password, viaBio){
    await bioRefresh();
    if(!bio.available || viaBio) return;
    if(bio.email && bio.email.toLowerCase() === email.toLowerCase()){
      N.bioSave({email: bio.email, password: password}).catch(function(){});   // نفس الحساب: تحديث صامت (ربما غيّر كلمة مروره)
      return;
    }
    bioOffer(email, password);
  }
  async function bioTurnOff(){
    try{ if(typeof window.closeAcctMenu === 'function') window.closeAcctMenu(); }catch(e){}
    if(typeof window.showConfirm === 'function' && !(await window.showConfirm('إيقاف الدخول بالبصمة؟ تُحذف كلمة المرور المحفوظة من الجوال، وتدخل بعدها بالبريد وكلمة المرور.'))) return;
    await N.bioClear().catch(function(){});
    await bioRefresh();
    say('أُوقف الدخول بالبصمة', 'ok');
  }

  document.addEventListener('DOMContentLoaded', function(){
    // ملفات التطبيق حُمّلت: نغلّف دالتي الدخول وتبديل التبويب (onclick يستدعيهما بالاسم وقت النقر)
    var submit0 = window.handleAuthSubmit;
    if(typeof submit0 === 'function'){
      window.handleAuthSubmit = async function(){
        var m = mode(), email = (($('authEmail') || {}).value || '').trim(), pw = ($('authPassword') || {}).value || '', via = bioViaPrompt;
        var r = await submit0.apply(this, arguments);
        if(m === 'login' && email && pw && loggedIn()) afterPasswordLogin(email, pw, via);
        return r;
      };
    }
    var tab0 = window.switchAuthTab;
    if(typeof tab0 === 'function') window.switchAuthTab = function(){ var r = tab0.apply(this, arguments); bioRender(); return r; };
    var out0 = window.handleLogout;
    if(typeof out0 === 'function') window.handleLogout = async function(){ var r = await out0.apply(this, arguments); bioRefresh(); return r; };

    // فتح التطبيق على شاشة الدخول ومعه بصمة محفوظة: تُطلب البصمة مباشرة (مرة واحدة)
    bioRefresh().then(function(){
      var t0 = Date.now();
      (function wait(){
        if(loggedIn() || !bio.email) return;
        var booting = document.documentElement.classList.contains('booting');
        var rec = false; try{ rec = !!isRecoveryFlow; }catch(e){}
        var auth = $('authView');
        if(!booting && !rec && auth && auth.style.display !== 'none' && auth.getClientRects().length) return bioLogin();
        if(Date.now() - t0 < 15000) setTimeout(wait, 300);
      })();
    });
  });

  // ---- مدرستي (تطبيق الأندرويد وحده) ------------------------------------------------------
  // زر في قائمة الحساب يفتح منصة مدرستي في شاشة منفصلة (MadrasatiActivity). لا يُرسَل إليها شيء من شاهد.
  document.addEventListener('DOMContentLoaded', function(){
    N.madrasatiStatus().then(function(r){
      var settings = document.querySelector('#acctMenu button[onclick*="showSettings"]');
      if(!r || r.available !== true || !settings || $('madrasatiMenuBtn')) return;
      var b = document.createElement('button');
      b.type = 'button'; b.id = 'madrasatiMenuBtn'; b.className = 'ghost'; b.textContent = '🏫 فتح مدرستي';
      b.addEventListener('click', function(){
        try{ if(typeof window.closeAcctMenu === 'function') window.closeAcctMenu(); }catch(e){}
        N.madrasatiOpen({user: mdrUser()}).catch(function(){ say('تعذّر فتح مدرستي', 'error'); });
      });
      settings.insertAdjacentElement('beforebegin', b);
      mdrSheetButton();
      // ملفا قائمة الفصل: في التطبيق وحده (build-www.js)
      ['madrasati-match.js', 'madrasati-roster.js'].forEach(function(f){ var x = document.createElement('script'); x.src = f; x.async = false; document.head.appendChild(x); });
    }, function(){});
  });

  // «نقل إلى مدرستي» في ورقة الحضور بعد حفظها. شاشة شاهد نفسها لا تتغيّر: زر يُضاف تحت شريطها.
  // يُنقل حالتان فقط (قرار المالك): حاضر ومتأخر ← حاضر، غائب ومستأذن ← غائب (SEND بـmadrasati-page.js).
  function mdrUser(){ try{ return (currentUser && currentUser.id) || ''; }catch(e){ return ''; } }   // جلسة مدرستي لصاحبها وحده
  function mdrSheet(){ try{ return crmSheet; }catch(e){ return null; } }
  function mdrSig(s){ return Object.keys(s.states).sort().map(function(id){ return id + ':' + s.states[id]; }).join(','); }
  function mdrHash(t){ var h = 5381; for(var i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return t.length + '-' + h.toString(36); }
  function mdrSheetButton(){
    var draw0 = window.renderCrmLessonSheet;
    if(typeof draw0 !== 'function') return;
    var last = {id: '', o: null};   // آخر حالة نقل قُرئت: تُعرض فورًا مع كل تعديل بلا سؤال التطبيق
    /* الخطوة التالية هي الزر الكحلي: «حفظ» ما دام في الورقة تعديل، ثم «نقل» حتى يُنقل */
    var show = function(){
      var s = mdrSheet(), save = $('crmSheetSaveBtn'), b = $('madrasatiSendBtn'), t = $('madrasatiSendState');
      if(!s || !save || !b || !t) return;
      var o = last.id === s.lessonId ? last.o : null, ok = !!o && o.sig === mdrHash(mdrSig(s)), done = ok && /^(saved|same)$/.test(o.phase);
      var next = !s.dirty && !done;
      save.className = 'btn ' + (next ? 'btn-outline' : 'btn-primary'); b.className = 'btn ' + (next ? 'btn-primary' : 'btn-outline');
      t.className = done ? 'tlx-pill is-ok' : ''; t.style.cssText = 'margin-top:8px;' + (done ? 'display:inline-block;' : 'font-size:12px;color:var(--muted);');
      t.textContent = s.dirty ? 'احفظ التعديل أولًا، ثم انقله' : !o ? 'حُفظ في شاهد. الخطوة التالية: النقل' : !ok ? 'لم يُنقل (تغيّر الحضور بعد آخر نقل)'
        : (o.phase === 'same' ? '✓ مطابق لمدرستي' : o.phase === 'saved' ? (o.approval ? '✓ أُرسل للموافقة' : '✓ تم الحفظ في مدرستي')
          : o.phase === 'unsaved' ? 'الحالات صحيحة في مدرستي، ولم يتأكد ' + (o.approval ? 'إرسالها' : 'حفظها') : (o.approval ? 'عُبّئ ولم يُرسل' : 'عُبّئ ولم يُحفظ')) + (o.left ? '، وبقي ' + o.left + ' يحتاج انتباهك' : '');
    };
    var paint = function(){
      var s = mdrSheet(), save = $('crmSheetSaveBtn'), old = $('madrasatiSendBox');
      if(old) old.remove();
      if(!s || !save || !s.lessonId || !s.period) return;
      var wrap = document.createElement('div'); wrap.id = 'madrasatiSendBox'; wrap.style.cssText = 'margin-top:10px;text-align:center;';
      var b = document.createElement('button'); b.type = 'button'; b.id = 'madrasatiSendBtn'; b.style.cssText = 'width:100%;justify-content:center;min-height:46px;border-radius:var(--ui-r-btn);';
      b.textContent = 'نقل إلى مدرستي';
      var t = document.createElement('div'); t.id = 'madrasatiSendState';
      b.addEventListener('click', function(){ mdrSend(b); });
      wrap.appendChild(b); wrap.appendChild(t); save.parentElement.insertAdjacentElement('afterend', wrap);
      show();
      N.madrasatiState({lessonId: s.lessonId}).then(function(r){
        var o = null; try{ o = JSON.parse(r.state); }catch(e){}
        if(mdrSheet() !== s) return;
        last = {id: s.lessonId, o: o}; show();
      }).catch(function(){});
    };
    window.renderCrmLessonSheet = function(){ var r = draw0.apply(this, arguments); try{ paint(); }catch(e){} return r; };
    var counts0 = window.paintCrmSheetCounts;   // تُستدعى مع كل تغيير حالة
    if(typeof counts0 === 'function') window.paintCrmSheetCounts = function(){ var r = counts0.apply(this, arguments); try{ show(); }catch(e){} return r; };
    document.addEventListener('visibilitychange', function(){ if(document.hidden) return; if($('madrasatiSendBox')) try{ paint(); }catch(e){} mdrNames(); });
  }
  // اسم مدرستي هو المعتمد: بعد الربط والعودة إلى شاهد، يأخذ شاهد الأسماء الكاملة بتأكيد واحد. الاسم فقط، والسجلات مربوطة بالمعرّف.
  var mdrNaming = false;
  async function mdrNames(){
    if(mdrNaming) return;
    mdrNaming = true;
    try{
      var got = JSON.parse((await N.madrasatiNames()).names || '{}'), uid = currentUser && currentUser.id;
      if(!uid) return;
      var list = crmStudents.map(function(s){
        var n = Object.prototype.hasOwnProperty.call(got, s.id) && typeof got[s.id] === 'string' ? got[s.id].trim() : '';
        return {id: s.id, old: s.full_name, now: n};
      }).filter(function(x){ return x.now && x.now.length <= 120 && x.now !== x.old; });
      if(!list.length) return;
      var key = 'mdr_names_no_' + uid, sig = mdrHash(JSON.stringify(list));
      if(localStorage.getItem(key) === sig) return;   // رفضها سابقًا: لا يُسأل عن القائمة نفسها ثانية
      var ok = await showConfirm('اعتماد أسماء مدرستي في شاهد؟ عدد الأسماء: ' + list.length + '. مثال: «' + list[0].old + '» يصبح «' + list[0].now + '». الدرجات والحضور والسجلات لا تتغيّر.');
      if(!ok){ localStorage.setItem(key, sig); return; }
      if(!currentUser || currentUser.id !== uid) return;
      var done = 0;
      for(var i = 0; i < list.length; i += 6) (await Promise.all(list.slice(i, i + 6).map(function(x){
        // شرط الاسم القديم: لا يُكتب فوق تعديل جرى من جهاز آخر
        return sb.from('classroom_students').update({full_name: x.now}).eq('teacher_id', uid).eq('id', x.id).eq('full_name', x.old).select('id')
          .then(function(r){ return !r.error && r.data && r.data.length === 1; }, function(){ return false; });
      }))).forEach(function(good){ if(good) done++; });
      if(!currentUser || currentUser.id !== uid) return;
      await loadCrmStudents();
      if($('crmSheetSaveBtn') && mdrSheet()) window.renderCrmLessonSheet();
      say(done === list.length ? 'اعتمد شاهد أسماء مدرستي (' + done + ')' : 'اعتُمد ' + done + ' من ' + list.length + '. الباقي يُعاد عند النقل القادم', done === list.length ? 'ok' : 'error');
    }catch(e){} finally{ mdrNaming = false; }
  }
  function mdrSend(b){
    var s = mdrSheet(); if(!s) return;
    if(s.dirty){ say('احفظ الرصد في شاهد أولًا، ثم انقله', 'error'); return; }
    var sec = crmSectionById(s.sectionId), g = sec && crmGradeLevels.find(function(x){ return x.id === sec.grade_level_id; });
    if(!sec || !g){ say('حدّد الصف والشعبة لهذا الفصل أولًا', 'error'); return; }
    b.disabled = true;
    N.madrasatiOpen({user: mdrUser(), job: {
      lessonId: s.lessonId, sectionId: s.sectionId, dateIso: s.dateIso, period: s.period, grade: g.name, section: String(sec.name), label: crmSectionLabel(s.sectionId), sig: mdrHash(mdrSig(s)),
      students: crmStudentsOfSection(s.sectionId).map(function(x){ return {id: x.id, name: x.full_name, status: s.states[x.id] || 'present'}; })
    }}).catch(function(){ say('تعذّر فتح مدرستي', 'error'); }).then(function(){ b.disabled = false; });
  }

  // ---- الدخول عبر Google ----------------------------------------------------------------------------
  window.addEventListener('click', function(e){
    if(!(e.target && e.target.closest && e.target.closest('.google-signin-btn:not(#bioLoginBtn)'))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    say('الدخول عبر Google غير متاح داخل تطبيق أندرويد. ادخل بالبريد وكلمة المرور (يمكنك تعيين كلمة مرور من الموقع بعد الدخول بـ Google)', 'error');
  }, true);
})();
