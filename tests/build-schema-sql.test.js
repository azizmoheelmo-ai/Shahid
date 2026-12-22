'use strict';
/* ============================================================
   اختبار buildSchemaSql(schema) — التوليد الآمن لبيئة staging
   ------------------------------------------------------------
   الأصل: buildSchemaSql() بـapp-07-backup-export.js نص SQL ضخم لإعادة بناء
   قاعدة البيانات كاملة، مكتوب بالكامل بـschema "public" مباشرة. لتوليد نفس
   البنية تحت schema "staging" (بيئة تجريبية منفصلة داخل نفس مشروع Supabase،
   بلا تكلفة مشروع إضافي)، أضفنا معامل schema يستبدل "public." بالschema
   المطلوبة، مع استثناء صريح لتريجرات auth.users (جدول مشترك عالميًا لا يخص
   أي schema بعينها — تشغيلها لـstaging يسحب التريجر من الإنتاج نفسه).

   هذا الاختبار يتحقق من ثلاثة أشياء حرجة:
   1) الاستدعاء الافتراضي buildSchemaSql() (بلا معامل) يبقى بالضبط كما كان —
      صفر تأثير على exportFullBackup/exportBackup الحاليين.
   2) buildSchemaSql('staging') يستبدل كل مرجع public.X بـstaging.X فعليًا.
   3) buildSchemaSql('staging') يستبعد تريجرات auth.users بالكامل — لو لم
      يُستبعد هذا القسم، أي بيئة staging تُنشأ ستسحب تريجر مزامنة التسجيل من
      الإنتاج وتُعطّل تسجيل المستخدمين الحقيقيين الجدد بصمت. ============ */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadApp } = require('./load-app');

test('buildSchemaSql', async (t) => {
  await t.test('بلا معامل (schema افتراضي public) يبقى كما هو تمامًا', () => {
    const app = loadApp();
    const sql = app.buildSchemaSql();
    assert.match(sql, /create table if not exists public\.shawahid/);
    assert.match(sql, /create table if not exists public\.profiles/);
    assert.match(sql, /trg_sync_profile_insert/);
    assert.match(sql, /trg_sync_profile_update/);
    // فحص دقيق لمعرّفات SQL فعلية (لا نص التعليقات التوضيحية العربية التي قد
    // تذكر كلمة staging كجزء من الشرح البشري بلا علاقة بالـschema المولَّدة)
    assert.doesNotMatch(sql, /create table if not exists staging\./);
    assert.doesNotMatch(sql, /staging\.is_admin/);
  });

  await t.test("schema='staging' يستبدل كل مرجع public.X بـstaging.X", () => {
    const app = loadApp();
    const sql = app.buildSchemaSql('staging');
    assert.match(sql, /create table if not exists staging\.shawahid/);
    assert.match(sql, /create table if not exists staging\.profiles/);
    assert.match(sql, /create table if not exists staging\.classroom_students/);
    assert.match(sql, /staging\.is_admin\(auth\.uid\(\)\)/);
    // لا يجب أن يبقى أي مرجع public.X لجداول/دوال التطبيق نفسه
    assert.doesNotMatch(sql, /\bpublic\.(shawahid|profiles|admins|classroom_\w+|academic_cases|performance_\w+|self_assessment|audit_log|plan_header|activity_programs|support_messages|personal_access_tokens|check_mcp_rate_limit|is_admin|sync_profile_from_auth|set_duty_type|set_plan_updated_at|set_shahid_ref_number|set_shahid_updated_at|set_activity_program_updated_at|set_student_activity_flag|log_shahid_delete|valid_shawahid_photo_urls|shawahid_ref_seq)\b/);
    // auth/storage schemas عالمية — لا تُستبدل بـstaging. أبدًا. (التخزين نفسه يُستبعد كليًا من ملف staging منذ 2026-11-25
    // لأنه مشترك مع الإنتاج — راجع اختبار «staging: لا جملة تمسّ التخزين المشترك» أدناه)
    assert.match(sql, /auth\.uid\(\)/);
    assert.doesNotMatch(sql, /staging\.(objects|buckets|foldername)\b/);
    // فحوصات توافق الترحيل القديمة يجب أن تشير لـstaging أيضًا لا public
    assert.match(sql, /table_schema='staging'/);
    assert.doesNotMatch(sql, /table_schema='public'/);
  });

  await t.test('ترتيب الجمل: أي FK لجدول لاحق يجب أن يأتي بعد إنشائه', () => {
    // خلل حقيقي اكتُشف أثناء توليد نسخة staging لأول مرة: shawahid.goal_id
    // كانت تُضاف (بمرجع FK لـperformance_goals) قبل إنشاء ذلك الجدول بمئات
    // الأسطر — يفشل فعليًا لو شُغِّل هذا الملف كاملًا على قاعدة فارغة (الغرض
    // المعلن بتعليق أعلى buildSchemaSql: "شغّل هذا الملف كاملًا على مشروع
    // Supabase جديد"). هذا الاختبار يمنع تكرار هذا الترتيب الخاطئ مستقبلًا
    // لأي عمود FK جديد يُضاف بنفس الأسلوب.
    const app = loadApp();
    const sql = app.buildSchemaSql();
    const createGoalsIdx = sql.indexOf('create table if not exists public.performance_goals');
    const fkIdx = sql.indexOf('references public.performance_goals(id)');
    assert.ok(createGoalsIdx > -1, 'لم يُعثر على إنشاء جدول performance_goals');
    assert.ok(fkIdx > -1, 'لم يُعثر على مرجع FK لـperformance_goals');
    assert.ok(createGoalsIdx < fkIdx, 'مرجع FK لـperformance_goals يسبق إنشاء الجدول نفسه بالسكربت');
  });

  await t.test('ترتيب الجمل: لا يُستعمل أي جدول قبل إنشائه (كل الجداول)', () => {
    /* خلل حقيقي (2026-12-22): user_app_settings كان يُعدَّل قبل إنشائه بمئات الأسطر، فيتوقف الملف في منتصفه على
       قاعدة جديدة — والملف داخل كل نسخة احتياطية شاملة. الفحص عام لكل جدول لا لجدول بعينه. */
    const sql = loadApp().buildSchemaSql().replace(/--[^\n]*/g, (m) => ' '.repeat(m.length));
    const created = new Map();
    for(const m of sql.matchAll(/create table if not exists public\.(\w+)/g)) if(!created.has(m[1])) created.set(m[1], m.index);
    assert.ok(created.size > 60, 'لم تُقرأ الجداول');
    const uses = /(?:^alter table(?: if exists)? (?:only )?|\breferences |^create (?:unique )?index [^;]*?\bon |^create policy [^;]*?\bon |^drop policy [^;]*?\bon |^(?:drop|create)(?: or replace)? trigger [^;]*?\bon |^(?:insert into|update|delete from) )public\.(\w+)/gm;
    const early = []; let n = 0;
    for(const m of sql.matchAll(uses)){
      n++;
      if(!created.has(m[1])) early.push(m[1] + ' (لا يُنشأ)');
      else if(m.index < created.get(m[1])) early.push(m[1]);
    }
    assert.ok(n > 300, 'لم تُقرأ الاستعمالات: ' + n);
    assert.deepEqual(early, []);
  });

  await t.test('المبني من الملف بنفس حماية القاعدة الحية', () => {
    /* مقارنة 2026-12-22: الحية شُدّدت والملف بقي أضعف، فالاستعادة منه كانت ترجع بحماية أقل */
    const sql = loadApp().buildSchemaSql();
    assert.match(sql, /select \(auth\.uid\(\) is null or auth\.uid\(\) = uid\) and exists\(select 1 from public\.admins/);
    assert.match(sql, /function public\.set_duty_type[\s\S]{0,120}if auth\.uid\(\) is null then raise exception/);
    assert.ok(sql.includes(String.raw`[a-z0-9]+\.supabase\.co/storage`), 'النقطة في رابط الصور يجب أن تبقى مهرَّبة بعد التوليد');
    const last = sql.lastIndexOf('create policy ');
    assert.ok(sql.indexOf("alter policy %I on %I.%I to authenticated") > last, 'التشديد يأتي بعد آخر سياسة');
    for(const m of sql.matchAll(/^create policy [^;]*?\bon storage\.objects\b[^;]*;/gm)) assert.match(m[0], /to authenticated/);
    const staging = loadApp().buildSchemaSql('staging');
    assert.match(staging, /'staging\.shawahid'::regclass/);
    assert.match(staging, /to_regprocedure\(format\('%I\.%s', v_ns, v_f\)\) is null then continue/); // sync_profile_from_auth غير موجودة هناك
  });

  await t.test('اكتمال المخطط: أعمدة/جداول اكتُشف غيابها فعليًا أثناء تجهيز staging', () => {
    // هذا السكربت مُعلَن بتعليقه الخاص كأداة استرجاع كاملة من الصفر، لكن لم
    // يُشغَّل فعليًا من الصفر قبل بناء بيئة staging بهذا الأسبوع — فكُشفت
    // فجوتان حقيقيتان كانتا ستفشلان أي استرجاع كارثة حقيقي بصمت أو بخطأ:
    // (1) جدول login_attempts + الدوال الثلاث (حد محاولات الدخول الفاشلة)،
    // (2) عمود shawahid.cycle_stage (فشل saveShahid فعليًا بخطأ "schema
    // cache" أول محاولة حفظ حقيقية على staging لولا هذا العمود). هذا
    // الاختبار يمنع تكرار حذف أي منهما سهوًا مستقبلًا.
    const app = loadApp();
    const sql = app.buildSchemaSql();
    assert.match(sql, /create table if not exists public\.login_attempts/);
    assert.match(sql, /create or replace function public\.check_login_allowed/);
    assert.match(sql, /create or replace function public\.record_login_attempt/);
    assert.match(sql, /create or replace function public\.record_login\(\)/);
    assert.match(sql, /alter table public\.shawahid add column if not exists cycle_stage text/);
  });

  await t.test("schema='staging' يستبعد تريجرات auth.users المشتركة عالميًا", () => {
    const app = loadApp();
    const sql = app.buildSchemaSql('staging');
    // لو ظهر أي من هذين الاسمين بنص staging، فهذا يعني أن التوليد سيحاول
    // (drop ثم create) تريجرًا بنفس اسم تريجر الإنتاج على auth.users نفسه —
    // auth.users جدول واحد مشترك، فهذا يسحب مزامنة تسجيل المستخدمين الحقيقيين
    // لتكتب بدل ذلك بـstaging.profiles، ويُعطّل تسجيل الدخول الحقيقي بصمت.
    assert.doesNotMatch(sql, /trg_sync_profile_insert/);
    assert.doesNotMatch(sql, /trg_sync_profile_update/);
    assert.doesNotMatch(sql, /after insert on auth\.users/);
    assert.doesNotMatch(sql, /after update of raw_user_meta_data, email on auth\.users/);
  });

  await t.test('التقويم الدراسي الرسمي: جداول academic_calendar_weeks/holidays وعمود calendar_region', () => {
    const app = loadApp();
    const sql = app.buildSchemaSql();
    assert.match(sql, /create table if not exists public\.academic_calendar_weeks/);
    assert.match(sql, /create table if not exists public\.academic_calendar_holidays/);
    assert.match(sql, /alter table public\.profiles add column if not exists calendar_region text/);
    // قراءة عامة لأي معلم (بلا user_id — جداول مرجعية مشتركة)، بلا اعتماد على RLS الافتراضي فقط
    assert.match(sql, /create policy "أي معلم يقرأ تقويم الأسابيع"\s*\n\s*on public\.academic_calendar_weeks for select using \(auth\.uid\(\) is not null\)/);
    assert.match(sql, /create policy "أي معلم يقرأ إجازات التقويم"\s*\n\s*on public\.academic_calendar_holidays for select using \(auth\.uid\(\) is not null\)/);
  });

  await t.test('المهام: جدول tasks بملكية صريحة وربط اختياري (FK) بهدف/برنامج', () => {
    const app = loadApp();
    const sql = app.buildSchemaSql();
    assert.match(sql, /create table if not exists public\.tasks/);
    assert.match(sql, /linked_goal_id uuid references public\.performance_goals\(id\) on delete set null/);
    assert.match(sql, /linked_program_id uuid references public\.activity_programs\(id\) on delete set null/);
    assert.match(sql, /create policy "المعلم يشوف مهامه فقط"\s*\n\s*on public\.tasks for select using \(auth\.uid\(\) = user_id\)/);
  });

  await t.test('المسار السريع/الشامل: عمود profiles.ui_mode بقيد CHECK صحيح', () => {
    const app = loadApp();
    const sql = app.buildSchemaSql();
    assert.match(sql, /alter table public\.profiles add column if not exists ui_mode text check \(ui_mode in \('quick', 'full'\)\)/);
  });

  await t.test('ربط البرامج بالشُعب: جدول program_sections تعدد-لتعدد بملكية صريحة وحذف تتابعي', () => {
    const app = loadApp();
    const sql = app.buildSchemaSql();
    assert.match(sql, /create table if not exists public\.program_sections/);
    assert.match(sql, /program_id uuid references public\.activity_programs\(id\) on delete cascade not null/);
    assert.match(sql, /section_id uuid references public\.classroom_sections\(id\) on delete cascade not null/);
    assert.match(sql, /unique\(program_id, section_id\)/);
    assert.match(sql, /create policy "المعلم يشوف روابط برامجه فقط" on public\.program_sections for select using \(auth\.uid\(\) = teacher_id\)/);
    /* ترتيب: FK لـactivity_programs/classroom_sections يجب أن يأتي بعد إنشاء كليهما */
    const createProgIdx = sql.indexOf('create table if not exists public.activity_programs');
    const createSectionsIdx = sql.indexOf('create table if not exists public.classroom_sections');
    const createLinkIdx = sql.indexOf('create table if not exists public.program_sections');
    assert.ok(createProgIdx > -1 && createSectionsIdx > -1 && createLinkIdx > -1);
    assert.ok(createProgIdx < createLinkIdx && createSectionsIdx < createLinkIdx, 'program_sections يجب أن يُنشأ بعد كل من activity_programs وclassroom_sections');
  });

  await t.test('توثيق حصة لكل شعبة بمفردها: عمود shawahid.program_section_id يأتي بعد إنشاء classroom_sections', () => {
    const app = loadApp();
    const sql = app.buildSchemaSql();
    assert.match(sql, /alter table public\.shawahid add column if not exists program_section_id uuid references public\.classroom_sections\(id\) on delete set null/);
    const createSectionsIdx = sql.indexOf('create table if not exists public.classroom_sections');
    const addColumnIdx = sql.indexOf('alter table public.shawahid add column if not exists program_section_id');
    assert.ok(createSectionsIdx > -1 && addColumnIdx > -1);
    assert.ok(createSectionsIdx < addColumnIdx, 'عمود program_section_id (مرجع FK لـclassroom_sections) يجب أن يُضاف بعد إنشاء الجدول لا قبله');
  });
});

/* انحدار (2026-11-25، اكتُشف قبل أول تشغيل لـstaging): التخزين مشترك بين الـschemas؛ ملف staging كان يعيد سياسة
   block_disabled_accounts على storage.objects مربوطة بـstaging.am_disabled() فيُفلت معلم الإنتاج المعطَّل من منع الرفع */
test('staging: لا جملة تمسّ التخزين المشترك (storage.buckets / سياسات storage.objects)، وملف public كما هو', () => {
  const { loadApp } = require('./load-app');
  const app = loadApp();
  const pub = app.buildSchemaSql();
  const stg = app.buildSchemaSql('staging');
  const code = s => s.split('\n').filter(l => !/^\s*--/.test(l)).join('\n');
  assert.doesNotMatch(code(stg), /\bstorage\.(objects|buckets)\b/, 'لا أمر على التخزين المشترك');
  assert.doesNotMatch(stg, /staging\.am_disabled\(\)\)\s*\n?\s*with check \(bucket_id/);
  assert.match(pub, /create policy "block_disabled_accounts" on storage\.objects/);
  assert.match(pub, /insert into storage\.buckets/);
  /* ما عدا التخزين باقٍ: الجداول والدوال وسياسات الجداول */
  assert.match(stg, /create table if not exists staging\.classroom_improvements \(/);
  assert.match(stg, /create policy "المعلم يدير أنشطة التحسين فقط" on staging\.classroom_improvements/);
  /* لم تُحذف جملة تتبع جملة تخزين (الحذف لا يتجاوز الفاصلة المنقوطة) */
  assert.match(stg, /create table if not exists staging\.student_report_shares/);
});

/* بند أمني (CLAUDE.md بند 11): وُجدت دالتا عدّاد الدخول في الإنتاج فارغتين (2026-11-28). النسخة الحقيقية في الملفين،
   ولا تُمنحان للزائر أبدًا: منحه record_login_attempt يسمح بحجب أي معلم بمحاولات فاشلة وهمية */
test('عدّاد الدخول في ملف التحديث ومرآة buildSchemaSql: غير فارغ، ومسحوب من كل عميل (anon وauthenticated)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { loadApp } = require('./load-app');
  const upd = fs.readFileSync(path.join(__dirname, '..', 'sql-updates-run-in-supabase.sql'), 'utf8');
  const schema = loadApp().buildSchemaSql();
  for (const sql of [upd, schema]) {
    assert.match(sql, /create table if not exists public\.login_attempts \(/);
    assert.match(sql, /alter table public\.login_attempts enable row level security;/);
    const chk = sql.slice(sql.indexOf('create or replace function public.check_login_allowed'), sql.indexOf('create or replace function public.record_login_attempt'));
    assert.match(chk, /from public\.login_attempts/);
    assert.match(chk, /created_at > now\(\) - interval '15 minutes'/);
    assert.match(chk, /return recent_failures < 5;/);
    assert.doesNotMatch(chk, /as \$\$\s*select true/i, 'لا دالة فارغة');
    const rec = sql.slice(sql.indexOf('create or replace function public.record_login_attempt'));
    assert.match(rec.slice(0, 600), /insert into public\.login_attempts \(email, success\)/);
    assert.match(sql, /revoke execute on function public\.check_login_allowed\(text\) from public, anon, authenticated;/);
    assert.match(sql, /revoke execute on function public\.record_login_attempt\(text, boolean\) from public, anon, authenticated;/);
    assert.doesNotMatch(sql, /grant execute on function public\.(check_login_allowed|record_login_attempt)[^;]*\b(anon|authenticated)\b/);
  }
  /* لا سياسة على الجدول: الوصول عبر الدالتين وحدهما */
  assert.doesNotMatch(upd, /create policy [^\n]* on public\.login_attempts/);
});

/* 2026-12-09: الدالتان مسحوبتان من كل عميل، فاستدعاؤهما من التطبيق يُرفض دائمًا (401 مع كل دخول في سجلات الإنتاج) ولا يحمي شيئًا */
test('التطبيق لا يستدعي دالتي عدّاد الدخول المسحوبتين من العملاء', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '..', 'app');
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(src, /\.rpc\(\s*['"](check_login_allowed|record_login_attempt)['"]/, f);
  }
});
