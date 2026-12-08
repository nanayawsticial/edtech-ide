'use client';

import React, { useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { BotMessageSquare, CircuitBoard, Code2, HardDrive, TerminalSquare } from 'lucide-react';
import type { useWebSerial } from '@/hooks/useWebSerial';
import { useTheme } from '@/contexts/ThemeContext';
import { DEFAULT_THEME } from '@/lib/theme/themeModes';
import { useStudioPreferences } from '@/contexts/StudioPreferencesContext';
import { useProject } from '@/contexts/ProjectContext';
import { useBoard, type BoardKey } from '@/contexts/BoardContext';
import { BOARD_CONFIG } from '@/lib/boards/boardConfig';
import { DEFAULT_ARDUINO_CODE, DEFAULT_MICROPYTHON_CODE } from '@/templates/codeTemplates';
import { useEditorStore } from '@/stores/editorStore';
import { useBlocklyStore } from '@/stores/blocklyStore';
import { useCircuitStore } from '@/stores/circuitStore';
import { useSimulationStore } from '@/stores/simulationStore';
import { CIRCUIT_FILE_NAME, deserializeCircuit } from '@/lib/circuit/circuitSerializer';
import { mergeCircuitFileIntoProjectFiles } from '@/lib/projects/projectPersistence';
import { downloadProjectFile } from '@/lib/projects/projectFileActions';
import StudioTopBar, { type StudioTopBarProps } from '../StudioTopBar';
import { SimulationWarningBar } from '../circuit-lab/SimulationWarningBar';
import CanvasWorkspace from '../circuit-lab/CanvasWorkspace';
import BlocklyWorkspace from '../BlocklyWorkspace';
import TerminalPanel from '../TerminalPanel';
import BlockTerminalShell, { BlockSerialMonitor } from '../BlockTerminalShell';
import FileExplorer from '../FileExplorer';
import SketchList, { type SketchSummary } from '../SketchList';
import WorkspaceGuidance from '../WorkspaceGuidance';
import IdeShellFrame from '../IdeShellFrame';
import IdeActivityBar from '../IdeActivityBar';
import IdeRightActivityBar from '../IdeRightActivityBar';
import IdeStatusBar from '../IdeStatusBar';
import IdeLeftRail from '../IdeLeftRail';
import IdeRightContextPanel, { type IdeRightContextView } from '../IdeRightContextPanel';
import IdeBottomDock from '../IdeBottomDock';
import DeviceFiles from '../DeviceFiles';
import BoardStatusPanel from '../BoardStatusPanel';
import VirtualProjectRail from '../VirtualProjectRail';
import AiChatPanel from '../AiChatPanel';
import LibraryHub from '../LibraryHub';
import PreferencesDialog from '../PreferencesDialog';
import { IDEErrorBoundary } from '../ErrorBoundary';
import SaveProjectModal from './SaveProjectModal';
import NewSketchDialog from './NewSketchDialog';
import { getResponsiveShellPanelWidths } from './constants';

/** Where the side panels' dragged widths are remembered. */
const PANEL_WIDTHS_KEY = 'edtech:ide-panel-widths';
import { useSplitViewEventBus } from './SplitViewEventBus';
import { useEditorOrchestrator } from './EditorOrchestrator';
import { useCircuitOrchestrator } from './CircuitOrchestrator';
import { useCompileController } from './CompileController';
import { useAutoSaveManager } from './AutoSaveManager';
import { useIDELayoutState } from './hooks/useIDELayoutState';
import GuidedTour from '@/components/tour/GuidedTour';
import { useTourStore, type TourId } from '@/stores/tourStore';

const TextEditor = dynamic(() => import('../TextEditor'), { ssr: false });
const SimulationCanvas = dynamic(() => import('../SimulationCanvas'), { ssr: false, loading: () => null });

type WebSerialController = ReturnType<typeof useWebSerial>;

function CodeGuidanceCard({
  environment,
  virtualComponentCount,
  isBlockMode,
  router,
  onBackToCircuit,
}: {
  environment: string;
  virtualComponentCount: number;
  isBlockMode: boolean;
  router: ReturnType<typeof useRouter>;
  onBackToCircuit: () => void;
}) {
  return (
    <WorkspaceGuidance
      eyebrow="Next Step"
      title={
        environment === 'virtual' && virtualComponentCount === 0
          ? 'Build the circuit first, then add code'
          : isBlockMode
            ? 'Add your first blocks'
            : 'Write your first code'
      }
      description={
        environment === 'virtual' && virtualComponentCount === 0
          ? 'Add a board and a few parts in Circuit Lab first. Then come back here to write code, simulate, and save the project.'
          : isBlockMode
            ? 'Choose a block category on the left, drag logic into the workspace, and use the generated code panel to follow what is happening.'
            : 'Start with setup and loop for Arduino C++, or write your MicroPython script before you run or upload it.'
      }
      chips={
        environment === 'virtual' && virtualComponentCount === 0
          ? ['1. Add parts', '2. Add code', '3. Simulate']
          : isBlockMode
            ? ['Open blocks', 'Generate code', 'Save when ready']
            : ['Write code', 'Save project', 'Run when ready']
      }
      icon={environment === 'virtual' && virtualComponentCount === 0 ? <CircuitBoard size={18} /> : <Code2 size={18} />}
      compact
      actions={
        environment === 'virtual' && virtualComponentCount === 0
          ? [
              { label: 'Back to Circuit', onClick: onBackToCircuit },
              { label: 'Try a Course', onClick: () => router.push('/courses'), tone: 'secondary' },
            ]
          : []
      }
    />
  );
}

export default function IDELayoutContainer({ webSerial }: { webSerial: WebSerialController }) {
  const router = useRouter();
  const eventBus = useSplitViewEventBus();
  const { theme, setTheme } = useTheme();
  const {
    autoSave,
    showAdvancedBlocks,
    editorFontSize,
    editorWordWrap,
    editorReadabilityMode,
    isPreferencesOpen,
    openPreferences,
    closePreferences,
    setAutoSave,
    setShowAdvancedBlocks,
    setEditorFontSize,
    setEditorWordWrap,
    setEditorReadabilityMode,
    resetPreferences,
  } = useStudioPreferences();
  const { projectName, setProjectName, projectId, refreshProjectFiles, saveProject, startNewSketch, openProject } = useProject();
  const hasUnsavedChanges = useEditorStore((state) => state.hasUnsavedChanges);
  const clearCircuit = useCircuitStore((state) => state.clearCircuit);
  const editor = useEditorOrchestrator();
  const circuit = useCircuitOrchestrator();
  const compile = useCompileController();
  const autoSaveManager = useAutoSaveManager();

  // Export the work as it is now (unsaved changes included) to a .sticial file.
  const handleExportProject = React.useCallback(() => {
    const { components, nets } = useCircuitStore.getState();
    const files = mergeCircuitFileIntoProjectFiles({
      files: useEditorStore.getState().files,
      environment: editor.environment,
      circuitData: { components, nets },
    });
    const fileName = downloadProjectFile(
      projectName,
      {
        board: editor.currentBoard,
        mode: editor.codingMode ?? 'block',
        language: editor.currentLanguage ?? null,
        generator: editor.currentGenerator ?? null,
        environment: editor.environment,
      },
      files
    );
    webSerial.addMessage('system', `Project exported as ${fileName}. Find it in your Downloads folder.`);
  }, [editor.codingMode, editor.currentBoard, editor.currentGenerator, editor.currentLanguage, editor.environment, projectName, webSerial]);

  const layout = useIDELayoutState({
    environment: editor.environment,
    isBlockMode: editor.isBlockMode,
    supportsDeviceFiles: compile.supportsDeviceFiles,
    editorFontSize,
  });

  const shouldShowCodeGuidance = !editor.isBlockMode && (
    editor.environment === 'virtual' ? circuit.virtualComponentCount === 0 : editor.sourceCode.trim().length === 0
  );
  const automaticPanelWidths = useMemo(() => getResponsiveShellPanelWidths(layout.viewportWidth), [layout.viewportWidth]);
  // Widths the learner dragged the side panels to (remembered); otherwise they follow the window size.
  const [draggedPanelWidths, setDraggedPanelWidths] = React.useState<{ left?: number; right?: number }>({});
  React.useEffect(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(PANEL_WIDTHS_KEY) ?? '{}') as { left?: unknown; right?: unknown };
      setDraggedPanelWidths({
        left: typeof stored.left === 'number' ? stored.left : undefined,
        right: typeof stored.right === 'number' ? stored.right : undefined,
      });
    } catch {
      // Nothing saved, or storage blocked: automatic widths.
    }
  }, []);
  const updatePanelWidth = React.useCallback((side: 'left' | 'right', width: number | undefined) => {
    setDraggedPanelWidths((current) => {
      const next = { ...current, [side]: width };
      try {
        window.localStorage.setItem(PANEL_WIDTHS_KEY, JSON.stringify(next));
      } catch {
        // The width then lasts until the app closes.
      }
      return next;
    });
  }, []);
  const shellPanelWidths = {
    left: draggedPanelWidths.left ?? automaticPanelWidths.left,
    right: draggedPanelWidths.right ?? automaticPanelWidths.right,
  };


  const rightViews = useMemo<IdeRightContextView[]>(() => {
    const views: IdeRightContextView[] = [
      {
        id: 'terminal',
        label: 'Terminal',
        icon: <TerminalSquare size={20} strokeWidth={1.6} />,
        tone: 'amber',
        content: <TerminalPanel webSerial={webSerial} />,
      },
      {
        id: 'ai-chat',
        label: 'AI Chat',
        icon: <BotMessageSquare size={20} strokeWidth={1.6} />,
        tone: 'violet',
        content: <AiChatPanel />,
      },
    ];

    if (compile.supportsDeviceFiles) {
      views.unshift({
        id: 'device',
        label: 'Device',
        icon: <HardDrive size={20} strokeWidth={1.6} />,
        tone: 'cyan',
        content: <DeviceFiles webSerial={webSerial} />,
      });
    }

    return views;
  }, [compile.supportsDeviceFiles, editor.codingMode, editor.currentBoard, editor.environment, webSerial]);

  React.useEffect(() => {
    if (!rightViews.some((view) => view.id === layout.rightPanelView)) {
      layout.setRightPanelView(layout.defaultRightView);
    }
  }, [layout, rightViews]);


  const runtimeLabel = editor.boardConfig?.runtimeLabel || (editor.currentLanguage === 'python' ? 'MicroPython' : 'Arduino C++');
  const [isNewSketchDialogOpen, setIsNewSketchDialogOpen] = React.useState(false);
  const [isSavingBeforeNewSketch, setIsSavingBeforeNewSketch] = React.useState(false);
  const pendingNewSketchAfterSaveRef = React.useRef(false);
  const { setCurrentBoard } = useBoard();
  // A board picked from the board menu that needs a fresh sketch (its language differs), waiting
  // for the learner to answer the new-sketch dialog.
  const [pendingBoardSwitch, setPendingBoardSwitch] = React.useState<BoardKey | null>(null);
  const pendingBoardSwitchRef = React.useRef<BoardKey | null>(null);
  // Set when the board changed language: the fresh sketch starts once the language has switched,
  // so it gets main.py instead of main.cpp (or the other way round).
  const newSketchForLanguageRef = React.useRef<string | null>(null);
  // A saved sketch picked in the Project Rail's list, waiting for the learner to answer the
  // save-first dialog (the same one New sketch uses).
  const [pendingOpenSketch, setPendingOpenSketch] = React.useState<SketchSummary | null>(null);
  const pendingOpenSketchRef = React.useRef<SketchSummary | null>(null);

  const switchBoardWithNewSketch = React.useCallback((board: BoardKey) => {
    newSketchForLanguageRef.current = BOARD_CONFIG[board].language;
    setCurrentBoard(board);
  }, [setCurrentBoard]);

  React.useEffect(() => {
    if (newSketchForLanguageRef.current && editor.currentLanguage === newSketchForLanguageRef.current) {
      newSketchForLanguageRef.current = null;
      startNewSketch();
    }
  }, [editor.currentLanguage, startNewSketch]);

  const executeNewSketch = React.useCallback(() => {
    pendingNewSketchAfterSaveRef.current = false;
    setIsNewSketchDialogOpen(false);
    setIsSavingBeforeNewSketch(false);

    const sketch = pendingOpenSketchRef.current;
    if (sketch) {
      pendingOpenSketchRef.current = null;
      setPendingOpenSketch(null);
      openProject(sketch.id, sketch.meta);
      return;
    }

    const board = pendingBoardSwitchRef.current;
    if (board) {
      pendingBoardSwitchRef.current = null;
      setPendingBoardSwitch(null);
      switchBoardWithNewSketch(board);
      return;
    }

    startNewSketch();

    if (editor.environment === 'virtual') {
      layout.setStudioView('circuit');
    }
  }, [editor.environment, layout, openProject, startNewSketch, switchBoardWithNewSketch]);

  /**
   * From the board menu. A board with the same language (Uno to Nano) just changes the board;
   * blocks work on every board. Moving between C++ and MicroPython in the code editor needs a fresh
   * sketch, since C++ cannot run as MicroPython: asked first unless the editor holds only the
   * starter code.
   */
  const handleSelectBoard = React.useCallback((board: BoardKey) => {
    if (board === editor.currentBoard) return;
    const nextLanguage = BOARD_CONFIG[board].language;
    if (editor.isBlockMode || nextLanguage === editor.currentLanguage) {
      setCurrentBoard(board);
      return;
    }

    const code = editor.sourceCode.trim();
    const isStarterCode = code === '' || code === DEFAULT_ARDUINO_CODE.trim() || code === DEFAULT_MICROPYTHON_CODE.trim();
    if (isStarterCode && !projectId) {
      switchBoardWithNewSketch(board);
      return;
    }

    pendingBoardSwitchRef.current = board;
    setPendingBoardSwitch(board);
    setIsNewSketchDialogOpen(true);
  }, [editor.currentBoard, editor.currentLanguage, editor.isBlockMode, editor.sourceCode, projectId, setCurrentBoard, switchBoardWithNewSketch]);

  const handleRequestNewSketch = React.useCallback(() => {
    if (!hasUnsavedChanges) {
      executeNewSketch();
      return;
    }

    setIsNewSketchDialogOpen(true);
  }, [executeNewSketch, hasUnsavedChanges]);

  /** From the Project Rail's sketch list: opens a saved sketch, asking to save the open one first. */
  const handleRequestOpenSketch = React.useCallback((sketch: SketchSummary) => {
    pendingOpenSketchRef.current = sketch;
    setPendingOpenSketch(sketch);
    if (!hasUnsavedChanges) {
      executeNewSketch();
      return;
    }

    setIsNewSketchDialogOpen(true);
  }, [executeNewSketch, hasUnsavedChanges]);

  const handleCancelNewSketch = React.useCallback(() => {
    pendingNewSketchAfterSaveRef.current = false;
    pendingBoardSwitchRef.current = null;
    setPendingBoardSwitch(null);
    pendingOpenSketchRef.current = null;
    setPendingOpenSketch(null);
    setIsSavingBeforeNewSketch(false);
    setIsNewSketchDialogOpen(false);
  }, []);

  const handleDiscardNewSketch = React.useCallback(() => {
    executeNewSketch();
  }, [executeNewSketch]);

  const handleSaveThenNewSketch = React.useCallback(async () => {
    if (!hasUnsavedChanges) {
      executeNewSketch();
      return;
    }

    if (!projectId) {
      pendingNewSketchAfterSaveRef.current = true;
      setIsNewSketchDialogOpen(false);
      eventBus.emit('project:save-request', { origin: 'manual' });
      return;
    }

    setIsSavingBeforeNewSketch(true);
    try {
      await saveProject();
      executeNewSketch();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save before starting a new sketch.';
      webSerial.addMessage('error', message);
    } finally {
      setIsSavingBeforeNewSketch(false);
    }
  }, [eventBus, executeNewSketch, hasUnsavedChanges, projectId, saveProject, webSerial]);

  const handleCloseSaveProjectModal = React.useCallback(() => {
    pendingNewSketchAfterSaveRef.current = false;
    pendingBoardSwitchRef.current = null;
    setPendingBoardSwitch(null);
    pendingOpenSketchRef.current = null;
    setPendingOpenSketch(null);
    autoSaveManager.closeSaveModal();
  }, [autoSaveManager]);

  React.useEffect(() => {
    return eventBus.on('FILE_SAVED', () => {
      if (pendingNewSketchAfterSaveRef.current) {
        executeNewSketch();
      }
    });
  }, [eventBus, executeNewSketch]);

  const handleResetEditorZone = React.useCallback(async () => {
    useBlocklyStore.getState().resetBlocklyState();

    if (projectId) {
      await refreshProjectFiles();
    }
  }, [projectId, refreshProjectFiles]);

  const handleResetFileExplorerZone = React.useCallback(async () => {
    if (projectId) {
      await refreshProjectFiles();
    }
  }, [projectId, refreshProjectFiles]);

  const handleResetCircuitZone = React.useCallback(() => {
    useSimulationStore.getState().resetSimulationStore();

    if (projectId) {
      const circuitFile = useEditorStore.getState().files.find((file) => file.name === CIRCUIT_FILE_NAME);
      if (circuitFile?.content) {
        try {
          useCircuitStore.getState().setCircuitData(deserializeCircuit(circuitFile.content), true);
          return;
        } catch (error) {
          console.error('[IDELayoutContainer] Failed to restore circuit from project data after a circuit boundary reset.', error);
        }
      }
    }

    useCircuitStore.getState().clearCircuit();
  }, [projectId]);

  const handleResetTerminalZone = React.useCallback(() => {
    webSerial.clearMessages();
  }, [webSerial]);

  const handleProjectNameChange = React.useCallback(
    (name: string) => {
      setProjectName(name);
      eventBus.emit('USER_EDITED', { source: 'project-meta', timestamp: Date.now() });
    },
    [eventBus, setProjectName],
  );

  const leftViews = useMemo(
    () => [
      {
        id: 'files',
        label: 'Files',
        content: (
          <IDEErrorBoundary
            zone="File Explorer"
            compact
            title="File Explorer hit a problem"
            description="The project file tree crashed. You can reload just the explorer or refresh its state without leaving the IDE."
            onResetState={handleResetFileExplorerZone}
          >
            <div className="flex h-full min-h-0 flex-col">
              <SketchList onNewSketch={handleRequestNewSketch} onOpenSketch={handleRequestOpenSketch} />
              <div className="min-h-0 flex-1">
                <FileExplorer onNewSketch={handleRequestNewSketch} />
              </div>
            </div>
          </IDEErrorBoundary>
        ),
      },
      { id: 'libraries', label: 'Libraries', content: <LibraryHub /> },
    ],
    [handleRequestNewSketch, handleRequestOpenSketch, handleResetFileExplorerZone],
  );

  const preferencesDialog = (
    <PreferencesDialog
      open={isPreferencesOpen}
      theme={theme}
      autoSave={autoSave}
      showAdvancedBlocks={showAdvancedBlocks}
      editorFontSize={editorFontSize}
      editorWordWrap={editorWordWrap}
      editorReadabilityMode={editorReadabilityMode}
      onClose={closePreferences}
      onThemeChange={setTheme}
      onAutoSaveChange={setAutoSave}
      onShowAdvancedBlocksChange={setShowAdvancedBlocks}
      onEditorFontSizeChange={setEditorFontSize}
      onEditorWordWrapChange={setEditorWordWrap}
      onEditorReadabilityModeChange={setEditorReadabilityMode}
      onResetApp={() => {
        resetPreferences();
        setTheme(DEFAULT_THEME);
        eventBus.emit('app:reset-request', undefined);
        closePreferences();
      }}
    />
  );

  const textCenterStage = (
    <div data-tour="code-editor" className="ui-foundation-panel relative flex h-full w-full min-h-0 min-w-0 flex-1 overflow-hidden rounded-none">
      <IDEErrorBoundary
        zone="Text Editor"
        title="The text editor hit a problem"
        description="Monaco or the text editor shell crashed. Reload this editor panel or reset its state while keeping the rest of the IDE open."
        onResetState={handleResetEditorZone}
      >
        <TextEditor
          code={editor.activeEditorCode}
          language={editor.activeEditorLanguage}
          fileName={editor.activeEditorFileName}
          runtimeLabel={runtimeLabel}
          workspaceLabel={editor.textEditorWorkspaceLabel}
          saveHint={editor.textEditorSaveHint}
          onChange={editor.handleActiveTextCodeChange}
          onSave={() => eventBus.emit('project:save-request', { origin: 'manual' })}
        />
      </IDEErrorBoundary>
    </div>
  );

  const leftStage = (
    <IdeLeftRail
      title="Project Rail"
      subtitle="Your sketches, and the files of the one that is open."
      views={leftViews}
      activeView={layout.leftRailView}
      onChangeView={layout.setLeftRailView}
    />
  );

  const bottomStage = (
    <IdeBottomDock
      collapsed={layout.bottomCollapsed}
      height={layout.terminalHeight}
      isCompact={layout.isCompact}
      onResizeStart={layout.handleTerminalResize}
    >
      <IDEErrorBoundary
        zone="Terminal"
        compact={layout.bottomCollapsed}
        title="The terminal hit a problem"
        description="Serial logs or the terminal UI crashed. Reload this panel or reset the terminal state without leaving the editor."
        onResetState={handleResetTerminalZone}
      >
        <TerminalPanel webSerial={webSerial} collapsed={layout.bottomCollapsed} />
      </IDEErrorBoundary>
    </IdeBottomDock>
  );

  const blockBottomStage = (
    <IdeBottomDock
      collapsed={layout.bottomCollapsed}
      height={layout.effectiveBlockTerminalHeight}
      isCompact={layout.isCompact}
      onResizeStart={layout.handleTerminalResize}
    >
      <IDEErrorBoundary
        zone="Terminal"
        compact={layout.bottomCollapsed}
        title="The block terminal hit a problem"
        description="Serial, build, or connection feedback for the block environment crashed. Reload this dock or reset its state without losing the rest of the workspace."
        onResetState={handleResetTerminalZone}
      >
        <BlockTerminalShell
          webSerial={webSerial}
          collapsed={layout.bottomCollapsed}
          requestedTab={layout.blockTerminalTab}
          onToggleCollapsed={() => layout.setBottomCollapsed((prev) => !prev)}
          onTabChange={layout.setBlockTerminalTab}
          // The Serial Monitor is in the block editor's right column, under the code.
          hideSerial
        />
      </IDEErrorBoundary>
    </IdeBottomDock>
  );

  const blockWorkspaceStage = (
    <div className="min-h-0 min-w-0 flex-1">
      <IDEErrorBoundary
        zone="Blockly Editor"
        title="The block editor hit a problem"
        description="Blockly or the generated-code panel crashed. Reload this editor or reset its local state while keeping your project open."
        onResetState={handleResetEditorZone}
      >
        <BlocklyWorkspace
          generatorType={editor.currentGenerator || 'arduino'}
          initialXml={editor.blocklyXml}
          onCodeChange={editor.handleEntrySourceCodeChange}
          onXmlChange={editor.handleBlocklyXmlChange}
          onWorkspaceReady={editor.handleBlocklyWorkspaceReady}
          selectedCategoryName={editor.selectedBlocklyCategory}
          onSelectCategory={editor.setSelectedBlocklyCategory}
          sourceCode={editor.sourceCode}
          isCompact={layout.isCompact}
          serialMonitor={<BlockSerialMonitor webSerial={webSerial} />}
          serialActive={webSerial.isConnected || circuit.isSimulationActive}
        />
      </IDEErrorBoundary>
    </div>
  );

  const blockModeStage = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {blockWorkspaceStage}
      {blockBottomStage}
    </div>
  );

  const virtualCodingStage = editor.isBlockMode ? (
    <div className="mt-2 flex min-h-0 flex-1">{blockModeStage}</div>
  ) : (
    <div className="mt-2 flex min-h-0 flex-1 flex-col gap-2">
      {shouldShowCodeGuidance ? (
        <CodeGuidanceCard
          environment={editor.environment}
          virtualComponentCount={circuit.virtualComponentCount}
          isBlockMode={editor.isBlockMode}
          router={router}
          onBackToCircuit={() => layout.setStudioView('circuit')}
        />
      ) : null}
      <div className="min-h-0 flex-1">
        <div className="h-full min-h-0 min-w-0">{textCenterStage}</div>
      </div>
    </div>
  );

  // The one top bar (StudioTopBar): what every workspace shares, then each adds its own pieces.
  // The guided tour for the workspace on screen: it runs the first time, and from More > Show tutorial.
  const tourId: TourId =
    editor.environment === 'virtual' && layout.activeView === 'circuit' ? 'circuit' : editor.isBlockMode ? 'blocks' : 'text';
  const guidedTour = <GuidedTour key={tourId} tourId={tourId} />;

  const sharedTopBarProps: StudioTopBarProps = {
    boardName: editor.currentBoard,
    onSelectBoard: handleSelectBoard,
    isCompiling: compile.isCompiling,
    onVerify: () => eventBus.emit('compile:verify-request', undefined),
    onUpload: () => eventBus.emit('compile:upload-request', undefined),
    isConnected: webSerial.isConnected,
    connectedBoardName: webSerial.connectedBoard?.name,
    onConnectDevice: () => eventBus.emit('device:connect-toggle-request', undefined),
    codingMode: editor.codingMode,
    onChangeCodingMode: (mode) => eventBus.emit('editor:coding-mode-request', { mode }),
    isSaving: autoSaveManager.isSaving,
    hasUnsavedChanges,
    onSaveProject: () => eventBus.emit('project:save-request', { origin: 'manual' }),
    onOpenProject: () => router.push('/dashboard'),
    onNewSketch: handleRequestNewSketch,
    onOpenPreferences: openPreferences,
    onShowTutorial: () => useTourStore.getState().startTour(tourId),
    onExportProject: handleExportProject,
    projectName,
    onRenameProject: handleProjectNameChange,
    saveStatusText: autoSaveManager.visibleSaveStatusText,
    saveStatusTone: autoSaveManager.visibleSaveStatusTone,
  };
  const supportsVirtualSimulation = compile.supportsSimulation && Boolean(circuit.simulationControls);
  const virtualSimulation: StudioTopBarProps['simulation'] = {
    isActive: circuit.isSimulationActive,
    isBusy: Boolean(circuit.simulationStatus?.isCompiling),
    disabled:
      !supportsVirtualSimulation ||
      Boolean(circuit.simulationStatus?.isCompiling) ||
      (!circuit.isSimulationActive && !editor.hasRunnableSimulationCode),
    onToggle: () => {
      if (circuit.isSimulationActive) circuit.simulationControls?.stop();
      else eventBus.emit('simulation:toggle-request', undefined);
    },
    canReset: Boolean(circuit.simulationControls),
    onReset: () => circuit.simulationControls?.reset(),
  };
  const virtualSteps = (active: 'circuit' | 'code'): StudioTopBarProps['steps'] => ({
    active,
    componentCount: circuit.virtualComponentCount,
    canRun: supportsVirtualSimulation && editor.hasRunnableSimulationCode && !circuit.isSimulationActive,
    onOpenCircuit: () => layout.setStudioView('circuit'),
    onOpenCode: () => layout.setStudioView('code'),
    onRun: () => eventBus.emit('simulation:toggle-request', undefined),
  });

  const virtualProjectRail = (
    <VirtualProjectRail
      activeView={layout.activeView === 'circuit' ? 'circuit' : 'code'}
      codingMode={editor.codingMode}
      componentCount={circuit.virtualComponentCount}
      netCount={circuit.virtualNetCount}
      mappedPinCount={circuit.virtualMappedPinCount}
      hasCode={editor.hasRunnableSimulationCode}
      supportsSimulation={compile.supportsSimulation && Boolean(circuit.simulationControls)}
      isSimulationActive={circuit.isSimulationActive}
      isSimulationBusy={Boolean(circuit.simulationStatus?.isCompiling)}
      onOpenCode={() => layout.setStudioView('code')}
      onBackToCircuit={() => layout.setStudioView('circuit')}
    />
  );

  const hiddenCircuitSimulation = compile.supportsSimulation ? (
    <div className="hidden" aria-hidden="true">
      {circuit.hasVisitedCodingEnvironment || layout.activeView === 'code' ? (
        <SimulationCanvas
          sourceCode={editor.sourceCode}
          boardName={editor.currentBoard}
          showHeader={false}
          showInternalControls={false}
          onRegisterControls={circuit.setSimulationControls}
          onStatusChange={circuit.setSimulationStatus}
          showBoard={false}
        />
      ) : null}
    </div>
  ) : null;

  if (editor.environment === 'virtual') {
    return (
      <div className="circuit-lab-shell flex h-[100dvh] w-full flex-col overflow-hidden p-2">
        {layout.activeView === 'circuit' ? (
          <>
            <StudioTopBar {...sharedTopBarProps} steps={virtualSteps('circuit')} simulation={virtualSimulation} onClearCircuit={clearCircuit} framed />
            <div className="mt-2 empty:hidden">
              <SimulationWarningBar />
            </div>
            {virtualProjectRail}
            <div className="mt-2 min-h-0 flex-1">
              <div className="relative h-full min-h-0 overflow-hidden">
                <IDEErrorBoundary
                  zone="Circuit Lab"
                  title="Circuit Lab hit a problem"
                  description="The circuit canvas crashed. Reload this canvas or restore its state without closing the rest of the IDE."
                  onResetState={handleResetCircuitZone}
                >
                  <CanvasWorkspace />
                </IDEErrorBoundary>
              </div>
            </div>
          </>
        ) : (
          <>
            <StudioTopBar {...sharedTopBarProps} steps={virtualSteps('code')} simulation={virtualSimulation} framed />
            {virtualCodingStage}
          </>
        )}

        {hiddenCircuitSimulation}
        {preferencesDialog}
        {guidedTour}
        <SaveProjectModal
          open={autoSaveManager.isSaveModalOpen}
          isSaving={autoSaveManager.isSaving}
          newProjectName={autoSaveManager.newProjectName}
          currentBoard={editor.currentBoard}
          runtimeLabel={runtimeLabel}
          onNameChange={autoSaveManager.setNewProjectName}
          onClose={handleCloseSaveProjectModal}
          onSubmit={() => void autoSaveManager.submitSaveModal()}
        />
        <NewSketchDialog
          open={isNewSketchDialogOpen}
          isSavingFirst={isSavingBeforeNewSketch}
          onCancel={handleCancelNewSketch}
          onDiscard={handleDiscardNewSketch}
          onSaveFirst={() => void handleSaveThenNewSketch()}
          boardSwitch={pendingBoardSwitch ? { board: pendingBoardSwitch, runtimeLabel: BOARD_CONFIG[pendingBoardSwitch].runtimeLabel } : null}
          openSketch={pendingOpenSketch ? { name: pendingOpenSketch.name } : null}
        />
      </div>
    );
  }

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[color:var(--ide-shell-bg)]">
      <StudioTopBar {...sharedTopBarProps} />
      {preferencesDialog}
      {guidedTour}

      {editor.isBlockMode ? (
        <div className="mt-2 flex min-h-0 flex-1 px-2 pb-2">{blockModeStage}</div>
      ) : (
        <div className="flex min-h-0 w-full flex-1 overflow-hidden">
          <IdeActivityBar
            activeView={layout.leftRailView}
            onChangeView={layout.setLeftRailView}
            isCollapsed={layout.leftCollapsed}
            onToggleCollapsed={layout.toggleLeftCollapsed}
            enabledViewIds={['files', 'libraries']}
            onOpenPreferences={openPreferences}
          />

          <div className="relative flex min-h-0 flex-1 flex-col">
            {shouldShowCodeGuidance ? (
              <div className="absolute left-1/2 top-3 z-40 w-full max-w-xl -translate-x-1/2 px-2 shadow-2xl sm:top-4 sm:px-0">
                <CodeGuidanceCard
                  environment={editor.environment}
                  virtualComponentCount={circuit.virtualComponentCount}
                  isBlockMode={editor.isBlockMode}
                  router={router}
                  onBackToCircuit={() => layout.setStudioView('circuit')}
                />
              </div>
            ) : null}

            <IdeShellFrame
              left={leftStage}
              center={textCenterStage}
              right={
                <IdeRightContextPanel
                  title="Workspace Panel"
                  subtitle="Switch between terminal, AI help, and device tools."
                  views={rightViews}
                  activeView={layout.rightPanelView}
                  onChangeView={layout.setRightPanelView}
                />
              }
              bottom={null}
              leftCollapsed={layout.leftCollapsed}
              rightCollapsed={layout.rightCollapsed}
              leftWidth={shellPanelWidths.left}
              rightWidth={shellPanelWidths.right}
              onLeftWidthChange={(width) => updatePanelWidth('left', width)}
              onRightWidthChange={(width) => updatePanelWidth('right', width)}
              onResetLeftWidth={() => updatePanelWidth('left', undefined)}
              onResetRightWidth={() => updatePanelWidth('right', undefined)}
            />
          </div>

          <IdeRightActivityBar
            views={rightViews}
            activeView={layout.rightPanelView}
            isCollapsed={layout.rightCollapsed}
            onChangeView={layout.setRightPanelView}
            onToggleCollapsed={layout.toggleRightCollapsed}
          />
        </div>
      )}

      {!editor.isBlockMode ? (
        <IdeStatusBar
          boardName={editor.currentBoard}
          isConnected={webSerial.isConnected}
          connectedBoardName={webSerial.connectedBoard?.name}
          leftMessage={autoSaveManager.isSaving ? 'Saving...' : compile.isCompiling ? 'Compiling...' : 'Ready.'}
        />
      ) : null}

      <SaveProjectModal
          open={autoSaveManager.isSaveModalOpen}
          isSaving={autoSaveManager.isSaving}
          newProjectName={autoSaveManager.newProjectName}
          currentBoard={editor.currentBoard}
          runtimeLabel={runtimeLabel}
          onNameChange={autoSaveManager.setNewProjectName}
          onClose={handleCloseSaveProjectModal}
          onSubmit={() => void autoSaveManager.submitSaveModal()}
        />
        <NewSketchDialog
          open={isNewSketchDialogOpen}
          isSavingFirst={isSavingBeforeNewSketch}
          onCancel={handleCancelNewSketch}
          onDiscard={handleDiscardNewSketch}
          onSaveFirst={() => void handleSaveThenNewSketch()}
          boardSwitch={pendingBoardSwitch ? { board: pendingBoardSwitch, runtimeLabel: BOARD_CONFIG[pendingBoardSwitch].runtimeLabel } : null}
          openSketch={pendingOpenSketch ? { name: pendingOpenSketch.name } : null}
        />
    </div>
  );
}







