"use client";

import React from 'react';
import { LayoutGrid, Maximize, RefreshCcw, ZoomIn, ZoomOut } from 'lucide-react';

interface InteractionManagerProps {
  showPalette?: boolean;
  onTogglePalette?: () => void;
  onZoomFit?: () => void;
  onResetView?: () => void;
  /** Zoom buttons, for laptops without a mouse wheel or pinch. */
  onZoomIn?: () => void;
  onZoomOut?: () => void;
}

interface ToolbarButtonProps {
  label: string;
  icon: React.ReactNode;
  isActive?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  /** Names the button for the guided tour. */
  tour?: string;
}

function ToolbarButton({ label, icon, isActive = false, disabled = false, onClick, tour }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-tour={tour}
      disabled={disabled}
      onClick={onClick}
      className={`group relative flex h-10 min-w-10 items-center justify-center rounded-full border px-3 transition-all duration-150 ${
        disabled
          ? 'cursor-not-allowed border-white/6 bg-white/[0.03] text-white/25'
          : isActive
            ? 'border-cyan-300/36 bg-cyan-300/12 text-cyan-100 shadow-[0_12px_30px_-22px_rgba(34,211,238,0.75)]'
            : 'border-white/8 bg-[color:var(--cl-panel)]/80 text-slate-300 hover:border-white/14 hover:bg-[color:var(--cl-raised-2)] hover:text-white'
      }`}
    >
      {icon}
      <span className="pointer-events-none absolute -bottom-9 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/10 bg-[color:var(--cl-panel)]/95 px-2.5 py-1 text-[10px] font-semibold tracking-[0.16em] text-slate-200 opacity-0 shadow-xl transition-opacity duration-150 group-hover:opacity-100">
        {label}
      </span>
    </button>
  );
}

export default function InteractionManager({
  showPalette,
  onTogglePalette,
  onZoomFit,
  onResetView,
  onZoomIn,
  onZoomOut,
}: InteractionManagerProps) {
  return (
    <div data-tour="canvas-view-tools" className="absolute right-3 top-3 z-50 flex items-center gap-1 rounded-full border border-white/8 bg-[color:var(--cl-panel)]/95 p-1 shadow-[0_22px_44px_-28px_rgba(2,6,23,0.95)] sm:right-4 sm:top-4 sm:gap-1.5 sm:p-1.5">
      <ToolbarButton
        label={showPalette ? 'Hide parts' : 'Show parts'}
        icon={<LayoutGrid size={15} />}
        isActive={Boolean(showPalette)}
        onClick={onTogglePalette}
        disabled={!onTogglePalette}
        tour="parts-toggle"
      />
      {onZoomOut ? <ToolbarButton label="Zoom out" icon={<ZoomOut size={15} />} onClick={onZoomOut} /> : null}
      {onZoomIn ? <ToolbarButton label="Zoom in" icon={<ZoomIn size={15} />} onClick={onZoomIn} /> : null}
      <ToolbarButton label="Fit" icon={<Maximize size={15} />} onClick={onZoomFit} disabled={!onZoomFit} />
      <ToolbarButton label="Reset" icon={<RefreshCcw size={15} />} onClick={onResetView} disabled={!onResetView} />
    </div>
  );
}
