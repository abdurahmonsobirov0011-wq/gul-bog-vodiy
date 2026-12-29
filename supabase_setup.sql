-- =====================================================================
-- Mening Bog'im & Tog'li Vodiy — Supabase Database & Storage Setup
-- Run this entire script ONCE in: Supabase Dashboard -> SQL Editor -> Run
-- =====================================================================

-- 1) Orders table: each customer gets a unique link (?id=slug)
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  image_url text not null,
  image_path text,
  caption text not null default 'every light in this valley was waiting for you',
  sky_text text not null default 'for you',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Keep updated_at fresh on updates
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists orders_touch_updated on public.orders;
create trigger orders_touch_updated
  before update on public.orders
  for each row execute function public.touch_updated_at();

-- 2) Enable Row Level Security (RLS)
alter table public.orders enable row level security;

-- Public can READ orders (needed for customers opening ?id=123)
drop policy if exists "Public can read orders" on public.orders;
create policy "Public can read orders"
  on public.orders for select
  to anon, authenticated
  using (true);

-- Only authenticated admin users can CREATE / UPDATE / DELETE orders
drop policy if exists "Admin can insert orders" on public.orders;
create policy "Admin can insert orders"
  on public.orders for insert
  to authenticated
  with check (true);

drop policy if exists "Admin can update orders" on public.orders;
create policy "Admin can update orders"
  on public.orders for update
  to authenticated
  using (true)
  with check (true);

drop policy if exists "Admin can delete orders" on public.orders;
create policy "Admin can delete orders"
  on public.orders for delete
  to authenticated
  using (true);

-- 3) Public Storage bucket for portrait photos
insert into storage.buckets (id, name, public)
values ('portraits', 'portraits', true)
on conflict (id) do update set public = true;

-- Public read access to portrait photos
drop policy if exists "Public read portraits" on storage.objects;
create policy "Public read portraits"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'portraits');

-- Only authenticated admin can upload / replace / delete portrait files
drop policy if exists "Admin upload portraits" on storage.objects;
create policy "Admin upload portraits"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'portraits');

drop policy if exists "Admin update portraits" on storage.objects;
create policy "Admin update portraits"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'portraits');

drop policy if exists "Admin delete portraits" on storage.objects;
create policy "Admin delete portraits"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'portraits');
