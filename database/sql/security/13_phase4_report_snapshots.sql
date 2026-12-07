-- =========================================================================
-- 13_phase4_report_snapshots.sql — المرحلة 4: إغلاق قراءة التقارير العامة (QR) وتضييق app_settings
--
-- المشكلة: سياسة قراءة report_snapshots للمجهول (anon) تسمح لأي شخص بالمفتاح العام بسرد كل
-- التقارير المحفوظة (وفيها أسماء وأرقام هويات) دون معرفة معرّفاتها، فلا ينفع كون المعرّف UUID.
--
-- الحل:
--   1) دالة get_report_snapshot(p_id) تُرجع لقطة واحدة بمعرّفها فقط (الرابط/QR يعمل كما هو).
--   2) سياسة القراءة المباشرة للمجهول على report_snapshots تُحصر بالمسجّلين.
--   3) app_settings: المجهول يقرأ مفتاح التسجيل الذاتي فقط، والمسجّلون يقرأون الكل.
--
-- ⚠️ انشر أولاً ملفات التطبيق (view_report.js?v=4) — وهو يعمل قبل وبعد تنفيذ هذا السكربت.
-- إعادة التشغيل آمنة. للتراجع: 13_rollback_phase4.sql
-- =========================================================================
begin;

-- 1) قراءة لقطة واحدة بمعرّفها (مقارنة نصية: تعمل مع uuid أو bigint ولا تُرمى أخطاء لمعرّف خاطئ)
create or replace function public.get_report_snapshot(p_id text)
returns setof public.report_snapshots
language sql stable security definer set search_path = public as $$
  select * from public.report_snapshots where id::text = p_id limit 1;
$$;
revoke all on function public.get_report_snapshot(text) from public;
grant execute on function public.get_report_snapshot(text) to anon, authenticated;

-- 2) report_snapshots: لا قراءة مباشرة للمجهول (المسجّلون كما هم، فالحفظ بـ insert...select يستمر)
do $$
declare r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'report_snapshots'
      and cmd in ('SELECT', 'ALL') and (roles && array['public', 'anon']::name[])
  loop
    execute format('alter policy %I on public.report_snapshots to authenticated', r.policyname);
    raise notice 'policy % : anon -> authenticated', r.policyname;
  end loop;
end $$;

-- 3) app_settings: مفتاحان فقط للمجهول (التسجيل الذاتي + بيانات تواصل الموقع العام site_contact_info)
drop policy if exists app_settings_public_read on public.app_settings;
drop policy if exists app_settings_anon_read on public.app_settings;
drop policy if exists app_settings_auth_read on public.app_settings;
create policy app_settings_anon_read on public.app_settings for select to anon
  using (key in ('employee_self_registration_enabled', 'site_contact_info'));
create policy app_settings_auth_read on public.app_settings for select to authenticated
  using (true);

commit;
