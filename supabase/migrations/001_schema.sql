-- ============================================================================
-- CHAKRA CARS — Database Schema (PostgreSQL / Supabase)
-- Option B Revision:
--   • 8 core tables (all relationships preserved)
--   • admin_users.avatar_url + updated_at + self-update privilege guard
--   • Multiple offline payment entries per booking (Cash / UPI split payments)
--   • booking_payment_totals read-only view (security_invoker = true)
--   • Safe DROP TRIGGER IF EXISTS guards on every trigger (fully idempotent)
--   • Fixed search_path = public on all helper functions (security hardened)
--   • Privacy-safe public availability RPC (confirmed slots only, zero PII)
-- ============================================================================

create extension if not exists "pgcrypto";
create extension if not exists "btree_gist";

-- ----------------------------------------------------------------------------
-- Helper: updated_at trigger function
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. admin_users (Links Supabase Auth users to business admin roles)
--    No passwords are ever stored here — authentication uses Supabase Auth.
--    Includes avatar_url for administrator profile photos.
-- ----------------------------------------------------------------------------
create table if not exists public.admin_users (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  email        text not null unique,
  display_name text not null,
  avatar_url   text,
  role         text not null check (role in ('owner', 'admin')),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.admin_users
  add column if not exists avatar_url text;

alter table public.admin_users
  add column if not exists updated_at timestamptz not null default now();

drop trigger if exists trg_admin_users_updated_at on public.admin_users;
create trigger trg_admin_users_updated_at
  before update on public.admin_users
  for each row execute function public.set_updated_at();

-- Prevent authenticated admins from self-escalating role/is_active or changing
-- user_id/email via direct table UPDATE (only service_role/SQL editor may do so).
create or replace function public.guard_admin_profile_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_setting('role', true) = 'authenticated' then
    if new.user_id is distinct from old.user_id
       or new.email is distinct from old.email
       or new.role is distinct from old.role
       or new.is_active is distinct from old.is_active then
      raise exception 'Admins may only update display_name and avatar_url.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_admin_users_guard on public.admin_users;
create trigger trg_admin_users_guard
  before update on public.admin_users
  for each row execute function public.guard_admin_profile_update();

-- ----------------------------------------------------------------------------
-- 2. customers (Protected PII — admin-only read, written by Edge Function)
-- ----------------------------------------------------------------------------
create table if not exists public.customers (
  id          uuid primary key default gen_random_uuid(),
  full_name   text not null check (char_length(trim(full_name)) >= 2),
  mobile      text not null check (char_length(regexp_replace(mobile, '\D', '', 'g')) >= 10),
  email       text,
  dl_number   text,
  dl_verified boolean not null default false,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_customers_mobile on public.customers (mobile);

drop trigger if exists trg_customers_updated_at on public.customers;
create trigger trg_customers_updated_at
  before update on public.customers
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. vehicles (Publicly readable active catalog; exactly 2 showcase photos)
-- ----------------------------------------------------------------------------
create table if not exists public.vehicles (
  id                uuid primary key default gen_random_uuid(),
  slug              text not null unique,
  name              text not null,
  variant           text not null,
  daily_price       numeric(10, 2) not null check (daily_price >= 0),
  hourly_price      numeric(10, 2) check (hourly_price is null or hourly_price >= 0),
  hourly_enabled    boolean not null default false,
  fuel_type         text,           -- Leave null until confirmed by admin
  transmission      text,           -- Leave null until confirmed by admin
  seating_capacity  smallint check (seating_capacity is null or (seating_capacity >= 2 and seating_capacity <= 12)),
  is_available      boolean not null default true,
  is_active         boolean not null default true,
  description       text,
  policies          text,
  -- Independent 2-photo gallery per vehicle (URLs in Supabase Storage bucket)
  photo_1_url       text,           -- Front / Main View
  photo_1_alt       text,
  photo_2_url       text,           -- Side / Alternative View
  photo_2_alt       text,
  sort_order        integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

drop trigger if exists trg_vehicles_updated_at on public.vehicles;
create trigger trg_vehicles_updated_at
  before update on public.vehicles
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. bookings (Manual approval workflow + atomic overlap prevention)
-- ----------------------------------------------------------------------------
create table if not exists public.bookings (
  id                uuid primary key default gen_random_uuid(),
  reference_id      text not null unique,
  vehicle_id        uuid not null references public.vehicles(id) on delete restrict,
  customer_id       uuid not null references public.customers(id) on delete restrict,
  pickup_at         timestamptz not null,
  return_at         timestamptz not null,
  destination       text not null check (char_length(trim(destination)) >= 2),
  travel_purpose    text,
  additional_info   text,
  status            text not null default 'pending'
                      check (status in ('pending', 'confirmed', 'rejected', 'cancelled', 'completed')),
  expires_at        timestamptz,
  duration_hours    numeric(10, 2) not null check (duration_hours > 0),
  pricing_breakdown jsonb not null default '{}'::jsonb,
  estimated_total   numeric(10, 2) not null check (estimated_total >= 0),
  final_total       numeric(10, 2) check (final_total is null or final_total >= 0),
  admin_note        text,
  decided_by        uuid references auth.users(id) on delete set null,
  decided_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint chk_booking_dates check (return_at > pickup_at)
);

create index if not exists idx_bookings_vehicle_status on public.bookings (vehicle_id, status);
create index if not exists idx_bookings_status on public.bookings (status);
create index if not exists idx_bookings_reference on public.bookings (reference_id);
create index if not exists idx_bookings_dates on public.bookings (pickup_at, return_at);

-- Prevent overlapping CONFIRMED bookings for the same vehicle at the DB layer.
-- Pending bookings intentionally do NOT block vehicle availability permanently.
alter table public.bookings
  drop constraint if exists ex_no_overlapping_confirmed_bookings;

alter table public.bookings
  add constraint ex_no_overlapping_confirmed_bookings
  exclude using gist (
    vehicle_id with =,
    tstzrange(pickup_at, return_at, '[)') with &&
  )
  where (status = 'confirmed');

drop trigger if exists trg_bookings_updated_at on public.bookings;
create trigger trg_bookings_updated_at
  before update on public.bookings
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. payments (Offline ONLY: Cash / UPI — supports MULTIPLE entries per booking
--    for split Cash + UPI payments, advance + balance, and refunds.
--    Zero card, UPI PIN, or banking password columns.)
-- ----------------------------------------------------------------------------
create table if not exists public.payments (
  id              uuid primary key default gen_random_uuid(),
  booking_id      uuid not null references public.bookings(id) on delete cascade,
  entry_type      text not null default 'payment'
                    check (entry_type in ('payment', 'refund')),
  amount          numeric(10, 2) not null default 0 check (amount >= 0),
  method          text check (method is null or method in ('cash', 'upi')),
  status          text not null default 'unpaid'
                    check (status in ('unpaid', 'partially_paid', 'paid', 'refunded')),
  paid_at         timestamptz,
  transaction_ref text,
  notes           text,
  updated_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- If upgrading from the earlier single-row-per-booking schema, safely drop it
alter table public.payments
  drop constraint if exists uq_payments_booking;

alter table public.payments
  add column if not exists entry_type text not null default 'payment';

alter table public.payments
  drop constraint if exists payments_entry_type_check;

alter table public.payments
  add constraint payments_entry_type_check
  check (entry_type in ('payment', 'refund'));

create index if not exists idx_payments_booking_id on public.payments (booking_id, created_at desc);

drop trigger if exists trg_payments_updated_at on public.payments;
create trigger trg_payments_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();

-- Read-only per-booking payment rollup (respects RLS via security_invoker = true)
create or replace view public.booking_payment_totals
with (security_invoker = true) as
select
  b.id as booking_id,
  coalesce(sum(case when p.entry_type = 'payment' then p.amount else 0 end), 0)::numeric(10, 2) as total_paid,
  coalesce(sum(case when p.entry_type = 'refund' then p.amount else 0 end), 0)::numeric(10, 2) as total_refunded,
  (
    coalesce(sum(case when p.entry_type = 'payment' then p.amount else 0 end), 0)
    - coalesce(sum(case when p.entry_type = 'refund' then p.amount else 0 end), 0)
  )::numeric(10, 2) as net_paid,
  greatest(
    0,
    coalesce(b.final_total, b.estimated_total) - (
      coalesce(sum(case when p.entry_type = 'payment' then p.amount else 0 end), 0)
      - coalesce(sum(case when p.entry_type = 'refund' then p.amount else 0 end), 0)
    )
  )::numeric(10, 2) as balance_due,
  count(p.id) as entry_count
from public.bookings b
left join public.payments p on p.booking_id = b.id
group by b.id;

-- ----------------------------------------------------------------------------
-- 6. pricing_settings (Global defaults when vehicle_id is null, or overrides)
-- ----------------------------------------------------------------------------
create table if not exists public.pricing_settings (
  id                            uuid primary key default gen_random_uuid(),
  vehicle_id                    uuid unique references public.vehicles(id) on delete cascade,
  hourly_enabled                boolean not null default false,
  hourly_rate                   numeric(10, 2) check (hourly_rate is null or hourly_rate >= 0),
  daily_rate                    numeric(10, 2) check (daily_rate is null or daily_rate >= 0),
  min_booking_hours             integer not null default 24 check (min_booking_hours >= 1),
  extra_hour_rate               numeric(10, 2) not null default 0 check (extra_hour_rate >= 0),
  late_return_rate_per_hour     numeric(10, 2) not null default 0 check (late_return_rate_per_hour >= 0),
  promo_discount_percent        numeric(5, 2) not null default 0 check (promo_discount_percent >= 0 and promo_discount_percent <= 100),
  promo_label                   text,
  launch_offer_enabled          boolean not null default false,
  launch_offer_label            text,
  launch_offer_discount_percent numeric(5, 2) not null default 0 check (launch_offer_discount_percent >= 0 and launch_offer_discount_percent <= 100),
  pending_expiry_hours          integer not null default 24 check (pending_expiry_hours >= 1),
  updated_at                    timestamptz not null default now()
);

-- Ensure at most one global default row (vehicle_id IS NULL)
create unique index if not exists uq_pricing_global
  on public.pricing_settings ((vehicle_id is null))
  where (vehicle_id is null);

drop trigger if exists trg_pricing_settings_updated_at on public.pricing_settings;
create trigger trg_pricing_settings_updated_at
  before update on public.pricing_settings
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. business_settings (Singleton row id = 1)
-- ----------------------------------------------------------------------------
create table if not exists public.business_settings (
  id                   integer primary key default 1 check (id = 1),
  business_name        text not null default 'CHAKRA CARS',
  subtitle             text not null default 'CAR RENTALS',
  tagline              text not null default 'Self-Drive Car Rentals | 24/7 Services',
  phone_primary        text not null default '90004 90096',
  phone_secondary      text not null default '90007 80970',
  whatsapp_number      text not null default '919000490096',
  pickup_address       text not null default 'Saradanagar, Anantapur, Andhra Pradesh, India',
  city                 text not null default 'Anantapur',
  google_maps_url      text not null default 'https://www.google.com/maps/search/?api=1&query=Saradanagar+Anantapur+Andhra+Pradesh+India',
  about_text           text,
  rental_terms         text,
  payment_instructions text not null default 'Payments are collected offline only via Cash or UPI at the pickup location after booking approval. We never ask for UPI PINs, banking passwords, or card credentials online.',
  updated_at           timestamptz not null default now()
);

drop trigger if exists trg_business_settings_updated_at on public.business_settings;
create trigger trg_business_settings_updated_at
  before update on public.business_settings
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. booking_status_history (Immutable audit log of status transitions)
-- ----------------------------------------------------------------------------
create table if not exists public.booking_status_history (
  id         uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  old_status text,
  new_status text not null check (new_status in ('pending', 'confirmed', 'rejected', 'cancelled', 'completed')),
  changed_by uuid references auth.users(id) on delete set null,
  note       text,
  created_at timestamptz not null default now()
);

create index if not exists idx_status_history_booking on public.booking_status_history (booking_id, created_at desc);

-- Auto-record initial & subsequent status changes
create or replace function public.log_booking_status_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (tg_op = 'INSERT') then
    insert into public.booking_status_history (booking_id, old_status, new_status, changed_by, note)
    values (new.id, null, new.status, new.decided_by, 'Booking request submitted');
  elsif (new.status is distinct from old.status) then
    insert into public.booking_status_history (booking_id, old_status, new_status, changed_by, note)
    values (new.id, old.status, new.status, new.decided_by, coalesce(new.admin_note, 'Status updated'));
  end if;
  return new;
end;
$$;

revoke execute on function public.log_booking_status_change() from public, anon, authenticated;

drop trigger if exists trg_bookings_status_history on public.bookings;
create trigger trg_bookings_status_history
  after insert or update on public.bookings
  for each row execute function public.log_booking_status_change();

-- ----------------------------------------------------------------------------
-- Privacy-safe public RPC: returns ONLY confirmed date ranges (no PII)
-- ----------------------------------------------------------------------------
create or replace function public.get_vehicle_booked_slots(
  p_vehicle_id uuid,
  p_from       timestamptz default now(),
  p_to         timestamptz default (now() + interval '90 days')
)
returns table (
  pickup_at timestamptz,
  return_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select b.pickup_at, b.return_at
  from public.bookings b
  where b.vehicle_id = p_vehicle_id
    and b.status = 'confirmed'
    and b.return_at > p_from
    and b.pickup_at < p_to
  order by b.pickup_at asc;
$$;

revoke execute on function public.get_vehicle_booked_slots(uuid, timestamptz, timestamptz) from public;
grant execute on function public.get_vehicle_booked_slots(uuid, timestamptz, timestamptz) to anon, authenticated;
