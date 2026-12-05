-- crews-sync: stable keys, audit log, private table, and a public view with RLS.
-- REVIEW BEFORE APPLY. Apply through CI only. Additive: no drops, no deletes, no data rewrite.
-- Assumes eg_intern_crews has: id, crew_name, country, region, state_province, city, town, status,
-- latitude, longitude, source_sheet, source_row, exposure. The DO block below stops the migration if not.

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
  from unnest(array['id','crew_name','country','region','state_province','city','town','status','latitude','longitude','source_sheet','source_row','exposure']) c
  where not exists (select 1 from information_schema.columns where table_schema='public' and table_name='eg_intern_crews' and column_name=c);
  if missing is not null then raise exception 'eg_intern_crews is missing columns: %', missing; end if;
end $$;

-- 1) stable identity and geocoding provenance
alter table public.eg_intern_crews
  add column if not exists sheet_uid uuid,
  add column if not exists name_norm text,
  add column if not exists country_norm text,
  add column if not exists geo_source text,          -- sheet | manual | nominatim | icmbio ...
  add column if not exists geo_confidence numeric;

create unique index if not exists eg_intern_crews_sheet_uid_key on public.eg_intern_crews (sheet_uid) where sheet_uid is not null;
create index if not exists eg_intern_crews_name_country_idx on public.eg_intern_crews (name_norm, country_norm);

-- 2) sensitive data lives in its own table, service role only
create table if not exists public.eg_crew_private (
  crew_id uuid primary key references public.eg_intern_crews(id),
  phone text,
  email text,
  members text,
  updated_at timestamptz not null default now()
);
alter table public.eg_crew_private enable row level security;
revoke all on public.eg_crew_private from anon, authenticated;
-- no policies on purpose: only the service role (edge function) can read or write it.
-- If managers must read it from the app, add: create policy ... using (is_manager()) with the project's own helper.

-- 3) audit log
create table if not exists public.eg_crews_sync_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  method text not null,
  summary jsonb
);
alter table public.eg_crews_sync_log enable row level security;
revoke all on public.eg_crews_sync_log from anon, authenticated;

-- 4) RLS on the crews table: public clients never read the base table directly
alter table public.eg_intern_crews enable row level security;
-- Existing policies are left as they are. Check them with:
--   select policyname, roles, cmd, qual from pg_policies where tablename = 'eg_intern_crews';
-- and drop any policy that lets anon read columns beyond the view below.

-- 5) the only public door: a view with safe columns and only rows marked for public maps
create or replace view public.eg_crews_public as
  select id, crew_name, country, region, state_province, city, town, status, latitude, longitude, geo_source
  from public.eg_intern_crews
  where exposure = 'public' and latitude is not null and longitude is not null;
-- view runs with the owner's rights, so anon can read the view without a policy on the base table
grant select on public.eg_crews_public to anon, authenticated;
