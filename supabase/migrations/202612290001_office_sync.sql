begin;

create table public.office_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  days jsonb not null default '{}'::jsonb,
  custom_tasks jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.office_state enable row level security;
revoke all on public.office_state from anon;
grant select, insert, update, delete on public.office_state to authenticated;

create policy "Own office state"
  on public.office_state
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create index office_state_updated_at on public.office_state(updated_at desc);

commit;
