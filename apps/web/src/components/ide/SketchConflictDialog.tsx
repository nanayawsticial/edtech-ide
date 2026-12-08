"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, FileCode2, Loader2, X } from "lucide-react";
import type { WebSerialController } from "@/hooks/useWebSerial";
import { useBoard } from "@/contexts/BoardContext";
import { useProject } from "@/contexts/ProjectContext";
import { describeConflictFunctions } from "@/lib/projects/sketchEntryPoints";
import { buildStarterFiles, useEditorStore } from "@/stores/editorStore";
import { useSketchConflictStore } from "@/stores/sketchConflictStore";
import { useSketchListStore } from "@/stores/sketchListStore";
import { buildProjectFilePath } from "./split-view/helpers";
import { useSplitViewEventBus } from "./split-view/SplitViewEventBus";

type Phase = { step: "ask" } | { step: "moving"; path: string } | { step: "done"; moved: string[] } | { step: "error"; message: string };

const fileNameOf = (path: string) => path.split("/").pop() ?? path;

function listNames(names: string[]) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Shown instead of compiling when two files in the sketch both define setup() or loop(): a learner
 * who pressed "+" to write a second program. Explains it, and moves the extra program into a sketch
 * of its own in one click.
 */
export default function SketchConflictDialog({ webSerial }: { webSerial: WebSerialController }) {
  const conflict = useSketchConflictStore((state) => state.conflict);
  const close = useSketchConflictStore((state) => state.close);
  const { createProjectFromFiles } = useProject();
  const { currentBoard, generator, environment } = useBoard();
  const eventBus = useSplitViewEventBus();
  const [phase, setPhase] = useState<Phase>({ step: "ask" });
  // Closed with the first question back in place for next time.
  const finish = useCallback(() => {
    setPhase({ step: "ask" });
    close();
  }, [close]);

  useEffect(() => {
    if (!conflict) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && phase.step !== "moving") finish();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [conflict, finish, phase.step]);

  if (!conflict || typeof document === "undefined") return null;

  const allPaths = [...new Set(conflict.conflicts.flatMap((item) => item.paths))];
  const functions = describeConflictFunctions(conflict.conflicts);
  const mainName = conflict.entryPath ? fileNameOf(conflict.entryPath) : null;

  const moveToOwnSketch = async () => {
    const moved: string[] = [];
    for (const path of conflict.extraPaths) {
      setPhase({ step: "moving", path });
      const files = useEditorStore.getState().files;
      const byId = new Map(files.map((file) => [file.id, file]));
      const file = files.find((item) => item.type !== "folder" && buildProjectFilePath(item, byId) === path);
      if (!file) continue;
      const name = file.name.replace(/\.[^.]+$/, "").trim() || "New sketch";
      try {
        const starter = buildStarterFiles("main.cpp", "cpp", file.content ?? "");
        await createProjectFromFiles(name, starter.files, {
          board: currentBoard,
          mode: "text",
          language: "cpp",
          generator,
          environment,
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Could not save the new sketch.";
        setPhase({ step: "error", message: `${file.name} was not moved: ${reason}` });
        return;
      }
      useEditorStore.getState().deleteFile(file.id);
      eventBus.emit("USER_EDITED", { source: "file-tree", timestamp: Date.now() });
      webSerial.addMessage("system", `Moved ${file.name} into a sketch of its own, "${name}". Open it from My sketches in the Project Rail.`);
      moved.push(`${file.name} → "${name}"`);
    }
    useSketchListStore.getState().bump();
    setPhase({ step: "done", moved });
  };

  let body: React.ReactNode;
  if (phase.step === "done") {
    body = (
      <>
        <div className="mt-4 flex items-start gap-3 rounded-[12px] border border-emerald-400/30 bg-emerald-400/10 px-3 py-3 text-[15px] leading-6">
          <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-400" />
          <span>
            Moved {phase.moved.join(", ")}. It is in <strong>My sketches</strong> in the Project Rail. This sketch now has one program: click Verify or Upload again.
          </span>
        </div>
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={finish} className="flex h-10 items-center rounded-[12px] bg-[color:var(--ui-color-primary-fill)] px-4 text-sm font-semibold text-white hover:opacity-90">
            OK
          </button>
        </div>
      </>
    );
  } else if (phase.step === "moving") {
    body = (
      <div className="mt-4 flex items-center gap-3 rounded-[12px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] px-3 py-4 text-[15px]">
        <Loader2 size={18} className="shrink-0 animate-spin text-[var(--ui-color-primary)]" />
        Moving {fileNameOf(phase.path)} into a sketch of its own...
      </div>
    );
  } else {
    body = (
      <>
        {phase.step === "error" ? (
          <p className="mt-4 rounded-[12px] border border-rose-400/30 bg-rose-500/10 px-3 py-3 text-[15px] leading-6">{phase.message}</p>
        ) : null}
        <div className="mt-5 flex flex-col gap-2">
          {conflict.extraPaths.length > 0 ? (
            <button
              type="button"
              onClick={() => void moveToOwnSketch()}
              className="flex h-11 items-center justify-center gap-2 rounded-[12px] bg-[color:var(--ui-color-primary-fill)] px-4 text-sm font-semibold text-white hover:opacity-90"
            >
              <FileCode2 size={16} />
              Move {listNames(conflict.extraPaths.map(fileNameOf))} to {conflict.extraPaths.length > 1 ? "their own sketches" : "its own sketch"}
            </button>
          ) : null}
          <button
            type="button"
            onClick={finish}
            className="flex h-11 items-center justify-center rounded-[12px] border border-[color:var(--ui-border-soft)] px-4 text-sm font-semibold"
          >
            I&apos;ll fix it myself
          </button>
        </div>
      </>
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[950] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sketch-conflict-title"
        className="my-auto w-full max-w-[460px] rounded-[20px] border border-[color:var(--ui-border-strong)] bg-[color:var(--ui-color-surface)] p-5 text-[var(--ui-color-text)] shadow-[0_40px_90px_-40px_rgba(0,0,0,0.9)] sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="sketch-conflict-title" className="text-xl font-bold tracking-[-0.02em]">
            {phase.step === "done" ? "One program per sketch" : "This sketch has two programs"}
          </h2>
          <button
            type="button"
            onClick={finish}
            disabled={phase.step === "moving"}
            aria-label="Close"
            className="-m-1 rounded-[8px] p-1 text-[var(--ui-color-text-soft)] hover:text-[var(--ui-color-text)] disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>
        {phase.step === "ask" || phase.step === "error" ? (
          <>
            <p className="mt-3 text-[15px] leading-6">
              <strong>{listNames(allPaths.map(fileNameOf))}</strong> each have {functions}.
            </p>
            <p className="mt-2 text-[15px] leading-6 text-[var(--ui-color-text-muted)]">
              All the files in a sketch build together into one program, so a sketch can have only one setup() and one loop()
              {mainName ? <> (they belong in <strong className="text-[var(--ui-color-text)]">{mainName}</strong>)</> : null}. To write
              another program, give it a sketch of its own.
            </p>
          </>
        ) : null}
        {body}
      </div>
    </div>,
    document.body,
  );
}
