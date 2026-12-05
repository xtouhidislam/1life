const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    const user = { id: '11111111-1111-4111-8111-111111111111', email: 'test@example.com', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const access_token = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', Buffer.from(JSON.stringify({ sub: user.id, exp, role: 'authenticated' })).toString('base64url'), 'signature'].join('.');
    await page.addInitScript(({ user, exp, access_token }) => {
      localStorage.setItem('sb-pvsvswcfolyyjhzggbrx-auth-token', JSON.stringify({ access_token, refresh_token: 'test', expires_at: exp, expires_in: 3600, token_type: 'bearer', user }));
    }, { user, exp, access_token });

    let folders = [];
    let notes = [];
    let serial = 0;
    let missingMigration = false;

    await page.route('https://pvsvswcfolyyjhzggbrx.supabase.co/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      const name = url.pathname.split('/').pop();
      const send = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

      if (url.pathname.includes('/auth/')) return send(user);
      if (name === 'profiles') return send({ id: user.id });
      if (name === 'dashboard_summary') {
        return send({ today: '2026-12-05', week_start: '2026-11-30', month_start: '2026-12-01', currency: 'BDT', tracking_start: '2026-12-01', monthly_score: 0, targets_today: 0, targets_done: 0, weekly_tasks: 0, weekly_pages: 0, weekly_minutes: 0, weekly_spent: 0, weekly_budget: null, weekly_remaining: null, opening_balance: null, monthly_income: 0, monthly_expenses: 0, monthly_balance: null, daily_progress: [], timed_tasks: [], schedule: [] });
      }
      if (name === 'journal_folders') {
        if (missingMigration) return send({ code: 'PGRST205', message: 'Table missing' }, 404);
        const id = url.searchParams.get('id')?.replace('eq.', '');
        if (method === 'GET') return send(folders);
        if (method === 'POST') {
          const payload = request.postDataJSON();
          const list = Array.isArray(payload) ? payload : [payload];
          const created = list.map(row => ({ ...row, id: `folder-${++serial}`, created_at: new Date().toISOString() }));
          folders.push(...created);
          return send(Array.isArray(payload) ? created : created[0], 201);
        }
        if (method === 'PATCH') {
          const f = folders.find(x => x.id === id);
          Object.assign(f, request.postDataJSON());
          return send(f);
        }
        if (method === 'DELETE') {
          folders = folders.filter(x => x.id !== id);
          return send({ id });
        }
      }
      if (name === 'journal_notes') {
        if (missingMigration) return send({ code: 'PGRST205', message: 'Table missing' }, 404);
        const id = url.searchParams.get('id')?.replace('eq.', '');
        const idFilter = url.searchParams.get('id')?.startsWith('in.(')
          ? url.searchParams.get('id').slice(4, -1).split(',')
          : null;
        if (method === 'GET') return send(notes);
        if (method === 'POST') {
          const d = request.postDataJSON();
          const now = new Date().toISOString();
          const created = {
            id: `note-${++serial}`,
            folder_id: d.folder_id ?? null,
            title: d.title ?? 'New Note',
            body_html: d.body_html ?? '',
            body_text: d.body_text ?? '',
            tags: d.tags ?? [],
            pinned: !!d.pinned,
            locked: false,
            lock_hash: '',
            deleted_at: null,
            created_at: now,
            updated_at: now,
          };
          notes.unshift(created);
          return send(created, 201);
        }
        if (method === 'PATCH') {
          const n = notes.find(x => x.id === id);
          Object.assign(n, request.postDataJSON());
          return send(n);
        }
        if (method === 'DELETE') {
          if (idFilter) notes = notes.filter(x => !idFilter.includes(x.id));
          else notes = notes.filter(x => x.id !== id);
          return send({ id });
        }
      }
      return send([]);
    });

    await page.goto('http://127.0.0.1:5173/');
    await page.getByRole('button', { name: 'Journal', exact: true }).click();
    await page.getByRole('heading', { name: 'All Notes', exact: true }).waitFor();

    // 1. Create folder
    await page.getByRole('button', { name: 'New folder', exact: true }).click();
    await page.getByLabel('Folder name', { exact: true }).fill('Ideas');
    await page.getByRole('button', { name: 'Save folder', exact: true }).click();
    await page.getByRole('heading', { name: 'Ideas', exact: true }).waitFor();

    // 2. Create note, edit rich content + checklist + tag
    await page.getByRole('button', { name: 'New note', exact: true }).first().click();
    const editor = page.getByRole('textbox', { name: 'Note content', exact: true });
    await editor.click();
    await page.keyboard.type('Weekend Reflection\nFelt calm and focused today. #gratitude');
    await page.getByRole('button', { name: 'Checklist', exact: true }).click();
    await page.keyboard.type('Review goals');
    await page.waitForTimeout(600);

    assert.equal(notes.length, 1);
    assert.ok(notes[0].title.includes('Weekend Reflection'));
    assert.ok(notes[0].tags.includes('gratitude'));
    assert.ok(notes[0].body_html.includes('apple-checklist'));

    // Toggle checklist item by clicking its left circle
    const checkLi = editor.locator('ul.apple-checklist > li').first();
    const box = await checkLi.boundingBox();
    await page.mouse.click(box.x + 8, box.y + box.height / 2);
    await page.waitForTimeout(550);
    assert.equal(await checkLi.getAttribute('data-checked'), 'true');

    // 3. Pin note
    await page.getByRole('button', { name: 'Pin note', exact: true }).click();
    assert.equal(notes[0].pinned, true);
    await page.locator('.notes-group-label', { hasText: 'Pinned' }).waitFor();

    // 4. Lock and unlock note
    await page.getByRole('button', { name: 'Lock note', exact: true }).click();
    await page.getByLabel('Passcode', { exact: true }).fill('2468');
    await page.locator('dialog').getByRole('button', { name: 'Lock note', exact: true }).click();
    await page.getByRole('heading', { name: 'This note is locked.', exact: true }).waitFor();
    await page.getByLabel('Note passcode', { exact: true }).fill('2468');
    await page.getByRole('button', { name: 'Unlock Note', exact: true }).click();
    await editor.waitFor();

    // 5. Search & tag filter
    await page.getByLabel('Search notes', { exact: true }).fill('Weekend');
    await page.locator('.journal-note-card').first().waitFor();
    await page.getByLabel('Clear search', { exact: true }).click();

    // 6. Soft delete -> Recently Deleted -> Restore -> Soft delete -> Permanent delete
    await page.getByRole('button', { name: 'Delete note', exact: true }).click();
    await page.getByRole('button', { name: /Recently Deleted/ }).click();
    await page.locator('.journal-note-card').first().click();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    assert.equal(notes[0].deleted_at, null);

    await page.getByRole('button', { name: /All Notes/ }).click();
    await page.locator('.journal-note-card').first().click();
    await page.getByRole('button', { name: 'Delete note', exact: true }).click();
    await page.getByRole('button', { name: /Recently Deleted/ }).click();
    await page.locator('.journal-note-card').first().click();
    await page.getByRole('button', { name: 'Delete permanently', exact: true }).click();
    await page.getByRole('button', { name: 'Delete Permanently', exact: true }).click();
    assert.equal(notes.length, 0);

    // 7. Mobile viewport overflow check
    await page.getByRole('button', { name: /All Notes/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Journal list must fit mobile');
    await page.getByRole('button', { name: 'New note', exact: true }).first().click();
    await page.getByRole('textbox', { name: 'Note content', exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Journal editor must fit mobile');

    // 8. Local fallback when migration 009 hasn't been run yet
    await page.setViewportSize({ width: 1440, height: 900 });
    missingMigration = true;
    await page.reload();
    await page.getByRole('button', { name: 'Journal', exact: true }).click();
    await page.getByText('Saved locally · Run migration 009 for cloud').waitFor();
    await page.getByRole('button', { name: 'New note', exact: true }).first().click();
    await page.getByRole('textbox', { name: 'Note content', exact: true }).click();
    await page.keyboard.type('Local fallback works');
    await page.waitForTimeout(550);
    await page.locator('.journal-note-card', { hasText: 'Local fallback works' }).waitFor();

    assert.deepEqual(errors, []);
    console.log('PASS (mock API + local fallback): folders, Apple Notes rich editor & checklist toggle, pin, lock/unlock, search, Recently Deleted restore/permanent delete, mobile layout, local fallback, zero browser errors.');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
