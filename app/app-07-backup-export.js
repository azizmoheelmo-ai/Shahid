/* ============ (5) نسخة احتياطية ============ */

/* ============================================
   لوحة تحكم المسؤول — نظرة متكاملة على المعلمين
   تربط: الشواهد + الخطة + التقييم الذاتي في مكان واحد
   ============================================ */
let adminAllRecords = [];
let adminAllPlans = {};   // { user_id: { element_key: {...} } }
let adminAllSelf = {};    // { user_id: { element_key: {...} } }
let adminProfiles = [];
let adminIds = new Set();

/* ============================================
   النسخة الاحتياطية الشاملة (للمسؤول)
   تشمل: كل الجداول + الصور الفعلية + ملفات CSV مقروءة
   ============================================ */
/* ملف SQL كامل لإعادة بناء بنية قاعدة البيانات من الصفر */
/* schema: اسم الـschema المُولَّد لها السكربت — 'public' افتراضيًا (سلوك
   الاستدعاءات الحالية بلا تغيير إطلاقًا). أي قيمة أخرى (مثل 'staging') تولّد
   نفس البنية بالضبط تحت schema منفصلة بنفس مشروع Supabase — نسخة مطابقة
   حرفيًا، بلا ازدواج صيانة — باستثناء تريجرات auth.users المشتركة عالميًا
   (راجع تعليق @@STAGING_SKIP_START@@ بالأسفل لسبب استبعادها). */
function buildSchemaSql(schema){
  schema = schema || 'public';
  const sql = `-- ============================================================
-- إعادة بناء بنية قاعدة بيانات "شاهد الأداء الوظيفي" من الصفر
-- شغّل هذا الملف كاملًا في SQL Editor على مشروع Supabase جديد
-- ثم استورد البيانات من ملف backup-full.json
-- تاريخ التوليد: ${new Date().toISOString()}
-- ============================================================

-- ============ 1) دالة التحقق من صلاحية المسؤول ============
-- (security definer لتجاوز RLS ومنع الاستعلام الدائري)
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz default now()
);

create or replace function public.is_admin(uid uuid)
returns boolean language sql security definer stable as $$
  -- كل مستخدم يسأل عن نفسه فقط (الخادم بلا جلسة يسأل عن أي حساب)
  select (auth.uid() is null or auth.uid() = uid) and exists(select 1 from public.admins where user_id = uid);
$$;

alter table public.admins enable row level security;

drop policy if exists "المستخدم يتحقق من صلاحيته فقط" on public.admins;
create policy "المستخدم يتحقق من صلاحيته فقط"
  on public.admins for select using (auth.uid() = user_id);

drop policy if exists "المسؤول يضيف مسؤولين" on public.admins;
create policy "المسؤول يضيف مسؤولين"
  on public.admins for insert with check (public.is_admin(auth.uid()));

drop policy if exists "المسؤول يحذف مسؤولين" on public.admins;
create policy "المسؤول يحذف مسؤولين"
  on public.admins for delete using (public.is_admin(auth.uid()));

-- ============ 2) ملفات المعلمين ============
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  school text,
  subject text,
  default_class text,
  disabled boolean default false,
  created_at timestamptz default now()
);

alter table public.profiles enable row level security;

drop policy if exists "المستخدم يشوف ملفه فقط" on public.profiles;
create policy "المستخدم يشوف ملفه فقط"
  on public.profiles for select using (auth.uid() = id);

drop policy if exists "المسؤول يشوف كل الملفات" on public.profiles;
create policy "المسؤول يشوف كل الملفات"
  on public.profiles for select using (public.is_admin(auth.uid()));

drop policy if exists "المسؤول يعدّل أي ملف" on public.profiles;
create policy "المسؤول يعدّل أي ملف"
  on public.profiles for update using (public.is_admin(auth.uid()));

-- ============ 2ب) حماية الدخول (محاولات فاشلة + إحصاء نشاط) ============
-- ملاحظة: كانت هذه الأعمدة/الجدول/الدوال الثلاثة موجودة فعليًا بقاعدة
-- الإنتاج (طُبِّقت مباشرة سابقًا) لكن غائبة تمامًا عن هذا الملف — اكتُشف
-- الغياب أثناء بناء بيئة staging لأول مرة من هذا السكربت (لا من نسخة إنتاج
-- قديمة أصلًا فيها هذه الكائنات)، فكان سيفشل استرجاع الإنتاج من كارثة حقيقية
-- بفقدان حد محاولات الدخول الفاشلة وإحصاء النشاط بصمت (app-03 يستدعيها
-- بـtry/catch فلا يمنع الدخول، لكن الحماية والإحصاء يختفيان).
alter table public.profiles add column if not exists last_login_at timestamptz;
alter table public.profiles add column if not exists login_count int default 0;
alter table public.profiles add column if not exists active_days int default 0;
alter table public.profiles add column if not exists last_active_date date;

-- (غير مُدرَج عمدًا بقوائم exportFullBackup/exportBackup — نفس منطق
-- personal_access_tokens: سجلّ أمني تقني لا بيانات معلم، ويحمل عناوين بريد
-- محاولات فاشلة قد لا تخص صاحب الحساب نفسه)
create table if not exists public.login_attempts (
  id bigint generated always as identity primary key,
  email text not null,
  success boolean not null default false,
  created_at timestamptz not null default now()
);
-- RLS مفعَّلة بلا أي سياسة عمدًا: لا عميل (anon/authenticated) يقرأ أو يكتب
-- بهذا الجدول مباشرة أبدًا — الوصول الوحيد عبر الدوال الثلاث أدناه
-- (security definer، تتجاوز RLS بصلاحية مالك الدالة) فقط.
alter table public.login_attempts enable row level security;

create or replace function public.check_login_allowed(p_email text)
returns boolean
language plpgsql security definer
set search_path to 'public'
as $$
declare
  recent_failures int;
begin
  select count(*) into recent_failures
    from public.login_attempts
    where email = lower(trim(p_email))
      and success = false
      and created_at > now() - interval '15 minutes';
  return recent_failures < 5;
end;
$$;

create or replace function public.record_login_attempt(p_email text, p_success boolean)
returns void
language plpgsql security definer
set search_path to 'public'
as $$
begin
  insert into public.login_attempts (email, success)
  values (lower(trim(p_email)), p_success);
  -- تنظيف تلقائي للسجلات الأقدم من ساعة لتفادي تضخم الجدول
  delete from public.login_attempts where created_at < now() - interval '1 hour';
end;
$$;
-- لا تُمنح لأي عميل (anon/authenticated): record_login_attempt يستدعيها العميل بنفسه، فمنحها يسمح بحجب حساب أي معلم
-- بتسجيل محاولات فاشلة وهمية (CLAUDE.md بند 11). الحماية الفعلية من التخمين: حدود طلبات Supabase Auth.
revoke execute on function public.check_login_allowed(text) from public, anon, authenticated;
revoke execute on function public.record_login_attempt(text, boolean) from public, anon, authenticated;

create or replace function public.record_login()
returns void
language plpgsql security definer
as $$
declare
  today date := current_date;
  prev_date date;
begin
  select last_active_date into prev_date from public.profiles where id = auth.uid();
  update public.profiles
    set last_login_at = now(),
        login_count = coalesce(login_count, 0) + 1,
        active_days = case
          when prev_date is null or prev_date <> today then coalesce(active_days, 0) + 1
          else coalesce(active_days, 0)
        end,
        last_active_date = today
    where id = auth.uid();
end;
$$;

-- @@STAGING_SKIP_START@@ (راجع buildSchemaSql: auth.users جدول مشترك عالميًا
-- لا يخص أي schema بعينها — تشغيل هذا القسم لبيئة staging يسحب التريجر بنفس
-- الاسم من الإنتاج (auth.users يسمح بتريجر واحد بهذا الاسم لا اثنين) ويحوّله
-- ليكتب بدل ذلك بجدول staging.profiles، فتتعطل مزامنة التسجيل الحقيقي بالإنتاج.
-- لذلك يُستبعد هذا القسم بالكامل عند التوليد لأي schema غير 'public' (بيانات
-- المعلم التجريبي بـstaging تُدرَج يدويًا بدل الاعتماد على هذا التريجر).
-- تزامن تلقائي مع حسابات المصادقة
create or replace function public.sync_profile_from_auth()
returns trigger as $$
begin
  insert into public.profiles (id, email, full_name, school, subject, default_class)
  values (new.id, new.email,
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'school',
    new.raw_user_meta_data->>'subject',
    new.raw_user_meta_data->>'default_class')
  on conflict (id) do update set
    email = excluded.email,
    full_name = excluded.full_name,
    school = excluded.school,
    subject = excluded.subject,
    default_class = excluded.default_class;
  return new;
end; $$ language plpgsql security definer;

drop trigger if exists trg_sync_profile_insert on auth.users;
create trigger trg_sync_profile_insert
after insert on auth.users
for each row execute function public.sync_profile_from_auth();

drop trigger if exists trg_sync_profile_update on auth.users;
create trigger trg_sync_profile_update
after update of raw_user_meta_data, email on auth.users
for each row execute function public.sync_profile_from_auth();
-- @@STAGING_SKIP_END@@

-- ============ 3) عناصر الأداء ============
create table if not exists public.performance_elements (
  id uuid primary key default gen_random_uuid(),
  key text unique not null,
  label text not null,
  weight int default 10,
  sort_order int default 0,
  active boolean default true,
  created_at timestamptz default now()
);

alter table public.performance_elements enable row level security;

drop policy if exists "الجميع يشوف العناصر النشطة" on public.performance_elements;
create policy "الجميع يشوف العناصر النشطة"
  on public.performance_elements for select using (auth.uid() is not null);

drop policy if exists "المسؤول يدير العناصر - إضافة" on public.performance_elements;
create policy "المسؤول يدير العناصر - إضافة"
  on public.performance_elements for insert with check (public.is_admin(auth.uid()));

drop policy if exists "المسؤول يدير العناصر - تعديل" on public.performance_elements;
create policy "المسؤول يدير العناصر - تعديل"
  on public.performance_elements for update using (public.is_admin(auth.uid()));

drop policy if exists "المسؤول يدير العناصر - حذف" on public.performance_elements;
create policy "المسؤول يدير العناصر - حذف"
  on public.performance_elements for delete using (public.is_admin(auth.uid()));

-- ============ 3ب) نماذج تقييم معلم مسند له تكليف إضافي (نشاط طلابي / توجيه صحي / ...) ============
-- بعض المعلمين مُسند لهم تكليف إضافي رسمي (نشاط طلابي، أو توجيه صحي، ...)،
-- ولهم نموذج تقييم مختلف: نفس العناصر الأحد عشر الأساسية لكن بأوزان مخفَّضة
-- (تصبح 70% إجمالًا — نفس القيمة المخفَّضة بصرف النظر عن نوع التكليف تحديدًا،
-- فالنماذج الرسمية المختلفة تتفق جميعها على هذا التخفيض)، زائد عناصر إضافية
-- خاصة بنوع التكليف تحديدًا (30% الباقية) — المجموع يبقى 100%.
-- weight_with_duty: الوزن البديل لهذا العنصر لأي معلم عليه أي تكليف إضافي
-- (NULL = لا فرق، استخدم weight العادي).
-- required_duty_type: لو غير NULL، هذا العنصر لا يظهر إلا لمعلم تكليفه
-- الإضافي (profiles.duty_type) يطابق هذه القيمة تحديدًا.
alter table public.performance_elements add column if not exists weight_with_duty int;
alter table public.performance_elements add column if not exists required_duty_type text;

-- ترحيل من العمودين القديمين الخاصين بالنشاط الطلابي فقط (أول نسخة من هذه
-- الميزة، تدعم تكليفًا واحدًا فقط) للعمودين العامّين أعلاه، ثم حذفهما —
-- بلا تأثير لو لم يكونا موجودين أصلًا (تركيب هذه الميزة لأول مرة).
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='performance_elements' and column_name='weight_activity') then
    update public.performance_elements set weight_with_duty = weight_activity where weight_with_duty is null;
    update public.performance_elements set required_duty_type = 'student_activity' where requires_student_activity = true and required_duty_type is null;
    alter table public.performance_elements drop column weight_activity;
    alter table public.performance_elements drop column requires_student_activity;
  end if;
end $$;

-- upsert بمفتاح "key" — يحدّث weight_with_duty/required_duty_type فقط
-- للعناصر الأحد عشر الموجودة أصلًا (لا يمسّ وزنها العادي أو ترتيبها الحالي
-- حتى لو عدّلهما المسؤول سابقًا)، ويُدرج عناصر كل تكليف الخاصة به لو لم تكن
-- موجودة. مستقل تمامًا عن ترتيب تشغيل قسم 9 (تعبئة العناصر الافتراضية).
insert into public.performance_elements (key, label, weight, weight_with_duty, required_duty_type, sort_order) values
  ('أداء الواجبات الوظيفية', 'أداء الواجبات الوظيفية', 10, 10, null, 1),
  ('التفاعل مع المجتمع المهني', 'التفاعل مع المجتمع المهني', 10, 10, null, 2),
  ('التفاعل مع أولياء الأمور', 'التفاعل مع أولياء الأمور', 10, 10, null, 3),
  ('التنويع في استراتيجيات التدريس', 'التنويع في استراتيجيات التدريس', 10, 5, null, 4),
  ('تحسين نتائج المتعلمين', 'تحسين نتائج المتعلمين', 10, 5, null, 5),
  ('إعداد وتنفيذ خطة التعلم', 'إعداد وتنفيذ خطة التعلم', 10, 5, null, 6),
  ('توظيف تقنيات ووسائل التعلم المناسبة', 'توظيف تقنيات ووسائل التعلم المناسبة', 10, 5, null, 7),
  ('تهيئة البيئة التعليمية', 'تهيئة البيئة التعليمية', 5, 5, null, 8),
  ('الإدارة الصفية', 'الإدارة الصفية', 5, 5, null, 9),
  ('تحليل نتائج المتعلمين وتشخيص مستوياتهم', 'تحليل نتائج المتعلمين وتشخيص مستوياتهم', 10, 5, null, 10),
  ('تنوع أساليب التقويم', 'تنوع أساليب التقويم', 10, 5, null, 11),
  ('إعداد خطة مزمنة ومعتمدة لبرامج وفعاليات النشاط الطلابي', 'إعداد خطة مزمنة ومعتمدة لبرامج وفعاليات النشاط الطلابي', 10, 10, 'student_activity', 12),
  ('تهيئة البيئة المدرسية للبرامج والأنشطة الطلابية', 'تهيئة البيئة المدرسية للبرامج والأنشطة الطلابية', 5, 5, 'student_activity', 13),
  ('يدعم المتعلمين وفق احتياجاتهم وميولهم للأنشطة', 'يدعم المتعلمين وفق احتياجاتهم وميولهم للأنشطة', 5, 5, 'student_activity', 14),
  ('يحفز المتعلمين على المشاركة في الأنشطة المدرسية', 'يحفز المتعلمين على المشاركة في الأنشطة المدرسية', 10, 10, 'student_activity', 15),
  ('تنفيذ الخطة المشتركة للبرامج الصحية المدرسية', 'تنفيذ الخطة المشتركة للبرامج الصحية المدرسية', 15, 15, 'health_guidance', 16),
  ('حصر الحالات الصحية للمتعلمين', 'حصر الحالات الصحية للمتعلمين', 5, 5, 'health_guidance', 17),
  ('تهيئة البيئة الصحية المدرسية', 'تهيئة البيئة الصحية المدرسية', 10, 10, 'health_guidance', 18)
on conflict (key) do update set
  weight_with_duty = excluded.weight_with_duty,
  required_duty_type = excluded.required_duty_type;

-- ============ 3ج) نموذج تقييم وكيل مدرسة (دور مختلف كليًا عن المعلم) ============
-- وكيل المدرسة ليس "معلمًا بتكليف إضافي" — هو دور وظيفي مختلف تمامًا، بعناصر
-- تقييم خاصة به بالكامل (19 عنصرًا، أغلبها 5% وواحد 10%)، لا تُبنى على
-- الأحد عشر عنصرًا الأساسية للمعلم إطلاقًا (حتى لو تشابه نص بعضها مع عناصر
-- المعلم كـ"أداء الواجبات الوظيفية" فوزنها هنا مختلف: 5% لا 10%). لهذا مفاتيحها
-- مسبوقة بـ"وكيل: " لضمان عدم تعارضها مع مفتاح عنصر المعلم المطابق نصًا.
-- required_duty_type = 'vice_principal' يُستثنى صراحة من منطق weight_with_duty
-- الخاص بمعلم عليه تكليف إضافي (راجع computeEffectiveElements بـapp-01-core.js) —
-- عناصر الوكيل تُعرض بوزنها المكتوب مباشرة دون أي إعادة حساب.
insert into public.performance_elements (key, label, weight, weight_with_duty, required_duty_type, sort_order) values
  ('وكيل: أداء الواجبات الوظيفية', 'أداء الواجبات الوظيفية', 5, null, 'vice_principal', 19),
  ('وكيل: التفاعل مع المجتمع المهني', 'التفاعل مع المجتمع المهني', 5, null, 'vice_principal', 20),
  ('وكيل: التفاعل مع أولياء الأمور', 'التفاعل مع أولياء الأمور', 5, null, 'vice_principal', 21),
  ('وكيل: مرن وقادر على تنفيذ أعماله في ظل ظروف العمل المختلفة', 'مرن وقادر على تنفيذ أعماله في ظل ظروف العمل المختلفة', 5, null, 'vice_principal', 22),
  ('وكيل: يدعم ويشارك في المبادرات النوعية', 'يدعم ويشارك في المبادرات النوعية', 10, null, 'vice_principal', 23),
  ('وكيل: يتخذ إجراءات تربوية تُحقق الانضباط المدرسي', 'يتخذ إجراءات تربوية تُحقق الانضباط المدرسي', 5, null, 'vice_principal', 24),
  ('وكيل: يُدير الموارد في المدرسة بكفاءة', 'يُدير الموارد في المدرسة بكفاءة', 5, null, 'vice_principal', 25),
  ('وكيل: يُشارك في إعداد خطة للتطوير المهني', 'يُشارك في إعداد خطة للتطوير المهني', 5, null, 'vice_principal', 26),
  ('وكيل: يُقدم التغذية الراجعة ويتابع تحقق مؤشرات الأداء الوظيفي', 'يُقدم التغذية الراجعة ويتابع تحقق مؤشرات الأداء الوظيفي', 5, null, 'vice_principal', 27),
  ('وكيل: يدعم تنفيذ برامج التطوير المهني', 'يدعم تنفيذ برامج التطوير المهني', 5, null, 'vice_principal', 28),
  ('وكيل: يُقيِّم أداء منسوبي المدرسة', 'يُقيِّم أداء منسوبي المدرسة', 5, null, 'vice_principal', 29),
  ('وكيل: يُنفذ إجراءات علمية لتحسين نتائج التعلم', 'يُنفذ إجراءات علمية لتحسين نتائج التعلم', 5, null, 'vice_principal', 30),
  ('وكيل: يُسهم في تحسين مستوى أداء المدرسة', 'يُسهم في تحسين مستوى أداء المدرسة', 5, null, 'vice_principal', 31),
  ('وكيل: يُشارك في إعداد الخطط المدرسية اللازمة', 'يُشارك في إعداد الخطط المدرسية اللازمة', 5, null, 'vice_principal', 32),
  ('وكيل: يُتابع تنفيذ الخطط المدرسية بمختلف أنواعها', 'يُتابع تنفيذ الخطط المدرسية بمختلف أنواعها', 5, null, 'vice_principal', 33),
  ('وكيل: يُهيئ الفرص والإمكانات الداعمة لمشاركة الطلاب في الأنشطة الصفية وغير الصفية', 'يُهيئ الفرص والإمكانات الداعمة لمشاركة الطلاب في الأنشطة الصفية وغير الصفية', 5, null, 'vice_principal', 34),
  ('وكيل: يُوظف المنصات الرقمية وتطبيقاتها المعتمدة في دعم عمليات التعليم والتعلم', 'يُوظف المنصات الرقمية وتطبيقاتها المعتمدة في دعم عمليات التعليم والتعلم', 5, null, 'vice_principal', 35),
  ('وكيل: يُتابع تعزيز السلوك الإيجابي للطلاب', 'يُتابع تعزيز السلوك الإيجابي للطلاب', 5, null, 'vice_principal', 36),
  ('وكيل: يُهيئ بيئةً مدرسيةً آمنةً ومحفزةً على التعلم', 'يُهيئ بيئةً مدرسيةً آمنةً ومحفزةً على التعلم', 5, null, 'vice_principal', 37)
on conflict (key) do update set
  weight = excluded.weight,
  required_duty_type = excluded.required_duty_type;

-- ============ 3د) نموذج تقييم مدير مدرسة (دور مختلف كليًا عن المعلم أيضًا) ============
-- بنفس منطق وكيل المدرسة تمامًا (دور مستقل، لا "تكليف إضافي")، لكن بعناصره
-- الخاصة به — تتشابه نصًا مع عناصر الوكيل غالبًا لكن بأوزان مختلفة أحيانًا
-- (مثال: "يُسهم في تحسين مستوى أداء المدرسة" 10% هنا مقابل 5% عند الوكيل)،
-- وصياغة بعضها تفترض أن المدير "يُعدّ" الخطط مباشرة لا "يُشارك في إعدادها"
-- كالوكيل. لهذا مفاتيحها منفصلة تمامًا (مسبوقة بـ"مدير: ").
insert into public.performance_elements (key, label, weight, weight_with_duty, required_duty_type, sort_order) values
  ('مدير: أداء الواجبات الوظيفية', 'أداء الواجبات الوظيفية', 5, null, 'school_principal', 38),
  ('مدير: التفاعل مع المجتمع المهني', 'التفاعل مع المجتمع المهني', 5, null, 'school_principal', 39),
  ('مدير: التفاعل مع أولياء الأمور', 'التفاعل مع أولياء الأمور', 5, null, 'school_principal', 40),
  ('مدير: مرن وقادر على تنفيذ أعماله في ظل ظروف العمل المختلفة', 'مرن وقادر على تنفيذ أعماله في ظل ظروف العمل المختلفة', 5, null, 'school_principal', 41),
  ('مدير: يدعم ويشارك في المبادرات النوعية', 'يدعم ويشارك في المبادرات النوعية', 5, null, 'school_principal', 42),
  ('مدير: يتخذ إجراءات تربوية تُحقق الانضباط المدرسي', 'يتخذ إجراءات تربوية تُحقق الانضباط المدرسي', 5, null, 'school_principal', 43),
  ('مدير: يُدير الموارد في المدرسة بكفاءة', 'يُدير الموارد في المدرسة بكفاءة', 5, null, 'school_principal', 44),
  ('مدير: يُعد خطة للتطوير المهني', 'يُعد خطة للتطوير المهني', 5, null, 'school_principal', 45),
  ('مدير: يُقدم التغذية الراجعة ويتابع تحقق مؤشرات الأداء الوظيفي', 'يُقدم التغذية الراجعة ويتابع تحقق مؤشرات الأداء الوظيفي', 5, null, 'school_principal', 46),
  ('مدير: يدعم تنفيذ برامج التطوير المهني', 'يدعم تنفيذ برامج التطوير المهني', 5, null, 'school_principal', 47),
  ('مدير: يُقيّم أداء منسوبي المدرسة', 'يُقيّم أداء منسوبي المدرسة', 5, null, 'school_principal', 48),
  ('مدير: يُنفذ إجراءات علمية لتحسين نتائج التعلم', 'يُنفذ إجراءات علمية لتحسين نتائج التعلم', 5, null, 'school_principal', 49),
  ('مدير: يُسهم في تحسين مستوى أداء المدرسة', 'يُسهم في تحسين مستوى أداء المدرسة', 10, null, 'school_principal', 50),
  ('مدير: يُعد الخطط المدرسية اللازمة', 'يُعد الخطط المدرسية اللازمة', 5, null, 'school_principal', 51),
  ('مدير: يُتابع تنفيذ الخطط المدرسية بمختلف أنواعها', 'يُتابع تنفيذ الخطط المدرسية بمختلف أنواعها', 5, null, 'school_principal', 52),
  ('مدير: يُهيئ الفرص والإمكانات الداعمة لمشاركة الطلاب في الأنشطة الصفية وغير الصفية', 'يُهيئ الفرص والإمكانات الداعمة لمشاركة الطلاب في الأنشطة الصفية وغير الصفية', 5, null, 'school_principal', 53),
  ('مدير: يُوظف المنصات الرقمية وتطبيقاتها المعتمدة في دعم عمليات التعليم والتعلم', 'يُوظف المنصات الرقمية وتطبيقاتها المعتمدة في دعم عمليات التعليم والتعلم', 5, null, 'school_principal', 54),
  ('مدير: يتابع تعزيز السلوك الإيجابي للطلاب', 'يتابع تعزيز السلوك الإيجابي للطلاب', 5, null, 'school_principal', 55),
  ('مدير: يُهيئ بيئةً مدرسيةً آمنةً ومحفزةً على التعلم', 'يُهيئ بيئةً مدرسيةً آمنةً ومحفزةً على التعلم', 5, null, 'school_principal', 56)
on conflict (key) do update set
  weight = excluded.weight,
  required_duty_type = excluded.required_duty_type;

-- ============ 3هـ) نموذج تقييم موجه طلابي (دور مختلف كليًا عن المعلم أيضًا) ============
-- بنفس منطق الوكيل/المدير (دور مستقل، لا "تكليف إضافي")، لكن بعناصره الـ13
-- الخاصة به — يشترك مع الوكيل/المدير بنفس أول 3 عناصر نصًا لكن بوزن مختلف
-- تمامًا هنا ("أداء الواجبات الوظيفية" 20% لا 5%). لهذا مفاتيحها منفصلة
-- تمامًا (مسبوقة بـ"موجه: ").
insert into public.performance_elements (key, label, weight, weight_with_duty, required_duty_type, sort_order) values
  ('موجه: أداء الواجبات الوظيفية', 'أداء الواجبات الوظيفية', 20, null, 'student_counselor', 57),
  ('موجه: التفاعل مع المجتمع المهني', 'التفاعل مع المجتمع المهني', 5, null, 'student_counselor', 58),
  ('موجه: التفاعل مع أولياء الأمور', 'التفاعل مع أولياء الأمور', 5, null, 'student_counselor', 59),
  ('موجه: يُقدم التدخلات المناسبة لتعزيز الانضباط', 'يُقدم التدخلات المناسبة لتعزيز الانضباط', 5, null, 'student_counselor', 60),
  ('موجه: تقديم برامج تربوية لتعزيز دافعية الطلبة للتعلم', 'تقديم برامج تربوية لتعزيز دافعية الطلبة للتعلم', 5, null, 'student_counselor', 61),
  ('موجه: إعداد خُطة لبرامج التوجيه الطلابي', 'إعداد خُطة لبرامج التوجيه الطلابي', 10, null, 'student_counselor', 62),
  ('موجه: يُصنف الحالات ويُقدم برامج الدعم المناسبة', 'يُصنف الحالات ويُقدم برامج الدعم المناسبة', 10, null, 'student_counselor', 63),
  ('موجه: يُعزز القيم والسلوكيات للمتعلمين', 'يُعزز القيم والسلوكيات للمتعلمين', 10, null, 'student_counselor', 64),
  ('موجه: يُقدم التدخلات النفسية والاجتماعية', 'يُقدم التدخلات النفسية والاجتماعية', 10, null, 'student_counselor', 65),
  ('موجه: يُساعد المتعلمين على التخطيط المهني والتعليمي', 'يُساعد المتعلمين على التخطيط المهني والتعليمي', 5, null, 'student_counselor', 66),
  ('موجه: يُعزز التفوق الدراسي', 'يُعزز التفوق الدراسي', 5, null, 'student_counselor', 67),
  ('موجه: يُقدم تدخلات تربوية للمتأخرين دراسيًا والمعيدين', 'يُقدم تدخلات تربوية للمتأخرين دراسيًا والمعيدين', 5, null, 'student_counselor', 68),
  ('موجه: توعية المتعلمين وأولياء أمورهم بقواعد السلوك والمواظبة', 'توعية المتعلمين وأولياء أمورهم بقواعد السلوك والمواظبة', 5, null, 'student_counselor', 69)
on conflict (key) do update set
  weight = excluded.weight,
  required_duty_type = excluded.required_duty_type;

-- ============ 3و) نموذج تقييم محضر مختبر (دور مختلف كليًا عن المعلم أيضًا) ============
-- بنفس منطق الأدوار المستقلة السابقة، لكن بفارق: أول 5 عناصر هنا (لا 3)
-- مطابقة نصًا ووزنًا لعناصر المعلم الأساسية (10% لكل منها) — رغم ذلك مفاتيحها
-- منفصلة تمامًا (مسبوقة بـ"محضر: ") بدل إعادة استخدام مفاتيح المعلم، حفاظًا
-- على استقلالية كاملة لهذا الدور (كبقية STANDALONE_ROLES) وتبسيطًا لمنطق
-- computeEffectiveElements — لا حاجة لحالة خاصة تُميّز "عنصر مشترك نصًا مع
-- المعلم لكن ضمن دور مستقل" عن بقية عناصر الدور.
insert into public.performance_elements (key, label, weight, weight_with_duty, required_duty_type, sort_order) values
  ('محضر: أداء الواجبات الوظيفية', 'أداء الواجبات الوظيفية', 10, null, 'lab_technician', 70),
  ('محضر: التفاعل مع المجتمع المهني', 'التفاعل مع المجتمع المهني', 10, null, 'lab_technician', 71),
  ('محضر: التفاعل مع أولياء الأمور', 'التفاعل مع أولياء الأمور', 10, null, 'lab_technician', 72),
  ('محضر: التنويع في إستراتيجيات التدريس', 'التنويع في إستراتيجيات التدريس', 10, null, 'lab_technician', 73),
  ('محضر: تحسين نتائج المتعلمين', 'تحسين نتائج المتعلمين', 10, null, 'lab_technician', 74),
  ('محضر: يُعد خطةً يوميةً لأنشطة المختبر', 'يُعد خطةً يوميةً لأنشطة المختبر', 5, null, 'lab_technician', 75),
  ('محضر: المعرفة بالأسس والمفاهيم الفنية', 'المعرفة بالأسس والمفاهيم الفنية', 5, null, 'lab_technician', 76),
  ('محضر: يُوفر المستلزمات اللازمة لأداء التجارب العلمية', 'يُوفر المستلزمات اللازمة لأداء التجارب العلمية', 5, null, 'lab_technician', 77),
  ('محضر: يلتزم بسياسات وإجراءات السلامة المهنية', 'يلتزم بسياسات وإجراءات السلامة المهنية', 5, null, 'lab_technician', 78),
  ('محضر: يُحضر ويُجهز المختبر', 'يُحضر ويُجهز المختبر', 5, null, 'lab_technician', 79),
  ('محضر: تهيئة وتسليم الأجهزة المطلوبة للمعلمين وتخزينها بطريقة سليمة', 'تهيئة وتسليم الأجهزة المطلوبة للمعلمين وتخزينها بطريقة سليمة', 5, null, 'lab_technician', 80),
  ('محضر: يُعد تقرير أنشطة ومهام المختبر الأسبوعية', 'يُعد تقرير أنشطة ومهام المختبر الأسبوعية', 10, null, 'lab_technician', 81),
  ('محضر: يُعد تقارير دورية عن حالة الأجهزة والمعدات', 'يُعد تقارير دورية عن حالة الأجهزة والمعدات', 10, null, 'lab_technician', 82)
on conflict (key) do update set
  weight = excluded.weight,
  required_duty_type = excluded.required_duty_type;

alter table public.profiles add column if not exists duty_type text not null default 'none';
alter table public.profiles drop constraint if exists profiles_duty_type_check;
alter table public.profiles add constraint profiles_duty_type_check check (duty_type in ('none', 'student_activity', 'health_guidance', 'vice_principal', 'school_principal', 'student_counselor', 'lab_technician'));

-- ترحيل من العمود القديم الخاص بالنشاط الطلابي فقط، ثم حذفه — بلا تأثير لو
-- لم يكن موجودًا أصلًا (تركيب هذه الميزة لأول مرة).
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='has_student_activity') then
    update public.profiles set duty_type = 'student_activity' where has_student_activity = true and duty_type = 'none';
    alter table public.profiles drop column has_student_activity;
  end if;
end $$;

drop function if exists public.set_student_activity_flag(uuid, boolean);

-- تعديل هذا الحقل تحديدًا (المعلم لنفسه، أو المسؤول لأي معلم) عبر دالة
-- مضبوطة بدل سياسة RLS عامة على الجدول — لو أضفنا سياسة "المعلم يعدّل
-- ملفه" عامة، يصير بإمكانه تعديل أي عمود آخر بالصف (مثل disabled) بالخطأ.
-- هذه الدالة تتحقق صراحة أن المستدعي إمّا صاحب الحساب نفسه أو مسؤول، وأن
-- القيمة المطلوبة من ضمن الأنواع المعروفة، ولا تلمس أي عمود غير duty_type.
create or replace function public.set_duty_type(target_user_id uuid, duty text)
returns void as $$
begin
  if auth.uid() is null then raise exception 'يجب تسجيل الدخول'; end if; -- بدونه المقارنة أدناه بـnull تمرّ
  if duty not in ('none', 'student_activity', 'health_guidance', 'vice_principal', 'school_principal', 'student_counselor', 'lab_technician') then
    raise exception 'نوع تكليف غير معروف: %', duty;
  end if;
  if auth.uid() <> target_user_id and not public.is_admin(auth.uid()) then
    raise exception 'غير مصرح لك بتعديل هذا الحساب';
  end if;
  update public.profiles set duty_type = duty where id = target_user_id;
end;
$$ language plpgsql security definer;

-- ============ 4) الشواهد ============
create sequence if not exists public.shawahid_ref_seq start with 1;

create table if not exists public.shawahid (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  teacher_name text,
  teacher_email text,
  school text,
  subject text,
  class_name text,
  lesson_title text,
  lesson_date date,
  element_key text not null,
  element_label text not null,
  description text,
  goal text,
  steps jsonb default '[]'::jsonb,
  photo_urls jsonb default '[]'::jsonb,
  quant_impact text,
  qual_impact text,
  reflection text,
  target_level text,
  ref_number text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

/* أُضيفا لاحقًا (ربط شاهد بهدف محدد بالخطة + تصنيف كل شاهد على دورة أدائه) —
   IF NOT EXISTS يجعل هذا آمنًا للتشغيل حتى لو كانا مضافين مسبقًا، وضروري
   لأي قاعدة أُنشئت من نسخة سابقة من هذا الملف لا تتضمنهما: بدونهما يفشل كل
   استعلام في loadPlan() على shawahid بصمت (عمود غير موجود)، فتظهر الخطة
   والنسبة الموزونة فارغتين رغم أن بيانات الخطة نفسها سليمة تمامًا.
   ملاحظة: عمود goal_id بالذات (مرجع FK لـperformance_goals) يُضاف لاحقًا
   بالملف بعد إنشاء ذلك الجدول (قسم 5) لا هنا — راجع تعليقه هناك؛ إنشاؤه هنا
   كان يفشل فعليًا عند تشغيل هذا الملف كاملًا على مشروع جديد فارغ (الغرض
   المعلن بأعلى الملف) لأن performance_goals لم يكن موجودًا بعد بهذه النقطة. */
alter table public.shawahid add column if not exists cycle_year text;

/* أُضيف لاحقًا أيضًا (تصنيف كل شاهد على مرحلة دورة الأداء وقت توثيقه —
   getCycleStageKey بـapp-03) — غائب هنا بنفس سبب غياب login_attempts أعلاه:
   لم يُكتشف غيابه إلا أول تشغيل فعلي لهذا الملف من الصفر (بيئة staging)،
   حيث فشل saveShahid فعليًا بخطأ "Could not find the 'cycle_stage' column
   of 'shawahid' in the schema cache" عند أول محاولة حفظ حقيقية. */
alter table public.shawahid add column if not exists cycle_stage text;

alter table public.shawahid enable row level security;

drop policy if exists "المعلم يشوف شواهده فقط" on public.shawahid;
create policy "المعلم يشوف شواهده فقط"
  on public.shawahid for select using (auth.uid() = user_id);

drop policy if exists "المعلم يضيف شاهد لنفسه فقط" on public.shawahid;
create policy "المعلم يضيف شاهد لنفسه فقط"
  on public.shawahid for insert with check (auth.uid() = user_id);

drop policy if exists "المعلم يعدّل شواهده فقط" on public.shawahid;
create policy "المعلم يعدّل شواهده فقط"
  on public.shawahid for update using (auth.uid() = user_id);

drop policy if exists "المعلم يحذف شواهده فقط" on public.shawahid;
create policy "المعلم يحذف شواهده فقط"
  on public.shawahid for delete using (auth.uid() = user_id);

drop policy if exists "المسؤول يشوف كل الشواهد" on public.shawahid;
create policy "المسؤول يشوف كل الشواهد"
  on public.shawahid for select using (public.is_admin(auth.uid()));

/* تحصين إضافي: التحقق أن photo_urls مصفوفة نصوص وأن كل رابط فيها فعلاً
   رابط تخزين Supabase علني ضمن bucket الصور — يمنع أي مستخدم من إدخال
   قيمة تعسّفية (مثل كود حقن HTML/JS) عبر نداء مباشر لواجهة الإدراج،
   حتى لو تجاوز واجهة التطبيق نفسها. */
-- PostgreSQL لا يسمح بـ subquery داخل CHECK مباشرة، فنلفّ الشرط بدالة
create or replace function public.valid_shawahid_photo_urls(urls jsonb)
returns boolean language sql immutable as $$
  select jsonb_typeof(urls) = 'array'
    and not exists (
      select 1 from jsonb_array_elements_text(urls) as u(url)
      where url !~ '^https://[a-z0-9]+\\.supabase\\.co/storage/v1/object/(public|sign)/shawahid-photos/'
    );
$$;

alter table public.shawahid drop constraint if exists shawahid_photo_urls_valid;
alter table public.shawahid add constraint shawahid_photo_urls_valid
  check (public.valid_shawahid_photo_urls(photo_urls))
  not valid; -- not valid: لا يفحص الصفوف الموجودة مسبقًا (تفاديًا لفشل الترحيل
             -- على بيانات قديمة قد لا تطابق النمط تمامًا)، ويُطبَّق فقط على
             -- أي إدراج/تعديل جديد من الآن فصاعدًا.

drop policy if exists "المسؤول يحذف أي شاهد" on public.shawahid;
create policy "المسؤول يحذف أي شاهد"
  on public.shawahid for delete using (public.is_admin(auth.uid()));

-- رقم مرجعي تلقائي
create or replace function public.set_shahid_ref_number()
returns trigger as $$
begin
  if new.ref_number is null then
    new.ref_number := 'SH-' || to_char(now(),'YYYY') || '-' ||
                      lpad(nextval('public.shawahid_ref_seq')::text, 5, '0');
  end if;
  return new;
end; $$ language plpgsql security definer;

drop trigger if exists trg_set_shahid_ref_number on public.shawahid;
create trigger trg_set_shahid_ref_number
before insert on public.shawahid
for each row execute function public.set_shahid_ref_number();

-- تحديث تلقائي لتاريخ التعديل
create or replace function public.set_shahid_updated_at()
returns trigger as $$
begin new.updated_at = now(); return new; end;
$$ language plpgsql security definer;

drop trigger if exists trg_set_shahid_updated_at on public.shawahid;
create trigger trg_set_shahid_updated_at
before update on public.shawahid
for each row execute function public.set_shahid_updated_at();

-- ============ 4ب) إعداد مساحة تخزين الصور (bucket + سياسات الوصول) ============
-- bucket واحد تُخزَّن فيه صور: الشواهد، إثباتات تسليم خطابات الإحالة السلوكية،
-- وإثباتات تسليم خطابات المتابعة الأكاديمية. مسار الملف يبدأ دائمًا بمعرّف
-- المستخدم (auth.uid()) كأول مجلد — راجع upload paths في التطبيق.
-- ملاحظة: القائمة تشمل أنواع المستندات (PDF/Word/Excel/PowerPoint/CSV/نص)
-- لأن ميزة "إضافة مرفق" (makeSlot مصدر 'file') تسمح بإرفاقها كشاهد، وليس
-- الصور فقط — تقييدها لصور فقط كان سيكسر هذه الميزة الموجودة أصلاً.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'shawahid-photos', 'shawahid-photos', true,
  8388608, -- 8MB كحد أقصى لكل ملف (حماية من إساءة استخدام المساحة)
  array[
    'image/jpeg','image/png','image/webp','image/heic','image/heif','image/gif',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/csv',
    'text/plain'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- القراءة عبر الواجهة لصاحب الملف فقط. الروابط العامة (getPublicUrl) تبقى تعمل للجميع لأن الحاوية عامة؛
-- سياسة "قراءة للجميع" كانت تسمح لأي زائر بسرد كل ملفات كل المعلمين (قد تكون فيها صور طلاب). الحذف (remove) يحتاج
-- قراءة الملف نفسه، فتبقى قراءة المالك لمجلده.
drop policy if exists "قراءة عامة لصور شاهد" on storage.objects;
drop policy if exists "الصور قابلة للعرض للجميع (رابط مباشر)" on storage.objects;
drop policy if exists "المعلم يقرأ ملفاته فقط" on storage.objects;
create policy "المعلم يقرأ ملفاته فقط"
  on storage.objects for select to authenticated
  using (bucket_id = 'shawahid-photos' and (select auth.uid())::text = (storage.foldername(name))[1]);

-- الرفع مسموح فقط ضمن مجلد المستخدم نفسه (أول جزء من المسار = auth.uid())
drop policy if exists "المعلم يرفع ضمن مجلده فقط" on storage.objects;
create policy "المعلم يرفع ضمن مجلده فقط"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'shawahid-photos'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- التعديل/الحذف مسموح فقط لصاحب الملف
drop policy if exists "المعلم يعدّل ملفاته فقط" on storage.objects;
create policy "المعلم يعدّل ملفاته فقط"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'shawahid-photos'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "المعلم يحذف ملفاته فقط" on storage.objects;
create policy "المعلم يحذف ملفاته فقط"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'shawahid-photos'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- ============ 4ج) برامج الأنشطة الطلابية متعددة الحصص ============
-- كيان خفيف: المعلم يخطط لبرنامج (مثل "الإسعافات الأولية" على 4 حصص موزّعة
-- على أسابيع الفصل)، وكل حصة يوثّقها لاحقًا تصبح شاهدًا مستقلاً بجدول
-- shawahid (عمودا program_id/program_session_no أدناه) — البرنامج نفسه لا
-- يُحسب كشاهد، فقط الحصص الموثَّقة فعليًا. sessions تخزّن خطة الجدول
-- الزمني وحالة كل حصة: [{session_no, week_label, done, done_date, shahid_id}].
create table if not exists public.activity_programs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  name text not null,
  total_sessions int not null check (total_sessions between 1 and 30),
  student_count int,
  element_key text,
  cycle_year text,
  sessions jsonb default '[]'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

alter table public.activity_programs enable row level security;

drop policy if exists "المعلم يشوف برامجه فقط" on public.activity_programs;
create policy "المعلم يشوف برامجه فقط"
  on public.activity_programs for select using (auth.uid() = user_id);

drop policy if exists "المعلم يضيف برنامجًا لنفسه فقط" on public.activity_programs;
create policy "المعلم يضيف برنامجًا لنفسه فقط"
  on public.activity_programs for insert with check (auth.uid() = user_id);

drop policy if exists "المعلم يعدّل برامجه فقط" on public.activity_programs;
create policy "المعلم يعدّل برامجه فقط"
  on public.activity_programs for update using (auth.uid() = user_id);

drop policy if exists "المعلم يحذف برامجه فقط" on public.activity_programs;
create policy "المعلم يحذف برامجه فقط"
  on public.activity_programs for delete using (auth.uid() = user_id);

drop policy if exists "المسؤول يشوف كل البرامج" on public.activity_programs;
create policy "المسؤول يشوف كل البرامج"
  on public.activity_programs for select using (public.is_admin(auth.uid()));

create or replace function public.set_activity_program_updated_at()
returns trigger as $$
begin new.updated_at = now(); return new; end;
$$ language plpgsql security definer;

drop trigger if exists trg_activity_program_updated_at on public.activity_programs;
create trigger trg_activity_program_updated_at
before update on public.activity_programs
for each row execute function public.set_activity_program_updated_at();

-- ربط اختياري لكل شاهد بالحصة/البرنامج الذي وثّقه (لو كان أصلاً جزءًا من
-- برنامج متعدد الحصص) — nullable بالكامل، فلا يؤثر على أي شاهد عادي حالي.
alter table public.shawahid add column if not exists program_id uuid references public.activity_programs(id) on delete set null;
alter table public.shawahid add column if not exists program_session_no int;

-- ============ 4د) رسائل الدعم من المعلمين ("تواصل معنا") ============
-- المعلم يرسل رسالة نصية + صورة اختيارية (تُرفع بنفس حاوية shawahid-photos
-- ضمن مجلده الخاص user_id/support/...، فتشملها سياسات الحاوية الحالية
-- دون أي إعداد إضافي). المسؤول وحده يشوف كل الرسائل ويحدّث حالتها.
create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  teacher_name text,
  teacher_email text,
  message text not null,
  photo_url text,
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz default now(),
  resolved_at timestamptz
);

alter table public.support_messages enable row level security;

drop policy if exists "المعلم يضيف رسالته فقط" on public.support_messages;
create policy "المعلم يضيف رسالته فقط"
  on public.support_messages for insert with check (auth.uid() = user_id);

drop policy if exists "المعلم يشوف رسائله فقط" on public.support_messages;
create policy "المعلم يشوف رسائله فقط"
  on public.support_messages for select using (auth.uid() = user_id);

drop policy if exists "المسؤول يشوف كل رسائل الدعم" on public.support_messages;
create policy "المسؤول يشوف كل رسائل الدعم"
  on public.support_messages for select using (public.is_admin(auth.uid()));

drop policy if exists "المسؤول يحدّث حالة رسائل الدعم" on public.support_messages;
create policy "المسؤول يحدّث حالة رسائل الدعم"
  on public.support_messages for update using (public.is_admin(auth.uid()));

drop policy if exists "المسؤول يحذف رسائل الدعم" on public.support_messages;
create policy "المسؤول يحذف رسائل الدعم"
  on public.support_messages for delete using (public.is_admin(auth.uid()));

-- ============ 5) خطة الأداء ============
create or replace function public.set_plan_updated_at()
returns trigger as $$
begin new.updated_at = now(); return new; end;
$$ language plpgsql security definer;

create table if not exists public.performance_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  cycle_year text not null,
  element_key text not null,
  element_label text,
  goal_order int default 0,
  goal_name text,
  template_name text,
  target_level int check (target_level between 1 and 5),
  target_count int default 0,
  personal_note text,
  target_performance text,
  success_indicators jsonb default '[]'::jsonb,
  recommended_evidence jsonb default '[]'::jsonb,
  action_steps jsonb default '[]'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
  -- بلا قيد تفرّد: القاعدة الحية بلا قيد، ووجوده هنا قد يوقف استعادة نسخة احتياطية
);

-- ربط اختياري لكل شاهد بهدف محدد بالخطة — لازم يجي هنا بعد إنشاء الجدول
-- مباشرة، لا قبله بقسم (4) الشواهد (راجع تعليق cycle_year هناك لسبب النقل).
alter table public.shawahid add column if not exists goal_id uuid references public.performance_goals(id) on delete set null;

alter table public.performance_goals enable row level security;

drop policy if exists "المعلم يشوف خطته فقط" on public.performance_goals;
create policy "المعلم يشوف خطته فقط"
  on public.performance_goals for select using (auth.uid() = user_id);

drop policy if exists "المعلم يضيف خطته فقط" on public.performance_goals;
create policy "المعلم يضيف خطته فقط"
  on public.performance_goals for insert with check (auth.uid() = user_id);

drop policy if exists "المعلم يعدّل خطته فقط" on public.performance_goals;
create policy "المعلم يعدّل خطته فقط"
  on public.performance_goals for update using (auth.uid() = user_id);

drop policy if exists "المعلم يحذف خطته فقط" on public.performance_goals;
create policy "المعلم يحذف خطته فقط"
  on public.performance_goals for delete using (auth.uid() = user_id);

drop policy if exists "المسؤول يشوف كل الخطط" on public.performance_goals;
create policy "المسؤول يشوف كل الخطط"
  on public.performance_goals for select using (public.is_admin(auth.uid()));

drop trigger if exists trg_plan_updated_at on public.performance_goals;
create trigger trg_plan_updated_at
before update on public.performance_goals
for each row execute function public.set_plan_updated_at();

-- ترويسة الخطة
create table if not exists public.plan_header (
  user_id uuid references auth.users(id) on delete cascade not null,
  cycle_year text not null,
  role_title text,
  stage text,
  extra_duties text,
  updated_at timestamptz default now(),
  primary key (user_id, cycle_year)
);

/* شبكة أمان: لو كان هذا الجدول أُنشئ بقاعدة بيانات سابقًا (بنسخة قديمة من
   هذا الملف) بلا هذا المفتاح الأساسي — "create table if not exists" أعلاه
   لا يضيفه رجعيًا لجدول موجود مسبقًا. بدونه، upsert(...,{onConflict:
   'user_id,cycle_year'}) بكود التطبيق يتحول لإدراج (insert) عادي في كل
   حفظ بدل تحديث الصف الموجود، فتتراكم صفوف مكررة لنفس المعلم ونفس الدورة —
   وأي قراءة لاحقة عبر .maybeSingle() (loadPlan) تفشل فورًا برسالة "JSON
   object requested, multiple (or no) rows returned"، فتظهر الخطة والنسبة
   الموزونة فارغتين رغم أن بيانات الخطة (performance_goals) نفسها سليمة. */
delete from public.plan_header a
using public.plan_header b
where a.user_id = b.user_id
  and a.cycle_year = b.cycle_year
  and (a.updated_at, a.ctid) < (b.updated_at, b.ctid);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.plan_header'::regclass and contype = 'p'
  ) then
    alter table public.plan_header add primary key (user_id, cycle_year);
  end if;
end $$;

alter table public.plan_header enable row level security;

drop policy if exists "المعلم يدير ترويسة خطته" on public.plan_header;
create policy "المعلم يدير ترويسة خطته"
  on public.plan_header for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "المسؤول يشوف كل الترويسات" on public.plan_header;
create policy "المسؤول يشوف كل الترويسات"
  on public.plan_header for select using (public.is_admin(auth.uid()));

-- ============ 6) التقييم الذاتي ============
create table if not exists public.self_assessment (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  cycle_year text not null,
  element_key text not null,
  element_label text,
  self_level int check (self_level between 1 and 5),
  self_note text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique(user_id, cycle_year, element_key)
);

alter table public.self_assessment enable row level security;

drop policy if exists "المعلم يشوف تقييمه الذاتي فقط" on public.self_assessment;
create policy "المعلم يشوف تقييمه الذاتي فقط"
  on public.self_assessment for select using (auth.uid() = user_id);

drop policy if exists "المعلم يضيف تقييمه الذاتي فقط" on public.self_assessment;
create policy "المعلم يضيف تقييمه الذاتي فقط"
  on public.self_assessment for insert with check (auth.uid() = user_id);

drop policy if exists "المعلم يعدّل تقييمه الذاتي فقط" on public.self_assessment;
create policy "المعلم يعدّل تقييمه الذاتي فقط"
  on public.self_assessment for update using (auth.uid() = user_id);

drop policy if exists "المعلم يحذف تقييمه الذاتي فقط" on public.self_assessment;
create policy "المعلم يحذف تقييمه الذاتي فقط"
  on public.self_assessment for delete using (auth.uid() = user_id);

drop policy if exists "المسؤول يشوف كل التقييمات الذاتية" on public.self_assessment;
create policy "المسؤول يشوف كل التقييمات الذاتية"
  on public.self_assessment for select using (public.is_admin(auth.uid()));

drop trigger if exists trg_self_updated_at on public.self_assessment;
create trigger trg_self_updated_at
before update on public.self_assessment
for each row execute function public.set_plan_updated_at();

-- ============ 7) سجل النشاط ============
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  table_name text not null,
  record_id uuid,
  performed_by uuid,
  performed_by_email text,
  details jsonb,
  created_at timestamptz default now()
);

alter table public.audit_log enable row level security;

drop policy if exists "المسؤول فقط يشوف سجل النشاط" on public.audit_log;
create policy "المسؤول فقط يشوف سجل النشاط"
  on public.audit_log for select using (public.is_admin(auth.uid()));

-- لا يكتب أحد بالسجل من المتصفح: الزناد أدناه (security definer، مالك الجدول يتجاوز RLS) وواجهات الخادم (service role) فقط.
-- فنرفض أي إدراج من المستخدم المسجل (كان auth.uid() is not null فيُلوَّث السجل بإدخالات مزيفة). الاسم محفوظ كما هو.
drop policy if exists "أي مستخدم مسجل يضيف سجل نشاط" on public.audit_log;
create policy "أي مستخدم مسجل يضيف سجل نشاط"
  on public.audit_log for insert with check (false);

create or replace function public.log_shahid_delete()
returns trigger as $$
begin
  insert into public.audit_log (action, table_name, record_id, performed_by, performed_by_email, details)
  values ('delete','shawahid', old.id, auth.uid(),
    (select email from public.profiles where id = auth.uid()),
    jsonb_build_object('ref_number', old.ref_number,'teacher_name', old.teacher_name,
                       'element_label', old.element_label,'owner_id', old.user_id));
  return old;
end; $$ language plpgsql security definer;

drop trigger if exists trg_log_shahid_delete on public.shawahid;
create trigger trg_log_shahid_delete
before delete on public.shawahid
for each row execute function public.log_shahid_delete();

-- ============ 8) مساحة تخزين الصور ============
insert into storage.buckets (id, name, public)
values ('shawahid-photos','shawahid-photos', true)
on conflict (id) do nothing;

drop policy if exists "أي مستخدم مسجل يرفع صوره في مجلده فقط" on storage.objects;
create policy "أي مستخدم مسجل يرفع صوره في مجلده فقط"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'shawahid-photos'
    and auth.uid()::text = (storage.foldername(name))[1]);

-- القراءة عبر الواجهة لصاحب الملف فقط. الروابط العامة (getPublicUrl) تبقى تعمل للجميع لأن الحاوية عامة؛
-- سياسة "قراءة للجميع" كانت تسمح لأي زائر بسرد كل ملفات كل المعلمين (قد تكون فيها صور طلاب). الحذف (remove) يحتاج
-- قراءة الملف نفسه، فتبقى قراءة المالك لمجلده.
drop policy if exists "قراءة عامة لصور شاهد" on storage.objects;
drop policy if exists "الصور قابلة للعرض للجميع (رابط مباشر)" on storage.objects;
drop policy if exists "المعلم يقرأ ملفاته فقط" on storage.objects;
create policy "المعلم يقرأ ملفاته فقط"
  on storage.objects for select to authenticated
  using (bucket_id = 'shawahid-photos' and (select auth.uid())::text = (storage.foldername(name))[1]);

drop policy if exists "المعلم يحذف صوره فقط" on storage.objects;
create policy "المعلم يحذف صوره فقط"
  on storage.objects for delete to authenticated
  using (bucket_id = 'shawahid-photos'
    and auth.uid()::text = (storage.foldername(name))[1]);

-- ============ 9) تعبئة عناصر الأداء الافتراضية ============
insert into public.performance_elements (key, label, weight, sort_order) values
  ('أداء الواجبات الوظيفية','أداء الواجبات الوظيفية',10,1),
  ('التفاعل مع المجتمع المهني','التفاعل مع المجتمع المهني',10,2),
  ('التفاعل مع أولياء الأمور','التفاعل مع أولياء الأمور',10,3),
  ('التنويع في استراتيجيات التدريس','التنويع في استراتيجيات التدريس',10,4),
  ('تحسين نتائج المتعلمين','تحسين نتائج المتعلمين',10,5),
  ('إعداد وتنفيذ خطة التعلم','إعداد وتنفيذ خطة التعلم',10,6),
  ('توظيف تقنيات ووسائل التعلم المناسبة','توظيف تقنيات ووسائل التعلم المناسبة',10,7),
  ('تهيئة البيئة التعليمية','تهيئة البيئة التعليمية',5,8),
  ('الإدارة الصفية','الإدارة الصفية',5,9),
  ('تحليل نتائج المتعلمين وتشخيص مستوياتهم','تحليل نتائج المتعلمين وتشخيص مستوياتهم',10,10),
  ('تنوع أساليب التقويم','تنوع أساليب التقويم',10,11)
on conflict (key) do nothing;

-- ============ موديول إدارة الصف ============
create table if not exists public.classroom_students (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid references auth.users(id) on delete cascade not null,
  full_name text not null,
  grade_level text,
  section_number text,
  student_number text,
  academic_year text not null,
  is_active boolean default true,
  created_at timestamptz default now()
);
alter table public.classroom_students enable row level security;
drop policy if exists "المعلم يشوف طلابه فقط" on public.classroom_students;
create policy "المعلم يشوف طلابه فقط" on public.classroom_students for select using (auth.uid() = teacher_id);
drop policy if exists "المعلم يضيف طالبًا لنفسه فقط" on public.classroom_students;
create policy "المعلم يضيف طالبًا لنفسه فقط" on public.classroom_students for insert with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يعدّل طلابه فقط" on public.classroom_students;
create policy "المعلم يعدّل طلابه فقط" on public.classroom_students for update using (auth.uid() = teacher_id);
drop policy if exists "المعلم يحذف طلابه فقط" on public.classroom_students;
create policy "المعلم يحذف طلابه فقط" on public.classroom_students for delete using (auth.uid() = teacher_id);
drop policy if exists "المسؤول يشوف كل الطلاب" on public.classroom_students;
create policy "المسؤول يشوف كل الطلاب" on public.classroom_students for select using (public.is_admin(auth.uid()));

create table if not exists public.classroom_grade_levels (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid references auth.users(id) on delete cascade not null,
  academic_year text not null,
  name text not null,
  created_at timestamptz default now()
);
alter table public.classroom_grade_levels enable row level security;
drop policy if exists "المعلم يدير مراحله فقط - عرض" on public.classroom_grade_levels;
create policy "المعلم يدير مراحله فقط - عرض" on public.classroom_grade_levels for select using (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير مراحله فقط - إضافة" on public.classroom_grade_levels;
create policy "المعلم يدير مراحله فقط - إضافة" on public.classroom_grade_levels for insert with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير مراحله فقط - حذف" on public.classroom_grade_levels;
create policy "المعلم يدير مراحله فقط - حذف" on public.classroom_grade_levels for delete using (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير مراحله فقط - تعديل" on public.classroom_grade_levels;
create policy "المعلم يدير مراحله فقط - تعديل" on public.classroom_grade_levels for update using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

create table if not exists public.classroom_sections (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid references auth.users(id) on delete cascade not null,
  grade_level_id uuid references public.classroom_grade_levels(id) on delete cascade not null,
  academic_year text not null,
  name text not null,
  created_at timestamptz default now()
);
alter table public.classroom_sections enable row level security;
drop policy if exists "المعلم يدير شعبه فقط - عرض" on public.classroom_sections;
create policy "المعلم يدير شعبه فقط - عرض" on public.classroom_sections for select using (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير شعبه فقط - إضافة" on public.classroom_sections;
create policy "المعلم يدير شعبه فقط - إضافة" on public.classroom_sections for insert with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير شعبه فقط - حذف" on public.classroom_sections;
create policy "المعلم يدير شعبه فقط - حذف" on public.classroom_sections for delete using (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير شعبه فقط - تعديل" on public.classroom_sections;
create policy "المعلم يدير شعبه فقط - تعديل" on public.classroom_sections for update using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

-- ربط الطالب بشعبته بالمعرّف (section_id) — المرجع الفعلي للشعبة؛ نصّا
-- grade_level/section_number يبقيان نسخة مكتوبة بالاسم الرسمي للكود القديم.
-- المفتاح المركّب (section_id, teacher_id) يمنع ربط طالب بشعبة معلم آخر.
-- يجب أن يأتي بعد إنشاء classroom_sections (مرجع FK) لا داخل تعريف
-- classroom_students أعلاه. حذف الشعبة يفكّ الربط فقط (set null) ولا يحذف طلابها.
-- (فحص وجود القيد بدل drop/add: القيد الفريد تعتمد عليه مفاتيح خارجية، فحذفه
-- عند إعادة تشغيل الملف يفشل)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_sections_id_teacher_key' and conrelid = 'public.classroom_sections'::regclass) then
    alter table public.classroom_sections add constraint classroom_sections_id_teacher_key unique (id, teacher_id);
  end if;
end $$;
alter table public.classroom_students add column if not exists section_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_students_section_fk' and conrelid = 'public.classroom_students'::regclass) then
    alter table public.classroom_students add constraint classroom_students_section_fk foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade on delete set null (section_id);
  end if;
end $$;
create index if not exists classroom_students_section_id_idx on public.classroom_students(section_id);
-- جوال الطالب وولي الأمر (اختياريان، أرقام دولية فقط). للتواصل بواتساب؛ لا يدخلان أي تقرير.
alter table public.classroom_students add column if not exists student_phone text;
alter table public.classroom_students add column if not exists guardian_phone text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_students_student_phone_chk' and conrelid = 'public.classroom_students'::regclass) then
    alter table public.classroom_students add constraint classroom_students_student_phone_chk check (student_phone is null or student_phone ~ '^[0-9]{9,15}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'classroom_students_guardian_phone_chk' and conrelid = 'public.classroom_students'::regclass) then
    alter table public.classroom_students add constraint classroom_students_guardian_phone_chk check (guardian_phone is null or guardian_phone ~ '^[0-9]{9,15}$');
  end if;
end $$;

-- إرسال تقرير الطالب برابط مؤقت (واتساب): حاوية خاصة + سجل بالروابط الصادرة. الجدول مؤقت بطبيعته
-- (يُنظَّف بعد انتهاء الرابط) فهو عمدًا غير مُدرَج بقوائم exportFullBackup/exportBackup ولا بسلة المحذوفات.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-shares', 'report-shares', false, 8388608, array['application/pdf'])
on conflict (id) do nothing;
drop policy if exists "report-shares: المعلم يرفع ضمن مجلده فقط" on storage.objects;
create policy "report-shares: المعلم يرفع ضمن مجلده فقط" on storage.objects for insert to authenticated
  with check (bucket_id = 'report-shares' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "report-shares: المعلم يقرأ ملفاته فقط" on storage.objects;
create policy "report-shares: المعلم يقرأ ملفاته فقط" on storage.objects for select to authenticated
  using (bucket_id = 'report-shares' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "report-shares: المعلم يحذف ملفاته فقط" on storage.objects;
create policy "report-shares: المعلم يحذف ملفاته فقط" on storage.objects for delete to authenticated
  using (bucket_id = 'report-shares' and (storage.foldername(name))[1] = (select auth.uid())::text);
create table if not exists public.student_report_shares (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id uuid not null,
  object_path text not null unique,
  version text not null check (version in ('grades', 'analytical')),
  recipient text not null check (recipient in ('guardian', 'student')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists student_report_shares_teacher_exp_idx on public.student_report_shares(teacher_id, expires_at);
alter table public.student_report_shares enable row level security;
drop policy if exists "المعلم يدير روابط تقاريره فقط" on public.student_report_shares;
create policy "المعلم يدير روابط تقاريره فقط" on public.student_report_shares for all
  using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
-- رمز قصير لرابط تقرير الطالب (/r/<رمز> عبر api/r.js)
alter table public.student_report_shares add column if not exists short_code text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'student_report_shares_short_code_chk' and conrelid = 'public.student_report_shares'::regclass) then
    alter table public.student_report_shares add constraint student_report_shares_short_code_chk check (short_code is null or short_code ~ '^[a-z2-9]{12,32}$');
  end if;
end $$;
create unique index if not exists student_report_shares_short_code_key on public.student_report_shares(short_code) where short_code is not null;




-- ربط برامج الأنشطة بالشُعب (اختياري، تعدد-لتعدد) — استخدام فعلي للتخطيط:
-- عدّ الطلبة التلقائي وتحذير تعارض الجدولة بين برامج مختلفة بنفس الشعبة
-- بنفس الأسبوع (راجع app-10-programs.js). حذف تلقائي للرابط عند حذف
-- البرنامج أو الشعبة (on delete cascade) — لا مراجع يتيمة.
create table if not exists public.program_sections (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid references auth.users(id) on delete cascade not null,
  program_id uuid references public.activity_programs(id) on delete cascade not null,
  section_id uuid references public.classroom_sections(id) on delete cascade not null,
  created_at timestamptz default now(),
  unique(program_id, section_id)
);
alter table public.program_sections enable row level security;
drop policy if exists "المعلم يشوف روابط برامجه فقط" on public.program_sections;
create policy "المعلم يشوف روابط برامجه فقط" on public.program_sections for select using (auth.uid() = teacher_id);
drop policy if exists "المعلم يربط برامجه فقط" on public.program_sections;
create policy "المعلم يربط برامجه فقط" on public.program_sections for insert with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يحذف روابط برامجه فقط" on public.program_sections;
create policy "المعلم يحذف روابط برامجه فقط" on public.program_sections for delete using (auth.uid() = teacher_id);

-- أي شاهد يوثّق حصة من برنامج مرتبط بأكثر من شعبة يُسجَّل بشعبته المحدَّدة
-- هنا (توثيق كل شعبة بوقتها الخاص بشاهد مستقل) — nullable، وعلى delete set
-- null لا تتأثر بقية بيانات الشاهد لو حُذفت الشعبة لاحقًا. يجب أن يأتي هذا
-- بعد إنشاء classroom_sections أعلاه (مرجع FK)، لا بجانب عمودي program_id/
-- program_session_no الأقدم (قبل إنشاء classroom_sections بمئات الأسطر).
alter table public.shawahid add column if not exists program_section_id uuid references public.classroom_sections(id) on delete set null;

-- ============ ختم مصدر الشاهد (app-51: أعمال تنتظر التوثيق) ============
-- شاهد بُني من عمل مسجّل في التطبيق (خطة درس، حصة برنامج، مهمة أدائية، متابعة) يحمل
-- نوع مصدره وسطرًا قصيرًا عنه («رُصدت درجات 26 من 28») فيظهر بالبطاقة والـPDF «مصدره: ...».
-- nullable بالكامل: لا أثر على أي شاهد حالي. قبل تشغيله يُحفظ الشاهد بلا ختم (لا يتعطل الحفظ).
alter table public.shawahid add column if not exists source_type text;
alter table public.shawahid add column if not exists source_note text;
alter table public.shawahid add column if not exists source_ref text;
alter table public.shawahid drop constraint if exists shawahid_source_valid;
alter table public.shawahid add constraint shawahid_source_valid check (
  (source_type is null or source_type in ('lesson_plan', 'program_session', 'task', 'followup', 'survey', 'lessons_month', 'test_analysis', 'rubric_test'))
  and (source_note is null or char_length(source_note) <= 200)
  and (source_ref is null or source_ref ~ '^[a-z_]{2,20}:[A-Za-z0-9:-]{1,100}$')
);
-- المرحلة الثانية: مصادر بلا عمود ربط في جداولها (استبانة، شهر رصد، تحليل اختبار، سلّم تقدير) تُعرَّف بمرجع
-- نصي ثابت (survey:<معرّف>، lessons_month:2026-10 ...). الفهرس الفريد يمنع أن يصير العمل الواحد شاهدين،
-- وحذف الشاهد يحرّر المرجع فيعود العمل لقائمة «أعمال تنتظر التوثيق».
create unique index if not exists shawahid_source_ref_key on public.shawahid(user_id, source_ref) where source_ref is not null;

-- ============ رابط الاطلاع على الشواهد للإدارة (app-52، api/p.js) ============
-- رابط قراءة فقط /p/<رمز> يعرض شواهد دورة واحدة مرتبة بالعناصر لمن يرسله المعلم (المدير، المشرف).
-- - الرمز عشوائي (14 حرفًا من 31 ≈ 70 بت)، والمدة حتى 120 يومًا، والإلغاء بحذف السجل (لا توابع له: بلا سلة).
-- - الصفحة تقرأ بمفتاح الخادم بالرمز وحده، شواهد صاحب الرابط ودورته فقط، ولا تعمل لحساب معطَّل.
-- - خارج النسخة الشاملة عمدًا (رابط مؤقت لا قيمة لاستعادته)، وداخل سياسة تعطيل الحساب.
create table if not exists public.portfolio_shares (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code text not null unique check (code ~ '^[a-z2-9]{14,32}$'),
  label text check (label is null or char_length(label) <= 60),
  cycle_year text not null check (char_length(cycle_year) between 4 and 20),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (expires_at <= created_at + interval '121 days')
);
create index if not exists portfolio_shares_teacher_idx on public.portfolio_shares(teacher_id, expires_at);
-- رسالة المعلم أعلى الصفحة، وعدّاد الفتح الذي يراه المعلم (2026-11-29). العدّاد يكتبه الخادم وحده (لا سياسة update للمعلم).
alter table public.portfolio_shares add column if not exists note text check (note is null or char_length(note) <= 300);
alter table public.portfolio_shares add column if not exists view_count integer not null default 0;
alter table public.portfolio_shares add column if not exists last_viewed_at timestamptz;
alter table public.portfolio_shares enable row level security;
-- لا تعديل بعد الإنشاء (لا سياسة update): الرمز والمدة والدورة ثابتة، والإلغاء حذف وحسب.
drop policy if exists "المعلم يدير روابط شواهده فقط" on public.portfolio_shares;
drop policy if exists "المعلم يقرأ روابط شواهده" on public.portfolio_shares;
create policy "المعلم يقرأ روابط شواهده" on public.portfolio_shares for select to authenticated using (auth.uid() = teacher_id);
drop policy if exists "المعلم ينشئ روابط شواهده" on public.portfolio_shares;
create policy "المعلم ينشئ روابط شواهده" on public.portfolio_shares for insert to authenticated with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يلغي روابط شواهده" on public.portfolio_shares;
create policy "المعلم يلغي روابط شواهده" on public.portfolio_shares for delete to authenticated using (auth.uid() = teacher_id);
-- وقت الإنشاء من الخادم لا من المتصفح، والمدة بين الآن و121 يومًا (قيد الجدول وحده يقارن بوقت يرسله العميل)
create or replace function public.portfolio_shares_guard()
returns trigger language plpgsql set search_path = '' as $fn$
begin
  new.created_at := now();
  new.view_count := 0;
  new.last_viewed_at := null;
  if new.expires_at <= now() or new.expires_at > now() + interval '121 days' then
    raise exception 'portfolio_share_bad_expiry';
  end if;
  return new;
end
$fn$;
drop trigger if exists trg_portfolio_shares_guard on public.portfolio_shares;
create trigger trg_portfolio_shares_guard before insert on public.portfolio_shares
for each row execute function public.portfolio_shares_guard();
-- تسجيل فتح الرابط من صفحة /p/ (مفتاح الخادم وحده): +1 وآخر وقت، لرابط ساري فقط. بصلاحية المستدعي (لا security definer)،
-- ومسحوبة من الزائر والمعلم: لا أحد غير الخادم يضخّم عدّاد غيره.
create or replace function public.portfolio_share_viewed(p_code text)
returns void language sql set search_path = '' as $fn$
  update public.portfolio_shares set view_count = view_count + 1, last_viewed_at = now()
  where code = p_code and expires_at > now();
$fn$;
revoke execute on function public.portfolio_share_viewed(text) from public, anon, authenticated;
grant execute on function public.portfolio_share_viewed(text) to service_role;

-- ============================================================
-- سجل الدرجات والاستعادة (30 يومًا)
-- كل تغيير في درجات المعلم (إضافة/تعديل/حذف) يُحفظ هنا تلقائيًا بمشغّل في القاعدة نفسها: القيمة قبل التغيير
-- وبعده. فلا خطأ في التطبيق ولا جهاز قديم ولا إعداد يتجاوزه. منه يستعيد المعلم درجات شعبة كما كانت قبل أي
-- لحظة (grade_history_restore)، بمعاينة أولًا. (سبب إنشائه: مسح «يبدأ من» القديم لدرجات معلمين، 2026-11-17،
-- وخطة Supabase المجانية بلا نسخ احتياطية.)
-- - يكتبه المشغّل وحده (security definer). المعلم يقرأ سجله فقط (لا غيره ولا المسؤول)، ولا يعدّله ولا يحذفه.
-- - الجداول المسجَّلة: الكشف، ودرجات الفترات، وتسليم الواجبات، ودرجات المهام الأدائية، ورصد المكوّنات الخاصة.
-- - يُنظَّف ما مضى عليه 30 يومًا عند دخول صاحبه (grade_history_cleanup).
-- - الاستعادة نفسها تُسجَّل، فيُتراجع عنها بالطريقة نفسها.
-- آمن التكرار.
-- ============================================================
create table if not exists public.grade_history (
  id bigint generated always as identity primary key,
  teacher_id uuid not null references auth.users(id) on delete cascade,
  section_id uuid,
  tbl text not null check (tbl in ('classroom_grade_scores', 'classroom_grade_period_scores', 'classroom_homework_status', 'classroom_task_students', 'classroom_tool_marks')),
  op text not null check (op in ('I', 'U', 'D')),
  row_key text not null,
  old_row jsonb,
  new_row jsonb,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now()
);
create index if not exists grade_history_section_idx on public.grade_history(teacher_id, section_id, changed_at desc);
create index if not exists grade_history_time_idx on public.grade_history(changed_at);

alter table public.grade_history enable row level security;
drop policy if exists "سجل الدرجات: قراءة المالك فقط" on public.grade_history;
create policy "سجل الدرجات: قراءة المالك فقط"
  on public.grade_history for select to authenticated using (auth.uid() = teacher_id);
revoke all on public.grade_history from anon, authenticated; -- Supabase يمنح الجداول الجديدة كل الصلاحيات افتراضيًا: المشغّل وحده يكتب
grant select on public.grade_history to authenticated;

-- المشغّل: صف لكل تغيير (التعديل الذي لا يغيّر إلا updated_at لا يُسجَّل)
create or replace function public.grade_history_log() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare v_old jsonb; v_new jsonb; v_row jsonb; v_key text; v_sec uuid; v_teacher uuid;
begin
  if tg_op = 'DELETE' then v_old := to_jsonb(old); v_row := v_old;
  elsif tg_op = 'INSERT' then v_new := to_jsonb(new); v_row := v_new;
  else
    v_old := to_jsonb(old); v_new := to_jsonb(new); v_row := v_new;
    if (v_old - 'updated_at') = (v_new - 'updated_at') then return null; end if;
  end if;
  v_teacher := (v_row->>'teacher_id')::uuid;
  if v_teacher is null then return null; end if;
  if tg_table_name in ('classroom_grade_scores', 'classroom_grade_period_scores') then
    v_key := (v_row->>'column_id') || '|' || (v_row->>'student_id')
      || case when tg_table_name = 'classroom_grade_period_scores' then '|' || (v_row->>'period') else '' end;
    select c.section_id into v_sec from public.classroom_grade_columns c where c.id = (v_row->>'column_id')::uuid;
  elsif tg_table_name = 'classroom_homework_status' then
    v_key := (v_row->>'homework_id') || '|' || (v_row->>'student_id');
    select h.section_id into v_sec from public.classroom_homework h where h.id = (v_row->>'homework_id')::uuid;
  elsif tg_table_name = 'classroom_task_students' then
    v_key := (v_row->>'task_id') || '|' || (v_row->>'student_id');
    select t.section_id into v_sec from public.classroom_tasks t where t.id = (v_row->>'task_id')::uuid;
  else
    v_key := (v_row->>'tool_id') || '|' || (v_row->>'student_id') || '|' || (v_row->>'mark_date') || '|' || (v_row->>'period');
    v_sec := (v_row->>'section_id')::uuid;
  end if;
  insert into public.grade_history (teacher_id, section_id, tbl, op, row_key, old_row, new_row)
    values (v_teacher, v_sec, tg_table_name, left(tg_op, 1), v_key, v_old, v_new);
  return null;
end
$fn$;
revoke execute on function public.grade_history_log() from public, anon, authenticated;

do $do$
declare v_t text;
begin
  foreach v_t in array array['classroom_grade_scores', 'classroom_grade_period_scores', 'classroom_homework_status', 'classroom_task_students', 'classroom_tool_marks'] loop
    if to_regclass(format('public.%I', v_t)) is null then continue; end if;
    execute format('drop trigger if exists trg_grade_history on public.%I', v_t);
    execute format('create trigger trg_grade_history after insert or update or delete on public.%I for each row execute function public.grade_history_log()', v_t);
  end loop;
end
$do$;

-- تنظيف سجل صاحبه بعد 30 يومًا (يستدعيه التطبيق بعد الدخول)
create or replace function public.grade_history_cleanup() returns integer
language plpgsql security definer set search_path = '' as $fn$
declare v_uid uuid := auth.uid(); v_n integer;
begin
  if v_uid is null then return 0; end if;
  delete from public.grade_history where teacher_id = v_uid and changed_at < now() - interval '30 days';
  get diagnostics v_n = row_count;
  return v_n;
end
$fn$;
revoke execute on function public.grade_history_cleanup() from public, anon;
grant execute on function public.grade_history_cleanup() to authenticated;

-- لحظات التغيير في شعبة (بالدقيقة، الأحدث أولًا): منها يختار المعلم «استرجع ما قبل هذا»
create or replace function public.grade_history_moments(p_section uuid)
returns table (at timestamptz, changes bigint, deletes bigint, tbls text[])
language sql stable security invoker set search_path = '' as $fn$
  select date_trunc('minute', h.changed_at), count(*), count(*) filter (where h.op = 'D'), array_agg(distinct h.tbl)
  from public.grade_history h
  where h.teacher_id = auth.uid() and h.section_id = p_section
  group by 1 order by 1 desc limit 300
$fn$;
revoke execute on function public.grade_history_moments(uuid) from public, anon;
grant execute on function public.grade_history_moments(uuid) to authenticated;

-- قيمة الصف كما تُعرض للمعلم (للمعاينة والمقارنة)
create or replace function public.grade_history_val(p_tbl text, p_row jsonb) returns text
language sql immutable set search_path = '' as $fn$
  select case
    when p_row is null then null
    when p_tbl = 'classroom_homework_status' then p_row->>'status'
    when p_tbl = 'classroom_tool_marks' then p_row->>'value'
    when p_tbl = 'classroom_task_students' then coalesce(p_row->>'score', '') || '|' || coalesce(p_row->>'group_no', '')
    else (p_row->>'score')
  end
$fn$;

-- استعادة شعبة كما كانت قبل p_at. p_apply = false: معاينة فقط (لا يُكتب شيء).
-- لكل صف تغيّر بعد p_at: حالته قبل أول تغيير بعدها (لا صف = لم يكن موجودًا فيُحذف). معاملة واحدة.
-- المعلم يستعيد بياناته فقط (teacher_id = auth.uid() صراحةً في كل خطوة، فوق RLS).
create or replace function public.grade_history_restore(p_section uuid, p_at timestamptz, p_apply boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $fn$
declare
  v_uid uuid := auth.uid(); r record; v_k jsonb; v_t jsonb; v_cur jsonb;
  v_items jsonb := '[]'::jsonb; v_n integer := 0; v_skip integer := 0; v_label text; v_student text; v_derived boolean;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if p_section is null or p_at is null then raise exception 'bad args'; end if;
  if not exists (select 1 from public.classroom_sections s where s.id = p_section and s.teacher_id = v_uid) then
    raise exception 'section not found';
  end if;
  for r in
    select distinct on (h.tbl, h.row_key) h.tbl, h.row_key, h.op, h.old_row, h.new_row
    from public.grade_history h
    where h.teacher_id = v_uid and h.section_id = p_section and h.changed_at >= p_at
    order by h.tbl, h.row_key, h.changed_at, h.id
  loop
    v_k := coalesce(r.old_row, r.new_row);
    v_t := case when r.op = 'I' then null else r.old_row end;
    -- الحالة الآن
    if r.tbl = 'classroom_grade_scores' then
      select to_jsonb(x) into v_cur from public.classroom_grade_scores x where x.teacher_id = v_uid and x.column_id = (v_k->>'column_id')::uuid and x.student_id = (v_k->>'student_id')::uuid;
    elsif r.tbl = 'classroom_grade_period_scores' then
      select to_jsonb(x) into v_cur from public.classroom_grade_period_scores x where x.teacher_id = v_uid and x.column_id = (v_k->>'column_id')::uuid and x.student_id = (v_k->>'student_id')::uuid and x.period = (v_k->>'period')::smallint;
    elsif r.tbl = 'classroom_homework_status' then
      select to_jsonb(x) into v_cur from public.classroom_homework_status x where x.teacher_id = v_uid and x.homework_id = (v_k->>'homework_id')::uuid and x.student_id = (v_k->>'student_id')::uuid;
    elsif r.tbl = 'classroom_task_students' then
      select to_jsonb(x) into v_cur from public.classroom_task_students x where x.teacher_id = v_uid and x.task_id = (v_k->>'task_id')::uuid and x.student_id = (v_k->>'student_id')::uuid;
    else
      select to_jsonb(x) into v_cur from public.classroom_tool_marks x where x.teacher_id = v_uid and x.tool_id = (v_k->>'tool_id')::uuid and x.student_id = (v_k->>'student_id')::uuid and x.mark_date = (v_k->>'mark_date')::date and x.period = (v_k->>'period')::smallint;
    end if;
    if public.grade_history_val(r.tbl, v_cur) is not distinct from public.grade_history_val(r.tbl, v_t) then continue; end if;
    -- درجة الكشف لعمود بفترات مشتقة من فترات الطالب: تُستعاد ولا تُعدّ ولا تُعرض مرتين
    v_derived := r.tbl = 'classroom_grade_scores' and exists (select 1 from public.grade_history h2
      where h2.teacher_id = v_uid and h2.section_id = p_section and h2.tbl = 'classroom_grade_period_scores'
        and h2.changed_at >= p_at and h2.row_key like r.row_key || '|%');
    if not v_derived then v_n := v_n + 1; end if;
    if not v_derived and v_n <= 400 then
      select st.full_name into v_student from public.classroom_students st where st.id = (v_k->>'student_id')::uuid and st.teacher_id = v_uid;
      v_label := case r.tbl
        when 'classroom_grade_scores' then (select c.name from public.classroom_grade_columns c where c.id = (v_k->>'column_id')::uuid)
        when 'classroom_grade_period_scores' then (select c.name from public.classroom_grade_columns c where c.id = (v_k->>'column_id')::uuid) || ' · ف' || (v_k->>'period')
        when 'classroom_homework_status' then (select h.title from public.classroom_homework h where h.id = (v_k->>'homework_id')::uuid)
        when 'classroom_task_students' then (select t.title from public.classroom_tasks t where t.id = (v_k->>'task_id')::uuid)
        else (select ct.name from public.classroom_custom_tools ct where ct.id = (v_k->>'tool_id')::uuid) || ' · ' || (v_k->>'mark_date')
      end;
      v_items := v_items || jsonb_build_object('tbl', r.tbl, 'student', v_student, 'item', v_label,
        'now', public.grade_history_val(r.tbl, v_cur), 'then', public.grade_history_val(r.tbl, v_t));
    end if;
    if not coalesce(p_apply, false) then continue; end if;
    begin
      if r.tbl = 'classroom_grade_scores' then
        delete from public.classroom_grade_scores x where x.teacher_id = v_uid and x.column_id = (v_k->>'column_id')::uuid and x.student_id = (v_k->>'student_id')::uuid;
        if v_t is not null then
          insert into public.classroom_grade_scores (teacher_id, column_id, student_id, score)
            values (v_uid, (v_t->>'column_id')::uuid, (v_t->>'student_id')::uuid, (v_t->>'score')::numeric);
        end if;
      elsif r.tbl = 'classroom_grade_period_scores' then
        delete from public.classroom_grade_period_scores x where x.teacher_id = v_uid and x.column_id = (v_k->>'column_id')::uuid and x.student_id = (v_k->>'student_id')::uuid and x.period = (v_k->>'period')::smallint;
        if v_t is not null then
          insert into public.classroom_grade_period_scores (teacher_id, column_id, student_id, period, score)
            values (v_uid, (v_t->>'column_id')::uuid, (v_t->>'student_id')::uuid, (v_t->>'period')::smallint, (v_t->>'score')::numeric);
        end if;
      elsif r.tbl = 'classroom_homework_status' then
        delete from public.classroom_homework_status x where x.teacher_id = v_uid and x.homework_id = (v_k->>'homework_id')::uuid and x.student_id = (v_k->>'student_id')::uuid;
        if v_t is not null then
          insert into public.classroom_homework_status (teacher_id, homework_id, student_id, status, updated_at)
            values (v_uid, (v_t->>'homework_id')::uuid, (v_t->>'student_id')::uuid, v_t->>'status', now());
        end if;
      elsif r.tbl = 'classroom_task_students' then
        delete from public.classroom_task_students x where x.teacher_id = v_uid and x.task_id = (v_k->>'task_id')::uuid and x.student_id = (v_k->>'student_id')::uuid;
        if v_t is not null then
          insert into public.classroom_task_students (teacher_id, task_id, student_id, score, group_no)
            values (v_uid, (v_t->>'task_id')::uuid, (v_t->>'student_id')::uuid, (v_t->>'score')::numeric, (v_t->>'group_no')::smallint);
        end if;
      else
        delete from public.classroom_tool_marks x where x.teacher_id = v_uid and x.tool_id = (v_k->>'tool_id')::uuid and x.student_id = (v_k->>'student_id')::uuid and x.mark_date = (v_k->>'mark_date')::date and x.period = (v_k->>'period')::smallint;
        if v_t is not null then
          insert into public.classroom_tool_marks (teacher_id, tool_id, student_id, section_id, academic_year, semester, mark_date, period, value)
            values (v_uid, (v_t->>'tool_id')::uuid, (v_t->>'student_id')::uuid, (v_t->>'section_id')::uuid, v_t->>'academic_year',
              (v_t->>'semester')::smallint, (v_t->>'mark_date')::date, (v_t->>'period')::smallint, (v_t->>'value')::numeric);
        end if;
      end if;
    exception when others then
      v_skip := v_skip + 1; -- طالب/عمود/واجب حُذف بعدها، أو درجة فوق حد عمود خُفّض: يُتخطّى ويُعدّ
    end;
  end loop;
  return jsonb_build_object('changes', v_n, 'skipped', v_skip, 'applied', coalesce(p_apply, false), 'items', v_items);
end
$fn$;
revoke execute on function public.grade_history_restore(uuid, timestamptz, boolean) from public, anon;
grant execute on function public.grade_history_restore(uuid, timestamptz, boolean) to authenticated;

-- الجدول يُنشأ هنا قبل أول استعمال له
-- تخصيص التطبيق لكل معلم: الأقسام والأدوات الظاهرة (المخفي يبقى ببياناته)
create table if not exists public.user_app_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  features jsonb not null default '{}'::jsonb check (jsonb_typeof(features) = 'object' and pg_column_size(features) < 4000),
  updated_at timestamptz not null default now()
);
alter table public.user_app_settings enable row level security;
drop policy if exists "المعلم يدير إعداداته فقط" on public.user_app_settings;
create policy "المعلم يدير إعداداته فقط" on public.user_app_settings for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- قفل الفترات المنتهية
-- الفترة التي أنهاها المعلم تُقفل في القاعدة نفسها: لا يُضاف فيها رصد ولا يُعدَّل ولا يُحذف — من أي شاشة أو جهاز
-- أو إعداد — حتى يفتحها المعلم صراحةً («فتح للتعديل»). (السبب: إعدادات الفترات و«يبدأ من» القديمة غيّرت
-- درجات فترات منتهية عند معلمين، 2026-11-17.)
-- - القفل في عمود مستقل period_locks على user_app_settings: حفظ الإعدادات (features) لا يكتبه أبدًا، فلا يمحوه
--   جهاز قديم. الشكل: {"سنة|فصل": {"<هوية المكوّن>": {"p": آخر فترة مقفلة, "before": "يوم بدء الفترة التالية"}}}.
-- - المرصود بفترة (المشاركة والعدّاد): تُقفل درجات الفترات حتى p. المؤرَّخ (تسليم الواجبات، المهام، رصد الحالة/الدرجة):
--   يُقفل ما تاريخه قبل before (موعد الواجب، موعد المهمة أو يوم إنشائها، يوم الحصة).
--   والواجب/المهمة الذي يحمل فترته (grade_period، 3.66) يُقفل بها كالمرصود بفترة.
-- - 3.71: قفل لكل فترة مستقل: {"periods": {"1": {"from": null|يوم, "before": يوم}, "2": {...}}} — فتح الأولى لا يمسّ الثانية.
--   المرصود بفترة: الفترة في القائمة. المؤرَّخ: تاريخه داخل مدى فترة مقفلة. الشكل القديم {p, before} يبقى مفهومًا (لا ترحيل).
--   يكتبه set_period_lock_v2 (المفتاح كله ذرّيًا)؛ وset_period_lock القديم باقٍ للأجهزة بنسخة قديمة.
-- - الحذف المتتابع (حذف طالب أو عمود أو واجب أو حساب) لا يُمنع، واسترجاع السلة يتجاوز القفل (يعيد ما كان).
-- آمن التكرار.
-- ============================================================
alter table public.user_app_settings add column if not exists period_locks jsonb not null default '{}'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'user_app_settings_period_locks_chk' and conrelid = 'public.user_app_settings'::regclass) then
    alter table public.user_app_settings add constraint user_app_settings_period_locks_chk
      check (jsonb_typeof(period_locks) = 'object' and octet_length(period_locks::text) <= 20000);
  end if;
end $$;

-- هل يقع هذا الصف داخل فترة مقفلة؟ (false لكل ما لا يخصه القفل، وللحذف المتتابع بعد حذف الأصل)
create or replace function public.grade_lock_blocked(p_tbl text, r jsonb) returns boolean
language plpgsql stable security definer set search_path = '' as $fn$
declare v_t uuid := (r->>'teacher_id')::uuid; v_key text; v_term text; v_per smallint; v_date date; v_lock jsonb;
begin
  if v_t is null or coalesce(current_setting('shahid.lock_bypass', true), '') = 'on' then return false; end if;
  if not exists (select 1 from public.classroom_students s where s.id = (r->>'student_id')::uuid) then return false; end if;
  if p_tbl in ('classroom_grade_period_scores', 'classroom_grade_extra') then
    select case when c.tool_id is not null then 'tool:' || c.tool_id::text when c.kind = 'participation' then 'kind:participation' end,
           c.academic_year || '|' || c.semester
      into v_key, v_term from public.classroom_grade_columns c where c.id = (r->>'column_id')::uuid;
    v_per := (r->>'period')::smallint;
  elsif p_tbl = 'classroom_homework_status' then
    select 'kind:homework', h.academic_year || '|' || h.semester, h.due_date, h.grade_period
      into v_key, v_term, v_date, v_per from public.classroom_homework h where h.id = (r->>'homework_id')::uuid;
  elsif p_tbl = 'classroom_task_students' then
    select 'kind:task', t.academic_year || '|' || t.semester, coalesce(t.due_date, t.created_at::date), t.grade_period
      into v_key, v_term, v_date, v_per from public.classroom_tasks t where t.id = (r->>'task_id')::uuid;
  elsif p_tbl = 'classroom_improvement_scores' then
    select case when i.target = 'task' and (i.grade_period is not null or t.id is not null) then 'kind:task' end, i.academic_year || '|' || i.semester,
           coalesce(i.grade_period, t.grade_period), case when t.id is not null then coalesce(t.due_date, t.created_at::date) end
      into v_key, v_term, v_per, v_date from public.classroom_improvements i left join public.classroom_tasks t on t.id = i.task_id
      where i.id = (r->>'improvement_id')::uuid;
  elsif p_tbl = 'classroom_tool_marks' then
    if not exists (select 1 from public.classroom_custom_tools ct where ct.id = (r->>'tool_id')::uuid) then return false; end if;
    v_key := 'tool:' || (r->>'tool_id'); v_term := (r->>'academic_year') || '|' || (r->>'semester'); v_date := (r->>'mark_date')::date;
  else
    return false;
  end if;
  if v_key is null or v_term is null then return false; end if; -- الأصل حُذف، أو عمود يدوي (بلا قفل)
  select s.period_locks->v_term->v_key into v_lock from public.user_app_settings s where s.user_id = v_t;
  if v_lock is null or jsonb_typeof(v_lock) <> 'object' then return false; end if;
  if jsonb_typeof(v_lock->'periods') = 'object' then
    if v_per is not null then return (v_lock->'periods') ? v_per::text; end if;
    return v_date is not null and exists (select 1 from jsonb_each(v_lock->'periods') e
      where jsonb_typeof(e.value) = 'object' and e.value->>'before' is not null
        and (e.value->>'from' is null or v_date >= (e.value->>'from')::date) and v_date < (e.value->>'before')::date);
  end if;
  if v_per is not null then return v_per <= coalesce((v_lock->>'p')::smallint, 0); end if;
  return v_date is not null and v_lock->>'before' is not null and v_date < (v_lock->>'before')::date;
end
$fn$;
revoke execute on function public.grade_lock_blocked(text, jsonb) from public, anon, authenticated;

create or replace function public.grade_lock_guard() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  if tg_op in ('UPDATE', 'DELETE') and public.grade_lock_blocked(tg_table_name, to_jsonb(old)) then
    raise exception 'grade_period_locked' using errcode = 'P0001', hint = 'الفترة مقفلة — افتحها للتعديل من نافذة الفترات';
  end if;
  if tg_op in ('INSERT', 'UPDATE') and public.grade_lock_blocked(tg_table_name, to_jsonb(new)) then
    raise exception 'grade_period_locked' using errcode = 'P0001', hint = 'الفترة مقفلة — افتحها للتعديل من نافذة الفترات';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$fn$;
revoke execute on function public.grade_lock_guard() from public, anon, authenticated;

do $do$
declare v_t text;
begin
  foreach v_t in array array['classroom_grade_period_scores', 'classroom_homework_status', 'classroom_task_students', 'classroom_tool_marks'] loop
    if to_regclass(format('public.%I', v_t)) is null then continue; end if;
    execute format('drop trigger if exists trg_grade_lock on public.%I', v_t);
    execute format('create trigger trg_grade_lock before insert or update or delete on public.%I for each row execute function public.grade_lock_guard()', v_t);
  end loop;
end
$do$;

-- قفل/فتح فترات مكوّن (تعديل ذرّي لمفتاح واحد؛ لا يمسّ features). p_period = 0: لا قفل.
create or replace function public.set_period_lock(p_term text, p_key text, p_period smallint, p_before date)
returns jsonb language plpgsql security invoker set search_path = '' as $fn$
declare v_uid uuid := auth.uid(); v_res jsonb;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if p_term is null or p_term !~ '^[0-9٠-٩/ -]{1,20}[|][12]$' then raise exception 'bad term'; end if;
  if p_key is null or p_key !~ '^(kind:(participation|homework|task)|tool:[0-9a-f-]{36})$' then raise exception 'bad key'; end if;
  if p_period is null or p_period < 0 or p_period > 3 or (p_period > 0 and p_before is null) then raise exception 'bad period'; end if;
  insert into public.user_app_settings as s (user_id, features, period_locks) values (v_uid, '{}'::jsonb, '{}'::jsonb)
    on conflict (user_id) do nothing;
  update public.user_app_settings s set period_locks =
    case when p_period = 0
      then jsonb_set(s.period_locks, array[p_term], coalesce(s.period_locks->p_term, '{}'::jsonb) - p_key)
      else jsonb_set(s.period_locks, array[p_term], coalesce(s.period_locks->p_term, '{}'::jsonb)
        || jsonb_build_object(p_key, jsonb_build_object('p', p_period, 'before', p_before)))
    end
    where s.user_id = v_uid
    returning s.period_locks into v_res;
  return v_res;
end
$fn$;
revoke execute on function public.set_period_lock(text, text, smallint, date) from public, anon;
grant execute on function public.set_period_lock(text, text, smallint, date) to authenticated;

-- قفل لكل فترة مستقل (3.71): يكتب قيمة مكوّن واحد كلها ذرّيًا. p_value = {} (لا قفل) أو {"periods": {"1".."3": {"from": يوم|null, "before": يوم}}}
create or replace function public.set_period_lock_v2(p_term text, p_key text, p_value jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $fn$
declare v_uid uuid := auth.uid(); v_res jsonb; e record;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if p_term is null or p_term !~ '^[0-9٠-٩/ -]{1,20}[|][12]$' then raise exception 'bad term'; end if;
  if p_key is null or p_key !~ '^(kind:(participation|homework|task)|tool:[0-9a-f-]{36})$' then raise exception 'bad key'; end if;
  if p_value is null or jsonb_typeof(p_value) <> 'object' then raise exception 'bad value'; end if;
  if p_value <> '{}'::jsonb then
    if exists (select 1 from jsonb_object_keys(p_value) k where k <> 'periods') or jsonb_typeof(p_value->'periods') <> 'object' then raise exception 'bad value'; end if;
    for e in select * from jsonb_each(p_value->'periods') loop
      if e.key !~ '^[123]$' or jsonb_typeof(e.value) <> 'object' or e.value->>'before' is null
        or exists (select 1 from jsonb_object_keys(e.value) k where k not in ('from', 'before')) then raise exception 'bad value'; end if;
      perform (e.value->>'before')::date, (e.value->>'from')::date; -- تاريخ غير صالح: خطأ
    end loop;
    if p_value->'periods' = '{}'::jsonb then p_value := '{}'::jsonb; end if;
  end if;
  insert into public.user_app_settings as s (user_id, features, period_locks) values (v_uid, '{}'::jsonb, '{}'::jsonb)
    on conflict (user_id) do nothing;
  update public.user_app_settings s set period_locks =
    case when p_value = '{}'::jsonb
      then jsonb_set(s.period_locks, array[p_term], coalesce(s.period_locks->p_term, '{}'::jsonb) - p_key)
      else jsonb_set(s.period_locks, array[p_term], coalesce(s.period_locks->p_term, '{}'::jsonb) || jsonb_build_object(p_key, p_value))
    end
    where s.user_id = v_uid
    returning s.period_locks into v_res;
  return v_res;
end
$fn$;
revoke execute on function public.set_period_lock_v2(text, text, jsonb) from public, anon;
grant execute on function public.set_period_lock_v2(text, text, jsonb) to authenticated;

create table if not exists public.classroom_incident_types (
  id uuid primary key default gen_random_uuid(),
  problem_name text not null,
  regulation_article text not null,
  problem_degree int not null,
  action_sequence text not null check (action_sequence in ('two_warnings_then_referral','immediate_referral')),
  stage_1_label text,
  stage_2_label text,
  referral_trigger_count int not null,
  source_text_summary text,
  active boolean default true,
  created_at timestamptz default now()
);
alter table public.classroom_incident_types enable row level security;
drop policy if exists "الجميع يشوف أنواع المخالفات النشطة" on public.classroom_incident_types;
create policy "الجميع يشوف أنواع المخالفات النشطة" on public.classroom_incident_types for select using (auth.uid() is not null);
drop policy if exists "المسؤول يدير أنواع المخالفات - إضافة" on public.classroom_incident_types;
create policy "المسؤول يدير أنواع المخالفات - إضافة" on public.classroom_incident_types for insert with check (public.is_admin(auth.uid()));
drop policy if exists "المسؤول يدير أنواع المخالفات - تعديل" on public.classroom_incident_types;
create policy "المسؤول يدير أنواع المخالفات - تعديل" on public.classroom_incident_types for update using (public.is_admin(auth.uid()));
drop policy if exists "المسؤول يدير أنواع المخالفات - حذف" on public.classroom_incident_types;
create policy "المسؤول يدير أنواع المخالفات - حذف" on public.classroom_incident_types for delete using (public.is_admin(auth.uid()));

create table if not exists public.classroom_incidents (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid references auth.users(id) on delete cascade not null,
  student_id uuid references public.classroom_students(id) on delete cascade not null,
  incident_type_id uuid references public.classroom_incident_types(id) not null,
  incident_date date not null default current_date,
  semester_label text not null,
  occurrence_number int not null,
  current_stage text not null check (current_stage in ('warning_1','warning_2','referred')),
  notes text,
  referral_letter_generated boolean default false,
  referral_letter_number text,
  referral_receipt_photo_url text,
  created_at timestamptz default now()
);
create index if not exists idx_incidents_student_type_semester on public.classroom_incidents (student_id, incident_type_id, semester_label);
alter table public.classroom_incidents enable row level security;
drop policy if exists "المعلم يشوف حوادثه فقط" on public.classroom_incidents;
create policy "المعلم يشوف حوادثه فقط" on public.classroom_incidents for select using (auth.uid() = teacher_id);
drop policy if exists "المعلم يضيف حادثة لنفسه فقط" on public.classroom_incidents;
create policy "المعلم يضيف حادثة لنفسه فقط" on public.classroom_incidents for insert with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يعدّل حوادثه فقط" on public.classroom_incidents;
create policy "المعلم يعدّل حوادثه فقط" on public.classroom_incidents for update using (auth.uid() = teacher_id);
drop policy if exists "المعلم يحذف حوادثه فقط" on public.classroom_incidents;
create policy "المعلم يحذف حوادثه فقط" on public.classroom_incidents for delete using (auth.uid() = teacher_id);
drop policy if exists "المسؤول يشوف كل الحوادث" on public.classroom_incidents;
create policy "المسؤول يشوف كل الحوادث" on public.classroom_incidents for select using (public.is_admin(auth.uid()));
-- الشعبة وقت وقوع المخالفة (لا شعبة الطالب الحالية لو نُقل لاحقًا)
alter table public.classroom_incidents add column if not exists section_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_incidents_section_fk' and conrelid = 'public.classroom_incidents'::regclass) then
    alter table public.classroom_incidents add constraint classroom_incidents_section_fk foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade on delete set null (section_id);
  end if;
end $$;
create index if not exists classroom_incidents_section_id_idx on public.classroom_incidents(section_id);

-- ============ إدارة الصف: الجدول الأسبوعي والحصص المرصودة والحضور ============
-- بلا أي سياسة للمسؤول (قرار صريح: لا صلاحية حتى تُبنى شاشة تحتاجها).
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_students_id_teacher_key' and conrelid = 'public.classroom_students'::regclass) then
    alter table public.classroom_students add constraint classroom_students_id_teacher_key unique (id, teacher_id);
  end if;
end $$;

-- يوم + رقم حصة ← شعبة (بلا أوقات عمدًا)
create table if not exists public.classroom_timetable_slots (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  section_id uuid not null,
  academic_year text not null,
  semester smallint not null check (semester in (1, 2)),
  weekday smallint not null check (weekday between 0 and 6),
  period smallint not null check (period between 1 and 12),
  created_at timestamptz not null default now(),
  unique (teacher_id, academic_year, semester, weekday, period),
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade on delete cascade
);

-- الحصة المرصودة (وجودها = رُصدت). حذف شعبة لها حصص مرصودة يُمنع.
create table if not exists public.classroom_lessons (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  section_id uuid not null,
  lesson_date date not null,
  period smallint check (period between 1 and 12),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, teacher_id),
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade
);
create unique index if not exists classroom_lessons_unique_period on public.classroom_lessons(section_id, lesson_date, period) where period is not null;
create unique index if not exists classroom_lessons_unique_no_period on public.classroom_lessons(section_id, lesson_date) where period is null;
create index if not exists classroom_lessons_teacher_date_idx on public.classroom_lessons(teacher_id, lesson_date);

-- الاستثناءات فقط: الطالب بلا صف هنا في حصة مرصودة = حاضر
create table if not exists public.classroom_attendance (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null,
  teacher_id uuid not null references auth.users(id) on delete cascade,
  student_id uuid not null,
  status text not null check (status in ('absent', 'late', 'permitted_exit')),
  created_at timestamptz not null default now(),
  unique (lesson_id, student_id),
  foreign key (lesson_id, teacher_id) references public.classroom_lessons(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_attendance_student_idx on public.classroom_attendance(student_id);

alter table public.classroom_timetable_slots enable row level security;
alter table public.classroom_lessons enable row level security;
alter table public.classroom_attendance enable row level security;
drop policy if exists "المعلم يدير جدوله فقط" on public.classroom_timetable_slots;
create policy "المعلم يدير جدوله فقط" on public.classroom_timetable_slots for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير حصصه المرصودة فقط" on public.classroom_lessons;
create policy "المعلم يدير حصصه المرصودة فقط" on public.classroom_lessons for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير حضور طلابه فقط" on public.classroom_attendance;
create policy "المعلم يدير حضور طلابه فقط" on public.classroom_attendance for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

-- حفظ رصد حصة كعملية واحدة (الحصة + استثناءاتها) — security invoker: RLS تنطبق
create or replace function public.save_lesson_attendance(
  p_section_id uuid, p_lesson_date date, p_period smallint, p_exceptions jsonb
) returns uuid
language plpgsql security invoker set search_path = ''
as $body$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  select id into v_id from public.classroom_lessons
    where teacher_id = v_uid and section_id = p_section_id and lesson_date = p_lesson_date
      and period is not distinct from p_period;
  if v_id is null then
    begin
      insert into public.classroom_lessons (teacher_id, section_id, lesson_date, period)
        values (v_uid, p_section_id, p_lesson_date, p_period) returning id into v_id;
    exception when unique_violation then
      select id into v_id from public.classroom_lessons
        where teacher_id = v_uid and section_id = p_section_id and lesson_date = p_lesson_date
          and period is not distinct from p_period;
    end;
  else
    update public.classroom_lessons set updated_at = now() where id = v_id;
  end if;
  delete from public.classroom_attendance where lesson_id = v_id and teacher_id = v_uid;
  insert into public.classroom_attendance (lesson_id, teacher_id, student_id, status)
    select v_id, v_uid, (e->>'student_id')::uuid, e->>'status'
    from jsonb_array_elements(coalesce(p_exceptions, '[]'::jsonb)) e;
  return v_id;
end
$body$;
revoke execute on function public.save_lesson_attendance(uuid, date, smallint, jsonb) from public, anon;
grant execute on function public.save_lesson_attendance(uuid, date, smallint, jsonb) to authenticated;

-- ⭐ ملاحظة إيجابية (نص اختياري، بلا تصنيفات)
create table if not exists public.classroom_positive_notes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  student_id uuid not null,
  section_id uuid,
  note_date date not null default current_date,
  note_text text check (note_text is null or char_length(note_text) <= 300),
  created_at timestamptz not null default now(),
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade,
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade on delete set null (section_id)
);
create index if not exists classroom_positive_notes_student_idx on public.classroom_positive_notes(student_id);
alter table public.classroom_positive_notes enable row level security;
drop policy if exists "المعلم يدير ملاحظاته الإيجابية فقط" on public.classroom_positive_notes;
create policy "المعلم يدير ملاحظاته الإيجابية فقط" on public.classroom_positive_notes for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

-- ملاحظة المعلم الخاصة: لا يراها المسؤول (لا سياسة له إطلاقًا) ولا موصل الذكاء الاصطناعي
create table if not exists public.classroom_private_notes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  student_id uuid not null,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_private_notes_student_idx on public.classroom_private_notes(student_id);
alter table public.classroom_private_notes enable row level security;
drop policy if exists "المعلم وحده يرى ملاحظاته الخاصة" on public.classroom_private_notes;
create policy "المعلم وحده يرى ملاحظاته الخاصة" on public.classroom_private_notes for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

-- المتابعة الموحّدة: سبب ← خط أساس مجمّد ← إجراءات ← مراجعة ← نتيجة إلزامية عند الإغلاق
create table if not exists public.classroom_followups (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  student_id uuid not null,
  section_id uuid,
  reason_type text not null check (reason_type in ('absence', 'lateness', 'exits', 'behavior', 'grades', 'other')),
  reason_text text not null check (char_length(reason_text) between 1 and 500),
  baseline jsonb,
  review_date date not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  outcome text check (outcome in ('improved', 'partial', 'not_improved')),
  result jsonb,
  next_step text check (next_step in ('new_followup', 'escalate', 'no_action')),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, teacher_id),
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade,
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade on delete set null (section_id),
  check ((status = 'closed') = (outcome is not null))
);
create index if not exists classroom_followups_student_idx on public.classroom_followups(student_id);
create index if not exists classroom_followups_open_idx on public.classroom_followups(teacher_id, status, review_date);
-- المتابعة الجماعية: أعضاؤها متابعات عادية بمعرّف مجموعة مشترك (النتيجة لكل طالب)
alter table public.classroom_followups add column if not exists group_id uuid;
create index if not exists classroom_followups_group_idx on public.classroom_followups(teacher_id, group_id) where group_id is not null;
-- الشاهد الذي أُنشئ من متابعة انتهت بتحسّن (يُخفي بطاقة "إضافتها كشاهد")
alter table public.classroom_followups add column if not exists shahid_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_followups_shahid_fk') then
    alter table public.classroom_followups add constraint classroom_followups_shahid_fk foreign key (shahid_id) references public.shawahid(id) on delete set null;
  end if;
end $$;

-- اتفاق المتابعة مع الطالب (FOLLOWUP-AGREEMENT.md، المرحلة 1): عمود واحد على المتابعة نفسها بلا جدول جديد،
-- فيرث تلقائيًا RLS المالك وسلة المحذوفات والنسخ الاحتياطي وسياسة تعطيل الحساب. إضافي وآمن التكرار.
alter table public.classroom_followups add column if not exists agreement jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_followups_agreement_chk' and conrelid = 'public.classroom_followups'::regclass) then
    alter table public.classroom_followups add constraint classroom_followups_agreement_chk
      check (agreement is null or (jsonb_typeof(agreement) = 'object' and agreement->>'status' in ('agreed', 'wants_talk') and octet_length(agreement::text) <= 1500));
  end if;
end $$;

create table if not exists public.classroom_followup_actions (
  id uuid primary key default gen_random_uuid(),
  followup_id uuid not null,
  teacher_id uuid not null references auth.users(id) on delete cascade,
  action_type text not null check (action_type in ('verbal_warning', 'individual_session', 'remedial_task', 'reteach', 'seat_change', 'counselor', 'referral', 'other')),
  note text check (note is null or char_length(note) <= 500),
  action_date date not null default current_date,
  created_at timestamptz not null default now(),
  foreign key (followup_id, teacher_id) references public.classroom_followups(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_followup_actions_fu_idx on public.classroom_followup_actions(followup_id);

-- "تجاهل" بطاقة انتباه (تُخفى 14 يومًا) — البطاقات نفسها تُحسب لحظيًا ولا تُخزَّن
create table if not exists public.classroom_attention_dismissals (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  rule_key text not null,
  subject_key text not null,
  dismissed_at timestamptz not null default now(),
  unique (teacher_id, rule_key, subject_key)
);

alter table public.classroom_followups enable row level security;
alter table public.classroom_followup_actions enable row level security;
alter table public.classroom_attention_dismissals enable row level security;
drop policy if exists "المعلم يدير متابعاته فقط" on public.classroom_followups;
create policy "المعلم يدير متابعاته فقط" on public.classroom_followups for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير إجراءات متابعاته فقط" on public.classroom_followup_actions;
create policy "المعلم يدير إجراءات متابعاته فقط" on public.classroom_followup_actions for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير تجاهلاته فقط" on public.classroom_attention_dismissals;
create policy "المعلم يدير تجاهلاته فقط" on public.classroom_attention_dismissals for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

-- "لم أحضر": حصة من الجدول غاب عنها المعلم — تُسكت "لم تُرصد" فقط ولا تدخل أي حساب
create table if not exists public.classroom_lesson_skips (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  section_id uuid not null,
  lesson_date date not null,
  period smallint not null,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  unique (teacher_id, section_id, lesson_date, period),
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade on delete cascade
);
alter table public.classroom_lesson_skips enable row level security;
drop policy if exists "المعلم يدير حصصه غير المحضورة فقط" on public.classroom_lesson_skips;
create policy "المعلم يدير حصصه غير المحضورة فقط" on public.classroom_lesson_skips for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

-- كشف الدرجات: أعمدة لكل شعبة وفصل (أدائي 40 / اختبارات 20) ودرجات الطلاب.
-- الحذف المقيَّد للشعبة: لا تُحذف شعبة عليها كشف درجات (يحمي الدرجات من حذف عرضي)
create table if not exists public.classroom_grade_columns (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  section_id uuid not null,
  academic_year text not null,
  semester smallint not null check (semester in (1, 2)),
  category text not null check (category in ('performance', 'tests')),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  max_score numeric(5,2) not null check (max_score > 0 and max_score <= 40),
  measures text check (measures is null or char_length(measures) <= 120),
  position smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, teacher_id),
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade
);
create index if not exists classroom_grade_columns_term_idx on public.classroom_grade_columns(teacher_id, section_id, academic_year, semester);
create table if not exists public.classroom_grade_scores (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  column_id uuid not null,
  student_id uuid not null,
  score numeric(5,2) not null check (score >= 0),
  updated_at timestamptz not null default now(),
  unique (column_id, student_id),
  foreign key (column_id, teacher_id) references public.classroom_grade_columns(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_grade_scores_student_idx on public.classroom_grade_scores(student_id);

-- حماية مكررة بالقاعدة: سقف الأداء، والدرجة لا تتجاوز القصوى، ولا تُخفض القصوى تحت درجة مرصودة.
-- الاختبارات بلا سقف: كل عمود فيها اختبار، والمحصلة متوسط ما رُصد × وزن الاختبارات (تُحسب بالواجهة).
create or replace function public.check_grade_column() returns trigger
language plpgsql set search_path = '' as $b$
declare v_sum numeric; v_cap numeric; v_over int; v_g jsonb; v_perf numeric; v_tests numeric;
begin
  if new.category = 'performance' then
    -- وزن الأداء من توزيع المعلم (user_app_settings.features.grades، المجموع 60)، وإلا الرسمي 40
    select features->'grades' into v_g from public.user_app_settings where user_id = new.teacher_id;
    if v_g is not null and jsonb_typeof(v_g->'performance') = 'number' and jsonb_typeof(v_g->'tests') = 'number' then
      v_perf := (v_g->>'performance')::numeric; v_tests := (v_g->>'tests')::numeric;
      if v_perf < 0 or v_tests < 0 or v_perf + v_tests <> 60 then v_perf := 40; v_tests := 20; end if;
    else
      v_perf := 40; v_tests := 20;
    end if;
    v_cap := v_perf;
    select coalesce(sum(max_score), 0) into v_sum from public.classroom_grade_columns
      where teacher_id = new.teacher_id and section_id = new.section_id
        and academic_year = new.academic_year and semester = new.semester
        and category = 'performance' and id <> new.id;
    if v_sum + new.max_score > v_cap then
      raise exception 'grade_cap_exceeded' using errcode = 'P0001', hint = v_cap::text;
    end if;
  end if;
  if tg_op = 'UPDATE' and new.max_score < old.max_score then
    select count(*) into v_over from public.classroom_grade_scores where column_id = new.id and score > new.max_score;
    if v_over = 0 then
      select count(*) into v_over from public.classroom_grade_period_scores where column_id = new.id and score > new.max_score;
    end if;
    if v_over > 0 then
      raise exception 'grade_max_below_scores' using errcode = 'P0001', hint = v_over::text;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $b$;
create or replace function public.check_grade_score() returns trigger
language plpgsql set search_path = '' as $b$
declare v_max numeric;
begin
  select max_score into v_max from public.classroom_grade_columns where id = new.column_id;
  if v_max is not null and new.score > v_max then
    raise exception 'grade_score_above_max' using errcode = 'P0001', hint = v_max::text;
  end if;
  new.updated_at := now();
  return new;
end $b$;
drop trigger if exists trg_check_grade_column on public.classroom_grade_columns;
create trigger trg_check_grade_column before insert or update on public.classroom_grade_columns for each row execute function public.check_grade_column();
drop trigger if exists trg_check_grade_score on public.classroom_grade_scores;
create trigger trg_check_grade_score before insert or update on public.classroom_grade_scores for each row execute function public.check_grade_score();
alter table public.classroom_grade_columns enable row level security;
alter table public.classroom_grade_scores enable row level security;
drop policy if exists "المعلم يدير أعمدة درجاته فقط" on public.classroom_grade_columns;
create policy "المعلم يدير أعمدة درجاته فقط" on public.classroom_grade_columns for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير درجات طلابه فقط" on public.classroom_grade_scores;
create policy "المعلم يدير درجات طلابه فقط" on public.classroom_grade_scores for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

-- خطط الحصص القادمة (أخطط ← أنفّذ ← أوثّق): جدول مستقل حتى لا تُحسب خطة لم تُنفّذ شاهدًا
create table if not exists public.lesson_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  element_key text not null,
  template_name text,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text check (description is null or char_length(description) <= 5000),
  goal text check (goal is null or char_length(goal) <= 2000),
  steps jsonb not null default '[]'::jsonb,
  planned_date date not null,
  section_id uuid,
  period smallint check (period is null or period between 1 and 12),
  status text not null default 'planned' check (status in ('planned', 'done', 'cancelled')),
  shahid_id uuid references public.shawahid(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (section_id, user_id) references public.classroom_sections(id, teacher_id) on update cascade on delete set null (section_id)
);
create index if not exists lesson_plans_user_date_idx on public.lesson_plans(user_id, planned_date);
alter table public.lesson_plans enable row level security;
drop policy if exists "المعلم يدير خططه فقط" on public.lesson_plans;
create policy "المعلم يدير خططه فقط" on public.lesson_plans for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============ تجهيز الشواهد دفعة واحدة (مسودات بانتظار الصورة) ============
-- المعلم يختار 20-30 نموذجًا مرة واحدة فتُحفظ هنا كبطاقات مسودة. المسودة ليست
-- شاهدًا: جدول مستقل (مثل lesson_plans) فلا تُحسب بالتقدم ولا التصدير ولا
-- لوحة المسؤول. عند إرفاق صورتها تُنسخ لجدول shawahid بنفس المعرّف (id) وتُحذف
-- من هنا. الفهرس الفريد يمنع تكرار نفس النموذج بنفس العنصر قيد التجهيز.
create table if not exists public.shahid_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  element_key text not null,
  template_name text,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  planned_date date,
  teacher_name text,
  school text,
  subject text,
  class_name text,
  cycle_year text,
  created_at timestamptz not null default now()
);
create unique index if not exists shahid_drafts_uniq on public.shahid_drafts(user_id, element_key, template_name);
create index if not exists shahid_drafts_user_idx on public.shahid_drafts(user_id, created_at);
alter table public.shahid_drafts enable row level security;
drop policy if exists "المعلم يدير مسوداته فقط" on public.shahid_drafts;
create policy "المعلم يدير مسوداته فقط" on public.shahid_drafts for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- نوع عمود الدرجات: يدوي / مشاركة (+1 من ورقة الحصة) / واجبات ومهام أدائية (محسوبان) — عمود واحد لكل نوع غير اليدوي
alter table public.classroom_grade_columns add column if not exists kind text not null default 'manual';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_grade_columns_kind_v2_chk') then
    alter table public.classroom_grade_columns add constraint classroom_grade_columns_kind_v2_chk check (kind in ('manual', 'participation', 'homework', 'task'));
    alter table public.classroom_grade_columns drop constraint if exists classroom_grade_columns_kind_chk;
  end if;
end $$;
create unique index if not exists classroom_grade_columns_kind_uq on public.classroom_grade_columns(teacher_id, section_id, academic_year, semester, kind) where kind <> 'manual';

-- الواجبات وحالات تسليمها (لم يسلّم = لا صف)
create table if not exists public.classroom_homework (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  section_id uuid not null,
  academic_year text not null,
  semester smallint not null check (semester in (1, 2)),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  due_date date not null,
  created_at timestamptz not null default now(),
  unique (id, teacher_id),
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade
);
create index if not exists classroom_homework_term_idx on public.classroom_homework(teacher_id, section_id, academic_year, semester);
create table if not exists public.classroom_homework_status (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  homework_id uuid not null,
  student_id uuid not null,
  status text not null check (status in ('submitted', 'partial', 'late')),
  updated_at timestamptz not null default now(),
  unique (homework_id, student_id),
  foreign key (homework_id, teacher_id) references public.classroom_homework(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_homework_status_student_idx on public.classroom_homework_status(student_id);
alter table public.classroom_homework enable row level security;
alter table public.classroom_homework_status enable row level security;
drop policy if exists "المعلم يدير واجباته فقط" on public.classroom_homework;
create policy "المعلم يدير واجباته فقط" on public.classroom_homework for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير تسليم واجبات طلابه فقط" on public.classroom_homework_status;
create policy "المعلم يدير تسليم واجبات طلابه فقط" on public.classroom_homework_status for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

-- المهام الأدائية: لطلاب يحددهم المعلم بالاسم؛ score فارغ = لم يُقيَّم (لا يُحسب)
create table if not exists public.classroom_tasks (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  section_id uuid not null,
  academic_year text not null,
  semester smallint not null check (semester in (1, 2)),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text check (description is null or char_length(description) <= 2000),
  max_score numeric(5,2) not null check (max_score > 0 and max_score <= 100),
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, teacher_id),
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade
);
create index if not exists classroom_tasks_term_idx on public.classroom_tasks(teacher_id, academic_year, semester, section_id);
-- الشاهد الذي وُثّقت به المهمة (حذف الشاهد يفكّ الربط فقط)
alter table public.classroom_tasks add column if not exists shahid_id uuid references public.shawahid(id) on delete set null;
create table if not exists public.classroom_task_students (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task_id uuid not null,
  student_id uuid not null,
  score numeric(5,2) check (score is null or score >= 0),
  updated_at timestamptz not null default now(),
  unique (task_id, student_id),
  foreign key (task_id, teacher_id) references public.classroom_tasks(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_task_students_student_idx on public.classroom_task_students(student_id);
-- رقم المجموعة داخل المهمة الجماعية؛ فارغ = مهمة فردية
alter table public.classroom_task_students add column if not exists group_no smallint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_task_students_group_no_chk') then
    alter table public.classroom_task_students add constraint classroom_task_students_group_no_chk check (group_no is null or group_no between 1 and 50);
  end if;
end $$;
alter table public.classroom_tasks enable row level security;
alter table public.classroom_task_students enable row level security;
drop policy if exists "المعلم يدير مهامه فقط" on public.classroom_tasks;
create policy "المعلم يدير مهامه فقط" on public.classroom_tasks for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير درجات مهام طلابه فقط" on public.classroom_task_students;
create policy "المعلم يدير درجات مهام طلابه فقط" on public.classroom_task_students for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
create or replace function public.check_task_score() returns trigger
language plpgsql set search_path = '' as $b$
declare v_max numeric;
begin
  if new.score is not null then
    select max_score into v_max from public.classroom_tasks where id = new.task_id;
    if v_max is not null and new.score > v_max then
      raise exception 'task_score_above_max' using errcode = 'P0001', hint = v_max::text;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $b$;
create or replace function public.check_task_max() returns trigger
language plpgsql set search_path = '' as $b$
declare v_over int;
begin
  if new.max_score < old.max_score then
    select count(*) into v_over from public.classroom_task_students where task_id = new.id and score > new.max_score;
    if v_over > 0 then
      raise exception 'task_max_below_scores' using errcode = 'P0001', hint = v_over::text;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $b$;
create or replace trigger trg_check_task_score before insert or update on public.classroom_task_students for each row execute function public.check_task_score();
create or replace trigger trg_check_task_max before update on public.classroom_tasks for each row execute function public.check_task_max();

-- أدوات يضيفها المعلم: عدّاد (+1) أو حالة (تمّ/لم يتمّ) أو درجة؛ عمودها في الكشف kind='manual' برابط tool_id
create table if not exists public.classroom_custom_tools (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  tool_type text not null check (tool_type in ('counter', 'status', 'score')),
  category text not null default 'performance' check (category in ('performance', 'tests')),
  max_score numeric(5,2) not null default 10 check (max_score > 0 and max_score <= 40),
  hidden boolean not null default false,
  position smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, teacher_id)
);
alter table public.classroom_custom_tools enable row level security;
drop policy if exists "المعلم يدير أدواته فقط" on public.classroom_custom_tools;
create policy "المعلم يدير أدواته فقط" on public.classroom_custom_tools for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
alter table public.classroom_grade_columns add column if not exists tool_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_grade_columns_tool_fk') then
    alter table public.classroom_grade_columns add constraint classroom_grade_columns_tool_fk foreign key (tool_id, teacher_id) references public.classroom_custom_tools(id, teacher_id) on update cascade on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'classroom_grade_columns_tool_manual_chk') then
    alter table public.classroom_grade_columns add constraint classroom_grade_columns_tool_manual_chk check (tool_id is null or kind = 'manual');
  end if;
end $$;
create unique index if not exists classroom_grade_columns_tool_uq on public.classroom_grade_columns(teacher_id, section_id, academic_year, semester, tool_id) where tool_id is not null;
create table if not exists public.classroom_tool_marks (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tool_id uuid not null,
  student_id uuid not null,
  section_id uuid not null,
  academic_year text not null,
  semester smallint not null check (semester in (1, 2)),
  mark_date date not null,
  period smallint not null default 0 check (period between 0 and 12),
  value numeric(5,2) not null check (value >= 0),
  updated_at timestamptz not null default now(),
  unique (tool_id, student_id, mark_date, period),
  foreign key (tool_id, teacher_id) references public.classroom_custom_tools(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade,
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade
);
create index if not exists classroom_tool_marks_term_idx on public.classroom_tool_marks(teacher_id, tool_id, academic_year, semester);
create index if not exists classroom_tool_marks_student_idx on public.classroom_tool_marks(student_id);
alter table public.classroom_tool_marks enable row level security;
drop policy if exists "المعلم يدير رصد أدواته فقط" on public.classroom_tool_marks;
create policy "المعلم يدير رصد أدواته فقط" on public.classroom_tool_marks for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
create or replace function public.check_tool_mark() returns trigger
language plpgsql set search_path = '' as $b$
declare v_type text; v_max numeric;
begin
  select tool_type, max_score into v_type, v_max from public.classroom_custom_tools where id = new.tool_id;
  if v_type = 'status' and new.value not in (0, 1) then
    raise exception 'tool_mark_invalid' using errcode = 'P0001';
  elsif v_type = 'score' and new.value > v_max then
    raise exception 'tool_mark_above_max' using errcode = 'P0001', hint = v_max::text;
  elsif v_type = 'counter' then
    raise exception 'tool_mark_invalid' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end $b$;
create or replace trigger trg_check_tool_mark before insert or update on public.classroom_tool_marks for each row execute function public.check_tool_mark();
create or replace function public.check_tool_max() returns trigger
language plpgsql set search_path = '' as $b$
declare v_over int;
begin
  if new.tool_type <> old.tool_type then
    raise exception 'tool_type_locked' using errcode = 'P0001';
  end if;
  if new.tool_type = 'score' and new.max_score < old.max_score then
    select count(*) into v_over from public.classroom_tool_marks where tool_id = new.id and value > new.max_score;
    if v_over > 0 then
      raise exception 'tool_max_below_marks' using errcode = 'P0001', hint = v_over::text;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $b$;
create or replace trigger trg_check_tool_max before update on public.classroom_custom_tools for each row execute function public.check_tool_max();

-- ============ اختبار بسلّم تقدير (تجربة): معايير الاختبار ورصد الطالب لها ============
-- الاختبار بسلّم = عمود اختبار عادي (classroom_grade_columns) تُحسب درجة طالبه من معايير:
-- المعايير هنا، ومستوى الطالب لكل معيار هنا، والدرجة الكلية تبقى في classroom_grade_scores.
-- حذف الاختبار أو الطالب يحذف تابعيه (cascade) وتحميه سلة المحذوفات.
create table if not exists public.classroom_rubric_criteria (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  column_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  points numeric(5,2) not null check (points > 0),
  position smallint not null default 0,
  created_at timestamptz not null default now(),
  unique (id, teacher_id),
  foreign key (column_id, teacher_id) references public.classroom_grade_columns(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_rubric_criteria_col_idx on public.classroom_rubric_criteria(column_id);
alter table public.classroom_rubric_criteria enable row level security;
drop policy if exists "المعلم يدير معايير اختباراته فقط" on public.classroom_rubric_criteria;
create policy "المعلم يدير معايير اختباراته فقط" on public.classroom_rubric_criteria for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
create table if not exists public.classroom_rubric_marks (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  column_id uuid not null,
  criterion_id uuid not null,
  student_id uuid not null,
  level smallint not null check (level between 0 and 4),
  updated_at timestamptz not null default now(),
  unique (criterion_id, student_id),
  foreign key (column_id, teacher_id) references public.classroom_grade_columns(id, teacher_id) on update cascade on delete cascade,
  foreign key (criterion_id, teacher_id) references public.classroom_rubric_criteria(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_rubric_marks_col_idx on public.classroom_rubric_marks(column_id, student_id);
create index if not exists classroom_rubric_marks_student_idx on public.classroom_rubric_marks(student_id);
alter table public.classroom_rubric_marks enable row level security;
drop policy if exists "المعلم يدير رصد معايير اختباراته فقط" on public.classroom_rubric_marks;
create policy "المعلم يدير رصد معايير اختباراته فقط" on public.classroom_rubric_marks for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
create or replace function public.touch_rubric_mark() returns trigger
language plpgsql set search_path = '' as $b$
begin
  new.updated_at := now();
  return new;
end $b$;
create or replace trigger trg_touch_rubric_mark before insert or update on public.classroom_rubric_marks for each row execute function public.touch_rubric_mark();

-- ملاحظة المعلم على طالب في اختبار بسلّم تقدير (اختيارية، حتى 300 حرف)؛ لا تغيّر الدرجة ولا تدخل التقرير حتى يُقرَّر ذلك
create table if not exists public.classroom_rubric_notes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  column_id uuid not null,
  student_id uuid not null,
  note text not null check (char_length(btrim(note)) between 1 and 300),
  updated_at timestamptz not null default now(),
  unique (column_id, student_id),
  foreign key (column_id, teacher_id) references public.classroom_grade_columns(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_rubric_notes_student_idx on public.classroom_rubric_notes(student_id);
alter table public.classroom_rubric_notes enable row level security;
drop policy if exists "المعلم يدير ملاحظات اختباراته فقط" on public.classroom_rubric_notes;
create policy "المعلم يدير ملاحظات اختباراته فقط" on public.classroom_rubric_notes for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
create or replace function public.touch_rubric_note() returns trigger
language plpgsql set search_path = '' as $b$
begin
  new.updated_at := now();
  return new;
end $b$;
create or replace trigger trg_touch_rubric_note before insert or update on public.classroom_rubric_notes for each row execute function public.touch_rubric_note();

-- حفظ النطاق الجغرافي للتقويم (المعلم لا يملك تعديل profiles مباشرة)
create or replace function public.set_calendar_region(region text)
returns void language plpgsql security definer set search_path = '' as $b$
begin
  if auth.uid() is null then raise exception 'يجب تسجيل الدخول'; end if;
  if region is not null and region not in ('makkah_group', 'other_regions') then
    raise exception 'نطاق غير معروف: %', region;
  end if;
  update public.profiles set calendar_region = region where id = auth.uid();
end $b$;
revoke execute on function public.set_calendar_region(text) from public, anon;
grant execute on function public.set_calendar_region(text) to authenticated;

-- زيادة/إنقاص درجة ذرّيًا (نقرة المشاركة) — security invoker: صلاحيات المعلم نفسه
create or replace function public.increment_grade_score(p_column_id uuid, p_student_id uuid, p_delta numeric)
returns numeric language plpgsql security invoker set search_path = '' as $b$
declare v_uid uuid := auth.uid(); v_max numeric; v_new numeric;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  select max_score into v_max from public.classroom_grade_columns where id = p_column_id and teacher_id = v_uid;
  if v_max is null then raise exception 'column not found'; end if;
  insert into public.classroom_grade_scores as g (teacher_id, column_id, student_id, score)
    values (v_uid, p_column_id, p_student_id, greatest(0, least(v_max, p_delta)))
    on conflict (column_id, student_id) do update set score = greatest(0, least(v_max, g.score + p_delta))
    returning score into v_new;
  if v_new = 0 and p_delta < 0 then
    delete from public.classroom_grade_scores where column_id = p_column_id and student_id = p_student_id and teacher_id = v_uid;
  end if;
  return v_new;
end $b$;
revoke execute on function public.increment_grade_score(uuid, uuid, numeric) from public, anon;
grant execute on function public.increment_grade_score(uuid, uuid, numeric) to authenticated;
-- "يبدأ من الكاملة" (إعداد الدرجات): النقرة −1 والصفر درجة حقيقية تبقى (p_keep_zero)
create or replace function public.increment_grade_score(p_column_id uuid, p_student_id uuid, p_delta numeric, p_keep_zero boolean)
returns numeric language plpgsql security invoker set search_path = '' as $b$
declare v_uid uuid := auth.uid(); v_max numeric; v_new numeric;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  select max_score into v_max from public.classroom_grade_columns where id = p_column_id and teacher_id = v_uid;
  if v_max is null then raise exception 'column not found'; end if;
  insert into public.classroom_grade_scores as g (teacher_id, column_id, student_id, score)
    values (v_uid, p_column_id, p_student_id, greatest(0, least(v_max, p_delta)))
    on conflict (column_id, student_id) do update set score = greatest(0, least(v_max, g.score + p_delta))
    returning score into v_new;
  if v_new = 0 and p_delta < 0 and not coalesce(p_keep_zero, false) then
    delete from public.classroom_grade_scores where column_id = p_column_id and student_id = p_student_id and teacher_id = v_uid;
  end if;
  return v_new;
end $b$;
revoke execute on function public.increment_grade_score(uuid, uuid, numeric, boolean) from public, anon;
grant execute on function public.increment_grade_score(uuid, uuid, numeric, boolean) to authenticated;

-- فترتا المشاركة: درجة لكل فترة، والدرجة في الكشف (classroom_grade_scores) = معدّل ما رُصد من الفترتين
-- (يُحسب هنا بمشغّل، فكل ما يقرأ الكشف — المجموع والتنبيهات والتقارير — يرى المعدّل كما هو).
-- طالب له درجة قديمة بلا فترات: درجته = الفترة الأولى (تُنسخ عند أول رصد بفترة).
create table if not exists public.classroom_grade_period_scores (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  column_id uuid not null,
  student_id uuid not null,
  period smallint not null check (period in (1, 2, 3)),
  score numeric(5,2) not null check (score >= 0),
  updated_at timestamptz not null default now(),
  unique (column_id, student_id, period),
  foreign key (column_id, teacher_id) references public.classroom_grade_columns(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_grade_period_scores_student_idx on public.classroom_grade_period_scores(student_id);
alter table public.classroom_grade_period_scores enable row level security;
drop policy if exists "المعلم يدير درجات فترات طلابه فقط" on public.classroom_grade_period_scores;
create policy "المعلم يدير درجات فترات طلابه فقط" on public.classroom_grade_period_scores for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
grant select, insert, update, delete on public.classroom_grade_period_scores to authenticated;
-- لا تتجاوز درجة الفترة حد العمود (نفس فحص درجة الكشف)
drop trigger if exists trg_check_grade_period_score on public.classroom_grade_period_scores;
create trigger trg_check_grade_period_score before insert or update on public.classroom_grade_period_scores for each row execute function public.check_grade_score();

-- درجة الكشف = معدّل الفترات المرصودة (لا فترات = لا درجة)
-- الفترة الجارية لا تدخل المعدّل حتى تنتهي: كل عمود يحفظ كم فترة تُحسب (فارغ = كل الفترات)
alter table public.classroom_grade_columns add column if not exists counted_periods smallint;
alter table public.classroom_grade_columns drop constraint if exists classroom_grade_columns_counted_periods_check;
alter table public.classroom_grade_columns add constraint classroom_grade_columns_counted_periods_check check (counted_periods is null or counted_periods in (1, 2, 3));

-- درجة الكشف = معدّل الفترات المحسوبة المرصودة (لا شيء = لا درجة)
create or replace function public.recompute_period_main_score(p_teacher uuid, p_column uuid, p_student uuid)
returns void language plpgsql security invoker set search_path = '' as $b$
declare v_avg numeric; v_n int; v_counted smallint;
begin
  select coalesce(counted_periods, 3) into v_counted from public.classroom_grade_columns where id = p_column and teacher_id = p_teacher;
  v_counted := coalesce(v_counted, 3);
  select round(avg(score), 2), count(*) into v_avg, v_n from public.classroom_grade_period_scores
    where teacher_id = p_teacher and column_id = p_column and student_id = p_student and period <= v_counted;
  if v_n = 0 then
    delete from public.classroom_grade_scores where teacher_id = p_teacher and column_id = p_column and student_id = p_student;
    return;
  end if;
  if not exists (select 1 from public.classroom_grade_columns where id = p_column and teacher_id = p_teacher)
     or not exists (select 1 from public.classroom_students where id = p_student and teacher_id = p_teacher) then
    return;
  end if;
  insert into public.classroom_grade_scores as g (teacher_id, column_id, student_id, score)
    values (p_teacher, p_column, p_student, v_avg)
    on conflict (column_id, student_id) do update set score = excluded.score where g.score is distinct from excluded.score;
end $b$;
revoke execute on function public.recompute_period_main_score(uuid, uuid, uuid) from public, anon;
grant execute on function public.recompute_period_main_score(uuid, uuid, uuid) to authenticated;

create or replace function public.sync_period_main_score() returns trigger
language plpgsql security invoker set search_path = '' as $b$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.recompute_period_main_score(old.teacher_id, old.column_id, old.student_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.column_id <> old.column_id or new.student_id <> old.student_id or new.teacher_id <> old.teacher_id or new.score <> old.score or new.period <> old.period) then
    perform public.recompute_period_main_score(new.teacher_id, new.column_id, new.student_id);
  end if;
  return null;
end $b$;
drop trigger if exists trg_sync_period_main_score on public.classroom_grade_period_scores;
create trigger trg_sync_period_main_score after insert or update or delete on public.classroom_grade_period_scores for each row execute function public.sync_period_main_score();

-- درجة قديمة بلا فترات تصير الفترة الأولى قبل أول رصد بفترة (فلا تضيع)
create or replace function public.seed_period_scores(p_teacher uuid, p_column uuid, p_student uuid)
returns void language plpgsql security invoker set search_path = '' as $b$
begin
  if not exists (select 1 from public.classroom_grade_period_scores where teacher_id = p_teacher and column_id = p_column and student_id = p_student) then
    insert into public.classroom_grade_period_scores (teacher_id, column_id, student_id, period, score)
      select teacher_id, column_id, student_id, 1, score from public.classroom_grade_scores
        where teacher_id = p_teacher and column_id = p_column and student_id = p_student
      on conflict (column_id, student_id, period) do nothing;
  end if;
end $b$;
revoke execute on function public.seed_period_scores(uuid, uuid, uuid) from public, anon;
grant execute on function public.seed_period_scores(uuid, uuid, uuid) to authenticated;

-- نقرة + أو − في فترة (ذرّية). p_full: "يبدأ من الكاملة" — الفترة بلا رصد تبدأ من الحد، والصفر درجة تبقى
create or replace function public.increment_period_score(p_column_id uuid, p_student_id uuid, p_period smallint, p_delta numeric, p_full boolean)
returns numeric language plpgsql security invoker set search_path = '' as $b$
declare v_uid uuid := auth.uid(); v_max numeric; v_new numeric; v_full boolean := coalesce(p_full, false);
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if p_period is null or p_period not in (1, 2, 3) then raise exception 'bad period'; end if;
  select max_score into v_max from public.classroom_grade_columns where id = p_column_id and teacher_id = v_uid;
  if v_max is null then raise exception 'column not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_column_id::text || p_student_id::text, 0));
  perform public.seed_period_scores(v_uid, p_column_id, p_student_id);
  insert into public.classroom_grade_period_scores as g (teacher_id, column_id, student_id, period, score)
    values (v_uid, p_column_id, p_student_id, p_period, greatest(0, least(v_max, (case when v_full then v_max else 0 end) + p_delta)))
    on conflict (column_id, student_id, period) do update set score = greatest(0, least(v_max, g.score + p_delta))
    returning score into v_new;
  if v_new = 0 and p_delta < 0 and not v_full then
    delete from public.classroom_grade_period_scores where teacher_id = v_uid and column_id = p_column_id and student_id = p_student_id and period = p_period;
  end if;
  return v_new;
end $b$;
revoke execute on function public.increment_period_score(uuid, uuid, smallint, numeric, boolean) from public, anon;
grant execute on function public.increment_period_score(uuid, uuid, smallint, numeric, boolean) to authenticated;

-- تعيين درجة فترة (رصد يدوي، استيراد، "يبدأ من الكاملة"). p_score فارغ = حذف. p_only_missing: لا يكتب فوق رصد قائم
create or replace function public.set_period_score(p_column_id uuid, p_student_id uuid, p_period smallint, p_score numeric, p_only_missing boolean)
returns numeric language plpgsql security invoker set search_path = '' as $b$
declare v_uid uuid := auth.uid(); v_max numeric; v_new numeric;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if p_period is null or p_period not in (1, 2, 3) then raise exception 'bad period'; end if;
  select max_score into v_max from public.classroom_grade_columns where id = p_column_id and teacher_id = v_uid;
  if v_max is null then raise exception 'column not found'; end if;
  if p_score is not null and (p_score < 0 or p_score > v_max) then
    raise exception 'grade_score_above_max' using errcode = 'P0001', hint = v_max::text;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_column_id::text || p_student_id::text, 0));
  perform public.seed_period_scores(v_uid, p_column_id, p_student_id);
  if p_score is null then
    delete from public.classroom_grade_period_scores where teacher_id = v_uid and column_id = p_column_id and student_id = p_student_id and period = p_period;
    return null;
  end if;
  if coalesce(p_only_missing, false) then
    insert into public.classroom_grade_period_scores (teacher_id, column_id, student_id, period, score)
      values (v_uid, p_column_id, p_student_id, p_period, p_score)
      on conflict (column_id, student_id, period) do nothing;
  else
    insert into public.classroom_grade_period_scores as g (teacher_id, column_id, student_id, period, score)
      values (v_uid, p_column_id, p_student_id, p_period, p_score)
      on conflict (column_id, student_id, period) do update set score = excluded.score;
  end if;
  select score into v_new from public.classroom_grade_period_scores where teacher_id = v_uid and column_id = p_column_id and student_id = p_student_id and period = p_period;
  return v_new;
end $b$;
revoke execute on function public.set_period_score(uuid, uuid, smallint, numeric, boolean) from public, anon;
grant execute on function public.set_period_score(uuid, uuid, smallint, numeric, boolean) to authenticated;

-- تغيير عدد الفترات المحسوبة لعمود ثم إعادة حساب درجة كل طالب له رصد بفترات
create or replace function public.set_column_counted_periods(p_column_id uuid, p_counted smallint)
returns void language plpgsql security invoker set search_path = '' as $b$
declare v_uid uuid := auth.uid(); r record;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if p_counted is not null and p_counted not in (1, 2, 3) then raise exception 'bad counted'; end if;
  update public.classroom_grade_columns set counted_periods = p_counted where id = p_column_id and teacher_id = v_uid;
  if not found then raise exception 'column not found'; end if;
  for r in select distinct student_id from public.classroom_grade_period_scores where column_id = p_column_id and teacher_id = v_uid loop
    perform public.recompute_period_main_score(v_uid, p_column_id, r.student_id);
  end loop;
end $b$;
revoke execute on function public.set_column_counted_periods(uuid, smallint) from public, anon;
grant execute on function public.set_column_counted_periods(uuid, smallint) to authenticated;

create table if not exists public.classroom_letter_counters (
  teacher_id uuid primary key references auth.users(id) on delete cascade,
  next_number int not null default 1,
  updated_at timestamptz default now()
);
alter table public.classroom_letter_counters enable row level security;
drop policy if exists "المعلم يشوف عدّاده فقط" on public.classroom_letter_counters;
create policy "المعلم يشوف عدّاده فقط" on public.classroom_letter_counters for select using (auth.uid() = teacher_id);
drop policy if exists "المعلم يضيف عدّاده فقط" on public.classroom_letter_counters;
create policy "المعلم يضيف عدّاده فقط" on public.classroom_letter_counters for insert with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يعدّل عدّاده فقط" on public.classroom_letter_counters;
create policy "المعلم يعدّل عدّاده فقط" on public.classroom_letter_counters for update using (auth.uid() = teacher_id);

-- ملاحظة: بيانات أنواع المخالفات الـ33 يجب إعادة إدخالها يدويًا بعد إنشاء الجداول
-- (راجع ملف classroom_module_schema.sql المُسلَّم سابقًا لقائمة الإدخالات الكاملة)

-- ============ موديول المتابعة الأكاديمية ============
create table if not exists public.academic_cases (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid references auth.users(id) on delete cascade not null,
  student_id uuid references public.classroom_students(id) on delete cascade not null,
  subject text not null,
  weakness_description text not null,
  plan_description text,
  plan_started_at date not null default current_date,
  academic_year text not null,
  status text not null check (status in ('plan_active','referred')) default 'plan_active',
  session_type text check (session_type in ('فردي','جماعي')),
  committee_approved_at date,
  notes text,
  referral_letter_generated boolean default false,
  referral_letter_number text,
  referral_receipt_photo_url text,
  created_at timestamptz default now()
);
create index if not exists idx_academic_cases_student on public.academic_cases (student_id);
alter table public.academic_cases enable row level security;
drop policy if exists "المعلم يشوف حالاته فقط" on public.academic_cases;
create policy "المعلم يشوف حالاته فقط" on public.academic_cases for select using (auth.uid() = teacher_id);
drop policy if exists "المعلم يضيف حالة لنفسه فقط" on public.academic_cases;
create policy "المعلم يضيف حالة لنفسه فقط" on public.academic_cases for insert with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يعدّل حالاته فقط" on public.academic_cases;
create policy "المعلم يعدّل حالاته فقط" on public.academic_cases for update using (auth.uid() = teacher_id);
drop policy if exists "المعلم يحذف حالاته فقط" on public.academic_cases;
create policy "المعلم يحذف حالاته فقط" on public.academic_cases for delete using (auth.uid() = teacher_id);
drop policy if exists "المسؤول يشوف كل الحالات الأكاديمية" on public.academic_cases;
create policy "المسؤول يشوف كل الحالات الأكاديمية" on public.academic_cases for select using (public.is_admin(auth.uid()));

-- ============ موصل الذكاء الاصطناعي (رموز وصول شخصية للقراءة فقط) ============
-- ملاحظة: هذا الجدول عمدًا غير مُدرَج بقوائم exportFullBackup/exportBackup —
-- يحمل رموزًا مُجزّأة (hash) لا فائدة من تصديرها ضمن نسخة بيانات المعلم،
-- وتصديرها يزيد سطح التعرّض بلا أي داعٍ.
create table if not exists public.personal_access_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) not null,
  label text not null default 'موصل الذكاء الاصطناعي',
  token_hash text not null unique,
  token_prefix text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  expires_at timestamptz,
  rate_window_start timestamptz,
  rate_window_count int not null default 0
);
alter table public.personal_access_tokens enable row level security;
drop policy if exists "المعلم يشوف رموزه فقط" on public.personal_access_tokens;
create policy "المعلم يشوف رموزه فقط" on public.personal_access_tokens for select using (auth.uid() = user_id);
drop policy if exists "المعلم يضيف رمزًا لنفسه فقط" on public.personal_access_tokens;
create policy "المعلم يضيف رمزًا لنفسه فقط" on public.personal_access_tokens for insert with check (auth.uid() = user_id);
drop policy if exists "المعلم يلغي رمزه فقط" on public.personal_access_tokens;
create policy "المعلم يلغي رمزه فقط" on public.personal_access_tokens for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists idx_pat_user on public.personal_access_tokens(user_id);
-- لا حاجة لفهرس idx_pat_hash منفصل: عمود token_hash معرَّف أعلاه بقيد
-- "unique" مباشرة على مستوى العمود، وهو ينشئ فهرسًا فريدًا تلقائيًا
-- (personal_access_tokens_token_hash_key) — فهرس idx_pat_hash المنفصل كان
-- مكررًا 100% لنفس العمود، واكتُشف فعليًا عبر Supabase advisors
-- (duplicate_index) وأُزيل من قاعدة البيانات الحية بترحيل منفصل.

-- تقييد التعديل بعمود revoked_at فقط: سياسة RLS أعلاه تسمح بتعديل الصف كاملًا
-- (auth.uid() = user_id) لكنها لا تُقيّد الأعمدة — بلا هذا التقييد يمكن لصاحب
-- الحساب نفسه (عبر استدعاء مباشر لـSupabase REST خارج واجهة التطبيق) تصفير
-- rate_window_count أو حذف expires_at، فيُبطل حد الاستخدام وانتهاء الصلاحية
-- المضافين باليوم الأول من التحصين. الواجهة (revokeConnectorToken) لا تعدّل
-- إلا revoked_at أصلًا، فهذا التقييد لا يكسر أي استخدام مشروع حالي.
revoke update on public.personal_access_tokens from authenticated, anon;
grant update (revoked_at) on public.personal_access_tokens to authenticated;

-- فحص وزيادة عدّاد حد الاستخدام أتوميًا لموصل الذكاء الاصطناعي (يُستدعى فقط
-- من خادم api/mcp.js عبر مفتاح service role — ممنوع الاستدعاء المباشر من
-- anon/authenticated لمنع تلاعب مستخدم بعدّاد رمز غيره)
create or replace function public.check_mcp_rate_limit(p_token_id uuid, p_max_requests int, p_window_seconds int)
returns boolean
language plpgsql
as $$
declare
  v_window_start timestamptz;
  v_count int;
  v_now timestamptz := now();
begin
  select rate_window_start, rate_window_count into v_window_start, v_count
  from public.personal_access_tokens
  where id = p_token_id
  for update;

  if not found then
    return false;
  end if;

  if v_window_start is null or v_now - v_window_start > (p_window_seconds || ' seconds')::interval then
    update public.personal_access_tokens
    set rate_window_start = v_now, rate_window_count = 1
    where id = p_token_id;
    return true;
  end if;

  if v_count >= p_max_requests then
    return false;
  end if;

  update public.personal_access_tokens
  set rate_window_count = rate_window_count + 1
  where id = p_token_id;
  return true;
end;
$$;
revoke all on function public.check_mcp_rate_limit(uuid, int, int) from public, anon, authenticated;

-- ============ 10) التقويم الدراسي الرسمي ============
-- جداول مرجعية مشتركة بين كل المعلمين (بلا user_id) — توزيع الأسابيع
-- الدراسية والإجازات الرسمية، لنطاقين جغرافيين (مكة/المدينة/جدة/الطائف
-- مقابل بقية المناطق). بيانات عام 1448-1449هـ نفسها لا تُزرع هنا — تُستعاد
-- من ملفات CSV بالنسخة الاحتياطية (مُدرَجة بقائمة exportFullBackup) بعد
-- تشغيل هذا الملف، تمامًا كجدول classroom_incident_types.
create table if not exists public.academic_calendar_weeks (
  id uuid primary key default gen_random_uuid(),
  academic_year text not null,
  region_group text not null,
  semester int not null,
  week_label text,
  hijri_month text,
  day_name text not null,
  hijri_date text,
  gregorian_date date not null,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_academic_calendar_weeks_lookup
  on public.academic_calendar_weeks(region_group, academic_year, gregorian_date);

alter table public.academic_calendar_weeks enable row level security;

drop policy if exists "أي معلم يقرأ تقويم الأسابيع" on public.academic_calendar_weeks;
create policy "أي معلم يقرأ تقويم الأسابيع"
  on public.academic_calendar_weeks for select using (auth.uid() is not null);

create table if not exists public.academic_calendar_holidays (
  id uuid primary key default gen_random_uuid(),
  academic_year text not null,
  region_group text not null,
  semester int not null,
  holiday_name text not null,
  event_label text not null,
  day_name text,
  hijri_date text,
  gregorian_date date not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_academic_calendar_holidays_lookup
  on public.academic_calendar_holidays(region_group, academic_year, gregorian_date);

alter table public.academic_calendar_holidays enable row level security;

drop policy if exists "أي معلم يقرأ إجازات التقويم" on public.academic_calendar_holidays;
create policy "أي معلم يقرأ إجازات التقويم"
  on public.academic_calendar_holidays for select using (auth.uid() is not null);

alter table public.profiles add column if not exists calendar_region text;

-- مسار الاستخدام المفضَّل: 'quick' (رئيسية مبسّطة) أو 'full' (كل الميزات)
-- — null = لم يختر بعد، يُعامَل كـ'full' بالعرض مع بانر تعريفي بالسريع.
alter table public.profiles add column if not exists ui_mode text check (ui_mode in ('quick', 'full'));

-- ============ 11) المهام ============
-- كيان شخصي بسيط (عنوان/وصف اختياري/أولوية/تاريخ استحقاق/حالة إنجاز)، مع
-- ربط اختياري بهدف أداء أو برنامج نشاط — FK حقيقي بعمودين منفصلين، يُنظَّف
-- تلقائيًا (on delete set null) لو حُذف الهدف/البرنامج المرتبط.
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  title text not null,
  description text,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  due_date date,
  done boolean not null default false,
  linked_goal_id uuid references public.performance_goals(id) on delete set null,
  linked_program_id uuid references public.activity_programs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.tasks enable row level security;

drop policy if exists "المعلم يشوف مهامه فقط" on public.tasks;
create policy "المعلم يشوف مهامه فقط"
  on public.tasks for select using (auth.uid() = user_id);

drop policy if exists "المعلم يضيف مهمة لنفسه فقط" on public.tasks;
create policy "المعلم يضيف مهمة لنفسه فقط"
  on public.tasks for insert with check (auth.uid() = user_id);

drop policy if exists "المعلم يعدّل مهامه فقط" on public.tasks;
create policy "المعلم يعدّل مهامه فقط"
  on public.tasks for update using (auth.uid() = user_id);

drop policy if exists "المعلم يحذف مهامه فقط" on public.tasks;
create policy "المعلم يحذف مهامه فقط"
  on public.tasks for delete using (auth.uid() = user_id);

create index if not exists idx_tasks_user_due on public.tasks(user_id, due_date);

create or replace function public.set_tasks_updated_at()
returns trigger as $$
begin new.updated_at = now(); return new; end;
$$ language plpgsql security definer;

drop trigger if exists trg_tasks_updated_at on public.tasks;
create trigger trg_tasks_updated_at
before update on public.tasks
for each row execute function public.set_tasks_updated_at();

-- ============ 12) سلة المحذوفات (30 يومًا) ============
-- قبل أي حذف ثقيل يحفظ التطبيق نسخة من السجل وكل ما يُحذف معه (لقطة JSON) هنا،
-- فيستطيع المعلم (أو المسؤول للمعلمين) استرجاعها خلال 30 يومًا. الجداول الأصلية
-- وسياساتها لم تتغيّر، فلا استعلام يحتاج فلترة جديدة.
-- payload = {"tables":[{"t":"اسم الجدول","rows":[...]}, ...] بترتيب الاسترجاع (الأب أولًا),
--            "relinks":[{"t":"shawahid","col":"program_id","ids":["..."],"val":"..."}], "meta":{...}}
create table if not exists public.deleted_items (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (char_length(kind) between 1 and 40),
  label text not null check (char_length(label) <= 300),
  payload jsonb not null,
  photo_paths text[] not null default '{}',
  deleted_by uuid default auth.uid(),
  deleted_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  check (expires_at <= now() + interval '31 days')
);
create index if not exists deleted_items_teacher_idx on public.deleted_items(teacher_id, deleted_at desc);
create index if not exists deleted_items_expires_idx on public.deleted_items(expires_at);

alter table public.deleted_items enable row level security;

drop policy if exists "سلة: قراءة المالك والمسؤول" on public.deleted_items;
create policy "سلة: قراءة المالك والمسؤول"
  on public.deleted_items for select using (auth.uid() = teacher_id or public.is_admin(auth.uid()));

drop policy if exists "سلة: إضافة المالك والمسؤول" on public.deleted_items;
create policy "سلة: إضافة المالك والمسؤول"
  on public.deleted_items for insert with check (auth.uid() = teacher_id or public.is_admin(auth.uid()));

drop policy if exists "سلة: حذف المالك أو المنشئ" on public.deleted_items;
create policy "سلة: حذف المالك أو المنشئ"
  on public.deleted_items for delete using (auth.uid() = teacher_id or (auth.uid() = deleted_by and public.is_admin(auth.uid())));

grant select, insert, delete on public.deleted_items to authenticated;

-- مراجع اختيارية (on delete set null): لو اختفى المرجع قبل الاسترجاع يُفرَّغ الحقل بدل أن يفشل الاسترجاع كله
create or replace function public.trash_soft_refs(p_table text, p_rows jsonb)
returns jsonb language plpgsql set search_path = '' as $fn$
declare
  v_cfg jsonb := '{
    "shawahid": [["program_id","activity_programs"],["goal_id","performance_goals"],["program_section_id","classroom_sections"]],
    "tasks": [["linked_goal_id","performance_goals"],["linked_program_id","activity_programs"]],
    "classroom_tasks": [["shahid_id","shawahid"]],
    "classroom_followups": [["shahid_id","shawahid"],["section_id","classroom_sections"]],
    "classroom_students": [["section_id","classroom_sections"]],
    "classroom_incidents": [["section_id","classroom_sections"]],
    "classroom_positive_notes": [["section_id","classroom_sections"]],
    "classroom_private_notes": [["section_id","classroom_sections"]]
  }';
  v_pair jsonb; v_row jsonb; v_out jsonb := '[]'::jsonb; v_exists boolean;
begin
  for v_row in select * from jsonb_array_elements(p_rows) loop
    for v_pair in select * from jsonb_array_elements(coalesce(v_cfg->p_table, '[]'::jsonb)) loop
      if v_row->>(v_pair->>0) is not null then
        execute format('select exists(select 1 from public.%I where id = $1)', v_pair->>1)
          into v_exists using (v_row->>(v_pair->>0))::uuid;
        if not v_exists then v_row := jsonb_set(v_row, array[v_pair->>0], 'null'::jsonb); end if;
      end if;
    end loop;
    v_out := v_out || jsonb_build_array(v_row);
  end loop;
  return v_out;
end
$fn$;

-- الاسترجاع كله في معاملة واحدة: ينجح كاملًا أو لا يتغيّر شيء
create or replace function public.restore_deleted_item(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_item public.deleted_items;
  v_allowed text[] := array['shawahid','activity_programs','program_sections','performance_goals','tasks',
    'classroom_students','classroom_incidents','academic_cases','classroom_attendance','classroom_positive_notes',
    'classroom_private_notes','classroom_followups','classroom_followup_actions','classroom_grade_columns',
    'classroom_grade_scores','classroom_grade_period_scores','classroom_homework','classroom_homework_status',
    'classroom_tasks','classroom_task_students','classroom_custom_tools','classroom_tool_marks','classroom_lessons',
    'classroom_rubric_criteria','classroom_rubric_marks','classroom_rubric_notes','leader_followups',
    'classroom_improvements','classroom_improvement_scores','classroom_grade_extra','classroom_grade_extra_moves',
    'student_portal_messages','student_portal_self_assessments','student_portal_homework_files','student_portal_review_rounds'];
  v_user_owned text[] := array['shawahid','activity_programs','performance_goals','tasks'];
  v_relinks text[] := array['shawahid.program_id','shawahid.goal_id','tasks.linked_goal_id','tasks.linked_program_id'];
  v_spec jsonb; v_rel jsonb; v_tab text; v_owner text; v_rows jsonb; v_c int; v_n int := 0;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into v_item from public.deleted_items where id = p_id for update;
  if not found then raise exception 'deleted_item_not_found' using errcode = 'P0002'; end if;
  if v_item.teacher_id <> auth.uid() and not public.is_admin(auth.uid()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- الاسترجاع يعيد ما كان، ولو في فترة أُقفلت بعد الحذف (قفل الفترات: grade_lock_blocked)
  perform set_config('shahid.lock_bypass', 'on', true);

  for v_spec in select * from jsonb_array_elements(coalesce(v_item.payload->'tables', '[]'::jsonb)) loop
    v_tab := v_spec->>'t';
    if v_tab is null or not (v_tab = any(v_allowed)) then
      raise exception 'table_not_allowed: %', coalesce(v_tab, '<null>') using errcode = '42501';
    end if;
    v_owner := case when v_tab = any(v_user_owned) then 'user_id' else 'teacher_id' end;
    -- المالك يُفرض من سجل السلة نفسه، فلا تُكتب صفوف باسم معلم آخر مهما كانت اللقطة
    select coalesce(jsonb_agg(r || jsonb_build_object(v_owner, v_item.teacher_id)), '[]'::jsonb)
      into v_rows from jsonb_array_elements(coalesce(v_spec->'rows', '[]'::jsonb)) r;
    v_rows := public.trash_soft_refs(v_tab, v_rows);
    -- رسائل الطالب (app-60) تُسترجع كما حُذفت حرفيًا فقط: ما لا يطابق شاهد حذفه يُسقط (لا تزوير نصٍّ باسم الطالب ولا تقديم تاريخ)
    if v_tab = 'student_portal_messages' then
      select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows
        from jsonb_populate_recordset(null::public.student_portal_messages, v_rows) r
        where exists (select 1 from public.student_portal_message_tombstones t
          where t.id = r.id and t.teacher_id = v_item.teacher_id
            and t.digest = public.portal_message_digest(r.student_id, r.sender, r.body, r.created_at));
      delete from public.student_portal_message_tombstones t
        where t.id in (select (x->>'id')::uuid from jsonb_array_elements(v_rows) x);
    end if;
    if v_tab = 'student_portal_self_assessments' then
      select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows
        from jsonb_populate_recordset(null::public.student_portal_self_assessments, v_rows) r
        where exists (select 1 from public.student_portal_message_tombstones t
          where t.id = r.id and t.teacher_id = v_item.teacher_id
            and t.digest = public.portal_self_digest(r.student_id, r.week_start, r.answers, r.note, r.updated_at));
      delete from public.student_portal_message_tombstones t
        where t.id in (select (x->>'id')::uuid from jsonb_array_elements(v_rows) x);
    end if;
    -- ملفات واجبات الطالب: كما حُذفت حرفيًا فقط، ومسارها يخرج من قائمة المسح (الملف ما زال في التخزين خلال مدة السلة)
    if v_tab = 'student_portal_homework_files' then
      select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows
        from jsonb_populate_recordset(null::public.student_portal_homework_files, v_rows) r
        where exists (select 1 from public.student_portal_message_tombstones t
          where t.id = r.id and t.teacher_id = v_item.teacher_id
            and t.digest = public.portal_hw_digest(r.student_id, r.homework_id, r.object_path, r.note, r.created_at));
      delete from public.student_portal_message_tombstones t
        where t.id in (select (x->>'id')::uuid from jsonb_array_elements(v_rows) x);
      delete from public.student_portal_homework_orphans o
        where o.teacher_id = v_item.teacher_id and o.object_path in (select x->>'object_path' from jsonb_array_elements(v_rows) x);
    end if;
    -- جولات المراجعة: كما حُذفت حرفيًا فقط، ولمراجعة ما زالت موجودة
    if v_tab = 'student_portal_review_rounds' then
      select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows
        from jsonb_populate_recordset(null::public.student_portal_review_rounds, v_rows) r
        where exists (select 1 from public.student_portal_reviews w where w.id = r.review_id and w.teacher_id = v_item.teacher_id)
          and exists (select 1 from public.student_portal_message_tombstones t
          where t.id = r.id and t.teacher_id = v_item.teacher_id
            and t.digest = public.portal_review_digest(r.student_id, r.review_id, r.questions, r.answers, r.step, r.self_solved, r.score, r.total, r.result, r.started_at));
      delete from public.student_portal_message_tombstones t
        where t.id in (select (x->>'id')::uuid from jsonb_array_elements(v_rows) x);
    end if;
    execute format('insert into public.%I select * from jsonb_populate_recordset(null::public.%I, $1)', v_tab, v_tab)
      using v_rows;
    get diagnostics v_c = row_count; v_n := v_n + v_c;
  end loop;

  -- إعادة ربط ما فُكّ ربطه بالحذف (مثل شواهد برنامج محذوف)
  for v_rel in select * from jsonb_array_elements(coalesce(v_item.payload->'relinks', '[]'::jsonb)) loop
    if not ((v_rel->>'t') || '.' || (v_rel->>'col') = any(v_relinks)) then
      raise exception 'relink_not_allowed' using errcode = '42501';
    end if;
    v_owner := case when (v_rel->>'t') = any(v_user_owned) then 'user_id' else 'teacher_id' end;
    execute format('update public.%I set %I = $1 where id = any($2) and %I is null and %I = $3',
        v_rel->>'t', v_rel->>'col', v_rel->>'col', v_owner)
      using (v_rel->>'val')::uuid,
            (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(coalesce(v_rel->'ids', '[]'::jsonb)) x),
            v_item.teacher_id;
  end loop;

  delete from public.deleted_items where id = p_id;
  return jsonb_build_object('kind', v_item.kind, 'rows', v_n, 'meta', coalesce(v_item.payload->'meta', '{}'::jsonb));
end
$fn$;
revoke execute on function public.restore_deleted_item(uuid) from public, anon;
grant execute on function public.restore_deleted_item(uuid) to authenticated;
revoke execute on function public.trash_soft_refs(text, jsonb) from public, anon, authenticated;

-- (كتلة الاستبانات ← متابعة المؤشرات ← النسخة الشاملة ← تعطيل الحساب مرآة حرفية لنهاية ملف التحديثات، وتأتي هنا
--  بعد إنشاء كل الجداول: حلقة «تعطيل الحساب» تتخطى أي جدول لم يُنشأ بعد، فكانت تفوّت جداول تُنشأ بعدها في التثبيت الجديد.)
-- ============ استبانة رضا المستفيدين (SURVEYS.md) ============
-- الاستبانة كائن مستقل على مستوى المعلم: عنوان، وجمهور واحد، وشعب مختارة، وأسئلتها هي (نسخة محفوظة بالحملة)،
-- وترتيب يحدده المعلم، وعتبة عرض نتائج لكل استبانة.
-- - survey_invites تذكرة لكل مستلم (ولي أمر/طالب، أو «جهة أخرى» برقم يُدخله المعلم في الاستبانة المخصصة) تعرف من ردّ
--   (answered_on، تاريخ بلا وقت) ولا تحمل أي إجابة.
-- - survey_responses تحمل الإجابات بلا student_id ولا invite_id ولا المستلم، وبتاريخ بلا وقت، ومعرّف عشوائي (uuid لا تسلسل)
--   فلا يُستنتج صاحب الرد من الترتيب ولا التوقيت.
-- - كلها بـauth.uid() = teacher_id وبلا سياسة مسؤول (كـstudent_report_shares).
-- - لا سياسة إدراج/تعديل/حذف على الردود: الكتابة من submit_survey وحدها (لـservice_role فقط عبر api/s.js).
-- - الأسئلة تتجمّد بعد أول إرسال (تريجر)، فتبقى كل الردود مفهومة بنفس الأسئلة التي أُجيب عنها.
-- - الحذف عبر delete_survey وحدها (المالك فقط، بمعاملة واحدة تحذف الردود والتذاكر والشعب ثم الاستبانة).
-- - التعديلات بعد التشغيل الأول إضافية فقط وآمنة التكرار (add column if not exists، قيود بأسماء صريحة):
--   الجداول قد تحمل بيانات حقيقية، فلا drop table ولا drop column هنا إلا حارس الشكل الأول (الفارغ فقط).

-- ترقية من الشكل الأول (حملة مربوطة بشعبة واحدة وقالب ثابت بالكود): إن كانت الجداول القديمة فارغة تُحذف ويُعاد
-- إنشاؤها بالشكل الجديد؛ وإن كان فيها أي صف يتوقف التشغيل كله (لا فقد بيانات صامت). يُعرَف الشكل القديم بعمود
-- section_id في survey_campaigns (من pg_attribute عبر to_regclass، فيعمل كما هو بعد تحويل public. إلى staging.).
do $$
declare v_camp regclass := to_regclass('public.survey_campaigns'); v_t regclass; v_rows boolean := false;
begin
  if v_camp is not null and exists (select 1 from pg_attribute where attrelid = v_camp and attname = 'section_id' and not attisdropped) then
    foreach v_t in array array[v_camp, to_regclass('public.survey_invites'), to_regclass('public.survey_responses')] loop
      if v_t is not null and not v_rows then
        execute format('select exists (select 1 from %s)', v_t) into v_rows;
      end if;
    end loop;
    if v_rows then
      raise exception 'جداول الاستبانة بالشكل القديم وفيها بيانات: يلزم ترحيل يدوي قبل تشغيل هذا الجزء (راجع SURVEYS.md). لم يُغيَّر شيء.';
    end if;
    drop table if exists public.survey_responses, public.survey_invites, public.survey_campaigns cascade;
    drop function if exists public.submit_survey(text, jsonb);
  end if;
end $$;

-- صحة أسئلة الاستبانة (نفس قواعد surveyValidateQuestions بـsurvey-templates.js): مصفوفة 1..12 كائنًا،
-- لكل سؤال {id,type,label,required,options?} فقط؛ id بصيغة q<رقم> فريد؛ النوع من الأربعة؛ النص 1..120 حرفًا بعد
-- btrim وبلا محارف تحكم؛ required منطقي؛ options لسؤال الاختيار وحده: 2..8 نصوص، كل نص 1..40 حرفًا بلا محارف تحكم.
create or replace function public.survey_questions_ok(q jsonb)
returns boolean language plpgsql immutable set search_path = '' as $fn$
declare e jsonb; o jsonb; k text; v_ids text[] := '{}'; v_id text; v_s text;
  -- محارف التحكم C0 وDEL وC1 (بلا شرطة مائلة: الكتلة تُنسخ حرفيًا داخل نص JavaScript بـapp-07)
  v_ctl text := '[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']';
begin
  if q is null or jsonb_typeof(q) <> 'array' then return false; end if;
  if jsonb_array_length(q) < 1 or jsonb_array_length(q) > 12 then return false; end if;
  for e in select x from jsonb_array_elements(q) x loop
    if jsonb_typeof(e) <> 'object' then return false; end if;
    for k in select jsonb_object_keys(e) loop
      if k not in ('id', 'type', 'label', 'required', 'options') then return false; end if;
    end loop;
    if jsonb_typeof(e->'id') is distinct from 'string' then return false; end if;
    v_id := e->>'id';
    if v_id !~ '^q[0-9]{1,2}$' or v_id = any(v_ids) then return false; end if;
    v_ids := v_ids || v_id;
    if jsonb_typeof(e->'type') is distinct from 'string' or (e->>'type') not in ('rating', 'truefalse', 'choice', 'text') then return false; end if;
    if jsonb_typeof(e->'label') is distinct from 'string' then return false; end if;
    v_s := btrim(e->>'label');
    if char_length(v_s) < 1 or char_length(v_s) > 120 or v_s ~ v_ctl then return false; end if;
    if jsonb_typeof(e->'required') is distinct from 'boolean' then return false; end if;
    if (e->>'type') = 'choice' then
      if jsonb_typeof(e->'options') is distinct from 'array' or jsonb_array_length(e->'options') < 2 or jsonb_array_length(e->'options') > 8 then return false; end if;
      for o in select x from jsonb_array_elements(e->'options') x loop
        if jsonb_typeof(o) <> 'string' then return false; end if;
        v_s := btrim(o #>> '{}');
        if char_length(v_s) < 1 or char_length(v_s) > 40 or v_s ~ v_ctl then return false; end if;
      end loop;
    elsif e ? 'options' then
      return false;
    end if;
  end loop;
  return true;
end
$fn$;

create table if not exists public.survey_campaigns (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  audience text not null check (audience in ('guardian', 'student', 'custom')),
  -- القالب الجاهز الذي بدأت منه (للمعلومة فقط؛ الأسئلة الحاكمة هي questions المحفوظة هنا)
  template text not null default 'guardian_v1' check (template in ('guardian_v1', 'student_v1', 'blank')),
  questions jsonb not null check (public.survey_questions_ok(questions)),
  status text not null default 'open' check (status in ('open', 'closed')),
  closes_at timestamptz not null default (now() + interval '14 days'),
  sort_order integer not null default 0,
  min_results smallint not null default 5 check (min_results between 1 and 50),
  created_at timestamptz not null default now(),
  unique (id, teacher_id)
);
create index if not exists survey_campaigns_teacher_order_idx on public.survey_campaigns(teacher_id, sort_order);
alter table public.survey_campaigns enable row level security;
drop policy if exists "المعلم يدير حملات استباناته فقط" on public.survey_campaigns;
create policy "المعلم يدير حملات استباناته فقط" on public.survey_campaigns for all to authenticated
  using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

-- الشعب المختارة للاستبانة (حذف الشعبة أو الاستبانة يحذف الربط فقط)
create table if not exists public.survey_campaign_sections (
  campaign_id uuid not null,
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  section_id uuid not null,
  primary key (campaign_id, section_id),
  foreign key (campaign_id, teacher_id) references public.survey_campaigns(id, teacher_id) on update cascade on delete cascade,
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade on delete cascade
);
create index if not exists survey_campaign_sections_section_idx on public.survey_campaign_sections(section_id);
alter table public.survey_campaign_sections enable row level security;
drop policy if exists "المعلم يدير شعب استباناته فقط" on public.survey_campaign_sections;
create policy "المعلم يدير شعب استباناته فقط" on public.survey_campaign_sections for all to authenticated
  using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

create table if not exists public.survey_invites (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  campaign_id uuid not null,
  student_id uuid not null,
  recipient text not null default 'guardian' check (recipient in ('guardian', 'student')),
  -- 10 أحرف عند الإنشاء (surveyNewCode بـsurvey-templates.js، ≈49.5 بت)؛ القيد يقبل 8..32 فلا يكسر طولًا مستقبليًا
  code text check (code is null or code ~ '^[a-z2-9]{8,32}$'),
  sent_at timestamptz,
  answered_on date,
  created_at timestamptz not null default now(),
  -- تذكرتان مستقلتان كحد أقصى لكل طالب بالحملة: لولي الأمر وللطالب
  unique (campaign_id, student_id, recipient),
  foreign key (campaign_id, teacher_id) references public.survey_campaigns(id, teacher_id) on update cascade on delete cascade,
  -- حذف الطالب يحذف تذكرته فقط؛ الردود لا تشير إليها فتبقى سليمة
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create unique index if not exists survey_invites_code_key on public.survey_invites(code) where code is not null;
create index if not exists survey_invites_student_idx on public.survey_invites(student_id);
alter table public.survey_invites enable row level security;
drop policy if exists "المعلم يدير تذاكر استباناته فقط" on public.survey_invites;
create policy "المعلم يدير تذاكر استباناته فقط" on public.survey_invites for all to authenticated
  using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

-- المرحلة 2 (إضافية، آمنة على جدول فيه بيانات): «جهة أخرى» في الاستبانة المخصصة = شخص ليس طالبًا ولا ولي أمر،
-- يُدخل المعلم اسمه/وصفه ورقمه يدويًا. التذكرة إما لطالب (guardian/student) وإما لجهة أخرى (other)، لا الاثنان.
-- الرد لا يحمل شيئًا من ذلك (survey_responses بلا مستلم ولا اسم ولا رقم)، والصفحة العامة لا تعرضه.
alter table public.survey_invites alter column student_id drop not null;
alter table public.survey_invites add column if not exists contact_label text;
alter table public.survey_invites add column if not exists contact_phone text;
do $$
declare v_rel regclass := to_regclass('public.survey_invites'); r record;
begin
  -- قيد المستلم الأول باسم تلقائي: يُبحث عنه بتعريفه لا باسمه، ويُستبدل بقيد مسمّى (لا شيء في التشغيل الثاني)
  for r in select conname from pg_constraint
           where conrelid = v_rel and contype = 'c'
             and conname not in ('survey_invites_recipient_chk', 'survey_invites_target_chk')
             and pg_get_constraintdef(oid) like '%recipient%'
  loop
    execute format('alter table %s drop constraint %I', v_rel, r.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = v_rel and conname = 'survey_invites_recipient_chk') then
    alter table public.survey_invites add constraint survey_invites_recipient_chk
      check (recipient in ('guardian', 'student', 'other'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = v_rel and conname = 'survey_invites_target_chk') then
    alter table public.survey_invites add constraint survey_invites_target_chk check (
      (recipient = 'other' and student_id is null
        and contact_label is not null and char_length(btrim(contact_label)) between 1 and 60
        and contact_label !~ ('[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']')
        and contact_phone is not null and contact_phone ~ '^[0-9]{9,15}$')
      or (recipient <> 'other' and student_id is not null and contact_label is null and contact_phone is null));
  end if;
end $$;
-- لا رقم مكرر لجهة أخرى في الاستبانة نفسها (تذاكر الطلاب يضبطها unique (campaign_id, student_id, recipient))
create unique index if not exists survey_invites_other_phone_key on public.survey_invites(campaign_id, contact_phone) where recipient = 'other';

create table if not exists public.survey_responses (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null,
  teacher_id uuid not null references auth.users(id) on delete cascade,
  answers jsonb not null check (jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 16384),
  created_on date not null default current_date,
  -- no action (لا cascade): لا تُحذف حملة فيها ردود؛ وحذف حساب المعلم يحذف الاثنين معًا بنفس الجملة
  foreign key (campaign_id, teacher_id) references public.survey_campaigns(id, teacher_id) on update cascade
);
create index if not exists survey_responses_campaign_idx on public.survey_responses(campaign_id);
alter table public.survey_responses enable row level security;
drop policy if exists "المعلم يقرأ ردود استباناته فقط" on public.survey_responses;
create policy "المعلم يقرأ ردود استباناته فقط" on public.survey_responses for select to authenticated
  using (auth.uid() = teacher_id);
revoke insert, update, delete on public.survey_responses from anon, authenticated;

-- تجميد الأسئلة والجمهور بعد أول إرسال، ومنع نقل الاستبانة لمعلم آخر، ومنع جمهور يخالف تذاكر قائمة
create or replace function public.survey_campaign_guard() returns trigger
language plpgsql set search_path = '' as $fn$
begin
  if new.teacher_id is distinct from old.teacher_id then
    raise exception 'لا يُغيَّر مالك الاستبانة' using errcode = '42501';
  end if;
  if (new.questions is distinct from old.questions or new.audience is distinct from old.audience)
     and exists (select 1 from public.survey_invites i
                 where i.campaign_id = old.id and (i.sent_at is not null or i.answered_on is not null)) then
    raise exception 'الأسئلة تتجمّد بعد أول إرسال' using errcode = '55000';
  end if;
  if new.audience is distinct from old.audience and new.audience <> 'custom'
     and exists (select 1 from public.survey_invites i where i.campaign_id = old.id and i.recipient <> new.audience) then
    raise exception 'توجد تذاكر لمستلم لا يطابق الجمهور الجديد' using errcode = '23514';
  end if;
  return new;
end
$fn$;
create or replace trigger trg_survey_campaign_guard before update on public.survey_campaigns
  for each row execute function public.survey_campaign_guard();

-- مستلم التذكرة يطابق جمهور الاستبانة (guardian ← ولي الأمر فقط، student ← الطالب فقط،
-- custom ← ولي الأمر أو الطالب أو جهة أخرى). «other» لا يُقبل أبدًا في استبانة guardian أو student.
create or replace function public.survey_invite_audience_guard() returns trigger
language plpgsql set search_path = '' as $fn$
declare v_aud text;
begin
  select c.audience into v_aud from public.survey_campaigns c where c.id = new.campaign_id;
  if v_aud is not null and v_aud <> 'custom' and new.recipient <> v_aud then
    raise exception 'مستلم التذكرة لا يطابق جمهور الاستبانة' using errcode = '23514';
  end if;
  return new;
end
$fn$;
create or replace trigger trg_survey_invite_audience_guard before insert or update of recipient, campaign_id on public.survey_invites
  for each row execute function public.survey_invite_audience_guard();

-- تنظيف الإجابات وفق أسئلة الاستبانة نفسها (نفس قواعد surveyValidateAnswers بـsurvey-templates.js):
-- يرجع الكائن المعاد بناؤه من معرّفات الأسئلة وحدها، أو null عند أي خطأ.
-- rating عدد 1..5 صحيح، truefalse منطقي، choice فهرس صحيح أصغر من عدد الخيارات، text نص بعد btrim ≤300 (الفارغ يُحذف).
-- المطلوب (required) يجب أن يحضر صالحًا؛ غير المطلوب يُهمل إن غاب أو كان null.
create or replace function public.survey_answers_clean(p_questions jsonb, p_answers jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $fn$
declare e jsonb; v_id text; v_type text; v_req boolean; v_v jsonb; v_s text; v_out jsonb := '{}'::jsonb;
begin
  if not public.survey_questions_ok(p_questions) then return null; end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then return null; end if;
  for e in select x from jsonb_array_elements(p_questions) x loop
    v_id := e->>'id'; v_type := e->>'type'; v_req := (e->>'required')::boolean; v_v := p_answers->v_id;
    if v_v is null or jsonb_typeof(v_v) = 'null' then
      if v_req then return null; end if;
      continue;
    end if;
    if v_type = 'rating' then
      if jsonb_typeof(v_v) <> 'number' or v_v::text !~ '^[1-5]$' then return null; end if;
    elsif v_type = 'truefalse' then
      if jsonb_typeof(v_v) <> 'boolean' then return null; end if;
    elsif v_type = 'choice' then
      if jsonb_typeof(v_v) <> 'number' or v_v::text !~ '^[0-9]{1,2}$' or (v_v::text)::int >= jsonb_array_length(e->'options') then return null; end if;
    elsif v_type = 'text' then
      if jsonb_typeof(v_v) <> 'string' then return null; end if;
      v_s := btrim(v_v #>> '{}');
      if v_s = '' then
        if v_req then return null; end if;
        continue;
      end if;
      if char_length(v_s) > 300 then return null; end if;
      v_v := to_jsonb(v_s);
    else
      return null;
    end if;
    v_out := v_out || jsonb_build_object(v_id, v_v);
  end loop;
  return v_out;
end
$fn$;
revoke execute on function public.survey_answers_clean(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.survey_answers_clean(jsonb, jsonb) to service_role;

-- استلام رد عبر التذكرة: ذرّي بمعاملة واحدة. الأسئلة تُقرأ من الحملة نفسها (for share يمنع تعديلها حتى نهاية المعاملة)،
-- ثم التحديث المشروط (answered_on is null) يقفل صف التذكرة، فطلبان متزامنان بنفس الرمز: الثاني ينتظر ثم لا يجد صفًا
-- فيرجع false بلا إدراج. يرجع true فقط إن أُدرج الرد. كل خطأ آخر false (لا يُكشف السبب).
create or replace function public.submit_survey(p_code text, p_answers jsonb)
returns boolean language plpgsql security definer set search_path = '' as $fn$
declare v_questions jsonb; v_clean jsonb; v_campaign uuid; v_teacher uuid;
begin
  if p_code is null or p_code !~ '^[a-z2-9]{8,32}$' then return false; end if;
  select c.questions into v_questions
    from public.survey_invites i join public.survey_campaigns c on c.id = i.campaign_id and c.teacher_id = i.teacher_id
    where i.code = p_code
    for share of c;
  if not found then return false; end if;
  v_clean := public.survey_answers_clean(v_questions, p_answers);
  if v_clean is null then return false; end if;

  update public.survey_invites i set answered_on = current_date
    from public.survey_campaigns c
    where i.code = p_code and i.answered_on is null
      and c.id = i.campaign_id and c.teacher_id = i.teacher_id
      and c.status = 'open' and c.closes_at > now()
    returning i.campaign_id, i.teacher_id into v_campaign, v_teacher;
  if not found then return false; end if;

  insert into public.survey_responses (campaign_id, teacher_id, answers, created_on)
    values (v_campaign, v_teacher, v_clean, current_date);
  return true;
end
$fn$;
revoke execute on function public.submit_survey(text, jsonb) from public, anon, authenticated;
grant execute on function public.submit_survey(text, jsonb) to service_role;

-- حذف استبانة كاملة (المالك فقط): الردود ثم التذاكر ثم ربط الشعب ثم الاستبانة، بمعاملة واحدة.
-- المعلم لا يملك حذف الردود مباشرة (مسحوب)، فهذا المسار المضبوط هو الوحيد. يرجع false لغير الموجود ولغير المالك
-- بلا تمييز. قفل الصف (for update) يُسلسله مع submit_survey (for share): لا رد يُدرج لاستبانة تُحذف.
create or replace function public.delete_survey(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $fn$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or p_id is null then return false; end if;
  perform 1 from public.survey_campaigns where id = p_id and teacher_id = v_uid for update;
  if not found then return false; end if;
  delete from public.survey_responses where campaign_id = p_id and teacher_id = v_uid;
  delete from public.survey_invites where campaign_id = p_id and teacher_id = v_uid;
  delete from public.survey_campaign_sections where campaign_id = p_id and teacher_id = v_uid;
  delete from public.survey_campaigns where id = p_id and teacher_id = v_uid;
  return true;
end
$fn$;
revoke execute on function public.delete_survey(uuid) from public, anon;
grant execute on function public.delete_survey(uuid) to authenticated;

-- ============ متابعة مؤشرات القيادة المدرسية (LEADER-FOLLOWUP.md) ============
-- طلب متابعة من المعلم لمسؤول بالمدرسة (مدير/وكيل): قائمة مؤشرات + أوقات مقترحة للقاء، برابط شخصي يُستعمل مرة واحدة.
-- - جدول واحد: الطلب وإجابته وموعده بصف واحد (الإجابة هنا باسم المسؤول عمدًا، بخلاف الاستبانات المجهولة).
-- - كلها بـauth.uid() = teacher_id وبلا سياسة مسؤول. الكتابة العامة من submit_leader_followup وحدها (service_role عبر api/f.js).
-- - المعلم لا يكتب الإجابة ولا الموعد ولا وقت الرد: صلاحيات أعمدة (grant) ثم تريجر يُجمّد الطلب بعد الرد.
-- - الطلب يُعدَّل قبل التسليم بنفس الرابط (3.47)؛ فقط لا يُحذف مؤشر بدأ المسؤول إجابته في مسودته. الحذف (حتى المجاب عنه) يمرّ بسلة المحذوفات بالواجهة.
-- - الموعد: يختار من المقترحة، أو «لا يناسبني» مع اقتراح بديل (proposed_slot)؛ المعلم يثبّته بـset_leader_meeting ويؤكد عبر واتساب.
-- - مسودة المسؤول (draft) تُحفظ بالخادم من الرابط نفسه (save_leader_draft) ليكمل لاحقًا من أي جهاز قبل التسليم.
-- - الموعد المحجوز لا يتكرر لدى المعلم نفسه (فهرس فريد جزئي)، فاختيار مسؤولين الموعد نفسه: الأول ينجح والثاني slot_taken.
-- - الرابط يموت عند الرد (code = null)، والرد بعده كالرابط الخاطئ.
-- - تعديلات لاحقة إضافية فقط وآمنة التكرار (لا drop table).

-- 3.50: معايير المؤشر (قائمة تحقق يكتبها المعلم ويحدّد المسؤول المنفَّذ منها). نفس قواعد validCriteria بـleader-kit.js:
-- مصفوفة 1..10 كائنات بمفتاحين id وlabel؛ id بصيغة c<رقم> فريد داخل المؤشر؛ النص 1..150 بعد btrim وبلا محارف تحكم.
create or replace function public.leader_criteria_ok(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $fn$
declare e jsonb; v_ids text[] := '{}'; v_id text; v_s text;
  v_ctl text := '[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']';
begin
  if p is null or jsonb_typeof(p) <> 'array' then return false; end if;
  if jsonb_array_length(p) < 1 or jsonb_array_length(p) > 10 then return false; end if;
  for e in select x from jsonb_array_elements(p) x loop
    if jsonb_typeof(e) <> 'object' then return false; end if;
    if (select count(*) from jsonb_object_keys(e)) <> 2 or not (e ? 'id') or not (e ? 'label') then return false; end if;
    if jsonb_typeof(e->'id') is distinct from 'string' or jsonb_typeof(e->'label') is distinct from 'string' then return false; end if;
    v_id := e->>'id';
    if v_id !~ '^c[0-9]{1,3}$' or v_id = any(v_ids) then return false; end if;
    v_ids := v_ids || v_id;
    v_s := btrim(e->>'label');
    if char_length(v_s) < 1 or char_length(v_s) > 150 or v_s ~ v_ctl then return false; end if;
  end loop;
  return true;
end
$fn$;

-- المعايير المحدَّدة في إجابة/مسودة (checkedCriteria بـleader-kit.js): مصفوفة معرّفات من معايير المؤشر.
-- p_strict: المجهول والمكرر خطأ (التسليم)، وإلا يُهملان (المسودة: قد يحذف المعلم معيارًا بعد حفظها).
-- يرجع مصفوفة بترتيب المعايير، أو null عند خطأ الشكل.
create or replace function public.leader_checked_clean(p_criteria jsonb, p_c jsonb, p_strict boolean)
returns jsonb language plpgsql immutable set search_path = '' as $fn$
declare e jsonb; v_known text[] := '{}'; v_got text[] := '{}'; v_id text;
begin
  if p_c is null or jsonb_typeof(p_c) = 'null' then return '[]'::jsonb; end if;
  if jsonb_typeof(p_c) <> 'array' then return null; end if;
  if p_criteria is not null and jsonb_typeof(p_criteria) = 'array' then
    select coalesce(array_agg(x->>'id'), '{}') into v_known from jsonb_array_elements(p_criteria) x;
  end if;
  for e in select x from jsonb_array_elements(p_c) x loop
    if jsonb_typeof(e) <> 'string' then return null; end if;
    v_id := e #>> '{}';
    if not (v_id = any(v_known)) or v_id = any(v_got) then
      if p_strict then return null; end if;
      continue;
    end if;
    v_got := v_got || v_id;
  end loop;
  if cardinality(v_got) = 0 then return '[]'::jsonb; end if;
  return (select jsonb_agg(t.x->'id' order by t.o) from jsonb_array_elements(p_criteria) with ordinality t(x, o) where (t.x->>'id') = any(v_got));
end
$fn$;
revoke execute on function public.leader_checked_clean(jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.leader_checked_clean(jsonb, jsonb, boolean) to service_role;

-- صحة مؤشرات الطلب (نفس قواعد leaderValidateIndicators بـleader-kit.js): مصفوفة 1..20 كائنًا بمفتاحين id وlabel (ومعايير اختيارية منذ 3.50)؛
-- id بصيغة i<رقم> فريد؛ النص 1..150 حرفًا بعد btrim وبلا محارف تحكم.
create or replace function public.leader_indicators_ok(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $fn$
declare e jsonb; v_ids text[] := '{}'; v_id text; v_s text;
  v_ctl text := '[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']';
begin
  if p is null or jsonb_typeof(p) <> 'array' then return false; end if;
  if jsonb_array_length(p) < 1 or jsonb_array_length(p) > 20 then return false; end if;
  for e in select x from jsonb_array_elements(p) x loop
    if jsonb_typeof(e) <> 'object' then return false; end if;
    if not (e ? 'id') or not (e ? 'label') or (select count(*) from jsonb_object_keys(e)) <> (case when e ? 'criteria' then 3 else 2 end) then return false; end if;
    if jsonb_typeof(e->'id') is distinct from 'string' or jsonb_typeof(e->'label') is distinct from 'string' then return false; end if;
    v_id := e->>'id';
    if v_id !~ '^i[0-9]{1,3}$' or v_id = any(v_ids) then return false; end if;
    v_ids := v_ids || v_id;
    v_s := btrim(e->>'label');
    if char_length(v_s) < 1 or char_length(v_s) > 150 or v_s ~ v_ctl then return false; end if;
    if e ? 'criteria' and not public.leader_criteria_ok(e->'criteria') then return false; end if;
  end loop;
  return true;
end
$fn$;

-- صحة الأوقات المقترحة (leaderValidateSlots): مصفوفة 0..6 نصوص بصيغة YYYY-MM-DDTHH:MM بلا تكرار
create or replace function public.leader_slots_ok(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $fn$
declare e jsonb; v_seen text[] := '{}'; v_s text;
begin
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 6 then return false; end if;
  for e in select x from jsonb_array_elements(p) x loop
    if jsonb_typeof(e) <> 'string' then return false; end if;
    v_s := e #>> '{}';
    if v_s !~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]$' or v_s = any(v_seen) then return false; end if;
    v_seen := v_seen || v_s;
  end loop;
  return true;
end
$fn$;

create table if not exists public.leader_followups (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  -- سلسلة الدورات المتكررة لنفس المسؤول: الدورة التالية تأخذ series_id نفسه
  series_id uuid not null default gen_random_uuid(),
  leader_role text not null check (leader_role in ('principal', 'deputy_students', 'deputy_academic', 'deputy_other', 'other')),
  leader_name text check (leader_name is null or (char_length(btrim(leader_name)) between 1 and 60
    and leader_name !~ ('[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']'))),
  cycle_label text not null check (char_length(btrim(cycle_label)) between 1 and 60
    and cycle_label !~ ('[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']')),
  -- اسم المعلم كما يظهر للمسؤول في الصفحة العامة (لقطة وقت الإنشاء)
  sender_name text check (sender_name is null or (char_length(btrim(sender_name)) between 1 and 60
    and sender_name !~ ('[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']'))),
  indicators jsonb not null check (public.leader_indicators_ok(indicators)),
  slots jsonb not null default '[]'::jsonb check (public.leader_slots_ok(slots)),
  code text check (code is null or code ~ '^[a-z2-9]{8,32}$'),
  closes_at timestamptz not null,
  sent_at timestamptz,
  answered_at timestamptz,
  seen_at timestamptz,
  answers jsonb check (answers is null or (jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 16384)),
  chosen_slot text check (chosen_slot is null or chosen_slot = 'none'
    or chosen_slot ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]$'),
  created_at timestamptz not null default now(),
  check ((answered_at is null) = (answers is null))
);
-- 3.46: مسودة المسؤول قبل التسليم {a: {i1: {s?, r?}}, slot?}؛ يكتبها save_leader_draft وحده (لا صلاحية عمود للمعلم)
alter table public.leader_followups add column if not exists draft jsonb
  constraint leader_followups_draft_chk check (draft is null or (jsonb_typeof(draft) = 'object' and octet_length(draft::text) <= 16384));
alter table public.leader_followups add column if not exists draft_saved_at timestamptz;
-- 3.47: موعد يقترحه المسؤول بدل المقترحة (مع «لا يناسبني») وملاحظته
alter table public.leader_followups add column if not exists proposed_slot text
  constraint leader_followups_proposed_chk check (proposed_slot is null or proposed_slot ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]$');
alter table public.leader_followups add column if not exists proposed_note text
  constraint leader_followups_note_chk check (proposed_note is null or (char_length(btrim(proposed_note)) between 1 and 100
    and proposed_note !~ ('[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']')));
create unique index if not exists leader_followups_code_key on public.leader_followups(code) where code is not null;
create unique index if not exists leader_followups_slot_key on public.leader_followups(teacher_id, chosen_slot) where chosen_slot is not null and chosen_slot <> 'none';
create index if not exists leader_followups_teacher_idx on public.leader_followups(teacher_id, series_id, created_at);
alter table public.leader_followups enable row level security;
drop policy if exists "المعلم يقرأ طلبات متابعته فقط" on public.leader_followups;
create policy "المعلم يقرأ طلبات متابعته فقط" on public.leader_followups for select to authenticated
  using (auth.uid() = teacher_id);
drop policy if exists "المعلم ينشئ طلبات متابعته فقط" on public.leader_followups;
create policy "المعلم ينشئ طلبات متابعته فقط" on public.leader_followups for insert to authenticated
  with check (auth.uid() = teacher_id and answered_at is null);
drop policy if exists "المعلم يعدّل طلبات متابعته فقط" on public.leader_followups;
create policy "المعلم يعدّل طلبات متابعته فقط" on public.leader_followups for update to authenticated
  using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
-- الحذف: كل طلبات المعلم (المجاب عنه أيضًا منذ 3.46)، والواجهة تمرّه بسلة المحذوفات (30 يومًا) قبل الحذف
drop policy if exists "المعلم يحذف طلباته غير المجاب عنها" on public.leader_followups;
drop policy if exists "المعلم يحذف طلبات متابعته فقط" on public.leader_followups;
create policy "المعلم يحذف طلبات متابعته فقط" on public.leader_followups for delete to authenticated
  using (auth.uid() = teacher_id);
-- صلاحيات الأعمدة: المعلم لا يملك كتابة answers ولا chosen_slot ولا answered_at ولا created_at (من الدالة وحدها)
revoke all on public.leader_followups from anon;
revoke insert, update on public.leader_followups from authenticated;
grant insert (teacher_id, series_id, leader_role, leader_name, cycle_label, sender_name, indicators, slots, code, closes_at)
  on public.leader_followups to authenticated;
grant update (leader_role, leader_name, cycle_label, indicators, slots, code, closes_at, sent_at, seen_at)
  on public.leader_followups to authenticated;

-- حارس التعديل: لا نقل لمعلم آخر؛ بعد الرد لا يتغيّر شيء غير seen_at؛ بعد الإرسال تتجمّد المؤشرات والأوقات
create or replace function public.leader_followup_guard() returns trigger
language plpgsql set search_path = '' as $fn$
declare k text;
begin
  if new.teacher_id is distinct from old.teacher_id then
    raise exception 'لا يُغيَّر مالك الطلب' using errcode = '42501';
  end if;
  -- بعد التسليم: لا يتغيّر إلا seen_at، وchosen_slot (تثبيت الموعد بـset_leader_meeting وحدها: لا صلاحية عمود للمعلم)
  if old.answered_at is not null and (to_jsonb(new) - 'seen_at' - 'chosen_slot') is distinct from (to_jsonb(old) - 'seen_at' - 'chosen_slot') then
    raise exception 'الطلب المُجاب عنه لا يتغيّر' using errcode = '55000';
  end if;
  -- قبل التسليم يُعدَّل بحرية، إلا حذف مؤشر بدأ المسؤول إجابته في مسودته (فلا تضيع إجابته)
  if old.answered_at is null and old.draft is not null and new.indicators is distinct from old.indicators then
    for k in select jsonb_object_keys(coalesce(old.draft->'a', '{}'::jsonb)) loop
      if not exists (select 1 from jsonb_array_elements(new.indicators) x where x->>'id' = k) then
        raise exception 'لا يُحذف مؤشر بدأ المسؤول إجابته' using errcode = '55000';
      end if;
    end loop;
  end if;
  return new;
end
$fn$;
create or replace trigger trg_leader_followup_guard before update on public.leader_followups
  for each row execute function public.leader_followup_guard();

-- تنظيف إجابات المسؤول وفق مؤشرات الطلب نفسه (نفس قواعد leaderValidateAnswers بـleader-kit.js):
-- لكل مؤشر كائن {s: done|wip|no, r?: سبب, c?: معايير محقَّقة}؛ السبب إلزامي لغير المنفذ، ≤300 بعد btrim وبلا محارف تحكم.
-- c (3.50): للمؤشر ذي المعايير تُعاد دائمًا (ولو فارغة)؛ المجهول والمكرر خطأ؛ ولمؤشر بلا معايير لا تُقبل غير فارغة.
-- يرجع الكائن المعاد بناؤه من معرّفات المؤشرات وحدها، أو null عند أي خطأ.
create or replace function public.leader_answers_clean(p_indicators jsonb, p_answers jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $fn$
declare e jsonb; v_id text; v_a jsonb; v_s text; v_r text; v_c jsonb; v_o jsonb; v_out jsonb := '{}'::jsonb;
  v_ctl text := '[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']';
begin
  if not public.leader_indicators_ok(p_indicators) then return null; end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then return null; end if;
  for e in select x from jsonb_array_elements(p_indicators) x loop
    v_id := e->>'id'; v_a := p_answers->v_id;
    if v_a is null or jsonb_typeof(v_a) <> 'object' then return null; end if;
    if jsonb_typeof(v_a->'s') is distinct from 'string' then return null; end if;
    v_s := v_a->>'s';
    if v_s not in ('done', 'wip', 'no') then return null; end if;
    v_r := '';
    if v_a ? 'r' and jsonb_typeof(v_a->'r') <> 'null' then
      if jsonb_typeof(v_a->'r') <> 'string' then return null; end if;
      v_r := btrim(v_a->>'r');
      if v_r <> '' and (char_length(v_r) > 300 or v_r ~ v_ctl) then return null; end if;
    end if;
    if v_s <> 'done' and v_r = '' then return null; end if;
    v_c := public.leader_checked_clean(e->'criteria', v_a->'c', true);
    if v_c is null or (not (e ? 'criteria') and jsonb_array_length(v_c) > 0) then return null; end if;
    v_o := case when v_r = '' then jsonb_build_object('s', v_s) else jsonb_build_object('s', v_s, 'r', v_r) end;
    if e ? 'criteria' then v_o := v_o || jsonb_build_object('c', v_c); end if;
    v_out := v_out || jsonb_build_object(v_id, v_o);
  end loop;
  return v_out;
end
$fn$;
revoke execute on function public.leader_answers_clean(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.leader_answers_clean(jsonb, jsonb) to service_role;

-- استلام إجابة المسؤول عبر الرابط: ذرّي بمعاملة واحدة (قفل صف الطلب for update).
-- يرجع 'ok' أو 'slot_taken' (الموعد حُجز لمسؤول آخر قبله: يختار غيره) أو 'invalid' (رمز خاطئ/منتهٍ/مستخدَم أو إجابة غير صالحة).
-- p_slot: أحد الأوقات المقترحة أو 'none' (لا يناسبني) إن وُجدت أوقات؛ وnull إن لم توجد أوقات. بعد النجاح يموت الرابط.
create or replace function public.submit_leader_followup(p_code text, p_answers jsonb, p_slot text, p_proposed text, p_note text)
returns text language plpgsql security definer set search_path = '' as $fn$
declare r public.leader_followups%rowtype; v_clean jsonb; v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_ctl text := '[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']';
begin
  if p_code is null or p_code !~ '^[a-z2-9]{8,32}$' then return 'invalid'; end if;
  select * into r from public.leader_followups where code = p_code and answered_at is null and closes_at > now() for update;
  if not found then return 'invalid'; end if;
  v_clean := public.leader_answers_clean(r.indicators, p_answers);
  if v_clean is null then return 'invalid'; end if;
  if jsonb_array_length(r.slots) = 0 then
    if p_slot is not null or p_proposed is not null or v_note is not null then return 'invalid'; end if;
  elsif p_slot is null or not (p_slot = 'none' or r.slots ? p_slot) then
    return 'invalid';
  end if;
  -- اقتراح بديل وملاحظة مع «لا يناسبني» فقط
  if (p_proposed is not null or v_note is not null) and p_slot is distinct from 'none' then return 'invalid'; end if;
  if p_proposed is not null and p_proposed !~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]$' then return 'invalid'; end if;
  if v_note is not null and (char_length(v_note) > 100 or v_note ~ v_ctl) then return 'invalid'; end if;
  begin
    update public.leader_followups set answers = v_clean, chosen_slot = p_slot, proposed_slot = p_proposed, proposed_note = v_note,
        answered_at = now(), seen_at = null, code = null, draft = null
      where id = r.id;
  exception when unique_violation then
    return 'slot_taken';
  end;
  return 'ok';
end
$fn$;
revoke execute on function public.submit_leader_followup(text, jsonb, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_leader_followup(text, jsonb, text, text, text) to service_role;

-- الصيغة القديمة (3 معاملات) باقية للتوافق أثناء النشر: تمرّر بلا اقتراح
create or replace function public.submit_leader_followup(p_code text, p_answers jsonb, p_slot text)
returns text language sql security definer set search_path = '' as $fn$
  select public.submit_leader_followup(p_code, p_answers, p_slot, null, null)
$fn$;
revoke execute on function public.submit_leader_followup(text, jsonb, text) from public, anon, authenticated;
grant execute on function public.submit_leader_followup(text, jsonb, text) to service_role;

-- تثبيت موعد اللقاء بعد التسليم (المعلم المالك وحده): موعد اقترحه المسؤول أو اتفقا عليه عبر واتساب.
-- 'ok' أو 'slot_taken' (محجوز لمسؤول آخر لدى المعلم نفسه) أو 'invalid'. الحساب المعطَّل لا يثبّت شيئًا.
create or replace function public.set_leader_meeting(p_id uuid, p_slot text)
returns text language plpgsql security definer set search_path = '' as $fn$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or p_id is null or public.am_disabled() then return 'invalid'; end if;
  if p_slot is null or p_slot !~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]$' then return 'invalid'; end if;
  perform 1 from public.leader_followups where id = p_id and teacher_id = v_uid and answered_at is not null for update;
  if not found then return 'invalid'; end if;
  begin
    update public.leader_followups set chosen_slot = p_slot where id = p_id and teacher_id = v_uid;
  exception when unique_violation then
    return 'slot_taken';
  end;
  return 'ok';
end
$fn$;
revoke execute on function public.set_leader_meeting(uuid, text) from public, anon;
grant execute on function public.set_leader_meeting(uuid, text) to authenticated;

-- قوالب مؤشرات يحفظها المعلم بالاسم (3.47) ليبدأ منها أي طلب جديد. القوالب الجاهزة («سجلات المدير») بالكود (leader-kit.js).
create table if not exists public.leader_templates (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60
    and name !~ ('[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']')),
  indicators jsonb not null check (public.leader_indicators_ok(indicators)),
  created_at timestamptz not null default now()
);
create index if not exists leader_templates_teacher_idx on public.leader_templates(teacher_id, created_at);
alter table public.leader_templates enable row level security;
drop policy if exists "المعلم يدير قوالب مؤشراته فقط" on public.leader_templates;
create policy "المعلم يدير قوالب مؤشراته فقط" on public.leader_templates for all to authenticated
  using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
revoke all on public.leader_templates from anon;

-- تنظيف مسودة المسؤول (نفس قواعد leaderValidateDraft بـleader-kit.js): إجابات جزئية مسموحة.
-- لكل مؤشر معروف كائن اختياري {s?: done|wip|no, r?: نص ≤300 بعد btrim بلا محارف تحكم, c?: معايير (3.50)}؛ الفارغ يُهمل، والمعرّف المجهول يُهمل.
-- slot: null أو 'none' أو أحد الأوقات المقترحة. يرجع {a, slot} أو null عند أي خطأ.
create or replace function public.leader_draft_clean(p_indicators jsonb, p_slots jsonb, p_draft jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $fn$
declare e jsonb; v_id text; v_a jsonb; v_x jsonb; v_s text; v_r text; v_c jsonb; v_o jsonb; v_out jsonb := '{}'::jsonb; v_slot jsonb;
  v_ctl text := '[' || chr(1) || '-' || chr(31) || chr(127) || '-' || chr(159) || ']';
begin
  if not public.leader_indicators_ok(p_indicators) or not public.leader_slots_ok(p_slots) then return null; end if;
  if p_draft is null or jsonb_typeof(p_draft) <> 'object' then return null; end if;
  v_a := p_draft->'a';
  if v_a is null or jsonb_typeof(v_a) = 'null' then v_a := '{}'::jsonb; end if;
  if jsonb_typeof(v_a) <> 'object' then return null; end if;
  for e in select x from jsonb_array_elements(p_indicators) x loop
    v_id := e->>'id'; v_x := v_a->v_id;
    if v_x is null or jsonb_typeof(v_x) = 'null' then continue; end if;
    if jsonb_typeof(v_x) <> 'object' then return null; end if;
    v_o := '{}'::jsonb;
    if v_x ? 's' and jsonb_typeof(v_x->'s') <> 'null' and coalesce(v_x->>'s', '') <> '' then
      if jsonb_typeof(v_x->'s') <> 'string' or (v_x->>'s') not in ('done', 'wip', 'no') then return null; end if;
      v_o := v_o || jsonb_build_object('s', v_x->>'s');
    end if;
    if v_x ? 'r' and jsonb_typeof(v_x->'r') <> 'null' then
      if jsonb_typeof(v_x->'r') <> 'string' then return null; end if;
      v_r := btrim(v_x->>'r');
      if v_r <> '' then
        if char_length(v_r) > 300 or v_r ~ v_ctl then return null; end if;
        v_o := v_o || jsonb_build_object('r', v_r);
      end if;
    end if;
    if v_x ? 'c' and jsonb_typeof(v_x->'c') <> 'null' then
      v_c := public.leader_checked_clean(e->'criteria', v_x->'c', false);
      if v_c is null then return null; end if;
      if jsonb_array_length(v_c) > 0 then v_o := v_o || jsonb_build_object('c', v_c); end if;
    end if;
    if v_o <> '{}'::jsonb then v_out := v_out || jsonb_build_object(v_id, v_o); end if;
  end loop;
  v_slot := p_draft->'slot';
  if v_slot is null or jsonb_typeof(v_slot) = 'null' then
    v_slot := 'null'::jsonb;
  elsif jsonb_typeof(v_slot) <> 'string' or not ((v_slot #>> '{}') = 'none' or p_slots ? (v_slot #>> '{}')) or jsonb_array_length(p_slots) = 0 then
    return null;
  end if;
  return jsonb_build_object('a', v_out, 'slot', v_slot);
end
$fn$;
revoke execute on function public.leader_draft_clean(jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.leader_draft_clean(jsonb, jsonb, jsonb) to service_role;

-- حفظ مسودة المسؤول عبر الرابط (لا يستهلك الرابط): الطلب مفتوح ولم يُجب ولم تنتهِ مدته. true عند الحفظ، وإلا false.
create or replace function public.save_leader_draft(p_code text, p_draft jsonb)
returns boolean language plpgsql security definer set search_path = '' as $fn$
declare r public.leader_followups%rowtype; v_clean jsonb;
begin
  if p_code is null or p_code !~ '^[a-z2-9]{8,32}$' then return false; end if;
  select * into r from public.leader_followups where code = p_code and answered_at is null and closes_at > now() for update;
  if not found then return false; end if;
  v_clean := public.leader_draft_clean(r.indicators, r.slots, p_draft);
  if v_clean is null then return false; end if;
  update public.leader_followups set draft = v_clean, draft_saved_at = now() where id = r.id;
  return true;
end
$fn$;
revoke execute on function public.save_leader_draft(text, jsonb) from public, anon, authenticated;
grant execute on function public.save_leader_draft(text, jsonb) to service_role;

-- ============ تحسين الدرجات (3.xx): نشاط اختياري يرفع درجة بند الاختبارات أو المهام الأدائية ============
-- النشاط لشعبة وفصل دراسي، مفتوح لكل طلابها: من شارك تُرصد درجته، ومن لم يشارك لا سطر له (لا يتأثر).
-- القاعدة add: درجة الطالب في النشاط تُضاف فوق درجة البند، بسقف الدرجة العظمى للبند (الحساب في التطبيق، app-56).
-- mode: إعادة لاختبار/مهمة سابقة (source_name اسمها) أو نشاط جديد. grade_period للمهام فقط: فترة بعينها، أو فارغ = على المجموع.
-- البند والشعبة والفصل والفترة ثابتة بعد الإنشاء (لا ينتقل رصد لفترة أخرى بصمت). رصد نشاط على فترة مقفلة يرفضه قفل الفترات.
create table if not exists public.classroom_improvements (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  section_id uuid not null,
  academic_year text not null,
  semester smallint not null check (semester in (1, 2)),
  target text not null check (target in ('tests', 'task')),
  mode text not null default 'new' check (mode in ('retake', 'new')),
  source_name text check (source_name is null or char_length(source_name) <= 200),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  max_score numeric(5,2) not null check (max_score > 0 and max_score <= 40),
  rule text not null default 'add' check (rule in ('add')),
  grade_period smallint check (grade_period is null or grade_period between 1 and 3),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, teacher_id),
  check (target = 'task' or grade_period is null),
  foreign key (section_id, teacher_id) references public.classroom_sections(id, teacher_id) on update cascade
);
create index if not exists classroom_improvements_term_idx on public.classroom_improvements(teacher_id, academic_year, semester, section_id);
create table if not exists public.classroom_improvement_scores (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  improvement_id uuid not null,
  student_id uuid not null,
  score numeric(5,2) not null check (score >= 0),
  updated_at timestamptz not null default now(),
  unique (improvement_id, student_id),
  foreign key (improvement_id, teacher_id) references public.classroom_improvements(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_improvement_scores_student_idx on public.classroom_improvement_scores(student_id);
alter table public.classroom_improvements enable row level security;
alter table public.classroom_improvement_scores enable row level security;
drop policy if exists "المعلم يدير أنشطة التحسين فقط" on public.classroom_improvements;
create policy "المعلم يدير أنشطة التحسين فقط" on public.classroom_improvements for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير درجات التحسين فقط" on public.classroom_improvement_scores;
create policy "المعلم يدير درجات التحسين فقط" on public.classroom_improvement_scores for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
create or replace function public.check_improvement_score() returns trigger
language plpgsql set search_path = '' as $b$
declare v_max numeric;
begin
  select max_score into v_max from public.classroom_improvements where id = new.improvement_id;
  if v_max is not null and new.score > v_max then
    raise exception 'improvement_score_above_max' using errcode = 'P0001', hint = v_max::text;
  end if;
  new.updated_at := now();
  return new;
end $b$;
create or replace function public.check_improvement_row() returns trigger
language plpgsql set search_path = '' as $b$
declare v_over int;
begin
  if new.target is distinct from old.target or new.section_id is distinct from old.section_id
    or new.academic_year is distinct from old.academic_year or new.semester is distinct from old.semester
    or new.grade_period is distinct from old.grade_period then
    raise exception 'improvement_fixed' using errcode = 'P0001';
  end if;
  if new.max_score < old.max_score then
    select count(*) into v_over from public.classroom_improvement_scores where improvement_id = new.id and score > new.max_score;
    if v_over > 0 then
      raise exception 'improvement_max_below_scores' using errcode = 'P0001', hint = v_over::text;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $b$;
create or replace trigger trg_check_improvement_score before insert or update on public.classroom_improvement_scores for each row execute function public.check_improvement_score();
create or replace trigger trg_check_improvement_row before update on public.classroom_improvements for each row execute function public.check_improvement_row();
drop trigger if exists trg_grade_lock on public.classroom_improvement_scores;
create trigger trg_grade_lock before insert or update or delete on public.classroom_improvement_scores for each row execute function public.grade_lock_guard();

-- ============ تحسين الدرجات (3.80): زيادة على المجموع أو على اختبار/مهمة معيّنة، أو إعادة كاملة ============
-- retake: فارغ = زيادة (درجة مستقلة تُضاف بسقف)، replace = إعادة كاملة تحلّ محل الأصلية أيًّا كانت، max = إعادة يُعتمد الأعلى منهما.
-- column_id/task_id: الاختبار أو المهمة المعيّنة (فارغ = على مجموع البند). حذف الأصل يفرّغ الربط فقط (on delete set null)،
-- والتطبيق يسأل المعلم قبل حذف أصل عليه تحسين. البند والنوع ثابتان، والربط لا يتغيّر إلا إلى فارغ. (rule يبقى 'add' — لا يُغيَّر قيده)
alter table public.classroom_improvements add column if not exists column_id uuid;
alter table public.classroom_improvements add column if not exists task_id uuid;
alter table public.classroom_improvements add column if not exists retake text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_improvements_retake_chk' and conrelid = 'public.classroom_improvements'::regclass) then
    alter table public.classroom_improvements add constraint classroom_improvements_retake_chk check (retake is null or retake in ('replace', 'max'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'classroom_improvements_column_fk' and conrelid = 'public.classroom_improvements'::regclass) then
    alter table public.classroom_improvements add constraint classroom_improvements_column_fk foreign key (column_id, teacher_id)
      references public.classroom_grade_columns(id, teacher_id) on update cascade on delete set null (column_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'classroom_improvements_task_fk' and conrelid = 'public.classroom_improvements'::regclass) then
    alter table public.classroom_improvements add constraint classroom_improvements_task_fk foreign key (task_id, teacher_id)
      references public.classroom_tasks(id, teacher_id) on update cascade on delete set null (task_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'classroom_improvements_item_chk' and conrelid = 'public.classroom_improvements'::regclass) then
    alter table public.classroom_improvements add constraint classroom_improvements_item_chk check (
      (column_id is null or target = 'tests') and (task_id is null or target = 'task')
      and (grade_period is null or (retake is null and task_id is null)));
  end if;
end $$;
create index if not exists classroom_improvements_column_idx on public.classroom_improvements(column_id);
create index if not exists classroom_improvements_task_idx on public.classroom_improvements(task_id);
create or replace function public.check_improvement_row() returns trigger
language plpgsql set search_path = '' as $b$
declare v_over int;
begin
  if new.target is distinct from old.target or new.section_id is distinct from old.section_id
    or new.academic_year is distinct from old.academic_year or new.semester is distinct from old.semester
    or new.grade_period is distinct from old.grade_period or new.retake is distinct from old.retake
    or (new.column_id is distinct from old.column_id and new.column_id is not null)
    or (new.task_id is distinct from old.task_id and new.task_id is not null) then
    raise exception 'improvement_fixed' using errcode = 'P0001';
  end if;
  if new.max_score < old.max_score then
    select count(*) into v_over from public.classroom_improvement_scores where improvement_id = new.id and score > new.max_score;
    if v_over > 0 then
      raise exception 'improvement_max_below_scores' using errcode = 'P0001', hint = v_over::text;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $b$;

-- ============ رصيد المشاركة الزائد وترحيله (3.99، app-57) ============
-- حين تكتمل درجة المشاركة (أو العدّاد) في فترة ويشارك الطالب: تُحفظ الزيادة رصيدًا له في الفترة نفسها (extra) بدل أن تضيع.
-- المعلم يرحّل من الرصيد إلى أي بند في الكشف (classroom_grade_extra_moves): يُخصم used من رصيد الفترة، ويُضاف given فوق
-- درجة البند بسقف درجته العظمى (الحساب في التطبيق). قيمة النقطة يختارها المعلم (given ÷ used)، ولو من فترة إلى أخرى.
-- المتاح = extra − مجموع used لنفس (العمود، الطالب، الفترة). حذف الترحيل (تراجع) يعيده للرصيد، وحذف البند المرحَّل إليه كذلك.
-- «تعطيل الحساب» يشملهما من حلقة block_disabled_accounts أدناه (الجدولان قبلها).
-- الرصيد نفسه يقفله قفل الفترات كدرجات الفترات (grade_lock_guard)؛ والترحيل لا يُقفل (قرار المعلم: يرحّل متى شاء).
create table if not exists public.classroom_grade_extra (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  column_id uuid not null,
  student_id uuid not null,
  period smallint not null default 1 check (period between 1 and 3),
  extra numeric(7,2) not null default 0 check (extra >= 0 and extra <= 9999),
  updated_at timestamptz not null default now(),
  unique (column_id, student_id, period),
  foreign key (column_id, teacher_id) references public.classroom_grade_columns(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_grade_extra_student_idx on public.classroom_grade_extra(student_id);
create table if not exists public.classroom_grade_extra_moves (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  column_id uuid not null,
  student_id uuid not null,
  period smallint not null check (period between 1 and 3),
  target_column_id uuid not null,
  used numeric(7,2) not null check (used > 0 and used <= 9999),
  given numeric(5,2) not null check (given > 0 and given <= 40),
  created_at timestamptz not null default now(),
  foreign key (column_id, teacher_id) references public.classroom_grade_columns(id, teacher_id) on update cascade on delete cascade,
  foreign key (target_column_id, teacher_id) references public.classroom_grade_columns(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists classroom_grade_extra_moves_src_idx on public.classroom_grade_extra_moves(column_id, student_id, period);
create index if not exists classroom_grade_extra_moves_target_idx on public.classroom_grade_extra_moves(target_column_id);
create index if not exists classroom_grade_extra_moves_student_idx on public.classroom_grade_extra_moves(student_id);
alter table public.classroom_grade_extra enable row level security;
alter table public.classroom_grade_extra_moves enable row level security;
drop policy if exists "المعلم يدير رصيده الزائد فقط" on public.classroom_grade_extra;
create policy "المعلم يدير رصيده الزائد فقط" on public.classroom_grade_extra for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
drop policy if exists "المعلم يدير ترحيل رصيده فقط" on public.classroom_grade_extra_moves;
create policy "المعلم يدير ترحيل رصيده فقط" on public.classroom_grade_extra_moves for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
drop trigger if exists trg_grade_lock on public.classroom_grade_extra;
create trigger trg_grade_lock before insert or update or delete on public.classroom_grade_extra for each row execute function public.grade_lock_guard();

-- نقرة المشاركة على من اكتملت درجته (+) أو على من له رصيد (−): ذرّيًا تحت قفل الطالب نفسه الذي تأخذه increment_period_score.
-- +: الدرجة بلغت العظمى ← الرصيد +1. −: له رصيد متاح ← الرصيد −1. غير ذلك نقرة عادية على الدرجة (increment_period_score).
-- ترجع {"score": درجة الفترة, "extra": المتاح بعد النقرة, "to": "extra"|"score"}.
create or replace function public.tap_period_extra(p_column_id uuid, p_student_id uuid, p_period smallint, p_delta numeric, p_full boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $b$
declare v_uid uuid := auth.uid(); v_max numeric; v_cur numeric; v_extra numeric; v_used numeric; v_avail numeric; v_new numeric;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if p_period is null or p_period not in (1, 2, 3) then raise exception 'bad period'; end if;
  if p_delta is null or p_delta not in (1, -1) then raise exception 'bad delta'; end if;
  select max_score into v_max from public.classroom_grade_columns where id = p_column_id and teacher_id = v_uid;
  if v_max is null then raise exception 'column not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_column_id::text || p_student_id::text, 0));
  perform public.seed_period_scores(v_uid, p_column_id, p_student_id);
  select score into v_cur from public.classroom_grade_period_scores
    where teacher_id = v_uid and column_id = p_column_id and student_id = p_student_id and period = p_period;
  if v_cur is null and coalesce(p_full, false) then v_cur := v_max; end if;
  select coalesce(sum(x.extra), 0) into v_extra from public.classroom_grade_extra x
    where x.teacher_id = v_uid and x.column_id = p_column_id and x.student_id = p_student_id and x.period = p_period;
  select coalesce(sum(m.used), 0) into v_used from public.classroom_grade_extra_moves m
    where m.teacher_id = v_uid and m.column_id = p_column_id and m.student_id = p_student_id and m.period = p_period;
  v_avail := greatest(0, v_extra - v_used);
  if p_delta > 0 and v_cur is not null and v_cur >= v_max then
    insert into public.classroom_grade_extra as x (teacher_id, column_id, student_id, period, extra)
      values (v_uid, p_column_id, p_student_id, p_period, 1)
      on conflict (column_id, student_id, period) do update set extra = x.extra + 1, updated_at = now();
    return jsonb_build_object('score', v_cur, 'extra', v_avail + 1, 'to', 'extra');
  end if;
  if p_delta < 0 and v_avail > 0 then
    update public.classroom_grade_extra x set extra = x.extra - least(1, v_avail), updated_at = now()
      where x.teacher_id = v_uid and x.column_id = p_column_id and x.student_id = p_student_id and x.period = p_period;
    return jsonb_build_object('score', v_cur, 'extra', v_avail - least(1, v_avail), 'to', 'extra');
  end if;
  v_new := public.increment_period_score(p_column_id, p_student_id, p_period, p_delta, p_full);
  return jsonb_build_object('score', v_new, 'extra', v_avail, 'to', 'score');
end $b$;
revoke execute on function public.tap_period_extra(uuid, uuid, smallint, numeric, boolean) from public, anon;
grant execute on function public.tap_period_extra(uuid, uuid, smallint, numeric, boolean) to authenticated;

-- ترحيل من رصيد فترة إلى بند في كشف الشعبة والفصل نفسيهما. يرفض ما يتجاوز المتاح (فحص وكتابة تحت القفل نفسه).
-- سقف البند (ما يتسع له) يحسبه التطبيق قبل الترحيل لأن درجة البند المحسوب (واجبات، مهام، أدوات) تُحسب هناك.
create or replace function public.move_grade_extra(p_column_id uuid, p_student_id uuid, p_period smallint, p_target_column_id uuid, p_used numeric, p_given numeric)
returns uuid language plpgsql security invoker set search_path = '' as $b$
declare v_uid uuid := auth.uid(); v_src public.classroom_grade_columns; v_dst public.classroom_grade_columns; v_extra numeric; v_used numeric; v_id uuid;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if p_period is null or p_period not in (1, 2, 3) then raise exception 'bad period'; end if;
  if p_used is null or p_used <= 0 or p_given is null or p_given <= 0 then raise exception 'bad amount'; end if;
  select * into v_src from public.classroom_grade_columns where id = p_column_id and teacher_id = v_uid;
  select * into v_dst from public.classroom_grade_columns where id = p_target_column_id and teacher_id = v_uid;
  if v_src.id is null or v_dst.id is null then raise exception 'column not found'; end if;
  if v_src.section_id <> v_dst.section_id or v_src.academic_year <> v_dst.academic_year or v_src.semester <> v_dst.semester then
    raise exception 'extra_other_sheet' using errcode = 'P0001';
  end if;
  if p_given > v_dst.max_score then raise exception 'grade_score_above_max' using errcode = 'P0001', hint = v_dst.max_score::text; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_column_id::text || p_student_id::text, 0));
  select coalesce(sum(x.extra), 0) into v_extra from public.classroom_grade_extra x
    where x.teacher_id = v_uid and x.column_id = p_column_id and x.student_id = p_student_id and x.period = p_period;
  select coalesce(sum(m.used), 0) into v_used from public.classroom_grade_extra_moves m
    where m.teacher_id = v_uid and m.column_id = p_column_id and m.student_id = p_student_id and m.period = p_period;
  if p_used > v_extra - v_used then
    raise exception 'extra_not_enough' using errcode = 'P0001', hint = greatest(0, v_extra - v_used)::text;
  end if;
  insert into public.classroom_grade_extra_moves (teacher_id, column_id, student_id, period, target_column_id, used, given)
    values (v_uid, p_column_id, p_student_id, p_period, p_target_column_id, p_used, p_given)
    returning id into v_id;
  return v_id;
end $b$;
revoke execute on function public.move_grade_extra(uuid, uuid, smallint, uuid, numeric, numeric) from public, anon;
grant execute on function public.move_grade_extra(uuid, uuid, smallint, uuid, numeric, numeric) to authenticated;

-- ============ صفحة الطالب: حسابه للاطلاع على درجاته (STUDENT-PORTAL.md، app-58، api/m.js) ============
-- الطالب لا يملك حسابًا في Supabase Auth (حسابات المعلمين): حسابه هنا في جدول مستقل لا يفتح إلا صفحته /m.
-- - المعلم يصدر للطالب «رقم دخول» ثابتًا (8 أحرف) و«رمز أول مرة» (6 أرقام، 30 يومًا) بالدالة portal_issue_codes؛
--   في أول دخول يختار الطالب كلمة مرور فيبطل الرمز. إصدار رمز جديد يُبطل كلمة المرور القديمة وكل جلساته.
-- - الرمز وكلمة المرور مخزّنان مشفّرين (bcrypt من pgcrypto)؛ لا يقرأ المعلم ولا الطالب عمود التشفير (صلاحيات أعمدة).
-- - التحقق في دوال لا ينفّذها إلا مفتاح الخادم (service_role) من api/m.js؛ عدّاد الأخطاء وقفل مؤقت متصاعد لكل حساب.
-- - صفحة الطالب صورة «منشورة» (student_portal_snapshots) يحفظها تطبيق المعلم من نفس حساب تقريره التحليلي:
--   الطالب يرى أرقام معلمه حرفيًا، ومتى ينشرها هو. الصفحة تعرض حقولًا مسمّاة فقط (لا ملاحظات المعلم الخاصة أبدًا).
-- - الجدولان خارج النسخ الاحتياطية عمدًا (الحساب يُعاد برمز جديد، والصورة بنقرة نشر)، وداخل سياسة تعطيل الحساب.
-- آمن التكرار.
create table if not exists public.student_portal_accounts (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id uuid not null,
  login_id text not null unique check (login_id ~ '^[A-HJKMNP-Z2-9]{8}$'),
  setup_hash text,
  setup_expires_at timestamptz,
  password_hash text,
  session_version integer not null default 1,
  failed_count integer not null default 0,
  locked_until timestamptz,
  disabled boolean not null default false,
  activated_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  unique (teacher_id, student_id),
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists student_portal_accounts_student_idx on public.student_portal_accounts(student_id);
alter table public.student_portal_accounts enable row level security;
drop policy if exists "المعلم يرى حسابات طلابه فقط" on public.student_portal_accounts;
create policy "المعلم يرى حسابات طلابه فقط" on public.student_portal_accounts for select using (auth.uid() = teacher_id);
-- لا سياسة كتابة للمعلم: الإصدار والإيقاف بدالتيهما فقط. والقراءة لأعمدة آمنة فقط (لا عمود تشفير ولا عدّاد جلسة).
revoke all on public.student_portal_accounts from anon, authenticated;
grant select (id, teacher_id, student_id, login_id, setup_expires_at, disabled, locked_until, activated_at, last_login_at, created_at)
  on public.student_portal_accounts to authenticated;

-- رموز بطاقات الدخول كما صدرت (4.15، قرار المالك 2026-12-22): ليطبعها المعلم من أي جهاز يدخل منه حسابه.
-- - لا سياسة مسؤول ولا نسخة احتياطية: صاحب الحساب وحده. ولا يكتب فيه المعلم مباشرة (الإصدار بالدالة)، إلا «طُبعت».
-- - يُحذف رمز الطالب آليًا حين يدخل أو يصدر له رمز أحدث (التريجر)، والمنتهي لا يُقرأ ويُحذف مع أي إصدار.
create table if not exists public.student_portal_card_codes (
  teacher_id uuid not null references auth.users(id) on delete cascade,
  student_id uuid not null,
  login_id text not null,
  code text not null check (code ~ '^[0-9]{6}$'),
  expires_at timestamptz not null,
  printed_at timestamptz,
  primary key (teacher_id, student_id),
  foreign key (teacher_id, student_id) references public.student_portal_accounts(teacher_id, student_id) on update cascade on delete cascade
);
create index if not exists student_portal_card_codes_expires_idx on public.student_portal_card_codes(expires_at);
alter table public.student_portal_card_codes enable row level security;
drop policy if exists "card codes: owner read" on public.student_portal_card_codes;
create policy "card codes: owner read" on public.student_portal_card_codes for select using (auth.uid() = teacher_id and expires_at > now());
drop policy if exists "card codes: owner printed" on public.student_portal_card_codes;
create policy "card codes: owner printed" on public.student_portal_card_codes for update using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
revoke all on public.student_portal_card_codes from anon, authenticated;
grant select on public.student_portal_card_codes to authenticated;
grant update (printed_at) on public.student_portal_card_codes to authenticated;

create or replace function public.portal_card_code_stale() returns trigger
language plpgsql security definer set search_path = '' as $b$
begin
  delete from public.student_portal_card_codes c where c.teacher_id = new.teacher_id and c.student_id = new.student_id;
  return null;
end $b$;
revoke execute on function public.portal_card_code_stale() from public, anon, authenticated;
drop trigger if exists trg_portal_card_code_stale on public.student_portal_accounts;
create trigger trg_portal_card_code_stale after update of setup_hash on public.student_portal_accounts
  for each row when (old.setup_hash is distinct from new.setup_hash) execute function public.portal_card_code_stale();

create table if not exists public.student_portal_snapshots (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id uuid not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 262144),
  published_at timestamptz not null default now(),
  unique (teacher_id, student_id),
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists student_portal_snapshots_student_idx on public.student_portal_snapshots(student_id);
alter table public.student_portal_snapshots enable row level security;
drop policy if exists "المعلم يدير صفحات طلابه فقط" on public.student_portal_snapshots;
create policy "المعلم يدير صفحات طلابه فقط" on public.student_portal_snapshots for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
create or replace function public.touch_portal_snapshot() returns trigger
language plpgsql set search_path = '' as $b$
begin
  new.published_at := now();
  return new;
end $b$;
drop trigger if exists trg_touch_portal_snapshot on public.student_portal_snapshots;
create trigger trg_touch_portal_snapshot before insert or update on public.student_portal_snapshots for each row execute function public.touch_portal_snapshot();

-- رقم دخول عشوائي: 8 أحرف من 31 (بلا I وL وO و0 و1 الملتبسة) ≈ 40 بتًا، بلا انحياز (رفض البايت ≥ 248)
create or replace function public.portal_new_login_id() returns text
language plpgsql volatile set search_path = '' as $b$
declare v_alpha text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; v_out text := ''; v_b bytea; i integer;
begin
  while char_length(v_out) < 8 loop
    v_b := extensions.gen_random_bytes(16);
    for i in 0..15 loop
      exit when char_length(v_out) >= 8;
      if get_byte(v_b, i) < 248 then v_out := v_out || substr(v_alpha, 1 + get_byte(v_b, i) % 31, 1); end if;
    end loop;
  end loop;
  return v_out;
end $b$;
revoke execute on function public.portal_new_login_id() from public, anon, authenticated;

-- رمز أول مرة: 6 أرقام بلا انحياز (3 بايتات، رفض ما فوق 16,000,000)
create or replace function public.portal_new_code() returns text
language plpgsql volatile set search_path = '' as $b$
declare v_b bytea; v_n integer;
begin
  loop
    v_b := extensions.gen_random_bytes(3);
    v_n := get_byte(v_b, 0) * 65536 + get_byte(v_b, 1) * 256 + get_byte(v_b, 2);
    exit when v_n < 16000000;
  end loop;
  return lpad((v_n % 1000000)::text, 6, '0');
end $b$;
revoke execute on function public.portal_new_code() from public, anon, authenticated;

-- المعلم: يصدر رمز أول مرة لطلابه (ينشئ الحساب إن لم يوجد). التحقق بالتشفير وحده، والنص لبطاقات صاحب الحساب (student_portal_card_codes).
-- الإصدار يُبطل كلمة المرور السابقة وكل جلسات الطالب ويفتح القفل ويعيد تفعيل الصفحة.
create or replace function public.portal_issue_codes(p_student_ids uuid[])
returns table (student_id uuid, login_id text, code text, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $b$
declare v_uid uuid := auth.uid(); v_sid uuid; v_code text; v_exp timestamptz := now() + interval '30 days'; v_login text; v_try integer;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if public.am_disabled() then raise exception 'forbidden'; end if;
  if p_student_ids is null or cardinality(p_student_ids) = 0 or cardinality(p_student_ids) > 200 then raise exception 'bad list'; end if;
  delete from public.student_portal_card_codes c where c.expires_at <= now();
  foreach v_sid in array (select array_agg(distinct x) from unnest(p_student_ids) x) loop
    if not exists (select 1 from public.classroom_students s where s.id = v_sid and s.teacher_id = v_uid) then continue; end if;
    v_code := public.portal_new_code();
    v_try := 0;
    loop
      begin
        insert into public.student_portal_accounts as a (teacher_id, student_id, login_id, setup_hash, setup_expires_at)
          values (v_uid, v_sid, public.portal_new_login_id(), extensions.crypt(v_code, extensions.gen_salt('bf', 8)), v_exp)
          on conflict on constraint student_portal_accounts_teacher_id_student_id_key do update set setup_hash = excluded.setup_hash, setup_expires_at = excluded.setup_expires_at,
            password_hash = null, session_version = a.session_version + 1, failed_count = 0, locked_until = null,
            disabled = false, activated_at = null
          returning a.login_id into v_login;
        exit;
      exception when unique_violation then
        v_try := v_try + 1;
        if v_try >= 5 then raise; end if;
      end;
    end loop;
    insert into public.student_portal_card_codes (teacher_id, student_id, login_id, code, expires_at)
      values (v_uid, v_sid, v_login, v_code, v_exp); -- القديم حذفه التريجر
    student_id := v_sid; login_id := v_login; code := v_code; expires_at := v_exp;
    return next;
  end loop;
end $b$;
revoke execute on function public.portal_issue_codes(uuid[]) from public, anon;
grant execute on function public.portal_issue_codes(uuid[]) to authenticated;

-- المعلم: ينقل إلى حسابه رموزًا حفظها 4.14 على جهازه. لا يُقبل إلا رمز يطابق حساب الطالب الآن (صالح ولم يُستعمل).
create or replace function public.portal_keep_codes(p_codes jsonb)
returns integer language plpgsql volatile security definer set search_path = '' as $b$
declare v_uid uuid := auth.uid(); r record; a public.student_portal_accounts; v_n integer := 0;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if public.am_disabled() then raise exception 'forbidden'; end if;
  if p_codes is null or jsonb_typeof(p_codes) <> 'array' or jsonb_array_length(p_codes) > 200 then raise exception 'bad list'; end if;
  for r in select x.student_id, x.code, x.printed from jsonb_to_recordset(p_codes) as x(student_id text, code text, printed boolean) loop
    if r.code is null or r.code !~ '^[0-9]{6}$' then continue; end if;
    select * into a from public.student_portal_accounts t where t.teacher_id = v_uid and t.student_id::text = r.student_id for update;
    if a.id is null or a.setup_hash is null or a.setup_expires_at <= now() or extensions.crypt(r.code, a.setup_hash) <> a.setup_hash then continue; end if;
    insert into public.student_portal_card_codes (teacher_id, student_id, login_id, code, expires_at, printed_at)
      values (v_uid, a.student_id, a.login_id, r.code, a.setup_expires_at, case when r.printed then now() end)
      on conflict (teacher_id, student_id) do nothing;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $b$;
revoke execute on function public.portal_keep_codes(jsonb) from public, anon;
grant execute on function public.portal_keep_codes(jsonb) to authenticated;

-- المعلم: يوقف صفحة طلاب أو يعيدها (الإيقاف يُخرج الطالب فورًا: كل طلب يفحص الحالة)
create or replace function public.portal_set_disabled(p_student_ids uuid[], p_disabled boolean)
returns integer language plpgsql volatile security definer set search_path = '' as $b$
declare v_uid uuid := auth.uid(); v_n integer;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  if public.am_disabled() then raise exception 'forbidden'; end if;
  if p_student_ids is null or cardinality(p_student_ids) > 200 or p_disabled is null then raise exception 'bad list'; end if;
  update public.student_portal_accounts a set disabled = p_disabled
    where a.teacher_id = v_uid and a.student_id = any(p_student_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $b$;
revoke execute on function public.portal_set_disabled(uuid[], boolean) from public, anon;
grant execute on function public.portal_set_disabled(uuid[], boolean) to authenticated;

-- الخادم فقط: تحقق الدخول. يرجع {status: ok|setup|fail|locked|stopped, account, sv}.
-- fail واحد للرقم الخاطئ والسر الخاطئ (لا يُكشف وجود الحساب)، وكل خطأ يُحتسب: كل 5 أخطاء قفل يتضاعف (15 دقيقة حتى يوم).
-- stopped لا يُعطى إلا لمن أدخل سرًّا صحيحًا (صفحة أوقفها المعلم أو حساب معلم معطَّل).
create or replace function public.portal_login(p_login text, p_secret text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare a public.student_portal_accounts; v_ok boolean := false; v_setup boolean := false; v_n integer;
begin
  if p_login is null or p_secret is null or p_login !~ '^[A-HJKMNP-Z2-9]{8}$' or octet_length(p_secret) < 1 or octet_length(p_secret) > 72 then
    return jsonb_build_object('status', 'fail');
  end if;
  select * into a from public.student_portal_accounts x where x.login_id = p_login for update;
  if a.id is null then
    perform extensions.crypt(p_secret, extensions.gen_salt('bf', 8)); -- زمن مقارب: لا يُكشف وجود الرقم بالتوقيت
    return jsonb_build_object('status', 'fail');
  end if;
  if a.locked_until is not null and a.locked_until > now() then return jsonb_build_object('status', 'locked'); end if;
  if a.password_hash is not null and extensions.crypt(p_secret, a.password_hash) = a.password_hash then v_ok := true;
  elsif a.setup_hash is not null and a.setup_expires_at > now() and extensions.crypt(p_secret, a.setup_hash) = a.setup_hash then v_setup := true;
  end if;
  if not (v_ok or v_setup) then
    v_n := a.failed_count + 1;
    update public.student_portal_accounts x set failed_count = v_n,
      locked_until = case when v_n % 5 = 0 then now() + least(interval '24 hours', interval '15 minutes' * power(2, v_n / 5 - 1)) else x.locked_until end
      where x.id = a.id;
    return jsonb_build_object('status', 'fail');
  end if;
  update public.student_portal_accounts x set failed_count = 0, locked_until = null where x.id = a.id;
  if a.disabled or coalesce((select p.disabled from public.profiles p where p.id = a.teacher_id), false) then
    return jsonb_build_object('status', 'stopped');
  end if;
  if v_ok then update public.student_portal_accounts x set last_login_at = now() where x.id = a.id; end if;
  return jsonb_build_object('status', case when v_ok then 'ok' else 'setup' end, 'account', a.id, 'sv', a.session_version);
end $b$;
revoke execute on function public.portal_login(text, text) from public, anon, authenticated;
grant execute on function public.portal_login(text, text) to service_role;

-- الخادم فقط: أول دخول بالرمز + اختيار كلمة المرور (6 أحرف فأكثر، حتى 72 بايتًا، لا تساوي الرمز ولا رقم الدخول)
create or replace function public.portal_activate(p_login text, p_code text, p_password text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare v_r jsonb; v_sv integer;
begin
  if p_password is null or char_length(p_password) < 6 or octet_length(p_password) > 72
     or p_password = p_code or upper(p_password) = p_login then
    return jsonb_build_object('status', 'weak');
  end if;
  v_r := public.portal_login(p_login, p_code);
  if v_r->>'status' <> 'setup' then
    return case when v_r->>'status' = 'ok' then jsonb_build_object('status', 'fail') else v_r end;
  end if;
  update public.student_portal_accounts x set password_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
    setup_hash = null, setup_expires_at = null, activated_at = now(), last_login_at = now(), session_version = x.session_version + 1
    where x.id = (v_r->>'account')::uuid
    returning x.session_version into v_sv;
  return jsonb_build_object('status', 'ok', 'account', v_r->>'account', 'sv', v_sv);
end $b$;
revoke execute on function public.portal_activate(text, text, text) from public, anon, authenticated;
grant execute on function public.portal_activate(text, text, text) to service_role;

-- الخادم فقط: تغيير كلمة المرور من جلسة قائمة (بكلمة المرور الحالية). يُخرج الأجهزة الأخرى (رقم الجلسة يزيد).
create or replace function public.portal_change_password(p_account uuid, p_sv integer, p_old text, p_new text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare v_login text; v_r jsonb; v_sv integer;
begin
  select x.login_id into v_login from public.student_portal_accounts x where x.id = p_account and x.session_version = p_sv;
  if v_login is null then return jsonb_build_object('status', 'fail'); end if;
  if p_new is null or char_length(p_new) < 6 or octet_length(p_new) > 72 or upper(p_new) = v_login then
    return jsonb_build_object('status', 'weak');
  end if;
  v_r := public.portal_login(v_login, p_old);
  if v_r->>'status' <> 'ok' then return case when v_r->>'status' = 'setup' then jsonb_build_object('status', 'fail') else v_r end; end if;
  update public.student_portal_accounts x set password_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)),
    session_version = x.session_version + 1
    where x.id = p_account
    returning x.session_version into v_sv;
  return jsonb_build_object('status', 'ok', 'account', p_account, 'sv', v_sv);
end $b$;
revoke execute on function public.portal_change_password(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.portal_change_password(uuid, integer, text, text) to service_role;

-- ============ صفحة الطالب — المرحلة 2: الرسائل وصلاحيات التفاعل (STUDENT-PORTAL.md §5، app-60، api/m.js) ============
-- الطالب يرسل لمعلمه رسالة أو سؤالًا من صفحته /m، والمعلم يرد من شاهد أو من الموصل. لا شيء من الطالب إلا بإذن معلمه:
-- - student_portal_permissions: إذن لكل مستوى (كل طلابي / مرحلة / شعبة / طالب) ولكل ميزة؛ null = «كالمستوى الأعلى»،
--   والأخص يغلب (الطالب ← الشعبة ← المرحلة ← الكل)، والافتراضي ممنوع. «كل طلابي» صفّه scope_id = teacher_id.
-- - student_portal_messages: الرسائل. المعلم يقرأ ويرسل (sender='teacher' فقط) ويعلّم رسائل الطالب مقروءة، ولا يعدّل نصًا
--   ولا يحذف (حذف الطالب يحذفها معه). الطالب لا يكتب إلا بدالة الخادم portal_send_message (جلسته + إذنه + حد يومي).
-- - لا سياسة مسؤول على الجدولين (خصوصية الطالب والمعلم)؛ والنسخة الشاملة تقرؤهما عبر admin_backup_rows.
-- آمن التكرار.
create table if not exists public.student_portal_permissions (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  scope text not null check (scope in ('all', 'grade', 'section', 'student')),
  scope_id uuid not null,
  messages boolean,
  self_assess boolean,
  followup boolean,
  homework boolean,
  updated_at timestamptz not null default now(),
  unique (teacher_id, scope, scope_id),
  check (scope <> 'all' or scope_id = teacher_id)
);
alter table public.student_portal_permissions enable row level security;
drop policy if exists "المعلم يدير صلاحيات طلابه فقط" on public.student_portal_permissions;
create policy "المعلم يدير صلاحيات طلابه فقط" on public.student_portal_permissions for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

create table if not exists public.student_portal_messages (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id uuid not null,
  sender text not null check (sender in ('student', 'teacher')),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists student_portal_messages_thread_idx on public.student_portal_messages(teacher_id, student_id, created_at desc);
create index if not exists student_portal_messages_student_idx on public.student_portal_messages(student_id);
create index if not exists student_portal_messages_unread_idx on public.student_portal_messages(teacher_id) where sender = 'student' and read_at is null;
alter table public.student_portal_messages enable row level security;
drop policy if exists "المعلم يقرأ رسائل طلابه فقط" on public.student_portal_messages;
create policy "المعلم يقرأ رسائل طلابه فقط" on public.student_portal_messages for select using (auth.uid() = teacher_id);
drop policy if exists "المعلم يرسل باسمه فقط" on public.student_portal_messages;
create policy "المعلم يرسل باسمه فقط" on public.student_portal_messages for insert with check (auth.uid() = teacher_id and sender = 'teacher' and read_at is null);
drop policy if exists "المعلم يعلّم رسائل الطالب مقروءة" on public.student_portal_messages;
create policy "المعلم يعلّم رسائل الطالب مقروءة" on public.student_portal_messages for update using (auth.uid() = teacher_id and sender = 'student') with check (auth.uid() = teacher_id and sender = 'student');
-- أعمدة محددة: لا تاريخ مزوَّر، ولا تعديل نص، ولا حذف
revoke all on public.student_portal_messages from anon, authenticated;
grant select on public.student_portal_messages to authenticated;
grant insert (teacher_id, student_id, sender, body) on public.student_portal_messages to authenticated;
grant update (read_at) on public.student_portal_messages to authenticated;

-- شاهد الحذف: حذف الطالب يحذف رسائله (cascade) فتُحفظ في السلة؛ والاسترجاع (restore_deleted_item) لا يقبل من رسائل
-- الطالب إلا ما طابق شاهد حذفه حرفيًا (الطالب، المرسل، النص، الوقت) — فلا يُزوَّر عبر السلة نصٌّ باسم الطالب ولا يُقدَّم تاريخ.
-- لا سياسة عليه (لا يقرؤه أحد إلا دوال security definer)، ويُنظَّف بعد 120 يومًا.
create table if not exists public.student_portal_message_tombstones (
  id uuid primary key,
  teacher_id uuid not null,
  digest text not null,
  deleted_at timestamptz not null default now()
);
create index if not exists student_portal_message_tombstones_age_idx on public.student_portal_message_tombstones(deleted_at);
alter table public.student_portal_message_tombstones enable row level security;
revoke all on public.student_portal_message_tombstones from anon, authenticated;

create or replace function public.portal_message_digest(p_student uuid, p_sender text, p_body text, p_at timestamptz)
returns text language sql immutable set search_path = '' as $b$
  select md5(coalesce(p_student::text, '') || '|' || coalesce(p_sender, '') || '|' || coalesce(p_body, '') || '|' || coalesce(extract(epoch from p_at)::text, ''))
$b$;
revoke execute on function public.portal_message_digest(uuid, text, text, timestamptz) from public, anon, authenticated;

create or replace function public.portal_message_tombstone() returns trigger
language plpgsql security definer set search_path = '' as $b$
begin
  insert into public.student_portal_message_tombstones (id, teacher_id, digest)
    values (old.id, old.teacher_id, public.portal_message_digest(old.student_id, old.sender, old.body, old.created_at))
    on conflict (id) do update set teacher_id = excluded.teacher_id, digest = excluded.digest, deleted_at = now();
  delete from public.student_portal_message_tombstones t where t.deleted_at < now() - interval '120 days';
  return old;
end $b$;
revoke execute on function public.portal_message_tombstone() from public, anon, authenticated;
drop trigger if exists trg_portal_message_tombstone on public.student_portal_messages;
create trigger trg_portal_message_tombstone before delete on public.student_portal_messages for each row execute function public.portal_message_tombstone();

-- الإذن الفعلي لطالب: لكل ميزة أخص مستوى ضبطه المعلم، والافتراضي false. طالب ليس لهذا المعلم = null.
create or replace function public.portal_feature_flags(p_teacher uuid, p_student uuid)
returns jsonb language sql stable security definer set search_path = '' as $b$
  with s as (
    select st.id, st.section_id, sec.grade_level_id
    from public.classroom_students st
    left join public.classroom_sections sec on sec.id = st.section_id and sec.teacher_id = st.teacher_id
    where st.id = p_student and st.teacher_id = p_teacher
  ), p as (
    select pr.messages, pr.self_assess, pr.followup, pr.homework,
      case pr.scope when 'student' then 4 when 'section' then 3 when 'grade' then 2 else 1 end as rk
    from public.student_portal_permissions pr, s
    where pr.teacher_id = p_teacher and (
      (pr.scope = 'all' and pr.scope_id = p_teacher) or (pr.scope = 'grade' and pr.scope_id = s.grade_level_id)
      or (pr.scope = 'section' and pr.scope_id = s.section_id) or (pr.scope = 'student' and pr.scope_id = s.id))
  )
  select case when not exists (select 1 from s) then null else jsonb_build_object(
    'messages', coalesce((select p.messages from p where p.messages is not null order by p.rk desc limit 1), false),
    'self_assess', coalesce((select p.self_assess from p where p.self_assess is not null order by p.rk desc limit 1), false),
    'followup', coalesce((select p.followup from p where p.followup is not null order by p.rk desc limit 1), false),
    'homework', coalesce((select p.homework from p where p.homework is not null order by p.rk desc limit 1), false)
  ) end
$b$;
revoke execute on function public.portal_feature_flags(uuid, uuid) from public, anon, authenticated;
grant execute on function public.portal_feature_flags(uuid, uuid) to service_role;

-- الخادم فقط: حساب جلسة صالحة (رقمها، غير موقوف، معلمه غير معطَّل) أو null
create or replace function public.portal_session_account(p_account uuid, p_sv integer)
returns public.student_portal_accounts language sql stable security definer set search_path = '' as $b$
  select a.* from public.student_portal_accounts a
  where a.id = p_account and a.session_version = p_sv and not a.disabled
    and not coalesce((select p.disabled from public.profiles p where p.id = a.teacher_id), false)
$b$;
revoke execute on function public.portal_session_account(uuid, integer) from public, anon, authenticated;
grant execute on function public.portal_session_account(uuid, integer) to service_role;

-- الخادم فقط: صندوق الطالب — إذنه وآخر 50 رسالة بينه وبين معلمه، ويعلّم رسائل المعلم مقروءة.
create or replace function public.portal_student_inbox(p_account uuid, p_sv integer)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare a public.student_portal_accounts; v_msgs jsonb; v_ids uuid[]; v_flags jsonb; v_fu jsonb := '[]'::jsonb; v_self jsonb;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('sender', m.sender, 'body', m.body, 'at', m.created_at) order by m.created_at), '[]'::jsonb),
    array_agg(m.id) filter (where m.sender = 'teacher' and m.read_at is null)
    into v_msgs, v_ids
  from (select x.id, x.sender, x.body, x.created_at, x.read_at from public.student_portal_messages x
        where x.teacher_id = a.teacher_id and x.student_id = a.student_id order by x.created_at desc limit 50) m;
  -- «قرأها» لما عُرض عليه فعلًا فقط (لا لرد وصل بعد القراءة)
  if v_ids is not null then
    update public.student_portal_messages x set read_at = now()
      where x.id = any(v_ids) and x.teacher_id = a.teacher_id and x.student_id = a.student_id;
  end if;
  v_flags := public.portal_feature_flags(a.teacher_id, a.student_id);
  -- اتفاق المتابعة (المرحلة 2-ب): متابعاته الفردية المفتوحة، إن سمح المعلم. نص السبب (reason_text) ملاحظة المعلم
  -- الخاصة فلا يُرسل؛ الطالب يرى عنوانًا عامًا من نوعها، كشاشة الاتفاق وجهًا لوجه.
  if coalesce((v_flags->>'followup')::boolean, false) then
    select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'reason_type', f.reason_type,
        'focus', f.baseline->>'focus', 'review_date', f.review_date, 'agreement', f.agreement) order by f.created_at), '[]'::jsonb)
      into v_fu
      from public.classroom_followups f
      where f.teacher_id = a.teacher_id and f.student_id = a.student_id and f.status = 'open' and f.group_id is null;
  end if;
  -- التقييم الذاتي (المرحلة 2-ب): تقييم هذا الأسبوع إن وُجد، ليعدّله
  if coalesce((v_flags->>'self_assess')::boolean, false) then
    select jsonb_build_object('answers', x.answers, 'note', x.note, 'at', x.updated_at) into v_self
      from public.student_portal_self_assessments x
      where x.teacher_id = a.teacher_id and x.student_id = a.student_id
        and x.week_start = (now() at time zone 'Asia/Riyadh')::date - extract(dow from (now() at time zone 'Asia/Riyadh'))::integer;
  end if;
  return jsonb_build_object('status', 'ok', 'features', v_flags, 'messages', v_msgs, 'followups', v_fu, 'self', v_self);
end $b$;
revoke execute on function public.portal_student_inbox(uuid, integer) from public, anon, authenticated;
grant execute on function public.portal_student_inbox(uuid, integer) to service_role;

-- الخادم فقط: رسالة من الطالب. بجلسته وإذن «الرسائل»، حتى 2000 حرف، و5 رسائل كل 10 دقائق و20 في اليوم.
-- قفل صف الحساب يرتّب الإرسالات المتزامنة فلا يتجاوز الحدَّ طلبان معًا.
create or replace function public.portal_send_message(p_account uuid, p_sv integer, p_body text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare a public.student_portal_accounts; v_body text; v_day integer; v_recent integer;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  perform 1 from public.student_portal_accounts x where x.id = a.id for update;
  -- أسطر موحّدة، وبلا محارف اتجاه خفية (تقلب ترتيب النص المعروض فتُوهم بغير ما كُتب)
  v_body := btrim(regexp_replace(replace(coalesce(p_body, ''), chr(13), ''),
    '[' || chr(8234) || '-' || chr(8238) || chr(8294) || '-' || chr(8297) || chr(8203) || '-' || chr(8207) || ']', '', 'g'));
  if char_length(v_body) < 1 or char_length(v_body) > 2000 then return jsonb_build_object('status', 'bad'); end if;
  if not coalesce((public.portal_feature_flags(a.teacher_id, a.student_id)->>'messages')::boolean, false) then
    return jsonb_build_object('status', 'off');
  end if;
  select count(*) filter (where x.created_at > now() - interval '1 day'), count(*) filter (where x.created_at > now() - interval '10 minutes')
    into v_day, v_recent
    from public.student_portal_messages x
    where x.teacher_id = a.teacher_id and x.student_id = a.student_id and x.sender = 'student' and x.created_at > now() - interval '1 day';
  -- نقرة «إرسال» مزدوجة: النص نفسه خلال دقيقة لا يُكرَّر
  if exists (select 1 from public.student_portal_messages x where x.teacher_id = a.teacher_id and x.student_id = a.student_id
      and x.sender = 'student' and x.body = v_body and x.created_at > now() - interval '1 minute') then
    return jsonb_build_object('status', 'ok');
  end if;
  if v_day >= 20 or v_recent >= 5 then return jsonb_build_object('status', 'limit'); end if;
  insert into public.student_portal_messages (teacher_id, student_id, sender, body) values (a.teacher_id, a.student_id, 'student', v_body);
  return jsonb_build_object('status', 'ok');
end $b$;
revoke execute on function public.portal_send_message(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.portal_send_message(uuid, integer, text) to service_role;

-- الخادم فقط: الطالب يتفق على متابعته المفتوحة من صفحته (FOLLOWUP-AGREEMENT.md، mode='portal').
-- بجلسته وإذن «اتفاق المتابعة»؛ متابعته الفردية المفتوحة وحدها؛ ولا يكتب فوق اتفاق «اتفقنا» قائم (وجهًا لوجه أو سابق).
-- نص الخيارين يتحقق منه api/m.js من مكتبة app-48 نفسها (مرآة باختبار)؛ هنا الشكل والطول فقط.
create or replace function public.portal_followup_agree(p_account uuid, p_sv integer, p_followup uuid, p_status text, p_commitment text, p_support text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare a public.student_portal_accounts; f public.classroom_followups;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  if not coalesce((public.portal_feature_flags(a.teacher_id, a.student_id)->>'followup')::boolean, false) then
    return jsonb_build_object('status', 'off');
  end if;
  if p_status is null or p_status not in ('agreed', 'wants_talk')
     or char_length(coalesce(p_commitment, '')) > 200 or char_length(coalesce(p_support, '')) > 200
     or (p_status = 'agreed' and (coalesce(p_commitment, '') = '' or coalesce(p_support, '') = '')) then
    return jsonb_build_object('status', 'bad');
  end if;
  select * into f from public.classroom_followups x
    where x.id = p_followup and x.teacher_id = a.teacher_id and x.student_id = a.student_id and x.status = 'open' and x.group_id is null
    for update;
  if f.id is null then return jsonb_build_object('status', 'closed'); end if;
  if f.agreement is not null and f.agreement->>'status' = 'agreed' then return jsonb_build_object('status', 'done'); end if;
  update public.classroom_followups x set agreement = jsonb_build_object('v', 1, 'mode', 'portal', 'status', p_status,
      -- «أريد أن أتحدث أولًا» بلا اختيار لا يمحو ما مال إليه سابقًا (وجهًا لوجه أو من الصفحة)
      'commitment', coalesce(nullif(p_commitment, ''), case when p_status = 'wants_talk' then f.agreement->>'commitment' end),
      'support', coalesce(nullif(p_support, ''), case when p_status = 'wants_talk' then f.agreement->>'support' end), 'agreed_on', to_char(now() at time zone 'Asia/Riyadh', 'YYYY-MM-DD'))
    where x.id = f.id and x.teacher_id = a.teacher_id;
  return jsonb_build_object('status', 'ok');
end $b$;
revoke execute on function public.portal_followup_agree(uuid, integer, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.portal_followup_agree(uuid, integer, uuid, text, text, text) to service_role;

-- ============ صفحة الطالب — المرحلة 2-ب: التقييم الذاتي (STUDENT-PORTAL.md §5) ============
-- تقييم واحد لكل طالب في كل أسبوع (يبدأ الأحد بتوقيت الرياض)، يعدّله الطالب خلال أسبوعه. جزءان: التزامه وفهمه للمادة،
-- كل بند من 1 إلى 4، وملاحظة اختيارية قصيرة. يكتبه الطالب فقط عبر portal_self_assess (خادم فقط)؛ المعلم يقرأ فقط.
-- البنود ثابتة هنا وفي api/m.js وapp-60 (SA_ITEMS؛ اختبار يقارن).
create table if not exists public.student_portal_self_assessments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id uuid not null,
  week_start date not null,
  answers jsonb not null check (jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 600),
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (teacher_id, student_id, week_start),
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists student_portal_self_assessments_student_idx on public.student_portal_self_assessments(student_id);
alter table public.student_portal_self_assessments enable row level security;
drop policy if exists "self assess: owner read" on public.student_portal_self_assessments;
create policy "self assess: owner read" on public.student_portal_self_assessments for select using (auth.uid() = teacher_id);
revoke all on public.student_portal_self_assessments from anon, authenticated;
grant select on public.student_portal_self_assessments to authenticated;

-- شاهد الحذف (كالرسائل): الاسترجاع من السلة لا يقبل تقييمًا إلا كما حُذف حرفيًا — لا يُكتب باسم الطالب ما لم يقله
create or replace function public.portal_self_digest(p_student uuid, p_week date, p_answers jsonb, p_note text, p_at timestamptz)
returns text language sql immutable set search_path = '' as $b$
  select public.portal_message_digest(p_student, 'self:' || coalesce(p_week::text, ''), coalesce(p_answers::text, '') || '|' || coalesce(p_note, ''), p_at)
$b$;
revoke execute on function public.portal_self_digest(uuid, date, jsonb, text, timestamptz) from public, anon, authenticated;

create or replace function public.portal_self_tombstone() returns trigger
language plpgsql security definer set search_path = '' as $b$
begin
  insert into public.student_portal_message_tombstones (id, teacher_id, digest)
    values (old.id, old.teacher_id, public.portal_self_digest(old.student_id, old.week_start, old.answers, old.note, old.updated_at))
    on conflict (id) do update set teacher_id = excluded.teacher_id, digest = excluded.digest, deleted_at = now();
  return old;
end $b$;
revoke execute on function public.portal_self_tombstone() from public, anon, authenticated;
drop trigger if exists trg_portal_self_tombstone on public.student_portal_self_assessments;
create trigger trg_portal_self_tombstone before delete on public.student_portal_self_assessments for each row execute function public.portal_self_tombstone();

-- الخادم فقط: الطالب يقيّم نفسه لهذا الأسبوع (إنشاء أو تعديل). بجلسته وإذن «التقييم الذاتي»، والبنود كلها 1..4 بلا زيادة.
create or replace function public.portal_self_assess(p_account uuid, p_sv integer, p_answers jsonb, p_note text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare a public.student_portal_accounts; v_keys text[] := array['c_attend','c_hw','c_part','c_rules','u_lessons','u_alone','u_test'];
  v_k text; v_v jsonb; v_clean jsonb := '{}'::jsonb; v_note text; v_week date;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  if not coalesce((public.portal_feature_flags(a.teacher_id, a.student_id)->>'self_assess')::boolean, false) then
    return jsonb_build_object('status', 'off');
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then return jsonb_build_object('status', 'bad'); end if;
  if exists (select 1 from jsonb_object_keys(p_answers) k where not (k = any(v_keys))) then return jsonb_build_object('status', 'bad'); end if;
  foreach v_k in array v_keys loop
    v_v := p_answers->v_k;
    if v_v is null or jsonb_typeof(v_v) <> 'number' or (v_v::text) not in ('1', '2', '3', '4') then
      return jsonb_build_object('status', 'bad');
    end if;
    v_clean := v_clean || jsonb_build_object(v_k, (v_v::text)::integer);
  end loop;
  v_note := nullif(btrim(regexp_replace(replace(coalesce(p_note, ''), chr(13), ''),
    '[' || chr(8234) || '-' || chr(8238) || chr(8294) || '-' || chr(8297) || chr(8203) || '-' || chr(8207) || ']', '', 'g')), '');
  if char_length(coalesce(v_note, '')) > 300 then return jsonb_build_object('status', 'bad'); end if;
  v_week := (now() at time zone 'Asia/Riyadh')::date - extract(dow from (now() at time zone 'Asia/Riyadh'))::integer;
  insert into public.student_portal_self_assessments (teacher_id, student_id, week_start, answers, note)
    values (a.teacher_id, a.student_id, v_week, v_clean, v_note)
    on conflict (teacher_id, student_id, week_start) do update set answers = excluded.answers, note = excluded.note, updated_at = now();
  return jsonb_build_object('status', 'ok');
end $b$;
revoke execute on function public.portal_self_assess(uuid, integer, jsonb, text) from public, anon, authenticated;
grant execute on function public.portal_self_assess(uuid, integer, jsonb, text) to service_role;

-- ============ صفحة الطالب — المرحلة 2-ج: الواجبات (STUDENT-PORTAL.md §5) ============
-- الواجبات نفسها هي واجبات المعلم في شاهد (classroom_homework لشعبة الطالب)؛ الطالب يرى ما موعده من 14 يومًا مضت فصاعدًا،
-- ويرفع حتى 3 ملفات (صورة أو PDF، حتى 4MB) لكل واجب. الرفع عبر الخادم وحده (api/m.js بمفتاح الخدمة) إلى حاوية خاصة.
-- المعلم يقرأ ويراجع (مقبول / أُعيد مع ملاحظة) ولا يُنشئ ملفًا باسم الطالب. الرفع لا يغيّر كشف الواجبات بنفسه.
create table if not exists public.student_portal_homework_files (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id uuid not null,
  homework_id uuid not null,
  object_path text not null unique,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes integer not null check (size_bytes between 1 and 4194304),
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  review_status text not null default 'pending' check (review_status in ('pending', 'accepted', 'returned')),
  feedback text check (feedback is null or char_length(feedback) <= 1000),
  reviewed_at timestamptz,
  -- المسار داخل مجلد المعلم ثم الطالب نفسيهما: لا يشير صف (ولو مسترجعًا من السلة) لملف غيره
  check (object_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp|pdf)$'
    and split_part(object_path, '/', 1) = teacher_id::text and split_part(object_path, '/', 2) = student_id::text),
  foreign key (homework_id, teacher_id) references public.classroom_homework(id, teacher_id) on update cascade on delete cascade,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade
);
create index if not exists student_portal_homework_files_hw_idx on public.student_portal_homework_files(teacher_id, homework_id, student_id);
create index if not exists student_portal_homework_files_student_idx on public.student_portal_homework_files(student_id);
create index if not exists student_portal_homework_files_pending_idx on public.student_portal_homework_files(teacher_id) where review_status = 'pending';
alter table public.student_portal_homework_files enable row level security;
drop policy if exists "hw files: owner read" on public.student_portal_homework_files;
create policy "hw files: owner read" on public.student_portal_homework_files for select using (auth.uid() = teacher_id);
drop policy if exists "hw files: owner review" on public.student_portal_homework_files;
create policy "hw files: owner review" on public.student_portal_homework_files for update using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
revoke all on public.student_portal_homework_files from anon, authenticated;
grant select on public.student_portal_homework_files to authenticated;
grant update (review_status, feedback, reviewed_at) on public.student_portal_homework_files to authenticated;

-- ملفات يُنتظر مسحها من التخزين: حذف الصف (حذف الطالب أو الواجب) يضع مساره هنا، ويمسحه الخادم بعد 31 يومًا
-- (بعد انتهاء مدة السلة)؛ واسترجاع الصف من السلة يرفعه من هنا. لا سياسة: لا يقرؤه إلا الخادم ودوال security definer.
create table if not exists public.student_portal_homework_orphans (
  object_path text primary key,
  teacher_id uuid not null,
  deleted_at timestamptz not null default now()
);
alter table public.student_portal_homework_orphans enable row level security;
revoke all on public.student_portal_homework_orphans from anon, authenticated;

create or replace function public.portal_hw_digest(p_student uuid, p_homework uuid, p_path text, p_note text, p_at timestamptz)
returns text language sql immutable set search_path = '' as $b$
  select public.portal_message_digest(p_student, 'hw:' || coalesce(p_homework::text, '') || ':' || coalesce(p_path, ''), coalesce(p_note, ''), p_at)
$b$;
revoke execute on function public.portal_hw_digest(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;

create or replace function public.portal_hw_file_deleted() returns trigger
language plpgsql security definer set search_path = '' as $b$
begin
  insert into public.student_portal_message_tombstones (id, teacher_id, digest)
    values (old.id, old.teacher_id, public.portal_hw_digest(old.student_id, old.homework_id, old.object_path, old.note, old.created_at))
    on conflict (id) do update set teacher_id = excluded.teacher_id, digest = excluded.digest, deleted_at = now();
  insert into public.student_portal_homework_orphans (object_path, teacher_id) values (old.object_path, old.teacher_id)
    on conflict (object_path) do update set deleted_at = now();
  return old;
end $b$;
revoke execute on function public.portal_hw_file_deleted() from public, anon, authenticated;
drop trigger if exists trg_portal_hw_file_deleted on public.student_portal_homework_files;
create trigger trg_portal_hw_file_deleted before delete on public.student_portal_homework_files for each row execute function public.portal_hw_file_deleted();

-- الخادم فقط: الواجبات التي يراها الطالب ورفعه لكل منها (للصفحة وللتحقق قبل الرفع)
create or replace function public.portal_student_homework(p_account uuid, p_sv integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $b$
declare a public.student_portal_accounts; v_sec uuid; v_today date := (now() at time zone 'Asia/Riyadh')::date; v_list jsonb;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  if not coalesce((public.portal_feature_flags(a.teacher_id, a.student_id)->>'homework')::boolean, false) then
    return jsonb_build_object('status', 'ok', 'allowed', false, 'homework', '[]'::jsonb);
  end if;
  select s.section_id into v_sec from public.classroom_students s where s.id = a.student_id and s.teacher_id = a.teacher_id;
  select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'title', h.title, 'due', h.due_date,
      'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'mime', f.mime, 'at', f.created_at, 'note', f.note,
          'review', f.review_status, 'feedback', f.feedback) order by f.created_at)
        from public.student_portal_homework_files f
        where f.teacher_id = a.teacher_id and f.student_id = a.student_id and f.homework_id = h.id), '[]'::jsonb))
      order by h.due_date, h.created_at), '[]'::jsonb) into v_list
    from public.classroom_homework h
    where h.teacher_id = a.teacher_id and h.section_id = v_sec and h.due_date >= v_today - 14;
  return jsonb_build_object('status', 'ok', 'allowed', true, 'homework', v_list);
end $b$;
revoke execute on function public.portal_student_homework(uuid, integer) from public, anon, authenticated;
grant execute on function public.portal_student_homework(uuid, integer) to service_role;

-- داخلي (بلا صلاحية لأحد): هل يحق لهذا الحساب رفع ملف لهذا الواجب الآن؟ ok | off | bad | closed | limit
-- الحد: 3 ملفات لكل واجب (لا يُحسب ما أعاده المعلم للتصحيح)، و15 ملفًا في اليوم.
create or replace function public.portal_homework_check(a public.student_portal_accounts, p_homework uuid, p_mime text, p_size integer)
returns text language plpgsql stable security definer set search_path = '' as $b$
begin
  if not coalesce((public.portal_feature_flags(a.teacher_id, a.student_id)->>'homework')::boolean, false) then return 'off'; end if;
  if p_mime is null or p_mime not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') or p_size is null or p_size < 1 or p_size > 4194304 then return 'bad'; end if;
  if not exists (select 1 from public.classroom_homework h join public.classroom_students s on s.id = a.student_id and s.teacher_id = a.teacher_id
      where h.id = p_homework and h.teacher_id = a.teacher_id and h.section_id = s.section_id
        and h.due_date >= (now() at time zone 'Asia/Riyadh')::date - 14) then
    return 'closed';
  end if;
  if (select count(*) from public.student_portal_homework_files f where f.teacher_id = a.teacher_id and f.student_id = a.student_id and f.homework_id = p_homework and f.review_status <> 'returned') >= 3
     or (select count(*) from public.student_portal_homework_files f where f.teacher_id = a.teacher_id and f.student_id = a.student_id and f.created_at > now() - interval '1 day') >= 15 then
    return 'limit';
  end if;
  return 'ok';
end $b$;
revoke execute on function public.portal_homework_check(public.student_portal_accounts, uuid, text, integer) from public, anon, authenticated;

-- الخادم فقط: قبل الرفع — يعيد مسار الملف (مجلد المعلم/الطالب/معرّف جديد) ويسجّله «معلّقًا» في قائمة المسح:
-- لو انقطع الطلب بين الرفع والتسجيل لا يبقى ملف بلا أثر (يُمسح بعد مدته)؛ والتسجيل (attach) يرفعه من القائمة.
create or replace function public.portal_homework_begin(p_account uuid, p_sv integer, p_homework uuid, p_mime text, p_size integer)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare a public.student_portal_accounts; v_st text; v_path text;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  v_st := public.portal_homework_check(a, p_homework, p_mime, p_size);
  if v_st <> 'ok' then return jsonb_build_object('status', v_st); end if;
  v_path := a.teacher_id::text || '/' || a.student_id::text || '/' || gen_random_uuid()::text || '.'
    || case p_mime when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' else 'pdf' end;
  insert into public.student_portal_homework_orphans (object_path, teacher_id) values (v_path, a.teacher_id) on conflict (object_path) do nothing;
  return jsonb_build_object('status', 'ok', 'path', v_path);
end $b$;
revoke execute on function public.portal_homework_begin(uuid, integer, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.portal_homework_begin(uuid, integer, uuid, text, integer) to service_role;

-- الخادم فقط: بعد رفع الملف — يسجّله بنفس الفحوص (بقفل صف الحساب كي لا يتجاوز طلبان معًا الحد). غير ok = يمسح الخادم الملف.
create or replace function public.portal_homework_attach(p_account uuid, p_sv integer, p_homework uuid, p_path text, p_mime text, p_size integer, p_note text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare a public.student_portal_accounts; v_st text; v_note text;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  perform 1 from public.student_portal_accounts x where x.id = a.id for update;
  v_st := public.portal_homework_check(a, p_homework, p_mime, p_size);
  if v_st <> 'ok' then return jsonb_build_object('status', v_st); end if;
  if p_path is null or split_part(p_path, '/', 1) <> a.teacher_id::text or split_part(p_path, '/', 2) <> a.student_id::text
     or p_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp|pdf)$'
     or not exists (select 1 from public.student_portal_homework_orphans o where o.object_path = p_path and o.teacher_id = a.teacher_id) then
    return jsonb_build_object('status', 'bad');
  end if;
  v_note := nullif(btrim(regexp_replace(replace(coalesce(p_note, ''), chr(13), ''),
    '[' || chr(8234) || '-' || chr(8238) || chr(8294) || '-' || chr(8297) || chr(8203) || '-' || chr(8207) || ']', '', 'g')), '');
  if char_length(coalesce(v_note, '')) > 300 then return jsonb_build_object('status', 'bad'); end if;
  insert into public.student_portal_homework_files (teacher_id, student_id, homework_id, object_path, mime, size_bytes, note)
    values (a.teacher_id, a.student_id, p_homework, p_path, p_mime, p_size, v_note);
  delete from public.student_portal_homework_orphans o where o.object_path = p_path;
  return jsonb_build_object('status', 'ok');
end $b$;
revoke execute on function public.portal_homework_attach(uuid, integer, uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.portal_homework_attach(uuid, integer, uuid, text, text, integer, text) to service_role;

-- الخادم فقط: مسارات يُمسح ملفها الآن (مضى عليها 31 يومًا ولم تُسترجع) — يمسحها الخادم من التخزين ثم يؤكد بـportal_homework_orphans_done
create or replace function public.portal_homework_orphans_due(p_limit integer)
returns text[] language sql stable security definer set search_path = '' as $b$
  select coalesce(array_agg(o.object_path), '{}'::text[]) from (select x.object_path from public.student_portal_homework_orphans x
    where x.deleted_at < now() - interval '31 days'
      and not exists (select 1 from public.student_portal_homework_files f where f.object_path = x.object_path)
    order by x.deleted_at limit least(greatest(coalesce(p_limit, 20), 1), 100)) o
$b$;
revoke execute on function public.portal_homework_orphans_due(integer) from public, anon, authenticated;
grant execute on function public.portal_homework_orphans_due(integer) to service_role;
create or replace function public.portal_homework_orphans_done(p_paths text[])
returns void language sql volatile security definer set search_path = '' as $b$
  delete from public.student_portal_homework_orphans x where x.object_path = any(p_paths)
    and not exists (select 1 from public.student_portal_homework_files f where f.object_path = x.object_path)
$b$;
revoke execute on function public.portal_homework_orphans_done(text[]) from public, anon, authenticated;
grant execute on function public.portal_homework_orphans_done(text[]) to service_role;

-- حاوية خاصة لملفات الواجبات: الرفع والتنزيل عبر الخادم/روابط موقّعة. المعلم يقرأ مجلده فقط (لعرض الملف في شاهد).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('portal-homework', 'portal-homework', false, 4194304, array['image/jpeg','image/png','image/webp','application/pdf']) on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "portal homework: teacher reads own folder" on storage.objects;
create policy "portal homework: teacher reads own folder" on storage.objects for select to authenticated using (bucket_id = 'portal-homework' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ============ صفحة الطالب — المراجعة قبل الاختبار (STUDENT-PORTAL.md §6) ============
-- مراجعة تدريبية لا اختبار: جولات عشوائية من بنك أسئلة، يحفظ الطالب تقدّمه ويكمل لاحقًا، ولا تدخل في أي درجة.
-- بنك الأسئلة في القاعدة وحدها (لا في المستودع: عام). المعلم يقرأ ويفتح/يغلق فقط؛ والطالب يكتب عبر الخادم وحده.
create table if not exists public.student_portal_reviews (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  section_ids uuid[] not null default '{}',
  academic_year text not null,
  semester smallint not null check (semester in (1, 2)), -- فصلها: به تدخل جولاتها تقرير فصلها وحده
  bank jsonb not null check (jsonb_typeof(bank) = 'object' and octet_length(bank::text) <= 400000),
  is_open boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, teacher_id)
);
create index if not exists student_portal_reviews_teacher_idx on public.student_portal_reviews(teacher_id);
alter table public.student_portal_reviews enable row level security;
drop policy if exists "reviews: owner read" on public.student_portal_reviews;
create policy "reviews: owner read" on public.student_portal_reviews for select using (auth.uid() = teacher_id);
drop policy if exists "reviews: owner open" on public.student_portal_reviews;
create policy "reviews: owner open" on public.student_portal_reviews for update using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
revoke all on public.student_portal_reviews from anon, authenticated;
grant select on public.student_portal_reviews to authenticated;
grant update (is_open) on public.student_portal_reviews to authenticated;

-- جولة طالب: أسئلتها نسخة محفوظة معها (تعديل البنك لا يمسّ جولة بدأت). step = عدد الأقسام التي تحقّق منها (0..4)
create table if not exists public.student_portal_review_rounds (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id uuid not null,
  review_id uuid not null,
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and octet_length(questions::text) <= 60000),
  item_ids text[] not null default '{}',
  answers jsonb not null default '[[],[],[],[]]' check (jsonb_typeof(answers) = 'array' and octet_length(answers::text) <= 1000),
  step smallint not null default 0 check (step between 0 and 4),
  self_solved boolean,
  score smallint check (score is null or score between 0 and 100),
  total smallint check (total is null or total between 1 and 100),
  result jsonb check (result is null or octet_length(result::text) <= 6000),
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (student_id, teacher_id) references public.classroom_students(id, teacher_id) on update cascade on delete cascade,
  foreign key (review_id, teacher_id) references public.student_portal_reviews(id, teacher_id) on update cascade on delete cascade
);
create unique index if not exists student_portal_review_rounds_open_idx on public.student_portal_review_rounds(student_id, review_id) where finished_at is null;
create index if not exists student_portal_review_rounds_student_idx on public.student_portal_review_rounds(teacher_id, student_id);
create index if not exists student_portal_review_rounds_review_idx on public.student_portal_review_rounds(review_id);
alter table public.student_portal_review_rounds enable row level security;
drop policy if exists "review rounds: owner read" on public.student_portal_review_rounds;
create policy "review rounds: owner read" on public.student_portal_review_rounds for select using (auth.uid() = teacher_id);
revoke all on public.student_portal_review_rounds from anon, authenticated;
grant select on public.student_portal_review_rounds to authenticated;

-- شاهد الحذف (كالرسائل): الاسترجاع من السلة لا يقبل جولة إلا كما حُذفت — لا تُكتب نتيجة باسم الطالب لم يحققها
create or replace function public.portal_review_digest(p_student uuid, p_review uuid, p_questions jsonb, p_answers jsonb, p_step integer, p_self boolean, p_score integer, p_total integer, p_result jsonb, p_at timestamptz)
returns text language sql immutable set search_path = '' as $b$
  select public.portal_message_digest(p_student, 'review:' || coalesce(p_review::text, ''), concat_ws('|', coalesce(p_questions::text, ''), coalesce(p_answers::text, ''),
    coalesce(p_step::text, ''), coalesce(p_self::text, ''), coalesce(p_score::text, ''), coalesce(p_total::text, ''), coalesce(p_result::text, '')), p_at)
$b$;
revoke execute on function public.portal_review_digest(uuid, uuid, jsonb, jsonb, integer, boolean, integer, integer, jsonb, timestamptz) from public, anon, authenticated;

create or replace function public.portal_review_tombstone() returns trigger
language plpgsql security definer set search_path = '' as $b$
begin
  insert into public.student_portal_message_tombstones (id, teacher_id, digest)
    values (old.id, old.teacher_id, public.portal_review_digest(old.student_id, old.review_id, old.questions, old.answers, old.step, old.self_solved, old.score, old.total, old.result, old.started_at))
    on conflict (id) do update set teacher_id = excluded.teacher_id, digest = excluded.digest, deleted_at = now();
  return old;
end $b$;
revoke execute on function public.portal_review_tombstone() from public, anon, authenticated;
drop trigger if exists trg_portal_review_tombstone on public.student_portal_review_rounds;
create trigger trg_portal_review_tombstone before delete on public.student_portal_review_rounds for each row execute function public.portal_review_tombstone();

-- الخادم فقط: المراجعة المفتوحة لشعبة صاحب الجلسة (الأحدث)، أو null
create or replace function public.portal_review_for(p_teacher uuid, p_student uuid)
returns uuid language sql stable security definer set search_path = '' as $b$
  select r.id from public.student_portal_reviews r
  join public.classroom_students s on s.id = p_student and s.teacher_id = p_teacher
  where r.teacher_id = p_teacher and r.is_open and s.section_id = any(r.section_ids)
  order by r.created_at desc limit 1
$b$;
revoke execute on function public.portal_review_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.portal_review_for(uuid, uuid) to service_role;

-- الخادم فقط: حال الطالب في المراجعة — جولته المفتوحة ونتائجه السابقة. p_bank: مع البنك وما رآه (لبدء جولة)
create or replace function public.portal_review_state(p_account uuid, p_sv integer, p_bank boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $b$
declare a public.student_portal_accounts; v_id uuid; v_out jsonb;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  v_id := public.portal_review_for(a.teacher_id, a.student_id);
  if v_id is null then return jsonb_build_object('status', 'off'); end if;
  select jsonb_build_object('status', 'ok', 'id', r.id, 'title', r.title) into v_out from public.student_portal_reviews r where r.id = v_id;
  v_out := v_out || jsonb_build_object(
    'round', (select jsonb_build_object('id', x.id, 'step', x.step, 'questions', x.questions, 'answers', x.answers)
      from public.student_portal_review_rounds x where x.teacher_id = a.teacher_id and x.student_id = a.student_id and x.review_id = v_id and x.finished_at is null),
    'count', (select count(*) from public.student_portal_review_rounds x where x.teacher_id = a.teacher_id and x.student_id = a.student_id and x.review_id = v_id and x.finished_at is not null),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'score', h.score, 'total', h.total, 'self', h.self_solved, 'result', h.result, 'at', h.finished_at) order by h.finished_at desc), '[]'::jsonb)
      from (select * from public.student_portal_review_rounds x where x.teacher_id = a.teacher_id and x.student_id = a.student_id and x.review_id = v_id and x.finished_at is not null
            order by x.finished_at desc limit 10) h));
  if p_bank then
    v_out := v_out || jsonb_build_object('bank', (select r.bank from public.student_portal_reviews r where r.id = v_id),
      'seen', (select coalesce(jsonb_agg(i), '[]'::jsonb) from public.student_portal_review_rounds x, unnest(x.item_ids) i
        where x.teacher_id = a.teacher_id and x.student_id = a.student_id and x.review_id = v_id));
  end if;
  return v_out;
end $b$;
revoke execute on function public.portal_review_state(uuid, integer, boolean) from public, anon, authenticated;
grant execute on function public.portal_review_state(uuid, integer, boolean) to service_role;

-- الخادم فقط: بدء جولة. جولة مفتوحة سابقة تبقى هي (نقرة مزدوجة أو جهازان = جولة واحدة)، و15 جولة في اليوم على الأكثر
create or replace function public.portal_review_start(p_account uuid, p_sv integer, p_review uuid, p_questions jsonb, p_ids text[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare a public.student_portal_accounts;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  perform 1 from public.student_portal_accounts x where x.id = a.id for update;
  if p_review is distinct from public.portal_review_for(a.teacher_id, a.student_id) then return jsonb_build_object('status', 'off'); end if;
  if exists (select 1 from public.student_portal_review_rounds x where x.teacher_id = a.teacher_id and x.student_id = a.student_id and x.review_id = p_review and x.finished_at is null) then
    return jsonb_build_object('status', 'ok');
  end if;
  if (select count(*) from public.student_portal_review_rounds x where x.teacher_id = a.teacher_id and x.student_id = a.student_id and x.started_at > now() - interval '1 day') >= 15 then
    return jsonb_build_object('status', 'limit');
  end if;
  if p_questions is null or jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) <> 4 then return jsonb_build_object('status', 'bad'); end if;
  insert into public.student_portal_review_rounds (teacher_id, student_id, review_id, questions, item_ids)
    values (a.teacher_id, a.student_id, p_review, p_questions, coalesce(p_ids, '{}'));
  return jsonb_build_object('status', 'ok');
end $b$;
revoke execute on function public.portal_review_start(uuid, integer, uuid, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.portal_review_start(uuid, integer, uuid, jsonb, text[]) to service_role;

-- الخادم فقط: حفظ إجابات القسم الحالي (p_check: تحقّق منها فيُقفل القسم وينتقل). قسم تحقّق منه لا يُعدَّل بعدها:
-- حفظ تلقائي متأخر أو تبويب قديم يعود 'stale' ولا يكتب
create or replace function public.portal_review_save(p_account uuid, p_sv integer, p_round uuid, p_step integer, p_answers jsonb, p_check boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare a public.student_portal_accounts; r public.student_portal_review_rounds; v_n integer;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  select * into r from public.student_portal_review_rounds x where x.id = p_round and x.teacher_id = a.teacher_id and x.student_id = a.student_id for update;
  if r.id is null then return jsonb_build_object('status', 'bad'); end if;
  if r.review_id is distinct from public.portal_review_for(a.teacher_id, a.student_id) then return jsonb_build_object('status', 'off'); end if;
  if r.finished_at is not null or p_step is null or r.step <> p_step or p_step > 3 then return jsonb_build_object('status', 'stale'); end if;
  v_n := jsonb_array_length(r.questions->p_step->'q');
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) <> v_n
     or exists (select 1 from jsonb_array_elements(p_answers) e where not (jsonb_typeof(e) = 'null' or (jsonb_typeof(e) = 'number' and e::text ~ '^[0-9]{1,2}$'))) then
    return jsonb_build_object('status', 'bad');
  end if;
  if coalesce(p_check, false) and p_answers @> '[null]'::jsonb then return jsonb_build_object('status', 'missing'); end if;
  -- حفظ جزئي: الفارغ لا يمحو إجابة محفوظة (القسم نفسه مفتوح في جهاز أو تبويب آخر)
  if not coalesce(p_check, false) then
    select jsonb_agg(case when jsonb_typeof(e.v) = 'null' then coalesce(r.answers->p_step->(e.n::int - 1), 'null'::jsonb) else e.v end order by e.n)
      into p_answers from jsonb_array_elements(p_answers) with ordinality e(v, n);
  end if;
  update public.student_portal_review_rounds x set answers = jsonb_set(r.answers, array[p_step::text], p_answers), updated_at = now(),
      step = case when coalesce(p_check, false) then r.step + 1 else r.step end
    where x.id = r.id;
  return jsonb_build_object('status', 'ok');
end $b$;
revoke execute on function public.portal_review_save(uuid, integer, uuid, integer, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.portal_review_save(uuid, integer, uuid, integer, jsonb, boolean) to service_role;

-- الخادم فقط: إنهاء جولة تحقّق الطالب من أقسامها الأربعة. الإعادة لا تغيّر نتيجة ولا جوابه «حللت بنفسي»
create or replace function public.portal_review_finish(p_account uuid, p_sv integer, p_round uuid, p_self boolean, p_score integer, p_total integer, p_result jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare a public.student_portal_accounts; r public.student_portal_review_rounds;
begin
  a := public.portal_session_account(p_account, p_sv);
  if a.id is null then return jsonb_build_object('status', 'gone'); end if;
  select * into r from public.student_portal_review_rounds x where x.id = p_round and x.teacher_id = a.teacher_id and x.student_id = a.student_id for update;
  if r.id is null or p_self is null or p_score is null or p_total is null or p_score < 0 or p_score > p_total then return jsonb_build_object('status', 'bad'); end if;
  if r.finished_at is not null then return jsonb_build_object('status', 'ok'); end if;
  if r.review_id is distinct from public.portal_review_for(a.teacher_id, a.student_id) then return jsonb_build_object('status', 'off'); end if;
  if r.step <> 4 then return jsonb_build_object('status', 'stale'); end if;
  update public.student_portal_review_rounds x set self_solved = p_self, score = p_score, total = p_total, result = p_result, finished_at = now(), updated_at = now() where x.id = r.id;
  return jsonb_build_object('status', 'ok');
end $b$;
revoke execute on function public.portal_review_finish(uuid, integer, uuid, boolean, integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.portal_review_finish(uuid, integer, uuid, boolean, integer, integer, jsonb) to service_role;

-- ============ المراجعة برابط مفتوح لفصول أخرى (STUDENT-PORTAL.md §6، قرار المالك 2026-12-24: «أعداد بلا أسماء») ============
-- رابط /v/<رمز> لطلاب ليسوا في شاهد: بلا حساب ولا اسم. الطالب يختار فصله من قائمة المعلم، والجهاز يُعرف برقم عشوائي في كوكي.
-- لا يصل هذا الرابط لأي بيانات طلاب: دواله لا تقرأ إلا المراجعة نفسها وجولات الرابط، وبمفتاح الخادم وحده.
create table if not exists public.review_links (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  review_id uuid not null unique,
  code text not null unique check (code ~ '^[a-z2-9]{14}$'),
  groups text[] not null check (cardinality(groups) between 1 and 12 and array_position(groups, null) is null and octet_length(groups::text) <= 1200),
  is_open boolean not null default true,
  closes_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (id, teacher_id),
  foreign key (review_id, teacher_id) references public.student_portal_reviews(id, teacher_id) on update cascade on delete cascade
);
create index if not exists review_links_teacher_idx on public.review_links(teacher_id);
alter table public.review_links enable row level security;
drop policy if exists "review links: owner read" on public.review_links;
create policy "review links: owner read" on public.review_links for select using (auth.uid() = teacher_id);
drop policy if exists "review links: owner create" on public.review_links;
create policy "review links: owner create" on public.review_links for insert with check (auth.uid() = teacher_id);
drop policy if exists "review links: owner edit" on public.review_links;
create policy "review links: owner edit" on public.review_links for update using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);
revoke all on public.review_links from anon, authenticated;
grant select on public.review_links to authenticated;
grant insert (teacher_id, review_id, code, groups, closes_at) on public.review_links to authenticated;
grant update (groups, is_open, closes_at) on public.review_links to authenticated;

-- جولات الرابط: بلا اسم ولا رقم. المعلم لا يقرأ الجدول مباشرة (رقم الجهاز مفتاح جولته)، بل review_link_stats
create table if not exists public.review_link_rounds (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  link_id uuid not null,
  visitor uuid not null,
  group_name text not null check (char_length(group_name) between 1 and 60),
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and octet_length(questions::text) <= 60000),
  item_ids text[] not null default '{}',
  answers jsonb not null default '[[],[],[],[]]' check (jsonb_typeof(answers) = 'array' and octet_length(answers::text) <= 1000),
  step smallint not null default 0 check (step between 0 and 4),
  self_solved boolean,
  score smallint check (score is null or score between 0 and 100),
  total smallint check (total is null or total between 1 and 100),
  result jsonb check (result is null or octet_length(result::text) <= 6000),
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (link_id, teacher_id) references public.review_links(id, teacher_id) on update cascade on delete cascade
);
create unique index if not exists review_link_rounds_open_idx on public.review_link_rounds(link_id, visitor) where finished_at is null;
create index if not exists review_link_rounds_visitor_idx on public.review_link_rounds(link_id, visitor);
create index if not exists review_link_rounds_started_idx on public.review_link_rounds(link_id, started_at);
create index if not exists review_link_rounds_teacher_idx on public.review_link_rounds(teacher_id);
alter table public.review_link_rounds enable row level security;
revoke all on public.review_link_rounds from anon, authenticated;

-- الخادم فقط: هل الرابط يعمل الآن؟ (مفتوح، لم ينتهِ تاريخه، ومعلمه غير معطَّل)
create or replace function public.review_link_live(l public.review_links)
returns boolean language sql stable security definer set search_path = '' as $b$
  select l.id is not null and l.is_open and l.closes_at > now()
    and not coalesce((select p.disabled from public.profiles p where p.id = l.teacher_id), false)
$b$;
revoke execute on function public.review_link_live(public.review_links) from public, anon, authenticated;
grant execute on function public.review_link_live(public.review_links) to service_role;

-- الخادم فقط: حال الجهاز في الرابط. gone = لا رابط بهذا الرمز، off = مغلق أو انتهى تاريخه. p_visitor فارغ = زيارة أولى
create or replace function public.review_link_state(p_code text, p_visitor uuid, p_bank boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $b$
declare l public.review_links; v_out jsonb;
begin
  select * into l from public.review_links x where x.code = p_code;
  if l.id is null then return jsonb_build_object('status', 'gone'); end if;
  if not public.review_link_live(l) then return jsonb_build_object('status', 'off'); end if;
  select jsonb_build_object('status', 'ok', 'id', r.id, 'title', r.title, 'groups', to_jsonb(l.groups)) into v_out
    from public.student_portal_reviews r where r.id = l.review_id and r.teacher_id = l.teacher_id;
  v_out := v_out || jsonb_build_object(
    'group', (select x.group_name from public.review_link_rounds x where x.link_id = l.id and x.visitor = p_visitor order by x.started_at desc limit 1),
    'round', (select jsonb_build_object('id', x.id, 'step', x.step, 'questions', x.questions, 'answers', x.answers)
      from public.review_link_rounds x where x.link_id = l.id and x.visitor = p_visitor and x.finished_at is null),
    'count', (select count(*) from public.review_link_rounds x where x.link_id = l.id and x.visitor = p_visitor and x.finished_at is not null),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'score', h.score, 'total', h.total, 'self', h.self_solved, 'result', h.result, 'at', h.finished_at) order by h.finished_at desc), '[]'::jsonb)
      from (select * from public.review_link_rounds x where x.link_id = l.id and x.visitor = p_visitor and x.finished_at is not null order by x.finished_at desc limit 10) h));
  if p_bank then
    v_out := v_out || jsonb_build_object('bank', (select r.bank from public.student_portal_reviews r where r.id = l.review_id),
      'seen', (select coalesce(jsonb_agg(i), '[]'::jsonb) from public.review_link_rounds x, unnest(x.item_ids) i where x.link_id = l.id and x.visitor = p_visitor));
  end if;
  return v_out;
end $b$;
revoke execute on function public.review_link_state(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.review_link_state(text, uuid, boolean) to service_role;

-- الخادم فقط: بدء جولة. حدود الاستخدام: 15 جولة في اليوم للجهاز، و1000 للرابط كله، و3000 جولة غير مكتملة فيه (busy). وينظّف المهجور: ما لم يُجب عنه بعد يوم، وما لم يكتمل بعد 30 يومًا
create or replace function public.review_link_start(p_code text, p_visitor uuid, p_group text, p_questions jsonb, p_ids text[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare l public.review_links;
begin
  select * into l from public.review_links x where x.code = p_code;
  if l.id is null then return jsonb_build_object('status', 'gone'); end if;
  if not public.review_link_live(l) then return jsonb_build_object('status', 'off'); end if;
  if p_visitor is null or p_questions is null or jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) <> 4 then return jsonb_build_object('status', 'bad'); end if;
  if p_group is null or not (p_group = any(l.groups)) then return jsonb_build_object('status', 'group'); end if;
  delete from public.review_link_rounds x where x.link_id = l.id and x.finished_at is null
    and (x.updated_at < now() - interval '30 days' or (x.updated_at = x.started_at and x.started_at < now() - interval '1 day'));
  if exists (select 1 from public.review_link_rounds x where x.link_id = l.id and x.visitor = p_visitor and x.finished_at is null) then
    return jsonb_build_object('status', 'ok');
  end if;
  if (select count(*) from public.review_link_rounds x where x.link_id = l.id and x.visitor = p_visitor and x.started_at > now() - interval '1 day') >= 15 then
    return jsonb_build_object('status', 'limit');
  end if;
  if (select count(*) from public.review_link_rounds x where x.link_id = l.id and x.started_at > now() - interval '1 day') >= 1000
    or (select count(*) from public.review_link_rounds x where x.link_id = l.id and x.finished_at is null) >= 3000 then
    return jsonb_build_object('status', 'busy');
  end if;
  insert into public.review_link_rounds (teacher_id, link_id, visitor, group_name, questions, item_ids)
    values (l.teacher_id, l.id, p_visitor, p_group, p_questions, coalesce(p_ids, '{}'))
    on conflict (link_id, visitor) where finished_at is null do nothing; -- نقرة مزدوجة = جولة واحدة
  return jsonb_build_object('status', 'ok');
end $b$;
revoke execute on function public.review_link_start(text, uuid, text, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.review_link_start(text, uuid, text, jsonb, text[]) to service_role;

-- الخادم فقط: حفظ إجابات القسم الحالي — قواعد portal_review_save نفسها (القسم المصحَّح لا يُعدَّل، والفارغ لا يمحو محفوظًا)
create or replace function public.review_link_save(p_code text, p_visitor uuid, p_round uuid, p_step integer, p_answers jsonb, p_check boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare l public.review_links; r public.review_link_rounds; v_n integer;
begin
  select * into l from public.review_links x where x.code = p_code;
  if l.id is null then return jsonb_build_object('status', 'gone'); end if;
  if not public.review_link_live(l) then return jsonb_build_object('status', 'off'); end if;
  select * into r from public.review_link_rounds x where x.id = p_round and x.link_id = l.id and x.visitor = p_visitor for update;
  if r.id is null then return jsonb_build_object('status', 'bad'); end if;
  if r.finished_at is not null or p_step is null or r.step <> p_step or p_step > 3 then return jsonb_build_object('status', 'stale'); end if;
  v_n := jsonb_array_length(r.questions->p_step->'q');
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) <> v_n
     or exists (select 1 from jsonb_array_elements(p_answers) e where not (jsonb_typeof(e) = 'null' or (jsonb_typeof(e) = 'number' and e::text ~ '^[0-9]{1,2}$'))) then
    return jsonb_build_object('status', 'bad');
  end if;
  if coalesce(p_check, false) and p_answers @> '[null]'::jsonb then return jsonb_build_object('status', 'missing'); end if;
  if not coalesce(p_check, false) then
    select jsonb_agg(case when jsonb_typeof(e.v) = 'null' then coalesce(r.answers->p_step->(e.n::int - 1), 'null'::jsonb) else e.v end order by e.n)
      into p_answers from jsonb_array_elements(p_answers) with ordinality e(v, n);
  end if;
  update public.review_link_rounds x set answers = jsonb_set(r.answers, array[p_step::text], p_answers), updated_at = now(),
      step = case when coalesce(p_check, false) then r.step + 1 else r.step end
    where x.id = r.id;
  return jsonb_build_object('status', 'ok');
end $b$;
revoke execute on function public.review_link_save(text, uuid, uuid, integer, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.review_link_save(text, uuid, uuid, integer, jsonb, boolean) to service_role;

-- الخادم فقط: إنهاء جولة. أسئلتها وإجاباتها تُفرَّغ بعد النتيجة (تبقى الأعداد وحدها، ولا تكبر القاعدة)
create or replace function public.review_link_finish(p_code text, p_visitor uuid, p_round uuid, p_self boolean, p_score integer, p_total integer, p_result jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $b$
declare l public.review_links; r public.review_link_rounds;
begin
  select * into l from public.review_links x where x.code = p_code;
  if l.id is null then return jsonb_build_object('status', 'gone'); end if;
  if not public.review_link_live(l) then return jsonb_build_object('status', 'off'); end if;
  select * into r from public.review_link_rounds x where x.id = p_round and x.link_id = l.id and x.visitor = p_visitor for update;
  if r.id is null or p_self is null or p_score is null or p_total is null or p_score < 0 or p_score > p_total then return jsonb_build_object('status', 'bad'); end if;
  if r.finished_at is not null then return jsonb_build_object('status', 'ok'); end if;
  if r.step <> 4 then return jsonb_build_object('status', 'stale'); end if;
  update public.review_link_rounds x set self_solved = p_self, score = p_score, total = p_total, result = p_result, questions = '[]'::jsonb, answers = '[]'::jsonb,
    finished_at = now(), updated_at = now() where x.id = r.id;
  return jsonb_build_object('status', 'ok');
end $b$;
revoke execute on function public.review_link_finish(text, uuid, uuid, boolean, integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.review_link_finish(text, uuid, uuid, boolean, integer, integer, jsonb) to service_role;

-- صاحب الرابط: لكل جهاز (برقم تسلسلي لا برقمه الحقيقي) آخر جولة، وآخر جولة أكملها، وآخر جولة حلّها بنفسه. بلا أسئلة ولا إجابات،
-- ولا وقت: at ترتيب جولات الجهاز فقط (وقت الإنهاء قد يدل على صاحبه)
create or replace function public.review_link_stats(p_link uuid)
returns jsonb language sql stable security definer set search_path = '' as $b$
  select coalesce(jsonb_agg(jsonb_build_object('v', q.v, 'g', q.g, 'step', q.step, 'self', q.self_solved, 'score', q.score, 'total', q.total, 't', q.result->'t', 'at', case when q.finished_at is not null then lpad(q.seq::text, 6, '0') end)), '[]'::jsonb)
  from (select x.*, dense_rank() over (order by md5(x.visitor::text || p_link::text)) as v,
      first_value(x.group_name) over (partition by x.visitor order by x.started_at desc) as g,
      row_number() over (partition by x.visitor order by x.finished_at) as seq,
      row_number() over (partition by x.visitor order by x.started_at desc) as n_any,
      row_number() over (partition by x.visitor, x.finished_at is not null order by x.finished_at desc) as n_done,
      row_number() over (partition by x.visitor, coalesce(x.self_solved, false) order by x.finished_at desc nulls last) as n_self
    from public.review_link_rounds x
    where x.link_id = p_link and x.teacher_id = (select auth.uid())
      and not coalesce((select p.disabled from public.profiles p where p.id = (select auth.uid())), false)) q
  where q.n_any = 1 or (q.finished_at is not null and q.n_done = 1) or (q.self_solved and q.n_self = 1)
$b$;
revoke execute on function public.review_link_stats(uuid) from public, anon;
grant execute on function public.review_link_stats(uuid) to authenticated;

-- ============================================================
-- النسخة الاحتياطية الشاملة للمسؤول (app-07: exportFullBackup)
-- سياسات الجداول تمنع المسؤول من قراءة بيانات المعلمين في أغلب جداول إدارة الصف (خصوصية مقصودة للشاشات)،
-- فكانت «النسخة الشاملة» تحمل بيانات المسؤول وحده في تلك الجداول بصمت. هذه الدوال تقرأ كل الجداول كاملة
-- لغرض النسخ فقط، وللمسؤول وحده (is_admin)، ولا تغيّر صلاحيات أي شاشة.
-- - قائمة بيضاء ثابتة: لا اسم جدول من الطلب يُنفَّذ إلا إن كان فيها. خارجها عمدًا: رموز الموصل (personal_access_tokens)
--   ومحاولات الدخول وروابط التقارير المؤقتة (student_report_shares) — لا قيمة لاستعادتها.
--   ورابط المراجعة المفتوح وجولاته (review_links/review_link_rounds): رابط مؤقت وأعداد بلا أسماء.
-- - روابط الاستبانة تُصدَّر بلا رمز (code = null)، فلا تُحيي النسخةُ المستعادة روابطَ قديمة (SURVEYS.md).
-- - كل نسخة تُسجَّل في audit_log بأعداد الجداول.
-- ============================================================
create or replace function public.admin_backup_tables()
returns text[] language sql immutable set search_path = '' as $fn$
  select array[
    'profiles', 'admins', 'performance_elements', 'audit_log',
    'shawahid', 'performance_goals', 'plan_header', 'self_assessment', 'shahid_drafts', 'tasks',
    'activity_programs', 'program_sections', 'support_messages', 'deleted_items', 'user_app_settings',
    'academic_calendar_weeks', 'academic_calendar_holidays', 'academic_cases',
    'classroom_grade_levels', 'classroom_sections', 'classroom_students', 'classroom_incident_types', 'classroom_incidents',
    'classroom_letter_counters', 'classroom_timetable_slots', 'classroom_lessons', 'classroom_attendance',
    'classroom_positive_notes', 'classroom_private_notes', 'classroom_followups', 'classroom_followup_actions',
    'classroom_attention_dismissals', 'classroom_lesson_skips', 'classroom_custom_tools', 'classroom_grade_columns',
    'classroom_grade_scores', 'classroom_grade_period_scores', 'classroom_tool_marks',
    'classroom_rubric_criteria', 'classroom_rubric_marks', 'classroom_rubric_notes',
    'lesson_plans', 'classroom_homework', 'classroom_homework_status', 'classroom_tasks', 'classroom_task_students',
    'survey_campaigns', 'survey_campaign_sections', 'survey_invites', 'survey_responses',
    'leader_followups', 'leader_templates', 'classroom_improvements', 'classroom_improvement_scores',
    'classroom_grade_extra', 'classroom_grade_extra_moves', 'student_portal_permissions', 'student_portal_messages',
    'student_portal_self_assessments', 'student_portal_homework_files', 'student_portal_reviews', 'student_portal_review_rounds'
  ]::text[]
$fn$;

-- أعداد الصفوف الفعلية لكل جدول (تُقارَن بما جُلب، فيُكشف أي نقص) + تسجيل النسخة في سجل النشاط
create or replace function public.admin_backup_counts()
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_uid uuid := auth.uid(); v_t text; v_n bigint; v_res jsonb := '{}'::jsonb;
begin
  if v_uid is null or not public.is_admin(v_uid) then raise exception 'forbidden'; end if;
  foreach v_t in array public.admin_backup_tables() loop
    if to_regclass(format('public.%I', v_t)) is null then continue; end if; -- جدول غير منشأ بعد: يغيب من الأعداد فيُعلَن ناقصًا
    execute format('select count(*) from public.%I', v_t) into v_n;
    v_res := v_res || jsonb_build_object(v_t, v_n);
  end loop;
  insert into public.audit_log (action, table_name, performed_by, performed_by_email, details)
    values ('full_backup', 'all', v_uid, (select u.email from auth.users u where u.id = v_uid), jsonb_build_object('counts', v_res));
  return v_res;
end
$fn$;

-- صفحة صفوف من جدول (بترتيب المفتاح الأساسي، فالصفحات المتتالية لا تُسقط ولا تكرّر صفًا)
create or replace function public.admin_backup_rows(p_table text, p_offset integer, p_limit integer)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_uid uuid := auth.uid(); v_order text; v_rows jsonb;
begin
  if v_uid is null or not public.is_admin(v_uid) then raise exception 'forbidden'; end if;
  if p_table is null or not (p_table = any(public.admin_backup_tables())) then raise exception 'unknown table'; end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit < 1 or p_limit > 1000 then raise exception 'bad range'; end if;
  select string_agg(format('t.%I', a.attname), ', ' order by array_position(i.indkey::int2[], a.attnum)) into v_order
    from pg_catalog.pg_index i
    join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
    where i.indrelid = format('public.%I', p_table)::regclass and i.indisprimary;
  if v_order is null then raise exception 'no primary key: %', p_table; end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(t) order by %s), ''[]''::jsonb) from (select * from public.%I t order by %s offset $1 limit $2) t',
    v_order, p_table, v_order) into v_rows using p_offset, p_limit;
  if p_table in ('survey_invites', 'leader_followups') then
    select coalesce(jsonb_agg(x.e || jsonb_build_object('code', null) order by x.n), '[]'::jsonb) into v_rows
      from jsonb_array_elements(v_rows) with ordinality x(e, n);
  end if;
  return v_rows;
end
$fn$;

revoke execute on function public.admin_backup_counts() from public, anon;
revoke execute on function public.admin_backup_rows(text, integer, integer) from public, anon;
grant execute on function public.admin_backup_counts() to authenticated;
grant execute on function public.admin_backup_rows(text, integer, integer) to authenticated;

-- ============================================================
-- فرض «تعطيل الحساب» من القاعدة نفسها (لوحة المسؤول ← تعطيل)
-- كان التعطيل تفرضه الواجهة وحدها (app-03 يقرأ profiles.disabled عند الدخول)، فالمعلم المعطَّل يبقى قادرًا،
-- بنداء مباشر لواجهة Supabase، على قراءة بياناته وتعديلها. هنا سياسة «مقيِّدة» (restrictive) على كل جدول بيانات معلم:
-- تُضاف شرطًا إلزاميًا فوق السياسات الحالية (لا تحلّ محلها ولا توسّعها)، فالمعطَّل لا يقرأ ولا يكتب شيئًا.
-- - profiles مستثنى عمدًا: التطبيق يقرأ منه حالة التعطيل ليُظهر للمعلم سبب منعه، والمسؤول يعيد التفعيل منه.
-- - admins مستثنى: صلاحيات المسؤول تُدار هناك وحده.
-- - حاويتا الصور وتقارير الطلاب كذلك (رفع وقراءة وحذف).
-- - الموصل ورابط التقويم (api/mcp.js وapi/calendar-feed.js) يفحصان التعطيل بأنفسهما (مفتاح الخدمة يتجاوز RLS).
-- آمن التكرار: يحذف السياسة ثم ينشئها.
-- ============================================================
create or replace function public.am_disabled()
returns boolean language sql stable security definer set search_path = '' as $fn$
  select coalesce((select p.disabled from public.profiles p where p.id = auth.uid()), false)
$fn$;
revoke execute on function public.am_disabled() from public, anon;
grant execute on function public.am_disabled() to authenticated;

do $do$
declare v_t text;
begin
  foreach v_t in array array[
    'academic_cases', 'activity_programs', 'classroom_attendance', 'classroom_attention_dismissals', 'classroom_custom_tools',
    'classroom_followup_actions', 'classroom_followups', 'classroom_grade_columns', 'classroom_grade_levels',
    'classroom_grade_period_scores', 'classroom_grade_scores', 'classroom_homework', 'classroom_homework_status',
    'classroom_incidents', 'classroom_lesson_skips', 'classroom_lessons', 'classroom_letter_counters',
    'classroom_positive_notes', 'classroom_private_notes', 'classroom_rubric_criteria', 'classroom_rubric_marks',
    'classroom_rubric_notes', 'classroom_sections', 'classroom_students', 'classroom_task_students', 'classroom_tasks',
    'classroom_timetable_slots', 'classroom_tool_marks', 'deleted_items', 'lesson_plans', 'performance_goals',
    'personal_access_tokens', 'plan_header', 'portfolio_shares', 'program_sections', 'self_assessment', 'shahid_drafts', 'shawahid',
    'leader_followups', 'leader_templates', 'student_report_shares', 'support_messages', 'survey_campaign_sections', 'survey_campaigns', 'survey_invites',
    'survey_responses', 'tasks', 'user_app_settings', 'grade_history', 'classroom_improvements', 'classroom_improvement_scores',
    'classroom_grade_extra', 'classroom_grade_extra_moves', 'student_portal_accounts', 'student_portal_snapshots',
    'student_portal_permissions', 'student_portal_messages', 'student_portal_message_tombstones',
    'student_portal_self_assessments', 'student_portal_homework_files', 'student_portal_homework_orphans', 'student_portal_card_codes',
    'student_portal_reviews', 'student_portal_review_rounds', 'review_links', 'review_link_rounds'
  ] loop
    if to_regclass(format('public.%I', v_t)) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', 'block_disabled_accounts', v_t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (not (select public.am_disabled())) with check (not (select public.am_disabled()))', 'block_disabled_accounts', v_t);
  end loop;
end
$do$;

drop policy if exists "block_disabled_accounts" on storage.objects;
create policy "block_disabled_accounts" on storage.objects as restrictive for all to authenticated
  using (bucket_id not in ('shawahid-photos', 'report-shares') or not (select public.am_disabled()))
  with check (bucket_id not in ('shawahid-photos', 'report-shares') or not (select public.am_disabled()));

-- ============ فترة ثابتة لكل واجب ومهمة (3.66) ============
-- كل واجب/مهمة يحمل فترته منذ إنشائه (grade_period): بدء فترة جديدة لا ينقل شيئًا، والفترات مستقلة.
-- null = قديم: فترته من تاريخه (ويُثبَّت عليها التطبيق قبل بدء أي فترة جديدة).
-- نقل واجب/مهمة بين فترتين مرفوض إن كانت أيٌّ منهما مقفلة (التثبيت الأول من null مسموح). آمن التكرار.
alter table public.classroom_homework add column if not exists grade_period smallint;
alter table public.classroom_tasks add column if not exists grade_period smallint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'classroom_homework_grade_period_chk' and conrelid = 'public.classroom_homework'::regclass) then
    alter table public.classroom_homework add constraint classroom_homework_grade_period_chk check (grade_period is null or grade_period between 1 and 3);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'classroom_tasks_grade_period_chk' and conrelid = 'public.classroom_tasks'::regclass) then
    alter table public.classroom_tasks add constraint classroom_tasks_grade_period_chk check (grade_period is null or grade_period between 1 and 3);
  end if;
end $$;

create or replace function public.item_period_guard() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare v_lock jsonb; v_p smallint;
begin
  if old.grade_period is null or new.grade_period is not distinct from old.grade_period then return new; end if;
  if coalesce(current_setting('shahid.lock_bypass', true), '') = 'on' then return new; end if;
  select s.period_locks->(new.academic_year || '|' || new.semester)->(case when tg_table_name = 'classroom_homework' then 'kind:homework' else 'kind:task' end)
    into v_lock from public.user_app_settings s where s.user_id = new.teacher_id;
  if jsonb_typeof(v_lock->'periods') = 'object' then -- قفل لكل فترة (3.71)
    if (v_lock->'periods') ? old.grade_period::text or (new.grade_period is not null and (v_lock->'periods') ? new.grade_period::text) then
      raise exception 'grade_period_locked' using errcode = 'P0001', hint = 'الفترة مقفلة — افتحها للتعديل أولًا';
    end if;
    return new;
  end if;
  v_p := coalesce((v_lock->>'p')::smallint, 0);
  if old.grade_period <= v_p or (new.grade_period is not null and new.grade_period <= v_p) then
    raise exception 'grade_period_locked' using errcode = 'P0001', hint = 'الفترة مقفلة — افتحها للتعديل أولًا';
  end if;
  return new;
end
$fn$;
revoke execute on function public.item_period_guard() from public, anon, authenticated;
drop trigger if exists trg_item_period_guard on public.classroom_homework;
create trigger trg_item_period_guard before update of grade_period on public.classroom_homework for each row execute function public.item_period_guard();
drop trigger if exists trg_item_period_guard on public.classroom_tasks;
create trigger trg_item_period_guard before update of grade_period on public.classroom_tasks for each row execute function public.item_period_guard();

-- ============ تشديد أخير: كما في القاعدة الحية ============
-- السياسات القديمة أعلاه بلا «to authenticated»، ودوال قديمة بلا search_path ومفتوحة للزائر. القاعدة الحية
-- شُدّدت بعدها، فبدون هذا القسم تُستعاد قاعدة أضعف حماية من الأصل (اكتُشف بمقارنة المبني بالحي، 2026-12-22).
-- اسم الـschema يؤخذ من الجدول نفسه، فيعمل في staging بلا لمس public. آمن التكرار.
do $do$
declare v_ns text; r record; v_f text;
begin
  select n.nspname into v_ns from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.oid = 'public.shawahid'::regclass;
  for r in select tablename, policyname from pg_policies where schemaname = v_ns and roles = '{public}'::name[] loop
    execute format('alter policy %I on %I.%I to authenticated', r.policyname, v_ns, r.tablename);
  end loop;
  foreach v_f in array array['is_admin(uuid)', 'record_login()', 'set_duty_type(uuid,text)'] loop
    execute format('alter function %I.%s set search_path = %I', v_ns, v_f, v_ns);
    execute format('revoke execute on function %I.%s from public, anon', v_ns, v_f);
    execute format('grant execute on function %I.%s to authenticated, service_role', v_ns, v_f);
  end loop;
  foreach v_f in array array['log_shahid_delete()', 'set_activity_program_updated_at()', 'set_plan_updated_at()', 'set_shahid_ref_number()',
      'set_shahid_updated_at()', 'set_tasks_updated_at()', 'sync_profile_from_auth()'] loop
    if to_regprocedure(format('%I.%s', v_ns, v_f)) is null then continue; end if; -- مزامنة الحسابات مستبعدة من staging
    execute format('alter function %I.%s set search_path = %I', v_ns, v_f, v_ns);
    execute format('revoke execute on function %I.%s from public, anon, authenticated', v_ns, v_f);
  end loop;
  execute format('alter function %I.check_mcp_rate_limit(uuid,integer,integer) set search_path = %I', v_ns, v_ns);
  execute format('alter function %I.valid_shawahid_photo_urls(jsonb) set search_path = %I', v_ns, v_ns);
end
$do$;

-- ============ انتهى ============
-- الخطوة التالية: أضف نفسك كمسؤول بعد إنشاء حسابك:
-- insert into public.admins (user_id) values ('ضع-UID-حسابك-هنا');
`;
  if(schema === 'public') return sql;
  /* التخزين (storage.buckets وسياسات storage.objects) مشترك بين كل الـschemas كتريجرات auth.users: يبقى كما أعدّه
     ملف public. إعادة تشغيله من ملف staging كانت تعيد سياسة «منع الحسابات المعطّلة» على صور الإنتاج مربوطةً بـ
     staging.am_disabled() فيُفلت معلم الإنتاج المعطَّل من المنع. فتُستبعد كل جملة تمسّه (اكتُشف قبل تشغيل staging، 2026-11-25) */
  return sql
    .replace(/^(?:drop policy if exists|create policy|insert into|update)\b[^;]*?\bstorage\.(?:objects|buckets)\b[^;]*;[^\n]*\n?/gm, '')
    .replace(/-- @@STAGING_SKIP_START@@[\s\S]*?-- @@STAGING_SKIP_END@@\n?/, '-- (تريجرات مزامنة auth.users مُستبعدة عمدًا لبيئات staging — راجع تعليق buildSchemaSql)\n')
    .replace(/table_schema='public'/g, `table_schema='${schema}'`)
    .replace(/\bpublic\./g, schema + '.');
}


function csvEscape(v){
  if(v === null || v === undefined) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  s = s.replace(/"/g, '""');
  return /[",\n]/.test(s) ? `"${s}"` : s;
}

function toCsv(rows){
  if(!rows || !rows.length) return '';
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
  const head = cols.join(',');
  const body = rows.map(r => cols.map(c => csvEscape(r[c])).join(',')).join('\n');
  return '\uFEFF' + head + '\n' + body;  // BOM لضمان ظهور العربية في Excel
}

function updateBackupProgress(pct, msg){
  document.getElementById('fullBackupBar').style.width = pct + '%';
  document.getElementById('fullBackupMsg').textContent = msg;
}

/* صفحة النسخة الشاملة: يطابق الحد الأقصى في admin_backup_rows */
const FULL_BACKUP_PAGE = 1000;

/* سجل النشاط إضافة فقط: يزيد أثناء التصدير بطبيعته (أولها سطر هذه النسخة نفسها، يُكتب بعد العدّ)، فالزيادة فيه ليست نقصًا */
const FULL_BACKUP_APPEND_ONLY = ['audit_log'];

/* دالة صرفة: يقارن ما جُلب بالأعداد الفعلية. جدول غائب من الأعداد (غير منشأ بالقاعدة) يُعدّ ناقصًا لا مكتملًا */
function fullBackupCompleteness(tables, expected, data){
  const mismatches = [];
  tables.forEach(t => {
    const got = (data[t] || []).length;
    const exp = expected && Object.prototype.hasOwnProperty.call(expected, t) ? Number(expected[t]) : null;
    const ok = exp !== null && (got === exp || (FULL_BACKUP_APPEND_ONLY.includes(t) && got > exp));
    if(!ok) mismatches.push({ table: t, got, expected: exp });
  });
  return { ok: mismatches.length === 0, mismatches };
}

async function exportFullBackup(){
  if(!isAdmin){
    showToast('هذه الميزة مخصصة للمسؤول فقط.', 'error');
    return;
  }

  const btn = document.getElementById('fullBackupBtn');
  const box = document.getElementById('fullBackupProgress');
  btn.disabled = true;
  activeExportCount++;
  box.style.display = 'block';
  updateBackupProgress(3, 'جارٍ تحميل مكتبة الضغط...');

  try{
    await ensureZipLib();
    const zip = new JSZip();

    /* 1) سحب كل الجداول */
    updateBackupProgress(10, 'جارٍ سحب البيانات من قاعدة البيانات...');
    const tables = ['shawahid', 'performance_goals', 'plan_header', 'self_assessment', 'profiles', 'performance_elements', 'admins', 'audit_log', 'classroom_students', 'classroom_grade_levels', 'classroom_sections', 'classroom_incident_types', 'classroom_incidents', 'classroom_letter_counters', 'academic_cases', 'activity_programs', 'program_sections', 'support_messages', 'academic_calendar_weeks', 'academic_calendar_holidays', 'tasks', 'classroom_timetable_slots', 'classroom_lessons', 'classroom_attendance', 'classroom_positive_notes', 'classroom_private_notes', 'classroom_followups', 'classroom_followup_actions', 'classroom_attention_dismissals', 'classroom_lesson_skips', 'classroom_grade_columns', 'classroom_grade_scores', 'classroom_grade_period_scores', 'classroom_rubric_criteria', 'classroom_rubric_marks', 'classroom_rubric_notes', 'lesson_plans', 'shahid_drafts', 'classroom_homework', 'classroom_homework_status', 'classroom_tasks', 'classroom_task_students', 'user_app_settings', 'classroom_custom_tools', 'classroom_tool_marks', 'deleted_items', 'survey_campaigns', 'survey_campaign_sections', 'survey_invites', 'survey_responses', 'leader_followups', 'leader_templates', 'classroom_improvements', 'classroom_improvement_scores', 'classroom_grade_extra', 'classroom_grade_extra_moves', 'student_portal_permissions', 'student_portal_messages', 'student_portal_self_assessments', 'student_portal_homework_files', 'student_portal_reviews', 'student_portal_review_rounds'];
    /* سياسات الجداول تمنع المسؤول من قراءة بيانات المعلمين في أغلب جداول إدارة الصف (خصوصية الشاشات)، فالقراءة
       المباشرة كانت تُرجع بيانات المسؤول وحده في تلك الجداول بصمت. النسخ يمرّ بدالتي المسؤول admin_backup_counts/
       admin_backup_rows (sql-updates-run-in-supabase.sql): كل الجداول كاملة بترتيب المفتاح الأساسي، للمسؤول وحده.
       أي فشل يوقف النسخة (نسخة ناقصة بصمت أسوأ من عدمها)، والأعداد الفعلية تُقارَن بما جُلب وتُكتب في الملف. */
    const { data: expected, error: cntErr } = await sb.rpc('admin_backup_counts');
    if(cntErr || !expected || typeof expected !== 'object'){
      const missing = cntErr && (cntErr.code === 'PGRST202' || /admin_backup_counts/.test(cntErr.message || ''));
      throw new Error(missing ? 'دالة النسخة الشاملة غير مثبّتة في قاعدة البيانات بعد (شغّل تحديث SQL الأخير)' : ('تعذّر قراءة أعداد الجداول: ' + ((cntErr && cntErr.message) || 'خطأ')));
    }
    const data = {};
    for(let ti = 0; ti < tables.length; ti++){
      const t = tables[ti];
      updateBackupProgress(10 + Math.round(14 * ti / tables.length), 'جارٍ سحب البيانات: ' + t);
      const rows = [];
      for(let off = 0; ; off += FULL_BACKUP_PAGE){
        const { data: page, error } = await sb.rpc('admin_backup_rows', { p_table: t, p_offset: off, p_limit: FULL_BACKUP_PAGE });
        if(error || !Array.isArray(page)) throw new Error('تعذّر جلب جدول ' + t + (error && error.message ? ' (' + error.message + ')' : '') + '، فأُوقفت النسخة حتى لا تكون ناقصة. حاول مرة أخرى');
        page.forEach(r => rows.push(r));
        if(page.length < FULL_BACKUP_PAGE) break;
      }
      data[t] = rows;
    }
    const completeness = fullBackupCompleteness(tables, expected, data);

    /* 2) ملف JSON شامل */
    updateBackupProgress(25, 'جارٍ تجهيز ملفات البيانات...');
    const meta = (currentUser && currentUser.user_metadata) || {};
    const backup = {
      exported_at: new Date().toISOString(),
      exported_by: { name: meta.full_name || '', email: currentUser.email },
      cycle_year: getCycleYear(),
      counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])),
      expected_counts: expected,
      complete: completeness.ok,
      mismatches: completeness.mismatches,
      tables: data
    };
    zip.file('backup-full.json', JSON.stringify(backup, null, 2));

    /* 3) ملفات CSV مقروءة في Excel */
    const csvFolder = zip.folder('csv');
    for(const t of tables){
      if(data[t].length) csvFolder.file(t + '.csv', toCsv(data[t]));
    }

    /* 3ب) ملف SQL لإعادة بناء البنية كاملة من الصفر */
    zip.file('01-schema.sql', buildSchemaSql());

    /* 3ج) دليل الاستعادة خطوة بخطوة */
    const restoreGuide = [
      'دليل استعادة نظام شاهد الأداء الوظيفي',
      '='.repeat(50),
      '',
      'هذه النسخة تحتوي على كل ما يلزم لإعادة بناء النظام من الصفر.',
      '',
      '── الخطوة 1: إنشاء مشروع Supabase جديد ──',
      '  1. ادخل supabase.com وأنشئ مشروعًا جديدًا',
      '  2. انسخ من Project Settings ← API قيمتي:',
      '     • Project URL',
      '     • anon public key',
      '',
      '── الخطوة 2: إعادة بناء البنية ──',
      '  1. افتح SQL Editor في المشروع الجديد',
      '  2. الصق محتوى ملف 01-schema.sql كاملًا',
      '  3. اضغط Run — يجب أن تظهر رسالة Success',
      '  (هذا ينشئ: الجداول، الصلاحيات، الدوال، المشغّلات، مساحة الصور)',
      '',
      '── الخطوة 3: تحديث ملف الموقع ──',
      '  1. افتح ملف HTML الخاص بالتطبيق في محرر نصوص',
      '  2. ابحث عن السطرين:',
      '     const SUPABASE_URL = "..."',
      '     const SUPABASE_ANON_KEY = "..."',
      '  3. استبدلهما بالقيمتين الجديدتين من الخطوة 1',
      '  4. ارفع الملف على Netlify',
      '',
      '── الخطوة 4: إعادة إنشاء الحسابات ──',
      '  ملاحظة مهمة: حسابات الدخول (كلمات المرور) لا تُنسخ لأسباب أمنية.',
      '  يحتاج كل معلم إنشاء حساب جديد بنفس بريده الإلكتروني.',
      '  بعد تسجيله، اربط بياناته القديمة عبر تحديث user_id في الجداول.',
      '',
      '── الخطوة 5: استعادة البيانات ──',
      '  الطريقة الأسهل: من Table Editor ← اختر الجدول ← Insert ← Import data from CSV',
      '  ارفع ملفات مجلد csv/ واحدًا تلو الآخر بالترتيب التالي:',
      '     1. profiles.csv',
      '     2. performance_elements.csv',
      '     3. admins.csv',
      '     4. activity_programs.csv',
      '     5. classroom_grade_levels.csv',
      '     6. classroom_sections.csv (لازم قبل shawahid.csv — شاهد توثيق شعبة بعينها يُشير إليها)',
      '     7. shawahid.csv (لازم بعد activity_programs وclassroom_sections لأنها قد تُشير لكليهما)',
      '     8. performance_goals.csv',
      '     9. plan_header.csv',
      '     10. self_assessment.csv',
      '     11. classroom_incident_types.csv (أو أدخلها يدويًا — راجع الملاحظة أعلى 01-schema.sql)',
      '     12. classroom_students.csv (لازم بعد classroom_sections — الطالب يُشير لشعبته)',
      '     13. classroom_incidents.csv (لازم بعد classroom_students وclassroom_sections)',
      '     14. classroom_letter_counters.csv',
      '     15. academic_cases.csv',
      '     16. support_messages.csv',
      '     17. academic_calendar_weeks.csv',
      '     18. academic_calendar_holidays.csv',
      '     19. tasks.csv (لازم بعد activity_programs وperformance_goals لأنها تُشير إليهما)',
      '     20. program_sections.csv (لازم بعد activity_programs وclassroom_sections)',
      '     21. classroom_timetable_slots.csv (لازم بعد classroom_sections)',
      '     22. classroom_lessons.csv (لازم بعد classroom_sections)',
      '     23. classroom_attendance.csv (لازم بعد classroom_lessons وclassroom_students)',
      '     24. classroom_positive_notes.csv (لازم بعد classroom_students وclassroom_sections)',
      '     25. classroom_private_notes.csv (لازم بعد classroom_students)',
      '     26. classroom_followups.csv (لازم بعد classroom_students وclassroom_sections وshawahid)',
      '     27. classroom_followup_actions.csv (لازم بعد classroom_followups)',
      '     28. classroom_attention_dismissals.csv',
      '     29. classroom_lesson_skips.csv (لازم بعد classroom_sections)',
      '     30. classroom_custom_tools.csv (لازم قبل classroom_grade_columns — عمود الأداة يُشير إليها)',
      '     31. classroom_grade_columns.csv (لازم بعد classroom_sections)',
      '     32. classroom_grade_scores.csv (لازم بعد classroom_grade_columns وclassroom_students)',
      '     33. lesson_plans.csv (لازم بعد shawahid وclassroom_sections)',
      '     34. classroom_homework.csv (لازم بعد classroom_sections)',
      '     35. classroom_homework_status.csv (لازم بعد classroom_homework وclassroom_students)',
      '     36. classroom_tasks.csv (لازم بعد classroom_sections وshawahid)',
      '     37. classroom_task_students.csv (لازم بعد classroom_tasks وclassroom_students)',
      '     38. user_app_settings.csv',
      '     39. classroom_tool_marks.csv (لازم بعد classroom_custom_tools وclassroom_students وclassroom_sections)',
      '     40. classroom_grade_period_scores.csv (لازم بعد classroom_grade_scores — مشغّله يكتب معدّل الفترتين في الكشف)',
      '     41. deleted_items.csv (سلة المحذوفات — مستقل، يُستعاد في أي وقت؛ صور محذوفاتها لا تُنسخ هنا)',
      '     42. shahid_drafts.csv (مسودات «تجهيز الشواهد دفعة واحدة» — مستقل، لا يُشير لجدول آخر)',
      '     43. classroom_rubric_criteria.csv (اختبار بسلّم تقدير — لازم بعد classroom_grade_columns)',
      '     44. classroom_rubric_marks.csv (لازم بعد classroom_rubric_criteria وclassroom_students)',
      '     45. classroom_rubric_notes.csv (لازم بعد classroom_grade_columns وclassroom_students)',
      '     46. survey_campaigns.csv (استبانات الرضا — لازم بعد profiles)',
      '     47. survey_campaign_sections.csv (لازم بعد survey_campaigns وclassroom_sections)',
      '     48. survey_invites.csv (لازم بعد survey_campaigns وclassroom_students؛ بلا رموز الروابط عمدًا فلا تعود روابط قديمة صالحة)',
      '     49. survey_responses.csv (لازم بعد survey_campaigns)',
      '     50. leader_followups.csv (طلبات متابعة مؤشرات القيادة — لازم بعد profiles؛ بلا رموز الروابط عمدًا فلا تعود روابط قديمة صالحة)',
      '     51. leader_templates.csv (قوالب مؤشرات المعلم — لازم بعد profiles)',
      '     52. classroom_improvements.csv (أنشطة تحسين الدرجات — لازم بعد classroom_sections وclassroom_grade_columns وclassroom_tasks: الإعادة/الزيادة مربوطة باختبار أو مهمة)',
      '     53. classroom_improvement_scores.csv (لازم بعد classroom_improvements وclassroom_students)',
      '     54. classroom_grade_extra.csv (رصيد المشاركة الزائد — لازم بعد classroom_grade_columns وclassroom_students)',
      '     55. classroom_grade_extra_moves.csv (ترحيل الرصيد لبنود الكشف — لازم بعد classroom_grade_columns وclassroom_students)',
      '     56. student_portal_permissions.csv (إذن تفاعل الطلاب: الكل/المرحلة/الشعبة/الطالب — لازم بعد profiles)',
      '     57. student_portal_messages.csv (رسائل الطلاب مع معلمهم — لازم بعد classroom_students)',
      '     58. student_portal_self_assessments.csv (تقييم الطلاب لأنفسهم — لازم بعد classroom_students)',
      '     59. student_portal_homework_files.csv (سجل ملفات واجبات الطلاب بلا الملفات نفسها — لازم بعد classroom_homework وclassroom_students)',
      '     60. student_portal_reviews.csv (المراجعة قبل الاختبار وبنك أسئلتها — لازم بعد classroom_sections)',
      '     61. student_portal_review_rounds.csv (جولات الطلاب فيها — لازم بعد student_portal_reviews وclassroom_students)',
      '',
      '── الخطوة 6: استعادة الصور ──',
      '  من Storage ← shawahid-photos ← ارفع محتويات مجلد photos/ (شواهد الأداء، وصور توثيق تحويلات إدارة الصف والمتابعة الأكاديمية ورسائل الدعم معًا)',
      '  ثم حدّث حقل photo_urls في جدول shawahid، وحقل referral_receipt_photo_url في جدولَي classroom_incidents وacademic_cases، وحقل photo_url في جدول support_messages، بالروابط الجديدة.',
      '',
      '── الخطوة 7: تعيين المسؤول ──',
      '  من Authentication ← Users انسخ UID حسابك، ثم في SQL Editor:',
      "  insert into public.admins (user_id) values ('UID-هنا');",
      '',
      '='.repeat(50),
      'ملاحظة: الاستعادة الكاملة عملية تقنية — يُنصح بالاستعانة بمختص عند الحاجة.'
    ].join('\n');
    zip.file('00-دليل-الاستعادة.txt', '\uFEFF' + restoreGuide);

    /* 4) ملف ملخص نصي */
    const summary = [
      'النسخة الاحتياطية الشاملة — نظام شاهد الأداء الوظيفي',
      '='.repeat(50),
      `تاريخ التصدير: ${new Date().toLocaleString('ar-SA')}`,
      `المصدِّر: ${meta.full_name || ''} (${currentUser.email})`,
      `دورة الأداء: ${getCycleYear()}`,
      '',
      'محتوى النسخة:',
      ...tables.map(t => `  • ${t}: ${data[t].length} سجل`),
      '',
      'المجلدات والملفات:',
      '  • 00-دليل-الاستعادة.txt   خطوات استعادة النظام كاملًا',
      '  • 01-schema.sql           سكربت إعادة بناء البنية (جداول + صلاحيات + دوال)',
      '  • backup-full.json        كل البيانات بصيغة قابلة للاستيراد',
      '  • csv/                    ملفات Excel مقروءة لكل جدول',
      '  • photos/                 الصور الفعلية مرتبة حسب المعلم',
      '',
      completeness.ok
        ? 'فحص الاكتمال: كل الجداول مطابقة لأعدادها الفعلية في قاعدة البيانات لحظة التصدير.'
        : 'تنبيه — فحص الاكتمال: جداول لا تطابق أعدادها الفعلية (غالبًا تعديل حدث أثناء التصدير؛ أعد التصدير): ' + completeness.mismatches.map(m => m.table + ' (' + m.got + ' من ' + m.expected + ')').join('، '),
      'ما لا تحتويه: كلمات مرور الحسابات (لأسباب أمنية).'
    ].join('\n');
    zip.file('README.txt', '\uFEFF' + summary);

    /* 5) تحميل الصور الفعلية */
    const photosFolder = zip.folder('photos');
    const allPhotos = [];
    (data.shawahid || []).forEach(r => {
      (r.photo_urls || []).forEach((url, i) => {
        allPhotos.push({
          url,
          teacher: (r.teacher_name || 'unknown').replace(/[^\u0600-\u06FF\w]+/g, '_'),
          ref: r.ref_number || String(r.id).slice(0, 8),
          idx: i + 1
        });
      });
    });

    const studentNameById = {};
    (data.classroom_students || []).forEach(s => { studentNameById[s.id] = s.full_name; });
    (data.classroom_incidents || []).forEach(inc => {
      if(inc.referral_receipt_photo_url){
        allPhotos.push({
          url: inc.referral_receipt_photo_url,
          teacher: 'إدارة_الصف_' + (studentNameById[inc.student_id] || 'غير_معروف').replace(/[^\u0600-\u06FF\w]+/g, '_'),
          ref: 'تحويل_' + String(inc.id).slice(0, 8),
          idx: 1
        });
      }
    });
    (data.academic_cases || []).forEach(c => {
      if(c.referral_receipt_photo_url){
        allPhotos.push({
          url: c.referral_receipt_photo_url,
          teacher: 'المتابعة_الأكاديمية_' + (studentNameById[c.student_id] || 'غير_معروف').replace(/[^\u0600-\u06FF\w]+/g, '_'),
          ref: 'إحالة_' + String(c.id).slice(0, 8),
          idx: 1
        });
      }
    });
    (data.support_messages || []).forEach(m => {
      if(m.photo_url){
        allPhotos.push({
          url: m.photo_url,
          teacher: 'رسائل_الدعم_' + (m.teacher_name || 'غير_معروف').replace(/[^؀-ۿ\w]+/g, '_'),
          ref: 'رسالة_' + String(m.id).slice(0, 8),
          idx: 1
        });
      }
    });

    let done = 0, failed = 0;
    for(const p of allPhotos){
      done++;
      const pct = 30 + Math.round((done / Math.max(1, allPhotos.length)) * 62);
      updateBackupProgress(pct, `جارٍ تحميل الصور (${done} من ${allPhotos.length})...`);
      try{
        const res = await fetch(p.url);
        if(!res.ok) throw new Error('fetch failed');
        const blob = await res.blob();
        const ext = (p.url.split('.').pop() || 'jpg').split('?')[0].slice(0, 4);
        photosFolder.folder(p.teacher).file(`${p.ref}_${p.idx}.${ext}`, blob);
      } catch(e){ failed++; }
    }

    /* 6) توليد الملف المضغوط */
    updateBackupProgress(95, 'جارٍ ضغط الملف النهائي...');
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Shahid-Full-Backup-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 6000);

    const sizeMb = (blob.size / (1024 * 1024)).toFixed(1);
    updateBackupProgress(100, `تم بنجاح — ${data.shawahid.length} شاهد، ${allPhotos.length - failed} صورة، الحجم ${sizeMb} ميجابايت${failed ? ` (تعذّر تحميل ${failed} صورة)` : ''}`);
    if(completeness.ok) showToast('تم تنزيل النسخة الاحتياطية الشاملة (كل الجداول مكتملة)', 'ok');
    else showToast('نُزّلت النسخة لكن ' + completeness.mismatches.length + ' جدول لا يطابق عدده الفعلي (تفاصيله في README.txt) — أعد التصدير', 'error');
  } catch(err){
    updateBackupProgress(0, 'تعذّر إنشاء النسخة: ' + err.message);
    showToast('تعذّر إنشاء النسخة الاحتياطية', 'error');
  } finally {
    activeExportCount = Math.max(0, activeExportCount - 1);
    btn.disabled = false;
  }
}

async function showAdminPanel(){
  if(!isAdmin){
    showToast('هذه الصفحة مخصصة للمسؤول فقط.', 'error');
    return;
  }
  hideAllMainViews();
  setActiveBottomTab(null);
  document.getElementById('adminView').style.display = 'block';
  document.getElementById('adminStats').innerHTML = '<div class="loading-state">جارِ تحميل الإحصائيات...</div>';

  try{
    /* شواهد كل المعلمين وملفاتهم قد تتجاوز حد الصفوف الافتراضي للاستعلام
       الواحد مع نمو المدرسة عبر السنين — نجلبها صفحات متتالية (fetchAllRows)
       حتى لا تُفقَد بيانات بصمت من إحصائيات/تصدير المسؤول */
    const [recRes, planRes, selfRes, profRes, admRes] = await Promise.all([
      fetchAllRows((from, to) => sb.from('shawahid').select('*').order('created_at', { ascending: false }).range(from, to)),
      sb.from('performance_goals').select('*').eq('cycle_year', getCycleYear()),
      sb.from('self_assessment').select('*').eq('cycle_year', getCycleYear()),
      fetchAllRows((from, to) => sb.from('profiles').select('*').order('created_at', { ascending: false }).range(from, to)),
      sb.from('admins').select('user_id')
    ]);

    adminAllRecords = recRes.data || [];
    adminProfiles = profRes.data || [];
    adminIds = new Set((admRes.data || []).map(a => a.user_id));

    /* عنصر واحد قد يحمل أكثر من هدف (goal_order) — نجمعها هنا بدل الكتابة فوق بعضها */
    adminAllPlans = {};
    (planRes.data || []).forEach(p => {
      adminAllPlans[p.user_id] = adminAllPlans[p.user_id] || {};
      const existing = adminAllPlans[p.user_id][p.element_key];
      if(!existing){
        adminAllPlans[p.user_id][p.element_key] = { ...p, target_count: p.target_count || 0 };
      } else {
        existing.target_count = (existing.target_count || 0) + (p.target_count || 0);
        if(!existing.target_level && p.target_level) existing.target_level = p.target_level;
      }
    });

    adminAllSelf = {};
    (selfRes.data || []).forEach(s => {
      adminAllSelf[s.user_id] = adminAllSelf[s.user_id] || {};
      adminAllSelf[s.user_id][s.element_key] = s;
    });
  } catch(err){
    document.getElementById('adminStats').innerHTML = '<div class="empty-state">تعذّر تحميل البيانات: ' + err.message + '</div>';
    return;
  }

  renderAdminStats();
  renderAdminGrowthChart();
  renderAdminReadiness();
  renderAdminActivity();
  renderAdminByElement();
  renderAdminProfiles();
  renderAdminTeachers();
  loadAuditLog();
  loadElementsMgmt();
  loadSupportMessages();
}

function toggleAdminBox(boxId, chevronId){
  const box = document.getElementById(boxId);
  const chev = document.getElementById(chevronId);
  if(!box) return;
  const opening = box.style.display === 'none';
  box.style.display = opening ? 'block' : 'none';
  if(chev) chev.textContent = opening ? '▴ إخفاء' : '▾ عرض';
}

/* حساب جاهزية معلم واحد: التخطيط + التوثيق + التقييم الذاتي
   نستخدم عناصر هذا المعلم بعينه (لا عناصر المسؤول الضمنية) — تُستدعى هذه
   الدالة بالتكرار على كل معلم مسجّل، وكل معلم قد يختلف نوع تكليفه الإضافي
   عن المسؤول نفسه وعن باقي المعلمين. */
function computeTeacherReadiness(uid){
  const p = adminProfiles.find(x => x.id === uid);
  const elements = computeEffectiveElements(ALL_PERFORMANCE_ELEMENTS, (p && p.duty_type) || 'none');
  const plan = adminAllPlans[uid] || {};
  const self = adminAllSelf[uid] || {};
  const recs = adminAllRecords.filter(r => r.user_id === uid);

  const counts = {};
  recs.forEach(r => { counts[r.element_key] = (counts[r.element_key] || 0) + 1; });

  const plannedCount = elements.filter(e => plan[e.key] && (plan[e.key].target_level || plan[e.key].target_count)).length;
  const selfCount = elements.filter(e => self[e.key] && self[e.key].self_level).length;
  const coveredCount = elements.filter(e => (counts[e.key] || 0) > 0).length;

  /* الاكتمال الموزون للتوثيق — نقرأ الوزن مباشرة من عناصر هذا المعلم الفعّالة
     بدل getElementWeight() (التي تعتمد على DB_ELEMENTS الضمنية للمسؤول) */
  let weightedDone = 0, totalWeight = 0;
  elements.forEach(e => {
    const w = Number(e.weight) || 0;
    if(!w) return;
    totalWeight += w;
    const t = (plan[e.key] || {}).target_count || 0;
    const d = counts[e.key] || 0;
    const ratio = t > 0 ? Math.min(1, d / t) : (d > 0 ? 1 : 0);
    weightedDone += w * ratio;
  });
  const weightedPct = totalWeight ? Math.round((weightedDone / totalWeight) * 100) : 0;

  /* درجة جاهزية عامة: تخطيط 25% + توثيق 50% + تقييم ذاتي 25% */
  const planPct = elements.length ? (plannedCount / elements.length) * 100 : 0;
  const selfPct = elements.length ? (selfCount / elements.length) * 100 : 0;
  const readiness = Math.round(planPct * 0.25 + weightedPct * 0.5 + selfPct * 0.25);

  return {
    plannedCount, selfCount, coveredCount, weightedPct, readiness,
    total: elements.length, shahidCount: recs.length
  };
}

function renderAdminStats(){
  const teacherIds = new Set(adminProfiles.map(p => p.id));
  const activeIds = new Set(adminAllRecords.map(r => r.user_id));
  const box = document.getElementById('adminStats');

  const readinessList = adminProfiles.map(p => computeTeacherReadiness(p.id).readiness);
  const avgReadiness = readinessList.length
    ? Math.round(readinessList.reduce((a, b) => a + b, 0) / readinessList.length) : 0;

  box.innerHTML = `
    <div class="admin-stat-card"><div class="num">${teacherIds.size}</div><div class="lbl">معلم مسجّل</div></div>
    <div class="admin-stat-card"><div class="num">${activeIds.size}</div><div class="lbl">معلم بدأ التوثيق</div></div>
    <div class="admin-stat-card"><div class="num">${adminAllRecords.length}</div><div class="lbl">إجمالي الشواهد</div></div>
    <div class="admin-stat-card"><div class="num">${Object.keys(adminAllPlans).length}</div><div class="lbl">خطة معدّة</div></div>
    <div class="admin-stat-card"><div class="num">${Object.keys(adminAllSelf).length}</div><div class="lbl">تقييم ذاتي</div></div>
    <div class="admin-stat-card"><div class="num">${avgReadiness}%</div><div class="lbl">متوسط الجاهزية</div></div>`;
}

function renderAdminGrowthChart(){
  const box = document.getElementById('adminGrowthChart');
  if(!box) return;
  const weeks = [];
  const now = new Date();
  for(let i = 7; i >= 0; i--){
    const end = new Date(now); end.setDate(now.getDate() - (i * 7));
    const start = new Date(end); start.setDate(end.getDate() - 6);
    weeks.push({ start, end, count: 0 });
  }
  adminAllRecords.forEach(r => {
    if(!r.created_at) return;
    const d = new Date(r.created_at);
    for(const w of weeks){ if(d >= w.start && d <= w.end){ w.count++; break; } }
  });
  const max = Math.max(1, ...weeks.map(w => w.count));
  box.innerHTML = weeks.map(w => `
    <div class="growth-bar-col">
      <span class="growth-bar-count">${w.count}</span>
      <div class="growth-bar" style="height:${Math.max(4, Math.round((w.count / max) * 90))}px;"></div>
      <span class="growth-bar-label">${w.start.getDate()}/${w.start.getMonth()+1}</span>
    </div>`).join('');
}

/* جدول الجاهزية: يربط التخطيط والتوثيق والتقييم لكل معلم */
