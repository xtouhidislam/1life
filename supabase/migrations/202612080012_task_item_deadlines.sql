begin;

alter table public.task_items
  add column deadline date,
  add constraint task_items_deadline_after_task_date
    check (deadline is null or deadline >= task_date);

commit;
