begin;

create function public.delete_task_template(p_template_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then raise exception 'Sign in first'; end if;

  perform 1
  from public.task_templates
  where id = p_template_id and user_id = owner_id
  for update;
  if not found then raise exception 'Target not found.'; end if;

  update public.task_items
  set template_id = null
  where template_id = p_template_id and user_id = owner_id;

  delete from public.task_templates
  where id = p_template_id and user_id = owner_id;
end;
$$;
revoke all on function public.delete_task_template(uuid) from public, anon;
grant execute on function public.delete_task_template(uuid) to authenticated;

commit;
