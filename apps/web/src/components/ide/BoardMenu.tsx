"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { BOARD_CONFIG } from "@/lib/boards/boardConfig";
import type { BoardKey } from "@/contexts/BoardContext";
import { cn } from "@/lib/ui/cn";

const FAMILY_LABELS: Record<string, string> = {
  arduino: "Arduino",
  esp: "ESP",
  raspberry: "Raspberry Pi",
};

/** The language a board is programmed in, shown beside its name (the ESP32 has both). */
const LANGUAGE_LABELS: Record<string, string> = { cpp: "C++", python: "MicroPython" };

/** A board's full name for the list ("Raspberry Pi Pico 2W" reads "Raspberry Pi Pico 2 W"). */
export function boardDisplayName(board: string) {
  return board.replace(/ \(C\+\+\)$/, "").replace(/ 2W$/, " 2 W");
}

/** A short name for the top bar button, where space is tight: "Pico 2 W", "ESP32 (C++)". */
export function shortBoardName(board: string) {
  return board.replace(/^Raspberry Pi Pico/, "Pico").replace(/^Raspberry Pi /, "Pi ").replace(/ 2W$/, " 2 W");
}

const MENU_WIDTH = 320;

const GROUPS = Object.keys(FAMILY_LABELS).map((family) => ({
  family,
  label: FAMILY_LABELS[family],
  boards: (Object.keys(BOARD_CONFIG) as BoardKey[]).filter((board) => BOARD_CONFIG[board].family === family),
}));

interface BoardMenuProps {
  boardName: string;
  onSelectBoard: (board: BoardKey) => void;
  /** Classes for the button that opens the menu (it shows the board name and a ▾). */
  buttonClassName?: string;
  labelClassName?: string;
}

/** The board picker in the IDE's top bar: a button with the board name that opens a list. */
export default function BoardMenu({ boardName, onSelectBoard, buttonClassName, labelClassName }: BoardMenuProps) {
  const [open, setOpen] = useState(false);
  // Placed against the window (fixed), so a top bar that clips or scrolls its contents cannot cut it off.
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !listRef.current?.contains(target)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleKey);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleKey);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        ref={buttonRef}
        onClick={() => {
          const rect = buttonRef.current?.getBoundingClientRect();
          if (rect) {
            setPosition({ top: rect.bottom + 8, left: Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)) });
          }
          setOpen((value) => !value);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`Board: ${boardDisplayName(boardName)}. Click to change it.`}
        className={buttonClassName}
      >
        <span className={cn("max-w-[160px] truncate", labelClassName)}>{shortBoardName(boardName)}</span>
        <ChevronDown size={12} className={cn("opacity-70 transition-transform", open && "rotate-180")} />
      </button>

      {open && position ? createPortal(
        <div
          ref={listRef}
          role="listbox"
          aria-label="Boards"
          style={{ top: position.top, left: position.left, width: `min(${MENU_WIDTH}px, calc(100vw - 16px))`, maxHeight: `min(520px, calc(100vh - ${position.top + 12}px))` }}
          className="fixed z-[300] overflow-y-auto rounded-[14px] border border-[color:var(--ui-border-strong)] bg-[color:var(--ui-surface-elevated)] p-1.5 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.85)]"
        >
          {GROUPS.map((group) => (
            <div key={group.family} className="py-1">
              <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--ui-color-text-soft)]">
                {group.label}
              </p>
              {group.boards.map((board) => {
                const selected = board === boardName;
                return (
                  <button
                    key={board}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      setOpen(false);
                      if (!selected) onSelectBoard(board);
                    }}
                    title={boardDisplayName(board)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-2 text-left text-[13px] leading-snug transition-colors",
                      selected
                        ? "bg-[color:var(--ui-color-primary)]/14 font-semibold text-[var(--ui-color-text)]"
                        : "text-[var(--ui-color-text-muted)] hover:bg-white/[0.06] hover:text-[var(--ui-color-text)]",
                    )}
                  >
                    <span className="min-w-0 flex-1">{boardDisplayName(board)}</span>
                    <span className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--ui-color-text-soft)]">
                      {LANGUAGE_LABELS[BOARD_CONFIG[board].language]}
                    </span>
                    {selected ? <Check size={14} className="shrink-0 text-[var(--ui-color-primary)]" /> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
