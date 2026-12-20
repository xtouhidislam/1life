import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, BookOpen, CheckCheck, Clock, Dumbbell, Pencil, RefreshCw, Sparkles, Wallet } from 'lucide-react';
import { supabase } from './supabase';
import { Modal } from './Modal';
import { LearningProjectCard } from './LearningProjectCard';
import { dhakaDate, weekday } from './task-utils';
import { amountToMinor, currentAndNext, scheduleSlots } from './dashboard-utils';
import type { Slot, TimedTask, RoutineBlock } from './dashboard-utils';
import './dashboard.css';

type Summary = {
  today: string; week_start: string; month_start: string; currency: string; tracking_start: string;
  monthly_score: number; targets_today: number; targets_done: number; weekly_tasks: number; weekly_pages: number; weekly_minutes: number;
  weekly_spent: number; weekly_budget: number | null; weekly_remaining: number | null;
  opening_balance: number | null; monthly_income: number; monthly_expenses: number; monthly_balance: number | null;
  daily_progress: { task_date: string; done: number; total: number }[]; timed_tasks: TimedTask[]; schedule: RoutineBlock[];
};
const errorMessage = (error: unknown) => {
  const e=error as { message?: string; code?: string };
  return ['PGRST202','PGRST205','42P01'].includes(e?.code ?? '') ? 'Dashboard setup is needed. Run 202610310003_dashboard.sql in Supabase SQL Editor, then retry.' : e?.message || 'Unable to connect. Please try again.';
};
function displayDate(date: string): string { return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }

export function Dashboard({ userId, navigate }: { userId: string; navigate: (section: number) => void }) {
  const [now,setNow]=useState(new Date());
  const today=dhakaDate(now);
  const [summary,setSummary]=useState<Summary | null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [saving,setSaving]=useState(false);
  const [editingPlan,setEditingPlan]=useState(false);
  const [formError,setFormError]=useState('');
  const summaryRequest=useRef(0);
  const mutationLock=useRef(false);
  const planPeriod=useRef({month:'',week:''});

  async function loadSummary() {
    const sequence=++summaryRequest.current;
    setLoading(true); setError('');
    try {
      const result=await supabase!.rpc('dashboard_summary'); if (result.error) throw result.error;
      if (sequence===summaryRequest.current) setSummary(result.data as Summary);
    } catch(e) { if(sequence===summaryRequest.current) setError(errorMessage(e)); }
    finally { if(sequence===summaryRequest.current) setLoading(false); }
  }
  useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),15000);return()=>clearInterval(timer);},[]);
  useEffect(()=>{void loadSummary();return()=>{summaryRequest.current++;};},[today,userId]);

  async function mutate(action:()=>Promise<void>,message:string) {
    if(mutationLock.current)return;
    mutationLock.current=true;setSaving(true);setFormError('');setNotice('');
    try {await action();setEditingPlan(false);setNotice(message);await loadSummary();}
    catch(e){setFormError(errorMessage(e));}
    finally{mutationLock.current=false;setSaving(false);}
  }
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(!editingPlan)return;
    const form=new FormData(event.currentTarget);
    try {
      const opening=String(form.get('opening') ?? '').trim(),budget=String(form.get('budget') ?? '').trim();
      const openingMinor=opening===''?null:amountToMinor(opening,true),budgetMinor=budget===''?null:amountToMinor(budget);
      const monthStart=summary!.month_start,weekStart=summary!.week_start;
      await mutate(async()=>{
        // One database transaction keeps the two plan values consistent.
        const {error}=await supabase!.rpc('save_dashboard_plan',{p_opening:openingMinor,p_budget:budgetMinor,p_month:planPeriod.current.month,p_week:planPeriod.current.week});
        if(error)throw error;
      },`Plan saved for the month of ${displayDate(monthStart)} and week of ${displayDate(weekStart)}.`);
    }catch(e){setFormError(errorMessage(e));}
  }
  const openPlan=()=>{
    if(summary)planPeriod.current={month:summary.month_start,week:summary.week_start};
    setFormError('');setEditingPlan(true);
  };
  const money=(minor:number|null)=>minor===null?'Not set':new Intl.NumberFormat('en-BD',{style:'currency',currency:summary?.currency??'BDT',maximumFractionDigits:2}).format(minor/100);
  const schedule=summary?currentAndNext(scheduleSlots(today,summary.timed_tasks,summary.schedule),now.getTime()):{};
  const dailyScore=summary?.targets_today?Math.round(summary.targets_done/summary.targets_today*100):0;
  const todayTasks = summary?.timed_tasks
    .filter(task => task.task_date === today)
    .sort((a,b) => a.start_time.localeCompare(b.start_time))
    .slice(0,4) ?? [];

  return <div className="dashboard">
    <div className="dashboard-actions"><span><span className="status-dot"/>Your day, at a glance</span><button className="quiet-button" disabled={loading||saving} onClick={()=>{void loadSummary();}}><RefreshCw size={13}/>Refresh</button></div>
    {notice&&<p className="message" role="status">{notice}</p>}
    {error?<div className="message error" role="alert">{error}<button className="text-link" onClick={loadSummary}>Retry dashboard</button></div>:loading?<div className="dashboard-loading" role="status">Gathering your day…</div>:summary&&<>
      <div className="overview-hero-grid">
        <section className="focus-hero">
          <div className="focus-hero-copy">
            <h2>Your day, in focus.</h2>
            <p>A clear plan will help matters unfold.</p>
            {schedule.current && <div className="now-row"><span className="now-dot"/><strong>Now · {schedule.current.title}</strong><span>{new Date(schedule.current.start).toLocaleTimeString('en-GB',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',hour12:true})} – {new Date(schedule.current.end).toLocaleTimeString('en-GB',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',hour12:true})}</span></div>}
            {schedule.next && <div className="next-row"><span className="next-dot"/><strong>Next · {schedule.next.title}</strong><span>{new Date(schedule.next.start).toLocaleTimeString('en-GB',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',hour12:true})} – {new Date(schedule.next.end).toLocaleTimeString('en-GB',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',hour12:true})}</span></div>}
            {!schedule.current && !schedule.next && <div className="now-row"><span className="now-dot"/><strong>Open · Your day is flexible</strong></div>}
            <button className="hero-button" onClick={()=>navigate(1)}>View schedule <ArrowRight size={16}/></button>
          </div>
          <div className="hero-orb" aria-hidden="true"><span/><i/><b/></div>
        </section>
        <section className="today-card">
          <div className="today-heading"><h2>Today's tasks</h2><span>{todayTasks.length}/{summary.targets_today}</span></div>
          {todayTasks.length ? <div className="today-task-list">{todayTasks.map(task=><button type="button" className="today-task" key={task.id} onClick={()=>navigate(1)}><span className="task-circle"/><strong>{task.title}</strong></button>)}</div> : <div className="today-empty"><span className="task-circle"/><p>No timed tasks for today.</p><button className="text-link" onClick={()=>navigate(1)}>Plan your day <ArrowRight size={14}/></button></div>}
        </section>
      </div>
      <section className="metric-grid" aria-label="Weekly statistics"><Metric icon={<CheckCheck size={18}/>} label="Tasks completed" value={String(summary.weekly_tasks)} caption=""/><Metric icon={<BookOpen size={18}/>} label="Pages read" value={String(summary.weekly_pages)} caption=""/><Metric icon={<Clock size={18}/>} label="Focus time" value={`${(summary.weekly_minutes/60).toFixed(1)} h`} caption=""/><Metric icon={<Wallet size={18}/>} label="Spent this week" value={money(summary.weekly_spent)} caption=""/></section>
      <div className="overview-bottom-grid">
        <section className="dash-card weekly-card"><div className="overview-card-heading"><h2>Weekly progress</h2><Sparkles size={18}/></div><p>Your everyday progress at a glance.</p><div className="weekly-ring-row"><div className="mini-score-ring" style={{'--score':`${dailyScore * 3.6}deg`} as React.CSSProperties}><span>{dailyScore}%</span></div><div className="weekly-legend"><div><i className="lavender-dot"/><strong>{dailyScore}%</strong><span>Today · {summary.targets_done}/{summary.targets_today} targets</span></div><div><i className="pale-dot"/><strong>{summary.monthly_score}%</strong><span>Monthly average</span></div></div></div><div className="week-bars" aria-label="Daily target completion this week">{summary.daily_progress.map(day=>{const value=day.total?Math.round(day.done/day.total*100):0;return <div key={day.task_date} className={day.task_date===today?'bar-day today':'bar-day'}><div className="bar-track" role="meter" aria-label={`${day.task_date}: daily target completion`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}><div style={{height:`${value}%`}}/></div><span>{['S','M','T','W','T','F','S'][weekday(day.task_date)]}</span><small>{day.task_date>today?'—':`${day.done}/${day.total}`}</small></div>;})}</div></section>
        <section className="dash-card balance-card"><div className="overview-card-heading"><h2>Monthly balance</h2><Wallet size={18}/></div><p>Remaining monthly balance</p><strong className={(summary.monthly_balance??0)<0?'negative balance-value':'balance-value'}>{money(summary.monthly_balance)}</strong><small>Opening balance + income − expenses</small>{(()=>{const maxVal=Math.max(1,Math.abs(summary.opening_balance??0),summary.monthly_income,summary.monthly_expenses);const bars=[summary.opening_balance??0,summary.monthly_income,summary.monthly_expenses,summary.weekly_spent];return <div className="balance-bars">{bars.map((value,index)=><span key={index} className={`balance-bar bar-${index}`} style={{height:`${Math.max(18,Math.round(Math.abs(value)/maxVal*72))}%`}}/> )}</div>;})()}<div className="balance-legend"><div><i className="income-dot"/>Income this month<strong>{money(summary.monthly_income)}</strong></div><div><i className="expense-dot"/>Expenses this month<strong>{money(summary.monthly_expenses)}</strong></div></div><button className="overview-card-button" onClick={openPlan}>Adjust plan <ArrowRight size={14}/></button></section>
        <section className="dash-card learning-card"><div className="overview-card-heading"><h2>AI learning</h2><Sparkles size={18}/></div><p>Keep building your skills, week by week.</p><div className="learning-course"><div className="course-number">01</div><div><small>Week 1</small><strong>Python & APIs</strong><span>5/13 checklist items</span></div><ArrowRight size={15}/></div><button className="overview-card-button primary-button" onClick={()=>navigate(2)}>Continue learning <ArrowRight size={14}/></button></section>
        <section className="dash-card exercise-card"><div className="overview-card-heading"><h2>Exercise</h2><Dumbbell size={18}/></div><p>Build strength, one good session at a time.</p><div className="exercise-session"><strong>Long session + skill work</strong><span>50–60 minutes · Month 2 · Foundation</span></div><button className="overview-card-button outline-button" onClick={()=>navigate(3)}>Log session <ArrowRight size={14}/></button></section>
      </div>
    </>}
    {editingPlan&&<Modal title="Your current money plan" onClose={()=>{if(!saving)setEditingPlan(false);}}><form onSubmit={save}><fieldset disabled={saving} className="dashboard-fieldset"><p className="field-hint plan-hint">Amounts in {summary?.currency}. Leave a field blank to unset it. Negative opening balances are allowed.</p><label>Opening balance · {summary?.month_start.slice(0,7)}<input name="opening" aria-label="Opening balance" type="text" inputMode="decimal" defaultValue={summary?.opening_balance===null?'':((summary?.opening_balance??0)/100).toFixed(2)} placeholder="Not set"/></label><label>Weekly budget · from {summary&&displayDate(summary.week_start)}<input name="budget" aria-label="Weekly budget" type="text" inputMode="decimal" defaultValue={summary?.weekly_budget===null?'':((summary?.weekly_budget??0)/100).toFixed(2)} placeholder="Not set"/></label>{formError&&<p className="message error" role="alert">{formError}</p>}<div className="modal-actions"><button type="button" className="quiet-button" onClick={()=>setEditingPlan(false)}>Cancel</button><button className="compact-primary">{saving?'Saving…':'Save entry'}</button></div></fieldset></form></Modal>}
  </div>;
}

function Metric({icon,label,value,caption}:{icon:React.ReactNode;label:string;value:string;caption:string}) {return <article className="metric-card"><div className="metric-label"><span>{label}</span>{icon}</div><strong>{value}</strong><small>{caption}</small></article>;}
function ScheduleCard({title,slot,fallback,onClick}:{title:string;slot?:Slot;fallback:string;onClick:()=>void}) {
  const time=(value:number)=>new Date(value).toLocaleString('en-GB',{timeZone:'Asia/Dhaka',weekday:'short',hour:'2-digit',minute:'2-digit',hour12:true});
  return <button className="schedule-card" onClick={onClick}><span className="eyebrow">{title}<span>{slot?.source??'Your schedule'}</span></span><strong>{slot?.title??fallback}</strong><small>{slot?`${time(slot.start)} – ${time(slot.end)}`:'Open task manager to plan your day.'}</small><ArrowUpRight size={17}/></button>;
}
