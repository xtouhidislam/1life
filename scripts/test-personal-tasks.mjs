import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';

try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema public, auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
    insert into auth.users values ('${a}'), ('${b}');`);

  for (const name of ['202610310001_foundation.sql', '202610310002_tasks.sql', '202610310003_dashboard.sql', '202612080010_personal_tasks.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'));
  }

  const login = async id => db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${id}',false)`);
  const count = async (table, where = '') => Number((await db.query(`select count(*) as n from public.${table} ${where}`)).rows[0].n);
  await login(a);

  const today = (await db.query("select ((now() at time zone 'Asia/Dhaka')::date)::text as date")).rows[0].date;
  const taskA = (await db.query("insert into public.personal_tasks(title) values ('Study') returning id")).rows[0].id;
  const taskB = (await db.query("insert into public.personal_tasks(title) values ('Office') returning id")).rows[0].id;
  const subtaskA = (await db.query(`insert into public.personal_subtasks(task_id,title) values ('${taskA}','Read') returning id`)).rows[0].id;
  const subtaskB = (await db.query(`insert into public.personal_subtasks(task_id,title) values ('${taskA}','Practice') returning id`)).rows[0].id;

  await db.exec(`insert into public.focus_logs(user_id,entry_date,title,minutes,session_type,personal_task_id)
      values ('${a}','${today}','Category focus',10,'pomodoro','${taskA}');
    insert into public.focus_logs(user_id,entry_date,title,minutes,session_type,personal_task_id,personal_subtask_id)
      values ('${a}','${today}','Reading pomo',25,'pomodoro','${taskA}','${subtaskA}'),
             ('${a}','${today}','Reading timer',5,'stopwatch','${taskA}','${subtaskA}'),
             ('${a}','${today}','Office pomo',8,'pomodoro','${taskB}');`);

  const stats = (await db.query('select * from public.personal_task_focus_stats()')).rows;
  const category = stats.find(row => row.task_id === taskA && row.subtask_id === null);
  const child = stats.find(row => row.subtask_id === subtaskA);
  assert.equal(Number(category.total_minutes), 40, 'Category totals combine direct and subtask sessions');
  assert.equal(Number(category.total_pomodoros), 2);
  assert.equal(Number(category.today_minutes), 40);
  assert.equal(Number(category.week_minutes), 40);
  assert.equal(Number(category.month_minutes), 40);
  assert.equal(Number(child.total_minutes), 30);
  assert.equal(Number(child.total_pomodoros), 1);

  await db.exec(`select public.reorder_personal_tasks(array['${taskB}','${taskA}']::uuid[]);
    select public.reorder_personal_subtasks('${taskA}', array['${subtaskB}','${subtaskA}']::uuid[]);`);
  assert.deepEqual((await db.query('select id from public.personal_tasks order by position')).rows.map(row => row.id), [taskB, taskA]);
  assert.deepEqual((await db.query(`select id from public.personal_subtasks where task_id='${taskA}' order by position`)).rows.map(row => row.id), [subtaskB, subtaskA]);
  await assert.rejects(() => db.exec(`select public.reorder_personal_tasks(array['${taskA}','${taskA}']::uuid[])`), /Invalid task order/);
  await assert.rejects(() => db.exec(`select public.reorder_personal_subtasks('${taskA}', array['${subtaskA}']::uuid[])`), /subtask list changed/);

  await assert.rejects(() => db.exec(`insert into public.focus_logs(user_id,entry_date,title,minutes,personal_subtask_id)
    values ('${a}','${today}','Missing parent link',1,'${subtaskA}')`), /check constraint/);
  await assert.rejects(() => db.exec(`insert into public.focus_logs(user_id,entry_date,title,minutes,personal_task_id,personal_subtask_id)
    values ('${a}','${today}','Mismatched parent',1,'${taskB}','${subtaskA}')`), /foreign key/);
  await login(b);
  const foreignTask = (await db.query("insert into public.personal_tasks(title) values ('B private') returning id")).rows[0].id;
  await login(a);
  await assert.rejects(() => db.exec(`insert into public.personal_subtasks(user_id,task_id,title)
    values ('${a}','${foreignTask}','Cross-owner task')`), /foreign key/);
  await assert.rejects(() => db.exec(`insert into public.personal_tasks(user_id,title)
    values ('${b}','Cross-owner category')`), /row-level security/);

  await db.exec(`delete from public.personal_subtasks where id='${subtaskA}'`);
  assert.equal(await count('focus_logs', `where title in ('Reading pomo','Reading timer') and personal_task_id='${taskA}' and personal_subtask_id is null`), 2, 'Deleting a subtask preserves focus history and its category link');
  await db.exec(`delete from public.personal_tasks where id='${taskA}'`);
  assert.equal(await count('focus_logs', `where title in ('Category focus','Reading pomo','Reading timer') and personal_task_id is null and personal_subtask_id is null`), 3, 'Deleting a category preserves focus history');

  await login(b);
  assert.equal(await count('personal_tasks'), 1, 'Another account cannot read task categories');
  assert.equal(await count('personal_subtasks'), 0, 'Another account cannot read subtasks');
  assert.equal(await count('focus_logs'), 0, 'Another account cannot read focus history');
  await assert.rejects(() => db.exec(`select public.reorder_personal_tasks(array['${taskB}']::uuid[])`), /Invalid task order/);

  await db.exec("reset role; set role anon; select set_config('request.jwt.claim.sub','',false)");
  await assert.rejects(() => db.exec('select * from public.personal_tasks'), /permission denied/);
  await assert.rejects(() => db.exec('select public.personal_task_focus_stats()'), /permission denied/);
  console.log('PASS: personal task RLS; subtask ownership; task-linked focus stats; period totals; validated reordering; preserved focus history on delete; anonymous denial.');
} finally {
  await db.close();
}
