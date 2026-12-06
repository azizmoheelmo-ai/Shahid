'use strict';
/* حماية الدخول من التخمين (CAPTCHA عبر Cloudflare Turnstile — BACKLOG بند 8).
   متى فُعّلت الحماية في Supabase يرفض الخادم كل دخول/تسجيل/استعادة بلا رمز، فأي استدعاء ينسى captchaToken
   يكسر ميزته بصمت (مثل التحقق من كلمة المرور الحالية عند تغييرها في الإعدادات). */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

const appFiles = fs.readdirSync(path.join(root, 'app')).filter(f => f.endsWith('.js')).map(f => 'app/' + f);

/* يقتطع نص الاستدعاء كاملًا (حتى قوس الإغلاق المطابق) */
function callsOf(src, name){
  const out = [];
  let i = 0;
  while((i = src.indexOf(name + '(', i)) !== -1){
    let depth = 0, j = i + name.length;
    for(; j < src.length; j++){
      if(src[j] === '(') depth++;
      else if(src[j] === ')'){ depth--; if(depth === 0) break; }
    }
    out.push(src.slice(i, j + 1));
    i = j;
  }
  return out;
}

test('كل دخول بكلمة مرور وتسجيل واستعادة يمرّر captchaToken', () => {
  let n = 0;
  for(const f of appFiles){
    const src = read(f);
    for(const m of ['sb.auth.signInWithPassword', 'sb.auth.signUp', 'sb.auth.resetPasswordForEmail']){
      for(const call of callsOf(src, m)){
        n++;
        assert.match(call, /captchaToken/, `${f}: ${m} بلا captchaToken:\n${call}`);
      }
    }
  }
  assert.ok(n >= 4, 'يُتوقع 4 استدعاءات على الأقل (دخول، تسجيل، استعادة، التحقق عند تغيير كلمة المرور)');
});

test('الرمز يُعاد ضبطه بعد الاستعمال (لا يصلح إلا مرة واحدة)', () => {
  const a3 = read('app/app-03-auth-home-risk.js');
  const a4 = read('app/app-04-academic-crm.js');
  assert.ok((a3.match(/resetCaptcha\('authCaptcha'\)/g) || []).length >= 2, 'بعد الدخول/التسجيل وبعد الاستعادة');
  assert.match(a4, /resetCaptcha\('peCaptcha'\)/);
});

test('حاويتا المربع موجودتان وسياسة CSP تسمح بسكربت Cloudflare وإطاره', () => {
  const html = read('index.html');
  assert.match(html, /id="authCaptcha"/);
  assert.match(html, /id="peCaptcha"/);
  const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
  assert.match(csp, /script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /frame-src[^;]*'self'[^;]*https:\/\/challenges\.cloudflare\.com/);
});

test('عامل الخدمة لا يخزّن سكربت Turnstile (يجب أن يكون أحدث نسخة دائمًا)', () => {
  const sw = read('sw.js');
  const ext = (sw.match(/const EXT_HOSTS = \[([^\]]*)\]/) || [])[1] || '';
  assert.doesNotMatch(ext, /cloudflare/);
});

test('وضع الدخول/التسجيل يُثبَّت قبل انتظار التحقق (تبديل التبويب أثناء الانتظار لا يغيّر العملية)', () => {
  const a3 = read('app/app-03-auth-home-risk.js');
  const fn = a3.slice(a3.indexOf('async function handleAuthSubmit'));
  const body = fn.slice(fn.indexOf("await getCaptchaToken('authCaptcha')"), fn.indexOf('function translateAuthError'));
  assert.doesNotMatch(body, /authMode/, 'بعد انتظار التحقق نستعمل النسخة المثبّتة لا authMode');
});
