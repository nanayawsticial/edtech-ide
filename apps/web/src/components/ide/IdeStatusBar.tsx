"use client";

import React from "react";
import { Cpu, Wifi, WifiOff } from "lucide-react";
import { useAppVersion } from "@/lib/desktop/useAppVersion";

interface IdeStatusBarProps {
  boardName: string;
  isConnected: boolean;
  /** Which board is connected, e.g. "Raspberry Pi Pico 2 W". */
  connectedBoardName?: string | null;
  leftMessage?: string;
}

export default function IdeStatusBar({
  boardName,
  isConnected,
  connectedBoardName,
  leftMessage = "Ready.",
}: IdeStatusBarProps) {
  const appVersion = useAppVersion();
  return (
    <div className="flex h-7 w-full items-center justify-between border-t border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-quiet)]/95 px-4 text-[11px] font-medium tracking-wide text-[var(--ui-color-text-muted)] shadow-inner">
      <div className="flex items-center gap-4">
        <span>{leftMessage}</span>
        {appVersion ? (
          <span className="text-[var(--ui-color-text-soft)]" title="The version of Sticial Studio you are using">
            Sticial Studio {appVersion}
          </span>
        ) : null}
      </div>

      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5">
          <Cpu size={12} className="text-[var(--ui-color-text-soft)]" />
          <span>{boardName}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {isConnected ? (
            <>
              <Wifi size={12} className="text-emerald-400" />
              <span className="max-w-[22rem] truncate text-emerald-300" title={connectedBoardName ? `Connected: ${connectedBoardName}` : undefined}>
                {connectedBoardName ? `Connected: ${connectedBoardName}` : "Connected"}
              </span>
            </>
          ) : (
            <>
              <WifiOff size={12} className="text-rose-400" />
              <span className="text-rose-300">Disconnected</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
