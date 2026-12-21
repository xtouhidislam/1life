begin;

create table public.journal_box_configs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 80),
  box_type text not null check (box_type in ('text','checklist','bullet','numbered','mood','habit')),
  position integer not null default 0,
  size text not null default 'medium' check (size in ('small','medium','wide','full')),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  entry_date date not null,
  box_id uuid not null,
  content jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (box_id, user_id) references public.journal_box_configs(id, user_id) on delete cascade,
  unique (user_id, entry_date, box_id)
);

create index journal_entries_owner_date on public.journal_entries(user_id, entry_date);
create index journal_entries_owner_box on public.journal_entries(user_id, box_id);

alter table public.journal_box_configs enable row level security;
alter table public.journal_entries enable row level security;
revoke all on public.journal_box_configs, public.journal_entries from anon;
grant select, insert, update, delete on public.journal_box_configs, public.journal_entries to authenticated;

create policy "Own journal box configs" on public.journal_box_configs
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Own journal entries" on public.journal_entries
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;
