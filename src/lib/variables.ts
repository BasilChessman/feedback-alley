import type { Values } from '../types';

// Same reference syntax as Companion / Companion Dashboard:
//   $(internal:time_hms)      default connection
//   [1]$(atem:pgm_input)      connection #1 (zero-based; [0] is the default)
//   \$(custom:title)          escaped: value is shown literally, no markdown
const VAR_RE = /(\\)?(?:\[(\d+)\])?\$\(([^:)\s]+:[^)\s]+)\)/g;

export interface VarMatch {
  key: string; // canonical lookup key sent to the server
  full: string;
  escaped: boolean;
}

export function refKey(conn: number, variable: string) {
  return conn > 0 ? `[${conn}]$(${variable})` : `$(${variable})`;
}

export function parseRefs(source: string): VarMatch[] {
  const out: VarMatch[] = [];
  if (!source) return out;
  for (const m of source.matchAll(VAR_RE)) {
    out.push({ key: refKey(m[2] ? parseInt(m[2], 10) : 0, m[3]), full: m[0], escaped: !!m[1] });
  }
  return out;
}

export function hasRefs(source: string | undefined) {
  return !!source && parseRefs(source).length > 0;
}

// Every variable referenced anywhere inside a screen (or any JSON-able value).
export function collectRefs(obj: unknown): string[] {
  const set = new Set<string>();
  JSON.stringify(obj, (_k, v) => {
    if (typeof v === 'string' && v.includes('$(')) for (const r of parseRefs(v)) set.add(r.key);
    return v;
  });
  return [...set].sort();
}

// A reference key split into its connection index and "conn:name" variable.
export function splitKey(key: string): { conn: number; variable: string } {
  const m = /^(?:\[(\d+)\])?\$\((.*)\)$/.exec(key);
  return m ? { conn: m[1] ? parseInt(m[1], 10) : 0, variable: m[2] } : { conn: 0, variable: key };
}

export const isVariableName = (v: string) => /^[^:)\s]+:[^)\s]+$/.test(v);

// Rename variables in every string inside obj (in place). renames maps a
// reference key ("$(device1:status)" or "[1]$(atem:pgm)") to its new
// "conn:name"; the connection index and any escape are kept.
export function renameRefs(obj: unknown, renames: Record<string, string>) {
  const fix = (s: string) =>
    s.replace(VAR_RE, (full, esc: string | undefined, conn: string | undefined, variable: string) => {
      const to = renames[refKey(conn ? parseInt(conn, 10) : 0, variable)];
      return to ? `${esc ?? ''}${conn ? `[${conn}]` : ''}$(${to})` : full;
    });
  const walk = (o: unknown) => {
    if (!o || typeof o !== 'object') return;
    const rec = o as Record<string, unknown>;
    for (const k of Object.keys(rec)) {
      const v = rec[k];
      if (typeof v === 'string') {
        if (v.includes('$(')) rec[k] = fix(v);
      } else walk(v);
    }
  };
  walk(obj);
}

// Give connections new numbers in every string inside obj (in place).
export function renumberRefs(obj: unknown, to: (conn: number) => number) {
  const walk = (o: unknown) => {
    if (!o || typeof o !== 'object') return;
    const rec = o as Record<string, unknown>;
    for (const k of Object.keys(rec)) {
      const v = rec[k];
      if (typeof v === 'string') {
        if (v.includes('$(')) {
          rec[k] = v.replace(VAR_RE, (_full, esc: string | undefined, conn: string | undefined, variable: string) =>
            `${esc ?? ''}${refKey(to(conn ? parseInt(conn, 10) : 0), variable)}`);
        }
      } else walk(v);
    }
  };
  walk(obj);
}

// Replace text outside variable references, leaving every $(...) as it is.
export function replaceOutsideRefs(source: string, find: string, replace: string) {
  let out = '';
  let at = 0;
  for (const m of source.matchAll(VAR_RE)) {
    out += source.slice(at, m.index).split(find).join(replace) + m[0];
    at = m.index! + m[0].length;
  }
  return out + source.slice(at).split(find).join(replace);
}

// Characters with formatting meaning; escaped variables (\$(…)) have them backslash-escaped.
const MD_CHARS = /([*\\_~+{}])/g;

// Substitute live values into a string. Unknown/unavailable variables become ''.
export function resolveText(source: string, values: Values, opts?: { forMarkdown?: boolean }): string {
  if (!source || !source.includes('$(')) return source || '';
  return source.replace(VAR_RE, (_full, esc: string | undefined, conn: string | undefined, variable: string) => {
    const v = values[refKey(conn ? parseInt(conn, 10) : 0, variable)] ?? '';
    return esc && opts?.forMarkdown ? v.replace(MD_CHARS, '\\$1') : v;
  });
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// Inline style tags: {color:#f00}text{/color}. Values are checked against a
// strict allow-list so text (or a variable value) can never inject CSS or HTML.
const STYLE_TAGS: Record<string, (v: string) => string | null> = {
  color: (v) => `color:${toCssColor(v, '')}`,
  bg: (v) => `background-color:${toCssColor(v, '')};padding:0 .12em;border-radius:.12em`,
  size: (v) => `font-size:${/^\d+(\.\d+)?$/.test(v) ? `${v}%` : v}`,
  weight: (v) => (/^\d{3}$/.test(v) ? `font-weight:${v}` : null),
  font: (v) => `font-family:${v}`,
};
const SAFE_VALUE = /^[#\w\s(),.%-]+$/;

function inlineFormat(s: string) {
  return s
    .replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>')
    // within one paragraph only, so "*" at the start of several paragraphs stays as it is
    .replace(/\*((?:(?!\n[ \t]*\n)[\s\S])+?)\*/g, '<em>$1</em>')
    // _italic_ only at word edges, so snake_case names and values are left alone
    .replace(/(^|[^\w])_(?=\S)([\s\S]*?\S)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/\+\+([\s\S]+?)\+\+/g, '<u>$1</u>')
    .replace(/~~([\s\S]+?)~~/g, '<s>$1</s>')
    .replace(/\{(\w+):([^{}]*)\}/g, (m, tag: string, value: string) => {
      const val = value.trim().replace(/\s+/g, ' ');
      const css = STYLE_TAGS[tag] && SAFE_VALUE.test(val) ? STYLE_TAGS[tag](val) : null;
      return css ? `<span style="${css}">` : STYLE_TAGS[tag] ? '<span>' : m;
    })
    .replace(/\{\/(\w+)\}/g, (m, tag: string) => (STYLE_TAGS[tag] ? '</span>' : m));
}

// Split formatted text into <p>s at blank lines. Formatting that runs across a
// blank line is closed and reopened, so it covers every paragraph it was applied
// to. A tag that's never closed only affects its own paragraph.
function paragraphs(html: string) {
  const tokens = [...html.matchAll(/<(\/?)(\w+)[^>]*>|\n[ \t]*\n/g)];
  const closed = new Set<number>(); // opening tags that have a closing one
  const pending: number[] = [];
  const lastOpen = (list: number[], name: string) => list.map((i) => tokens[i][2]).lastIndexOf(name);
  tokens.forEach((t, i) => {
    if (!t[2]) return;
    if (!t[1]) return void pending.push(i);
    const at = lastOpen(pending, t[2]);
    if (at >= 0) closed.add(pending.splice(at, 1)[0]);
  });
  const open: number[] = [];
  let out = '<p>';
  let from = 0;
  tokens.forEach((t, i) => {
    out += html.slice(from, t.index);
    from = t.index! + t[0].length;
    if (!t[2]) {
      out += `${[...open].reverse().map((o) => `</${tokens[o][2]}>`).join('')}</p><p>${open.map((o) => tokens[o][0]).join('')}`;
      return;
    }
    out += t[0];
    if (!t[1]) {
      if (closed.has(i)) open.push(i);
    } else {
      const at = lastOpen(open, t[2]);
      if (at >= 0) open.splice(at, 1);
    }
  });
  return `${out}${html.slice(from)}</p>`;
}

// HTML-safe formatting for text layers:
//   **bold**  _italic_ (or *italic*)  ++underline++  ~~strike~~
//   {color:#f00}…{/color}  {bg:#ff0}…{/bg}  {size:150%}…{/size}  {weight:300}…{/weight}  {font:Oswald}…{/font}
//   single line break (Enter or "\n") = new line; blank line = new paragraph (<p>)
export function renderMarkdown(text: string): string {
  const stash: string[] = [];
  let s = text.replace(/\\([*\\_~+{}])/g, (_m, c: string) => `\u0000${stash.push(c) - 1}\u0000`);
  s = escapeHtml(s).replace(/\\n/g, '\n').replace(/\r\n?/g, '\n');
  // unbalanced tags inside a paragraph are closed by the browser at </p>
  s = paragraphs(inlineFormat(s)).replace(/\n/g, '<br>');
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => escapeHtml(stash[+i]));
}

// Companion often exposes colors as decimal integers (e.g. 16711680) or
// "rgb(r,g,b)". Normalize anything usable into a CSS color string.
export function toCssColor(value: string, fallback = 'transparent'): string {
  const v = (value || '').trim();
  if (!v) return fallback;
  if (/^\d+$/.test(v)) return `#${(parseInt(v, 10) & 0xffffff).toString(16).padStart(6, '0')}`;
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) return `#${v}`;
  return v;
}
