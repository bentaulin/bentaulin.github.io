create table if not exists public.wealth_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  entry_date date not null,
  category text not null check (char_length(category) between 1 and 80),
  amount numeric(14, 2) not null check (amount between -999999999999.99 and 999999999999.99),
  created_at timestamptz not null default now()
);

create table if not exists public.hikes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  location text check (location is null or char_length(location) <= 200),
  hike_date date not null,
  elevation_m integer check (elevation_m is null or elevation_m between 0 and 10000),
  notes text check (notes is null or char_length(notes) <= 2000),
  created_at timestamptz not null default now()
);

create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  target_date date not null,
  description text check (description is null or char_length(description) <= 2000),
  created_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  due_date date,
  category text check (category is null or char_length(category) <= 80),
  completed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.countdowns (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  target_date date not null,
  description text check (description is null or char_length(description) <= 2000),
  created_at timestamptz not null default now()
);

create table if not exists public.dashboard_links (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 80),
  url text not null check (char_length(url) <= 2000 and url ~ '^https://'),
  created_at timestamptz not null default now()
);

create index if not exists wealth_entries_owner_date_idx on public.wealth_entries (owner_id, entry_date desc);
create index if not exists hikes_owner_date_idx on public.hikes (owner_id, hike_date desc);
create index if not exists goals_owner_date_idx on public.goals (owner_id, target_date);
create index if not exists tasks_owner_date_idx on public.tasks (owner_id, due_date);
create index if not exists countdowns_owner_date_idx on public.countdowns (owner_id, target_date);
create index if not exists dashboard_links_owner_created_idx on public.dashboard_links (owner_id, created_at);

grant usage on schema public to authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'wealth_entries',
    'hikes',
    'goals',
    'tasks',
    'countdowns',
    'dashboard_links'
  ]
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('drop policy if exists dashboard_owner_all on public.%I', table_name);
    execute format(
      'create policy dashboard_owner_all on public.%I for all to authenticated using (owner_id = (select auth.uid()) and public.is_dashboard_owner()) with check (owner_id = (select auth.uid()) and public.is_dashboard_owner())',
      table_name
    );
    execute format('grant select, insert, update, delete on public.%I to authenticated', table_name);
  end loop;
end
$$;
