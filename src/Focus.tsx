import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ChevronRight,
  Clock,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Square,
  Timer,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { supabase } from './supabase';
import { Modal } from './Modal';
import { dhakaDate } from './task-utils';
import './focus.css';

type FocusEntry = {
  id: string;
  entry_date: string;
  title: string;
  minutes: number;
  created_at?: string;
  session_type?: 'pomodoro' | 'stopwatch' | 'manual';
  personal_task_id?: string | null;
  personal_subtask_id?: string | null;
};

type FocusMode = 'pomo' | 'stopwatch';
type FocusSessionType = 'pomodoro' | 'stopwatch' | 'manual';
type TimerPhase = 'idle' | 'running' | 'paused';
type PersonalFocusTask = {
  id: string;
  title: string;
  color: string;
  subtasks: { id: string; title: string }[];
};
type TodayTask = { title: string; color: string };
type SavedTimer = {
  mode: FocusMode;
  phase: TimerPhase;
  targetSeconds: number;
  accumulatedMs: number;
  startedAt: number | null;
  label: string;
  personalTaskId: string | null;
  personalSubtaskId: string | null;
};

const STORAGE_KEY = '1life_focus_timer_v1';
const SETTINGS_KEY = '1life_focus_settings_v1';

function isPersonalTaskMigrationMissing(error: unknown): boolean {
  const e = error as { message?: string; code?: string };
  return ['42703', 'PGRST204'].includes(e?.code ?? '')
    || /personal_tasks|personal_subtasks|personal_task_id|personal_subtask_id|session_type/i.test(e?.message ?? '');
}

const errorMessage = (error: unknown) => {
  const e = error as { message?: string; code?: string };
  if (isPersonalTaskMigrationMissing(error)) {
    return 'Personal task focus tracking needs the 202612080010_personal_tasks.sql migration. Apply it in Supabase to enable task links.';
  }
  return ['PGRST202', 'PGRST205', '42P01'].includes(e?.code ?? '')
    ? 'Focus setup is needed. Run 202610310003_dashboard.sql in Supabase SQL Editor, then retry.'
    : e?.message || 'Unable to connect. Please try again.';
};

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDurationParts(totalMinutes: number): { hours: number; mins: number } {
  const safe = Math.max(0, Math.round(totalMinutes));
  return { hours: Math.floor(safe / 60), mins: safe % 60 };
}

function formatShortDuration(minutes: number): string {
  const { hours, mins } = formatDurationParts(minutes);
  if (hours > 0 && mins > 0) return `${hours}h${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

function groupDateLabel(date: string, today: string): string {
  if (date === today) return 'Today';
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatTimeRange(entry: FocusEntry): string {
  if (!entry.created_at) return `${entry.minutes}m session`;
  const end = new Date(entry.created_at);
  if (Number.isNaN(end.getTime())) return `${entry.minutes}m session`;
  const endDay = dhakaDate(end);
  if (endDay !== entry.entry_date) {
    return new Date(`${entry.entry_date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  const start = new Date(end.getTime() - entry.minutes * 60_000);
  const fmt = (d: Date) =>
    d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: false });
  return `${fmt(start)} - ${fmt(end)}`;
}

function playCompletionChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.5);
    });
  } catch {
    // Ignore audio context restrictions.
  }
}

function loadSettings(): { pomoMinutes: number; soundOn: boolean } {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { pomoMinutes: 25, soundOn: true };
    const parsed = JSON.parse(raw) as { pomoMinutes?: number; soundOn?: boolean };
    const pomoMinutes = Number(parsed.pomoMinutes);
    return {
      pomoMinutes: Number.isInteger(pomoMinutes) && pomoMinutes >= 1 && pomoMinutes <= 180 ? pomoMinutes : 25,
      soundOn: parsed.soundOn !== false,
    };
  } catch {
    return { pomoMinutes: 25, soundOn: true };
  }
}

function loadSavedTimer(defaultMinutes: number): SavedTimer {
  const fallback: SavedTimer = {
    mode: 'pomo',
    phase: 'idle',
    targetSeconds: defaultMinutes * 60,
    accumulatedMs: 0,
    startedAt: null,
    label: '',
    personalTaskId: null,
    personalSubtaskId: null,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SavedTimer>;
    if (!parsed || (parsed.mode !== 'pomo' && parsed.mode !== 'stopwatch')) return fallback;
    return {
      mode: parsed.mode,
      phase: parsed.phase === 'running' || parsed.phase === 'paused' ? parsed.phase : 'idle',
      targetSeconds: typeof parsed.targetSeconds === 'number' && parsed.targetSeconds >= 60 ? parsed.targetSeconds : defaultMinutes * 60,
      accumulatedMs: typeof parsed.accumulatedMs === 'number' && parsed.accumulatedMs >= 0 ? parsed.accumulatedMs : 0,
      startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : null,
      label: typeof parsed.label === 'string' ? parsed.label : '',
      personalTaskId: typeof parsed.personalTaskId === 'string' ? parsed.personalTaskId : null,
      personalSubtaskId: typeof parsed.personalSubtaskId === 'string' ? parsed.personalSubtaskId : null,
    };
  } catch {
    return fallback;
  }
}

function personalTargetValue(taskId?: string | null, subtaskId?: string | null): string {
  if (subtaskId) return `subtask:${subtaskId}`;
  if (taskId) return `task:${taskId}`;
  return '';
}

function personalTargetIds(value: string, tasks: PersonalFocusTask[]): { taskId: string | null; subtaskId: string | null } {
  if (value.startsWith('task:')) return { taskId: value.slice(5), subtaskId: null };
  if (value.startsWith('subtask:')) {
    const subtaskId = value.slice(8);
    const task = tasks.find(item => item.subtasks.some(subtask => subtask.id === subtaskId));
    return { taskId: task?.id ?? null, subtaskId: task ? subtaskId : null };
  }
  return { taskId: null, subtaskId: null };
}

function PersonalTaskPicker({
  tasks,
  selected,
  disabled,
  unavailableReason,
}: {
  tasks: PersonalFocusTask[];
  selected: string;
  disabled: boolean;
  unavailableReason: string;
}) {
  const [selectedValue, setSelectedValue] = useState(selected);
  const selectedTask = tasks.find(task =>
    selectedValue === `task:${task.id}`
    || (selectedValue.startsWith('subtask:') && task.subtasks.some(subtask => selectedValue === `subtask:${subtask.id}`)),
  );
  useEffect(() => setSelectedValue(selected), [selected]);

  return (
    <label>
      Personal task (optional)
      <select name="personal_target" value={selectedValue} onChange={event => setSelectedValue(event.currentTarget.value)} disabled={disabled || Boolean(unavailableReason)}>
        <option value="">No linked task</option>
        {tasks.map(task => (
          <optgroup key={task.id} label={task.title}>
            <option value={`task:${task.id}`}>Category only</option>
            {task.subtasks.map(subtask => (
              <option key={subtask.id} value={`subtask:${subtask.id}`}>{subtask.title}</option>
            ))}
          </optgroup>
        ))}
      </select>
      {selectedTask && (
        <span className="focus-linked-task">
          <span className="focus-task-color" style={{ backgroundColor: selectedTask.color }} aria-hidden="true"/>
          {selectedTask.title}
        </span>
      )}
      {unavailableReason && <small className="field-hint">{unavailableReason}</small>}
    </label>
  );
}

export function Focus({ userId }: { userId: string }) {
  const initialSettings = useMemo(() => loadSettings(), []);
  const [pomoMinutes, setPomoMinutes] = useState(initialSettings.pomoMinutes);
  const [soundOn, setSoundOn] = useState(initialSettings.soundOn);
  const [timer, setTimer] = useState<SavedTimer>(() => loadSavedTimer(initialSettings.pomoMinutes));
  const [tick, setTick] = useState(() => Date.now());
  const [today, setToday] = useState(() => dhakaDate());

  const [entries, setEntries] = useState<FocusEntry[]>([]);
  const [todayTasks, setTodayTasks] = useState<TodayTask[]>([]);
  const [personalTasks, setPersonalTasks] = useState<PersonalFocusTask[]>([]);
  const [personalTaskError, setPersonalTaskError] = useState('');
  const [personalTaskMigrationMissing, setPersonalTaskMigrationMissing] = useState(false);
  const [personalTasksLoading, setPersonalTasksLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');

  const [editor, setEditor] = useState<{ mode: 'manual'; entry?: FocusEntry } | { mode: 'settings' } | { mode: 'label' } | null>(null);
  const [deleting, setDeleting] = useState<FocusEntry | null>(null);

  const loadSeq = useRef(0);
  const personalLoadSeq = useRef(0);
  const savingLock = useRef(false);
  const completedRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ pomoMinutes, soundOn }));
    } catch {
      // Ignore storage quota errors.
    }
  }, [pomoMinutes, soundOn]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(timer));
    } catch {
      // Ignore storage quota errors.
    }
  }, [timer]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setToday(dhakaDate());
    }, 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (timer.phase !== 'running') return;
    const id = window.setInterval(() => setTick(Date.now()), 250);
    return () => clearInterval(id);
  }, [timer.phase]);

  async function loadEntries() {
    if (!supabase) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    setError('');
    try {
      const [focusRes, taskRes] = await Promise.all([
        supabase
          .from('focus_logs')
          .select('id, entry_date, title, minutes, created_at, session_type, personal_task_id, personal_subtask_id')
          .eq('user_id', userId)
          .order('entry_date', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id')
          .limit(500),
        supabase
          .from('task_items')
          .select('title, color')
          .eq('user_id', userId)
          .eq('task_date', today)
          .is('completed_at', null)
          .order('created_at')
          .limit(12),
      ]);
      let focusData = focusRes.data;
      if (focusRes.error && isPersonalTaskMigrationMissing(focusRes.error)) {
        setPersonalTaskError('Apply 202612080010_personal_tasks.sql in Supabase to enable task-linked focus tracking.');
        setPersonalTaskMigrationMissing(true);
        const fallback = await supabase
          .from('focus_logs')
          .select('id, entry_date, title, minutes, created_at')
          .eq('user_id', userId)
          .order('entry_date', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id')
          .limit(500);
        if (fallback.error) throw fallback.error;
        focusData = (fallback.data ?? []).map(entry => ({
          ...entry,
          session_type: 'manual' as const,
          personal_task_id: null,
          personal_subtask_id: null,
        }));
      } else if (focusRes.error) {
        throw focusRes.error;
      }
      if (seq !== loadSeq.current) return;
      setEntries((focusData ?? []) as FocusEntry[]);
      if (!taskRes.error && Array.isArray(taskRes.data)) {
        const tasksByTitle = new Map<string, TodayTask>();
        for (const row of taskRes.data) {
          const title = String(row.title);
          if (title && !tasksByTitle.has(title)) tasksByTitle.set(title, { title, color: row.color });
        }
        setTodayTasks(Array.from(tasksByTitle.values()));
      }
    } catch (e) {
      if (seq === loadSeq.current) setError(errorMessage(e));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }

  async function loadPersonalTasks() {
    const seq = ++personalLoadSeq.current;
    setPersonalTasksLoading(true);
    if (!supabase) {
      setPersonalTaskError('Connect Supabase to select a personal task.');
      setPersonalTaskMigrationMissing(false);
      setPersonalTasksLoading(false);
      return;
    }
    try {
      const [taskRes, subtaskRes] = await Promise.all([
        supabase.from('personal_tasks').select('id, title, color').eq('user_id', userId).order('position').order('created_at'),
        supabase.from('personal_subtasks').select('id, task_id, title').eq('user_id', userId).order('position').order('created_at'),
      ]);
      if (taskRes.error) throw taskRes.error;
      if (subtaskRes.error) throw subtaskRes.error;
      if (seq !== personalLoadSeq.current) return;
      const subtasks = new Map<string, { id: string; title: string }[]>();
      for (const subtask of subtaskRes.data ?? []) {
        const list = subtasks.get(subtask.task_id) ?? [];
        list.push({ id: subtask.id, title: subtask.title });
        subtasks.set(subtask.task_id, list);
      }
      setPersonalTasks((taskRes.data ?? []).map(task => ({
        id: task.id,
        title: task.title,
        color: task.color,
        subtasks: subtasks.get(task.id) ?? [],
      })));
      setPersonalTaskError('');
      setPersonalTaskMigrationMissing(false);
    } catch (e) {
      if (seq === personalLoadSeq.current) {
        setPersonalTasks([]);
        setPersonalTaskError(errorMessage(e));
        setPersonalTaskMigrationMissing(isPersonalTaskMigrationMissing(e));
      }
    } finally {
      if (seq === personalLoadSeq.current) setPersonalTasksLoading(false);
    }
  }

  useEffect(() => {
    void loadEntries();
    void loadPersonalTasks();
    return () => {
      loadSeq.current++;
      personalLoadSeq.current++;
    };
  }, [userId, today]);

  const elapsedMs = timer.accumulatedMs + (timer.phase === 'running' && timer.startedAt ? Math.max(0, tick - timer.startedAt) : 0);
  const elapsedSeconds = elapsedMs / 1000;
  const remainingSeconds = Math.max(0, timer.targetSeconds - elapsedSeconds);
  const displayedSeconds = timer.mode === 'pomo' ? (timer.phase === 'idle' ? timer.targetSeconds : Math.ceil(remainingSeconds)) : Math.floor(elapsedSeconds);

  const progress = timer.mode === 'pomo'
    ? (timer.phase === 'idle' ? 0 : Math.min(1, elapsedSeconds / Math.max(1, timer.targetSeconds)))
    : (timer.phase === 'idle' ? 0 : ((elapsedSeconds % 3600) / 3600));

  async function recordSession(
    title: string,
    minutes: number,
    entryDate = today,
    sessionType: FocusSessionType = timer.mode === 'pomo' ? 'pomodoro' : 'stopwatch',
    personalTaskId = timer.personalTaskId,
    personalSubtaskId = timer.personalSubtaskId,
  ) {
    if (!supabase || savingLock.current) return;
    savingLock.current = true;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (personalTaskMigrationMissing && (personalTaskId || personalSubtaskId)) {
        throw new Error('Apply the personal tasks migration before saving a linked focus session.');
      }
      const clampedMinutes = Math.max(1, Math.min(1440, Math.round(minutes)));
      const cleanTitle = title.trim() || (timer.mode === 'pomo' ? 'Pomo Focus' : 'Focus Session');
      const { error } = await supabase
        .from('focus_logs')
        .insert({
          user_id: userId,
          entry_date: entryDate,
          title: cleanTitle,
          minutes: clampedMinutes,
          ...(personalTaskMigrationMissing ? {} : {
            session_type: sessionType,
            personal_task_id: personalTaskId,
            personal_subtask_id: personalSubtaskId,
          }),
        })
        .select('id')
        .single();
      if (error) throw error;
      setNotice(`Saved "${cleanTitle}" (${formatShortDuration(clampedMinutes)}).`);
      await loadEntries();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      savingLock.current = false;
      setSaving(false);
    }
  }

  // Auto-complete Pomo when countdown reaches 0
  useEffect(() => {
    if (timer.mode !== 'pomo' || timer.phase !== 'running') {
      completedRef.current = false;
      return;
    }
    if (remainingSeconds <= 0 && !completedRef.current) {
      completedRef.current = true;
      if (soundOn) playCompletionChime();
      const minutesToSave = Math.max(1, Math.round(timer.targetSeconds / 60));
      const sessionTitle = timer.label.trim() || 'Pomo Focus';
      setTimer(prev => ({
        ...prev,
        phase: 'idle',
        accumulatedMs: 0,
        startedAt: null,
      }));
      void recordSession(sessionTitle, minutesToSave, dhakaDate());
    }
  }, [remainingSeconds, timer.mode, timer.phase, timer.targetSeconds, timer.label, soundOn]);

  function switchMode(nextMode: FocusMode) {
    if (timer.phase !== 'idle') return;
    setTimer(prev => ({
      ...prev,
      mode: nextMode,
      targetSeconds: pomoMinutes * 60,
      accumulatedMs: 0,
      startedAt: null,
    }));
  }

  function startOrResume() {
    completedRef.current = false;
    setTick(Date.now());
    setTimer(prev => ({
      ...prev,
      phase: 'running',
      startedAt: Date.now(),
    }));
  }

  function pauseTimer() {
    const now = Date.now();
    setTimer(prev => ({
      ...prev,
      phase: 'paused',
      accumulatedMs: prev.accumulatedMs + (prev.startedAt ? Math.max(0, now - prev.startedAt) : 0),
      startedAt: null,
    }));
  }

  function resetTimer() {
    completedRef.current = false;
    setTimer(prev => ({
      ...prev,
      phase: 'idle',
      accumulatedMs: 0,
      startedAt: null,
      targetSeconds: pomoMinutes * 60,
    }));
  }

  async function finishAndSave() {
    const minutes = Math.max(1, Math.round(elapsedSeconds / 60));
    const sessionTitle = timer.label.trim() || (timer.mode === 'pomo' ? 'Pomo Focus' : 'Focus Session');
    const sessionType = timer.mode === 'stopwatch' ? 'stopwatch' : remainingSeconds <= 0 ? 'pomodoro' : 'manual';
    resetTimer();
    await recordSession(sessionTitle, minutes, dhakaDate(), sessionType, timer.personalTaskId, timer.personalSubtaskId);
  }

  function applyPresetMinutes(mins: number) {
    setPomoMinutes(mins);
    setTimer(prev => ({
      ...prev,
      mode: 'pomo',
      phase: 'idle',
      targetSeconds: mins * 60,
      accumulatedMs: 0,
      startedAt: null,
    }));
  }

  async function saveModal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || !supabase) return;
    const form = new FormData(event.currentTarget);
    setFormError('');

    if (editor.mode === 'settings') {
      const mins = Number(form.get('pomo_minutes'));
      if (!Number.isInteger(mins) || mins < 1 || mins > 180) {
        setFormError('Choose a Pomo duration between 1 and 180 minutes.');
        return;
      }
      setPomoMinutes(mins);
      if (timer.phase === 'idle') {
        setTimer(prev => ({ ...prev, targetSeconds: mins * 60 }));
      }
      setEditor(null);
      setNotice(`Pomo timer set to ${mins} minutes.`);
      return;
    }

    if (editor.mode === 'label') {
      const nextLabel = String(form.get('focus_label') ?? '').trim().slice(0, 200);
      const target = personalTargetIds(String(form.get('personal_target') ?? ''), personalTasks);
      setTimer(prev => ({
        ...prev,
        label: nextLabel,
        personalTaskId: target.taskId,
        personalSubtaskId: target.subtaskId,
      }));
      setEditor(null);
      return;
    }

    // Manual add / edit focus record
    const title = String(form.get('title') ?? '').trim();
    const entry_date = String(form.get('entry_date') ?? '');
    const minutes = Number(form.get('minutes'));
    if (!title) { setFormError('Enter a focus title.'); return; }
    if (!entry_date || entry_date > today) { setFormError('Choose today or a past date.'); return; }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      setFormError('Enter whole minutes between 1 and 1,440.');
      return;
    }
    const target = personalTargetIds(String(form.get('personal_target') ?? ''), personalTasks);
    if (savingLock.current) return;
    savingLock.current = true;
    setSaving(true);
    try {
      const result = editor.entry
        ? await supabase.from('focus_logs').update({
          title,
          entry_date,
          minutes,
          ...(personalTaskMigrationMissing ? {} : {
            personal_task_id: target.taskId,
            personal_subtask_id: target.subtaskId,
          }),
        }).eq('id', editor.entry.id).eq('user_id', userId).select('id').single()
        : await supabase.from('focus_logs').insert({
          user_id: userId,
          title,
          entry_date,
          minutes,
          ...(personalTaskMigrationMissing ? {} : {
            session_type: 'manual' as const,
            personal_task_id: target.taskId,
            personal_subtask_id: target.subtaskId,
          }),
        }).select('id').single();
      if (result.error) throw result.error;
      setEditor(null);
      setNotice(editor.entry ? 'Focus record updated.' : 'Focus record added.');
      await loadEntries();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      savingLock.current = false;
      setSaving(false);
    }
  }

  async function deleteEntry() {
    if (!deleting || !supabase || savingLock.current) return;
    savingLock.current = true;
    setSaving(true);
    setFormError('');
    try {
      const { error } = await supabase.from('focus_logs').delete().eq('id', deleting.id).eq('user_id', userId).select('id').single();
      if (error) throw error;
      setDeleting(null);
      setNotice('Focus record deleted.');
      await loadEntries();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      savingLock.current = false;
      setSaving(false);
    }
  }

  const todayEntries = entries.filter(e => e.entry_date === today);
  const todayPomos = todayEntries.filter(e => e.session_type === 'pomodoro').length;
  const todayMinutes = todayEntries.reduce((sum, e) => sum + e.minutes, 0);
  const totalPomos = entries.filter(e => e.session_type === 'pomodoro').length;
  const totalMinutes = entries.reduce((sum, e) => sum + e.minutes, 0);

  const todayDuration = formatDurationParts(todayMinutes);
  const totalDuration = formatDurationParts(totalMinutes);

  const grouped = useMemo(() => {
    const map = new Map<string, FocusEntry[]>();
    for (const entry of entries) {
      const list = map.get(entry.entry_date) ?? [];
      list.push(entry);
      map.set(entry.entry_date, list);
    }
    return Array.from(map.entries());
  }, [entries]);
  const personalTasksById = useMemo(
    () => new Map(personalTasks.map(task => [task.id, task] as const)),
    [personalTasks],
  );

  const radius = 120;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  return (
    <div className="focus-page">
      {notice && <p className="message" role="status">{notice}</p>}
      {error && (
        <div className="message error" role="alert">
          {error}{' '}
          <button className="text-link" onClick={() => void loadEntries()}>Retry</button>
        </div>
      )}

      <div className="focus-split">
        {/* LEFT PANEL: TIMER */}
        <section className="focus-timer-panel" aria-label="Focus timer">
          <div className="focus-timer-header">
            <div className="focus-mode-pills" role="tablist" aria-label="Focus timer mode">
              <button
                type="button"
                role="tab"
                aria-selected={timer.mode === 'pomo'}
                disabled={timer.phase !== 'idle'}
                onClick={() => switchMode('pomo')}
              >
                Pomo Focus
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={timer.mode === 'stopwatch'}
                disabled={timer.phase !== 'idle'}
                onClick={() => switchMode('stopwatch')}
              >
                Stopwatch
              </button>
            </div>
            <div className="focus-header-tools">
              <button
                type="button"
                className="icon-button"
                aria-label="Add manual focus record"
                disabled={saving}
                onClick={() => { setFormError(''); setEditor({ mode: 'manual' }); }}
              >
                <Plus size={18}/>
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={soundOn ? 'Mute completion chime' : 'Enable completion chime'}
                aria-pressed={soundOn}
                onClick={() => setSoundOn(v => !v)}
              >
                {soundOn ? <Volume2 size={17}/> : <VolumeX size={17}/>}
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Timer settings"
                onClick={() => { setFormError(''); setEditor({ mode: 'settings' }); }}
              >
                <MoreHorizontal size={18}/>
              </button>
            </div>
          </div>

          <div className="focus-timer-stage">
            <button
              type="button"
              className="focus-target-trigger"
              disabled={timer.phase !== 'idle'}
              onClick={() => { setFormError(''); setEditor({ mode: 'label' }); }}
            >
              <span>{timer.label.trim() || 'Focus'}</span>
              <ChevronRight size={15}/>
            </button>

            <div className="focus-ring-wrap">
              <svg className="focus-ring-svg" viewBox="0 0 264 264" width="264" height="264" aria-hidden="true">
                <circle className="focus-ring-track" cx="132" cy="132" r={radius}/>
                <circle
                  className={timer.phase === 'running' ? 'focus-ring-arc active' : 'focus-ring-arc'}
                  cx="132"
                  cy="132"
                  r={radius}
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90 132 132)"
                />
              </svg>
              <div className="focus-clock-readout">
                <span className="focus-clock-digits" aria-live="off">{formatClock(displayedSeconds)}</span>
                {timer.phase !== 'idle' && (
                  <small className="focus-clock-state">
                    {timer.phase === 'running'
                      ? (timer.mode === 'pomo' ? 'Focusing…' : 'Recording…')
                      : 'Paused'}
                  </small>
                )}
              </div>
            </div>

            <div className="focus-controls">
              {timer.phase === 'idle' ? (
                <button type="button" className="focus-start-btn" disabled={saving} onClick={startOrResume}>
                  Start
                </button>
              ) : (
                <div className="focus-running-controls">
                  {timer.phase === 'running' ? (
                    <button type="button" className="focus-start-btn" onClick={pauseTimer}>
                      <Pause size={16}/>Pause
                    </button>
                  ) : (
                    <button type="button" className="focus-start-btn" onClick={startOrResume}>
                      <Play size={16}/>Resume
                    </button>
                  )}
                  <button
                    type="button"
                    className="focus-secondary-btn save"
                    disabled={saving || elapsedSeconds < 1}
                    onClick={() => void finishAndSave()}
                  >
                    <Square size={14}/>Finish &amp; save
                  </button>
                  <button
                    type="button"
                    className="icon-button focus-reset-btn"
                    aria-label="Reset timer"
                    onClick={resetTimer}
                  >
                    <RotateCcw size={16}/>
                  </button>
                </div>
              )}
            </div>

            {timer.mode === 'pomo' && timer.phase === 'idle' && (
              <div className="focus-presets" aria-label="Quick Pomo durations">
                {[15, 25, 45, 60].map(mins => (
                  <button
                    key={mins}
                    type="button"
                    className={pomoMinutes === mins ? 'focus-preset active' : 'focus-preset'}
                    onClick={() => applyPresetMinutes(mins)}
                  >
                    {mins}m
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PANEL: OVERVIEW STATS + FOCUS RECORD TIMELINE */}
        <aside className="focus-summary-panel" aria-label="Focus overview and records">
          <div className="focus-overview-block">
            <h2>Overview</h2>
            <div className="focus-kpi-grid">
              <article className="focus-kpi-card">
                <span>Today&apos;s Pomos</span>
                <strong>{todayPomos}</strong>
              </article>
              <article className="focus-kpi-card">
                <span>Today&apos;s Focus</span>
                <strong className="duration-value">
                  {todayDuration.hours > 0 && (
                    <>{todayDuration.hours}<small>h</small> </>
                  )}
                  {todayDuration.mins}<small>m</small>
                </strong>
              </article>
              <article className="focus-kpi-card">
                <span>Total Pomos</span>
                <strong>{totalPomos}</strong>
              </article>
              <article className="focus-kpi-card">
                <span>Total Focus Duration</span>
                <strong className="duration-value">
                  {totalDuration.hours > 0 && (
                    <>{totalDuration.hours}<small>h</small> </>
                  )}
                  {totalDuration.mins}<small>m</small>
                </strong>
              </article>
            </div>
          </div>

          <div className="focus-record-block">
            <div className="focus-record-header">
              <h2>Focus Record</h2>
              <button
                type="button"
                className="icon-button"
                aria-label="Log focus session"
                disabled={saving}
                onClick={() => { setFormError(''); setEditor({ mode: 'manual' }); }}
              >
                <Plus size={18}/>
              </button>
            </div>

            {loading ? (
              <p className="empty-state" role="status">Loading focus records…</p>
            ) : grouped.length === 0 ? (
              <div className="empty-state focus-empty">
                <Clock size={26}/>
                <h3>No focus sessions yet</h3>
                <p>Start a Pomo session or add a manual record to build your focus history.</p>
              </div>
            ) : (
              <div className="focus-timeline">
                {grouped.map(([date, dayEntries]) => (
                  <div className="focus-day-group" key={date}>
                    <h3>{groupDateLabel(date, today)}</h3>
                    <div className="focus-day-list">
                      {dayEntries.map(entry => {
                        const linkedTask = personalTasksById.get(entry.personal_task_id ?? '');
                        return (
                          <article className="focus-record-item" key={entry.id}>
                            <div className="focus-timeline-rail" aria-hidden="true">
                              <span className="focus-timeline-badge">
                                <Timer size={13}/>
                              </span>
                              <span className="focus-timeline-line"/>
                              <span className="focus-timeline-dot"/>
                            </div>
                            <div className="focus-record-body">
                              <div className="focus-record-meta">
                                <span>{formatTimeRange(entry)}</span>
                                <div className="focus-record-right">
                                  <strong>{formatShortDuration(entry.minutes)}</strong>
                                  <button
                                    type="button"
                                    className="icon-button focus-row-action"
                                    aria-label={`Edit ${entry.title}`}
                                    disabled={saving}
                                    onClick={() => { setFormError(''); setEditor({ mode: 'manual', entry }); }}
                                  >
                                    <Pencil size={13}/>
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-button focus-row-action"
                                    aria-label={`Delete ${entry.title}`}
                                    disabled={saving}
                                    onClick={() => { setFormError(''); setDeleting(entry); }}
                                  >
                                    <Trash2 size={13}/>
                                  </button>
                                </div>
                              </div>
                              <p className="focus-record-title">{entry.title}</p>
                              {linkedTask && (
                                <span className="focus-record-category">
                                  <span className="focus-task-color" style={{ backgroundColor: linkedTask.color }} aria-hidden="true"/>
                                  {linkedTask.title}
                                </span>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {editor?.mode === 'manual' && (
        <Modal
          title={editor.entry ? 'Edit focus record' : 'Add focus record'}
          onClose={() => { if (!saving) setEditor(null); }}
        >
          <form onSubmit={saveModal}>
            <fieldset disabled={saving} className="dashboard-fieldset">
              <label>
                Title
                <input
                  name="title"
                  required
                  maxLength={200}
                  autoFocus
                  defaultValue={editor.entry?.title ?? timer.label}
                  placeholder="e.g. Clear inbox or Python practice"
                />
              </label>
              <label>
                Date
                <input
                  aria-label="Entry date"
                  name="entry_date"
                  type="date"
                  required
                  max={today}
                  defaultValue={editor.entry?.entry_date ?? today}
                />
              </label>
              <label>
                Minutes focused
                <input
                  aria-label="Minutes focused"
                  name="minutes"
                  type="number"
                  min={1}
                  max={1440}
                  step={1}
                  required
                  defaultValue={editor.entry?.minutes ?? pomoMinutes}
                />
              </label>
              <PersonalTaskPicker
                tasks={personalTasks}
                selected={personalTargetValue(editor.entry?.personal_task_id, editor.entry?.personal_subtask_id)}
                disabled={saving}
                unavailableReason={personalTasksLoading ? 'Loading personal tasks…' : personalTaskError}
              />
              {formError && <p className="message error" role="alert">{formError}</p>}
              <div className="modal-actions">
                <button type="button" className="quiet-button" onClick={() => setEditor(null)}>Cancel</button>
                <button className="compact-primary">{saving ? 'Saving…' : 'Save record'}</button>
              </div>
            </fieldset>
          </form>
        </Modal>
      )}

      {editor?.mode === 'settings' && (
        <Modal title="Pomo timer settings" onClose={() => setEditor(null)}>
          <form onSubmit={saveModal}>
            <fieldset className="dashboard-fieldset">
              <label>
                Pomo length (minutes)
                <input
                  name="pomo_minutes"
                  type="number"
                  min={1}
                  max={180}
                  step={1}
                  required
                  autoFocus
                  defaultValue={pomoMinutes}
                />
              </label>
              <p className="field-hint">Applies to your next Pomo session. Active timers continue uninterrupted.</p>
              {formError && <p className="message error" role="alert">{formError}</p>}
              <div className="modal-actions">
                <button type="button" className="quiet-button" onClick={() => setEditor(null)}>Cancel</button>
                <button className="compact-primary">Save settings</button>
              </div>
            </fieldset>
          </form>
        </Modal>
      )}

      {editor?.mode === 'label' && (
        <Modal title="What are you focusing on?" onClose={() => setEditor(null)}>
          <form onSubmit={saveModal}>
            <fieldset className="dashboard-fieldset">
              <label>
                Focus label
                <input
                  name="focus_label"
                  maxLength={200}
                  autoFocus
                  defaultValue={timer.label}
                  placeholder="e.g. Deep work, Reading, Study"
                />
              </label>
              <PersonalTaskPicker
                tasks={personalTasks}
                selected={personalTargetValue(timer.personalTaskId, timer.personalSubtaskId)}
                disabled={false}
                unavailableReason={personalTasksLoading ? 'Loading personal tasks…' : personalTaskError}
              />
              {todayTasks.length > 0 && (
                <div className="focus-task-picks">
                  <span>Or pick from today&apos;s tasks</span>
                  <div>
                    {todayTasks.map(task => (
                      <button
                        key={task.title}
                        type="button"
                        className="quiet-button"
                        onClick={() => {
                          setTimer(prev => ({ ...prev, label: task.title, personalTaskId: null, personalSubtaskId: null }));
                          setEditor(null);
                        }}
                      >
                        <span className="focus-task-color" style={{ backgroundColor: task.color }} aria-hidden="true"/>
                        {task.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="quiet-button" onClick={() => setEditor(null)}>Cancel</button>
                <button className="compact-primary">Set focus</button>
              </div>
            </fieldset>
          </form>
        </Modal>
      )}

      {deleting && (
        <Modal title="Delete this focus record?" onClose={() => { if (!saving) setDeleting(null); }}>
          <p className="confirm-copy">“{deleting.title}” ({formatShortDuration(deleting.minutes)}) will be permanently removed from your focus history and totals.</p>
          {formError && <p className="message error" role="alert">{formError}</p>}
          <div className="modal-actions">
            <button className="quiet-button" disabled={saving} onClick={() => setDeleting(null)}>Cancel</button>
            <button className="compact-primary danger-button" disabled={saving} onClick={() => void deleteEntry()}>
              {saving ? 'Deleting…' : 'Delete record'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
