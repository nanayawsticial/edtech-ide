"use client";

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronRight, FileCode2, LayoutGrid, Plus } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useProject } from '@/contexts/ProjectContext';
import { apiFetch, safeJson } from '@/lib/api';
import { parseProjectMeta, type ProjectMeta } from '@/lib/projects/projectMeta';
import { useEditorStore } from '@/stores/editorStore';
import { useSketchListStore } from '@/stores/sketchListStore';
import { useSplitViewEventBus } from './split-view/SplitViewEventBus';

export interface SketchSummary {
  id: string;
  name: string;
  updatedAt: string;
  meta: ProjectMeta | null;
}

const MAX_SKETCHES = 8;

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", or the date. */
export function editedAgo(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const minutes = Math.round((now - then) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(then).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function sketchDetail(sketch: SketchSummary) {
  const board = sketch.meta?.board;
  const ago = editedAgo(sketch.updatedAt);
  return [board, ago].filter(Boolean).join(' · ');
}

interface SketchListProps {
  onNewSketch: () => void;
  onOpenSketch: (sketch: SketchSummary) => void;
}

/**
 * The learner's saved sketches, newest first, at the top of the Project Rail: one click opens a
 * sketch, and "New sketch" starts a fresh one (the Files list below holds the open sketch's files).
 */
export default function SketchList({ onNewSketch, onOpenSketch }: SketchListProps) {
  const router = useRouter();
  const { token } = useAuth();
  const { projectId, projectName } = useProject();
  const hasUnsavedChanges = useEditorStore((state) => state.hasUnsavedChanges);
  const revision = useSketchListStore((state) => state.revision);
  const eventBus = useSplitViewEventBus();
  const [loadedSketches, setSketches] = useState<SketchSummary[] | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [savedCount, setSavedCount] = useState(0);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiFetch('/api/projects', { headers: { Authorization: `Bearer ${token}` } });
      const data = res.ok ? await safeJson<unknown>(res) : null;
      if (!Array.isArray(data)) return;
      type ListedProject = Exclude<Parameters<typeof parseProjectMeta>[0], string | null | undefined> & {
        id?: unknown;
        name?: unknown;
        updatedAt?: unknown;
      };
      const list: SketchSummary[] = (data as Array<ListedProject | null>)
        .filter((project): project is ListedProject & { id: string } => Boolean(project) && typeof project?.id === 'string')
        .map((project) => ({
          id: project.id,
          name: typeof project.name === 'string' && project.name.trim() ? project.name : 'Untitled sketch',
          updatedAt: typeof project.updatedAt === 'string' ? project.updatedAt : '',
          meta: parseProjectMeta(project),
        }))
        .sort((left, right) => (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0));
      setSketches(list);
    } catch {
      // The list is a convenience: the Dashboard still lists every sketch.
    }
  }, [token]);

  // Reload when a sketch is opened, created or saved by hand (auto-saves only touch the open one).
  useEffect(() => {
    void load();
  }, [load, projectId, revision, savedCount]);

  useEffect(
    () =>
      eventBus.on('FILE_SAVED', ({ origin }) => {
        if (origin !== 'auto') setSavedCount((count) => count + 1);
      }),
    [eventBus],
  );

  // Signed out (no saved sketches to list): only the open sketch and New sketch.
  const sketches = token ? loadedSketches : [];
  const shown = (sketches ?? []).slice(0, MAX_SKETCHES);
  const isNewUnsaved = !projectId;

  return (
    <section data-tour="sketch-list" className="border-b border-[color:var(--ui-border-soft)] px-3 pb-3 pt-4">
      <div className="flex items-center justify-between gap-2 px-1">
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--ui-color-text-soft)] hover:text-[var(--ui-color-text)]"
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <span className="text-[11px] font-semibold uppercase tracking-[0.16em]">My sketches</span>
        </button>
        <button
          type="button"
          onClick={onNewSketch}
          title="Start a new sketch (your current one is kept)"
          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[var(--ui-color-primary-fill)] px-2.5 py-1 text-xs font-semibold text-white shadow-[var(--ui-shadow-button)] transition-opacity hover:opacity-90"
        >
          <Plus size={13} />
          <span className="text-xs font-semibold">New sketch</span>
        </button>
      </div>

      {collapsed ? null : (
        <div className="mt-2 max-h-[232px] space-y-0.5 overflow-y-auto">
          {isNewUnsaved ? (
            <div className="flex items-center rounded-[12px] bg-[color:var(--ui-surface-elevated)] px-2 py-1.5 text-[var(--ui-color-text)]">
              <FileCode2 size={15} className="mr-2 shrink-0 text-[var(--ui-color-primary)]" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{projectName}</div>
                <div className="text-[11px] text-[var(--ui-color-text-soft)]">
                  {hasUnsavedChanges ? 'Open now · not saved yet' : 'Open now · new'}
                </div>
              </div>
            </div>
          ) : null}

          {shown.map((sketch) => {
            const isOpen = sketch.id === projectId;
            return (
              <button
                key={sketch.id}
                type="button"
                title={isOpen ? `${sketch.name} (open now)` : `Open ${sketch.name}`}
                onClick={() => {
                  if (!isOpen) onOpenSketch(sketch);
                }}
                aria-current={isOpen ? 'true' : undefined}
                className={`flex w-full items-center rounded-[12px] px-2 py-1.5 text-left transition-colors ${
                  isOpen
                    ? 'cursor-default bg-[color:var(--ui-surface-elevated)] text-[var(--ui-color-text)]'
                    : 'text-[var(--ui-color-text-muted)] hover:bg-[color:var(--ui-surface-elevated)] hover:text-[var(--ui-color-text)]'
                }`}
              >
                <FileCode2
                  size={15}
                  className={`mr-2 shrink-0 ${isOpen ? 'text-[var(--ui-color-primary)]' : 'text-[var(--ui-color-text-soft)]'}`}
                />
                <div className="min-w-0 flex-1">
                  <div className={`truncate text-sm ${isOpen ? 'font-semibold' : 'font-medium'}`}>{sketch.name}</div>
                  <div className="truncate text-[11px] text-[var(--ui-color-text-soft)]">
                    {isOpen ? `Open now${sketch.meta?.board ? ` · ${sketch.meta.board}` : ''}` : sketchDetail(sketch)}
                  </div>
                </div>
              </button>
            );
          })}

          {sketches !== null && shown.length === 0 && !isNewUnsaved ? (
            <p className="px-2 py-1.5 text-xs text-[var(--ui-color-text-soft)]">Sketches you save show up here.</p>
          ) : null}
          {sketches !== null && sketches.length === 0 && isNewUnsaved ? (
            <p className="px-2 py-1.5 text-xs text-[var(--ui-color-text-soft)]">Save this sketch to keep it in your list.</p>
          ) : null}

          {sketches !== null && sketches.length > 0 ? (
            <button
              type="button"
              onClick={() => router.push('/dashboard')}
              className="mt-1 flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-[var(--ui-color-text-soft)] hover:text-[var(--ui-color-text)]"
            >
              <LayoutGrid size={12} />
              <span className="text-xs font-medium">
                {sketches.length > MAX_SKETCHES ? `See all ${sketches.length} on the Dashboard` : 'Manage on the Dashboard'}
              </span>
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
