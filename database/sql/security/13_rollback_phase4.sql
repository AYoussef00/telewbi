-- تراجع المرحلة 4: يعيد قراءة المجهول المباشرة (غير مفضّل)
begin;
alter policy "Allow public read on report_snapshots" on public.report_snapshots to anon;
drop policy if exists app_settings_anon_read on public.app_settings;
drop policy if exists app_settings_auth_read on public.app_settings;
create policy app_settings_public_read on public.app_settings for select to anon, authenticated using (true);
drop function if exists public.get_report_snapshot(text);
commit;
