import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Block, Layer, Project } from '../types';
import { api } from './api';
import { newProject } from './defaults';
import { syncFixedLayers } from './fixed';

const HISTORY_LIMIT = 150;
const SAVE_DELAY_MS = 400;
const SAVE_RETRY_MS = 3000;
const REV_POLL_MS = 1500;

export type SaveState = 'saved' | 'saving' | 'error';

interface StoreCtx {
  project: Project;
  // Apply an edit. Normal edits are one undo step each. During a drag, call
  // beginGesture() on the first move, then mutate(..., true) on every move:
  // the whole drag becomes a single undo step.
  mutate: (fn: (draft: Project) => void, transient?: boolean) => void;
  beginGesture: () => void;
  // For controls that only have a plain onChange (e.g. a color picker being
  // dragged): between holdHistory() and releaseHistory(), every edit merges
  // into one undo step. Holding without changing anything adds no step.
  holdHistory: () => void;
  releaseHistory: () => void;
  replace: (p: Project) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  saveState: SaveState;
}

const Ctx = createContext<StoreCtx | null>(null);

// For components that may render outside the editor (no store).
export const useOptionalStore = () => useContext(Ctx);

export function useStore() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useStore outside StoreProvider');
  return c;
}

const LAYER_DEFAULTS = { bgColor: '', bgImage: '', bgFit: 'cover', radius: 0 } as const;
const TYPE_DEFAULTS: Partial<Record<Layer['type'], object>> = {
  text: { lineHeight: 1.12, paraSpacing: 0.4 },
  bar: { source: 'value', duration: '', timeUnit: 's', smooth: true, reverse: false, thresholdMode: 'absolute', thresholds: [] },
};
const migrateLayers = (layers: Layer[]): Layer[] =>
  layers.map((l) => {
    const m = { ...LAYER_DEFAULTS, ...TYPE_DEFAULTS[l.type], ...l } as Layer;
    if (m.type === 'group') m.layers = migrateLayers(m.layers || []);
    return m;
  });
const migrateBlocks = (blocks: Block[]) => blocks.map((b) => ({ ...b, layers: migrateLayers(b.layers || []) }));

// Fill in fields added after a project was saved, so older files keep loading.
export function migrate(p: Project): Project {
  const d = newProject();
  p = {
    ...p,
    screens: (p.screens || []).map((s) => ({ ...s, blocks: migrateBlocks(s.blocks || []) })),
    templates: (p.templates || []).map((t) => ({ ...t, blocks: migrateBlocks(t.blocks || []) })),
  };
  return {
    ...d,
    ...p,
    settings: { ...d.settings, ...p.settings },
    connections: p.connections?.length ? p.connections : d.connections,
    screens: p.screens?.length ? p.screens : d.screens,
    templates: p.templates || [],
  };
}

export function StoreProvider({ initial, initialRev, children }: { initial: Project; initialRev: number; children: ReactNode }) {
  const [project, setProject] = useState(initial);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const projectRef = useRef(project);
  // History lives in refs (not state) so updates never run twice under StrictMode.
  const past = useRef<Project[]>([]);
  const future = useRef<Project[]>([]);

  // Counts local edits; the project is unsaved while savedEdit is behind it.
  const edit = useRef(0);
  const savedEdit = useRef(0);

  const commit = useCallback((next: Project) => {
    edit.current += 1;
    projectRef.current = next;
    setProject(next);
  }, []);

  const pushHistory = useCallback((snapshot: Project) => {
    past.current = [...past.current.slice(-HISTORY_LIMIT + 1), snapshot];
    future.current = [];
  }, []);

  // While a control holds history, its edits merge into one undo step, which
  // starts at its first edit: 'armed' until then, 'merging' after.
  const held = useRef<'no' | 'armed' | 'merging'>('no');

  const mutate = useCallback(
    (fn: (draft: Project) => void, transient = false) => {
      const prev = projectRef.current;
      const next = structuredClone(prev);
      fn(next);
      syncFixedLayers(next);
      if (!transient && held.current !== 'merging') pushHistory(prev);
      if (held.current === 'armed') held.current = 'merging';
      commit(next);
    },
    [pushHistory, commit],
  );

  const beginGesture = useCallback(() => pushHistory(projectRef.current), [pushHistory]);
  const holdHistory = useCallback(() => {
    if (held.current === 'no') held.current = 'armed';
  }, []);
  const releaseHistory = useCallback(() => {
    held.current = 'no';
  }, []);
  // after undo or redo, a held control's next edit starts a new step
  const rearm = () => {
    if (held.current === 'merging') held.current = 'armed';
  };

  const replace = useCallback(
    (p: Project) => {
      pushHistory(projectRef.current);
      commit(p);
    },
    [pushHistory, commit],
  );

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    rearm();
    future.current.unshift(projectRef.current);
    commit(prev);
  }, [commit]);

  const redo = useCallback(() => {
    const next = future.current.shift();
    if (!next) return;
    rearm();
    past.current.push(projectRef.current);
    commit(next);
  }, [commit]);

  // Autosave to the server (debounced), one save at a time, trying again if it
  // fails. Displays pick the change up by polling /api/rev.
  const rev = useRef(initialRev);
  const saving = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = useCallback(async () => {
    if (saving.current) return; // checks for newer edits when it finishes
    saving.current = true;
    const saved = edit.current;
    let again = 0;
    try {
      rev.current = (await api.save(projectRef.current)).rev;
      savedEdit.current = saved;
      if (edit.current === saved) setSaveState('saved');
      else again = SAVE_DELAY_MS;
    } catch {
      setSaveState('error');
      again = SAVE_RETRY_MS;
    }
    saving.current = false;
    if (again) {
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(save, again);
    }
  }, []);
  useEffect(() => {
    if (edit.current === savedEdit.current) return;
    setSaveState('saving');
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(save, SAVE_DELAY_MS);
  }, [project, save]);
  // leaving the editor: don't lose an edit made just before
  useEffect(() => {
    const flush = () => {
      clearTimeout(saveTimer.current);
      if (edit.current !== savedEdit.current) api.saveOnExit(projectRef.current);
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  // Pick up edits made in another editor (the app and a browser, or two
  // computers); otherwise this one's next save would undo them.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const at = edit.current;
      const quiet = () => !stopped && !saving.current && edit.current === at && savedEdit.current === at;
      try {
        if (quiet() && (await api.rev()).rev !== rev.current && quiet()) {
          const d = await api.load();
          if (quiet() && d.store) {
            rev.current = d.rev;
            if (JSON.stringify(d.store) !== JSON.stringify(projectRef.current)) {
              // undoing past this point would undo the other editor's work too
              past.current = [];
              future.current = [];
              rearm();
              projectRef.current = migrate(d.store);
              setProject(projectRef.current);
            }
          }
        }
      } catch {
        // server unreachable: try again next time
      }
      if (!stopped) timer = setTimeout(poll, REV_POLL_MS);
    };
    timer = setTimeout(poll, REV_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  const value = useMemo<StoreCtx>(
    () => ({
      project, mutate, beginGesture, holdHistory, releaseHistory, replace, undo, redo,
      canUndo: past.current.length > 0, canRedo: future.current.length > 0, saveState,
    }),
    [project, mutate, beginGesture, holdHistory, releaseHistory, replace, undo, redo, saveState],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
