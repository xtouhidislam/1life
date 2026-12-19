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
  X,
} from 'lucide-react';
import { supabase } from './supabase';
import { Modal } from './Modal';
import { dhakaDate, weekday } from './task-utils';
import type { LearningProject, LearningWeek } from './learning-utils';
import exercisePlan from '../data/exercise-plan.json';
import learningRoadmap from '../data/learning-roadmap.json';
import './focus.css';

type FocusEntry = {
  id: string;
  entry_date: string;
  title: string;
  minutes: number;
  created_at?: string;
  session_type?: 'pomodoro' | 'stopwatch' | 'manual';
};

type FocusMode = 'pomo' | 'stopwatch';
type FocusSessionType = 'pomodoro' | 'stopwatch' | 'manual';
type TimerPhase = 'idle' | 'running' | 'paused';
type TaskCategory = 'daily' | 'learning' | 'automation' | 'exercise' | 'custom';
type TaskOption = {
  id: string;
  title: string;
  category: TaskCategory;
  color: string;
  meta?: string;
  removable?: boolean;
};
type SavedTimer = {
  mode: FocusMode;
  phase: TimerPhase;
  targetSeconds: number;
  accumulatedMs: number;
  startedAt: number | null;
  label: string;
};

const STORAGE_KEY = '1life_focus_timer_v1';
const SETTINGS_KEY = '1life_focus_settings_v1';
const CUSTOM_TASKS_KEY = '1life_focus_custom_tasks_v1';
const PRESET_MINUTES = [15, 25, 45, 60] as const;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const CATEGORY_COLORS: Record<TaskCategory, string> = {
  daily: '#9545db',
  learning: '#5b5ce6',
  automation: '#d18a36',
  exercise: '#3d9b54',
  custom: '#4f7cf6',
};

function isSessionTypeMissing(error: unknown): boolean {
  const e = error as { message?: string; code?: string };
  return (['42703', 'PGRST204'].includes(e?.code ?? '') && /session_type/i.test(e?.message ?? ''))
    || /column .*session_type.* does not exist/i.test(e?.message ?? '');
}

const errorMessage = (error: unknown) => {
  const e = error as { message?: string; code?: string };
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
      pomoMinutes: Number.isInteger(pomoMinutes) && pomoMinutes >= 1 && pomoMinutes <= 1440 ? pomoMinutes : 25,
      soundOn: parsed.soundOn !== false,
    };
  } catch {
    return { pomoMinutes: 25, soundOn: true };
  }
}

function loadCustomTasks(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TASKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map(item => item.trim().slice(0, 200))
      .filter(Boolean);
  } catch {
    return [];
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
    };
  } catch {
    return fallback;
  }
}

export function Focus({ userId }: { userId: string }) {
  const initialSettings = useMemo(() => loadSettings(), []);
  const [pomoMinutes, setPomoMinutes] = useState(initialSettings.pomoMinutes);
  const [soundOn, setSoundOn] = useState(initialSettings.soundOn);
  const [timer, setTimer] = useState<SavedTimer>(() => loadSavedTimer(initialSettings.pomoMinutes));
  const [customTasks, setCustomTasks] = useState<string[]>(() => loadCustomTasks());
  const [tick, setTick] = useState(() => Date.now());
  const [today, setToday] = useState(() => dhakaDate());

  const [entries, setEntries] = useState<FocusEntry[]>([]);
  const [dailyOptions, setDailyOptions] = useState<TaskOption[]>([]);
  const [learningOptions, setLearningOptions] = useState<TaskOption[]>(() =>
    learningRoadmap.map(week => ({
      id: `learning-week-${week.number}`,
      title: `Week ${String(week.number).padStart(2, '0')}: ${week.title}`,
      category: 'learning' as const,
      color: CATEGORY_COLORS.learning,
      meta: `Week ${week.number}`,
    })),
  );
  const [automationOptions, setAutomationOptions] = useState<TaskOption[]>([]);
  const [sessionTypeSupported, setSessionTypeSupported] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');

  const [editor, setEditor] = useState<{ mode: 'manual'; entry?: FocusEntry } | { mode: 'settings' } | { mode: 'label' } | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [deleting, setDeleting] = useState<FocusEntry | null>(null);

  const loadSeq = useRef(0);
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
      localStorage.setItem(CUSTOM_TASKS_KEY, JSON.stringify(customTasks));
    } catch {
      // Ignore storage quota errors.
    }
  }, [customTasks]);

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
      const [focusRes, taskRes, templateRes, learningRes] = await Promise.all([
        supabase
          .from('focus_logs')
          .select('id, entry_date, title, minutes, created_at, session_type')
          .eq('user_id', userId)
          .order('entry_date', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id')
          .limit(500),
        supabase
          .from('task_items')
          .select('id, title, color, completed_at')
          .eq('user_id', userId)
          .eq('task_date', today)
          .order('created_at')
          .limit(25),
        supabase
          .from('task_templates')
          .select('id, title, color')
          .eq('user_id', userId)
          .is('archived_from', null)
          .order('created_at')
          .limit(25),
        supabase.rpc('learning_state'),
      ]);
      let focusData = focusRes.data;
      if (focusRes.error && isSessionTypeMissing(focusRes.error)) {
        setSessionTypeSupported(false);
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
        }));
      } else if (focusRes.error) {
        throw focusRes.error;
      } else {
        setSessionTypeSupported(true);
      }
      if (seq !== loadSeq.current) return;
      setEntries((focusData ?? []) as FocusEntry[]);

      const dailyMap = new Map<string, TaskOption>();
      if (!taskRes.error && Array.isArray(taskRes.data)) {
        const sorted = [...taskRes.data].sort((a, b) => Number(!!a.completed_at) - Number(!!b.completed_at));
        for (const row of sorted) {
          const title = String(row.title ?? '').trim();
          const key = title.toLowerCase();
          if (title && !dailyMap.has(key)) {
            dailyMap.set(key, {
              id: `daily-item-${row.id ?? key}`,
              title,
              category: 'daily',
              color: typeof row.color === 'string' && row.color ? row.color : CATEGORY_COLORS.daily,
              meta: row.completed_at ? 'Today · Done' : 'Today',
            });
          }
        }
      }
      if (!templateRes.error && Array.isArray(templateRes.data)) {
        for (const row of templateRes.data) {
          const title = String(row.title ?? '').trim();
          const key = title.toLowerCase();
          if (title && !dailyMap.has(key)) {
            dailyMap.set(key, {
              id: `daily-target-${row.id ?? key}`,
              title,
              category: 'daily',
              color: typeof row.color === 'string' && row.color ? row.color : CATEGORY_COLORS.daily,
              meta: 'Target',
            });
          }
        }
      }
      setDailyOptions(Array.from(dailyMap.values()));

      if (!learningRes.error && learningRes.data && typeof learningRes.data === 'object') {
        const state = learningRes.data as { weeks?: LearningWeek[]; projects?: LearningProject[] };
        const nextLearning: TaskOption[] = [];
        const nextAutomation: TaskOption[] = [];
        const weeks = Array.isArray(state.weeks) ? state.weeks : [];
        const projects = Array.isArray(state.projects) ? state.projects : [];
        const activeWeek = weeks.find(w => w.unlocked && w.done < w.total);
        if (activeWeek) {
          nextLearning.push({
            id: `learning-active-${activeWeek.number}`,
            title: `Week ${String(activeWeek.number).padStart(2, '0')}: ${activeWeek.title}`,
            category: 'learning',
            color: CATEGORY_COLORS.learning,
            meta: 'Active week',
          });
        }
        for (const project of projects) {
          nextLearning.push({
            id: `learning-project-${project.id}`,
            title: project.title,
            category: 'learning',
            color: CATEGORY_COLORS.learning,
            meta: project.unlocked ? 'AI Project' : 'Project · Locked',
          });
          nextAutomation.push({
            id: `automation-project-${project.id}`,
            title: project.title,
            category: 'automation',
            color: CATEGORY_COLORS.automation,
            meta: project.unlocked ? 'AI Automation' : 'Automation · Locked',
          });
        }
        for (const week of weeks) {
          if (activeWeek && week.number === activeWeek.number) continue;
          nextLearning.push({
            id: `learning-week-${week.number}`,
            title: `Week ${String(week.number).padStart(2, '0')}: ${week.title}`,
            category: 'learning',
            color: CATEGORY_COLORS.learning,
            meta: week.done === week.total && week.total > 0 ? `W${week.number} · Done` : `Week ${week.number}`,
          });
        }
        if (nextLearning.length > 0) setLearningOptions(nextLearning);
        setAutomationOptions(nextAutomation);
      }
    } catch (e) {
      if (seq === loadSeq.current) setError(errorMessage(e));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }

  useEffect(() => {
    void loadEntries();
    return () => {
      loadSeq.current++;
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
  ) {
    if (!supabase || savingLock.current) return;
    savingLock.current = true;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const clampedMinutes = Math.max(1, Math.min(1440, Math.round(minutes)));
      const cleanTitle = title.trim() || (timer.mode === 'pomo' ? 'Pomo Focus' : 'Focus Session');
      const { error } = await supabase
        .from('focus_logs')
        .insert({
          user_id: userId,
          entry_date: entryDate,
          title: cleanTitle,
          minutes: clampedMinutes,
          ...(sessionTypeSupported ? { session_type: sessionType } : {}),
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
    await recordSession(sessionTitle, minutes, dhakaDate(), sessionType);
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
      if (!Number.isInteger(mins) || mins < 1 || mins > 1440) {
        setFormError('Choose a Pomo duration between 1 and 1,440 minutes.');
        return;
      }
      setPomoMinutes(mins);
      setTimer(prev => prev.mode === 'pomo'
        ? {
          ...prev,
          phase: prev.phase === 'idle' ? 'idle' : prev.phase,
          targetSeconds: mins * 60,
          accumulatedMs: prev.phase === 'idle' ? 0 : prev.accumulatedMs,
          startedAt: prev.phase === 'idle' ? null : prev.startedAt,
        }
        : prev.phase === 'idle'
          ? { ...prev, mode: 'pomo', targetSeconds: mins * 60, accumulatedMs: 0, startedAt: null }
          : prev);
      setEditor(null);
      setNotice(`Pomo timer set to ${mins} minutes.`);
      return;
    }

    if (editor.mode === 'label') {
      const nextLabel = draftTitle.trim().slice(0, 200);
      setTimer(prev => ({
        ...prev,
        label: nextLabel,
      }));
      setEditor(null);
      return;
    }

    // Manual add / edit focus record
    const title = draftTitle.trim();
    const entry_date = String(form.get('entry_date') ?? '');
    const minutes = Number(form.get('minutes'));
    if (!title) { setFormError('Enter a focus title.'); return; }
    if (!entry_date || entry_date > today) { setFormError('Choose today or a past date.'); return; }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      setFormError('Enter whole minutes between 1 and 1,440.');
      return;
    }
    if (savingLock.current) return;
    savingLock.current = true;
    setSaving(true);
    try {
      const result = editor.entry
        ? await supabase.from('focus_logs').update({
          title,
          entry_date,
          minutes,
        }).eq('id', editor.entry.id).eq('user_id', userId).select('id').single()
        : await supabase.from('focus_logs').insert({
          user_id: userId,
          title,
          entry_date,
          minutes,
          ...(sessionTypeSupported ? { session_type: 'manual' as const } : {}),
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

  const exerciseOptions = useMemo<TaskOption[]>(() => {
    const todayDow = weekday(today);
    const todayRoutine = exercisePlan.routines.find(r => r.day === todayDow);
    const options: TaskOption[] = [];
    if (todayRoutine) {
      options.push({
        id: `exercise-today-${todayRoutine.day}`,
        title: `Exercise: ${todayRoutine.title}`,
        category: 'exercise',
        color: CATEGORY_COLORS.exercise,
        meta: "Today's workout",
      });
    }
    for (const routine of exercisePlan.routines) {
      if (routine.day === todayDow || routine.title === 'Full rest') continue;
      options.push({
        id: `exercise-routine-${routine.day}`,
        title: `Exercise: ${routine.title}`,
        category: 'exercise',
        color: CATEGORY_COLORS.exercise,
        meta: DAY_NAMES[routine.day],
      });
    }
    return options;
  }, [today]);

  const allTaskOptions = useMemo<TaskOption[]>(() => {
    const knownTitles = new Set<string>();
    const combined: TaskOption[] = [];

    for (const option of [...dailyOptions, ...learningOptions, ...automationOptions, ...exerciseOptions]) {
      knownTitles.add(option.title.toLowerCase());
      combined.push(option);
    }

    for (const title of customTasks) {
      const clean = title.trim();
      if (!clean) continue;
      knownTitles.add(clean.toLowerCase());
      combined.push({
        id: `custom-saved-${clean.toLowerCase()}`,
        title: clean,
        category: 'custom',
        color: CATEGORY_COLORS.custom,
        meta: 'Custom',
        removable: true,
      });
    }

    for (const entry of entries) {
      const clean = entry.title.trim();
      const key = clean.toLowerCase();
      if (!clean || knownTitles.has(key) || clean === 'Pomo Focus' || clean === 'Focus Session') continue;
      knownTitles.add(key);
      combined.push({
        id: `custom-recent-${key}`,
        title: clean,
        category: 'custom',
        color: CATEGORY_COLORS.custom,
        meta: 'Recent',
      });
    }

    return combined;
  }, [dailyOptions, learningOptions, automationOptions, exerciseOptions, customTasks, entries]);

  function openLabelModal() {
    setFormError('');
    setDraftTitle(timer.label);
    setEditor({ mode: 'label' });
  }

  function openManualModal(entry?: FocusEntry) {
    setFormError('');
    setDraftTitle(entry?.title ?? timer.label);
    setEditor({ mode: 'manual', entry });
  }

  function saveCustomTask(rawTitle: string) {
    const clean = rawTitle.trim().slice(0, 200);
    if (!clean) return;
    setCustomTasks(prev => {
      if (prev.some(item => item.toLowerCase() === clean.toLowerCase())) return prev;
      return [clean, ...prev];
    });
  }

  function removeCustomTask(title: string) {
    setCustomTasks(prev => prev.filter(item => item.toLowerCase() !== title.toLowerCase()));
  }

  const isPresetMinute = PRESET_MINUTES.includes(pomoMinutes as (typeof PRESET_MINUTES)[number]);
  const canEditTimerClock = timer.mode === 'pomo';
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
                onClick={() => openManualModal()}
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
              onClick={openLabelModal}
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
                {canEditTimerClock ? (
                  <button
                    type="button"
                    className="focus-clock-edit-btn"
                    aria-label="Edit Pomo timer duration"
                    onClick={() => { setFormError(''); setEditor({ mode: 'settings' }); }}
                  >
                    <span className="focus-clock-digits" aria-live="off">{formatClock(displayedSeconds)}</span>
                    <span className="focus-clock-edit-hint">
                      <Pencil size={11}/> Edit timer
                    </span>
                  </button>
                ) : (
                  <>
                    <span className="focus-clock-digits" aria-live="off">{formatClock(displayedSeconds)}</span>
                    {timer.phase !== 'idle' && (
                      <small className="focus-clock-state">
                        {timer.phase === 'running'
                          ? (timer.mode === 'pomo' ? 'Focusing…' : 'Recording…')
                          : 'Paused'}
                      </small>
                    )}
                  </>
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
              <div className="focus-presets" aria-label="Pomo durations">
                {PRESET_MINUTES.map(mins => (
                  <button
                    key={mins}
                    type="button"
                    className={pomoMinutes === mins ? 'focus-preset active' : 'focus-preset'}
                    onClick={() => applyPresetMinutes(mins)}
                  >
                    {mins}m
                  </button>
                ))}
                <button
                  type="button"
                  className={!isPresetMinute ? 'focus-preset active' : 'focus-preset'}
                  aria-label="Set custom Pomo duration"
                  onClick={() => { setFormError(''); setEditor({ mode: 'settings' }); }}
                >
                  <Pencil size={11}/>
                  {!isPresetMinute ? `${pomoMinutes}m` : 'Custom'}
                </button>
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
                onClick={() => openManualModal()}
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
                      {dayEntries.map(entry => (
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
                                    onClick={() => openManualModal(entry)}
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
                            </div>
                          </article>
                      ))}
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
                  value={draftTitle}
                  onChange={e => setDraftTitle(e.currentTarget.value)}
                  placeholder="e.g. Daily task, AI automation, Exercise, or custom task"
                />
              </label>
              <FocusTaskPicker
                options={allTaskOptions}
                selectedTitle={draftTitle}
                customTasks={customTasks}
                onSelect={title => setDraftTitle(title)}
                onSaveCustom={saveCustomTask}
                onRemoveCustom={removeCustomTask}
              />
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
        <Modal title="Edit Pomo timer" onClose={() => setEditor(null)}>
          <form onSubmit={saveModal}>
            <fieldset className="dashboard-fieldset">
              <label>
                Pomo length (minutes)
                <input
                  name="pomo_minutes"
                  type="number"
                  min={1}
                  max={1440}
                  step={1}
                  required
                  autoFocus
                  defaultValue={pomoMinutes}
                />
              </label>
              <p className="field-hint">
                {timer.phase === 'idle'
                  ? 'Enter any duration from 1 to 1,440 minutes. Applies immediately to your timer.'
                  : 'Enter any duration from 1 to 1,440 minutes. Applies to your next Pomo session.'}
              </p>
              {formError && <p className="message error" role="alert">{formError}</p>}
              <div className="modal-actions">
                <button type="button" className="quiet-button" onClick={() => setEditor(null)}>Cancel</button>
                <button className="compact-primary">Save timer</button>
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
                Focus label (or type any custom task)
                <input
                  name="focus_label"
                  maxLength={200}
                  autoFocus
                  value={draftTitle}
                  onChange={e => setDraftTitle(e.currentTarget.value)}
                  placeholder="e.g. Daily task, AI automation, Exercise, or custom task"
                />
              </label>
              <FocusTaskPicker
                options={allTaskOptions}
                selectedTitle={draftTitle}
                customTasks={customTasks}
                onSelect={title => {
                  setTimer(prev => ({ ...prev, label: title }));
                  setEditor(null);
                }}
                onSaveCustom={saveCustomTask}
                onRemoveCustom={removeCustomTask}
              />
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

const PICKER_TABS: { value: 'all' | TaskCategory; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'daily', label: 'Daily' },
  { value: 'learning', label: 'Learning' },
  { value: 'automation', label: 'Automations' },
  { value: 'exercise', label: 'Exercise' },
  { value: 'custom', label: 'Custom' },
];

function FocusTaskPicker({
  options,
  selectedTitle,
  customTasks,
  onSelect,
  onSaveCustom,
  onRemoveCustom,
}: {
  options: TaskOption[];
  selectedTitle: string;
  customTasks: string[];
  onSelect: (title: string) => void;
  onSaveCustom: (title: string) => void;
  onRemoveCustom: (title: string) => void;
}) {
  const [category, setCategory] = useState<'all' | TaskCategory>('all');
  const [query, setQuery] = useState('');
  const trimmedDraft = selectedTitle.trim();
  const canSaveCustom = trimmedDraft.length > 0
    && !customTasks.some(item => item.toLowerCase() === trimmedDraft.toLowerCase());

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return options.filter(item => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      return item.title.toLowerCase().includes(q) || (item.meta ?? '').toLowerCase().includes(q);
    });
  }, [options, category, query]);

  return (
    <div className="focus-picker">
      {canSaveCustom && (
        <button
          type="button"
          className="quiet-button focus-custom-save"
          onClick={() => onSaveCustom(trimmedDraft)}
        >
          <Plus size={13}/> Save &ldquo;{trimmedDraft}&rdquo; to Custom tasks
        </button>
      )}
      <div className="focus-picker-header">
        <span>Or select a task</span>
      </div>
      <div className="focus-picker-tabs" role="tablist" aria-label="Task categories">
        {PICKER_TABS.map(tab => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={category === tab.value}
            onClick={() => setCategory(tab.value)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <input
        type="search"
        className="focus-picker-search"
        aria-label="Filter tasks"
        placeholder="Filter tasks…"
        value={query}
        onChange={e => setQuery(e.currentTarget.value)}
      />
      <div className="focus-picker-list">
        {filtered.length > 0 ? filtered.map(option => {
          const isSelected = trimmedDraft.toLowerCase() === option.title.toLowerCase();
          return (
            <div className="focus-picker-item" key={option.id}>
              <button
                type="button"
                className={isSelected ? 'focus-picker-option active' : 'focus-picker-option'}
                onClick={() => onSelect(option.title)}
              >
                <span className="focus-task-color" style={{ backgroundColor: option.color }} aria-hidden="true"/>
                <span className="focus-picker-title">{option.title}</span>
                {option.meta && <span className="focus-picker-meta">{option.meta}</span>}
              </button>
              {option.removable && (
                <button
                  type="button"
                  className="icon-button focus-picker-remove"
                  aria-label={`Remove custom task ${option.title}`}
                  onClick={() => onRemoveCustom(option.title)}
                >
                  <X size={13}/>
                </button>
              )}
            </div>
          );
        }) : (
          <p className="field-hint focus-picker-empty">
            {category === 'custom'
              ? 'No saved custom tasks yet. Type any task above and save it, or set it directly.'
              : 'No matching tasks found. Type any custom task above.'}
          </p>
        )}
      </div>
    </div>
  );
}
