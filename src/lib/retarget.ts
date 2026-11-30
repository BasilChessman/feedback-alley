import type { Block, FeedbackRule, Layer } from '../types';
import { renameRefs } from './variables';
import { OPERATORS } from './rules';

// The editable text in a block: its name, layer names, text layers, headers, text set by
// feedback rules and the values rules compare against (the 3 in "= 3"). Paths are relative to the block, so they also find the same
// spot in a copy of it.
export interface TextSpot {
  id: string; // "<block index>:<path>"
  block: number; // index in the list of blocks given
  path: (string | number)[];
  label: string;
  text: string;
}

export function collectTexts(blocks: Block[]): TextSpot[] {
  const out: TextSpot[] = [];
  blocks.forEach((b, bi) => {
    // with several blocks, say which one each piece of text is in
    const prefix = blocks.length > 1 ? `${b.name} › ` : '';
    const add = (path: (string | number)[], label: string, text: string | undefined) => {
      if (text != null) out.push({ id: `${bi}:${path.join('.')}`, block: bi, path, label: prefix + label, text });
    };
    add(['name'], 'Block name', b.name);
    const rules = (rs: FeedbackRule[], base: (string | number)[], owner: string) =>
      rs.forEach((r, i) => {
        r.conditions.forEach((c, ci) => {
          const op = OPERATORS.find((o) => o.op === c.op);
          if (op && !op.unary && c.left.trim())
            add([...base, 'rules', i, 'conditions', ci, 'right'], `${owner} · rule ${i + 1} when ${c.left} ${op.label}`, c.right);
        });
        add([...base, 'rules', i, 'set', 'text'], `${owner} · rule ${i + 1}`, r.set.text);
        add([...base, 'rules', i, 'set', 'headerText'], `${owner} · rule ${i + 1} header`, r.set.headerText);
      });
    const walk = (layers: Layer[], base: (string | number)[]) =>
      layers.forEach((l, i) => {
        const at = [...base, 'layers', i];
        add([...at, 'name'], `${l.name} · layer name`, l.name);
        if (l.type === 'text') add([...at, 'text'], l.name, l.text);
        if (l.header) add([...at, 'header', 'text'], `${l.name} · header`, l.header.text);
        rules(l.rules, at, l.name);
        if (l.type === 'group') walk(l.layers, at);
      });
    rules(b.rules, [], 'Block');
    walk(b.layers, []);
  });
  return out;
}

function setAt(obj: unknown, path: (string | number)[], value: string) {
  let o = obj as Record<string | number, unknown>;
  for (const k of path.slice(0, -1)) {
    if (!o || typeof o !== 'object') return;
    o = o[k] as Record<string | number, unknown>;
  }
  if (o && typeof o === 'object') o[path[path.length - 1]] = value;
}

// Apply text edits (by TextSpot id) and then variable renames to one block,
// the block at index bi of the list the spots were collected from.
export function retargetBlock(b: Block, bi: number, texts: Record<string, string>, renames: Record<string, string>, colors: Record<string, string> = {}) {
  for (const [id, text] of Object.entries(texts)) {
    const [i, path] = [Number(id.slice(0, id.indexOf(':'))), id.slice(id.indexOf(':') + 1)];
    if (i === bi) setAt(b, path.split('.').map((k) => (/^\d+$/.test(k) ? Number(k) : k)), text);
  }
  renameRefs(b, renames);
  recolor(b, colors);
}

// ---------------------------------------------------------------------------
// Colors: every hex color a block uses, in style fields, bar thresholds,
// feedback rules and {color:…}/{bg:…} tags in text, so one can be swapped for
// another everywhere at once.

// "#0B0" / "#00bb00" / "#00BB00FF" -> "#00bb00"; anything that isn't a hex color -> null.
export function normColor(s: string): string | null {
  const m = /^\s*#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\s*$/i.exec(s);
  if (!m) return null;
  let h = m[1].toLowerCase();
  if (h.length <= 4) h = [...h].map((c) => c + c).join('');
  if (h.endsWith('ff') && h.length === 8) h = h.slice(0, 6);
  return `#${h}`;
}

const TAG_RE = /\{(color|bg):([^{}]*)\}/g;
// Conditions compare against Companion values; a "#00bf00" there isn't a style.
const SKIP_KEYS = new Set(['id', 'conditions', 'src', 'bgImage', 'backgroundImage', 'value', 'duration', 'markers']);

// Fields that hold words: only {color:…} tags inside them count, never the whole value.
const WORD_KEYS = new Set(['name', 'text', 'headerText']);

function walkStrings(obj: unknown, fn: (s: string, words: boolean) => string | void) {
  const walk = (o: unknown) => {
    if (!o || typeof o !== 'object') return;
    const rec = o as Record<string, unknown>;
    for (const k of Object.keys(rec)) {
      if (SKIP_KEYS.has(k)) continue;
      const v = rec[k];
      if (typeof v === 'string') {
        const out = fn(v, WORD_KEYS.has(k));
        if (out != null && out !== v) rec[k] = out;
      } else walk(v);
    }
  };
  walk(obj);
}

// Distinct colors used in the blocks, with how many places use each.
export function collectColors(blocks: Block[]): { color: string; count: number }[] {
  const counts = new Map<string, number>();
  const add = (c: string | null) => c && counts.set(c, (counts.get(c) ?? 0) + 1);
  walkStrings(structuredClone(blocks), (s, words) => {
    const whole = words ? null : normColor(s);
    if (whole) add(whole);
    else if (s.includes('{')) for (const m of s.matchAll(TAG_RE)) add(normColor(m[2]));
  });
  return [...counts.entries()].map(([color, count]) => ({ color, count })).sort((a, b) => a.color.localeCompare(b.color));
}

// Swap colors in place. map: normalized old color -> new color (as typed).
export function recolor(obj: unknown, map: Record<string, string>) {
  if (!Object.keys(map).length) return;
  walkStrings(obj, (s, words) => {
    const whole = words ? null : normColor(s);
    if (whole) return map[whole];
    if (!s.includes('{')) return;
    return s.replace(TAG_RE, (full, tag: string, c: string) => {
      const to = map[normColor(c) ?? ''];
      return to ? `{${tag}:${to}}` : full;
    });
  });
}
