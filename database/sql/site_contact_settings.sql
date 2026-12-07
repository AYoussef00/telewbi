-- =========================================================================
-- site_contact_settings.sql — بيانات "تواصل معنا" بالموقع العام قابلة للتعديل من الإعدادات
--
-- تُخزَّن بجدول app_settings (key/value) تحت المفتاح site_contact_info:
--   { phone, email, address_ar, address_en, map_url }
-- القراءة: متاحة للزائر (anon) لهذا المفتاح فقط، لأن الصفحة الرئيسية وصفحتي
--          الخصوصية والشروط عامة (مع مفتاح التسجيل الذاتي الموجود أصلاً).
-- الكتابة: سياسة app_settings_admin_write الحالية (super_admin / admin) — لم تتغير.
--
-- آمن لإعادة التشغيل. نفّذه بمحرر SQL في Supabase.
-- =========================================================================
begin;

insert into public.app_settings (key, value)
values ('site_contact_info', jsonb_build_object(
    'phone',      '+966 11 450 8452',
    'email',      'info@business-imprint.com',
    'address_ar', 'الرياض - طريق الصحابة - حي إشبيلية - مجمع الحمراء سيتي - الطابق الثالث، مكتب رقم 301',
    'address_en', 'Riyadh - Al Sahaba Road - Ishbiliya - Al Hamra City Complex - Third Floor, Office No. 301',
    'map_url',    'https://maps.app.goo.gl/e4wGszkoqNZotkTq8'
))
on conflict (key) do nothing;

-- نفس سياسات المرحلة 4 (13_phase4_report_snapshots.sql) مع إضافة المفتاح الجديد للمجهول
drop policy if exists app_settings_public_read on public.app_settings;
drop policy if exists app_settings_anon_read on public.app_settings;
drop policy if exists app_settings_auth_read on public.app_settings;
create policy app_settings_anon_read on public.app_settings for select to anon
  using (key in ('employee_self_registration_enabled', 'site_contact_info'));
create policy app_settings_auth_read on public.app_settings for select to authenticated
  using (true);

commit;
