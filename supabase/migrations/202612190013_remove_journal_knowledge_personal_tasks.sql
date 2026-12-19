begin;

-- 1. Remove My Tasks (personal_tasks / personal_subtasks; keep focus_logs.session_type for Focus Pomodoro counts)
drop function if exists public.personal_task_focus_stats();
drop function if exists public.reorder_personal_subtasks(uuid, uuid[]);
drop function if exists public.reorder_personal_tasks(uuid[]);

drop index if exists public.focus_logs_owner_subtask_date;
drop index if exists public.focus_logs_owner_task_date;

alter table if exists public.focus_logs
  drop constraint if exists focus_logs_personal_subtask_owner_fk,
  drop constraint if exists focus_logs_personal_task_owner_fk,
  drop constraint if exists focus_logs_subtask_requires_task,
  drop column if exists personal_subtask_id,
  drop column if exists personal_task_id;

drop table if exists public.personal_subtasks;
drop table if exists public.personal_tasks;

-- 2. Remove Journal (journal_notes / journal_folders)
drop table if exists public.journal_notes;
drop table if exists public.journal_folders;

-- 3. Remove Knowledge (knowledge_* tables, functions, and reading_logs.book_id)
drop function if exists public.install_knowledge_plan(date);
drop function if exists public.knowledge_plan_status();
drop function if exists public.knowledge_list(text, text, text, text, boolean, integer);
drop function if exists public.knowledge_state();
drop function if exists public.knowledge_daily_items();
drop function if exists public.log_book_reading(uuid, date, integer, uuid);
drop function if exists public.save_knowledge_book(jsonb, uuid);
drop function if exists public.archive_knowledge(uuid, boolean, boolean);
drop function if exists public.set_knowledge_progress(uuid, text);
drop function if exists public.review_knowledge(uuid, boolean);
drop function if exists public.import_knowledge(jsonb);
drop function if exists public.save_knowledge_item(jsonb, uuid);

drop index if exists public.reading_owner_book;

alter table if exists public.reading_logs
  drop column if exists book_id;

drop table if exists public.knowledge_plan_settings;
drop table if exists public.knowledge_online_catalog;
drop table if exists public.knowledge_daily;
drop table if exists public.knowledge_progress;
drop table if exists public.knowledge_books;
drop table if exists public.knowledge_items;

commit;
