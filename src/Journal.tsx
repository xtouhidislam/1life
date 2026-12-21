import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, GripVertical, Plus, Settings2, Trash2, X } from 'lucide-react';
import { supabase } from './supabase';
import './journal.css';

type BoxType = 'text' | 'checklist' | 'bullet' | 'numbered' | 'mood' | 'habit';
type BoxSize = 'small' | 'medium' | 'wide' | 'full';
type JournalBox = { id: string; title: string; box_type: BoxType; position: number; size: BoxSize; settings: Record<string, unknown> };
type EntryContent = { text?: string; items?: { text: string; done: boolean }[]; mood?: string };

const DEFAULTS: Omit<JournalBox, 'id'>[] = [
  { title: 'Events', box_type: 'bullet', position: 0, size: 'medium', settings: {} },
  { title: 'Goals', box_type: 'text', position: 1, size: 'wide', settings: {} },
  { title: 'To-Do', box_type: 'checklist', position: 2, size: 'medium', settings: {} },
  { title: 'Notes', box_type: 'text', position: 3, size: 'wide', settings: {} },
  { title: 'Mood', box_type: 'mood', position: 4, size: 'small', settings: {} },
  { title: 'Gratitude', box_type: 'bullet', position: 5, size: 'medium', settings: {} },
  { title: 'Reflection', box_type: 'text', position: 6, size: 'full', settings: {} },
];
const BOX_TYPES: BoxType[] = ['text', 'checklist', 'bullet', 'numbered', 'mood', 'habit'];
const MOODS = ['Calm', 'Happy', 'Focused', 'Tired', 'Grateful', 'Stressed'];

function localKey(userId: string, key: string) { return `1life-journal-${userId}-${key}`; }
function dateKey(date: Date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
function sameDay(a: Date, b: Date) { return dateKey(a) === dateKey(b); }

export function Journal({ userId }: { userId: string }) {
  const [today] = useState(() => new Date());
  const [selected, setSelected] = useState(() => new Date());
  const [viewMonth, setViewMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [boxes, setBoxes] = useState<JournalBox[]>([]);
  const [entries, setEntries] = useState<Record<string, EntryContent>>({});
  const [entryDates, setEntryDates] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const dirtyRef = useRef(new Set<string>());
  const saveTimer = useRef<number | null>(null);
  const dragId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        if (supabase) {
          let { data, error } = await supabase.from('journal_box_configs').select('*').eq('user_id', userId).order('position');
          if (error) throw error;
          if (!data?.length) {
            const seeded = DEFAULTS.map((box, index) => ({ ...box, position: index, user_id: userId }));
            const created = await supabase.from('journal_box_configs').insert(seeded).select('*');
            if (created.error) throw created.error;
            data = created.data;
          }
          if (active) setBoxes((data ?? []).map(row => ({ ...row, settings: row.settings ?? {} })).sort((a,b) => a.position-b.position));
        } else {
          const saved = localStorage.getItem(localKey(userId, 'boxes'));
          const fallback = saved ? JSON.parse(saved) as JournalBox[] : DEFAULTS.map((box, i) => ({ ...box, id: `local-${i}` }));
          if (active) setBoxes(fallback);
        }
      } catch {
        const fallback = DEFAULTS.map((box, i) => ({ ...box, id: `local-${i}` }));
        if (active) setBoxes(fallback);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [userId]);

  useEffect(() => {
    let active = true;
    async function loadEntries() {
      const key = dateKey(selected);
      if (supabase) {
        try {
          const { data, error } = await supabase.from('journal_entries').select('box_id,entry_date,content').eq('user_id', userId);
          if (error) throw error;
          if (!active) return;
          const dates = new Set<string>();
          const forDate: Record<string, EntryContent> = {};
          data?.forEach(row => {
            dates.add(row.entry_date);
            if (row.entry_date === key) forDate[row.box_id] = row.content as EntryContent;
          });
          setEntryDates(dates);
          setEntries(forDate);
        } catch {
          setEntryDates(new Set());
          setEntries(readLocalEntries(userId, key));
        }
      } else {
        setEntryDates(readLocalEntryDates(userId));
        setEntries(readLocalEntries(userId, key));
      }
    }
    void loadEntries();
    return () => { active = false; };
  }, [selected, userId]);

  function readLocalEntries(userId: string, key: string) {
    try { return JSON.parse(localStorage.getItem(localKey(userId, `entry-${key}`)) ?? '{}') as Record<string, EntryContent>; }
    catch { return {}; }
  }
  function readLocalEntryDates(userId: string) {
    const dates = new Set<string>();
    for (let i=0; i<localStorage.length; i++) {
      const key = localStorage.key(i) ?? '';
      const prefix = localKey(userId, 'entry-');
      if (key.startsWith(prefix)) dates.add(key.slice(prefix.length));
    }
    return dates;
  }

  async function persistEntry(date: Date, boxId: string, content: EntryContent) {
    const key = dateKey(date);
    setSaveState('saving');
    try {
      if (supabase) {
        const { error } = await supabase.from('journal_entries').upsert(
          { user_id: userId, entry_date: key, box_id: boxId, content },
          { onConflict: 'user_id,entry_date,box_id' }
        );
        if (error) throw error;
      } else {
        const current = readLocalEntries(userId, key);
        current[boxId] = content;
        localStorage.setItem(localKey(userId, `entry-${key}`), JSON.stringify(current));
      }
      setEntryDates(prev => new Set(prev).add(key));
      dirtyRef.current.delete(`${key}:${boxId}`);
      setSaveState('saved');
    } catch {
      const current = readLocalEntries(userId, key);
      current[boxId] = content;
      try {
        localStorage.setItem(localKey(userId, `entry-${key}`), JSON.stringify(current));
        setEntryDates(prev => new Set(prev).add(key));
        dirtyRef.current.delete(`${key}:${boxId}`);
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }
  }

  function updateEntry(boxId: string, content: EntryContent) {
    setEntries(prev => ({ ...prev, [boxId]: content }));
    dirtyRef.current.add(`${dateKey(selected)}:${boxId}`);
    setSaveState('saving');
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { void persistEntry(selected, boxId, content); }, 650);
  }

  async function persistConfig(nextBoxes: JournalBox[]) {
    setSaveState('saving');
    try {
      if (supabase) {
        for (const box of nextBoxes) {
          const payload = { user_id: userId, title: box.title, box_type: box.box_type, position: box.position, size: box.size, settings: box.settings };
          if (box.id.startsWith('local-')) {
            const { data, error } = await supabase.from('journal_box_configs').insert(payload).select('*').single();
            if (error) throw error;
            if (data?.id) box.id = data.id;
          } else {
            const { error } = await supabase.from('journal_box_configs').update(payload).eq('id', box.id).eq('user_id', userId);
            if (error) throw error;
          }
        }
      } else {
        localStorage.setItem(localKey(userId, 'boxes'), JSON.stringify(nextBoxes));
      }
      setSaveState('saved');
    } catch {
      try {
        localStorage.setItem(localKey(userId, 'boxes'), JSON.stringify(nextBoxes));
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }
  }

  async function addBox(title: string, type: BoxType, size: BoxSize) {
    const box: JournalBox = { id: `local-${crypto.randomUUID?.() ?? Date.now()}`, title, box_type: type, position: boxes.length, size, settings: {} };
    const next = [...boxes, box];
    setBoxes(next);
    setEditorOpen(false);
    await persistConfig(next);
  }

  async function deleteBox(id: string) {
    const next = boxes.filter(box => box.id !== id).map((box, index) => ({ ...box, position: index }));
    setBoxes(next);
    try {
      if (supabase) {
        const { error } = await supabase.from('journal_box_configs').delete().eq('id', id).eq('user_id', userId);
        if (error) throw error;
      }
      localStorage.setItem(localKey(userId, 'boxes'), JSON.stringify(next));
      setSaveState('saved');
    } catch {
      try {
        localStorage.setItem(localKey(userId, 'boxes'), JSON.stringify(next));
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }
  }

  async function renameBox(id: string, title: string) {
    if (!title.trim()) return;
    const next = boxes.map(box => box.id === id ? { ...box, title: title.trim() } : box);
    setBoxes(next);
    setEditingTitle(null);
    await persistConfig(next);
  }

  async function changeBox(id: string, patch: Partial<JournalBox>) {
    const next = boxes.map(box => box.id === id ? { ...box, ...patch } : box);
    setBoxes(next);
    await persistConfig(next);
  }

  function reorder(targetId: string) {
    if (!dragId.current || dragId.current === targetId) return;
    const source = boxes.findIndex(box => box.id === dragId.current);
    const target = boxes.findIndex(box => box.id === targetId);
    if (source < 0 || target < 0) return;
    const next = [...boxes];
    const [moved] = next.splice(source, 1);
    next.splice(target, 0, moved);
    const positioned = next.map((box, index) => ({ ...box, position: index }));
    setBoxes(positioned);
    void persistConfig(positioned);
  }

  const calendar = useMemo(() => {
    const first = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1);
    const start = new Date(first);
    start.setDate(first.getDate() - first.getDay());
    return Array.from({ length: 42 }, (_, i) => {
      const date = new Date(start);
      date.setDate(start.getDate() + i);
      return date;
    });
  }, [viewMonth]);

  function selectDate(date: Date) {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const currentKey = dateKey(selected);
    for (const dirtyKey of Array.from(dirtyRef.current)) {
      const [entryKey, boxId] = dirtyKey.split(':');
      if (entryKey === currentKey && entries[boxId]) void persistEntry(selected, boxId, entries[boxId]);
    }
    setSelected(date);
    setViewMonth(new Date(date.getFullYear(), date.getMonth(), 1));
  }
  function shiftMonth(delta: number) { setViewMonth(prev => new Date(prev.getFullYear(), prev.getMonth()+delta, 1)); }

  const completed = boxes.filter(box => box.box_type === 'checklist').reduce((total, box) => {
    const items = entries[box.id]?.items ?? [];
    return total + items.filter(item => item.done).length;
  }, 0);

  return (
    <div className="journal-shell">
      <div className="journal-toolbar">
        <button type="button" className="journal-add" onClick={() => setEditorOpen(true)}><Plus size={15}/> Add box</button>
        <span className={`save-status ${saveState}`} role="status">
          {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : <><Check size={13}/> Saved</>}
        </span>
      </div>
      {editorOpen && <BoxEditor onClose={() => setEditorOpen(false)} onAdd={addBox}/>}
      <div className="open-journal">
        <section className="journal-page calendar-page" aria-label="Monthly calendar">
          <div className="calendar-heading">
            <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)}><ChevronLeft size={18}/></button>
            <h2>{viewMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</h2>
            <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)}><ChevronRight size={18}/></button>
          </div>
          <button type="button" className="today-button" onClick={() => selectDate(new Date())}>Today</button>
          <div className="calendar-grid" role="grid">
            {['S','M','T','W','T','F','S'].map((day, i) => <span className="weekday" key={`${day}-${i}`}>{day}</span>)}
            {calendar.map(date => {
              const key = dateKey(date);
              const inMonth = date.getMonth() === viewMonth.getMonth();
              return (
                <button
                  type="button"
                  key={key}
                  className={`calendar-day ${inMonth ? '' : 'outside'} ${sameDay(date, selected) ? 'selected' : ''} ${sameDay(date, today) ? 'today' : ''}`}
                  onClick={() => selectDate(date)}
                  aria-label={date.toLocaleDateString('en-US', { dateStyle: 'full' })}
                  aria-pressed={sameDay(date, selected)}
                >
                  <span>{date.getDate()}</span>
                  {entryDates.has(key) && <i className="entry-dot" aria-label="Journal entry"/>}
                </button>
              );
            })}
          </div>
          <div className="calendar-doodle" aria-hidden="true"><span>✦</span><b>one day at a time</b></div>
        </section>

        <section className="journal-page daily-page" aria-label="Daily journal">
          <div className="daily-heading">
            <div>
              <span>{selected.toLocaleDateString('en-US', { weekday: 'long' })}</span>
              <h2>{selected.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}</h2>
            </div>
            {completed > 0 && <span className="completion-chip">{completed} done</span>}
          </div>
          {loading ? <div className="journal-loading">Opening the page…</div> : (
            <div className="journal-boxes">
              {boxes.map(box => (
                <article
                  key={box.id}
                  className={`journal-box size-${box.size} type-${box.box_type}`}
                  draggable
                  onDragStart={() => { dragId.current = box.id; }}
                  onDragOver={event => event.preventDefault()}
                  onDrop={() => reorder(box.id)}
                >
                  <header>
                    <GripVertical className="drag-grip" size={14}/>
                    {editingTitle === box.id
                      ? <input className="box-title-input" defaultValue={box.title} autoFocus onBlur={event => void renameBox(box.id, event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void renameBox(box.id, event.currentTarget.value); if (event.key === 'Escape') setEditingTitle(null); }}/>
                      : <button type="button" className="box-title" onClick={() => setEditingTitle(box.id)}>{box.title}</button>}
                    <div className="box-controls">
                      <label className="box-size-control" title="Box size">
                        <Settings2 size={12}/>
                        <select aria-label={`Size for ${box.title}`} value={box.size} onChange={event => void changeBox(box.id, { size: event.target.value as BoxSize })}>
                          <option value="small">Small</option><option value="medium">Medium</option><option value="wide">Wide</option><option value="full">Full</option>
                        </select>
                      </label>
                      <button type="button" aria-label={`Delete ${box.title}`} onClick={() => void deleteBox(box.id)}><Trash2 size={12}/></button>
                    </div>
                  </header>
                  <JournalBoxContent box={box} content={entries[box.id] ?? {}} onChange={content => updateEntry(box.id, content)} />
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function JournalBoxContent({ box, content, onChange }: { box: JournalBox; content: EntryContent; onChange: (content: EntryContent) => void }) {
  if (box.box_type === 'text') {
    return <textarea value={content.text ?? ''} aria-label={box.title} placeholder="Write something…" onChange={event => onChange({ text: event.target.value })}/>;
  }
  if (box.box_type === 'mood') {
    return <div className="mood-picker" role="radiogroup" aria-label={box.title}>{MOODS.map((mood, i) => <button type="button" key={mood} role="radio" aria-checked={content.mood === mood} className={content.mood === mood ? 'active' : ''} onClick={() => onChange({ mood })}><span>{['◡','☻','●','☁','♡','~'][i]}</span><small>{mood}</small></button>)}</div>;
  }
  const items = content.items ?? [];
  const checklist = box.box_type === 'checklist';
  const habit = box.box_type === 'habit';
  function setItems(next: { text: string; done: boolean }[]) { onChange({ items: next }); }
  return <div className={checklist ? 'journal-list checklist' : habit ? 'journal-list habit-list' : 'journal-list'}>
    {items.map((item, index) => <div className="journal-list-row" key={index}>
      {checklist || habit ? <button type="button" className={item.done ? 'list-check done' : 'list-check'} aria-label={item.done ? 'Mark incomplete' : 'Mark complete'} onClick={() => setItems(items.map((value,i) => i === index ? { ...value, done: !value.done } : value))}>{item.done && <Check size={11}/>}</button>
        : <span className="list-marker">{box.box_type === 'numbered' ? `${index+1}.` : '•'}</span>}
      <input value={item.text} aria-label={`${box.title} item ${index+1}`} onChange={event => setItems(items.map((value,i) => i === index ? { ...value, text: event.target.value } : value))}/>
      <button type="button" className="remove-list-item" aria-label={`Remove item ${index+1}`} onClick={() => setItems(items.filter((_,i) => i !== index))}><X size={11}/></button>
    </div>)}
    <button type="button" className="add-list-item" onClick={() => setItems([...items, { text: '', done: false }])}><Plus size={12}/> Add {habit ? 'habit' : 'item'}</button>
  </div>;
}

function BoxEditor({ onClose, onAdd }: { onClose: () => void; onAdd: (title: string, type: BoxType, size: BoxSize) => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<BoxType>('text');
  const [size, setSize] = useState<BoxSize>('medium');
  return <form className="box-editor" onSubmit={event => { event.preventDefault(); if (title.trim()) void onAdd(title.trim(), type, size); }}>
    <input required value={title} onChange={event => setTitle(event.target.value)} placeholder="New section title" aria-label="New section title"/>
    <select value={type} onChange={event => setType(event.target.value as BoxType)} aria-label="Box type">{BOX_TYPES.map(value => <option key={value} value={value}>{value[0].toUpperCase()+value.slice(1)}</option>)}</select>
    <select value={size} onChange={event => setSize(event.target.value as BoxSize)} aria-label="Box size"><option value="small">Small</option><option value="medium">Medium</option><option value="wide">Wide</option><option value="full">Full</option></select>
    <button type="submit" className="journal-add">Add</button><button type="button" className="editor-close" aria-label="Close" onClick={onClose}><X size={14}/></button>
  </form>;
}
