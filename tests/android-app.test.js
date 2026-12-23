'use strict';
/* تطبيق أندرويد (android-app/): ما يربطه بالموقع ويتلف بصمت لو نُسي.
   - النطاق داخل التطبيق نطاق إنتاج: وإلا اختار التطبيق قاعدة staging (PRODUCTION_HOSTNAMES بـapp-01)،
     وخرجت روابط الطلاب والتقارير المنسوخة بعنوان localhost لا يفتح عند أحد.
   - كل ملف يحتاجه الموقع (APP_SHELL بـsw.js) منسوخ إلى www.
   - الطبقة أول سكربت بالصفحة، وبلا viewport-fit=cover (رأس الصفحة تحت شريط الحالة).
   - رقم إصدار الـAPK من version.json بصيغة N.NN (رمز الإصدار يجب أن يكبر مع كل تحديث). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const { FILES, DIRS, NATIVE, injectShim } = require('../android-app/build-www.js');

test('النطاق داخل التطبيق أحد نطاقات الإنتاج، وبـhttps', () => {
  const cfg = JSON.parse(read('android-app/capacitor.config.json'));
  const m = /const PRODUCTION_HOSTNAMES = \[([\s\S]*?)\]/.exec(read('app/app-01-core.js'));
  assert.ok(m, 'PRODUCTION_HOSTNAMES');
  const hosts = [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
  assert.ok(hosts.includes(cfg.server.hostname), cfg.server.hostname + ' ليس نطاق إنتاج: التطبيق سيعمل على staging');
  assert.strictEqual(cfg.server.androidScheme, 'https');
  assert.strictEqual(cfg.android.webContentsDebuggingEnabled, false);
  assert.strictEqual(cfg.appId, 'app.shahid.teacher');
});

test('كل ملف في APP_SHELL (sw.js) منسوخ إلى www', () => {
  const shell = [...read('sw.js').matchAll(/'\.\/([^']*)'/g)].map(x => x[1]).filter(Boolean);
  assert.ok(shell.length > 20);
  for(const f of shell){
    const ok = FILES.includes(f) || DIRS.some(d => f.startsWith(d + '/'));
    assert.ok(ok, f + ' غير منسوخ في build-www.js');
  }
  for(const f of FILES) assert.ok(fs.existsSync(path.join(root, f)), f);
  assert.ok(!FILES.includes('sw.js'), 'لا Service Worker داخل التطبيق');
  assert.ok(FILES.includes('moe-logo.png'), 'شعار الوزارة (تقرير الدرجات يجلبه)');
});

test('الطبقة أول سكربت بالصفحة، قبل أي ملف من التطبيق', () => {
  const html = injectShim(read('index.html'));
  const first = /<script\b[^>]*>/.exec(html)[0];
  assert.strictEqual(first, '<script src="android-shim.js">');
  assert.ok(html.indexOf('android-shim.js') < html.indexOf('app/app-01-core.js'));
  assert.throws(() => injectShim('<html><head><meta name="viewport" content="width=device-width, viewport-fit=cover"></head></html>'), /viewport-fit/);
});

test('رقم الإصدار بصيغة يقرؤها build.gradle، ورمزه = الرقم × 100', () => {
  const v = JSON.parse(read('version.json')).version;
  assert.match(v, /^\d+\.\d{2}$/, 'build.gradle يقرأ N.NN فقط');
  const gradle = read('android-app/android/app/build.gradle');
  assert.ok(gradle.includes("file('../../www/version.json')"));
  assert.ok(gradle.includes('(m.group(1) as int) * 100 + (m.group(2) as int)'));
});

test('الأصلي: لا نسخ احتياطي لأندرويد، والروابط الخارجية بقائمة مخططات محددة', () => {
  const man = read('android-app/android/app/src/main/AndroidManifest.xml');
  assert.match(man, /android:allowBackup="false"/);
  assert.match(man, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
  const perms = [...man.matchAll(/uses-permission android:name="([^"]+)"/g)].map(x => x[1]).sort();
  assert.deepStrictEqual(perms, ['android.permission.CAMERA', 'android.permission.INTERNET']);
  const plugin = read('android-app/android/app/src/main/java/app/shahid/teacher/ShahidNativePlugin.java');
  assert.match(plugin, /@CapacitorPlugin\(name = "ShahidNative"\)/);
  assert.ok(!/"intent"|"javascript"|"file"/.test(plugin.slice(plugin.indexOf('public void openExternal'), plugin.indexOf('---- helpers'))), 'مخطط خطِر مسموح');
  assert.match(read('android-app/android-shim.js'), /nativePromise\('ShahidNative'/);
  const ign = read('android-app/.gitignore');
  for(const x of ['keystore.properties', '*.jks', 'www/']) assert.ok(ign.includes(x), x);
});

test('حجم النص داخل التطبيق = الموقع في Chrome (100%) مهما كان خط الجوال (العناوين والأرقام كانت تخرج عن البطاقات)', () => {
  const act = read('android-app/android/app/src/main/java/app/shahid/teacher/MainActivity.java');
  assert.match(act, /static final int TEXT_ZOOM = 100;/);
  assert.match(act, /setTextZoom\(TEXT_ZOOM\)/);
  const onCreate = act.slice(act.indexOf('public void onCreate'), act.indexOf('getOnBackPressedDispatcher'));
  assert.ok(onCreate.indexOf('applyTextZoom();') > onCreate.indexOf('super.onCreate('), 'بعد بناء الجسر (قبله لا WebView)');
});

test('جلسة الدخول في ذاكرة أندرويد: مفاتيح جلسة Supabase وحدها، وكتابة فورية، ومستبعدة من النسخ الاحتياطي', () => {
  const plugin = read('android-app/android/app/src/main/java/app/shahid/teacher/ShahidNativePlugin.java');
  assert.match(plugin, /Pattern\.compile\("\^sb-\[a-z0-9\]\{1,40\}-auth-token\(-code-verifier\)\?\$"\)/);
  for(const m of ['authGet', 'authSet', 'authRemove']){
    const body = plugin.slice(plugin.indexOf('public void ' + m), plugin.indexOf('}', plugin.indexOf('authKey(call)', plugin.indexOf('public void ' + m))));
    assert.match(body, /authKey\(call\)/, m + ' يتحقق من المفتاح');
  }
  assert.ok(!/\.apply\(\)/.test(plugin), 'commit() لا apply(): الكتابة فورًا على القرص');
  assert.match(plugin, /getSharedPreferences\("shahid_auth", Context\.MODE_PRIVATE\)/);
  const rules = read('android-app/android/app/src/main/res/xml/data_extraction_rules.xml');
  assert.equal((rules.match(/<exclude domain="sharedpref" path="\." \/>/g) || []).length, 2, 'لا نسخ سحابي ولا نقل جهاز');
  assert.match(read('android-app/android-shim.js'), /window\.__shAuthStorage = \{/);
});

test('الدخول بالبصمة: كلمة المرور في Keystore لا تُفتح إلا ببصمة قوية، وتُبطَل ببصمة جديدة، ولا تغادر الجهاز', () => {
  const bio = read('android-app/android/app/src/main/java/app/shahid/teacher/BioLogin.java');
  assert.match(bio, /BIOMETRIC_STRONG/);
  assert.ok(!/DEVICE_CREDENTIAL|BIOMETRIC_WEAK/.test(bio), 'البصمة القوية وحدها (لا رمز القفل ولا الضعيفة)');
  assert.match(bio, /setUserAuthenticationRequired\(true\)/);
  assert.match(bio, /setInvalidatedByBiometricEnrollment\(true\)/);
  assert.match(bio, /new BiometricPrompt\.CryptoObject\(ci\)/, 'فك التشفير مربوط بالبصمة نفسها');
  assert.match(bio, /"AndroidKeyStore"/);
  assert.ok(!/\.apply\(\)/.test(bio), 'commit()');
  const plugin = read('android-app/android/app/src/main/java/app/shahid/teacher/ShahidNativePlugin.java');
  for(const m of ['bioStatus', 'bioSave', 'bioUnlock', 'bioClear']) assert.match(plugin, new RegExp('public void ' + m + '\\('));
  const shim = read('android-app/android-shim.js');
  assert.ok(shim.includes(".google-signin-btn:not(#bioLoginBtn)"), 'حاجز زر Google لا يبتلع زر البصمة');
  assert.ok(!/innerHTML/.test(shim.slice(shim.indexOf('function bioRender'), shim.indexOf('function bioRefresh'))), 'البريد نص لا HTML');
  assert.match(shim, /finally\{ bioViaPrompt = false; \$\('authPassword'\)\.value = ''; \}/, 'كلمة المرور لا تبقى في الحقل');
});

test('«الكاميرا» تفتح الكاميرا لا المعرض: إعلان IMAGE_CAPTURE ومسار الصورة الملتقطة (2026-12-15)', () => {
  /* Capacitor (BridgeWebChromeClient) يفتح الكاميرا لـ<input capture> فقط إن رأى تطبيق كاميرا (resolveActivity)
     واستطاع إنشاء رابط للصورة في getExternalFilesDir(Pictures) عبر FileProvider؛ وإن تعذّر أحدهما رجع بصمت
     إلى اختيار الصور (المعرض). من أندرويد 11 لا يُرى تطبيق الكاميرا بلا <queries>، ومسار Pictures/ لم يكن في file_paths. */
  const man = read('android-app/android/app/src/main/AndroidManifest.xml');
  assert.match(man, /<queries>[\s\S]*<action android:name="android\.media\.action\.IMAGE_CAPTURE" \/>[\s\S]*<\/queries>/);
  const paths = read('android-app/android/app/src/main/res/xml/file_paths.xml');
  assert.match(paths, /<external-files-path name="[^"]+" path="Pictures\/" \/>/);
  assert.match(man, /android:authorities="\$\{applicationId\}\.fileprovider"/, 'السلطة التي يطلبها Capacitor');
});

test('مدرستي: معزولة عن شاهد، وجلستها لصاحب الحساب وحده (2026-12-22)', () => {
  const dir = 'android-app/android/app/src/main/java/app/shahid/teacher/';
  const act = read(dir + 'MadrasatiActivity.java');
  const code = act.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/ .*$/gm, '');
  /* لا جسر ولا حقن ولا قراءة للكوكيز: صفحة خارجية يكتب فيها المعلم كلمة مروره */
  assert.ok(!/addJavascriptInterface|addWebMessageListener|getCookie\(|BridgeActivity/.test(code));
  assert.ok(/\.cancel\(\)/.test(code) && !/\.proceed\(/.test(code), 'شهادة غير موثوقة تُرفض دائمًا');
  /* كود النقل لا يُشغَّل إلا بعد فحص الصفحة (runsOn: نطاق مدرستي وبعد الدخول) */
  for(const fn of ['runJob', 'copyReport', 'pollPage', 'applyZoom']){
    const b = code.slice(code.indexOf('private void ' + fn)); assert.ok(b.indexOf('checkPage(') > 0 && b.indexOf('checkPage(') < b.indexOf('evaluateJavascript('), fn);
  }
  assert.equal((code.match(/evaluateJavascript\(/g) || []).length, 4);
  assert.match(code, /postDelayed\(slow, SLOW_MS\)/, 'موقع لا يرد: رسالة لا شاشة بيضاء');
  assert.ok(!/deleteAllData/.test(code), 'deleteAllData يمحو بيانات شاهد المحلية');
  assert.match(code, /!h\.equals\(appHost\.toLowerCase/, 'نطاق شاهد محجوب (localStorage مشترك وفيه الجلسة)');
  assert.match(code, /MIXED_CONTENT_NEVER_ALLOW/);
  const man = read('android-app/android/app/src/main/AndroidManifest.xml');
  const decl = /<activity\b(?:(?!\/>)[\s\S])*?\.MadrasatiActivity"[\s\S]*?\/>/.exec(man);
  assert.ok(decl && /android:exported="false"/.test(decl[0]), 'لا يفتحها تطبيق آخر');
  const plugin = read(dir + 'ShahidNativePlugin.java');
  /* أسماء مدرستي في الذاكرة فقط: لا putString ولا Log لها */
  const mdrJava = fs.readFileSync(path.join(__dirname, '../android-app/android/app/src/main/java/app/shahid/teacher/MadrasatiActivity.java'), 'utf8');
  assert.match(mdrJava, /if \(full != null && full\.length\(\) > 0\) putNames\(full\.toString\(\)\);/);
  assert.doesNotMatch(mdrJava, /putString\([^;]*(names|full)|\bLog\./);
  /* جوال يستعمله معلمان: تُمسح جلسة الأول قبل تحميل أي صفحة للثاني، ولا تُفتح الشاشة بلا معرّف */
  assert.match(plugin, /void madrasatiOpen\(PluginCall call\) \{\s*String user = call\.getString\("user", ""\);\s*if \(user == null \|\| user\.isEmpty\(\)\) \{ call\.reject/);
  assert.match(code, /if \(otherOwner\(prefs\(\)\.getString\("owner", null\), user\)\) signOut\(\(\) -> own\(user\)\); else own\(user\);/);
  assert.match(code, /private void start\(\) \{\s*if \(!ready\) return;/);
  assert.equal((code.match(/ready = true/g) || []).length, 1);
  assert.match(read('android-app/android/app/build.gradle'), /trial \{\s*applicationIdSuffix "\.trial"/);
});

test('شهادة مدرستي الوسيطة: وسيطة DigiCert الرسمية نفسها، ولنطاق madrasati.sa وحده', () => {
  const { X509Certificate } = require('node:crypto');
  const t = 'android-app/android/app/src/main/';
  const ca = new X509Certificate(read(t + 'res/raw/digicert_g2_tls_2020_ca1.pem'));
  assert.strictEqual(ca.fingerprint256, 'C8:02:5F:9F:C6:5F:DF:C9:5B:3C:A8:CC:78:67:B9:A5:87:B5:27:79:73:95:79:17:46:3F:C8:13:D0:B6:25:A9');
  assert.ok(ca.ca);
  const cfg = read(t + 'res/xml/network_security_config.xml').replace(/<!--[\s\S]*?-->/g, '');
  assert.deepStrictEqual([...cfg.matchAll(/<domain(?=[ >])[^>]*>([^<]+)</g)].map(x => x[1]), ['madrasati.sa']);
  assert.ok(!/base-config|debug-overrides|src="user"|cleartextTrafficPermitted="true"/.test(cfg));
  assert.match(read(t + 'AndroidManifest.xml'), /networkSecurityConfig="@xml\/network_security_config"/);
});

test('كود النقل: لا حفظ برمجي ولا استدعاء مباشر ولا قراءة أسرار ولا إرسال ولا سجلات، وحالتان فقط', () => {
  const js = read('android-app/android/app/src/main/assets/madrasati-page.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/SaveAttendStudents|GetAttendStudents|RequestVerificationToken|document\.cookie|fetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|console\.|innerHTML|\.submit\(|requestSubmit/.test(js));
  assert.match(js, /var SEND = \{present: 0, late: 0, absent: 12, permitted_exit: 12\};/);
  const pub = 'android-app/';
  for(const f of ['madrasati-match.js', 'madrasati-roster.js']){
    const t = read(pub + f);
    assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|console\.|\.delete\(/.test(t), f + ': لا إرسال ولا سجلات ولا حذف');
    assert.ok(!/innerHTML|showInfoModal\([^)]*\+/.test(t), f + ': الأسماء نص');
    assert.ok(NATIVE.includes(f) && !fs.existsSync(path.join(root, f)) && !fs.existsSync(path.join(root, 'app', f)), f + ': في التطبيق وحده');
  }
});

test('مقارنة قائمة مدرستي بشاهد: جديد، فصل آخر، أرشيف، ناقص، وتشابه. لا إضافة مكررة', () => {
  const window = { Capacitor: { nativePromise: async () => ({}) } };
  const ctx = require('node:vm').createContext({ window, document: { addEventListener(){}, getElementById(){ return null; } }, localStorage: {}, setTimeout,
    addDaysIso: (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10), weekdayOfIso: iso => new Date(iso + 'T12:00:00Z').getUTCDay() });
  for(const f of ['madrasati-match.js', 'madrasati-roster.js']) require('node:vm').runInContext(read('android-app/' + f), ctx);
  const { plan, pickSlot } = window.__shRoster, st = (id, full_name, section_id = 'A') => ({ id, full_name, section_id }), row = (id, name) => ({ id, name });
  const base = { sectionId: 'A', links: {}, rosters: {}, archived: [], sectionIds: ['A', 'B', 'C'] };
  const p = plan({ ...base,
    students: [st('s1', 'سالم عمر الوهمي'), st('s2', 'راكان وهمي التجريبي'), st('s3', 'هادي ناصر وهمي', 'B'), st('s5', 'ماجد سعد وهمي'), st('s6', 'ماجد فهد وهمي')],
    archived: [st('s4', 'بندر ساهر التجريبي', 'C')],
    rosters: { B: { rows: [row('M9', 'راكان وهمي عادل التجريبي')] } },
    rows: [row('M1', 'سالم علي عمر الوهمي'), row('M3', 'هادي ناصر فواز وهمي'), row('M4', 'بندر ساهر - التجريبي'), row('M7', 'نواف جديد تماما'), row('M8', 'ماجد سعد فهد وهمي')] });
  const names = x => JSON.parse(JSON.stringify(x));
  assert.deepStrictEqual(names(p.sure.map(x => [x.s.id, x.r.id])), [['s1', 'M1']]);
  assert.deepStrictEqual(names(p.news.map(r => r.id)), ['M7'], 'لا يُضاف إلا من لا أثر له');
  assert.deepStrictEqual(names(p.ask.map(a => [a.r.id, a.cands.map(c => c.kind + c.id)])), [['M3', ['moves3']], ['M4', ['restores4']], ['M8', ['sames5', 'sames6']]]);
  assert.deepStrictEqual(names(p.missing.map(m => [m.s.id, m.foundIn])), [['s2', ['B']], ['s5', []], ['s6', []]]);
  assert.deepStrictEqual(names(p.unread), ['C']);
  /* المتشابه المؤكَّد في فصله بمعرّف آخر شخص آخر: الجديد يُضاف بلا سؤال */
  const q = plan({ ...base, students: [st('s3', 'هادي ناصر وهمي', 'B')], links: { s3: 'M20|x' }, rosters: { B: { rows: [row('M20', 'هادي ناصر علي وهمي')] } }, rows: [row('M3', 'هادي ناصر فواز وهمي')] });
  assert.deepStrictEqual(names([q.news.map(r => r.id), q.ask.length]), [['M3'], 0]);
  assert.deepStrictEqual(names(pickSlot([{ weekday: 0, period: 2 }, { weekday: 1, period: 4 }, { weekday: 2, period: 5 }, { weekday: 4, period: 1 }], '2026-12-22')), { dateIso: '2026-12-21', period: 4 });
  assert.deepStrictEqual(names(pickSlot([{ weekday: 0, period: 5 }, { weekday: 2, period: 4 }], '2026-12-22')), { dateIso: '2026-12-22', period: 4 }, 'حصة اليوم قبل حصة قديمة');
  /* الحالة الحقيقية (بأسماء مخترعة): أول اسم مختلف والعائلة واحدة = سؤال، لا إضافة */
  const w = plan({ ...base, students: [st('s1', 'راكان آدم عبدالوهمي')], rows: [row('M1', 'راكانادهم راكانامير عبدالتجريبي عبدالوهمي'), row('M2', 'نواف جديد تماما')] });
  assert.deepStrictEqual(names([w.ask.map(a => [a.r.id, a.cands[0].id]), w.news.map(r => r.id), w.missing[0].asked]), [[['M1', 's1']], ['M2'], true]);
  /* قائمة بلا معرّفات */
  const n = plan({ ...base, students: [st('s1', 'سالم علي الوهمي')], rows: [row('n:سالم علي الوهمي', 'سالم علي الوهمي'), row('n:x', 'نواف جديد تماما')] });
  assert.deepStrictEqual(names([n.linked.length, n.sure.length, n.news.length]), [1, 0, 1]);
  assert.deepStrictEqual(names(pickSlot([], '2026-12-22')), { dateIso: '2026-12-22', period: null });
});
