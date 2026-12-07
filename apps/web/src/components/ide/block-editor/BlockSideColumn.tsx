"use client";

import React, { useRef, useState } from 'react';
import { TerminalSquare, X } from 'lucide-react';

import { BLOCKLY_CODE_PANEL_COMPACT_MAX_WIDTH } from './config';

type BlockSideColumnProps = {
  isCompactLayout: boolean;
  width: number;
  isResizing: boolean;
  onResizeStart: (event: React.PointerEvent<HTMLDivElement>) => void;
  /** The generated code (null while it is closed). */
  code: React.ReactNode | null;
  /** The Serial Monitor (null while it is closed). */
  monitor: React.ReactNode | null;
  onCloseMonitor: () => void;
  /** Share of the height the code takes when both are open (0.2-0.8). */
  split: number;
  onSplitChange: (split: number) => void;
};

/**
 * The block editor's right column, like the text editor's right panel: the code the blocks make
 * on top and the Serial Monitor under it, so blocks → code → what the board prints read in one
 * line. Its width is dragged at its left edge; the line between the two moves the split.
 */
export function BlockSideColumn({
  isCompactLayout,
  width,
  isResizing,
  onResizeStart,
  code,
  monitor,
  onCloseMonitor,
  split,
  onSplitChange,
}: BlockSideColumnProps) {
  const columnRef = useRef<HTMLDivElement>(null);
  const [isSplitting, setIsSplitting] = useState(false);
  const both = Boolean(code && monitor);

  const startSplit = (event: React.PointerEvent<HTMLDivElement>) => {
    const column = columnRef.current;
    if (!column) return;
    event.preventDefault();
    const handle = event.currentTarget;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // Not a live pointer (e.g. a synthetic event): the drag still works while over the handle.
    }
    setIsSplitting(true);
    const bounds = column.getBoundingClientRect();
    const move = (moveEvent: PointerEvent) => onSplitChange((moveEvent.clientY - bounds.top) / bounds.height);
    const end = () => {
      setIsSplitting(false);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  return (
    <>
      {!isCompactLayout ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the code and Serial Monitor column"
          onPointerDown={onResizeStart}
          className="group relative w-3 shrink-0 cursor-col-resize touch-none bg-transparent"
        >
          <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/8 transition-colors group-hover:bg-violet-300/45" />
          <div
            className={`absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 rounded-full transition-colors ${isResizing ? 'bg-violet-300/60' : 'bg-transparent'}`}
          />
        </div>
      ) : null}
      <div
        ref={columnRef}
        className={`flex min-h-0 flex-col ${isSplitting ? 'select-none' : ''} ${
          isCompactLayout
            ? 'absolute inset-y-3 right-3 top-[64px] z-20 overflow-hidden rounded-[24px] border border-[color:var(--blockly-sidebar-border)] bg-[color:var(--blockly-flyout-fill)] shadow-[0_28px_72px_-40px_rgba(0,0,0,0.95)]'
            : 'shrink-0 border-l border-[color:var(--blockly-sidebar-border)] bg-[color:var(--blockly-flyout-fill)]'
        }`}
        style={
          isCompactLayout
            ? {
                width: `min(${Math.min(width, BLOCKLY_CODE_PANEL_COMPACT_MAX_WIDTH)}px, calc(100% - 1.5rem))`,
                maxWidth: `${BLOCKLY_CODE_PANEL_COMPACT_MAX_WIDTH}px`,
              }
            : { width: `${width}px` }
        }
      >
        {code ? (
          <div className="min-h-0 overflow-hidden" style={{ flex: both ? `${split} 1 0` : '1 1 0' }}>
            {code}
          </div>
        ) : null}

        {both ? (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Move the line between the code and the Serial Monitor"
            title="Drag to give the code or the Serial Monitor more room"
            onPointerDown={startSplit}
            onDoubleClick={() => onSplitChange(0.5)}
            className="group relative h-2.5 shrink-0 cursor-row-resize touch-none"
          >
            <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[color:var(--blockly-sidebar-border)]" />
            <div
              className={`absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 transition-colors ${
                isSplitting ? 'bg-violet-300/60' : 'bg-transparent group-hover:bg-violet-300/45'
              }`}
            />
          </div>
        ) : null}

        {monitor ? (
          <section
            aria-label="Serial Monitor"
            className="flex min-h-0 flex-col overflow-hidden"
            style={{ flex: both ? `${1 - split} 1 0` : '1 1 0' }}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
              <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.22em] text-[color:var(--blockly-sidebar-kicker)]">
                <TerminalSquare size={13} aria-hidden="true" />
                Serial Monitor
              </p>
              <button
                type="button"
                onClick={onCloseMonitor}
                aria-label="Hide the Serial Monitor"
                title="Hide the Serial Monitor"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] border border-[color:var(--blockly-sidebar-border)] bg-[color:var(--blockly-sidebar-input-bg)] text-[color:var(--blockly-sidebar-text-soft)] transition-all hover:border-[color:var(--blockly-sidebar-border-strong)] hover:text-[color:var(--blockly-sidebar-text)]"
              >
                <X size={13} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">{monitor}</div>
          </section>
        ) : null}
      </div>
    </>
  );
}
