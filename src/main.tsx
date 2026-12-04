import React, { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import {
  ArrowUpRight,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Dumbbell,
  LayoutDashboard,
  ListTodo,
  LogOut,
  Search,
  Sprout,
  Wallet,
  Workflow,
} from 'lucide-react';
import { supabase } from './supabase';
import './style.css';
import './tasks.css';
import './modern.css';
const TaskManager = lazy(() => import('./TaskManager').then(module => ({ default: module.TaskManager })));
const Dashboard = lazy(() => import('./Dashboard').then(module => ({ default: module.Dashboard })));
const Expenses = lazy(() => import('./Expenses').then(module => ({ default: module.Expenses })));
const Learning = lazy(() => import('./Learning').then(module => ({ default: module.Learning })));
const Knowledge = lazy(() => import('./Knowledge').then(module => ({ default: module.Knowledge })));
const Exercise = lazy(() => import('./Exercise').then(module => ({ default: module.Exercise })));

const sections = [
  { name: 'Overview', group: 'daily', badge: 'O', color: '#63C3C9', tag: 'Home', icon: LayoutDashboard, description: 'Your daily rhythm, in one place.', next: 'Your dashboard will come to life as you start tracking tasks, reading, focus, and spending.' },
  { name: 'Task manager', group: 'daily', badge: 'T', color: '#6B3654', tag: 'Today', icon: ListTodo, description: 'Make room for what matters.', next: 'Daily tasks, repeating targets, and your weekday and weekend routines are the next section to build.' },
  { name: 'AI learning', group: 'growth', badge: 'A', color: '#C47AF8', tag: '26 wks', icon: Workflow, description: 'From a first script to real-world automation.', next: 'Your 26-week roadmap, project milestones, and progress tree will live here.' },
  { name: 'Exercise', group: 'growth', badge: 'E', color: '#95D687', tag: '6 mos', icon: Dumbbell, description: 'Build strength, one good session at a time.', next: 'Your weekly split, movement progressions, and workout logs will live here.' },
  { name: 'Knowledge', group: 'growth', badge: 'K', color: '#F5B041', tag: '180 days', icon: BookOpen, description: 'Learn a little. Carry it with you.', next: 'Verified Hadiths, Ayahs, Duas, and your reading collection will live here.' },
  { name: 'Expenses', group: 'daily', badge: 'X', color: '#FF7878', tag: 'Budget', icon: Wallet, description: 'Keep your money in view, one thoughtful entry at a time.', next: '' },
] as const;

function displayNameFromEmail(email?: string): string {
  if (!email) return 'Friend';
  const raw = email.split('@')[0]?.replace(/[._-]+/g, ' ').trim() || 'Friend';
  return raw.split(' ').filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join(' ');
}

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'login' | 'signup' | 'reset' | 'recovery'>('login');
  const [section, setSection] = useState(0);
  const [database, setDatabase] = useState<'checking' | 'ready' | 'missing'>('checking');
  const [dbError, setDbError] = useState('');
  const [today, setToday] = useState(new Date());
  const [dailyOpen, setDailyOpen] = useState(true);
  const [growthOpen, setGrowthOpen] = useState(true);
  const [liveSync, setLiveSync] = useState(true);
  const [railTab, setRailTab] = useState<'stats' | 'spaces'>('spaces');
  const [jumpQuery, setJumpQuery] = useState('');

  useEffect(() => {
    const timer = window.setInterval(() => setToday(new Date()), 60000);
    if (!supabase) { setLoading(false); setError('Add your Supabase connection details to .env.local, then restart the app.'); return () => clearInterval(timer); }
    const { data } = supabase.auth.onAuthStateChange((event, current) => {
      setSession(current); setLoading(false);
      if (event === 'PASSWORD_RECOVERY') setMode('recovery');
    });
    supabase.auth.getSession().then(({ error }) => { if (error) { setError(error.message); setLoading(false); } }).catch((e: Error) => { setError(e.message); setLoading(false); });
    return () => { data.subscription.unsubscribe(); clearInterval(timer); };
  }, []);

  useEffect(() => {
    let active = true;
    if (!session || !supabase) return;
    setDatabase('checking');
    supabase.from('profiles').upsert({ id: session.user.id }, { onConflict: 'id', ignoreDuplicates: true })
      .then(({ error }) => {
        if (!active) return;
        setDatabase(error ? 'missing' : 'ready'); setDbError(error?.message ?? '');
      });
    return () => { active = false; };
  }, [session?.user.id]);

  async function authenticate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!supabase) return;
    setBusy(true); setError(''); setNotice('');
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    try {
      if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
        if (error) throw error;
        if (!data.session) setNotice('Check your email to confirm your account, then sign in.');
      } else if (mode === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
        if (error) throw error; setNotice('If an account exists for this email, a reset link will be sent.');
      } else if (mode === 'recovery') {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error; setMode('login'); setNotice('Your password has been updated.');
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to connect. Please try again.'); }
    finally { setBusy(false); }
  }

  async function signOut() {
    if (!supabase) return;
    setBusy(true); const { error } = await supabase.auth.signOut(); setBusy(false);
    if (error) setError(error.message); else { setMode('login'); setNotice(''); setError(''); }
  }

  if (loading) return <div className="loading" role="status"><Sprout size={32}/> Opening your space…</div>;
  if (!session || mode === 'recovery') return <div className="auth-layout">
    <section className="auth-story">
      <a className="brand" href="/">1Life<span>●</span></a>
      <div>
        <span className="eyebrow">A LITTLE MORE INTENTIONAL</span>
        <h1>One life.<br/>Every day counts.</h1>
        <p>A quiet space for your goals, your growth,<br/>and the things that ground you.</p>
        <div className="auth-preview" aria-hidden="true">
          <div className="auth-preview-bars">
            <span style={{ height: '38%' }}/>
            <span style={{ height: '72%' }}/>
            <span style={{ height: '65%' }}/>
            <span style={{ height: '86%' }}/>
            <span style={{ height: '96%' }}/>
          </div>
          <div className="auth-preview-ring">
            <svg viewBox="0 0 64 64" width="54" height="54">
              <circle cx="32" cy="32" r="24" fill="none" stroke="#E3F5DE" strokeWidth="7"/>
              <circle cx="32" cy="32" r="24" fill="none" stroke="#96D788" strokeWidth="7" strokeLinecap="round" strokeDasharray="150.8" strokeDashoffset="18" transform="rotate(-90 32 32)"/>
            </svg>
            <strong>98%</strong>
          </div>
        </div>
        <div className="story-line"/>
        <span className="story-footer">Faith. Focus. Forward.</span>
      </div>
      <span className="small">YOUR EVERYDAY, WITH PURPOSE</span>
    </section>
    <main className="auth-main"><div className="auth-card"><div className="plant"><Sprout size={26}/></div><span className="eyebrow">WELCOME TO YOUR SPACE</span><h2>{mode === 'signup' ? 'Start your next chapter.' : mode === 'reset' ? 'A fresh start.' : mode === 'recovery' ? 'Choose a new password.' : 'Welcome back.'}</h2><p>{mode === 'signup' ? 'Small steps. A meaningful life.' : mode === 'reset' ? 'We’ll send a password reset link to your email.' : mode === 'recovery' ? 'Use at least eight characters.' : 'Take a breath. Pick up where you left off.'}</p>
      <form onSubmit={authenticate}>
        {mode !== 'recovery' && <label>Email address<input required type="email" name="email" autoComplete="email" placeholder="you@example.com"/></label>}
        {mode !== 'reset' && <label>Password<input required type="password" name="password" minLength={mode === 'login' ? 1 : 8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="Your password"/></label>}
        {error && <p className="message error" role="alert">{error}</p>}{notice && <p className="message" role="status">{notice}</p>}
        <button className="primary" disabled={busy || !supabase}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Send reset link' : mode === 'recovery' ? 'Update password' : 'Sign in'}<ArrowUpRight size={18}/></button>
      </form>
      {mode !== 'recovery' && <div className="auth-links"><button onClick={() => { setMode(mode === 'signup' ? 'login' : 'signup'); setError(''); setNotice(''); }}>{mode === 'signup' ? 'Already have an account? Sign in' : 'New here? Create an account'}</button><button onClick={() => { setMode(mode === 'reset' ? 'login' : 'reset'); setError(''); setNotice(''); }}>{mode === 'reset' ? 'Back to sign in' : 'Forgot password?'}</button></div>}
      <div className="auth-note"><span className="status-dot"/> A space for your personal progress.</div>
    </div></main>
  </div>;

  const selected = sections[section];
  const displayName = displayNameFromEmail(session.user.email);
  const avatarInitial = displayName[0]?.toUpperCase() || 'U';
  const formattedDate = today.toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const formattedTime = today.toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: true });
  const dailyIndices = [0, 1, 5];
  const growthIndices = [2, 3, 4];
  const filteredJump = jumpQuery.trim()
    ? sections.map((item, idx) => ({ ...item, idx })).filter(item =>
      `${item.name} ${item.description}`.toLowerCase().includes(jumpQuery.trim().toLowerCase())
    )
    : [];

  return <div className="app-layout">
    <aside className="sidebar">
      <a className="brand" href="/">1Life<span>●</span></a>
      <span className="workspace-label">YOUR PERSONAL SPACE</span>
      <nav aria-label="Main navigation">
        <div className="nav-group">
          <button type="button" className="nav-group-toggle" aria-expanded={dailyOpen} onClick={() => setDailyOpen(v => !v)}>
            <span>Daily space</span>
            {dailyOpen ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
          </button>
          {dailyOpen && dailyIndices.map(i => {
            const { name, icon: Icon } = sections[i];
            return <button key={name} className={i === section ? 'nav-item active' : 'nav-item'} aria-current={i === section ? 'page' : undefined} onClick={() => setSection(i)}><Icon size={17}/>{name}</button>;
          })}
        </div>
        <div className="nav-divider"/>
        <div className="nav-group">
          <button type="button" className="nav-group-toggle" aria-expanded={growthOpen} onClick={() => setGrowthOpen(v => !v)}>
            <span>Growth</span>
            {growthOpen ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
          </button>
          {growthOpen && growthIndices.map(i => {
            const { name, icon: Icon } = sections[i];
            return <button key={name} className={i === section ? 'nav-item active' : 'nav-item'} aria-current={i === section ? 'page' : undefined} onClick={() => setSection(i)}><Icon size={17}/>{name}</button>;
          })}
        </div>
      </nav>
      <div className="sidebar-bottom">
        <div className="nav-divider"/>
        <span className="account-email">{session.user.email}</span>
        <button className="nav-item" disabled={busy} onClick={signOut}><LogOut size={17}/>Sign out</button>
      </div>
    </aside>
    <main className="workspace">
      <header className="top-bar">
        <div className="top-search-wrap">
          <Search size={16} className="top-search-icon" aria-hidden="true"/>
          <input
            type="search"
            className="top-search"
            aria-label="Quick navigation search"
            placeholder="Search"
            value={jumpQuery}
            onChange={e => setJumpQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && filteredJump.length) {
                setSection(filteredJump[0].idx);
                setJumpQuery('');
              }
            }}
          />
          {filteredJump.length > 0 && <div className="top-search-results">
            {filteredJump.map(item => (
              <button key={item.name} type="button" onClick={() => { setSection(item.idx); setJumpQuery(''); }}>
                <strong>{item.name}</strong>
                <span>{item.description}</span>
              </button>
            ))}
          </div>}
        </div>
        <div className="top-bar-right">
          <button
            type="button"
            role="switch"
            aria-checked={liveSync}
            className={liveSync ? 'live-toggle on' : 'live-toggle'}
            onClick={() => setLiveSync(v => !v)}
          >
            <span className="live-track"><span className="live-thumb"/></span>
            <span>Live</span>
          </button>
          <span className="locale-pill">
            <span>Asia/Dhaka</span>
            <ChevronDown size={14}/>
          </span>
          <button
            type="button"
            className="bell-button"
            aria-label="Toggle workspace highlights"
            onClick={() => setRailTab(tab => tab === 'spaces' ? 'stats' : 'spaces')}
          >
            <Bell size={17}/>
            <span className="bell-dot" aria-hidden="true"/>
          </button>
          <div className="profile-chip">
            <span className="profile-avatar" aria-hidden="true">{avatarInitial}</span>
            <div className="profile-meta">
              <strong>{displayName}</strong>
              <small>{session.user.email}</small>
            </div>
            <ChevronDown size={14} className="profile-caret" aria-hidden="true"/>
          </div>
        </div>
      </header>
      <div className="workspace-body">
        <div className="page-content">
          <span className="greeting-eyebrow">👋 Hey {displayName}!</span>
          <div className="page-title">
            <div>
              <h1>{section === 0 ? 'A fresh beginning.' : selected.name}</h1>
              <p>{selected.description}</p>
            </div>
            <div className="period-chip">
              <span className="date">{formattedDate}</span>
              <span className="period-badge" aria-hidden="true"><ChevronDown size={14}/></span>
            </div>
          </div>
          {error && <p className="message error" role="alert">{error}</p>}{notice && <p className="message" role="status">{notice}</p>}
          <Suspense fallback={<p className="empty-state" role="status">Opening your space…</p>}>{section === 0 ? <Dashboard key={session.user.id} userId={session.user.id} navigate={setSection}/> : section === 1 ? <TaskManager key={session.user.id} userId={session.user.id}/> : section === 2 ? <Learning key={session.user.id} userId={session.user.id}/> : section === 3 ? <Exercise key={session.user.id} userId={session.user.id}/> : section === 4 ? <Knowledge key={session.user.id} userId={session.user.id}/> : section === 5 ? <Expenses key={session.user.id} userId={session.user.id} navigate={setSection}/> : <><section className="welcome-panel"><div><span className="eyebrow">YOUR 1LIFE JOURNEY</span><h2>Build a life you<br/>feel good about.</h2><p>Make space for learning, movement, and faith.<br/>One intentional day at a time.</p><span className="welcome-tag"><Sprout size={16}/> Rooted in purpose</span></div><div className="growth-art" aria-hidden="true"><div className="orbit one"/><div className="orbit two"/><Sprout size={115} strokeWidth={1}/><span className="spark">✦</span></div></section>
          <div className="section-heading"><h2>{section === 0 ? 'Your space is taking shape' : 'Coming in its own time'}</h2><span>FOUNDATION · 01</span></div>
          <div className="foundation-grid"><section className="card"><div className="card-icon"><selected.icon size={23}/></div><h3>{section === 0 ? 'Start with your daily rhythm' : selected.name}</h3><p>{selected.next}</p>{section === 0 && <button className="text-link" onClick={() => setSection(1)}>Explore task manager <ArrowUpRight size={17}/></button>}<span className="subtle-label">Planned section · No activity recorded yet</span></section>
          <section className="card"><span className="eyebrow">GETTING STARTED</span><h3>A strong foundation</h3><div className="check-row"><Check size={17}/><span>Signed in to your personal account</span></div><div className="check-row">{database === 'ready' ? <Check size={17}/> : <Circle size={17}/>}<span>{database === 'checking' ? 'Checking your database…' : database === 'ready' ? 'Profile connected to Supabase' : 'Database setup needs attention'}</span></div><div className="check-row muted"><Circle size={17}/><span>Set up your first daily targets</span></div>{database === 'missing' && <div className="message error" role="alert">Apply the foundation migration in Supabase SQL Editor, then reload.<details><summary>Connection details</summary>{dbError}</details></div>}</section></div>
          </>}</Suspense>
          <footer><Sprout size={16}/><span>Progress begins with showing up.</span><span className="footer-right">1Life · Faith. Focus. Forward.</span></footer>
        </div>
        <aside className="context-rail" aria-label="Workspace quick panel">
          <div className="rail-tabs">
            <button type="button" aria-pressed={railTab === 'stats'} onClick={() => setRailTab('stats')}>Stats</button>
            <button type="button" aria-pressed={railTab === 'spaces'} onClick={() => setRailTab('spaces')}>Spaces</button>
          </div>
          {railTab === 'spaces' ? (
            <div className="rail-list">
              {sections.map((item, i) => (
                <button
                  key={item.name}
                  type="button"
                  className={i === section ? 'rail-card active' : 'rail-card'}
                  onClick={() => setSection(i)}
                >
                  <div className="rail-card-top">
                    <span className="rail-avatar" style={{ background: item.color }}>{item.badge}</span>
                    <span className="rail-time">{item.tag}</span>
                  </div>
                  <div className="rail-card-body">
                    <div>
                      <strong>{item.name}</strong>
                      <p>{item.description}</p>
                    </div>
                    <ChevronRight size={15}/>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="rail-list">
              <div className="rail-stat-card">
                <span className="rail-stat-label">Workspace sync</span>
                <strong>{database === 'ready' ? 'Connected' : database === 'checking' ? 'Checking…' : 'Needs setup'}</strong>
                <small>{liveSync ? `Live · ${formattedTime} BDT` : 'Quiet mode active'}</small>
              </div>
              <div className="rail-stat-card">
                <span className="rail-stat-label">Active section</span>
                <strong>{selected.name}</strong>
                <small>{selected.description}</small>
              </div>
              <div className="rail-stat-card">
                <span className="rail-stat-label">Daily intention</span>
                <strong>Faith. Focus. Forward.</strong>
                <small>{formattedDate} · Asia/Dhaka</small>
              </div>
              <div className="rail-stat-card">
                <span className="rail-stat-label">Life pillars</span>
                <strong>6 spaces active</strong>
                <small>Tasks · Learning · Exercise · Knowledge · Money</small>
              </div>
            </div>
          )}
        </aside>
      </div>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
