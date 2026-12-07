begin;

create table public.personal_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 120),
  color text not null default '#66845c' check (color ~ '^#[0-9a-fA-F]{6}$'),
  icon text not null default 'Folder' check (icon in ('Folder','Briefcase','BookOpen','GraduationCap','Code2','Dumbbell','Heart','Lightbulb','Wallet')),
  position integer not null default 0 check (position >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);
create index personal_tasks_owner_position on public.personal_tasks(user_id, position, created_at);

create table public.personal_subtasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  task_id uuid not null,
  title text not null check (length(trim(title)) between 1 and 200),
  position integer not null default 0 check (position >= 0),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (task_id, user_id) references public.personal_tasks(id, user_id) on delete cascade,
  unique (id, user_id),
  unique (id, task_id, user_id)
);
create index personal_subtasks_owner_task_position on public.personal_subtasks(user_id, task_id, position, created_at);

alter table public.focus_logs
  add column session_type text not null default 'manual'
    check (session_type in ('pomodoro','stopwatch','manual')),
  add column personal_task_id uuid,
  add column personal_subtask_id uuid,
  add constraint focus_logs_subtask_requires_task
    check (personal_subtask_id is null or personal_task_id is not null),
  add constraint focus_logs_personal_subtask_owner_fk
    foreign key (personal_subtask_id, personal_task_id, user_id)
    references public.personal_subtasks(id, task_id, user_id)
    on delete set null (personal_subtask_id),
  add constraint focus_logs_personal_task_owner_fk
    foreign key (personal_task_id, user_id)
    references public.personal_tasks(id, user_id)
    on delete set null (personal_task_id);
create index focus_logs_owner_task_date on public.focus_logs(user_id, personal_task_id, personal_subtask_id, entry_date);
create index focus_logs_owner_subtask_date on public.focus_logs(user_id, personal_subtask_id, entry_date);

do $$
declare table_name text;
begin
  foreach table_name in array array['personal_tasks','personal_subtasks'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from anon', table_name);
    execute format('grant select, insert, update, delete on public.%I to authenticated', table_name);
    execute format('create policy "Own records only" on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', table_name);
  end loop;
end $$;

create function public.reorder_personal_tasks(p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  item_count integer := coalesce(cardinality(p_ids), 0);
begin
  if owner_id is null then raise exception 'Sign in first'; end if;
  if item_count <> (select count(*) from public.personal_tasks where user_id = owner_id) then
    raise exception 'The task list changed. Refresh and try again.';
  end if;
  if array_position(coalesce(p_ids, '{}'::uuid[]), null) is not null
    or (select count(distinct id) from unnest(coalesce(p_ids, '{}'::uuid[])) as requested(id)) <> item_count
    or exists (
      select 1 from unnest(coalesce(p_ids, '{}'::uuid[])) as requested(id)
      where not exists (select 1 from public.personal_tasks t where t.id = requested.id and t.user_id = owner_id)
    )
  then
    raise exception 'Invalid task order.';
  end if;

  update public.personal_tasks t
  set position = requested.ordinality::integer - 1, updated_at = now()
  from unnest(coalesce(p_ids, '{}'::uuid[])) with ordinality as requested(id, ordinality)
  where t.id = requested.id and t.user_id = owner_id;
end;
$$;
revoke all on function public.reorder_personal_tasks(uuid[]) from public, anon;
grant execute on function public.reorder_personal_tasks(uuid[]) to authenticated;

create function public.reorder_personal_subtasks(p_task_id uuid, p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  item_count integer := coalesce(cardinality(p_ids), 0);
begin
  if owner_id is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.personal_tasks t where t.id = p_task_id and t.user_id = owner_id) then
    raise exception 'Task not found.';
  end if;
  if item_count <> (select count(*) from public.personal_subtasks s where s.user_id = owner_id and s.task_id = p_task_id) then
    raise exception 'The subtask list changed. Refresh and try again.';
  end if;
  if array_position(coalesce(p_ids, '{}'::uuid[]), null) is not null
    or (select count(distinct id) from unnest(coalesce(p_ids, '{}'::uuid[])) as requested(id)) <> item_count
    or exists (
      select 1 from unnest(coalesce(p_ids, '{}'::uuid[])) as requested(id)
      where not exists (select 1 from public.personal_subtasks s where s.id = requested.id and s.user_id = owner_id and s.task_id = p_task_id)
    )
  then
    raise exception 'Invalid subtask order.';
  end if;

  update public.personal_subtasks s
  set position = requested.ordinality::integer - 1, updated_at = now()
  from unnest(coalesce(p_ids, '{}'::uuid[])) with ordinality as requested(id, ordinality)
  where s.id = requested.id and s.user_id = owner_id and s.task_id = p_task_id;
end;
$$;
revoke all on function public.reorder_personal_subtasks(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_personal_subtasks(uuid, uuid[]) to authenticated;

create function public.personal_task_focus_stats()
returns table (
  task_id uuid,
  subtask_id uuid,
  total_minutes bigint,
  total_pomodoros bigint,
  today_minutes bigint,
  today_pomodoros bigint,
  week_minutes bigint,
  week_pomodoros bigint,
  month_minutes bigint,
  month_pomodoros bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with dates as (
    select
      (now() at time zone 'Asia/Dhaka')::date as today,
      date_trunc('week', now() at time zone 'Asia/Dhaka')::date as week_start,
      date_trunc('month', now() at time zone 'Asia/Dhaka')::date as month_start
  ),
  subtask_stats as (
    select
      s.task_id,
      s.id as subtask_id,
      coalesce(sum(f.minutes), 0)::bigint as total_minutes,
      count(f.id) filter (where f.session_type = 'pomodoro')::bigint as total_pomodoros,
      coalesce(sum(f.minutes) filter (where f.entry_date = d.today), 0)::bigint as today_minutes,
      count(f.id) filter (where f.entry_date = d.today and f.session_type = 'pomodoro')::bigint as today_pomodoros,
      coalesce(sum(f.minutes) filter (where f.entry_date between d.week_start and d.today), 0)::bigint as week_minutes,
      count(f.id) filter (where f.entry_date between d.week_start and d.today and f.session_type = 'pomodoro')::bigint as week_pomodoros,
      coalesce(sum(f.minutes) filter (where f.entry_date between d.month_start and d.today), 0)::bigint as month_minutes,
      count(f.id) filter (where f.entry_date between d.month_start and d.today and f.session_type = 'pomodoro')::bigint as month_pomodoros
    from public.personal_subtasks s
    cross join dates d
    left join public.focus_logs f on f.personal_subtask_id = s.id and f.user_id = s.user_id
    where s.user_id = auth.uid()
    group by s.task_id, s.id
  ),
  direct_task_stats as (
    select
      f.personal_task_id as task_id,
      coalesce(sum(f.minutes), 0)::bigint as total_minutes,
      count(f.id) filter (where f.session_type = 'pomodoro')::bigint as total_pomodoros,
      coalesce(sum(f.minutes) filter (where f.entry_date = d.today), 0)::bigint as today_minutes,
      count(f.id) filter (where f.entry_date = d.today and f.session_type = 'pomodoro')::bigint as today_pomodoros,
      coalesce(sum(f.minutes) filter (where f.entry_date between d.week_start and d.today), 0)::bigint as week_minutes,
      count(f.id) filter (where f.entry_date between d.week_start and d.today and f.session_type = 'pomodoro')::bigint as week_pomodoros,
      coalesce(sum(f.minutes) filter (where f.entry_date between d.month_start and d.today), 0)::bigint as month_minutes,
      count(f.id) filter (where f.entry_date between d.month_start and d.today and f.session_type = 'pomodoro')::bigint as month_pomodoros
    from public.focus_logs f
    cross join dates d
    where f.user_id = auth.uid()
      and f.personal_task_id is not null
      and f.personal_subtask_id is null
    group by f.personal_task_id
  ),
  subtask_task_stats as (
    select
      s.task_id,
      sum(s.total_minutes)::bigint as total_minutes,
      sum(s.total_pomodoros)::bigint as total_pomodoros,
      sum(s.today_minutes)::bigint as today_minutes,
      sum(s.today_pomodoros)::bigint as today_pomodoros,
      sum(s.week_minutes)::bigint as week_minutes,
      sum(s.week_pomodoros)::bigint as week_pomodoros,
      sum(s.month_minutes)::bigint as month_minutes,
      sum(s.month_pomodoros)::bigint as month_pomodoros
    from subtask_stats s
    group by s.task_id
  ),
  task_stats as (
    select
      t.id as task_id,
      null::uuid as subtask_id,
      (coalesce(subtasks.total_minutes, 0) + coalesce(direct.total_minutes, 0))::bigint as total_minutes,
      (coalesce(subtasks.total_pomodoros, 0) + coalesce(direct.total_pomodoros, 0))::bigint as total_pomodoros,
      (coalesce(subtasks.today_minutes, 0) + coalesce(direct.today_minutes, 0))::bigint as today_minutes,
      (coalesce(subtasks.today_pomodoros, 0) + coalesce(direct.today_pomodoros, 0))::bigint as today_pomodoros,
      (coalesce(subtasks.week_minutes, 0) + coalesce(direct.week_minutes, 0))::bigint as week_minutes,
      (coalesce(subtasks.week_pomodoros, 0) + coalesce(direct.week_pomodoros, 0))::bigint as week_pomodoros,
      (coalesce(subtasks.month_minutes, 0) + coalesce(direct.month_minutes, 0))::bigint as month_minutes,
      (coalesce(subtasks.month_pomodoros, 0) + coalesce(direct.month_pomodoros, 0))::bigint as month_pomodoros
    from public.personal_tasks t
    left join subtask_task_stats subtasks on subtasks.task_id = t.id
    left join direct_task_stats direct on direct.task_id = t.id
    where t.user_id = auth.uid()
  )
  select * from task_stats
  union all
  select * from subtask_stats;
$$;
revoke all on function public.personal_task_focus_stats() from public, anon;
grant execute on function public.personal_task_focus_stats() to authenticated;

commit;
