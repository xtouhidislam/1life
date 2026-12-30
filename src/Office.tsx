import { useEffect, useMemo, useRef, useState } from 'react';
import { BriefcaseBusiness, Download, FileText, Minus, Plus, RotateCcw, StickyNote, Upload } from 'lucide-react';
import { dhakaDate } from './task-utils';
import { supabase } from './supabase';
import './office.css';

type DayRecord = {
  counts: Record<string, number>;
  notes: string;
};
type OfficeData = {
  days: Record<string, DayRecord>;
  customTasks: string[];
};

const officeTasks = [
  'KYC Verified',
  'Hubspot Replies',
  'Hubspot Tickets Created',
  'WhatsApp Replies',
  'Telegram Replies',
  'Meta Replies',
  'Discord Replies',
  'Calls',
];

const storageKey = (userId: string) => `1life-office-${userId}`;

function emptyData(): OfficeData {
  return { days: {}, customTasks: [] };
}

function dateAdd(date: string, amount: number) {
  const value = new Date(`${date}T12:00:00`);
  value.setDate(value.getDate() + amount);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

function mondayFor(date: string) {
  const value = new Date(`${date}T12:00:00`);
  const day = value.getDay();
  value.setDate(value.getDate() - (day === 0 ? 6 : day - 1));
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

function monthStart(date: string) {
  return `${date.slice(0, 7)}-01`;
}

function monthEnd(date: string) {
  const value = new Date(`${date.slice(0, 7)}-01T12:00:00`);
  value.setMonth(value.getMonth() + 1, 0);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

function displayDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export function Office({ userId }: { userId: string }) {
  const [today, setToday] = useState(dhakaDate());
  const [selectedDate, setSelectedDate] = useState(dhakaDate());
  const [period, setPeriod] = useState<'today' | 'week' | 'month'>('week');
  const [data, setData] = useState<OfficeData>(emptyData);
  const [customName, setCustomName] = useState('');
  const [notice, setNotice] = useState('');
  const [syncStatus, setSyncStatus] = useState<'loading' | 'synced' | 'local' | 'error'>('loading');
  const importInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    try {
      const saved = localStorage.getItem(storageKey(userId));
      const localData = saved ? JSON.parse(saved) as OfficeData : emptyData();
      if (saved) setData(localData);
    } catch {
      setData(emptyData());
    }

    if (!supabase) {
      setSyncStatus('local');
      return;
    }
    const cloud = supabase;

    setSyncStatus('loading');
    cloud
      .from('office_state')
      .select('days,custom_tasks,updated_at')
      .eq('user_id', userId)
      .maybeSingle()
      .then(async ({ data: cloudRow, error }) => {
        if (!active) return;
        if (error) {
          setSyncStatus('error');
          setNotice(error.message);
          return;
        }

        const saved = localStorage.getItem(storageKey(userId));
        let localData = emptyData();
        try {
          if (saved) localData = JSON.parse(saved) as OfficeData;
        } catch {
          localData = emptyData();
        }

        if (cloudRow) {
          const cloudData: OfficeData = {
            days: (cloudRow.days as OfficeData['days']) ?? {},
            customTasks: (cloudRow.custom_tasks as string[]) ?? [],
          };
          const mergedCustomTasks = Array.from(new Set([...cloudData.customTasks, ...localData.customTasks]));
          const mergedDays = { ...localData.days, ...cloudData.days };
          const merged = { days: mergedDays, customTasks: mergedCustomTasks };
          setData(merged);
          localStorage.setItem(storageKey(userId), JSON.stringify(merged));
          setSyncStatus('synced');
        } else if (localData.customTasks.length || Object.keys(localData.days).length) {
          setData(localData);
          const { error: uploadError } = await cloud
            .from('office_state')
            .upsert({ user_id: userId, days: localData.days, custom_tasks: localData.customTasks }, { onConflict: 'user_id' });
          setSyncStatus(uploadError ? 'error' : 'synced');
          if (uploadError) setNotice(uploadError.message);
        } else {
          setData(emptyData());
          setSyncStatus('synced');
        }
      });

    const channel = cloud
      .channel(`office-state-${userId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'office_state',
        filter: `user_id=eq.${userId}`,
      }, payload => {
        if (!active) return;
        const row = payload.new as { days?: OfficeData['days']; custom_tasks?: string[] } | null;
        if (!row) return;
        const next: OfficeData = {
          days: row.days ?? {},
          customTasks: row.custom_tasks ?? [],
        };
        setData(next);
        localStorage.setItem(storageKey(userId), JSON.stringify(next));
        setSyncStatus('synced');
      })
      .subscribe();

    return () => {
      active = false;
      void cloud.removeChannel(channel);
    };
  }, [userId]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = dhakaDate();
      setToday(previous => previous === next ? previous : next);
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  function save(next: OfficeData) {
    setData(next);
    localStorage.setItem(storageKey(userId), JSON.stringify(next));
    if (!supabase) {
      setSyncStatus('local');
      return;
    }
    setSyncStatus('synced');
    void supabase
      .from('office_state')
      .upsert({ user_id: userId, days: next.days, custom_tasks: next.customTasks }, { onConflict: 'user_id' })
      .then(({ error }) => {
        if (error) {
          setSyncStatus('error');
          setNotice(error.message);
        }
      });
  }

  function exportBackup() {
    const backup = {
      app: '1life',
      feature: 'office',
      version: 1,
      exportedAt: new Date().toISOString(),
      data,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `1life-office-${dhakaDate()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice('Office backup downloaded.');
  }

  async function importBackup(file: File) {
    try {
      const backup = JSON.parse(await file.text()) as {
        feature?: string;
        data?: OfficeData;
      };
      if (backup.feature !== 'office' || !backup.data?.days || !Array.isArray(backup.data.customTasks)) {
        throw new Error('This is not a valid 1Life Office backup.');
      }
      save({ days: backup.data.days, customTasks: backup.data.customTasks });
      setNotice('Office backup restored and saved to the cloud.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The Office backup could not be restored.');
    } finally {
      if (importInput.current) importInput.current.value = '';
    }
  }

  function updateCount(task: string, change: number) {
    const day = data.days[selectedDate] ?? { counts: {}, notes: '' };
    const current = day.counts[task] ?? 0;
    const nextValue = Math.max(0, current + change);
    save({
      ...data,
      days: {
        ...data.days,
        [selectedDate]: {
          ...day,
          counts: { ...day.counts, [task]: nextValue },
        },
      },
    });
  }

  function updateNotes(value: string) {
    const day = data.days[selectedDate] ?? { counts: {}, notes: '' };
    save({
      ...data,
      days: {
        ...data.days,
        [selectedDate]: { ...day, notes: value },
      },
    });
  }

  function addCustomTask() {
    const name = customName.trim();
    if (!name) return;
    if (data.customTasks.some(task => task.toLowerCase() === name.toLowerCase())) {
      setNotice('That custom task already exists.');
      return;
    }
    save({ ...data, customTasks: [...data.customTasks, name] });
    setCustomName('');
    setNotice(`"${name}" added.`);
  }

  function removeCustomTask(task: string) {
    save({ ...data, customTasks: data.customTasks.filter(item => item !== task) });
  }

  const allTasks = [...officeTasks, ...data.customTasks];
  const day = data.days[selectedDate] ?? { counts: {}, notes: '' };

  const dates = useMemo(() => {
    let start: string;
    let end: string;
    if (period === 'today') {
      start = today;
      end = today;
    } else if (period === 'week') {
      start = mondayFor(today);
      end = dateAdd(start, 6);
    } else {
      start = monthStart(today);
      end = monthEnd(today);
    }
    const result: string[] = [];
    for (let cursor = start; cursor <= end; cursor = dateAdd(cursor, 1)) {
      result.push(cursor);
    }
    return result;
  }, [period, today]);

  function totalFor(task: string) {
    return dates.reduce((sum, date) => sum + (data.days[date]?.counts[task] ?? 0), 0);
  }

  function exportPng() {
    const width = Math.max(900, (allTasks.length + 2) * 118);
    const cell = 118;
    const height = 170 + dates.length * 42;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#1f2a24';
    context.font = '700 22px Arial';
    context.fillText('Office work report', 36, 42);
    context.fillStyle = '#748078';
    context.font = '14px Arial';
    context.fillText(`${period === 'today' ? 'Daily' : period === 'week' ? 'Weekly' : 'Monthly'} report · ${displayDate(dates[0])}${dates.length > 1 ? ` to ${displayDate(dates[dates.length - 1])}` : ''}`, 36, 68);

    const columns = ['Date', ...allTasks, 'Notes'];
    let x = 36;
    const y = 95;
    context.font = '700 12px Arial';
    columns.forEach((column, index) => {
      const columnWidth = index === 0 ? 150 : index === columns.length - 1 ? 170 : cell;
      context.fillStyle = '#edf3ea';
      context.fillRect(x, y, columnWidth, 38);
      context.fillStyle = '#52624f';
      context.fillText(column.length > 17 ? `${column.slice(0, 16)}…` : column, x + 8, y + 24);
      x += columnWidth;
    });

    dates.forEach((date, rowIndex) => {
      x = 36;
      const rowY = y + 38 + rowIndex * 42;
      context.fillStyle = rowIndex % 2 ? '#fafbf8' : '#ffffff';
      context.fillRect(x, rowY, width - 72, 42);
      const record = data.days[date];
      const columnWidths = [150, ...allTasks.map(() => cell), 170];
      ['Date', ...allTasks, 'Notes'].forEach((_, columnIndex) => {
        const columnWidth = columnWidths[columnIndex];
        context.strokeStyle = '#edf0e8';
        context.strokeRect(x, rowY, columnWidth, 42);
        context.fillStyle = '#27352f';
        context.font = columnIndex === 0 ? '600 12px Arial' : '14px Arial';
        const value = columnIndex === 0
          ? displayDate(date)
          : columnIndex === columns.length - 1
            ? (record?.notes ?? '').replace(/\r?\n/g, ' ').slice(0, 24)
            : String(record?.counts[allTasks[columnIndex - 1]] ?? 0);
        context.fillText(value, x + 8, rowY + 27);
        x += columnWidth;
      });
    });

    const link = document.createElement('a');
    link.download = `office-report-${period}-${today}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  function exportPdf() {
    document.body.classList.add('office-printing');
    window.print();
    window.setTimeout(() => document.body.classList.remove('office-printing'), 500);
  }

  return (
    <div className="office-page">
      <div className="office-toolbar">
        <div className="office-period-tabs" aria-label="Report period">
          {(['today', 'week', 'month'] as const).map(value => (
            <button key={value} type="button" aria-pressed={period === value} onClick={() => setPeriod(value)}>
              {value === 'today' ? 'Today' : value === 'week' ? 'This week' : 'This month'}
            </button>
          ))}
        </div>
        <div className="office-export-actions">
          <button type="button" className="office-secondary" onClick={exportBackup}><Download size={15}/> Backup</button>
          <button type="button" className="office-secondary" onClick={() => importInput.current?.click()}><Upload size={15}/> Restore</button>
          <input
            ref={importInput}
            type="file"
            accept=".json,application/json"
            className="office-import-input"
            onChange={event => {
              const file = event.target.files?.[0];
              if (file) void importBackup(file);
            }}
          />
          <button type="button" className="office-secondary" onClick={exportPng}><Download size={15}/> Export image</button>
          <button type="button" className="office-primary" onClick={exportPdf}><FileText size={15}/> Export PDF</button>
        </div>
      </div>
      {notice && <p className="office-notice" role="status">{notice}</p>}
      {syncStatus !== 'loading' && (
        <p className="office-notice" role="status">
          {syncStatus === 'synced' ? 'Synced to cloud.' : syncStatus === 'local' ? 'Saved locally.' : 'Cloud sync failed.'}
        </p>
      )}

      <section className="office-counter-card" aria-labelledby="office-counter-heading">
        <div className="office-card-heading">
          <div>
            <span className="office-eyebrow">DAILY COUNTER</span>
            <h2 id="office-counter-heading">{selectedDate === today ? 'Today' : displayDate(selectedDate)}</h2>
          </div>
          <label className="office-date-field">
            Date
            <input type="date" value={selectedDate} onChange={event => setSelectedDate(event.target.value)} max={today}/>
          </label>
        </div>

        <div className="office-counter-grid">
          {allTasks.map(task => (
            <article className="office-counter" key={task}>
              <div className="office-counter-title">
                <span>{task}</span>
                {data.customTasks.includes(task) && (
                  <button type="button" aria-label={`Remove ${task}`} onClick={() => removeCustomTask(task)}>×</button>
                )}
              </div>
              <div className="office-stepper">
                <button type="button" aria-label={`Decrease ${task}`} onClick={() => updateCount(task, -1)} disabled={(day.counts[task] ?? 0) === 0}>
                  <Minus size={16}/>
                </button>
                <strong>{day.counts[task] ?? 0}</strong>
                <button type="button" aria-label={`Increase ${task}`} onClick={() => updateCount(task, 1)}>
                  <Plus size={16}/>
                </button>
              </div>
            </article>
          ))}
        </div>

        <div className="office-custom-row">
          <div className="office-custom-input">
            <BriefcaseBusiness size={16}/>
            <input
              value={customName}
              onChange={event => setCustomName(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') addCustomTask(); }}
              placeholder="Add a custom office task"
              aria-label="Custom office task"
            />
            <button type="button" onClick={addCustomTask} disabled={!customName.trim()}><Plus size={15}/> Add</button>
          </div>
          <label className="office-notes">
            <span><StickyNote size={15}/> Daily notes</span>
            <textarea value={day.notes} onChange={event => updateNotes(event.target.value)} placeholder="Write a note or manually add a task note…"/>
          </label>
        </div>
      </section>

      <section className="office-report-card" aria-labelledby="office-report-heading">
        <div className="office-report-heading">
          <div>
            <span className="office-eyebrow">{period === 'today' ? 'DAILY VIEW' : period === 'week' ? 'WEEKLY VIEW' : 'MONTHLY VIEW'}</span>
            <h2 id="office-report-heading">Office activity report</h2>
          </div>
          <button type="button" className="office-reset" onClick={() => setPeriod(period)}><RotateCcw size={14}/> {period === 'today' ? displayDate(today) : period === 'week' ? 'This week' : 'This month'}</button>
        </div>

        <div className="office-table-wrap">
          <table className="office-table">
            <thead>
              <tr>
                <th>Date</th>
                {allTasks.map(task => <th key={task}>{task}</th>)}
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {dates.map(date => (
                <tr key={date} className={date === today ? 'today-row' : undefined}>
                  <td>{displayDate(date)}</td>
                  {allTasks.map(task => <td key={task}>{data.days[date]?.counts[task] ?? 0}</td>)}
                  <td className="office-note-cell">{data.days[date]?.notes || '—'}</td>
                </tr>
              ))}
              <tr className="office-total-row">
                <th>Total</th>
                {allTasks.map(task => <td key={task}>{totalFor(task)}</td>)}
                <td/>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
