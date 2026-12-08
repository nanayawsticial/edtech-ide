"use client";

import { useState } from "react";
import {
  AlertCircle,
  Blocks,
  CheckCircle2,
  ChevronRight,
  Code2,
  Download,
  FolderOpen,
  Link2,
  Link2Off,
  GraduationCap,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Rocket,
  RotateCcw,
  Save,
  Settings2,
  Square,
  Trash2,
} from "lucide-react";
import ThemeToggle from "@/components/layout/ThemeToggle";
import BackHomeButtons from "@/components/layout/BackHomeButtons";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { MenuButton, type MenuButtonItem } from "@/components/ui/MenuButton";
import BoardMenu from "./BoardMenu";
import type { BoardKey } from "@/contexts/BoardContext";

/** Which side of a simulated project is showing: the circuit or the code. */
export type StudioView = "code" | "circuit";

/**
 * The one top bar every workspace uses (text code, blocks, Circuit Lab), laid out like the text
 * editor's: Verify, Upload and Connect always first on the left, then the board and the
 * Blocks/Text switch; project actions on the right. Workspaces add their own pieces in fixed
 * places: the Build › Code › Run steps in the middle and Run Simulation on the right.
 */
export interface StudioTopBarProps {
  boardName: string;
  /** Without it the board shows as a label (it can't be changed here). */
  onSelectBoard?: (board: BoardKey) => void;

  isCompiling: boolean;
  onVerify: () => void;
  onUpload: () => void;
  isConnected: boolean;
  connectedBoardName?: string | null;
  onConnectDevice: () => void;

  codingMode: "block" | "text" | null;
  onChangeCodingMode?: (mode: "block" | "text") => void;

  /** Simulated projects: the Build › Code › Run steps. */
  steps?: {
    active: "circuit" | "code";
    componentCount: number;
    canRun: boolean;
    onOpenCircuit: () => void;
    onOpenCode: () => void;
    onRun: () => void;
  };

  /** Simulated projects: Run / Stop Simulation, and Reset in the More menu. */
  simulation?: {
    isActive: boolean;
    isBusy: boolean;
    disabled: boolean;
    onToggle: () => void;
    canReset: boolean;
    onReset: () => void;
  };

  isSaving: boolean;
  hasUnsavedChanges: boolean;
  onSaveProject: () => void;
  onOpenProject: () => void;
  onNewSketch: () => void;
  onOpenPreferences?: () => void;
  /** "Show tutorial" in the More menu: replays this workspace's guided tour. */
  onShowTutorial?: () => void;
  onExportProject?: () => void;
  /** Circuit Lab: "Clear circuit" in the More menu (asks first). */
  onClearCircuit?: () => void;
  /** "Rename project" in the More menu. */
  projectName?: string;
  onRenameProject?: (name: string) => void;

  saveStatusText?: string | null;
  saveStatusTone?: "neutral" | "success" | "error";
  serialError?: string | null;
  /** Inside a padded, rounded shell (Circuit Lab) the bar gets rounded corners too. */
  framed?: boolean;
}

const quietButton =
  "flex h-9 items-center gap-2 rounded-[10px] px-2.5 text-xs font-medium text-[var(--ui-color-text-muted)] transition-all hover:bg-[color:var(--ui-surface-elevated)] hover:text-[var(--ui-color-text)]";

export default function StudioTopBar({
  boardName,
  onSelectBoard,
  isCompiling,
  onVerify,
  onUpload,
  isConnected,
  connectedBoardName,
  onConnectDevice,
  codingMode,
  onChangeCodingMode,
  steps,
  simulation,
  isSaving,
  hasUnsavedChanges,
  onSaveProject,
  onOpenProject,
  onNewSketch,
  onOpenPreferences,
  onShowTutorial,
  onExportProject,
  onClearCircuit,
  projectName,
  onRenameProject,
  saveStatusText,
  saveStatusTone = "neutral",
  serialError,
  framed = false,
}: StudioTopBarProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [renameDraft, setRenameDraft] = useState<string | null>(null);
  const connectTitle = isConnected
    ? `Connected${connectedBoardName ? `: ${connectedBoardName}` : ""}. Click to disconnect.`
    : "Connect a board over USB";
  const saveStatusClass =
    saveStatusTone === "success"
      ? "border-[color:var(--ui-color-success)]/20 bg-[color:var(--ui-color-success)]/10 text-[color:var(--ui-color-success)]"
      : saveStatusTone === "error"
        ? "border-rose-400/30 bg-rose-500/10 text-rose-300"
        : "border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] text-[var(--ui-color-text-muted)]";

  const moreItems: MenuButtonItem[] = [
    ...(onRenameProject ? [{ id: "rename", label: "Rename project", icon: <Pencil size={15} />, onSelect: () => setRenameDraft(projectName ?? "") }] : []),
    ...(onExportProject ? [{ id: "export", label: "Export project file", icon: <Download size={15} />, onSelect: onExportProject }] : []),
    ...(simulation
      ? [{ id: "reset-simulation", label: "Reset simulation", icon: <RotateCcw size={15} />, onSelect: simulation.onReset, disabled: !simulation.canReset }]
      : []),
    ...(onClearCircuit ? [{ id: "clear-circuit", label: "Clear circuit", icon: <Trash2 size={15} />, onSelect: () => setConfirmClear(true) }] : []),
    ...(onShowTutorial ? [{ id: "tutorial", label: "Show tutorial", icon: <GraduationCap size={15} />, onSelect: onShowTutorial }] : []),
    ...(onOpenPreferences ? [{ id: "preferences", label: "Preferences", icon: <Settings2 size={15} />, onSelect: onOpenPreferences }] : []),
  ];

  return (
    <header
      className={`z-10 flex-shrink-0 border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-quiet)] ${
        framed ? "rounded-[14px] border" : "border-b"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-2.5 py-2.5 sm:px-3">
        {/* Left: the same three actions, in the same place, everywhere. */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onVerify}
            data-tour="verify"
            disabled={isCompiling}
            title="Verify sketch (Ctrl+R)"
            className="flex h-9 items-center gap-2 rounded-[10px] border border-emerald-400/18 bg-emerald-400/18 px-3.5 text-[12px] font-semibold tracking-[0.02em] text-emerald-50 shadow-[0_14px_26px_-18px_rgba(16,185,129,0.65)] transition-all hover:-translate-y-0.5 hover:bg-emerald-400/24 disabled:opacity-60 disabled:hover:translate-y-0"
          >
            <CheckCircle2 size={14} strokeWidth={2.5} className={isCompiling ? "animate-spin" : ""} />
            {isCompiling ? "Verifying..." : "Verify"}
          </button>
          <button
            type="button"
            onClick={onUpload}
            data-tour="upload"
            disabled={isCompiling}
            title="Upload sketch (Ctrl+U)"
            className="flex h-9 items-center gap-2 rounded-[10px] border border-[color:var(--ui-color-primary)]/26 bg-[color:var(--ui-color-primary-fill)] px-3.5 text-[12px] font-semibold tracking-[0.02em] text-white shadow-[0_16px_28px_-18px_rgba(139,92,246,0.72)] transition-all hover:-translate-y-0.5 hover:bg-[color:var(--ui-color-primary)]/90 disabled:opacity-60 disabled:hover:translate-y-0"
          >
            <Rocket size={14} strokeWidth={2.5} />
            {isCompiling ? "Uploading..." : "Upload"}
          </button>
          <button
            type="button"
            onClick={onConnectDevice}
            data-tour="connect"
            title={connectTitle}
            className={`flex h-9 items-center gap-2 rounded-[10px] border px-3 text-xs font-medium transition-all ${
              isConnected
                ? "border-emerald-400/22 bg-emerald-400/12 text-emerald-200"
                : "border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] text-[var(--ui-color-text-muted)] hover:text-[var(--ui-color-text)]"
            }`}
          >
            {isConnected ? <Link2 size={14} /> : <Link2Off size={14} />}
            {isConnected ? "Disconnect" : "Connect"}
          </button>

          <div className="h-5 w-px bg-[color:var(--ui-border-soft)]" />

          <div data-tour="board-menu" className="flex">
          {onSelectBoard ? (
            <BoardMenu
              boardName={boardName}
              onSelectBoard={onSelectBoard}
              buttonClassName="flex h-9 items-center gap-1.5 rounded-[10px] border border-[color:var(--ui-border-strong)] bg-[color:var(--ui-surface-elevated)] px-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--ui-color-text)] transition-all hover:border-[color:var(--ui-color-primary)]/40 hover:text-[var(--ui-color-primary)]"
            />
          ) : (
            <span className="flex h-9 items-center rounded-[10px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] px-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--ui-color-text)]">
              {boardName}
            </span>
          )}
          </div>

          {onChangeCodingMode ? (
            <div className="inline-flex h-9 items-center gap-0.5 rounded-[10px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] p-0.5" role="group" aria-label="Coding mode">
              {(["block", "text"] as const).map((mode) => {
                const active = (codingMode ?? "text") === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChangeCodingMode(mode)}
                    aria-pressed={active}
                    title={mode === "block" ? "Code with blocks" : "Code with text"}
                    className={`flex h-full items-center gap-1.5 rounded-[8px] px-2 text-[11px] font-semibold uppercase tracking-[0.06em] transition-all ${
                      active ? "bg-[color:var(--ui-color-primary-fill)] text-white" : "text-[var(--ui-color-text-muted)] hover:text-[var(--ui-color-text)]"
                    }`}
                  >
                    {mode === "block" ? <Blocks size={13} /> : <Code2 size={13} />}
                    <span className="hidden min-[1440px]:inline">{mode === "block" ? "Blocks" : "Text"}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {saveStatusText ? (
            <span className={`hidden rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider 2xl:inline-flex ${saveStatusClass}`}>
              {saveStatusText}
            </span>
          ) : null}
        </div>

        {/* Middle: where the learner is in a simulated project. */}
        {steps ? (
          <nav aria-label="Project steps" data-tour="project-steps" className="flex h-9 items-center gap-0.5 rounded-[10px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] p-0.5">
            <button
              type="button"
              onClick={steps.onOpenCircuit}
              aria-current={steps.active === "circuit" ? "step" : undefined}
              title="Build your circuit in Circuit Lab"
              className={`flex h-full items-center gap-1.5 rounded-[8px] px-2 text-[11px] font-semibold uppercase tracking-[0.06em] transition-all ${
                steps.active === "circuit" ? "bg-[color:var(--ui-color-primary-fill)] text-white" : "text-[var(--ui-color-text-muted)] hover:text-[var(--ui-color-text)]"
              }`}
            >
              {steps.componentCount > 0 && steps.active !== "circuit" ? <CheckCircle2 size={13} className="text-emerald-400" /> : <span className="text-[10px]">1</span>}
              Build
            </button>
            <ChevronRight size={13} className="text-[var(--ui-color-text-soft)]" aria-hidden="true" />
            <button
              type="button"
              onClick={steps.onOpenCode}
              aria-current={steps.active === "code" ? "step" : undefined}
              title="Write the program"
              className={`flex h-full items-center gap-1.5 rounded-[8px] px-2 text-[11px] font-semibold uppercase tracking-[0.06em] transition-all ${
                steps.active === "code" ? "bg-[color:var(--ui-color-primary-fill)] text-white" : "text-[var(--ui-color-text-muted)] hover:text-[var(--ui-color-text)]"
              }`}
            >
              <span className="text-[10px]">2</span>
              Code
            </button>
            <ChevronRight size={13} className="text-[var(--ui-color-text-soft)]" aria-hidden="true" />
            <button
              type="button"
              onClick={steps.onRun}
              disabled={!steps.canRun}
              title={steps.canRun ? "Run your program in the simulator" : "Build a circuit and write a program first"}
              className="flex h-full items-center gap-1.5 rounded-[8px] px-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ui-color-text-muted)] transition-all enabled:hover:text-[var(--ui-color-text)] disabled:opacity-50"
            >
              <span className="text-[10px]">3</span>
              Run
            </button>
          </nav>
        ) : null}

        {/* Right: project actions, then the workspace's own main action. */}
        <div className="flex items-center gap-1 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0">
          <BackHomeButtons
            backFallbackHref="/dashboard"
            variant="ghost"
            size="sm"
            className="flex-nowrap gap-1"
            labelClassName="hidden min-[1440px]:inline"
            buttonClassName="min-h-9 rounded-[10px] px-2.5 text-xs font-medium text-[var(--ui-color-text-muted)] transition-all hover:bg-[color:var(--ui-surface-elevated)] hover:text-[var(--ui-color-text)]"
          />
          <button type="button" onClick={onSaveProject} disabled={isSaving} title="Save (Ctrl+S)" className={quietButton}>
            <Save size={14} />
            <span className="hidden min-[1440px]:inline">{isSaving ? "Saving..." : "Save"}</span>
            {hasUnsavedChanges ? <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-label="Unsaved changes" /> : null}
          </button>
          <button type="button" onClick={onOpenProject} title="Dashboard" className={quietButton}>
            <FolderOpen size={14} />
            <span className="hidden min-[1440px]:inline">Dashboard</span>
          </button>
          <button type="button" onClick={onNewSketch} title="New Sketch" className={quietButton}>
            <Plus size={14} />
            <span className="hidden min-[1440px]:inline">New Sketch</span>
          </button>
          {moreItems.length > 0 ? (
            <span data-tour="more-menu" className="inline-flex">
            <MenuButton
              label="More"
              labelClassName="hidden min-[1440px]:inline"
              icon={<MoreHorizontal size={14} aria-hidden="true" />}
              className={quietButton}
              items={moreItems}
            />
            </span>
          ) : null}
          <ThemeToggle className="h-9 rounded-[10px] px-2 text-[var(--ui-color-text-soft)] hover:bg-[color:var(--ui-surface-elevated)] hover:text-[var(--ui-color-text)]" />
          {simulation ? (
            <button
              type="button"
              onClick={simulation.onToggle}
              data-tour="simulate"
              disabled={simulation.disabled}
              className={`ml-1 flex h-9 items-center gap-2 rounded-[10px] border px-3.5 text-[12px] font-semibold text-white transition-all disabled:opacity-50 ${
                simulation.isActive
                  ? "border-rose-300/24 bg-[linear-gradient(180deg,#e2567b_0%,#cc466c_100%)] hover:opacity-90"
                  : "border-indigo-300/24 bg-[linear-gradient(180deg,var(--ide-accent-from)_0%,var(--ide-accent-to)_100%)] hover:opacity-90"
              }`}
            >
              {simulation.isActive ? <Square size={13} /> : <Play size={13} />}
              {simulation.isBusy && !simulation.isActive ? "Preparing..." : simulation.isActive ? "Stop" : "Simulate"}
            </button>
          ) : null}
        </div>
      </div>

      {serialError ? (
        <div className="mx-3 mb-2 inline-flex items-center gap-2 rounded-[8px] border border-rose-400/22 bg-rose-400/12 px-3 py-1.5 text-xs text-rose-100">
          <AlertCircle size={14} />
          <span>{serialError}</span>
        </div>
      ) : null}

      {onRenameProject && renameDraft !== null ? (
        <div className="fixed inset-0 z-[400] flex items-center justify-center bg-black/50 px-6" role="dialog" aria-modal="true" aria-label="Rename project">
          <form
            className="w-full max-w-[400px] rounded-[16px] border border-[color:var(--ui-border-strong)] bg-[color:var(--ui-surface-elevated)] p-5 shadow-2xl"
            onSubmit={(event) => {
              event.preventDefault();
              const name = renameDraft.trim();
              if (name) onRenameProject(name);
              setRenameDraft(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") setRenameDraft(null);
            }}
          >
            <label className="text-sm font-semibold text-[var(--ui-color-text)]" htmlFor="studio-rename-project">
              Project name
            </label>
            <input
              id="studio-rename-project"
              autoFocus
              value={renameDraft}
              onChange={(event) => setRenameDraft(event.target.value)}
              className="mt-2 w-full rounded-[10px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-quiet)] px-3 py-2 text-sm text-[var(--ui-color-text)] outline-none focus:border-[color:var(--ui-color-primary)]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setRenameDraft(null)} className={quietButton}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={!renameDraft.trim()}
                className="flex h-9 items-center rounded-[10px] bg-[color:var(--ui-color-primary-fill)] px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                Rename
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {onClearCircuit ? (
        <ConfirmDialog
          open={confirmClear}
          title="Clear the whole circuit?"
          description="This removes all placed parts and wires from the current circuit canvas."
          confirmLabel="Clear circuit"
          confirmTone="danger"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            onClearCircuit();
            setConfirmClear(false);
          }}
        />
      ) : null}
    </header>
  );
}
