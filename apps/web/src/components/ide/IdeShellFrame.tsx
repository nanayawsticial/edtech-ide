"use client";

import React, { useRef, useState } from "react";

interface IdeShellFrameProps {
  left: React.ReactNode;
  center: React.ReactNode;
  right: React.ReactNode;
  bottom: React.ReactNode;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  leftWidth?: number;
  rightWidth: number;
  /** Called while a side panel's edge is dragged, with the new width (already kept within limits). */
  onLeftWidthChange?: (width: number) => void;
  onRightWidthChange?: (width: number) => void;
  /** Double-clicking an edge goes back to the automatic width. */
  onResetLeftWidth?: () => void;
  onResetRightWidth?: () => void;
}

export const LEFT_PANEL_LIMITS = { min: 180, max: 520 };
export const RIGHT_PANEL_LIMITS = { min: 260, max: 760 };
/** The code editor between the panels never gets narrower than this. */
const MIN_CENTER_WIDTH = 320;

/** The drag handle on a side panel's inner edge. */
function ResizeHandle({
  side,
  offset,
  label,
  onPointerDown,
  onDoubleClick,
  active,
}: {
  side: "left" | "right";
  offset: number;
  label: string;
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onDoubleClick?: () => void;
  active: boolean;
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title={`${label}: drag to resize, double-click to reset`}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      className="group absolute bottom-0 top-0 z-20 w-2 -translate-x-1/2 cursor-col-resize touch-none"
      // Centred on the panel's edge: `offset` from the frame's left (left panel) or right (right panel).
      style={{ left: side === "left" ? offset : `calc(100% - ${offset}px)` }}
    >
      <div
        className={`mx-auto h-full w-px transition-colors ${
          active ? "bg-[color:var(--ui-color-primary)]" : "bg-transparent group-hover:bg-[color:var(--ui-color-primary)]/70"
        }`}
      />
    </div>
  );
}

export default function IdeShellFrame({
  left,
  center,
  right,
  bottom,
  leftCollapsed,
  rightCollapsed,
  leftWidth = 272,
  rightWidth,
  onLeftWidthChange,
  onRightWidthChange,
  onResetLeftWidth,
  onResetRightWidth,
}: IdeShellFrameProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<"left" | "right" | null>(null);

  const startDrag = (side: "left" | "right") => (event: React.PointerEvent<HTMLDivElement>) => {
    const frame = frameRef.current;
    if (!frame) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    setDragging(side);
    const startX = event.clientX;
    const startWidth = side === "left" ? leftWidth : rightWidth;
    const otherWidth = side === "left" ? (rightCollapsed ? 0 : rightWidth) : leftCollapsed ? 0 : leftWidth;
    const limits = side === "left" ? LEFT_PANEL_LIMITS : RIGHT_PANEL_LIMITS;
    const roomLeft = frame.clientWidth - otherWidth - MIN_CENTER_WIDTH;

    const move = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      const wanted = side === "left" ? startWidth + delta : startWidth - delta;
      const width = Math.round(Math.max(limits.min, Math.min(limits.max, roomLeft, wanted)));
      (side === "left" ? onLeftWidthChange : onRightWidthChange)?.(width);
    };
    const end = () => {
      setDragging(null);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-0">
      <div
        ref={frameRef}
        className={`relative grid min-h-0 flex-1 gap-0 ${dragging ? "select-none" : "transition-[grid-template-columns] duration-200"}`}
        style={{
          gridTemplateColumns: `${leftCollapsed ? "0px" : `${leftWidth}px`} minmax(0,1fr) ${
            rightCollapsed ? "0px" : `${rightWidth}px`
          }`,
        }}
      >
        <aside
          className={`min-h-0 overflow-hidden transition-[opacity,transform] duration-200 ${
            leftCollapsed ? "pointer-events-none -translate-x-2 opacity-0" : "opacity-100"
          }`}
        >
          {left}
        </aside>

        <main className="min-h-0 min-w-0 overflow-hidden">{center}</main>

        <aside
          className={`min-h-0 overflow-hidden transition-[opacity,transform] duration-200 ${
            rightCollapsed ? "pointer-events-none translate-x-2 opacity-0" : "opacity-100"
          }`}
        >
          {right}
        </aside>

        {!leftCollapsed && onLeftWidthChange ? (
          <ResizeHandle
            side="left"
            offset={leftWidth}
            label="Resize the left panel"
            onPointerDown={startDrag("left")}
            onDoubleClick={onResetLeftWidth}
            active={dragging === "left"}
          />
        ) : null}
        {!rightCollapsed && onRightWidthChange ? (
          <ResizeHandle
            side="right"
            offset={rightWidth}
            label="Resize the right panel"
            onPointerDown={startDrag("right")}
            onDoubleClick={onResetRightWidth}
            active={dragging === "right"}
          />
        ) : null}
      </div>

      <div className="shrink-0">{bottom}</div>
    </div>
  );
}
