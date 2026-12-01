"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import { BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Circle, Copy, Lightbulb, Play, X } from 'lucide-react';

import { useBoard } from '@/contexts/BoardContext';
import { useTheme } from '@/contexts/ThemeContext';
import { getGuidedCategoryChrome } from '@/components/ide/block-editor/config';
import { defineCustomBlocks } from '@/lib/blockly/blocks';
import { GUIDED_TOOLBOX_GROUPS } from '@/lib/blockly/guidedToolbox';
import { getBlocklyTheme } from '@/lib/blockly/theme';

import { getLesson } from '@/lib/lessons';
import { carryOverWifiDetails } from '@/lib/lessons/wifiDetails';
import { LIBRARY_FILE_NAMES, MICROPYTHON_LIBRARIES, type MicroPythonLibraryId } from '@/lib/lessons/libraries';
import { EMPTY_OBSERVATIONS, evaluateCheck, observeVisualChange, type LessonCheckContext, type LessonObservations } from '@/lib/lessons/checks';
import type { BlockGroupId, BlockInstruction, LessonActivity, LessonStep, LessonStepKind } from '@/lib/lessons/types';
import type { ToolboxLearningLevel } from '@/lib/blockly/guidedToolbox';
import { normalizeComponentType } from '@/lib/wiring/componentDefinitions';
import { useBlocklyStore } from '@/stores/blocklyStore';
import { useCircuitStore } from '@/stores/circuitStore';
import { useEditorStore } from '@/stores/editorStore';
import { useLessonStore } from '@/stores/lessonStore';
import { useSimulationStore } from '@/stores/simulationStore';

const KIND_LABELS: Record<LessonStepKind, string> = {
  place: 'Build',
  wire: 'Wire',
  code: 'Code',
  run: 'Run',
  observe: 'Check',
};

const LEVEL_ORDER: ToolboxLearningLevel[] = ['starter', 'builder', 'explore'];

/**
 * Records what the simulation does while a step is open: outputs switching on/off, colours and
 * lamps shown, servo angles. Resets whenever `resetKey` changes (a new step).
 */
function useSimulationObservations(resetKey: string, componentTypes: Record<string, string>): LessonObservations {
  // Tagged with the step they were seen on, so a new step starts from zero.
  const [observations, setObservations] = useState<LessonObservations & { key: string }>({ key: resetKey, ...EMPTY_OBSERVATIONS });
  const typesRef = useRef(componentTypes);
  useEffect(() => {
    typesRef.current = componentTypes;
  }, [componentTypes]);

  useEffect(() => {
    return useSimulationStore.subscribe((state, previous) => {
      const visuals = state.simulationState.componentVisuals;
      const before = previous.simulationState.componentVisuals;
      if (!state.simulationState.running || visuals === before) {
        return;
      }

      const toggles: Record<string, number> = {};
      const seen = new Set<string>();
      const angles: number[] = [];
      for (const [componentId, visual] of Object.entries(visuals)) {
        const type = typesRef.current[componentId];
        if (!type) continue;
        const change = observeVisualChange(type, visual, before[componentId]);
        if (change.toggles > 0) toggles[type] = (toggles[type] ?? 0) + change.toggles;
        change.seen.forEach((token) => seen.add(token));
        if (typeof change.angle === 'number') angles.push(change.angle);
      }

      if (Object.keys(toggles).length === 0 && seen.size === 0 && angles.length === 0) {
        return;
      }
      setObservations((current) => {
        const base = current.key === resetKey ? current : { key: resetKey, ...EMPTY_OBSERVATIONS };
        const mergedToggles = { ...base.toggles };
        Object.entries(toggles).forEach(([type, count]) => {
          mergedToggles[type] = (mergedToggles[type] ?? 0) + count;
        });
        const newSeen = [...seen].filter((token) => !base.seen.includes(token));
        return {
          key: resetKey,
          toggles: mergedToggles,
          seen: newSeen.length > 0 ? [...base.seen, ...newSeen] : base.seen,
          servoAngles: angles.length > 0 ? [...base.servoAngles.slice(-200), ...angles] : base.servoAngles,
        };
      });
    });
  }, [resetKey]);

  return observations.key === resetKey ? observations : EMPTY_OBSERVATIONS;
}

function useLessonCheckContext(): Omit<LessonCheckContext, 'observations'> & { componentTypes: Record<string, string> } {
  const components = useCircuitStore((state) => state.components);
  const connections = useCircuitStore((state) => state.resolvedConnections);
  const blockCode = useBlocklyStore((state) => state.generatedPreviewCode);
  const simulating = useSimulationStore((state) => state.simulationState.running);
  const { codingMode } = useBoard();
  const files = useEditorStore((state) => state.files);
  // In a typed-code project the checks read what the learner typed, not code made from blocks,
  // and not the kit drivers a lesson added.
  const code = useMemo(
    () =>
      codingMode === 'text'
        ? files
            .filter(
              (file) =>
                file.type !== 'folder' &&
                file.type !== 'blockly' &&
                file.name !== 'circuit.json' &&
                !LIBRARY_FILE_NAMES.has(file.name)
            )
            .map((file) => file.content)
            .join('\n')
        : blockCode,
    [blockCode, codingMode, files]
  );
  const fileNames = useMemo(() => files.filter((file) => file.type !== 'folder').map((file) => file.name), [files]);

  return useMemo(() => {
    const typed = components.map((component) => ({
      id: component.id,
      type: normalizeComponentType(component.type),
      mounted: Boolean(component.mountedPlacement?.mounted),
    }));
    return {
      components: typed,
      componentTypes: Object.fromEntries(typed.map((component) => [component.id, component.type])),
      connections,
      code,
      fileNames,
      simulating,
    };
  }, [code, components, connections, fileNames, simulating]);
}

function StepChecklist({ step, context }: { step: LessonStep; context: LessonCheckContext }) {
  const results = evaluateCheck(step.check, context);
  if (results.length === 0) {
    return null;
  }

  return (
    <ul className="mt-3 space-y-1.5" aria-label="Checklist">
      {results.map((result) => (
        <li key={result.label} className="flex items-start gap-2 text-[13px] leading-5">
          {result.passed ? (
            <Check size={15} className="mt-0.5 shrink-0 text-emerald-400" aria-label="Done" />
          ) : (
            <Circle size={15} className="mt-0.5 shrink-0 text-slate-500" aria-label="Not yet" />
          )}
          <span className={result.passed ? 'text-emerald-200' : 'text-slate-300'}>{result.label}</span>
        </li>
      ))}
    </ul>
  );
}

/** The lesson's activities, ticked when finished; any of them can be opened (they are not locked). */
function ActivityList({
  activities,
  currentIndex,
  completedActivities,
  onOpen,
}: {
  activities: LessonActivity[];
  currentIndex: number;
  completedActivities: Record<string, true>;
  onOpen: (index: number) => void;
}) {
  const done = activities.filter((item) => completedActivities[item.id]).length;
  return (
    <div className="mb-3 rounded-xl border border-white/10 bg-white/[0.03] p-2">
      <p className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">
        Activities · {done} of {activities.length} done
      </p>
      <ol className="space-y-0.5">
        {activities.map((item, index) => {
          const finished = Boolean(completedActivities[item.id]);
          const current = index === currentIndex;
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onOpen(index)}
                aria-current={current ? 'step' : undefined}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition ${
                  current ? 'bg-indigo-500/20 text-white' : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    finished ? 'bg-emerald-500/25 text-emerald-200' : 'bg-white/10 text-slate-300'
                  }`}
                >
                  {finished ? <Check size={12} /> : index + 1}
                </span>
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ActivityIntro({ activity, onStart }: { activity: LessonActivity; onStart: () => void }) {
  return (
    <div className="space-y-3">
      <p className="text-[14px] leading-6 text-slate-100">{activity.goal}</p>
      <p className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[13px] leading-5 text-slate-300">
        <span className="font-semibold text-slate-100">In real life: </span>
        {activity.realWorld}
      </p>
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">You need</p>
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {activity.parts.map((part) => (
            <li key={part.type} className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[12px] text-slate-200">
              {part.count > 1 ? `${part.count} × ` : ''}
              {part.label}
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        onClick={onStart}
        className="w-full rounded-xl bg-indigo-500 px-4 py-2.5 text-white transition hover:bg-indigo-400"
      >
        <span className="text-sm font-semibold">Start</span>
      </button>
    </div>
  );
}

/**
 * Code for the learner to put in main.py, with a Copy button (falls back to selecting it).
 * The copy keeps the Wi-Fi name and password already in their code; the panel shows the
 * placeholders, so the password is never on screen.
 */
function CodeToCopy({ code, currentCode }: { code: string; currentCode: string }) {
  const preRef = useRef<HTMLPreElement | null>(null);
  const [status, setStatus] = useState<'idle' | 'copied' | 'copied-wifi' | 'selected'>('idle');

  const selectCode = () => {
    const element = preRef.current;
    if (!element) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    setStatus('selected');
  };

  const copy = () => {
    if (!navigator.clipboard?.writeText) {
      selectCode();
      return;
    }
    const copied = carryOverWifiDetails(code, currentCode);
    navigator.clipboard.writeText(copied.code).then(
      () => {
        setStatus(copied.carried ? 'copied-wifi' : 'copied');
        window.setTimeout(() => setStatus('idle'), 2000);
      },
      selectCode
    );
  };

  return (
    <div className="mt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">MicroPython</p>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-2 py-1 text-slate-200 hover:bg-white/15"
        >
          <Copy size={13} />
          <span className="text-[12px] font-semibold">
            {status === 'copied'
              ? 'Copied'
              : status === 'copied-wifi'
                ? 'Copied, with your Wi-Fi details'
                : status === 'selected'
                  ? 'Selected: press Ctrl+C'
                  : 'Copy'}
          </span>
        </button>
      </div>
      <pre
        ref={preRef}
        className="mt-1.5 max-h-56 overflow-auto rounded-lg border border-white/10 bg-black/40 px-3 py-2 font-mono text-[12px] leading-5 text-emerald-200"
      >
        {code}
      </pre>
    </div>
  );
}

/**
 * Adds a kit driver (e.g. BME280.py) to the project with one click. Upload then saves it on the
 * board next to main.py. The learner stays on the file they were editing.
 */
function LibraryToAdd({ id, fileNames }: { id: MicroPythonLibraryId; fileNames: string[] }) {
  const library = MICROPYTHON_LIBRARIES[id];
  const added = fileNames.includes(library.fileName);

  const add = () => {
    const editor = useEditorStore.getState();
    const previousFileId = editor.activeFileId;
    editor.createFile(library.fileName, 'python', null, library.content);
    if (previousFileId) {
      editor.setActiveFileId(previousFileId);
    }
  };

  return (
    <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/30 px-3 py-2">
      <p className="text-[12px] leading-5 text-slate-300">
        <span className="font-mono text-emerald-200">{library.fileName}</span> lets the Pico talk to {library.description}.
      </p>
      <button
        type="button"
        onClick={add}
        disabled={added}
        className="shrink-0 rounded-md bg-indigo-500 px-2.5 py-1 text-white transition hover:bg-indigo-400 disabled:bg-white/10 disabled:text-emerald-200"
      >
        <span className="text-[12px] font-semibold">{added ? 'Added' : `Add ${library.fileName}`}</span>
      </button>
    </div>
  );
}

/** Opens a group's drawer of blocks in the Blocks screen, as clicking it in the sidebar does. */
function openBlockGroup(group: BlockGroupId) {
  const blockly = useBlocklyStore.getState();
  blockly.setSelectedCategoryName(group);
  blockly.setIsFlyoutVisible(true);
}

function BlockGroupButton({ group }: { group: BlockGroupId }) {
  const label = GUIDED_TOOLBOX_GROUPS.find((candidate) => candidate.id === group)?.label ?? group;
  const { icon, color } = getGuidedCategoryChrome(group);
  return (
    <button
      type="button"
      onClick={() => openBlockGroup(group)}
      title={`Open the ${label} blocks`}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 align-middle text-white transition hover:brightness-110"
      style={{ backgroundColor: color }}
    >
      <span className="[&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>
      <span className="text-[12px] font-semibold">{label}</span>
    </button>
  );
}

/**
 * The blocks to add, one numbered instruction each: which block, which group it is in (a button
 * that opens that group), where it goes and what to change on it.
 */
function BuildSteps({ build }: { build: BlockInstruction[] }) {
  return (
    <ol className="mt-3 space-y-2.5" aria-label="Blocks to add, in order">
      {build.map((instruction, index) => (
        <li key={`${instruction.type}-${index}`} className="flex gap-2.5">
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-500/30 text-[11px] font-bold text-indigo-100">
            {index + 1}
          </span>
          <div className="min-w-0 space-y-1 text-[13px] leading-5 text-slate-200">
            <p>
              {instruction.group ? (
                <>
                  Open <BlockGroupButton group={instruction.group} /> and find{' '}
                </>
              ) : (
                'In your blocks, find '
              )}
              <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[12px] text-white">{instruction.block}</span>
            </p>
            {/* A pointer shows once per step: the second "wait" block is in the same place as the first. */}
            {instruction.find && !build.slice(0, index).some((earlier) => earlier.find === instruction.find) ? (
              <p className="text-slate-400">{instruction.find}</p>
            ) : null}
            <p>{instruction.place}</p>
            {instruction.set ? <p className="text-amber-100">{instruction.set}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

const PICTURE_SCALE = 0.62;
const PICTURE_PADDING = 10;
/** Space between "on start" and "forever" in the picture, in workspace units. */
const PICTURE_GAP = 28;

/**
 * Stacks the top blocks in one column (Blockly's cleanUp overlaps them in a read-only workspace),
 * fits the box to them and puts them in its top-left corner.
 */
function layOutPicture(workspace: Blockly.WorkspaceSvg, host: HTMLDivElement) {
  let y = 0;
  for (const block of workspace.getTopBlocks(true)) {
    const position = block.getRelativeToSurfaceXY();
    block.moveBy(-position.x, y - position.y);
    y += block.getHeightWidth().height + PICTURE_GAP;
  }
  const box = workspace.getBlocksBoundingBox();
  // svgResize measures the box straight away, so its new height must not be eased in by a
  // transition. (A workspace that can't scroll also pushes blocks back inside its old height.)
  host.style.setProperty('transition', 'none', 'important');
  host.style.height = `${Math.ceil((box.bottom - box.top) * workspace.scale) + PICTURE_PADDING * 2}px`;
  Blockly.svgResize(workspace);
  workspace.translate(PICTURE_PADDING - box.left * workspace.scale, PICTURE_PADDING - box.top * workspace.scale);
}

/**
 * Draws blocks (Blockly XML) as a small read-only picture, the way they look in the Blocks screen,
 * so the learner can compare it with their own.
 */
function BlockPicture({ xml }: { xml: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const { theme } = useTheme();

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    defineCustomBlocks();
    // A second workspace would otherwise become the one Blockly's keyboard shortcuts act on.
    const mainWorkspace = Blockly.common.getMainWorkspace();
    const workspace = Blockly.inject(host, {
      readOnly: true,
      renderer: 'zelos',
      theme: getBlocklyTheme(theme),
      media: '/blockly/media/',
      sounds: false,
      trashcan: false,
      zoom: { startScale: PICTURE_SCALE },
      move: { scrollbars: false, drag: false, wheel: false },
    });
    if (mainWorkspace) Blockly.common.setMainWorkspace(mainWorkspace);

    let cancelled = false;
    try {
      Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(xml), workspace);
    } catch (error) {
      console.warn('Lesson picture could not be drawn.', error);
    }
    void Blockly.renderManagement.finishQueuedRenders().then(() => {
      if (!cancelled) layOutPicture(workspace, host);
    });

    return () => {
      cancelled = true;
      workspace.dispose();
    };
  }, [xml, theme]);

  // The height is set by layOutPicture once the blocks are drawn.
  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="pointer-events-none mt-1.5 h-24 w-full overflow-hidden rounded-lg border border-white/10"
    />
  );
}

function StepView({ step, context }: { step: LessonStep; context: LessonCheckContext }) {
  const [showHint, setShowHint] = useState(false);
  // Learners following numbered block steps see the C++ only when they ask for it.
  const [showCpp, setShowCpp] = useState(!step.build);

  return (
    <div>
      <p className="text-[14px] leading-6 text-slate-100">{step.body}</p>

      {step.build?.length ? <BuildSteps build={step.build} /> : null}

      {step.picture ? (
        <div className="mt-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">Your blocks should look like this</p>
          <BlockPicture xml={step.picture} />
        </div>
      ) : null}

      {step.expect ? (
        <p className="mt-3 flex gap-2 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] px-3 py-2 text-[13px] leading-5 text-emerald-100">
          <Play size={14} className="mt-0.5 shrink-0 text-emerald-300" aria-hidden="true" />
          <span>
            <span className="font-semibold">When you run it: </span>
            {step.expect}
          </span>
        </p>
      ) : null}

      {!step.build?.length && step.blocks?.length ? (
        <div className="mt-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">Blocks</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {step.blocks.map((block, index) => (
              <li key={`${block}-${index}`} className="rounded-md bg-indigo-500/25 px-2 py-1 font-mono text-[12px] text-indigo-100">
                {block}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {step.cpp ? (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowCpp((current) => !current)}
            className="block text-left text-slate-400 hover:text-slate-200"
            aria-expanded={showCpp}
          >
            <span className="text-[11px] font-semibold uppercase tracking-[0.16em]">
              {showCpp ? 'Hide' : 'Show'} the C++ these blocks make
            </span>
          </button>
          {showCpp ? (
            <pre className="mt-1.5 overflow-x-auto rounded-lg border border-white/10 bg-black/40 px-3 py-2 font-mono text-[12px] leading-5 text-emerald-200">
              {step.cpp}
            </pre>
          ) : null}
        </div>
      ) : null}

      {step.library ? <LibraryToAdd id={step.library} fileNames={context.fileNames ?? []} /> : null}

      {step.python ? <CodeToCopy code={step.python} currentCode={context.code} /> : null}

      <StepChecklist step={step} context={context} />

      {step.hint ? (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowHint((current) => !current)}
            className="inline-flex items-center gap-1.5 text-amber-300 hover:text-amber-200"
            aria-expanded={showHint}
          >
            <Lightbulb size={14} />
            <span className="text-[12px] font-semibold">{showHint ? 'Hide hint' : 'Need a hint?'}</span>
          </button>
          {showHint ? <p className="mt-1.5 text-[13px] leading-5 text-slate-300">{step.hint}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Step-by-step guide for the lesson opened from Courses. Floats over the workspace; it reads the
 * circuit, the code made from the blocks and the simulation to tick steps off as they are done.
 */
export default function LessonPanel() {
  const active = useLessonStore((state) => state.active);
  const minimized = useLessonStore((state) => state.minimized);
  const goTo = useLessonStore((state) => state.goTo);
  const endLesson = useLessonStore((state) => state.endLesson);
  const setMinimized = useLessonStore((state) => state.setMinimized);
  const completeActivity = useLessonStore((state) => state.completeActivity);
  const completedActivities = useLessonStore((state) => state.completedActivities);
  const panelOffset = useLessonStore((state) => state.panelOffset);
  const setPanelOffset = useLessonStore((state) => state.setPanelOffset);
  const panelRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; right: number; bottom: number } | null>(null);
  const learningLevel = useBlocklyStore((state) => state.toolboxLearningLevel);
  const setLearningLevel = useBlocklyStore((state) => state.setToolboxLearningLevel);

  const lesson = getLesson(active?.slug);
  const activityIndex = Math.min(active?.activityIndex ?? 0, (lesson?.activities.length ?? 1) - 1);
  const activity = lesson?.activities[activityIndex] ?? null;
  const stepIndex = active?.stepIndex ?? -1;
  const step = activity && stepIndex >= 0 ? activity.steps[stepIndex] ?? null : null;
  const isSummary = Boolean(activity && stepIndex >= activity.steps.length);

  const stepKey = `${active?.slug}:${activityIndex}:${stepIndex}`;
  const baseContext = useLessonCheckContext();
  const observations = useSimulationObservations(stepKey, baseContext.componentTypes);
  const context: LessonCheckContext = { ...baseContext, observations };

  // Open the block categories this activity needs (never hide ones the learner already has).
  useEffect(() => {
    const needed = activity?.learningLevel;
    if (needed && LEVEL_ORDER.indexOf(needed) > LEVEL_ORDER.indexOf(learningLevel)) {
      setLearningLevel(needed);
    }
  }, [activity?.learningLevel, learningLevel, setLearningLevel]);

  useEffect(() => {
    if (activity && isSummary) {
      completeActivity(activity.id);
    }
  }, [activity, completeActivity, isSummary]);

  if (!active || !lesson || !activity) {
    return null;
  }

  const stepCount = activity.steps.length;
  const results = step ? evaluateCheck(step.check, context) : [];
  const stepPassed = results.length > 0 && results.every((result) => result.passed);
  const isLastActivity = activityIndex >= lesson.activities.length - 1;

  // Drag the panel by its header so it can be moved off whatever the learner is working on.
  const onHeaderPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button')) {
      return;
    }
    dragRef.current = { x: event.clientX, y: event.clientY, ...panelOffset };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onHeaderPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragRef.current;
    const panel = panelRef.current;
    const container = panel?.offsetParent as HTMLElement | null;
    if (!start || !panel || !container) {
      return;
    }
    const maxRight = Math.max(0, container.clientWidth - panel.offsetWidth);
    const maxBottom = Math.max(0, container.clientHeight - panel.offsetHeight);
    setPanelOffset({
      right: Math.min(maxRight, Math.max(0, start.right - (event.clientX - start.x))),
      bottom: Math.min(maxBottom, Math.max(0, start.bottom - (event.clientY - start.y))),
    });
  };
  const onHeaderPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const header = (
    <div
      className="flex cursor-grab touch-none select-none items-start gap-2 active:cursor-grabbing"
      onPointerDown={onHeaderPointerDown}
      onPointerMove={onHeaderPointerMove}
      onPointerUp={onHeaderPointerUp}
      onPointerCancel={onHeaderPointerUp}
      title="Drag to move"
    >
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/25 text-indigo-200">
        <BookOpen size={15} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">
          {lesson.title} · {activityIndex + 1} of {lesson.activities.length}
        </p>
        <p className="truncate text-[15px] font-semibold text-white">{activity.title}</p>
      </div>
      <button
        type="button"
        onClick={() => setMinimized(!minimized)}
        className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
        aria-label={minimized ? 'Show lesson' : 'Minimise lesson'}
        title={minimized ? 'Show lesson' : 'Minimise lesson'}
      >
        {minimized ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      <button
        type="button"
        onClick={() => {
          if (window.confirm('Close this lesson? Your circuit and code stay as they are.')) {
            endLesson();
          }
        }}
        className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
        aria-label="Close lesson"
        title="Close lesson"
      >
        <X size={16} />
      </button>
    </div>
  );

  return (
    <aside
      ref={panelRef}
      className="ui-always-dark pointer-events-auto absolute z-[60] flex w-[360px] max-w-[calc(100%-2rem)] flex-col rounded-2xl border border-white/10 bg-[color:var(--ui-popover-bg)]/95 p-4 text-slate-100 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur"
      // Never taller than the space above its bottom edge, so the header stays on screen.
      style={{ right: panelOffset.right, bottom: panelOffset.bottom, maxHeight: `calc(100% - ${panelOffset.bottom + 8}px)` }}
      aria-label="Lesson guide"
      data-testid="lesson-panel"
    >
      {header}

      {minimized ? (
        step ? (
          <p className="mt-2 truncate text-[13px] text-slate-300">
            Step {stepIndex + 1} of {stepCount}: {step.title}
          </p>
        ) : null
      ) : (
        <div className="mt-3 max-h-[min(60vh,520px)] min-h-0 flex-1 overflow-y-auto pr-1">
          {stepIndex < 0 ? (
            <>
              {lesson.activities.length > 1 ? (
                <ActivityList
                  activities={lesson.activities}
                  currentIndex={activityIndex}
                  completedActivities={completedActivities}
                  onOpen={(index) => goTo(index, -1)}
                />
              ) : null}
              <ActivityIntro activity={activity} onStart={() => goTo(activityIndex, 0)} />
            </>
          ) : isSummary ? (
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-[15px] font-semibold text-emerald-300">
                <Check size={18} /> Activity complete
              </p>
              <p className="text-[14px] leading-6 text-slate-100">{activity.observe}</p>
              <p className="text-[13px] leading-5 text-slate-300">{activity.wrapUp}</p>
              <button
                type="button"
                onClick={() => goTo(activityIndex, stepCount - 1)}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-white"
              >
                <ChevronLeft size={14} /> <span className="text-[12px] font-semibold">Back to the last step</span>
              </button>
              {isLastActivity ? (
                <p className="text-[13px] leading-5 text-slate-300">You finished every activity in this lesson.</p>
              ) : (
                <button
                  type="button"
                  onClick={() => goTo(activityIndex + 1, -1)}
                  className="w-full rounded-xl bg-indigo-500 px-4 py-2.5 text-white transition hover:bg-indigo-400"
                >
                  <span className="text-sm font-semibold">Next activity: {lesson.activities[activityIndex + 1].title}</span>
                </button>
              )}
            </div>
          ) : step ? (
            <>
              <div className="mb-2 flex items-center gap-2">
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-200">
                  {KIND_LABELS[step.kind]}
                </span>
                <span className="text-[12px] text-slate-400">
                  Step {stepIndex + 1} of {stepCount}
                </span>
              </div>
              <h3 className="text-[16px] font-semibold text-white">{step.title}</h3>
              <div className="mt-1.5">
                <StepView key={stepKey} step={step} context={context} />
              </div>
              {stepPassed ? (
                <p className="mt-3 rounded-lg bg-emerald-500/15 px-3 py-2 text-[13px] font-semibold text-emerald-200">
                  Well done! Go to the next step.
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      )}

      {!minimized && step ? (
        <div className="mt-3 flex items-center gap-2 border-t border-white/10 pt-3">
          <button
            type="button"
            onClick={() => goTo(activityIndex, stepIndex - 1)}
            className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <ChevronLeft size={16} /> <span className="text-sm font-semibold">Back</span>
          </button>
          <div className="flex flex-1 justify-center gap-1" aria-hidden="true">
            {activity.steps.map((item, index) => (
              <span
                key={item.id}
                className={`h-1.5 w-1.5 rounded-full ${index === stepIndex ? 'bg-indigo-300' : index < stepIndex ? 'bg-emerald-400/70' : 'bg-white/20'}`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => goTo(activityIndex, stepIndex + 1)}
            className={`inline-flex items-center gap-1 rounded-lg px-3 py-2 transition ${
              stepPassed || !step.check ? 'bg-emerald-500 text-white hover:bg-emerald-400' : 'bg-white/10 text-slate-200 hover:bg-white/15'
            }`}
          >
            <span className="text-sm font-semibold">{step.check ? 'Next' : 'Done'}</span> <ChevronRight size={16} />
          </button>
        </div>
      ) : null}
    </aside>
  );
}
