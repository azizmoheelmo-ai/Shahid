// يبني android-app/www من ملفات الموقع في جذر المستودع، دون أي تعديل على الموقع نفسه.
// نفس ملفات APP_SHELL بـsw.js (اختبار android-app.test.js يتحقق أن كل ملف بها منسوخ هنا)، وزيادة:
// android-shim.js (الحفظ والطباعة والروابط وزر الرجوع عبر الجانب الأصلي) يُحمَّل أول شيء بالصفحة.
// بلا sw.js: الملفات داخل الـAPK أصلًا، وService Worker فيه لا يفعل إلا إبقاء نسخ قديمة.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'www');

const FILES = ['index.html', 'style.css', 'manifest.json', 'version.json', 'survey-templates.js', 'leader-kit.js',
  'icon-180.png', 'icon-192.png', 'icon-512.png', 'moe-logo.png'];
const NATIVE = ['android-shim.js', 'madrasati-match.js', 'madrasati-roster.js']; // في التطبيق وحده، لا الموقع
const DIRS = ['app', 'vendor', 'fonts'];

function build(){
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  for(const f of FILES) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
  for(const d of DIRS) fs.cpSync(path.join(ROOT, d), path.join(OUT, d), { recursive: true });
  for(const f of NATIVE) fs.copyFileSync(path.join(__dirname, f), path.join(OUT, f));
  fs.writeFileSync(path.join(OUT, 'index.html'), injectShim(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')));
  return OUT;
}

/* الطبقة أول سكربت بالصفحة: قبل app-01 (تسجيل Service Worker وزر التثبيت) وقبل أي زر يُضغط */
function injectShim(html){
  const head = html.indexOf('<head>');
  if(head < 0) throw new Error('no <head> in index.html');
  // بلا viewport-fit=cover: أندرويد يُبقي الصفحة بين شريط الحالة وشريط التنقل (رأس الصفحة لا يقع تحت الساعة)
  if(/viewport-fit=cover/.test(html)) throw new Error('viewport-fit=cover in index.html: the header would sit under the Android status bar');
  return html.slice(0, head) + '<head>\n<script src="android-shim.js"></script>' + html.slice(head + '<head>'.length);
}

module.exports = { FILES, DIRS, NATIVE, injectShim, build };
if(require.main === module) console.log('www ready:', build());
