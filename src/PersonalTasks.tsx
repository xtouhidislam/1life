import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, DragEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Dumbbell,
  Folder,
  GraduationCap,
  GripVertical,
  Heart,
  Lightbulb,
  Pencil,
  Plus,
  Trash2,
  Wallet,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Modal } from './Modal';
import { supabase } from './supabase';
import './personal-tasks.css';

type PersonalTask = {
  id: string;
  title: string;
  color: string;
  icon: string;
  position: number;
  created_at: string;
};

type PersonalSubtask = {
  id: string;
  task_id: string;
  title: string;
  position: number;
  completed_at: string | null;
  created_at: string;
};

type FocusStats = {
  task_id: string;
  subtask_id: string | null;
  total_minutes: number;
  total_pomodoros: number;
  today_minutes: number;
  today_pomodoros: number;
  week_minutes: number;
  week_pomodoros: number;
  month_minutes: number;
  month_pomodoros: number;
};

type Period = 'today' | 'week' | 'month' | 'total';
type Editor =
  | { kind: 'task'; task?: PersonalTask }
  | { kind: 'subtask'; taskId: string; subtask?: PersonalSubtask };
type Deleting = { kind: 'task'; id: string; title: string } | { kind: 'subtask'; id: string; title: string };
type TaskIcon = { name: string; label: string; Icon: LucideIcon };

const taskIcons: TaskIcon[] = [
  { name: 'Folder', label: 'Folder', Icon: Folder },
  { name: 'Briefcase', label: 'Office', Icon: Briefcase },
  { name: 'BookOpen', label: 'Study', Icon: BookOpen },
  { name: 'GraduationCap', label: 'Learning', Icon: GraduationCap },
  { name: 'Code2', label: 'Coding', Icon: Code2 },
  { name: 'Dumbbell', label: 'Health', Icon: Dumbbell },
  { name: 'Heart', label: 'Personal', Icon: Heart },
  { name: 'Lightbulb', label: 'Ideas', Icon: Lightbulb },
  { name: 'Wallet', label: 'Finance', Icon: Wallet },
];

const colors = ['#66845c', '#568aa2', '#b78b4b', '#a07b92', '#7b79aa', '#c07862', '#4f7cf6', '#39a99c'];
const periods: { value: Period; label: string; metric: keyof FocusStats; pomodoroMetric: keyof FocusStats }[] = [
  { value: 'today', label: 'Today', metric: 'today_minutes', pomodoroMetric: 'today_pomodoros' },
  { value: 'week', label: 'This week', metric: 'week_minutes', pomodoroMetric: 'week_pomodoros' },
  { value: 'month', label: 'This month', metric: 'month_minutes', pomodoroMetric: 'month_pomodoros' },
  { value: 'total', label: 'All time', metric: 'total_minutes', pomodoroMetric: 'total_pomodoros' },
];

function errorMessage(error: unknown): string {
  const value = error as { message?: string; code?: string };
  if (['PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703'].includes(value?.code ?? '')) {
    return 'Personal tasks need setup. Run supabase/migrations/202612080010_personal_tasks.sql in Supabase SQL Editor, then retry.';
  }
  return value?.message || 'Unable to connect. Please try again.';
}

function formatDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const remaining = safe % 60;
  if (hours && remaining) return `${hours}h ${remaining}m`;
  if (hours) return `${hours}h`;
  return `${remaining}m`;
}

function moveItem<T extends { id: string }>(items: T[], id: string, targetId: string): T[] {
  const from = items.findIndex(item => item.id === id);
  const to = items.findIndex(item => item.id === targetId);
  if (from < 0 || to < 0 || from === to) return items;
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function statValue(stats: FocusStats | undefined, metric: keyof FocusStats): number {
  const value = stats?.[metric];
  return typeof value === 'number' ? value : 0;
}

export function PersonalTasks({ userId }: { userId: string }) {
  const [tasks, setTasks] = useState<PersonalTask[]>([]);
  const [subtasks, setSubtasks] = useState<PersonalSubtask[]>([]);
  const [stats, setStats] = useState<FocusStats[]>([]);
  const [period, setPeriod] = useState<Period>('week');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [draggedSubtaskId, setDraggedSubtaskId] = useState<string | null>(null);
  const request = useRef(0);

  async function load() {
    if (!supabase) {
      setLoading(false);
      setError('Configure Supabase to use personal tasks.');
      return;
    }
    const sequence = ++request.current;
    setLoading(true);
    setError('');
    try {
      const [taskResult, subtaskResult, statsResult] = await Promise.all([
        supabase.from('personal_tasks').select('*').eq('user_id', userId).order('position').order('created_at'),
        supabase.from('personal_subtasks').select('*').eq('user_id', userId).order('task_id').order('position').order('created_at'),
        supabase.rpc('personal_task_focus_stats'),
      ]);
      if (taskResult.error) throw taskResult.error;
      if (subtaskResult.error) throw subtaskResult.error;
      if (statsResult.error) throw statsResult.error;
      if (sequence !== request.current) return;
      setTasks((taskResult.data ?? []) as PersonalTask[]);
      setSubtasks((subtaskResult.data ?? []) as PersonalSubtask[]);
      setStats((statsResult.data ?? []) as FocusStats[]);
    } catch (e) {
      if (sequence === request.current) setError(errorMessage(e));
    } finally {
      if (sequence === request.current) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    return () => { request.current++; };
  }, [userId]);

  const subtasksByTask = useMemo(() => {
    const grouped = new Map<string, PersonalSubtask[]>();
    for (const subtask of subtasks) {
      const list = grouped.get(subtask.task_id) ?? [];
      list.push(subtask);
      grouped.set(subtask.task_id, list);
    }
    return grouped;
  }, [subtasks]);

  const getStats = (taskId: string, subtaskId: string | null): FocusStats | undefined =>
    stats.find(row => row.task_id === taskId && row.subtask_id === subtaskId);
  const selectedMetric = periods.find(item => item.value === period)!;
  const selectedPomodoroMetric = selectedMetric.pomodoroMetric;
  const totalMinutes = tasks.reduce((sum, task) => sum + statValue(getStats(task.id, null), selectedMetric.metric), 0);
  const totalPomodoros = tasks.reduce((sum, task) => sum + statValue(getStats(task.id, null), selectedPomodoroMetric), 0);

  async function mutate(action: () => Promise<void>, success: string) {
    if (saving || !supabase) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await action();
      setEditor(null);
      setDeleting(null);
      setNotice(success);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function saveEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || !supabase) return;
    const form = new FormData(event.currentTarget);
    const title = String(form.get('title') ?? '').trim();
    if (!title) {
      setError('Enter a title.');
      return;
    }

    await mutate(async () => {
      if (editor.kind === 'task') {
        const values = {
          title,
          color: String(form.get('color') || colors[0]),
          icon: String(form.get('icon') || 'Folder'),
          updated_at: new Date().toISOString(),
        };
        const result = editor.task
          ? await supabase!.from('personal_tasks').update(values).eq('id', editor.task.id).eq('user_id', userId).select('id').single()
          : await supabase!.from('personal_tasks').insert({ ...values, user_id: userId, position: tasks.length }).select('id').single();
        if (result.error) throw result.error;
      } else {
        const values = { title, updated_at: new Date().toISOString() };
        const siblings = subtasksByTask.get(editor.taskId) ?? [];
        const result = editor.subtask
          ? await supabase!.from('personal_subtasks').update(values).eq('id', editor.subtask.id).eq('user_id', userId).select('id').single()
          : await supabase!.from('personal_subtasks').insert({ ...values, user_id: userId, task_id: editor.taskId, position: siblings.length }).select('id').single();
        if (result.error) throw result.error;
      }
    }, editor.kind === 'task' ? 'Task category saved.' : 'Subtask saved.');
  }

  async function toggleSubtask(subtask: PersonalSubtask) {
    await mutate(async () => {
      const { error: updateError } = await supabase!.from('personal_subtasks')
        .update({ completed_at: subtask.completed_at ? null : new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', subtask.id)
        .eq('user_id', userId);
      if (updateError) throw updateError;
    }, subtask.completed_at ? 'Subtask reopened.' : 'Subtask completed.');
  }

  async function removeItem() {
    if (!deleting || !supabase) return;
    await mutate(async () => {
      const table = deleting.kind === 'task' ? 'personal_tasks' : 'personal_subtasks';
      const { error: deleteError } = await supabase!.from(table).delete().eq('id', deleting.id).eq('user_id', userId);
      if (deleteError) throw deleteError;
    }, deleting.kind === 'task' ? 'Task category and its subtasks deleted.' : 'Subtask deleted.');
  }

  async function saveTaskOrder(next: PersonalTask[]) {
    await mutate(async () => {
      const { error: reorderError } = await supabase!.rpc('reorder_personal_tasks', { p_ids: next.map(task => task.id) });
      if (reorderError) throw reorderError;
    }, 'Task order saved.');
  }

  async function saveSubtaskOrder(taskId: string, next: PersonalSubtask[]) {
    await mutate(async () => {
      const { error: reorderError } = await supabase!.rpc('reorder_personal_subtasks', {
        p_task_id: taskId,
        p_ids: next.map(subtask => subtask.id),
      });
      if (reorderError) throw reorderError;
    }, 'Subtask order saved.');
  }

  function moveTask(id: string, targetId: string) {
    const next = moveItem(tasks, id, targetId);
    if (next !== tasks) void saveTaskOrder(next);
  }

  function moveSubtask(taskId: string, id: string, targetId: string) {
    const siblings = subtasksByTask.get(taskId) ?? [];
    const next = moveItem(siblings, id, targetId);
    if (next !== siblings) void saveSubtaskOrder(taskId, next);
  }

  function dropTask(event: DragEvent<HTMLElement>, targetId: string) {
    event.preventDefault();
    if (draggedTaskId) moveTask(draggedTaskId, targetId);
    setDraggedTaskId(null);
  }

  function dropSubtask(event: DragEvent<HTMLElement>, taskId: string, targetId: string) {
    event.preventDefault();
    event.stopPropagation();
    if (draggedTaskId) {
      moveTask(draggedTaskId, taskId);
      setDraggedTaskId(null);
      return;
    }
    if (draggedSubtaskId) moveSubtask(taskId, draggedSubtaskId, targetId);
    setDraggedSubtaskId(null);
  }

  function toggleCollapsed(taskId: string) {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  return (
    <section className="personal-tasks" aria-label="Personal task dashboard" aria-busy={loading || saving}>
      <header className="personal-tasks-header">
        <div>
          <span className="eyebrow">YOUR TASKS, YOUR WAY</span>
          <h2>Personal tasks</h2>
          <p>Organize your work into categories and subtasks. Completed focus sessions update their time automatically.</p>
        </div>
        <button type="button" className="compact-primary" disabled={saving} onClick={() => { setError(''); setEditor({ kind: 'task' }); }}>
          <Plus size={15}/>Add category
        </button>
      </header>

      {notice && <p className="message" role="status">{notice}</p>}
      {error && <div className="message error" role="alert">{error}<button type="button" className="text-link" onClick={() => void load()} disabled={saving}>Retry</button></div>}

      {!error && (
        <div className="personal-task-stats">
          <div className="personal-task-periods" role="group" aria-label="Focus statistics period">
            {periods.map(item => (
              <button key={item.value} type="button" aria-pressed={period === item.value} onClick={() => setPeriod(item.value)}>
                {item.label}
              </button>
            ))}
          </div>
          <div className="personal-task-totals">
            <span><strong>{formatDuration(totalMinutes)}</strong> focused</span>
            <span><strong>{totalPomodoros}</strong> completed Pomodoros</span>
          </div>
        </div>
      )}

      {loading ? <p className="empty-state" role="status">Loading your personal tasks…</p> : !error && tasks.length === 0 ? (
        <div className="empty-state personal-task-empty">
          <Folder size={26}/>
          <h3>Start with a category.</h3>
          <p>Create categories such as Office, Study, or Learning, then add subtasks and organize them in any order.</p>
          <button type="button" className="text-link" onClick={() => setEditor({ kind: 'task' })}>Create your first category<Plus size={14}/></button>
        </div>
      ) : !error && (
        <div className="personal-task-list">
          <p className="personal-task-hint">Drag categories or subtasks to reorder them. The arrow buttons also work on touch screens.</p>
          {tasks.map((task, taskIndex) => {
            const children = subtasksByTask.get(task.id) ?? [];
            const completedCount = children.filter(subtask => !!subtask.completed_at).length;
            const taskComplete = children.length > 0 && completedCount === children.length;
            const Icon = taskIcons.find(option => option.name === task.icon)?.Icon ?? Folder;
            const taskStats = getStats(task.id, null);
            const minutes = statValue(taskStats, selectedMetric.metric);
            const pomodoros = statValue(taskStats, selectedPomodoroMetric);
            const isCollapsed = collapsed.has(task.id);

            return (
              <article
                key={task.id}
                className={`personal-task-card${taskComplete ? ' is-complete' : ''}${draggedTaskId === task.id ? ' is-dragging' : ''}`}
                style={{ '--task-color': task.color } as React.CSSProperties}
                onDragOver={event => { if (draggedTaskId) event.preventDefault(); }}
                onDrop={event => dropTask(event, task.id)}
              >
                <header className="personal-task-card-header">
                  <button
                    type="button"
                    className="personal-task-drag-handle"
                    aria-label={`Drag to reorder ${task.title}`}
                    draggable={!saving}
                    onDragStart={event => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', task.id);
                      setDraggedTaskId(task.id);
                    }}
                    onDragEnd={() => setDraggedTaskId(null)}
                  >
                    <GripVertical size={15}/>
                  </button>
                  <button type="button" className="personal-task-collapse" aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${task.title}`} aria-expanded={!isCollapsed} onClick={() => toggleCollapsed(task.id)}>
                    {isCollapsed ? <ChevronRight size={16}/> : <ChevronDown size={16}/>}
                  </button>
                  <span className="personal-task-icon"><Icon size={17}/></span>
                  <div className="personal-task-title">
                    <h3>{task.title}</h3>
                    <span>{completedCount}/{children.length} subtasks{taskComplete ? ' · Complete' : ''}</span>
                  </div>
                  <div className="personal-task-focus-stat"><strong>{formatDuration(minutes)}</strong><small>{pomodoros} Pomodoros</small></div>
                  <div className="personal-task-actions">
                    <button type="button" className="icon-button" aria-label={`Move ${task.title} up`} disabled={saving || taskIndex === 0} onClick={() => moveTask(task.id, tasks[taskIndex - 1]?.id ?? task.id)}><ArrowUp size={14}/></button>
                    <button type="button" className="icon-button" aria-label={`Move ${task.title} down`} disabled={saving || taskIndex === tasks.length - 1} onClick={() => moveTask(task.id, tasks[taskIndex + 1]?.id ?? task.id)}><ArrowDown size={14}/></button>
                    <button type="button" className="icon-button" aria-label={`Edit ${task.title}`} disabled={saving} onClick={() => { setError(''); setEditor({ kind: 'task', task }); }}><Pencil size={14}/></button>
                    <button type="button" className="icon-button" aria-label={`Delete ${task.title}`} disabled={saving} onClick={() => setDeleting({ kind: 'task', id: task.id, title: task.title })}><Trash2 size={14}/></button>
                  </div>
                </header>

                {!isCollapsed && (
                  <div className="personal-subtask-list">
                    {children.map((subtask, index) => {
                      const subtaskStats = getStats(task.id, subtask.id);
                      const subtaskMinutes = statValue(subtaskStats, selectedMetric.metric);
                      const subtaskPomodoros = statValue(subtaskStats, selectedPomodoroMetric);
                      return (
                        <div
                          key={subtask.id}
                          className={`personal-subtask-row${subtask.completed_at ? ' is-complete' : ''}${draggedSubtaskId === subtask.id ? ' is-dragging' : ''}`}
                          onDragOver={event => { event.preventDefault(); event.stopPropagation(); }}
                          onDrop={event => dropSubtask(event, task.id, subtask.id)}
                        >
                          <button
                            type="button"
                            className="personal-task-drag-handle"
                            aria-label={`Drag to reorder ${subtask.title}`}
                            draggable={!saving}
                            onDragStart={event => {
                              event.stopPropagation();
                              event.dataTransfer.effectAllowed = 'move';
                              event.dataTransfer.setData('text/plain', subtask.id);
                              setDraggedSubtaskId(subtask.id);
                            }}
                            onDragEnd={event => { event.stopPropagation(); setDraggedSubtaskId(null); }}
                          >
                            <GripVertical size={14}/>
                          </button>
                          <button type="button" className="personal-subtask-check" aria-label={`${subtask.completed_at ? 'Mark pending' : 'Mark complete'}: ${subtask.title}`} aria-pressed={!!subtask.completed_at} disabled={saving} onClick={() => void toggleSubtask(subtask)}>
                            {subtask.completed_at && <Check size={13}/>}
                          </button>
                          <span className="personal-subtask-title">{subtask.title}</span>
                          <span className="personal-subtask-focus">{formatDuration(subtaskMinutes)} · {subtaskPomodoros} Pomo</span>
                          <div className="personal-task-actions">
                            <button type="button" className="icon-button" aria-label={`Move ${subtask.title} up`} disabled={saving || index === 0} onClick={() => moveSubtask(task.id, subtask.id, children[index - 1]?.id ?? subtask.id)}><ArrowUp size={13}/></button>
                            <button type="button" className="icon-button" aria-label={`Move ${subtask.title} down`} disabled={saving || index === children.length - 1} onClick={() => moveSubtask(task.id, subtask.id, children[index + 1]?.id ?? subtask.id)}><ArrowDown size={13}/></button>
                            <button type="button" className="icon-button" aria-label={`Edit ${subtask.title}`} disabled={saving} onClick={() => { setError(''); setEditor({ kind: 'subtask', taskId: task.id, subtask }); }}><Pencil size={13}/></button>
                            <button type="button" className="icon-button" aria-label={`Delete ${subtask.title}`} disabled={saving} onClick={() => setDeleting({ kind: 'subtask', id: subtask.id, title: subtask.title })}><Trash2 size={13}/></button>
                          </div>
                        </div>
                      );
                    })}
                    <button type="button" className="personal-add-subtask" disabled={saving} onClick={() => { setError(''); setEditor({ kind: 'subtask', taskId: task.id }); }}>
                      <Plus size={14}/>Add subtask
                    </button>
                  </div>
                )}
              </article>
            );
          })}
          <button type="button" className="personal-task-add-more" disabled={saving} onClick={() => { setError(''); setEditor({ kind: 'task' }); }}>
            <Plus size={15}/>Add another category
          </button>
        </div>
      )}

      {editor && (
        <Modal title={`${(editor.kind === 'task' ? editor.task : editor.subtask) ? 'Edit' : 'Add'} ${editor.kind === 'task' ? 'category' : 'subtask'}`} onClose={() => { if (!saving) setEditor(null); }}>
          <form onSubmit={saveEditor}>
            <fieldset disabled={saving} className="personal-task-fieldset">
              <label>
                {editor.kind === 'task' ? 'Category name' : 'Subtask name'}
                <input name="title" required maxLength={editor.kind === 'task' ? 120 : 200} autoFocus defaultValue={editor.kind === 'task' ? editor.task?.title : editor.subtask?.title} placeholder={editor.kind === 'task' ? 'e.g. Office, Study, or Learning' : 'e.g. Course 4201 or Daily reporting'}/>
              </label>
              {editor.kind === 'task' && (
                <>
                  <label>
                    Icon
                    <select name="icon" defaultValue={editor.task?.icon ?? 'Folder'}>
                      {taskIcons.map(({ name, label }) => <option key={name} value={name}>{label}</option>)}
                    </select>
                  </label>
                  <fieldset className="personal-task-color-picker">
                    <legend>Color</legend>
                    {colors.map(color => (
                      <label key={color} style={{ '--swatch': color } as React.CSSProperties}>
                        <input type="radio" name="color" value={color} defaultChecked={(editor.task?.color ?? colors[0]) === color}/>
                        <span className="sr-only">{color}</span>
                      </label>
                    ))}
                  </fieldset>
                </>
              )}
              {error && <p className="message error" role="alert">{error}</p>}
              <div className="modal-actions">
                <button type="button" className="quiet-button" disabled={saving} onClick={() => setEditor(null)}>Cancel</button>
                <button type="submit" className="compact-primary">{saving ? 'Saving…' : 'Save'}</button>
              </div>
            </fieldset>
          </form>
        </Modal>
      )}

      {deleting && (
        <Modal title={deleting.kind === 'task' ? 'Delete this category?' : 'Delete this subtask?'} onClose={() => { if (!saving) setDeleting(null); }}>
          <p className="confirm-copy">
            {deleting.kind === 'task'
              ? `“${deleting.title}” and its subtasks will be deleted. Focus records remain, but will no longer be linked to this category.`
              : `“${deleting.title}” will be deleted. Its focus records remain, but will no longer be linked to this subtask.`}
          </p>
          {error && <p className="message error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="quiet-button" disabled={saving} onClick={() => setDeleting(null)}>Cancel</button>
            <button type="button" className="compact-primary danger-button" disabled={saving} onClick={() => void removeItem()}>{saving ? 'Deleting…' : 'Delete'}</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
