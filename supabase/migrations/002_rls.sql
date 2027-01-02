-- ============================================================================
-- CHAKRA CARS — Row Level Security & Storage Policies
-- Option B Revision:
--   • Safe DROP POLICY IF EXISTS guards on every policy (fully idempotent)
--   • Admins can update ONLY their own display_name/avatar_url (guarded by
--     trg_admin_users_guard in 001_schema.sql against role/is_active changes)
--   • Dedicated private `admin-avatars` Storage bucket scoped per user UUID
--   • Public-read, admin-write `vehicle-photos` Storage bucket preserved
-- ============================================================================

-- Helper: checks whether the current JWT belongs to an active admin
create or replace function public.is_active_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_users au
    where au.user_id = auth.uid()
      and au.is_active = true
  );
$$;

revoke execute on function public.is_active_admin() from public, anon;
grant execute on function public.is_active_admin() to authenticated;

-- Enable RLS on every table
alter table public.admin_users            enable row level security;
alter table public.customers              enable row level security;
alter table public.vehicles               enable row level security;
alter table public.bookings               enable row level security;
alter table public.payments               enable row level security;
alter table public.pricing_settings       enable row level security;
alter table public.business_settings      enable row level security;
alter table public.booking_status_history enable row level security;

-- Explicit least-privilege table grants (required for Supabase publishable keys)
grant usage on schema public to anon, authenticated;

grant select on table
  public.vehicles,
  public.business_settings,
  public.pricing_settings
to anon, authenticated;

grant select, insert, update, delete on table
  public.customers,
  public.vehicles,
  public.bookings,
  public.payments,
  public.pricing_settings,
  public.business_settings
to authenticated;

grant select on table
  public.admin_users,
  public.booking_status_history,
  public.booking_payment_totals
to authenticated;

grant update (display_name, avatar_url) on table public.admin_users to authenticated;

-- Ensure Edge Functions running as service_role have full access to public schema
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- 1. admin_users
drop policy if exists "Admins can read own and team admin profiles" on public.admin_users;
create policy "Admins can read own and team admin profiles"
  on public.admin_users for select
  to authenticated
  using (public.is_active_admin());

drop policy if exists "Admins can update own profile photo and name" on public.admin_users;
create policy "Admins can update own profile photo and name"
  on public.admin_users for update
  to authenticated
  using (user_id = auth.uid() and public.is_active_admin())
  with check (user_id = auth.uid() and public.is_active_admin());

-- 2. customers (strictly admin-only; anon inserts via service-role Edge Function)
drop policy if exists "Admins manage customers" on public.customers;
create policy "Admins manage customers"
  on public.customers for all
  to authenticated
  using (public.is_active_admin())
  with check (public.is_active_admin());

-- 3. vehicles (public can view active vehicles; admins manage all including inactive)
drop policy if exists "Public can view active vehicles" on public.vehicles;
create policy "Public can view active vehicles"
  on public.vehicles for select
  to anon, authenticated
  using (is_active = true);

drop policy if exists "Admins manage vehicles" on public.vehicles;
create policy "Admins manage vehicles"
  on public.vehicles for all
  to authenticated
  using (public.is_active_admin())
  with check (public.is_active_admin());

-- 4. bookings (admin-only direct access; customer requests go via Edge Function)
drop policy if exists "Admins manage bookings" on public.bookings;
create policy "Admins manage bookings"
  on public.bookings for all
  to authenticated
  using (public.is_active_admin())
  with check (public.is_active_admin());

-- 5. payments (admin-only; supports multiple Cash/UPI split rows per booking)
drop policy if exists "Admins manage payments" on public.payments;
create policy "Admins manage payments"
  on public.payments for all
  to authenticated
  using (public.is_active_admin())
  with check (public.is_active_admin());

-- 6. pricing_settings (public read for transparent pricing display; admin write)
drop policy if exists "Public can view pricing settings" on public.pricing_settings;
create policy "Public can view pricing settings"
  on public.pricing_settings for select
  to anon, authenticated
  using (true);

drop policy if exists "Admins manage pricing settings" on public.pricing_settings;
create policy "Admins manage pricing settings"
  on public.pricing_settings for all
  to authenticated
  using (public.is_active_admin())
  with check (public.is_active_admin());

-- 7. business_settings (public read; admin write)
drop policy if exists "Public can view business settings" on public.business_settings;
create policy "Public can view business settings"
  on public.business_settings for select
  to anon, authenticated
  using (true);

drop policy if exists "Admins manage business settings" on public.business_settings;
create policy "Admins manage business settings"
  on public.business_settings for all
  to authenticated
  using (public.is_active_admin())
  with check (public.is_active_admin());

-- 8. booking_status_history (admin read-only; written by DB trigger / Edge Function)
drop policy if exists "Admins read booking status history" on public.booking_status_history;
create policy "Admins read booking status history"
  on public.booking_status_history for select
  to authenticated
  using (public.is_active_admin());

-- ----------------------------------------------------------------------------
-- Supabase Storage bucket 1: vehicle-photos
-- Public read; authenticated active admins can upload, replace, and delete.
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'vehicle-photos',
  'vehicle-photos',
  true,
  5242880, -- 5 MB max
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view vehicle photos" on storage.objects;
create policy "Public can view vehicle photos"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'vehicle-photos');

drop policy if exists "Admins can upload vehicle photos" on storage.objects;
create policy "Admins can upload vehicle photos"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'vehicle-photos' and public.is_active_admin());

drop policy if exists "Admins can update vehicle photos" on storage.objects;
create policy "Admins can update vehicle photos"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'vehicle-photos' and public.is_active_admin())
  with check (bucket_id = 'vehicle-photos' and public.is_active_admin());

drop policy if exists "Admins can delete vehicle photos" on storage.objects;
create policy "Admins can delete vehicle photos"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'vehicle-photos' and public.is_active_admin());

-- ----------------------------------------------------------------------------
-- Supabase Storage bucket 2: admin-avatars (Private — active admins only)
-- Files stored as `<auth.uid()>/avatar.webp`; each admin manages only their own.
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'admin-avatars',
  'admin-avatars',
  false,
  2097152, -- 2 MB max
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Admins can view team avatars" on storage.objects;
create policy "Admins can view team avatars"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'admin-avatars' and public.is_active_admin());

drop policy if exists "Admins can upload own avatar" on storage.objects;
create policy "Admins can upload own avatar"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'admin-avatars'
    and public.is_active_admin()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Admins can update own avatar" on storage.objects;
create policy "Admins can update own avatar"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'admin-avatars'
    and public.is_active_admin()
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'admin-avatars'
    and public.is_active_admin()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Admins can delete own avatar" on storage.objects;
create policy "Admins can delete own avatar"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'admin-avatars'
    and public.is_active_admin()
    and (storage.foldername(name))[1] = auth.uid()::text
  );
