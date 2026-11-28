'use strict';
/* قائمة «⋯» بشاشة الشواهد (الشريط العلوي): كانت تبدأ من الزر وتمتد يمينًا بعرض ~350px، والزر بعيد
   عن حافة الشاشة بقدر دائرة الحساب، فتتجاوز يمين الشاشة وتُزيح الصفحة كلها أفقيًا (بلاغ المستخدم 2026-11-28).
   التحقق البصري بالمتصفح: 360/390/1280 → لا تمرير أفقي. هنا حارس القواعد. */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');

test('قائمة «⋯» مثبّتة على حافة الشريط العلوي لا على الزر، ولا تتجاوز عرض الشاشة', () => {
  assert.match(css, /\.topbar\{position:relative;\}/, 'الشريط مرجع التموضع');
  assert.match(css, /\.topbar \.sh-more\{position:static;\}/, 'الزر ليس مرجعًا');
  const rule = (css.match(/\.topbar \.sh-more-menu\{([^}]*)\}/) || [])[1] || '';
  assert.match(rule, /left:14px/);
  assert.match(rule, /max-width:calc\(100vw - 28px\)/, 'لا تتجاوز الشاشة');
  assert.match(rule, /white-space:normal/, 'النص يلتفّ بدل أن يمدّ القائمة');
});
