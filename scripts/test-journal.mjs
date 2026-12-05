import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';

const source = ts.transpile(readFileSync('src/journal-utils.ts', 'utf8'), { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 });
const {
  extractTags,
  extractTitleAndSnippet,
  noteStats,
  dateBucket,
  sanitizeNoteHtml,
  noteToMarkdown,
  sha256Hex,
} = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

// Pure utility tests
assert.deepEqual(extractTags('Morning reflection #Gratitude and #ideas #gratitude #ai-2026'), ['gratitude', 'ideas', 'ai-2026']);
assert.deepEqual(extractTitleAndSnippet('\n  My Journal Title  \nLine two\nLine three'), {
  title: 'My Journal Title',
  snippet: 'Line two · Line three',
});
assert.deepEqual(noteStats('Hello world from 1Life'), { words: 4, chars: 22, readMinutes: 1 });
assert.equal(dateBucket('2026-12-05T10:00:00Z', '2026-12-05'), 'Today');
assert.equal(dateBucket('2026-12-04T10:00:00Z', '2026-12-05'), 'Yesterday');
assert.equal(dateBucket('2026-12-01T10:00:00Z', '2026-12-05'), 'Previous 7 Days');
assert.equal(dateBucket('2026-11-20T10:00:00Z', '2026-12-05'), 'Previous 30 Days');
assert.equal(dateBucket('2026-09-01T10:00:00Z', '2026-12-05'), 'Earlier');

const dirty = '<h1 onclick="alert(1)">Title</h1><script>evil()</script><ul class="apple-checklist"><li data-checked="true">Done</li></ul><iframe src="javascript:alert(2)"></iframe><p>Safe</p>';
const clean = sanitizeNoteHtml(dirty);
assert.ok(!clean.includes('<script'));
assert.ok(!clean.includes('<iframe'));
assert.ok(!clean.includes('onclick'));
assert.ok(clean.includes('<ul class="apple-checklist">'));
assert.ok(clean.includes('<li data-checked="true">Done</li>'));
assert.ok(clean.includes('<h1>Title</h1>'));

const md = noteToMarkdown(
  {
    id: '1',
    folder_id: null,
    title: 'Daily Note',
    body_html: '',
    body_text: 'Daily Note\nContent line',
    tags: ['reflection'],
    pinned: false,
    locked: false,
    lock_hash: '',
    deleted_at: null,
    created_at: '2026-12-05T05:00:00Z',
    updated_at: '2026-12-05T05:00:00Z',
  },
  'Daily Journal'
);
assert.ok(md.includes('# Daily Note'));
assert.ok(md.includes('_Folder: Daily Journal_'));
assert.ok(md.includes('#reflection'));

const h1 = await sha256Hex('1234');
const h2 = await sha256Hex('1234');
const h3 = await sha256Hex('5678');
assert.equal(h1, h2);
assert.notEqual(h1, h3);

// SQL migration & RLS tests
const db = new PGlite();
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema public, auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
    insert into auth.users values ('${a}'),('${b}');`);
  for (const file of ['202610310001_foundation.sql', '202612050009_journal.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
  }

  const login = async id => db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${id}',false)`);
  const count = async (table, where = '') => Number((await db.query(`select count(*) as n from public.${table} ${where}`)).rows[0].n);

  // Anonymous denied
  await db.exec('reset role; set role anon;');
  await assert.rejects(() => db.query('select * from public.journal_notes'), /permission denied/);
  await assert.rejects(() => db.query('select * from public.journal_folders'), /permission denied/);

  // User A creates folders & notes
  await login(a);
  const folder = (await db.query(`insert into public.journal_folders(name, is_default) values ('Notes', true) returning id`)).rows[0].id;
  const note = (await db.query(
    `insert into public.journal_notes(folder_id, title, body_html, body_text, tags, pinned) values ('${folder}', 'First Note', '<p>Hello</p>', 'First Note\nHello', array['life'], true) returning id`
  )).rows[0].id;
  assert.equal(await count('journal_notes'), 1);

  // Update, soft-delete, restore, permanent delete
  await db.exec(`update public.journal_notes set title='Updated Note', deleted_at=now(), pinned=false where id='${note}'`);
  assert.equal(await count('journal_notes', 'where deleted_at is not null'), 1);
  await db.exec(`update public.journal_notes set deleted_at=null where id='${note}'`);
  assert.equal(await count('journal_notes', 'where deleted_at is null'), 1);

  // Cross-owner rejection & isolation for User B
  await assert.rejects(() => db.exec(`insert into public.journal_notes(user_id, title) values ('${b}', 'Spoofed')`), /row-level security/);
  await login(b);
  assert.equal(await count('journal_folders'), 0, 'B must not see A folders');
  assert.equal(await count('journal_notes'), 0, 'B must not see A notes');
  const updatedByB = await db.query(`update public.journal_notes set title='Hacked' where id='${note}' returning id`);
  assert.equal(updatedByB.rows.length, 0);
  const deletedByB = await db.query(`delete from public.journal_notes where id='${note}' returning id`);
  assert.equal(deletedByB.rows.length, 0);
  await assert.rejects(() => db.exec(`insert into public.journal_notes(folder_id, title) values ('${folder}', 'Cross-owner folder')`), /foreign key/);

  console.log('PASS: journal utilities, XSS sanitization, Apple Notes buckets, SQL schema, RLS isolation, and anonymous denial.');
} finally {
  await db.close();
}
