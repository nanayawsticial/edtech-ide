"use client";

import React, { useEffect, useLayoutEffect, useRef, useCallback, useMemo, useState } from 'react';

import * as Blockly from 'blockly';

import { defineCustomBlocks } from '@/lib/blockly/blocks';
import { getBlocklyGridColor, getBlocklyTheme } from '@/lib/blockly/theme';
import { buildSourceCodeFromBlocklyWorkspace } from '@/lib/blockly/codegen';
import { downloadBlob, renderWorkspacePng } from '@/lib/blockly/workspaceImage';
import { getBlockSearchText, matchesSearch } from '@/lib/blockly/blockSearch';
import { registerBlockHelpMenu } from '@/lib/blockly/blockHelp';
import { instrumentForBlockTrace } from '@/lib/blockly/blockTrace';
import { useBlockTraceStore } from '@/stores/blockTraceStore';

import { useBoard, BoardKey } from '@/contexts/BoardContext';
import { useProject } from '@/contexts/ProjectContext';
import { useStudioPreferences } from '@/contexts/StudioPreferencesContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useSplitViewEventBus } from './split-view/SplitViewEventBus';

import {
  buildBlockSearchToolboxXml,
  buildGuidedCategoryToolboxXml,
  getDynamicCategoryName,
  getGuidedToolboxCategories,
  hideNativeToolboxUi,
  isLikelyBlocklyXmlDocument,
  type CircuitAwareWindow,
  type GuidedToolboxCategorySummary,
} from '@/lib/blockly/toolbox';

import { useCircuitStore } from '@/stores/circuitStore';
import { useBlocklyStore } from '@/stores/blocklyStore';

import { isOptionalCircuitBlock } from '@/lib/blockly/circuitAwareness';
import {
  getBlockAncestry,
  getBlockIdAtLine,
  getMappedLines,
  getRangesForAncestry,
  type BlockLineRanges,
} from '@/lib/blockly/codeLineMap';

import {
  BLOCKLY_CODE_PANEL_AUTO_WIDTH,
  BLOCKLY_FLYOUT_FIXED_WIDTH,
  BLOCKLY_FLYOUT_NARROW_SCALE,
  BLOCKLY_FLYOUT_NARROW_WIDTH,
  BLOCKLY_FLYOUT_SCALE,
  BLOCKLY_LAPTOP_WIDTH,
  BLOCKLY_SYNC_DEBOUNCE_MS,
  DISPLAY_BLOCK_TYPES,
  EMPTY_TOOLBOX_XML,
  FALLBACK_START_CATEGORY,
  ROOT_FLOW_BLOCK_TYPES,
  TIMING_BLOCK_TYPES,
  boardLabel,
  clampCodePanelWidth,
  stringArrayEqual,
  toShelfCategory,
  type BlocklyMotionEvent,
  type BoardAwareWindow,
  type StabilizedFlyout,
} from './block-editor/config';
import { CanvasToolbar } from './block-editor/CanvasToolbar';
import { BlockDialog, useBlocklyDialogs } from './block-editor/BlockDialog';
import { CategoryManagerDialog } from './block-editor/CategoryManagerDialog';
import { CategorySidebar } from './block-editor/CategorySidebar';
import { CoachCard } from './block-editor/CoachCard';
import { CodePreviewPanel } from './block-editor/CodePreviewPanel';
import { BlockSideColumn } from './block-editor/BlockSideColumn';
import { getDisplayStarters } from './block-editor/displayStarters';
import { getCoachMilestones, getLearningGuide, type LearningGuideActionId } from './block-editor/learningGuide';

export default function BlockEditor({
  onCodeChange,
  onXmlChange,
  initialXml,
  generatorType,
  onWorkspaceReady,
  selectedCategoryName,
  onSelectCategory,
  sourceCode,
  isCompactLayout = false,
  serialMonitor,
  serialActive = false,
}: {
  /** The Serial Monitor, shown under the code in the right column. */
  serialMonitor?: React.ReactNode;
  /** A board is connected or a simulation is running: the monitor opens, so output is not missed. */
  serialActive?: boolean;

  onCodeChange: (code: string) => void;

  onXmlChange?: (xml: string) => void;

  initialXml?: string;

  generatorType: string;

  onWorkspaceReady?: (workspace: Blockly.WorkspaceSvg | null) => void;

  selectedCategoryName?: string;

  onSelectCategory?: (category: string) => void;

  sourceCode?: string;

  isCompactLayout?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  const workspaceRef = useRef<Blockly.WorkspaceSvg | null>(null);

  const persistedXmlRef = useRef<string | null>(null);

  const { currentBoard } = useBoard();
  const { projectName } = useProject();
  const { theme } = useTheme();
  const eventBus = useSplitViewEventBus();
  const { showAdvancedBlocks, editorFontSize } = useStudioPreferences();
  // The code beside the blocks follows the code size chosen in the text editor (a little smaller).
  const codePreviewFontSize = Math.max(11, editorFontSize - 2);

  const circuitComponents = useCircuitStore((state) => state.components);
  const circuitNets = useCircuitStore((state) => state.nets);
  const codingSnapshot = useCircuitStore((state) => state.codingSnapshot);
  const circuitData = useMemo(() => ({ components: circuitComponents, nets: circuitNets }), [circuitComponents, circuitNets]);

  const showCodePanel = useBlocklyStore((state) => state.showCodePanel);
  const setShowCodePanel = useBlocklyStore((state) => state.setShowCodePanel);
  const codePanelWidth = useBlocklyStore((state) => state.codePanelWidth);
  const setCodePanelWidth = useBlocklyStore((state) => state.setCodePanelWidth);
  const isCodePanelResizing = useBlocklyStore((state) => state.isCodePanelResizing);
  const setIsCodePanelResizing = useBlocklyStore((state) => state.setIsCodePanelResizing);
  const generatedPreviewCode = useBlocklyStore((state) => state.generatedPreviewCode);
  const setGeneratedPreviewCode = useBlocklyStore((state) => state.setGeneratedPreviewCode);
  const previewWarning = useBlocklyStore((state) => state.previewWarning);
  const setPreviewWarning = useBlocklyStore((state) => state.setPreviewWarning);
  const isCategoryManagerOpen = useBlocklyStore((state) => state.isCategoryManagerOpen);
  const setIsCategoryManagerOpen = useBlocklyStore((state) => state.setIsCategoryManagerOpen);
  const hiddenCategoryIds = useBlocklyStore((state) => state.hiddenCategoryIds);
  const setHiddenCategoryIds = useBlocklyStore((state) => state.setHiddenCategoryIds);
  const categoryManagerDraft = useBlocklyStore((state) => state.categoryManagerDraft);
  const setCategoryManagerDraft = useBlocklyStore((state) => state.setCategoryManagerDraft);
  const blockCount = useBlocklyStore((state) => state.blockCount);
  const setBlockCount = useBlocklyStore((state) => state.setBlockCount);
  const categoryQuery = useBlocklyStore((state) => state.categoryQuery);
  const setCategoryQuery = useBlocklyStore((state) => state.setCategoryQuery);
  const isFlyoutVisible = useBlocklyStore((state) => state.isFlyoutVisible);
  const setIsFlyoutVisible = useBlocklyStore((state) => state.setIsFlyoutVisible);
  const toolboxLearningLevel = useBlocklyStore((state) => state.toolboxLearningLevel);
  const setToolboxLearningLevel = useBlocklyStore((state) => state.setToolboxLearningLevel);

  const blocklyDialog = useBlocklyDialogs();
  const [undoState, setUndoState] = useState({ canUndo: false, canRedo: false });
  const [workspaceBlockTypes, setWorkspaceBlockTypes] = useState<string[]>([]);
  // Blocks the learner added: a new program already holds "on start" and "forever", which do not count.
  const [addedBlockCount, setAddedBlockCount] = useState(0);
  // Block <-> code line map for the code preview (see lib/blockly/codeLineMap.ts). The selected
  // block's ancestry is kept so a selected value block can highlight its parent statement's lines.
  const [blockLineRanges, setBlockLineRanges] = useState<BlockLineRanges>({});
  const [selectedBlockAncestry, setSelectedBlockAncestry] = useState<string[]>([]);
  const selectedBlockIdRef = useRef<string | null>(null);
  const [showCategorySidebar, setShowCategorySidebar] = useState(!isCompactLayout);
  const showExtendedBlocks = showAdvancedBlocks || toolboxLearningLevel === 'explore';

  // The editor's own width decides how much it shows at once (see BLOCKLY_LAPTOP_WIDTH).
  const hostRef = useRef<HTMLDivElement>(null);
  const [hostWidth, setHostWidth] = useState(0);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setHostWidth(host.clientWidth);
    const observer = new ResizeObserver(([entry]) => setHostWidth(Math.round(entry.contentRect.width)));
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const isLaptopWidth = hostWidth > 0 && hostWidth < BLOCKLY_LAPTOP_WIDTH;
  const isRail = !isCompactLayout && isLaptopWidth;
  const [isRailOpen, setIsRailOpen] = useState(false);
  const flyoutMetricsRef = useRef({ width: BLOCKLY_FLYOUT_FIXED_WIDTH, scale: BLOCKLY_FLYOUT_SCALE });
  flyoutMetricsRef.current = isLaptopWidth
    ? { width: BLOCKLY_FLYOUT_NARROW_WIDTH, scale: BLOCKLY_FLYOUT_NARROW_SCALE }
    : { width: BLOCKLY_FLYOUT_FIXED_WIDTH, scale: BLOCKLY_FLYOUT_SCALE };

  // "Find a block": the matching blocks from every group the learner can use (null when not searching).
  const blockSearch = useMemo(
    () =>
      categoryQuery.trim()
        ? buildBlockSearchToolboxXml(
            currentBoard,
            categoryQuery,
            circuitData,
            codingSnapshot,
            { learningLevel: toolboxLearningLevel, showAdvancedBlocks: showExtendedBlocks },
            getBlockSearchText,
            matchesSearch
          )
        : null,
    [categoryQuery, circuitData, codingSnapshot, currentBoard, showExtendedBlocks, toolboxLearningLevel]
  );
  const handleCategorySelectRef = useRef<((categoryId: string) => void) | null>(null);

  // The code panel starts closed where it would squeeze the canvas, until the learner opens or
  // closes it themselves (that choice is remembered).
  const hasChosenCodePanel = useBlocklyStore((state) => state.hasChosenCodePanel);
  const effectiveShowCodePanel = hasChosenCodePanel ? showCodePanel : hostWidth >= BLOCKLY_CODE_PANEL_AUTO_WIDTH;
  // The Serial Monitor under the code. It opens by itself when a board connects or a simulation
  // starts (each time it begins, not while it lasts, so closing it is respected).
  const showMonitorPanel = useBlocklyStore((state) => state.showMonitorPanel);
  const setShowMonitorPanel = useBlocklyStore((state) => state.setShowMonitorPanel);
  const monitorSplit = useBlocklyStore((state) => state.monitorSplit);
  const setMonitorSplit = useBlocklyStore((state) => state.setMonitorSplit);
  const isMonitorOpen = Boolean(serialMonitor) && showMonitorPanel;
  const wasSerialActiveRef = useRef(serialActive);
  useEffect(() => {
    if (serialActive && !wasSerialActiveRef.current) setShowMonitorPanel(true);
    wasSerialActiveRef.current = serialActive;
  }, [serialActive, setShowMonitorPanel]);

  const toggleCodePanel = useCallback(
    (next?: boolean) => setShowCodePanel(next ?? !effectiveShowCodePanel),
    [effectiveShowCodePanel, setShowCodePanel]
  );

  useEffect(() => {
    setShowCategorySidebar(!isCompactLayout);
  }, [isCompactLayout]);

  const prevBoardRef = useRef<BoardKey | null>(null);
  const prevThemeRef = useRef(theme);

  const codePanelResizeStateRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const blocklyTheme = useMemo(() => getBlocklyTheme(theme), [theme]);
  const blocklyGridColor = useMemo(() => getBlocklyGridColor(theme), [theme]);

  const onCodeChangeRef = useRef(onCodeChange);

  const onXmlChangeRef = useRef(onXmlChange);

  const onWorkspaceReadyRef = useRef(onWorkspaceReady);

  const generatorTypeRef = useRef(generatorType);

  const initialXmlRef = useRef(initialXml || '');

  const selectedCategoryNameRef = useRef(selectedCategoryName || 'start');

  const lastSyncedXmlRef = useRef<string | null>(null);

  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const sourceCodeRef = useRef(sourceCode || '');
  const currentBoardRef = useRef(currentBoard);
  const isFlyoutVisibleRef = useRef(false);
  const lastCircuitUpdateSignatureRef = useRef('');

  useEffect(() => {
    if (!isCodePanelResizing) {
      return;
    }

    const handlePointerMove = (event: PointerEvent) => {
      const resizeState = codePanelResizeStateRef.current;
      if (!resizeState) {
        return;
      }

      const deltaX = resizeState.startX - event.clientX;
      setCodePanelWidth(clampCodePanelWidth(resizeState.startWidth + deltaX));
    };

    const stopResizing = () => {
      codePanelResizeStateRef.current = null;
      setIsCodePanelResizing(false);
    };

    const previousUserSelect = document.body.style.userSelect;
    const previousCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopResizing);
    window.addEventListener('pointercancel', stopResizing);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopResizing);
      window.removeEventListener('pointercancel', stopResizing);
      document.body.style.userSelect = previousUserSelect;
      document.body.style.cursor = previousCursor;
    };
  }, [codePanelWidth, isCodePanelResizing]);

  useEffect(() => {
    (window as BoardAwareWindow).SELECTED_BOARD = currentBoard;
  }, [currentBoard]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const awareWindow = window as CircuitAwareWindow;

    awareWindow.__CIRCUIT_DATA = circuitData;

    awareWindow.__CIRCUIT_CODING_SNAPSHOT = codingSnapshot;
  }, [circuitData, codingSnapshot]);

  useEffect(() => {
    onCodeChangeRef.current = onCodeChange;

    onXmlChangeRef.current = onXmlChange;

    onWorkspaceReadyRef.current = onWorkspaceReady;

    generatorTypeRef.current = generatorType;
  }, [onCodeChange, onXmlChange, onWorkspaceReady, generatorType]);

  useEffect(() => {
    initialXmlRef.current = initialXml || '';
  }, [initialXml]);

  useEffect(() => {
    sourceCodeRef.current = sourceCode || '';
    if (workspaceRef.current) return;
    setGeneratedPreviewCode(sourceCode || '');
  }, [sourceCode]);

  useEffect(() => {
    currentBoardRef.current = currentBoard;
  }, [currentBoard]);

  useEffect(() => {
    isFlyoutVisibleRef.current = isFlyoutVisible;
  }, [isFlyoutVisible]);

  useEffect(() => {
    selectedCategoryNameRef.current = selectedCategoryName || 'start';
  }, [selectedCategoryName]);

  const syncBlockCount = useCallback(() => {
    if (!workspaceRef.current) {
      setBlockCount(0);
      setAddedBlockCount(0);
      setWorkspaceBlockTypes((current) => (current.length === 0 ? current : []));
      return;
    }

    const blocks = workspaceRef.current
      .getAllBlocks(false)
      .filter((block) => !block.isShadow());
    const count = blocks.length;
    const nextTypes = Array.from(new Set(blocks.map((block) => block.type))).sort();

    setBlockCount(count);
    setAddedBlockCount(blocks.filter((block) => !ROOT_FLOW_BLOCK_TYPES.has(block.type)).length);
    setWorkspaceBlockTypes((current) => (stringArrayEqual(current, nextTypes) ? current : nextTypes));
  }, [setBlockCount]);

  const syncUndoState = useCallback(() => {
    const workspace = workspaceRef.current;
    const next = {
      canUndo: Boolean(workspace && workspace.getUndoStack().length > 0),
      canRedo: Boolean(workspace && workspace.getRedoStack().length > 0),
    };
    setUndoState((current) => (current.canUndo === next.canUndo && current.canRedo === next.canRedo ? current : next));
  }, []);

  /**
   * Loading a program (or the starter blocks) is not something to undo. Blockly records events a
   * moment after they happen, so the history is cleared just after that.
   */
  const clearUndoAfterLoad = useCallback(() => {
    window.setTimeout(() => {
      workspaceRef.current?.clearUndo();
      syncUndoState();
    }, 0);
  }, [syncUndoState]);

  const serializeWorkspace = useCallback(() => {
    if (!workspaceRef.current) return '';

    const xml = Blockly.Xml.workspaceToDom(workspaceRef.current);

    return Blockly.utils.xml.domToText(xml);
  }, []);

  const emitBlocklyChanged = useCallback(
    (force = false) => {
      const xmlText = serializeWorkspace();

      if (!force && lastSyncedXmlRef.current === xmlText) {
        return;
      }

      lastSyncedXmlRef.current = xmlText;
      persistedXmlRef.current = xmlText;
      eventBus.emit('BLOCKLY_CHANGED', { xml: xmlText });
    },
    [eventBus, serializeWorkspace]
  );

  // An empty program starts with "on start" and "forever", the blocks the lessons teach. (Older
  // projects may still hold the combined "setup / loop" block; it keeps working.)
  const createDefaultSetupBlock = useCallback(() => {
    if (!workspaceRef.current) return;

    const onStart = workspaceRef.current.newBlock('arduino_on_start');
    onStart.initSvg();
    onStart.render();
    onStart.moveBy(56, 56);

    const forever = workspaceRef.current.newBlock('arduino_forever');
    forever.initSvg();
    forever.render();
    forever.moveBy(56, 196);

    syncBlockCount();
  }, [syncBlockCount]);

  const loadXmlIntoWorkspace = useCallback(
    (xmlText: string | null | undefined) => {
      if (!workspaceRef.current) return;

      const candidate = typeof xmlText === 'string' ? xmlText.trim() : '';

      workspaceRef.current.clear();

      if (!candidate || !isLikelyBlocklyXmlDocument(candidate)) {
        createDefaultSetupBlock();

        return;
      }

      try {
        const xml = Blockly.utils.xml.textToDom(candidate);

        Blockly.Xml.domToWorkspace(xml, workspaceRef.current);

        const hasUserBlocks = workspaceRef.current
          .getAllBlocks(false)
          .some((block) => !block.isShadow());

        if (!hasUserBlocks) {
          createDefaultSetupBlock();
        }
      } catch (e) {
        console.error('Failed to load workspace XML', e);

        workspaceRef.current.clear();

        createDefaultSetupBlock();
      }

      syncBlockCount();
      clearUndoAfterLoad();
    },
    [clearUndoAfterLoad, createDefaultSetupBlock, syncBlockCount]
  );

  const stabilizeFlyoutViewport = useCallback((flyout: Blockly.IFlyout) => {
  const flyoutApi = flyout as StabilizedFlyout;

  const { width: flyoutWidth, scale: flyoutScale } = flyoutMetricsRef.current;
  if (!flyoutApi.__edtechFixedScale) {
    flyoutApi.getFlyoutScale = () => flyoutMetricsRef.current.scale;
    flyoutApi.__edtechFixedScale = true;
  }

  const flyoutWorkspace = flyout.getWorkspace();
  if (!flyoutWorkspace) return;

  flyoutWorkspace.setScale(flyoutScale);
  flyout.reflow?.();

  const widthChanged = Math.abs((flyoutApi.width_ ?? flyoutWidth) - flyoutWidth) > 0.001;
  flyoutApi.width_ = flyoutWidth;
  flyoutApi.position?.();

  const flyoutRoot = flyoutApi.svgGroup_;
  if (flyoutRoot) {
    flyoutRoot.setAttribute('width', String(flyoutWidth));
    flyoutRoot.style.overflow = 'hidden';
  }

  const targetWorkspace = (flyoutApi.getTargetWorkspace?.() ?? workspaceRef.current) as (Blockly.WorkspaceSvg & {
    resizeContents?: () => void;
    recordDragTargets?: () => void;
    translate?: (x: number, y: number) => void;
    scrollX: number;
    scrollY: number;
  }) | null;

  if (targetWorkspace && widthChanged) {
    targetWorkspace.translate?.(targetWorkspace.scrollX + flyoutWidth, targetWorkspace.scrollY);
  }

  targetWorkspace?.resizeContents?.();
  targetWorkspace?.recordDragTargets?.();
}, []);

const showCategoryFlyout = useCallback(
  (board: BoardKey, categoryName: string | null | undefined) => {
    if (!workspaceRef.current) return;

    hideNativeToolboxUi(workspaceRef.current);

    const flyout = workspaceRef.current.getFlyout();
    if (!flyout) return;

    const flyoutApi = flyout as StabilizedFlyout;
    stabilizeFlyoutViewport(flyout);

    const nextCategory = (categoryName || '').trim();
    let flyoutXmlText = nextCategory
      ? buildGuidedCategoryToolboxXml(board, nextCategory, circuitData, codingSnapshot, {
          learningLevel: toolboxLearningLevel,
          showAdvancedBlocks: showExtendedBlocks,
        })
      : EMPTY_TOOLBOX_XML;

    // While searching, the drawer holds the matching blocks from every group instead.
    if (blockSearch) {
      const workspace = workspaceRef.current;
      for (const groupId of blockSearch.dynamicGroupIds) {
        workspace.registerButtonCallback(`open-group-${groupId}`, () => handleCategorySelectRef.current?.(groupId));
      }
      const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      const quoted = escape(categoryQuery.trim());
      if (blockSearch.count > 0 || blockSearch.dynamicGroupIds.length > 0) {
        flyoutXmlText = blockSearch.xml;
      } else {
        const hint = blockSearch.countAtAllLevels > 0
          ? `<label text="${blockSearch.countAtAllLevels} more at the Explore level."></label>`
          : '<label text="Try another word, such as wait, light or sound."></label>';
        flyoutXmlText = `<xml xmlns="https://developers.google.com/blockly/xml"><label text="No blocks match &quot;${quoted}&quot;."></label>${hint}</xml>`;
      }
    }

    flyoutApi.setAutoClose?.(false);
    flyoutApi.setContainerVisible?.(true);
    flyoutApi.setVisible?.(true);

    // Variables and Functions are filled by Blockly itself ("Create variable…", one block per
    // variable or function made so far).
    const dynamicCategory = getDynamicCategoryName(flyoutXmlText);
    if (dynamicCategory) {
      flyout.show(dynamicCategory);
    } else {
      const flyoutXml = Blockly.utils.xml.textToDom(flyoutXmlText);
      flyout.show(Array.from(flyoutXml.childNodes) as unknown as Blockly.utils.toolbox.FlyoutItemInfoArray);
    }
    stabilizeFlyoutViewport(flyout);
  },
  [blockSearch, categoryQuery, circuitData, codingSnapshot, showExtendedBlocks, stabilizeFlyoutViewport, toolboxLearningLevel]
);

const showCategoryFlyoutRef = useRef(showCategoryFlyout);
showCategoryFlyoutRef.current = showCategoryFlyout;

const hideCategoryFlyout = useCallback(() => {
    const flyout = workspaceRef.current?.getFlyout();

    if (!flyout) return;

    const flyoutApi = flyout as Blockly.IFlyout & {
      setVisible?: (visible: boolean) => void;
      setContainerVisible?: (visible: boolean) => void;
    };

    flyout.hide();
    flyoutApi.setVisible?.(false);
    flyoutApi.setContainerVisible?.(false);
  }, []);

  const syncFlyoutScale = useCallback(() => {
  const flyout = workspaceRef.current?.getFlyout();
  if (!flyout) return;

  stabilizeFlyoutViewport(flyout);
}, [stabilizeFlyoutViewport]);

  // Re-read the selected block's parents; they change when blocks are moved, so this also runs
  // after every regeneration.
  const refreshSelectedBlockAncestry = useCallback(() => {
    const blockId = selectedBlockIdRef.current;
    const block = blockId ? workspaceRef.current?.getBlockById(blockId) ?? null : null;
    const ancestry = getBlockAncestry(block);
    setSelectedBlockAncestry((current) => (stringArrayEqual(current, ancestry) ? current : ancestry));
  }, []);

const handleGenerate = useCallback((force = false) => {
    if (!workspaceRef.current) return;

    try {
      const result = buildSourceCodeFromBlocklyWorkspace(workspaceRef.current, generatorTypeRef.current);
      const warning = result.looseTopLevelBlockCount > 0
        ? `Preview auto-routed ${result.looseTopLevelBlockCount} loose ${result.looseTopLevelBlockCount === 1 ? 'block' : 'blocks'} into setup()/loop(). Snap them into the root flow for exact behavior.`
        : null;

      setGeneratedPreviewCode((prev) => (prev === result.code ? prev : result.code));
      setPreviewWarning((prev) => (prev === warning ? prev : warning));
      setBlockLineRanges(result.blockLineRanges);
      // For the Uno simulator: the same program with block numbers, so the running block lights up.
      if (generatorTypeRef.current === 'arduino') {
        const traced = instrumentForBlockTrace(result.code, result.blockLineRanges);
        useBlockTraceStore.getState().setProgram(result.code, traced.code, traced.blockIds);
      } else {
        useBlockTraceStore.getState().clearProgram();
      }
      refreshSelectedBlockAncestry();

      if (force || sourceCodeRef.current !== result.code) {
        eventBus.emit('CODE_GENERATED', { code: result.code, warning });
      }
    } catch (e) {
      console.error('Code generation error:', e);
    }
  }, [eventBus, refreshSelectedBlockAncestry]);

  const flushBlocklySync = useCallback(
    (force = false) => {
      emitBlocklyChanged(force);
      handleGenerate(force);
    },
    [emitBlocklyChanged, handleGenerate]
  );

  // The Variables and Functions drawers list what has been made so far, so they are rebuilt when a
  // variable or function is added, renamed or removed.
  const refreshDynamicFlyout = useCallback(() => {
    const category = selectedCategoryNameRef.current;
    if (!isFlyoutVisibleRef.current || (category !== 'variables' && category !== 'functions')) return;
    showCategoryFlyoutRef.current?.(currentBoardRef.current, category);
  }, []);

  const onWorkspaceChange = useCallback(
    (e: Blockly.Events.Abstract) => {
      // Zooming the canvas would rescale the drawer, so it is set back. Moving the view does not
      // touch the drawer: re-laying it out on every move made dragging the canvas lag (a few
      // dozen blocks in the drawer cost a frame each time).
      if (e.type === Blockly.Events.VIEWPORT_CHANGE) {
        const viewport = e as Blockly.Events.ViewportChange;
        if (viewport.oldScale === undefined || viewport.scale !== viewport.oldScale) {
          syncFlyoutScale();
        }
      }

      if (e.type === Blockly.Events.VAR_CREATE || e.type === Blockly.Events.VAR_RENAME || e.type === Blockly.Events.VAR_DELETE) {
        refreshDynamicFlyout();
      }

      if (e.type === Blockly.Events.SELECTED) {
        selectedBlockIdRef.current = (e as Blockly.Events.Selected).newElementId ?? null;
        refreshSelectedBlockAncestry();
      }

      if (e.isUiEvent || e.type === Blockly.Events.FINISHED_LOADING) return;

      syncUndoState();

      if (e.type === Blockly.Events.BLOCK_DRAG || e.type === Blockly.Events.BLOCK_MOVE) {
        const motionEvent = e as BlocklyMotionEvent;

        if (motionEvent.isStart || motionEvent.isMoveInProgress) return;
      }

      syncBlockCount();

      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }

      debounceTimerRef.current = setTimeout(() => {
        flushBlocklySync();
        // A new or renamed function adds its "call" block to the Functions drawer.
        if (selectedCategoryNameRef.current === 'functions') refreshDynamicFlyout();
        debounceTimerRef.current = null;
      }, BLOCKLY_SYNC_DEBOUNCE_MS);
    },
    [flushBlocklySync, refreshDynamicFlyout, refreshSelectedBlockAncestry, syncBlockCount, syncFlyoutScale, syncUndoState]
  );

  const initializeWorkspace = useCallback(
    (board: BoardKey) => {
      if (!containerRef.current) return;

      workspaceRef.current = Blockly.inject(containerRef.current, {
        toolbox: EMPTY_TOOLBOX_XML,
        media: '/blockly/media/',
        theme: blocklyTheme,
        renderer: 'zelos',
        trashcan: true,
        // Right-click a block → Add Comment; comments also appear in the generated code.
        comments: true,
        move: { scrollbars: true, drag: true, wheel: true },
        zoom: { controls: true, wheel: true, startScale: 1, maxScale: 2.4, minScale: 0.42, scaleSpeed: 1.12 },
        grid: {
          spacing: 28,
          length: 0,
          colour: blocklyGridColor,
          snap: true,
        },
      });

      workspaceRef.current.addChangeListener(onWorkspaceChange);

      requestAnimationFrame(() => {
        if (workspaceRef.current) {
          hideNativeToolboxUi(workspaceRef.current);

          if (isFlyoutVisible) {
            showCategoryFlyout(board, selectedCategoryNameRef.current);

            syncFlyoutScale();
          } else {
            hideCategoryFlyout();
          }

          Blockly.svgResize(workspaceRef.current);

          workspaceRef.current.scrollCenter();
        }
      });

      if (onWorkspaceReadyRef.current) {
        onWorkspaceReadyRef.current(workspaceRef.current);
      }

      Blockly.svgResize(workspaceRef.current);

      const xmlToRestore = persistedXmlRef.current || initialXmlRef.current;

      loadXmlIntoWorkspace(xmlToRestore);

      flushBlocklySync(true);

      const snapshot = serializeWorkspace();

      persistedXmlRef.current = snapshot;

      lastSyncedXmlRef.current = snapshot;

      syncBlockCount();
    },
    [blocklyGridColor, blocklyTheme, flushBlocklySync, hideCategoryFlyout, isFlyoutVisible, loadXmlIntoWorkspace, onWorkspaceChange, serializeWorkspace, showCategoryFlyout, syncBlockCount, syncFlyoutScale]
  );

  useEffect(() => {
    defineCustomBlocks();
    registerBlockHelpMenu();

    return () => {
      if (workspaceRef.current) {
        if (onWorkspaceReadyRef.current) {
          onWorkspaceReadyRef.current(null);
        }

        workspaceRef.current.dispose();

        workspaceRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;

    const boardChanged = prevBoardRef.current !== currentBoard;
    const themeChanged = prevThemeRef.current !== theme;

    if (!workspaceRef.current || boardChanged || themeChanged) {
      if (workspaceRef.current) {
        persistedXmlRef.current = serializeWorkspace();
        if (onWorkspaceReadyRef.current) {
          onWorkspaceReadyRef.current(null);
        }
        workspaceRef.current.dispose();
        workspaceRef.current = null;
      }

      initializeWorkspace(currentBoard);
      prevBoardRef.current = currentBoard;
      prevThemeRef.current = theme;
    }
  }, [currentBoard, initializeWorkspace, serializeWorkspace, theme]);

  useEffect(() => {
    return eventBus.subscribe('CIRCUIT_UPDATED', ({ signature }) => {
      if (!workspaceRef.current || signature === lastCircuitUpdateSignatureRef.current) {
        return;
      }

      lastCircuitUpdateSignatureRef.current = signature;
      hideNativeToolboxUi(workspaceRef.current);

      if (isFlyoutVisibleRef.current) {
        showCategoryFlyout(currentBoardRef.current, selectedCategoryNameRef.current);
        syncFlyoutScale();
      } else {
        hideCategoryFlyout();
      }

      Blockly.svgResize(workspaceRef.current);
      flushBlocklySync(true);
      syncBlockCount();
    });
  }, [eventBus, flushBlocklySync, hideCategoryFlyout, showCategoryFlyout, syncBlockCount, syncFlyoutScale]);

  useEffect(() => {
    if (!workspaceRef.current) return;

    const incomingXml = (initialXml || '').trim();

    const currentXml = serializeWorkspace().trim();

    if (incomingXml === lastSyncedXmlRef.current) return;

    if (incomingXml === currentXml) return;

    if (incomingXml.length === 0 && currentXml.length === 0) return;

    persistedXmlRef.current = initialXml || '';

    loadXmlIntoWorkspace(initialXml);

    flushBlocklySync(true);

    const snapshot = serializeWorkspace();

    persistedXmlRef.current = snapshot;

    lastSyncedXmlRef.current = snapshot;

    syncBlockCount();
  }, [flushBlocklySync, initialXml, loadXmlIntoWorkspace, serializeWorkspace, syncBlockCount]);

  useEffect(() => {
    if (!workspaceRef.current) return;

    hideNativeToolboxUi(workspaceRef.current);

    if (isFlyoutVisible) {
      showCategoryFlyout(currentBoard, selectedCategoryNameRef.current);

      syncFlyoutScale();
    } else {
      hideCategoryFlyout();
    }

    Blockly.svgResize(workspaceRef.current);
  }, [currentBoard, hideCategoryFlyout, isFlyoutVisible, selectedCategoryName, showCategoryFlyout, syncFlyoutScale]);

  useEffect(() => {
    if (!containerRef.current) return;

    const resizeObserver = new ResizeObserver(() => {
      if (workspaceRef.current) {
        Blockly.svgResize(workspaceRef.current);
      }
    });

    resizeObserver.observe(containerRef.current);
    return () => resizeObserver.disconnect();
  }, []);

  // During an Uno simulation, light up the block that is running (lib/blockly/blockTrace.ts).
  const runningBlockId = useBlockTraceStore((state) => state.runningBlockId);
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const block = runningBlockId ? workspace.getBlockById(runningBlockId) : null;
    workspace.highlightBlock(block ? block.id : null);
  }, [runningBlockId]);

  // The drawer is narrower at laptop widths: lay it out again when that changes.
  useEffect(() => {
    if (!workspaceRef.current) return;
    syncFlyoutScale();
    Blockly.svgResize(workspaceRef.current);
  }, [isLaptopWidth, syncFlyoutScale]);

  // Ctrl + / Ctrl − / Ctrl 0 scale the whole app (lib/appZoom.ts). The blocks zoom with the canvas
  // + / − buttons, a pinch on a touchpad, or Ctrl + mouse wheel over the canvas.

  const handleCodePanelResizeStart = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();

    codePanelResizeStateRef.current = {
      startX: event.clientX,
      startWidth: codePanelWidth,
    };
    setIsCodePanelResizing(true);
  }, [codePanelWidth]);

  const handleFitWorkspace = useCallback(() => {
    workspaceRef.current?.zoomToFit();

    requestAnimationFrame(() => {
      syncFlyoutScale();
    });
  }, [syncFlyoutScale]);

  const handleCenterWorkspace = useCallback(() => {
    workspaceRef.current?.scrollCenter();
  }, []);

  const handleCleanWorkspace = useCallback(() => {
    workspaceRef.current?.cleanUp();
  }, []);

  const handleSavePicture = useCallback(async () => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const background = getComputedStyle(containerRef.current ?? document.body).getPropertyValue('--blockly-canvas-to').trim() || '#1b1430';
    try {
      const png = await renderWorkspacePng(workspace, background);
      if (!png) return;
      const name = (projectName || 'blocks').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'blocks';
      downloadBlob(png, `${name}.png`);
    } catch (error) {
      Blockly.dialog.alert(error instanceof Error ? error.message : 'The blocks could not be saved as a picture.');
    }
  }, [projectName]);

  const handleUndo = useCallback(() => workspaceRef.current?.undo(false), []);
  const handleRedo = useCallback(() => workspaceRef.current?.undo(true), []);

  /** Back to an empty program ("on start" and "forever"), as one step Undo can reverse. */
  const handleClearAll = useCallback(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const count = workspace.getAllBlocks(false).filter((block) => !block.isShadow() && !ROOT_FLOW_BLOCK_TYPES.has(block.type)).length;
    if (count === 0) return;
    Blockly.dialog.confirm(`Remove all ${count} ${count === 1 ? 'block' : 'blocks'}? Undo brings them back.`, (confirmed) => {
      if (!confirmed || !workspaceRef.current) return;
      Blockly.Events.setGroup(true);
      try {
        workspaceRef.current.getTopBlocks(false).forEach((block) => block.dispose(false));
        createDefaultSetupBlock();
      } finally {
        Blockly.Events.setGroup(false);
      }
    });
  }, [createDefaultSetupBlock]);

  const handleCategorySelect = useCallback(
    (categoryId: string) => {
      selectedCategoryNameRef.current = categoryId;
      // Picking a group ends a search, so the drawer shows that group.
      setCategoryQuery('');

      onSelectCategory?.(categoryId);

      setIsFlyoutVisible(true);

      if (isCompactLayout) {
        setShowCategorySidebar(false);
      }
      setIsRailOpen(false);

      if (!workspaceRef.current) {
        return;
      }

      hideNativeToolboxUi(workspaceRef.current);

      showCategoryFlyout(currentBoard, categoryId);

      syncFlyoutScale();

      Blockly.svgResize(workspaceRef.current);
    },
    [currentBoard, isCompactLayout, onSelectCategory, setCategoryQuery, showCategoryFlyout, syncFlyoutScale]
  );
  handleCategorySelectRef.current = handleCategorySelect;

  /** Typing a search opens the drawer with the matching blocks. */
  const handleSearchChange = useCallback(
    (query: string) => {
      setCategoryQuery(query);
      if (query.trim()) setIsFlyoutVisible(true);
    },
    [setCategoryQuery, setIsFlyoutVisible]
  );

    const handleStageClickCapture = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;

      if (!isFlyoutVisible || !target) return;

      if (target.closest('[data-coach-card]')) {
        return;
      }

      if (target.closest('.blocklyFlyout') || target.closest('.blocklyFlyoutBackground')) {
        return;
      }

      setIsFlyoutVisible(false);

      hideCategoryFlyout();
    },
    [hideCategoryFlyout, isFlyoutVisible]
  );

  // The block list keeps growing for a moment after it opens, as its blocks finish drawing, and
  // Blockly doesn't size the list's scrollbar again afterwards, so it can think every block fits
  // and ignore the mouse wheel. Size the scrollbar just before Blockly handles each wheel turn
  // (this capture handler runs first; resize() does nothing when the size hasn't changed).
  const handleStageWheelCapture = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    const target = event.target as Element | null;
    if (!target?.closest('.blocklyFlyout')) return;
    workspaceRef.current?.getFlyout()?.getWorkspace()?.scrollbar?.resize();
  }, []);

  const workspaceLooksEmpty = addedBlockCount === 0;

  const guidedToolboxCategories = useMemo<GuidedToolboxCategorySummary[]>(
    () =>
      getGuidedToolboxCategories(currentBoard, circuitData, codingSnapshot, {
        learningLevel: toolboxLearningLevel,
        showAdvancedBlocks: showExtendedBlocks,
      }),
    [currentBoard, circuitData, codingSnapshot, showExtendedBlocks, toolboxLearningLevel]
  );

  // Every group with its icon and colour; the Customize dialog lists all of them, the sidebar only the visible ones.
  const shelfCategories = useMemo(() => guidedToolboxCategories.map(toShelfCategory), [guidedToolboxCategories]);

  const hiddenCategoryIdSet = useMemo(() => new Set(hiddenCategoryIds), [hiddenCategoryIds]);
  const availableCategories = useMemo(
    () => shelfCategories.filter((category) => !hiddenCategoryIdSet.has(category.id)),
    [shelfCategories, hiddenCategoryIdSet]
  );

  useEffect(() => {
    if (availableCategories.length === 0) {
      return;
    }

    const hasSelectedCategory = availableCategories.some((category) => category.id === selectedCategoryName);
    if (hasSelectedCategory) {
      return;
    }

    const nextCategory = availableCategories[0].id;
    selectedCategoryNameRef.current = nextCategory;
    onSelectCategory?.(nextCategory);
  }, [availableCategories, onSelectCategory, selectedCategoryName]);

  const activeCategoryName =
    selectedCategoryName && availableCategories.some((category) => category.id === selectedCategoryName)
      ? selectedCategoryName
      : availableCategories[0]?.id || 'start';

  const activeCategory =
    availableCategories.find((category) => category.id === activeCategoryName) ?? availableCategories[0] ?? FALLBACK_START_CATEGORY;

  const filteredCategories = useMemo(() => {
    if (!blockSearch) {
      return availableCategories;
    }

    // While searching, only the groups with matching blocks (or a matching name).
    const matched = new Set(blockSearch.groupIds);
    return availableCategories.filter((category) => matched.has(category.id));
  }, [availableCategories, blockSearch]);

  const availableBlockTypeSet = useMemo(
    () => new Set(codingSnapshot.availableBlockTypes),
    [codingSnapshot.availableBlockTypes]
  );

  const orphanedCircuitBlockTypes = useMemo(
    () => workspaceBlockTypes.filter((blockType) => isOptionalCircuitBlock(blockType) && !availableBlockTypeSet.has(blockType)),
    [availableBlockTypeSet, workspaceBlockTypes]
  );

  const hasDisplayStarterBlocks = useMemo(
    () => codingSnapshot.availableBlockTypes.some((blockType) => DISPLAY_BLOCK_TYPES.has(blockType)),
    [codingSnapshot.availableBlockTypes]
  );

  const hasTimingBlock = useMemo(
    () => workspaceBlockTypes.some((blockType) => TIMING_BLOCK_TYPES.has(blockType)),
    [workspaceBlockTypes]
  );

  const hasRootFlowBlock = useMemo(
    () => workspaceBlockTypes.some((blockType) => ROOT_FLOW_BLOCK_TYPES.has(blockType)),
    [workspaceBlockTypes]
  );

  const hasCodeReadyComponent = codingSnapshot.components.some((component) => component.isCodeReady);
  const hasPreviewWarning = Boolean(previewWarning);

  const learningGuide = useMemo(
    () =>
      getLearningGuide({
        hasCodeReadyComponent,
        orphanedCircuitBlockCount: orphanedCircuitBlockTypes.length,
        workspaceLooksEmpty,
        availableBlockTypes: availableBlockTypeSet,
        workspaceBlockTypes,
        hasRootFlowBlock,
        hasTimingBlock,
        hasPreviewWarning,
        showCodePanel: effectiveShowCodePanel,
        learningLevel: toolboxLearningLevel,
        blockCount,
      }),
    [
      availableBlockTypeSet,
      blockCount,
      effectiveShowCodePanel,
      hasCodeReadyComponent,
      hasPreviewWarning,
      hasRootFlowBlock,
      hasTimingBlock,
      orphanedCircuitBlockTypes.length,
      toolboxLearningLevel,
      workspaceBlockTypes,
      workspaceLooksEmpty,
    ]
  );

  // Ticked once the learner clicks one of their own blocks with the code showing (not just because
  // the code panel is open, which it is by default).
  const [hasComparedCode, setHasComparedCode] = useState(false);
  const selectedIsOwnBlock = selectedBlockAncestry.length > 0 && !workspaceLooksEmpty;
  if (!hasComparedCode && effectiveShowCodePanel && selectedIsOwnBlock) {
    setHasComparedCode(true);
  }
  const coachMilestones = useMemo(
    () => getCoachMilestones({ workspaceLooksEmpty, hasRootFlowBlock, hasPreviewWarning, hasTimingBlock, showCodePanel: effectiveShowCodePanel, hasComparedCode }),
    [effectiveShowCodePanel, hasComparedCode, hasPreviewWarning, hasRootFlowBlock, hasTimingBlock, workspaceLooksEmpty]
  );
  // The Next step card starts folded where it would cover the blocks; the learner's own
  // open/close wins after that.
  const [coachChoice, setIsCoachOpen] = useState<boolean | null>(null);
  const isCoachOpen = coachChoice ?? (hostWidth > 0 && !isLaptopWidth);

  const highlightedCodeRanges = useMemo(
    () => getRangesForAncestry(blockLineRanges, selectedBlockAncestry),
    [blockLineRanges, selectedBlockAncestry]
  );
  const mappedCodeLines = useMemo(() => getMappedLines(blockLineRanges), [blockLineRanges]);

  const handleCodeLineClick = useCallback(
    (line: number) => {
      const workspace = workspaceRef.current;
      const blockId = getBlockIdAtLine(blockLineRanges, line);
      const block = blockId ? workspace?.getBlockById(blockId) : null;
      if (!workspace || !block) {
        return;
      }

      Blockly.common.setSelected(block);
      workspace.centerOnBlock(block.id);
      selectedBlockIdRef.current = block.id;
      refreshSelectedBlockAncestry();
    },
    [blockLineRanges, refreshSelectedBlockAncestry]
  );

  const handleOpenCategoryManager = useCallback(() => {
    const visibleIds = shelfCategories
      .filter((category) => !hiddenCategoryIds.includes(category.id))
      .map((category) => category.id);

    setCategoryManagerDraft(visibleIds);
    setIsCategoryManagerOpen(true);
    setIsFlyoutVisible(false);
    hideCategoryFlyout();
  }, [shelfCategories, hiddenCategoryIds, hideCategoryFlyout]);

  const handleCloseCategoryManager = useCallback(() => {
    setIsCategoryManagerOpen(false);
  }, []);

  const handleToggleCategoryVisibility = useCallback((categoryId: string) => {
    setCategoryManagerDraft((current) => {
      const isVisible = current.includes(categoryId);
      if (isVisible) {
        if (current.length <= 1) {
          return current;
        }
        return current.filter((id) => id !== categoryId);
      }

      return [...current, categoryId];
    });
  }, []);

  const handleConfirmCategoryVisibility = useCallback(() => {
    const categoryIds = shelfCategories.map((category) => category.id);
    const selectedIds = new Set(categoryManagerDraft);
    if (selectedIds.size === 0) {
      return;
    }

    setHiddenCategoryIds((current) => {
      const preserved = current.filter((id) => !categoryIds.includes(id));
      const nextHidden = categoryIds.filter((id) => !selectedIds.has(id));
      return [...preserved, ...nextHidden];
    });
    setIsCategoryManagerOpen(false);
  }, [shelfCategories, categoryManagerDraft]);

  const handleGuideAction = useCallback((actionId: LearningGuideActionId) => {
    switch (actionId) {
      case 'open-start':
        handleCategorySelect('start');
        break;
      case 'open-output':
        handleCategorySelect('output');
        break;
      case 'open-your-circuit':
        handleCategorySelect('your-circuit');
        break;
      case 'show-code':
        setShowCodePanel(true);
        break;
      case 'advance-builder':
        setToolboxLearningLevel('builder');
        break;
      case 'advance-explore':
        setToolboxLearningLevel('explore');
        break;
      default:
        break;
    }
  }, [handleCategorySelect, setShowCodePanel, setToolboxLearningLevel]);

  const displayStarters = useMemo(() => getDisplayStarters(currentBoard), [currentBoard]);

  const insertDisplayStarter = useCallback(
    (starterId: string) => {
      const workspace = workspaceRef.current;
      if (!workspace) {
        return;
      }

      const starter = displayStarters.find((candidate) => candidate.id === starterId);
      if (!starter) {
        return;
      }

      const nextY = 36 + workspace.getTopBlocks(false).length * 120;
      const xml = Blockly.utils.xml.textToDom(starter.buildXml(40, nextY));
      Blockly.Xml.domToWorkspace(xml, workspace);
      flushBlocklySync(true);
      syncBlockCount();
      Blockly.svgResize(workspace);
      workspace.scrollCenter();
    },
    [displayStarters, flushBlocklySync, syncBlockCount]
  );

  const shouldShowDisplayWizard =
    hasDisplayStarterBlocks && (activeCategoryName === 'displays' || activeCategoryName === 'your-circuit');

  return (
    <div
      ref={hostRef}
      className="custom-blockly-host relative flex h-full w-full min-h-0 min-w-0 flex-1 overflow-hidden rounded-[22px] border border-[var(--blockly-shell-border)] bg-[image:var(--blockly-shell-bg)] shadow-[var(--blockly-shell-shadow)] sm:rounded-[30px]"
      data-flyout-visible={isFlyoutVisible ? 'true' : 'false'}
      style={{ '--blockly-flyout-width': `${isLaptopWidth ? BLOCKLY_FLYOUT_NARROW_WIDTH : BLOCKLY_FLYOUT_FIXED_WIDTH}px` } as React.CSSProperties}
    >
      <CategorySidebar
        isCompactLayout={isCompactLayout}
        isRail={isRail}
        isOpen={isRail ? isRailOpen : showCategorySidebar}
        onOpen={() => setIsRailOpen(true)}
        onClose={() => (isRail ? setIsRailOpen(false) : setShowCategorySidebar(false))}
        boardName={boardLabel(currentBoard)}
        learningLevel={toolboxLearningLevel}
        onLearningLevelChange={setToolboxLearningLevel}
        query={categoryQuery}
        onQueryChange={handleSearchChange}
        displayStarters={shouldShowDisplayWizard ? displayStarters : []}
        onInsertDisplayStarter={insertDisplayStarter}
        categories={filteredCategories}
        activeCategoryId={activeCategoryName}
        onSelectCategory={handleCategorySelect}
        isCategoryManagerOpen={isCategoryManagerOpen}
        onOpenCategoryManager={handleOpenCategoryManager}
      />

      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <CanvasToolbar
            activeCategoryLabel={blockSearch ? `${blockSearch.count} found` : activeCategory.label}
            isCompactLayout={isCompactLayout}
            isSidebarOpen={showCategorySidebar}
            onToggleSidebar={() => setShowCategorySidebar((value) => !value)}
            blockCount={blockCount}
            canUndo={undoState.canUndo}
            canRedo={undoState.canRedo}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onFit={handleFitWorkspace}
            onCenter={handleCenterWorkspace}
            onArrange={handleCleanWorkspace}
            onClearAll={handleClearAll}
            onSavePicture={handleSavePicture}
            showCodePanel={effectiveShowCodePanel}
            onToggleCodePanel={() => toggleCodePanel()}
            showMonitor={serialMonitor ? isMonitorOpen : undefined}
            onToggleMonitor={() => setShowMonitorPanel((open) => !open)}
            // The sidebar has its own search box; the icon column and the compact layout don't.
            showSearch={isRail || isCompactLayout}
            searchQuery={categoryQuery}
            onSearchChange={handleSearchChange}
          />

          <div
            className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-[radial-gradient(circle_at_top,var(--blockly-canvas-glow),transparent_42%),linear-gradient(180deg,var(--blockly-canvas-from)_0%,var(--blockly-canvas-to)_100%)]"
            onClickCapture={handleStageClickCapture}
            onWheelCapture={handleStageWheelCapture}
          >
            <div ref={containerRef} data-tour="block-canvas" className="absolute inset-0 h-full w-full min-h-0 min-w-0" />
            <CoachCard
              isOpen={isCoachOpen}
              onOpenChange={setIsCoachOpen}
              milestones={coachMilestones}
              guide={learningGuide}
              onAction={handleGuideAction}
            />
          </div>
        </div>

        {/* Right column: the code on top, the Serial Monitor under it (each can be closed). */}
        {effectiveShowCodePanel || isMonitorOpen ? (
          <BlockSideColumn
            isCompactLayout={isCompactLayout}
            width={codePanelWidth}
            isResizing={isCodePanelResizing}
            onResizeStart={handleCodePanelResizeStart}
            code={
              effectiveShowCodePanel ? (
                <CodePreviewPanel
                  fontSize={codePreviewFontSize}
                  warning={previewWarning}
                  code={generatedPreviewCode}
                  onClose={() => toggleCodePanel(false)}
                  highlightedRanges={highlightedCodeRanges}
                  mappedLines={mappedCodeLines}
                  onLineClick={handleCodeLineClick}
                />
              ) : null
            }
            monitor={isMonitorOpen ? serialMonitor : null}
            onCloseMonitor={() => setShowMonitorPanel(false)}
            split={monitorSplit}
            onSplitChange={setMonitorSplit}
          />
        ) : null}
      </div>

      {blocklyDialog.request ? (
        <BlockDialog key={blocklyDialog.request.message} request={blocklyDialog.request} onClose={blocklyDialog.close} />
      ) : null}

      {isCategoryManagerOpen ? (
        <CategoryManagerDialog
          categories={shelfCategories}
          visibleIds={categoryManagerDraft}
          onToggle={handleToggleCategoryVisibility}
          onCancel={handleCloseCategoryManager}
          onConfirm={handleConfirmCategoryVisibility}
        />
      ) : null}
    </div>
  );
}
