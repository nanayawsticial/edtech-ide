"use client";

import { useEffect, useRef, useState } from 'react';
import {
  Blocks as BlocksIcon,
  ChevronLeft,
  ChevronRight,
  Code2,
  Crosshair,
  ImageDown,
  MoreHorizontal,
  Move,
  Redo2,
  Search,
  TerminalSquare,
  Trash2,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';

type CanvasToolbarProps = {
  activeCategoryLabel: string;
  isCompactLayout: boolean;
  isSidebarOpen: boolean;
  onToggleSidebar: () => void;
  blockCount: number;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFit: () => void;
  onCenter: () => void;
  onArrange: () => void;
  onClearAll: () => void;
  onSavePicture: () => void;
  showCodePanel: boolean;
  onToggleCodePanel: () => void;
  /** The Serial Monitor under the code; undefined hides the button (no monitor here). */
  showMonitor?: boolean;
  onToggleMonitor?: () => void;
  /** A "Find a block" box, where the sidebar's own search box isn't showing. */
  showSearch?: boolean;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
};

const TOOLBAR_BUTTON_CLASS =
  'inline-flex h-9 items-center gap-1.5 rounded-[12px] border border-white/10 bg-white/[0.05] px-2.5 text-xs font-semibold text-violet-50/90 transition-all hover:border-violet-300/35 hover:bg-white/[0.08] hover:text-white disabled:pointer-events-none disabled:opacity-35';

const MENU_ITEM_CLASS =
  'flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-sm text-[color:var(--blockly-sidebar-text)] hover:bg-white/[0.07]';

/** The header row above the block canvas: current group, undo/redo, view controls, code toggle. */
export function CanvasToolbar({
  activeCategoryLabel,
  isCompactLayout,
  isSidebarOpen,
  onToggleSidebar,
  blockCount,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onFit,
  onCenter,
  onArrange,
  onClearAll,
  onSavePicture,
  showCodePanel,
  onToggleCodePanel,
  showMonitor,
  onToggleMonitor,
  showSearch = false,
  searchQuery = '',
  onSearchChange,
}: CanvasToolbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [menuOpen]);

  const runFromMenu = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };

  return (
    <div className="flex min-h-[56px] shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[color:var(--blockly-toolbar-bg)]/84 px-3 py-2 backdrop-blur">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {isCompactLayout ? (
          <button type="button" onClick={onToggleSidebar} className={TOOLBAR_BUTTON_CLASS} title={isSidebarOpen ? 'Hide the block groups' : 'Show the block groups'}>
            <BlocksIcon size={14} />
            {isSidebarOpen ? <ChevronLeft size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : null}
        {/* The canvas toolbar is dark purple in every theme, so these use fixed light colours. */}
        <span className="truncate rounded-full border border-violet-300/30 bg-violet-400/20 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-violet-50">
          {activeCategoryLabel}
        </span>
        <span className="hidden whitespace-nowrap text-[11px] font-semibold text-violet-100/60 2xl:inline">{blockCount} blocks</span>
        {showSearch ? (
          <label className="flex h-9 min-w-0 max-w-[240px] flex-1 items-center gap-2 rounded-[12px] border border-white/10 bg-white/[0.05] px-2.5 text-violet-100/70 focus-within:border-violet-300/45 focus-within:text-violet-50">
            <Search size={14} className="shrink-0" />
            <input
              value={searchQuery}
              onChange={(event) => onSearchChange?.(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') onSearchChange?.('');
              }}
              placeholder="Find a block"
              aria-label="Find a block"
              className="w-full min-w-0 bg-transparent text-xs text-violet-50 outline-none placeholder:text-violet-100/50"
            />
            {searchQuery ? (
              <button type="button" onClick={() => onSearchChange?.('')} aria-label="Clear the search" className="shrink-0 text-violet-100/60 hover:text-violet-50">
                <X size={13} />
              </button>
            ) : null}
          </label>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button type="button" onClick={onUndo} disabled={!canUndo} className={TOOLBAR_BUTTON_CLASS} title="Undo (Ctrl+Z)" aria-label="Undo">
          <Undo2 size={15} />
          <span className="hidden 2xl:inline">Undo</span>
        </button>
        <button type="button" onClick={onRedo} disabled={!canRedo} className={TOOLBAR_BUTTON_CLASS} title="Redo (Ctrl+Y)" aria-label="Redo">
          <Redo2 size={15} />
          <span className="hidden 2xl:inline">Redo</span>
        </button>

        <span className="mx-0.5 h-5 w-px bg-white/10" aria-hidden="true" />

        <button type="button" onClick={onFit} className={TOOLBAR_BUTTON_CLASS} title="Zoom to show every block" aria-label="Fit">
          <Crosshair size={14} />
          <span className="hidden 2xl:inline">Fit</span>
        </button>
        <button type="button" onClick={onArrange} className={TOOLBAR_BUTTON_CLASS} title="Line up the block stacks neatly" aria-label="Arrange">
          <Wand2 size={14} />
          <span className="hidden 2xl:inline">Arrange</span>
        </button>

        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            className={TOOLBAR_BUTTON_CLASS}
            title="More: center, save as picture, clear all"
            aria-label="More"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <MoreHorizontal size={15} />
          </button>
          {menuOpen ? (
            <div
              role="menu"
              className="absolute right-0 top-full z-40 mt-1.5 w-60 rounded-[14px] border border-[color:var(--blockly-sidebar-border-strong)] bg-[color:var(--blockly-flyout-fill)] p-1.5 shadow-[0_24px_60px_-28px_rgba(0,0,0,0.9)]"
            >
              <button type="button" role="menuitem" onClick={runFromMenu(onCenter)} className={MENU_ITEM_CLASS}>
                <Move size={15} /> Center the blocks
              </button>
              <button type="button" role="menuitem" onClick={runFromMenu(onSavePicture)} className={MENU_ITEM_CLASS}>
                <ImageDown size={15} /> Save as picture (PNG)
              </button>
              <div className="my-1 h-px bg-white/10" />
              <button type="button" role="menuitem" onClick={runFromMenu(onClearAll)} className={`${MENU_ITEM_CLASS} text-rose-300`}>
                <Trash2 size={15} /> Clear all blocks
              </button>
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onToggleCodePanel}
          data-tour="block-code"
          aria-pressed={showCodePanel}
          title={showCodePanel ? 'Hide the code' : 'Show the code these blocks make'}
          className={`${TOOLBAR_BUTTON_CLASS} ${showCodePanel ? 'border-violet-300/40 bg-violet-400/20 text-white' : ''}`}
        >
          <Code2 size={14} />
          <span className="hidden xl:inline">Code</span>
        </button>
        {showMonitor !== undefined ? (
          <button
            type="button"
            onClick={onToggleMonitor}
            data-tour="block-monitor"
            aria-pressed={showMonitor}
            title={showMonitor ? 'Hide the Serial Monitor' : 'Show the Serial Monitor: what the board prints'}
            className={`${TOOLBAR_BUTTON_CLASS} ${showMonitor ? 'border-violet-300/40 bg-violet-400/20 text-white' : ''}`}
          >
            <TerminalSquare size={14} />
            <span className="hidden xl:inline">Monitor</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
