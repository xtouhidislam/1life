import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import {
  Bold,
  Check,
  CheckSquare,
  ChevronLeft,
  Code,
  Copy,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Hash,
  Heading1,
  Heading2,
  Heading3,
  Info,
  Italic,
  LayoutGrid,
  List,
  ListOrdered,
  Lock,
  LockOpen,
  PanelLeft,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Quote,
  RotateCcw,
  Search,
  Sparkles,
  SquarePen,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  X,
} from 'lucide-react';
import { supabase } from './supabase';
import { Modal } from './Modal';
import { dhakaDate } from './task-utils';
import {
  dailyPrompts,
  dateBucket,
  extractTags,
  extractTitleAndSnippet,
  formatNoteHeaderTimestamp,
  formatNoteListTime,
  noteStats,
  noteToMarkdown,
  sanitizeNoteHtml,
  sha256Hex,
} from './journal-utils';
import type { JournalFolder, JournalNote, SmartFolder, SortField } from './journal-utils';
import './journal.css';

type LocalPayload = {
  folders: JournalFolder[];
  notes: JournalNote[];
};

const isMissingTableError = (error: unknown) => {
  const e = error as { code?: string; message?: string };
  return ['PGRST202', 'PGRST205', '42P01'].includes(e?.code ?? '');
};

const errorMessage = (error: unknown) => {
  const e = error as { message?: string };
  return e?.message || 'Unable to connect. Please try again.';
};

function makeLocalId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `local-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function defaultStarterFolders(): JournalFolder[] {
  const now = new Date().toISOString();
  return [
    { id: makeLocalId(), name: 'Notes', is_default: true, created_at: now },
    { id: makeLocalId(), name: 'Daily Journal', is_default: false, created_at: now },
  ];
}

function readLocalJournal(userId: string): LocalPayload {
  try {
    const raw = localStorage.getItem(`1life_journal_v1_${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalPayload>;
      return {
        folders: Array.isArray(parsed.folders) && parsed.folders.length ? parsed.folders : defaultStarterFolders(),
        notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      };
    }
  } catch {
    // Ignore corrupt local data and reinitialize cleanly.
  }
  return { folders: defaultStarterFolders(), notes: [] };
}

function writeLocalJournal(userId: string, payload: LocalPayload) {
  try {
    localStorage.setItem(`1life_journal_v1_${userId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors.
  }
}

async function importedRecordId(userId: string, kind: 'folder' | 'note', localId: string) {
  const hash = (await sha256Hex(`${userId}:journal:${kind}:${localId}`)).padEnd(32, '0').slice(0, 32);
  const variant = ((parseInt(hash[16], 16) & 3) | 8).toString(16);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

async function importLocalJournal(userId: string, local: LocalPayload, initialFolders: JournalFolder[]) {
  if (!supabase) throw new Error('Supabase is not configured.');

  const folders = [...initialFolders];
  const folderIds = new Map<string, string>();
  const defaultFolder = folders.find(folder => folder.is_default) ?? folders[0];

  for (const folder of local.folders) {
    const existing = folders.find(candidate =>
      candidate.id === folder.id ||
      (candidate.name.trim().toLowerCase() === folder.name.trim().toLowerCase() && candidate.is_default === folder.is_default)
    );
    if (existing) {
      folderIds.set(folder.id, existing.id);
      continue;
    }

    const id = await importedRecordId(userId, 'folder', folder.id);
    const { error } = await supabase.from('journal_folders').upsert(
      { id, user_id: userId, name: folder.name, is_default: folder.is_default, created_at: folder.created_at },
      { onConflict: 'id' }
    );
    if (error) throw error;
    folderIds.set(folder.id, id);
    folders.push({ ...folder, id });
  }

  const fallbackFolderId = defaultFolder?.id ?? folders[0]?.id ?? null;
  for (let start = 0; start < local.notes.length; start += 20) {
    const batch = await Promise.all(local.notes.slice(start, start + 20).map(async note => ({
      ...note,
      id: await importedRecordId(userId, 'note', note.id),
      user_id: userId,
      folder_id: note.folder_id ? folderIds.get(note.folder_id) ?? fallbackFolderId : fallbackFolderId,
      body_html: sanitizeNoteHtml(note.body_html),
      tags: Array.isArray(note.tags) ? note.tags : [],
    })));
    const { error } = await supabase.from('journal_notes').upsert(batch, { onConflict: 'id' });
    if (error) throw error;
  }

  const [foldersRes, notesRes] = await Promise.all([
    supabase.from('journal_folders').select('*').eq('user_id', userId).order('is_default', { ascending: false }).order('created_at'),
    supabase.from('journal_notes').select('*').eq('user_id', userId).order('updated_at', { ascending: false }),
  ]);
  if (foldersRes.error) throw foldersRes.error;
  if (notesRes.error) throw notesRes.error;

  return {
    folders: (foldersRes.data ?? []) as JournalFolder[],
    notes: ((notesRes.data ?? []) as JournalNote[]).map(note => ({
      ...note,
      tags: Array.isArray(note.tags) ? note.tags : [],
    })),
  };
}

export function Journal({ userId }: { userId: string }) {
  const [folders, setFolders] = useState<JournalFolder[]>([]);
  const [notes, setNotes] = useState<JournalNote[]>([]);
  const [storageMode, setStorageMode] = useState<'cloud' | 'local'>('cloud');
  const [loading, setLoading] = useState(true);
  const [savingState, setSavingState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Navigation & filter state
  const [selectedFolder, setSelectedFolder] = useState<SmartFolder | string>('all');
  const [selectedTag, setSelectedTag] = useState<string>('');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortField>('updated_at');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [showFolders, setShowFolders] = useState(true);
  const [mobileView, setMobileView] = useState<'list' | 'editor'>('list');

  // Editor UI state
  const [showFormatBar, setShowFormatBar] = useState(true);
  const [showInfo, setShowInfo] = useState(false);
  const [unlockedIds, setUnlockedIds] = useState<Set<string>>(() => new Set());
  const [unlockInput, setUnlockInput] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');

  // Modals
  const [folderModal, setFolderModal] = useState<{ mode: 'create' } | { mode: 'rename'; folder: JournalFolder } | null>(null);
  const [lockModal, setLockModal] = useState<{ note: JournalNote; action: 'lock' | 'remove' } | null>(null);
  const [confirmTrash, setConfirmTrash] = useState<{ kind: 'permanent'; note: JournalNote } | { kind: 'empty' } | { kind: 'folder'; folder: JournalFolder } | null>(null);
  const [modalError, setModalError] = useState('');

  const [today, setToday] = useState(() => dhakaDate());
  const editorRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingDraftRef = useRef<{ noteId: string; html: string; text: string } | null>(null);
  const loadedNoteKeyRef = useRef<string>('');
  const loadSeqRef = useRef(0);
  const storageModeRef = useRef<'cloud' | 'local'>('cloud');

  useEffect(() => {
    storageModeRef.current = storageMode;
  }, [storageMode]);

  useEffect(() => {
    const id = window.setInterval(() => setToday(dhakaDate()), 30000);
    return () => clearInterval(id);
  }, []);

  const persistLocal = useCallback(
    (nextFolders: JournalFolder[], nextNotes: JournalNote[]) => {
      writeLocalJournal(userId, { folders: nextFolders, notes: nextNotes });
    },
    [userId]
  );

  const loadJournal = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError('');
    if (!supabase) {
      const local = readLocalJournal(userId);
      setStorageMode('local');
      setFolders(local.folders);
      setNotes(local.notes);
      setSelectedNoteId(prev => prev ?? local.notes.find(n => !n.deleted_at)?.id ?? null);
      setLoading(false);
      return;
    }

    try {
      const [foldersRes, notesRes] = await Promise.all([
        supabase.from('journal_folders').select('*').eq('user_id', userId).order('is_default', { ascending: false }).order('created_at'),
        supabase.from('journal_notes').select('*').eq('user_id', userId).order('updated_at', { ascending: false }),
      ]);
      if (foldersRes.error) throw foldersRes.error;
      if (notesRes.error) throw notesRes.error;
      if (seq !== loadSeqRef.current) return;

      let loadedFolders = (foldersRes.data ?? []) as JournalFolder[];
      if (loadedFolders.length === 0) {
        const defaults = [
          { user_id: userId, name: 'Notes', is_default: true },
          { user_id: userId, name: 'Daily Journal', is_default: false },
        ];
        const inserted = await supabase.from('journal_folders').insert(defaults).select('*');
        if (!inserted.error && Array.isArray(inserted.data)) {
          loadedFolders = inserted.data as JournalFolder[];
        }
      }

      let loadedNotes = ((notesRes.data ?? []) as JournalNote[]).map(n => ({
        ...n,
        tags: Array.isArray(n.tags) ? n.tags : [],
      }));

      const localKey = `1life_journal_v1_${userId}`;
      const migrationKey = `1life_journal_cloud_import_v1_${userId}`;
      const localRaw = localStorage.getItem(localKey);
      if (localRaw && localStorage.getItem(migrationKey) !== 'complete') {
        const local = readLocalJournal(userId);
        const hasLocalEntries = local.notes.length > 0 || local.folders.some(folder =>
          !(folder.name === 'Notes' && folder.is_default) &&
          !(folder.name === 'Daily Journal' && !folder.is_default)
        );
        if (hasLocalEntries) {
          try {
            const imported = await importLocalJournal(userId, local, loadedFolders);
            if (seq !== loadSeqRef.current) return;
            localStorage.setItem(migrationKey, 'complete');
            loadedFolders = imported.folders;
            loadedNotes = imported.notes;
            setNotice(local.notes.length
              ? `Synced ${local.notes.length} locally saved ${local.notes.length === 1 ? 'note' : 'notes'} to your account.`
              : 'Synced your local journal folders to your account.');
          } catch (importError) {
            if (seq !== loadSeqRef.current) return;
            setStorageMode('local');
            setFolders(local.folders);
            setNotes(local.notes);
            setSelectedNoteId(prev => (prev && local.notes.some(note => note.id === prev) ? prev : local.notes.find(note => !note.deleted_at)?.id ?? null));
            setError(`Could not sync your local notes to the cloud: ${errorMessage(importError)}`);
            return;
          }
        }
      }

      setStorageMode('cloud');
      setFolders(loadedFolders);
      setNotes(loadedNotes);
      setSelectedNoteId(prev => (prev && loadedNotes.some(n => n.id === prev) ? prev : loadedNotes.find(n => !n.deleted_at)?.id ?? null));
    } catch (e) {
      if (seq !== loadSeqRef.current) return;
      if (isMissingTableError(e)) {
        const local = readLocalJournal(userId);
        setStorageMode('local');
        setFolders(local.folders);
        setNotes(local.notes);
        setSelectedNoteId(prev => (prev && local.notes.some(n => n.id === prev) ? prev : local.notes.find(n => !n.deleted_at)?.id ?? null));
      } else {
        setError(errorMessage(e));
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadJournal();
    return () => {
      loadSeqRef.current++;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [loadJournal]);

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const draft = pendingDraftRef.current;
    if (!draft) return;
    pendingDraftRef.current = null;

    const cleanHtml = sanitizeNoteHtml(draft.html);
    const { title } = extractTitleAndSnippet(draft.text);
    const tags = extractTags(draft.text);
    const updated_at = new Date().toISOString();

    setSavingState('saving');
    setNotes(prev => {
      const next = prev.map(n =>
        n.id === draft.noteId ? { ...n, title, body_html: cleanHtml, body_text: draft.text, tags, updated_at } : n
      );
      if (storageModeRef.current === 'local') persistLocal(folders, next);
      return next;
    });

    if (storageModeRef.current === 'cloud' && supabase) {
      const { error } = await supabase
        .from('journal_notes')
        .update({ title, body_html: cleanHtml, body_text: draft.text, tags, updated_at })
        .eq('id', draft.noteId)
        .eq('user_id', userId);
      if (error) {
        setSavingState('error');
        setError(errorMessage(error));
        return;
      }
    }
    setSavingState('saved');
  }, [folders, persistLocal, userId]);

  async function selectNote(noteId: string | null) {
    if (noteId === selectedNoteId) {
      if (noteId) setMobileView('editor');
      return;
    }
    await flushPendingSave();
    setUnlockInput('');
    setUnlockError('');
    setShowInfo(false);
    setAddingTag(false);
    setSelectedNoteId(noteId);
    if (noteId) setMobileView('editor');
  }

  const activeNotes = useMemo(() => notes.filter(n => !n.deleted_at), [notes]);
  const trashedNotes = useMemo(() => notes.filter(n => !!n.deleted_at), [notes]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of activeNotes) {
      for (const tag of note.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [activeNotes]);

  const filteredNotes = useMemo(() => {
    let base: JournalNote[];
    if (selectedFolder === 'trash') {
      base = trashedNotes;
    } else if (selectedFolder === 'pinned') {
      base = activeNotes.filter(n => n.pinned);
    } else if (selectedFolder === 'all') {
      base = activeNotes;
    } else {
      base = activeNotes.filter(n => n.folder_id === selectedFolder);
    }

    if (selectedTag && selectedFolder !== 'trash') {
      base = base.filter(n => n.tags.includes(selectedTag));
    }

    const q = search.trim().toLowerCase();
    if (q) {
      base = base.filter(n => {
        const textPool = n.locked && !unlockedIds.has(n.id) ? n.title : `${n.title} ${n.body_text} ${n.tags.map(t => `#${t}`).join(' ')}`;
        return textPool.toLowerCase().includes(q);
      });
    }

    return [...base].sort((a, b) => {
      if (sortBy === 'title') return (a.title || 'New Note').localeCompare(b.title || 'New Note');
      return b[sortBy].localeCompare(a[sortBy]);
    });
  }, [activeNotes, trashedNotes, selectedFolder, selectedTag, search, sortBy, unlockedIds]);

  const pinnedGroup = useMemo(
    () => (selectedFolder === 'trash' ? [] : filteredNotes.filter(n => n.pinned)),
    [filteredNotes, selectedFolder]
  );
  const unpinnedGroups = useMemo(() => {
    const list = selectedFolder === 'trash' ? filteredNotes : filteredNotes.filter(n => !n.pinned);
    if (sortBy === 'title') {
      return list.length ? [['All matching notes', list] as const] : [];
    }
    const order = ['Today', 'Yesterday', 'Previous 7 Days', 'Previous 30 Days', 'Earlier'] as const;
    const map = new Map<string, JournalNote[]>();
    for (const label of order) map.set(label, []);
    for (const note of list) {
      const stamp = sortBy === 'created_at' ? note.created_at : note.updated_at;
      const bucket = dateBucket(stamp, today);
      map.get(bucket)!.push(note);
    }
    return order.map(label => [label, map.get(label)!] as const).filter(([, items]) => items.length > 0);
  }, [filteredNotes, selectedFolder, sortBy, today]);

  const selectedNote = useMemo(
    () => notes.find(n => n.id === selectedNoteId) ?? null,
    [notes, selectedNoteId]
  );

  const isSelectedLocked = !!(selectedNote && selectedNote.locked && !unlockedIds.has(selectedNote.id));

  // Sync DOM contentEditable ONLY when switching notes or unlocking a locked note
  useEffect(() => {
    const el = editorRef.current;
    if (!el || !selectedNote || isSelectedLocked) {
      loadedNoteKeyRef.current = '';
      return;
    }
    const key = `${selectedNote.id}:${isSelectedLocked ? 'locked' : 'open'}`;
    if (loadedNoteKeyRef.current !== key) {
      loadedNoteKeyRef.current = key;
      el.innerHTML = sanitizeNoteHtml(selectedNote.body_html);
    }
  }, [selectedNote, isSelectedLocked]);

  const scheduleEditorSave = useCallback(() => {
    const el = editorRef.current;
    if (!el || !selectedNote || selectedNote.deleted_at || isSelectedLocked) return;
    const html = sanitizeNoteHtml(el.innerHTML);
    const text = el.innerText.replace(/\u00a0/g, ' ');
    pendingDraftRef.current = { noteId: selectedNote.id, html, text };

    const { title } = extractTitleAndSnippet(text);
    const tags = extractTags(text);
    const updated_at = new Date().toISOString();
    setNotes(prev => prev.map(n => (n.id === selectedNote.id ? { ...n, title, body_html: html, body_text: text, tags, updated_at } : n)));
    setSavingState('saving');

    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void flushPendingSave();
    }, 450);
  }, [flushPendingSave, isSelectedLocked, selectedNote]);

  async function createNote(initialHtml = '', initialText = '') {
    await flushPendingSave();
    setNotice('');
    setError('');
    const defaultFolder =
      selectedFolder !== 'all' && selectedFolder !== 'pinned' && selectedFolder !== 'trash'
        ? selectedFolder
        : folders.find(f => f.is_default)?.id ?? folders[0]?.id ?? null;

    const now = new Date().toISOString();
    const { title } = extractTitleAndSnippet(initialText);
    const tags = extractTags(initialText);
    const cleanHtml = sanitizeNoteHtml(initialHtml);

    if (storageMode === 'local' || !supabase) {
      const created: JournalNote = {
        id: makeLocalId(),
        folder_id: defaultFolder,
        title: initialText ? title : 'New Note',
        body_html: cleanHtml,
        body_text: initialText,
        tags,
        pinned: selectedFolder === 'pinned',
        locked: false,
        lock_hash: '',
        deleted_at: null,
        created_at: now,
        updated_at: now,
      };
      const nextNotes = [created, ...notes];
      setNotes(nextNotes);
      persistLocal(folders, nextNotes);
      if (selectedFolder === 'trash') setSelectedFolder('all');
      setSelectedNoteId(created.id);
      setMobileView('editor');
      window.setTimeout(() => editorRef.current?.focus(), 40);
      return;
    }

    setSavingState('saving');
    try {
      const { data, error } = await supabase
        .from('journal_notes')
        .insert({
          user_id: userId,
          folder_id: defaultFolder,
          title: initialText ? title : 'New Note',
          body_html: cleanHtml,
          body_text: initialText,
          tags,
          pinned: selectedFolder === 'pinned',
        })
        .select('*')
        .single();
      if (error) throw error;
      const created = { ...(data as JournalNote), tags: Array.isArray((data as JournalNote).tags) ? (data as JournalNote).tags : [] };
      setNotes(prev => [created, ...prev]);
      if (selectedFolder === 'trash') setSelectedFolder('all');
      setSelectedNoteId(created.id);
      setMobileView('editor');
      setSavingState('saved');
      window.setTimeout(() => editorRef.current?.focus(), 40);
    } catch (e) {
      setSavingState('error');
      setError(errorMessage(e));
    }
  }

  async function updateNoteFields(noteId: string, patch: Partial<JournalNote>, message?: string) {
    if (pendingDraftRef.current?.noteId === noteId) await flushPendingSave();
    const updated_at = new Date().toISOString();
    const mergedPatch = { ...patch, updated_at };
    setNotes(prev => {
      const next = prev.map(n => (n.id === noteId ? { ...n, ...mergedPatch } : n));
      if (storageModeRef.current === 'local') persistLocal(folders, next);
      return next;
    });
    if (storageModeRef.current === 'cloud' && supabase) {
      const { error } = await supabase.from('journal_notes').update(mergedPatch).eq('id', noteId).eq('user_id', userId);
      if (error) {
        setError(errorMessage(error));
        return;
      }
    }
    if (message) setNotice(message);
  }

  async function moveToTrash(note: JournalNote) {
    if (pendingDraftRef.current?.noteId === note.id) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      pendingDraftRef.current = null;
    }
    const deleted_at = new Date().toISOString();
    await updateNoteFields(note.id, { deleted_at, pinned: false }, 'Moved to Recently Deleted.');
    if (selectedNoteId === note.id) {
      const nextCandidate = activeNotes.find(n => n.id !== note.id);
      setSelectedNoteId(nextCandidate?.id ?? null);
      if (!nextCandidate) setMobileView('list');
    }
  }

  async function restoreNote(note: JournalNote) {
    await updateNoteFields(note.id, { deleted_at: null }, 'Note restored.');
    const nextTrash = trashedNotes.find(n => n.id !== note.id);
    if (selectedNoteId === note.id) setSelectedNoteId(nextTrash?.id ?? null);
  }

  async function permanentlyDeleteNote(note: JournalNote) {
    if (pendingDraftRef.current?.noteId === note.id) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      pendingDraftRef.current = null;
    }
    setNotes(prev => {
      const next = prev.filter(n => n.id !== note.id);
      if (storageModeRef.current === 'local') persistLocal(folders, next);
      return next;
    });
    if (storageModeRef.current === 'cloud' && supabase) {
      const { error } = await supabase.from('journal_notes').delete().eq('id', note.id).eq('user_id', userId);
      if (error) {
        setError(errorMessage(error));
        return;
      }
    }
    setConfirmTrash(null);
    setNotice('Note permanently deleted.');
    if (selectedNoteId === note.id) {
      const nextTrash = trashedNotes.find(n => n.id !== note.id);
      setSelectedNoteId(nextTrash?.id ?? null);
      if (!nextTrash) setMobileView('list');
    }
  }

  async function emptyTrash() {
    const ids = trashedNotes.map(n => n.id);
    if (!ids.length) return;
    setNotes(prev => {
      const next = prev.filter(n => !n.deleted_at);
      if (storageModeRef.current === 'local') persistLocal(folders, next);
      return next;
    });
    if (storageModeRef.current === 'cloud' && supabase) {
      const { error } = await supabase.from('journal_notes').delete().in('id', ids).eq('user_id', userId);
      if (error) {
        setError(errorMessage(error));
        return;
      }
    }
    setConfirmTrash(null);
    setSelectedNoteId(null);
    setMobileView('list');
    setNotice('Recently Deleted emptied.');
  }

  async function saveFolderModal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!folderModal) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get('folder_name') ?? '').trim();
    if (!name) {
      setModalError('Enter a folder name.');
      return;
    }
    setModalError('');
    if (folderModal.mode === 'create') {
      const now = new Date().toISOString();
      if (storageMode === 'local' || !supabase) {
        const created: JournalFolder = { id: makeLocalId(), name, is_default: false, created_at: now };
        const nextFolders = [...folders, created];
        setFolders(nextFolders);
        persistLocal(nextFolders, notes);
        setSelectedFolder(created.id);
        setFolderModal(null);
        return;
      }
      const { data, error } = await supabase
        .from('journal_folders')
        .insert({ user_id: userId, name, is_default: false })
        .select('*')
        .single();
      if (error) { setModalError(errorMessage(error)); return; }
      setFolders(prev => [...prev, data as JournalFolder]);
      setSelectedFolder((data as JournalFolder).id);
      setFolderModal(null);
    } else {
      const target = folderModal.folder;
      setFolders(prev => {
        const next = prev.map(f => (f.id === target.id ? { ...f, name } : f));
        if (storageModeRef.current === 'local') persistLocal(next, notes);
        return next;
      });
      if (storageModeRef.current === 'cloud' && supabase) {
        const { error } = await supabase.from('journal_folders').update({ name }).eq('id', target.id).eq('user_id', userId);
        if (error) { setModalError(errorMessage(error)); return; }
      }
      setFolderModal(null);
    }
  }

  async function deleteFolder(folder: JournalFolder) {
    const fallbackFolderId = folders.find(f => f.id !== folder.id && f.is_default)?.id ?? folders.find(f => f.id !== folder.id)?.id ?? null;
    const nextFolders = folders.filter(f => f.id !== folder.id);
    const nextNotes = notes.map(n => (n.folder_id === folder.id ? { ...n, folder_id: fallbackFolderId } : n));
    setFolders(nextFolders);
    setNotes(nextNotes);
    if (storageMode === 'local') persistLocal(nextFolders, nextNotes);
    if (storageMode === 'cloud' && supabase) {
      const { error } = await supabase.from('journal_folders').delete().eq('id', folder.id).eq('user_id', userId);
      if (error) { setError(errorMessage(error)); return; }
    }
    if (selectedFolder === folder.id) setSelectedFolder('all');
    setConfirmTrash(null);
    setNotice(`Folder "${folder.name}" deleted; notes kept.`);
  }

  async function handleLockSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lockModal) return;
    const form = new FormData(event.currentTarget);
    const passcode = String(form.get('passcode') ?? '').trim();
    if (passcode.length < 4) {
      setModalError('Use at least 4 characters for the passcode.');
      return;
    }
    const hash = await sha256Hex(passcode);
    if (lockModal.action === 'lock') {
      await updateNoteFields(lockModal.note.id, { locked: true, lock_hash: hash }, 'Note locked.');
      setUnlockedIds(prev => {
        const next = new Set(prev);
        next.delete(lockModal.note.id);
        return next;
      });
      setLockModal(null);
    } else {
      if (hash !== lockModal.note.lock_hash) {
        setModalError('Incorrect passcode.');
        return;
      }
      await updateNoteFields(lockModal.note.id, { locked: false, lock_hash: '' }, 'Lock removed.');
      setUnlockedIds(prev => {
        const next = new Set(prev);
        next.add(lockModal.note.id);
        return next;
      });
      setLockModal(null);
    }
  }

  async function attemptUnlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedNote) return;
    const hash = await sha256Hex(unlockInput.trim());
    if (hash !== selectedNote.lock_hash) {
      setUnlockError('Incorrect passcode. Try again.');
      return;
    }
    setUnlockError('');
    setUnlockInput('');
    setUnlockedIds(prev => new Set(prev).add(selectedNote.id));
  }

  function applyCommand(command: string, value?: string) {
    const el = editorRef.current;
    if (!el || isSelectedLocked || selectedNote?.deleted_at) return;
    el.focus();
    document.execCommand(command, false, value);
    scheduleEditorSave();
  }

  function toggleInlineCode() {
    const el = editorRef.current;
    if (!el || isSelectedLocked || selectedNote?.deleted_at) return;
    el.focus();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const parentCode = (sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest('code');
    if (parentCode) {
      const textNode = document.createTextNode(parentCode.textContent ?? '');
      parentCode.replaceWith(textNode);
    } else if (!range.collapsed) {
      const code = document.createElement('code');
      code.appendChild(range.extractContents());
      range.insertNode(code);
    } else {
      const code = document.createElement('code');
      code.textContent = 'code';
      range.insertNode(code);
    }
    scheduleEditorSave();
  }

  function insertChecklist() {
    const el = editorRef.current;
    if (!el || isSelectedLocked || selectedNote?.deleted_at) return;
    el.focus();
    const sel = window.getSelection();
    const anchor = sel?.anchorNode;
    const currentUl = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest('ul.apple-checklist');
    if (currentUl) {
      const li = document.createElement('li');
      li.setAttribute('data-checked', 'false');
      li.innerHTML = '<br>';
      currentUl.appendChild(li);
      const range = document.createRange();
      range.setStart(li, 0);
      range.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(range);
      scheduleEditorSave();
      return;
    }

    const selectedText = sel && !sel.isCollapsed ? sel.toString() : '';
    const ul = document.createElement('ul');
    ul.className = 'apple-checklist';
    const li = document.createElement('li');
    li.setAttribute('data-checked', 'false');
    if (selectedText.trim()) li.textContent = selectedText.trim();
    else li.innerHTML = '<br>';
    ul.appendChild(li);

    if (sel && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(ul);
      const nextRange = document.createRange();
      nextRange.setStart(li, li.childNodes.length);
      nextRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nextRange);
    } else {
      el.appendChild(ul);
    }
    scheduleEditorSave();
  }

  function insertDailyPrompt() {
    const el = editorRef.current;
    if (!el || isSelectedLocked || selectedNote?.deleted_at) return;
    el.focus();
    const prompt = dailyPrompts[Math.floor(Math.random() * dailyPrompts.length)];
    const html = `<blockquote>${prompt}</blockquote><p><br></p>`;
    document.execCommand('insertHTML', false, html);
    scheduleEditorSave();
  }

  function insertCurrentDate() {
    const el = editorRef.current;
    if (!el || isSelectedLocked || selectedNote?.deleted_at) return;
    el.focus();
    const label = new Date().toLocaleDateString('en-GB', {
      timeZone: 'Asia/Dhaka',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    document.execCommand('insertText', false, label);
    scheduleEditorSave();
  }

  function handleEditorClick(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement | null;
    const li = target?.closest('ul.apple-checklist > li') as HTMLLIElement | null;
    if (!li) return;
    const rect = li.getBoundingClientRect();
    // Clicking the left circular checkbox area toggles checked state
    if (event.clientX - rect.left <= 30) {
      event.preventDefault();
      const nextChecked = li.getAttribute('data-checked') === 'true' ? 'false' : 'true';
      li.setAttribute('data-checked', nextChecked);
      scheduleEditorSave();
    }
  }

  function handleEditorKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
      event.preventDefault();
      applyCommand('bold');
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'i') {
      event.preventDefault();
      applyCommand('italic');
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'u') {
      event.preventDefault();
      applyCommand('underline');
    }
  }

  function handleEditorKeyUp(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Enter') {
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      const li = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest('ul.apple-checklist > li') as HTMLLIElement | null;
      if (li && li.textContent?.trim() === '') {
        li.setAttribute('data-checked', 'false');
        scheduleEditorSave();
      }
    }
  }

  function appendTagToNote(rawTag: string) {
    const clean = rawTag.trim().replace(/^#+/, '').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
    if (!clean || !editorRef.current || !selectedNote) return;
    if (selectedNote.tags.includes(clean)) {
      setAddingTag(false);
      setNewTagInput('');
      return;
    }
    const p = document.createElement('p');
    p.textContent = `#${clean}`;
    editorRef.current.appendChild(p);
    setAddingTag(false);
    setNewTagInput('');
    scheduleEditorSave();
  }

  function exportMarkdown(note: JournalNote) {
    const folderName = folders.find(f => f.id === note.folder_id)?.name;
    const md = noteToMarkdown(note, folderName);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const slug = (note.title || 'note').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'note';
    link.download = `${slug}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice('Exported note as Markdown.');
  }

  async function copyNoteText(note: JournalNote) {
    try {
      await navigator.clipboard.writeText(note.body_text || note.title);
      setNotice('Copied note text to clipboard.');
    } catch {
      setError('Clipboard access was denied by browser.');
    }
  }

  const currentFolderLabel =
    selectedFolder === 'all'
      ? 'All Notes'
      : selectedFolder === 'pinned'
      ? 'Pinned'
      : selectedFolder === 'trash'
      ? 'Recently Deleted'
      : folders.find(f => f.id === selectedFolder)?.name ?? 'Notes';

  const stats = useMemo(() => noteStats(selectedNote?.body_text ?? ''), [selectedNote?.body_text]);

  const renderNoteCard = (note: JournalNote) => {
    const lockedHidden = note.locked && !unlockedIds.has(note.id);
    const { title, snippet } = extractTitleAndSnippet(note.body_text);
    const displayTitle = note.title || title || 'New Note';
    const displaySnippet = lockedHidden ? 'Locked note — enter passcode to view' : snippet || 'No additional text';
    const folderName = folders.find(f => f.id === note.folder_id)?.name;
    const active = selectedNoteId === note.id;

    return (
      <div
        key={note.id}
        role="button"
        tabIndex={0}
        aria-pressed={active}
        className={active ? 'journal-note-card active' : 'journal-note-card'}
        onClick={() => void selectNote(note.id)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            void selectNote(note.id);
          }
        }}
      >
        <div className="journal-note-card-top">
          <strong>
            {note.pinned && <Pin size={12} className="note-pin-glyph" aria-label="Pinned"/>}
            {note.locked && <Lock size={12} className="note-lock-glyph" aria-label="Locked"/>}
            <span>{displayTitle}</span>
          </strong>
          {!note.deleted_at && (
            <div className="journal-card-hover-actions" onClick={e => e.stopPropagation()}>
              <button
                type="button"
                className="icon-button"
                aria-label={note.pinned ? `Unpin ${displayTitle}` : `Pin ${displayTitle}`}
                onClick={() => void updateNoteFields(note.id, { pinned: !note.pinned })}
              >
                {note.pinned ? <PinOff size={13}/> : <Pin size={13}/>}
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={`Delete ${displayTitle}`}
                onClick={() => void moveToTrash(note)}
              >
                <Trash2 size={13}/>
              </button>
            </div>
          )}
        </div>
        <div className="journal-note-card-meta">
          <time>{formatNoteListTime(note.updated_at, today)}</time>
          <span className="journal-note-snippet">{displaySnippet}</span>
        </div>
        <div className="journal-note-card-footer">
          {folderName && (
            <span className="note-folder-chip">
              <Folder size={10}/>
              {folderName}
            </span>
          )}
          {!lockedHidden && note.tags.slice(0, 2).map(tag => (
            <span key={tag} className="note-tag-chip">#{tag}</span>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="journal-app">
      {notice && <p className="message" role="status">{notice}</p>}
      {error && (
        <div className="message error" role="alert">
          {error}{' '}
          <button type="button" className="text-link" onClick={() => void loadJournal()}>Retry</button>
        </div>
      )}

      <div className={`notes-shell ${showFolders ? 'with-folders' : 'no-folders'} mobile-${mobileView}`}>
        {/* PANE 1: APPLE NOTES FOLDERS & TAGS SIDEBAR */}
        {showFolders && (
          <aside className="notes-folders-pane" aria-label="Journal folders">
            <div className="notes-pane-head">
              <span>Folders</span>
              <button
                type="button"
                className="icon-button"
                aria-label="New folder"
                onClick={() => { setModalError(''); setFolderModal({ mode: 'create' }); }}
              >
                <FolderPlus size={16}/>
              </button>
            </div>

            <div className="notes-folder-list">
              <button
                type="button"
                className={selectedFolder === 'all' && !selectedTag ? 'notes-folder-item active' : 'notes-folder-item'}
                onClick={() => { setSelectedFolder('all'); setSelectedTag(''); setMobileView('list'); }}
              >
                <FileText size={15}/>
                <span>All Notes</span>
                <small>{activeNotes.length}</small>
              </button>

              <button
                type="button"
                className={selectedFolder === 'pinned' && !selectedTag ? 'notes-folder-item active' : 'notes-folder-item'}
                onClick={() => { setSelectedFolder('pinned'); setSelectedTag(''); setMobileView('list'); }}
              >
                <Pin size={15}/>
                <span>Pinned</span>
                <small>{activeNotes.filter(n => n.pinned).length}</small>
              </button>

              <div className="notes-folder-divider">My Folders</div>

              {folders.map(folder => {
                const count = activeNotes.filter(n => n.folder_id === folder.id).length;
                const isActive = selectedFolder === folder.id && !selectedTag;
                return (
                  <div key={folder.id} className={isActive ? 'notes-folder-row active' : 'notes-folder-row'}>
                    <button
                      type="button"
                      className="notes-folder-item"
                      onClick={() => { setSelectedFolder(folder.id); setSelectedTag(''); setMobileView('list'); }}
                    >
                      <Folder size={15}/>
                      <span>{folder.name}</span>
                      <small>{count}</small>
                    </button>
                    {!folder.is_default && (
                      <div className="notes-folder-actions">
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={`Rename ${folder.name}`}
                          onClick={() => { setModalError(''); setFolderModal({ mode: 'rename', folder }); }}
                        >
                          <Pencil size={12}/>
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={`Delete ${folder.name}`}
                          onClick={() => { setModalError(''); setConfirmTrash({ kind: 'folder', folder }); }}
                        >
                          <Trash2 size={12}/>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                className={selectedFolder === 'trash' ? 'notes-folder-item trash active' : 'notes-folder-item trash'}
                onClick={() => { setSelectedFolder('trash'); setSelectedTag(''); setMobileView('list'); }}
              >
                <Trash2 size={15}/>
                <span>Recently Deleted</span>
                <small>{trashedNotes.length}</small>
              </button>
            </div>

            {allTags.length > 0 && (
              <div className="notes-tags-section">
                <div className="notes-folder-divider">Tags</div>
                <div className="notes-tag-cloud">
                  {allTags.map(([tag, count]) => (
                    <button
                      key={tag}
                      type="button"
                      className={selectedTag === tag ? 'notes-tag-filter active' : 'notes-tag-filter'}
                      onClick={() => {
                        setSelectedTag(prev => (prev === tag ? '' : tag));
                        if (selectedFolder === 'trash') setSelectedFolder('all');
                        setMobileView('list');
                      }}
                    >
                      <Hash size={11}/>
                      {tag}
                      <span>{count}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="notes-storage-badge">
              <span className={storageMode === 'cloud' ? 'sync-dot cloud' : 'sync-dot local'}/>
              {storageMode === 'cloud'
                ? 'Synced to cloud'
                : !supabase
                  ? 'Saved on this device · Configure Supabase to sync'
                  : 'Saved on this device · Apply migration 202612050009_journal.sql'}
            </div>
          </aside>
        )}

        {/* PANE 2: NOTES LIST / GALLERY */}
        <section className="notes-list-pane" aria-label="Notes list">
          <div className="notes-list-header">
            <div className="notes-list-title-row">
              <button
                type="button"
                className="icon-button notes-folder-toggle"
                aria-label={showFolders ? 'Hide folders' : 'Show folders'}
                onClick={() => setShowFolders(v => !v)}
              >
                <PanelLeft size={17}/>
              </button>
              <div>
                <h2>{selectedTag ? `#${selectedTag}` : currentFolderLabel}</h2>
                <small>{filteredNotes.length} {filteredNotes.length === 1 ? 'note' : 'notes'}</small>
              </div>
              <div className="notes-list-controls">
                <button
                  type="button"
                  className={viewMode === 'grid' ? 'icon-button active-tool' : 'icon-button'}
                  aria-label={viewMode === 'list' ? 'Switch to gallery view' : 'Switch to list view'}
                  onClick={() => setViewMode(m => (m === 'list' ? 'grid' : 'list'))}
                >
                  {viewMode === 'list' ? <LayoutGrid size={16}/> : <List size={16}/>}
                </button>
                {selectedFolder === 'trash' ? (
                  trashedNotes.length > 0 && (
                    <button
                      type="button"
                      className="quiet-button empty-trash-btn"
                      onClick={() => setConfirmTrash({ kind: 'empty' })}
                    >
                      Empty
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    className="notes-new-btn"
                    aria-label="New note"
                    onClick={() => void createNote()}
                  >
                    <SquarePen size={16}/>
                  </button>
                )}
              </div>
            </div>

            <div className="notes-search-sort">
              <div className="notes-search-box">
                <Search size={14} aria-hidden="true"/>
                <input
                  type="search"
                  aria-label="Search notes"
                  placeholder="Search notes or #tags…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
                {search && (
                  <button type="button" className="icon-button" aria-label="Clear search" onClick={() => setSearch('')}>
                    <X size={13}/>
                  </button>
                )}
              </div>
              <select
                aria-label="Sort notes"
                value={sortBy}
                onChange={e => setSortBy(e.target.value as SortField)}
              >
                <option value="updated_at">Date Edited</option>
                <option value="created_at">Date Created</option>
                <option value="title">Title</option>
              </select>
            </div>
          </div>

          <div className={viewMode === 'grid' ? 'notes-scroll-area grid-view' : 'notes-scroll-area'}>
            {loading ? (
              <p className="empty-state" role="status">Opening your notes…</p>
            ) : filteredNotes.length === 0 ? (
              <div className="empty-state notes-empty-list">
                <SquarePen size={26}/>
                <h3>{selectedFolder === 'trash' ? 'Recently Deleted is empty' : search || selectedTag ? 'No matching notes' : 'No notes yet'}</h3>
                <p>
                  {selectedFolder === 'trash'
                    ? 'Deleted notes stay here until you restore or remove them permanently.'
                    : 'Write a quick thought, daily reflection, or checklist.'}
                </p>
                {selectedFolder !== 'trash' && (
                  <button type="button" className="compact-primary" onClick={() => void createNote()}>
                    <Plus size={14}/>New note
                  </button>
                )}
              </div>
            ) : (
              <>
                {pinnedGroup.length > 0 && (
                  <div className="notes-group">
                    <div className="notes-group-label">Pinned</div>
                    <div className="notes-group-cards">{pinnedGroup.map(renderNoteCard)}</div>
                  </div>
                )}
                {unpinnedGroups.map(([label, items]) => (
                  <div className="notes-group" key={label}>
                    <div className="notes-group-label">{label}</div>
                    <div className="notes-group-cards">{items.map(renderNoteCard)}</div>
                  </div>
                ))}
              </>
            )}
          </div>
        </section>

        {/* PANE 3: APPLE NOTES RICH EDITOR */}
        <section className="notes-editor-pane" aria-label="Note editor">
          {!selectedNote ? (
            <div className="notes-editor-empty">
              <div className="notes-editor-empty-icon"><SquarePen size={30}/></div>
              <h3>Select a note or create a new one</h3>
              <p>Capture ideas, checklists, and daily reflections with Apple Notes–style formatting, folders, pinning, tags, and note locking.</p>
              <div className="notes-empty-actions">
                <button type="button" className="compact-primary" onClick={() => void createNote()}>
                  <Plus size={15}/>Create note
                </button>
                <button
                  type="button"
                  className="quiet-button"
                  onClick={() => {
                    const prompt = dailyPrompts[Math.floor(Math.random() * dailyPrompts.length)];
                    void createNote(
                      `<h1>Daily Reflection</h1><blockquote>${prompt}</blockquote><p><br></p><ul class="apple-checklist"><li data-checked="false">Top intention for today</li></ul><p>#reflection</p>`,
                      `Daily Reflection\n${prompt}\nTop intention for today\n#reflection`
                    );
                  }}
                >
                  <Sparkles size={14}/>Start with a prompt
                </button>
              </div>
            </div>
          ) : (
            <>
              <header className="notes-editor-toolbar">
                <div className="notes-toolbar-left">
                  <button
                    type="button"
                    className="icon-button mobile-back-btn"
                    aria-label="Back to notes list"
                    onClick={() => { void flushPendingSave(); setMobileView('list'); }}
                  >
                    <ChevronLeft size={18}/>
                  </button>
                  <span className="notes-save-indicator" aria-live="polite">
                    {savingState === 'saving' ? 'Saving…' : savingState === 'error' ? 'Save issue' : 'Saved'}
                  </span>
                  {!selectedNote.deleted_at && (
                    <select
                      aria-label="Move note to folder"
                      className="notes-folder-select"
                      value={selectedNote.folder_id ?? ''}
                      onChange={e => void updateNoteFields(selectedNote.id, { folder_id: e.target.value || null })}
                    >
                      <option value="">No folder</option>
                      {folders.map(f => (
                        <option key={f.id} value={f.id}>{f.name}</option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="notes-toolbar-actions">
                  {selectedNote.deleted_at ? (
                    <>
                      <button
                        type="button"
                        className="quiet-button"
                        onClick={() => void restoreNote(selectedNote)}
                      >
                        <RotateCcw size={14}/>Restore
                      </button>
                      <button
                        type="button"
                        className="compact-primary danger-button"
                        onClick={() => setConfirmTrash({ kind: 'permanent', note: selectedNote })}
                      >
                        <Trash2 size={14}/>Delete permanently
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={showFormatBar ? 'icon-button active-tool' : 'icon-button'}
                        aria-label="Formatting options"
                        aria-pressed={showFormatBar}
                        disabled={isSelectedLocked}
                        onClick={() => setShowFormatBar(v => !v)}
                      >
                        <Type size={16}/>
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="Insert checklist item"
                        disabled={isSelectedLocked}
                        onClick={insertChecklist}
                      >
                        <CheckSquare size={16}/>
                      </button>
                      <button
                        type="button"
                        className={selectedNote.pinned ? 'icon-button active-tool' : 'icon-button'}
                        aria-label={selectedNote.pinned ? 'Unpin note' : 'Pin note'}
                        aria-pressed={selectedNote.pinned}
                        onClick={() => void updateNoteFields(selectedNote.id, { pinned: !selectedNote.pinned })}
                      >
                        <Pin size={16}/>
                      </button>
                      <button
                        type="button"
                        className={selectedNote.locked ? 'icon-button active-tool' : 'icon-button'}
                        aria-label={selectedNote.locked ? 'Manage note lock' : 'Lock note'}
                        onClick={() => {
                          setModalError('');
                          setLockModal({ note: selectedNote, action: selectedNote.locked ? 'remove' : 'lock' });
                        }}
                      >
                        {selectedNote.locked ? <Lock size={16}/> : <LockOpen size={16}/>}
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="Copy note text"
                        disabled={isSelectedLocked}
                        onClick={() => void copyNoteText(selectedNote)}
                      >
                        <Copy size={15}/>
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="Export note as Markdown"
                        disabled={isSelectedLocked}
                        onClick={() => exportMarkdown(selectedNote)}
                      >
                        <Download size={15}/>
                      </button>
                      <div className="notes-info-wrap">
                        <button
                          type="button"
                          className={showInfo ? 'icon-button active-tool' : 'icon-button'}
                          aria-label="Note details"
                          aria-expanded={showInfo}
                          onClick={() => setShowInfo(v => !v)}
                        >
                          <Info size={16}/>
                        </button>
                        {showInfo && (
                          <div className="notes-info-popover">
                            <strong>Note Info</strong>
                            <div><span>Words</span><b>{stats.words}</b></div>
                            <div><span>Characters</span><b>{stats.chars}</b></div>
                            <div><span>Read time</span><b>{stats.readMinutes} min</b></div>
                            <div><span>Created</span><b>{formatNoteListTime(selectedNote.created_at, today)}</b></div>
                            <div><span>Edited</span><b>{formatNoteListTime(selectedNote.updated_at, today)}</b></div>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="icon-button danger-icon"
                        aria-label="Delete note"
                        onClick={() => void moveToTrash(selectedNote)}
                      >
                        <Trash2 size={16}/>
                      </button>
                    </>
                  )}
                </div>
              </header>

              {/* APPLE NOTES Aa FORMATTING STRIP */}
              {showFormatBar && !selectedNote.deleted_at && !isSelectedLocked && (
                <div className="notes-format-bar" role="toolbar" aria-label="Text formatting">
                  <div className="format-group">
                    <button type="button" title="Title" aria-label="Title style" onClick={() => applyCommand('formatBlock', 'H1')}>
                      <Heading1 size={15}/>
                    </button>
                    <button type="button" title="Heading" aria-label="Heading style" onClick={() => applyCommand('formatBlock', 'H2')}>
                      <Heading2 size={15}/>
                    </button>
                    <button type="button" title="Subheading" aria-label="Subheading style" onClick={() => applyCommand('formatBlock', 'H3')}>
                      <Heading3 size={15}/>
                    </button>
                    <button type="button" title="Body" aria-label="Body style" onClick={() => applyCommand('formatBlock', 'P')}>
                      <span className="body-glyph">Aa</span>
                    </button>
                  </div>
                  <span className="format-sep"/>
                  <div className="format-group">
                    <button type="button" title="Bold" aria-label="Bold" onClick={() => applyCommand('bold')}>
                      <Bold size={14}/>
                    </button>
                    <button type="button" title="Italic" aria-label="Italic" onClick={() => applyCommand('italic')}>
                      <Italic size={14}/>
                    </button>
                    <button type="button" title="Underline" aria-label="Underline" onClick={() => applyCommand('underline')}>
                      <Underline size={14}/>
                    </button>
                    <button type="button" title="Strikethrough" aria-label="Strikethrough" onClick={() => applyCommand('strikeThrough')}>
                      <Strikethrough size={14}/>
                    </button>
                    <button type="button" title="Monospace" aria-label="Monospace" onClick={toggleInlineCode}>
                      <Code size={14}/>
                    </button>
                  </div>
                  <span className="format-sep"/>
                  <div className="format-group">
                    <button type="button" title="Bulleted list" aria-label="Bulleted list" onClick={() => applyCommand('insertUnorderedList')}>
                      <List size={15}/>
                    </button>
                    <button type="button" title="Numbered list" aria-label="Numbered list" onClick={() => applyCommand('insertOrderedList')}>
                      <ListOrdered size={15}/>
                    </button>
                    <button type="button" title="Checklist" aria-label="Checklist" onClick={insertChecklist}>
                      <CheckSquare size={15}/>
                    </button>
                    <button type="button" title="Block quote" aria-label="Block quote" onClick={() => applyCommand('formatBlock', 'BLOCKQUOTE')}>
                      <Quote size={14}/>
                    </button>
                  </div>
                  <span className="format-sep"/>
                  <div className="format-group">
                    <button type="button" className="format-pill-btn" onClick={insertDailyPrompt}>
                      <Sparkles size={13}/>Prompt
                    </button>
                    <button type="button" className="format-pill-btn" onClick={insertCurrentDate}>
                      Date
                    </button>
                  </div>
                </div>
              )}

              {isSelectedLocked ? (
                <div className="notes-locked-gate">
                  <div className="locked-gate-icon"><Lock size={28}/></div>
                  <h3>This note is locked.</h3>
                  <p>Enter the passcode you set for “{selectedNote.title || 'New Note'}” to view or edit its contents.</p>
                  <form onSubmit={attemptUnlock}>
                    <input
                      type="password"
                      aria-label="Note passcode"
                      placeholder="Enter passcode…"
                      value={unlockInput}
                      onChange={e => setUnlockInput(e.target.value)}
                      autoFocus
                    />
                    <button type="submit" className="compact-primary">Unlock Note</button>
                  </form>
                  {unlockError && <p className="message error" role="alert">{unlockError}</p>}
                </div>
              ) : (
                <div className="notes-canvas-scroll">
                  <div className="notes-canvas-timestamp">
                    {formatNoteHeaderTimestamp(selectedNote.updated_at)}
                  </div>
                  {selectedNote.deleted_at && (
                    <div className="notes-trash-banner">
                      This note is in Recently Deleted. Restore it to make edits.
                    </div>
                  )}
                  <div
                    ref={editorRef}
                    className="notes-rich-canvas"
                    role="textbox"
                    aria-multiline="true"
                    aria-label="Note content"
                    contentEditable={!selectedNote.deleted_at}
                    suppressContentEditableWarning
                    data-placeholder="Start writing your note…"
                    onInput={scheduleEditorSave}
                    onBlur={() => void flushPendingSave()}
                    onClick={handleEditorClick}
                    onKeyDown={handleEditorKeyDown}
                    onKeyUp={handleEditorKeyUp}
                  />
                  {!selectedNote.deleted_at && (
                    <div className="notes-bottom-tags">
                      {selectedNote.tags.map(tag => (
                        <button
                          key={tag}
                          type="button"
                          className="note-tag-chip interactive"
                          onClick={() => {
                            setSelectedTag(tag);
                            setSelectedFolder('all');
                          }}
                        >
                          #{tag}
                        </button>
                      ))}
                      {addingTag ? (
                        <form
                          className="inline-tag-form"
                          onSubmit={e => {
                            e.preventDefault();
                            appendTagToNote(newTagInput);
                          }}
                        >
                          <input
                            type="text"
                            aria-label="New tag name"
                            placeholder="tag-name"
                            maxLength={30}
                            autoFocus
                            value={newTagInput}
                            onChange={e => setNewTagInput(e.target.value)}
                          />
                          <button type="submit" className="icon-button" aria-label="Add tag"><Check size={13}/></button>
                          <button type="button" className="icon-button" aria-label="Cancel tag" onClick={() => { setAddingTag(false); setNewTagInput(''); }}><X size={13}/></button>
                        </form>
                      ) : (
                        <button type="button" className="add-tag-btn" onClick={() => setAddingTag(true)}>
                          <Hash size={12}/>Add tag
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* FOLDER MODAL */}
      {folderModal && (
        <Modal
          title={folderModal.mode === 'create' ? 'New Folder' : 'Rename Folder'}
          onClose={() => setFolderModal(null)}
        >
          <form onSubmit={saveFolderModal}>
            <fieldset className="dashboard-fieldset">
              <label>
                Folder name
                <input
                  name="folder_name"
                  required
                  maxLength={80}
                  autoFocus
                  defaultValue={folderModal.mode === 'rename' ? folderModal.folder.name : ''}
                  placeholder="e.g. Gratitude, Ideas, Travel"
                />
              </label>
              {modalError && <p className="message error" role="alert">{modalError}</p>}
              <div className="modal-actions">
                <button type="button" className="quiet-button" onClick={() => setFolderModal(null)}>Cancel</button>
                <button type="submit" className="compact-primary">Save folder</button>
              </div>
            </fieldset>
          </form>
        </Modal>
      )}

      {/* LOCK MODAL */}
      {lockModal && (
        <Modal
          title={lockModal.action === 'lock' ? 'Lock this note' : 'Remove note lock'}
          onClose={() => setLockModal(null)}
        >
          <form onSubmit={handleLockSubmit}>
            <fieldset className="dashboard-fieldset">
              <p className="field-hint">
                {lockModal.action === 'lock'
                  ? 'Set a passcode (at least 4 characters) to hide this note’s content until unlocked.'
                  : 'Enter the current passcode for this note to remove its lock.'}
              </p>
              <label>
                Passcode
                <input
                  name="passcode"
                  type="password"
                  required
                  minLength={4}
                  maxLength={64}
                  autoFocus
                  placeholder="Enter passcode"
                />
              </label>
              {modalError && <p className="message error" role="alert">{modalError}</p>}
              <div className="modal-actions">
                <button type="button" className="quiet-button" onClick={() => setLockModal(null)}>Cancel</button>
                <button type="submit" className="compact-primary">
                  {lockModal.action === 'lock' ? 'Lock note' : 'Remove lock'}
                </button>
              </div>
            </fieldset>
          </form>
        </Modal>
      )}

      {/* CONFIRMATION MODAL */}
      {confirmTrash && (
        <Modal
          title={
            confirmTrash.kind === 'empty'
              ? 'Empty Recently Deleted?'
              : confirmTrash.kind === 'folder'
              ? `Delete “${confirmTrash.folder.name}”?`
              : 'Delete note permanently?'
          }
          onClose={() => setConfirmTrash(null)}
        >
          <p className="confirm-copy">
            {confirmTrash.kind === 'empty'
              ? `All ${trashedNotes.length} notes in Recently Deleted will be permanently erased. This cannot be undone.`
              : confirmTrash.kind === 'folder'
              ? 'The folder will be removed, and its notes will safely stay in All Notes.'
              : `“${confirmTrash.note.title || 'New Note'}” will be permanently erased and cannot be recovered.`}
          </p>
          <div className="modal-actions">
            <button type="button" className="quiet-button" onClick={() => setConfirmTrash(null)}>Cancel</button>
            <button
              type="button"
              className="compact-primary danger-button"
              onClick={() => {
                if (confirmTrash.kind === 'empty') void emptyTrash();
                else if (confirmTrash.kind === 'folder') void deleteFolder(confirmTrash.folder);
                else void permanentlyDeleteNote(confirmTrash.note);
              }}
            >
              {confirmTrash.kind === 'empty' ? 'Empty Trash' : confirmTrash.kind === 'folder' ? 'Delete Folder' : 'Delete Permanently'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
