/* تكبير صفحات مدرستي وتصغيرها كما في كروم: مدرستي تمنع التكبير بالإصبعين (viewport)، فنسمح به، والنسبة تغيّر عرض الصفحة
   نفسها: 50% تعرض ضعف العرض، فيظهر الجدول كاملًا. لا يقرأ من الصفحة شيئًا ولا يغيّر محتواها. */
window.__shView = function(pct){
  var w = Math.min(screen.width, screen.height), side = matchMedia('(orientation: landscape)').matches;
  if(side) w = Math.max(screen.width, screen.height);
  var want = 'width=' + (pct === 100 ? 'device-width' : Math.round(w * 100 / pct)) + ', initial-scale=' + (pct / 100) + ', minimum-scale=0.25, maximum-scale=5, user-scalable=yes';
  var l = document.querySelectorAll('meta[name="viewport" i]');
  if(!l.length){ var m = document.createElement('meta'); m.name = 'viewport'; document.head.appendChild(m); l = [m]; }
  for(var i = 0; i < l.length; i++) if(l[i].content !== want) l[i].content = want;
  // لوحة شاهد تبقى بحجمها المقروء مهما صُغّرت الصفحة
  document.documentElement.style.setProperty('--shahid-zoom', String(pct < 100 ? 100 / pct : 1));
};
