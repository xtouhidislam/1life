begin;

create table public.journal_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create index journal_folders_owner on public.journal_folders(user_id, created_at);

create table public.journal_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  folder_id uuid,
  title text not null default '' check (length(title) <= 200),
  body_html text not null default '' check (length(body_html) <= 200000),
  body_text text not null default '' check (length(body_text) <= 100000),
  tags text[] not null default '{}',
  pinned boolean not null default false,
  locked boolean not null default false,
  lock_hash text not null default '' check (length(lock_hash) <= 128),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (folder_id, user_id) references public.journal_folders(id, user_id) on delete set null
);
create index journal_notes_owner_updated on public.journal_notes(user_id, deleted_at, updated_at desc);
create index journal_notes_owner_folder on public.journal_notes(user_id, folder_id);

do $$
declare table_name text;
begin
  foreach table_name in array array['journal_folders','journal_notes'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from anon', table_name);
    execute format('grant select, insert, update, delete on public.%I to authenticated', table_name);
    execute format('create policy "Own records only" on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', table_name);
  end loop;
end $$;

commit;
