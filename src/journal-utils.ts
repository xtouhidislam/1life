export type JournalFolder = {
  id: string;
  name: string;
  is_default: boolean;
  created_at: string;
};

export type JournalNote = {
  id: string;
  folder_id: string | null;
  title: string;
  body_html: string;
  body_text: string;
  tags: string[];
  pinned: boolean;
  locked: boolean;
  lock_hash: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SmartFolder = 'all' | 'pinned' | 'trash';
export type SortField = 'updated_at' | 'created_at' | 'title';

export const dailyPrompts = [
  'What are three small moments from today worth remembering?',
  'What drained your energy today, and what restored it?',
  'What is one thing you learned or understood more deeply today?',
  'If tomorrow goes wonderfully well, what did you focus on first?',
  'Who are you grateful for today, and why?',
];

export function extractTags(text: string): string[] {
  const seen = new Set<string>();
  const re = /(?:^|\s)#([a-zA-Z0-9][a-zA-Z0-9_-]{0,29})/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    seen.add(match[1].toLowerCase());
  }
  return Array.from(seen).slice(0, 20);
}

export function extractTitleAndSnippet(bodyText: string): { title: string; snippet: string } {
  const lines = bodyText
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  const title = (lines[0] ?? 'New Note').slice(0, 120);
  const snippet = lines.slice(1).join(' · ').slice(0, 160);
  return { title, snippet };
}

export function noteStats(bodyText: string): { words: number; chars: number; readMinutes: number } {
  const trimmed = bodyText.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const chars = bodyText.length;
  const readMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
  return { words, chars, readMinutes };
}

export function dateBucket(isoTimestamp: string, todayDhaka: string): 'Today' | 'Yesterday' | 'Previous 7 Days' | 'Previous 30 Days' | 'Earlier' {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return 'Earlier';
  const noteDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  const msPerDay = 86_400_000;
  const diffDays = Math.round(
    (Date.parse(`${todayDhaka}T12:00:00Z`) - Date.parse(`${noteDay}T12:00:00Z`)) / msPerDay
  );
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays <= 7) return 'Previous 7 Days';
  if (diffDays <= 30) return 'Previous 30 Days';
  return 'Earlier';
}

export function formatNoteListTime(isoTimestamp: string, todayDhaka: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '';
  const bucket = dateBucket(isoTimestamp, todayDhaka);
  if (bucket === 'Today') {
    return d.toLocaleTimeString('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' });
  }
  if (bucket === 'Yesterday') return 'Yesterday';
  return d.toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short' });
}

export function formatNoteHeaderTimestamp(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '';
  const datePart = d.toLocaleDateString('en-GB', {
    timeZone: 'Asia/Dhaka',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('en-US', {
    timeZone: 'Asia/Dhaka',
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${datePart} at ${timePart}`;
}

export function sanitizeNoteHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  let clean = rawHtml
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<(iframe|object|embed|svg|math|form|meta|link|base)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(iframe|object|embed|meta|link|base|img)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*'|javascript:[^\s>]+)/gi, '');

  const allowedTags = new Set([
    'p', 'div', 'br', 'h1', 'h2', 'h3', 'strong', 'b', 'em', 'i', 'u', 's', 'strike',
    'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'span', 'hr',
  ]);

  clean = clean.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, tagName: string, attrs: string) => {
    const tag = tagName.toLowerCase();
    if (!allowedTags.has(tag)) return '';
    if (full.startsWith('</')) return `</${tag}>`;
    if (tag === 'br' || tag === 'hr') return `<${tag}>`;
    const keptAttrs: string[] = [];
    if (tag === 'ul') {
      const cls = attrs.match(/class\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const val = (cls?.[1] ?? cls?.[2] ?? '').trim();
      if (val.includes('apple-checklist')) keptAttrs.push('class="apple-checklist"');
    }
    if (tag === 'li') {
      const checked = attrs.match(/data-checked\s*=\s*(?:"(true|false)"|'(true|false)')/i);
      if (checked) keptAttrs.push(`data-checked="${checked[1] ?? checked[2]}"`);
    }
    return keptAttrs.length ? `<${tag} ${keptAttrs.join(' ')}>` : `<${tag}>`;
  });

  return clean;
}

export function noteToMarkdown(note: JournalNote, folderName?: string): string {
  const lines: string[] = [];
  lines.push(`# ${note.title || 'New Note'}`);
  if (folderName) lines.push(`_Folder: ${folderName}_`);
  lines.push(`_Updated: ${formatNoteHeaderTimestamp(note.updated_at)}_`);
  if (note.tags.length) lines.push(`_Tags: ${note.tags.map(t => `#${t}`).join(' ')}_`);
  lines.push('');
  lines.push(note.body_text || '');
  return lines.join('\n');
}

export async function sha256Hex(value: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(value);
    const hash = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hash))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic hash for non-HTTPS test environments without crypto.subtle
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < value.length; i++) {
    const ch = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}
