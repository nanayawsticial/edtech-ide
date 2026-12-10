import React, { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { API_BASE_URL, apiFetch, safeJson } from '@/lib/api';
import { useEditorOrchestrator } from './EditorOrchestrator';
import { useCircuitOrchestrator } from './CircuitOrchestrator';
import { useSplitViewEventBus } from './SplitViewEventBus';
import { extractCompileFeedback, tidyCompileLog } from '@/lib/simulator/compileFeedback';
import { useSimulationStore } from '@/stores/simulationStore';
import { encodeUtf8AsHex } from './helpers';
import { micropythonBoardMatches, type UsbBoardDescription } from '@/lib/serial/boardIdentity';
import type { useWebSerial } from '@/hooks/useWebSerial';
import { MICROPYTHON_BAUD_RATE } from '@/hooks/web-serial/useMicroPythonInstall';
import { micropythonFirmwareFor, picoFirmwareFor } from '@/lib/serial/micropythonFirmware';
import { desktopListen, isDesktopApp } from '@/lib/desktop/runtime';
import { setPortPickerBoard } from '@/lib/desktop/desktopSerial';
import { findPicoDrives, picoSerialPortPresent } from '@/lib/serial/picoInstall';
import { usePicoInstallStore } from '@/stores/picoInstallStore';
import type { ConnectResult } from '@/hooks/web-serial/useSerialTransport';
import PicoInstallDialog from '../PicoInstallDialog';
import SketchConflictDialog from '../SketchConflictDialog';
import { describeConflictFunctions, extraProgramPaths, findEntryPointConflicts } from '@/lib/projects/sketchEntryPoints';
import { useSketchConflictStore } from '@/stores/sketchConflictStore';

/** Said before an ESP32 (C++) compile: the very first one installs the ESP32 tools. */
const ESP32_FIRST_COMPILE_NOTE =
  'The first ESP32 compile on a computer downloads the ESP32 tools (about 550 MB, 1.6 GB unpacked) into the ESP32 tools folder chosen in Preferences. Later compiles take about a minute and need no internet.';

type Esp32ToolsProgress = { phase: 'download' | 'unpack'; done: number; total: number };

interface CompileResponse {
  success?: boolean;
  log?: string;
  hex?: string;
  /** ESP32 (C++): the flash image to write at binAddress, as hex. */
  binHex?: string;
  binAddress?: number;
  error?: string;
  requestId?: string;
  compiledFiles?: number;
}

interface CompileControllerValue {
  isCompiling: boolean;
  supportsDeviceFiles: boolean;
  supportsSimulation: boolean;
  boardSupportNote?: string;
  /** Connects and checks the board, as Connect does (the Pico install dialog uses it). */
  connectForInstall: () => Promise<boolean>;
  currentBoard: string;
}

const CompileControllerContext = createContext<CompileControllerValue | null>(null);

type WebSerialController = ReturnType<typeof useWebSerial>;

export function useCompileFlow(webSerial: WebSerialController): CompileControllerValue {
  const eventBus = useSplitViewEventBus();
  const {
    boardConfig,
    currentBoard,
    compileStrategy,
    currentGenerator,
    sourceCode,
    isBlockMode,
    syncBlocklySourceCode,
    micropythonProjectDirectories,
    micropythonProjectFiles,
    arduinoProjectFiles,
    arduinoEntryFilePath,
  } = useEditorOrchestrator();
  const { simulationControls, simulationStatus } = useCircuitOrchestrator();
  const setCompileFeedback = useSimulationStore((state) => state.setCompileFeedback);
  const clearCompileFeedback = useSimulationStore((state) => state.clearCompileFeedback);
  const [isCompiling, setIsCompiling] = useState(false);

  const supportsSimulation = compileStrategy === 'arduino-cli' && Boolean(boardConfig?.supportsBrowserSimulation);
  const supportsDeviceFiles = boardConfig?.uploadTransport === 'micropython-raw-repl';
  const boardSupportNote = boardConfig?.supportNote;
  const isSimulationActive = Boolean(simulationStatus && (simulationStatus.isRunning || simulationStatus.isReady));
  const arduinoCompileScopeLabel = arduinoProjectFiles.length > 1 ? `project (${arduinoProjectFiles.length} files)` : 'sketch';

  const reportUnsupportedBoardAction = useCallback(
    (action: string) => {
      const detail = boardSupportNote ? ` ${boardSupportNote}` : '';
      webSerial.addMessage('error', `${action} is not available for ${currentBoard}.${detail}`.trim());
    },
    [boardSupportNote, currentBoard, webSerial],
  );

  const openBlockTerminalTab = useCallback(
    (tab: 'serial' | 'build' | 'connection') => {
      eventBus.emit('layout:block-terminal-request', { tab, open: true });
    },
    [eventBus],
  );

  const reportWrongBoard = useCallback(
    (connectedName: string) => {
      webSerial.addMessage(
        'error',
        `This project is for the ${currentBoard}, but the board connected is the ${connectedName}. Connect the ${currentBoard} instead, or pick the board you have in the board menu at the top.`,
      );
    },
    [currentBoard, webSerial],
  );

  /**
   * Says which board was just connected, and warns when it is not the project's board. False when
   * it is a different kind of board altogether (an Arduino for a Pico project), so Upload stops.
   */
  const checkConnectedBoard = useCallback(
    async (board: UsbBoardDescription): Promise<boolean> => {
      if (board.family && boardConfig?.family && board.family !== boardConfig.family) {
        reportWrongBoard(board.name);
        return false;
      }
      if (!supportsDeviceFiles) {
        return true;
      }
      // MicroPython names the exact board (a Pico 2 W, not just "a Pico") when it is at its prompt.
      const banner = await webSerial.identifyMicroPythonBoard();
      if (!banner) {
        return true;
      }
      const model = banner.machine.replace(/ with .*$/, '');
      webSerial.nameConnectedBoard(model);
      webSerial.addMessage('system', `The board is a ${banner.machine}, running MicroPython ${banner.version}.`);
      if (micropythonBoardMatches(banner.machine, currentBoard) === false) {
        reportWrongBoard(model);
      }
      return true;
    },
    [boardConfig?.family, currentBoard, reportWrongBoard, supportsDeviceFiles, webSerial],
  );

  /**
   * Connects the board. MicroPython always talks at 115200 baud (a board behind a USB-to-serial
   * chip, such as the ESP32 DevKit's CP2102, answers nothing at the terminal's 9600), and an ESP
   * board is restarted through its reset lines so it is not left held in reset or in install mode.
   */
  const connectBoard = useCallback(async (): Promise<ConnectResult> => {
    const isPico = Boolean(picoFirmwareFor(currentBoard));
    // Desktop app: a Pico waiting in install mode is a drive, not a port. Offer to install
    // MicroPython straight away instead of showing a port list it can never be in.
    if (isPico && isDesktopApp() && !(await picoSerialPortPresent()) && (await findPicoDrives()).length > 0) {
      webSerial.addMessage('system', 'Your Pico is in install mode: it needs MicroPython before it can connect.');
      usePicoInstallStore.getState().openDialog('install-mode');
      return { connected: false, problem: 'The Pico needs MicroPython first.', installMode: true };
    }
    setPortPickerBoard(currentBoard, boardConfig?.family ?? null);
    // ESP boards talk at 115200 (MicroPython, and the usual Serial.begin in an ESP32 sketch).
    const connection = await webSerial.connect(boardConfig?.family === 'esp' ? MICROPYTHON_BAUD_RATE : undefined, boardConfig?.family ?? null);
    if (connection.connected && boardConfig?.family === 'esp') {
      await webSerial.restartEspBoard();
    }
    if (!connection.connected && isPico && (connection.installMode || connection.cancelled)) {
      usePicoInstallStore.getState().openDialog(connection.installMode ? 'install-mode' : 'not-listed');
    }
    return connection;
  }, [boardConfig?.family, currentBoard, webSerial]);

  /** For the Pico install dialog: connects and checks the board, as Connect does. */
  const connectForInstall = useCallback(async () => {
    const connection = await connectBoard();
    if (!connection.connected) return false;
    await checkConnectedBoard(connection.board);
    return true;
  }, [checkConnectedBoard, connectBoard]);

  /**
   * False (and explains, in a dialog and in Build output) when two files in the sketch both define
   * setup() or loop(): the linker would only say "multiple definition of setup()".
   */
  const sketchHasOneProgram = useCallback(() => {
    if (arduinoProjectFiles.length < 2) return true;
    const conflicts = findEntryPointConflicts(arduinoProjectFiles, arduinoEntryFilePath);
    if (conflicts.length === 0) return true;
    const paths = [...new Set(conflicts.flatMap((conflict) => conflict.paths))];
    webSerial.addMessage(
      'error',
      `${paths.join(' and ')} each have ${describeConflictFunctions(conflicts)}. A sketch is one program, so it can have only one of each: move the other program into a new sketch.`,
    );
    useSketchConflictStore.getState().show({ conflicts, entryPath: arduinoEntryFilePath, extraPaths: extraProgramPaths(conflicts) });
    return false;
  }, [arduinoEntryFilePath, arduinoProjectFiles, webSerial]);

  const buildArduinoCompilePayload = useCallback(
    () => ({
      board: currentBoard,
      sourceCode,
      files: arduinoProjectFiles.length > 0 ? arduinoProjectFiles : undefined,
      entryFilePath: arduinoEntryFilePath ?? undefined,
    }),
    [arduinoEntryFilePath, arduinoProjectFiles, currentBoard, sourceCode],
  );

  const handleVerify = useCallback(async () => {
    openBlockTerminalTab('build');
    clearCompileFeedback();
    if (compileStrategy === 'unsupported') {
      reportUnsupportedBoardAction('Compilation');
      return;
    }

    if (supportsDeviceFiles) {
      webSerial.addMessage('system', 'MicroPython code is validated on device upload. Use Upload.');
      return;
    }

    if (!sketchHasOneProgram()) {
      return;
    }

    setIsCompiling(true);
    clearCompileFeedback();
    webSerial.addMessage('system', `Compiling ${arduinoCompileScopeLabel} for ${currentBoard}...`);
    if (boardConfig?.uploadTransport === 'esptool') {
      webSerial.addMessage('system', ESP32_FIRST_COMPILE_NOTE);
    }

    try {
      const res = await apiFetch('/api/compile/arduino', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildArduinoCompilePayload()),
      });
      const data = await safeJson<CompileResponse>(res);
      if (data?.log) data.log = tidyCompileLog(data.log);

      if (res.ok && data?.success) {
        clearCompileFeedback();
        webSerial.addMessage('system', 'Compilation successful.');
        const lines = (data.log || '').split('\n').filter((line) => line.trim().length > 0);
        lines.forEach((line) => webSerial.addMessage('app', line));
      } else {
        const message = data?.error || (res.ok ? 'Compilation failed.' : `Compiler API error (status ${res.status}).`);
        setCompileFeedback(extractCompileFeedback(data?.log || data?.error || message, message));
        webSerial.addMessage('error', message);
        const lines = (data?.log || '').split('\n').filter((line) => line.trim().length > 0);
        lines.forEach((line) => webSerial.addMessage('error', line));
      }
    } catch (error) {
      const message = `Compiler API offline at ${API_BASE_URL}: ${(error as Error).message}`;
      setCompileFeedback(extractCompileFeedback(message, message));
      webSerial.addMessage('error', message);
    } finally {
      setIsCompiling(false);
    }
  }, [arduinoCompileScopeLabel, boardConfig?.uploadTransport, buildArduinoCompilePayload, clearCompileFeedback, compileStrategy, currentBoard, openBlockTerminalTab, reportUnsupportedBoardAction, setCompileFeedback, sketchHasOneProgram, supportsDeviceFiles, webSerial]);

  const syncMicroPythonProjectToDevice = useCallback(async () => {
    if (micropythonProjectFiles.length === 0) {
      throw new Error('No MicroPython files found in this project.');
    }

    // This stops a running program, which saving files does anyway, and makes sure of the board.
    // A busy main.py can miss the first Ctrl-C, so ask twice before giving up.
    const askMachine = () => webSerial.runMicroPythonCommand('import os\nprint(os.uname().machine)', 5000);
    let machine: string;
    try {
      machine = (await askMachine()).trim();
    } catch (error) {
      if (!/did not answer/i.test((error as Error).message)) throw error;
      webSerial.addMessage('system', 'The board did not answer yet. Stopping its program and trying again...');
      await webSerial.writeBytes(new Uint8Array([3, 3, 3]));
      await new Promise((resolve) => setTimeout(resolve, 500));
      machine = (await askMachine()).trim();
    }
    if (machine) {
      webSerial.nameConnectedBoard(machine.replace(/ with .*$/, ''));
      // A different kind of board altogether (an ESP32 for a Pico project, which a CP210x chip does
      // not reveal until MicroPython answers): stop before writing anything to it.
      const machineFamily = /esp32|esp8266/i.test(machine) ? 'esp' : /pico|rp2040|rp2350/i.test(machine) ? 'raspberry' : null;
      if (machineFamily && boardConfig?.family && machineFamily !== boardConfig.family) {
        throw new Error(`WRONG_BOARD:${machine.replace(/ with .*$/, '')}`);
      }
      if (micropythonBoardMatches(machine, currentBoard) === false) {
        reportWrongBoard(machine.replace(/ with .*$/, ''));
      }
    }

    if (micropythonProjectDirectories.length > 0) {
      const mkdirScript = `import os\nfor _path in ${JSON.stringify(micropythonProjectDirectories)}:\n try:\n  os.mkdir(_path)\n except OSError:\n  pass\nprint("READY")`;
      await webSerial.runMicroPythonCommand(mkdirScript, 12000);
    }

    for (const file of micropythonProjectFiles) {
      const writeScript = `import binascii\nwith open(${JSON.stringify(file.path)}, "wb") as _target:\n _target.write(binascii.unhexlify(${JSON.stringify(encodeUtf8AsHex(file.content))}))\nprint("OK")`;
      const timeoutMs = Math.max(10000, file.content.length * 8);
      await webSerial.runMicroPythonCommand(writeScript, timeoutMs);
      webSerial.addMessage('system', `Synced ${file.path}`);
    }

    webSerial.addMessage('system', 'Files saved to the MicroPython device.');
    if (micropythonProjectFiles.some((file) => file.path === 'main.py')) {
      // Restart the board rather than paste the code into the REPL: it then runs main.py exactly as
      // it will when switched on away from the computer, and a soft reboot frees what the last run
      // held (a web server's port 80, for one).
      webSerial.addMessage('system', 'Restarting the board to run main.py. What it prints comes next.');
      await webSerial.restartMicroPython();
    } else if (sourceCode.trim()) {
      webSerial.addMessage('system', 'Running the program from the synced project...');
      await webSerial.executeMicroPythonRaw(sourceCode);
    }
  }, [boardConfig?.family, currentBoard, micropythonProjectDirectories, micropythonProjectFiles, reportWrongBoard, sourceCode, webSerial]);

  const handleUploadToBoard = useCallback(async () => {
    openBlockTerminalTab('build');
    clearCompileFeedback();
    if (compileStrategy === 'unsupported' || boardConfig?.uploadTransport === 'unsupported') {
      reportUnsupportedBoardAction('Upload');
      return;
    }

    if (!supportsDeviceFiles && !sketchHasOneProgram()) {
      return;
    }

    // Switching boards in the board menu keeps the connection: still connected to the Uno of the
    // last project, an ESP32 upload would go to the Uno (and blame the ESP32 for not answering).
    // (webSerial is this render's copy: isConnected stays true here after disconnect(), hence the flag.)
    let connected = webSerial.isConnected;
    const stillConnected = connected ? webSerial.connectedBoard : null;
    if (stillConnected?.family && boardConfig?.family && stillConnected.family !== boardConfig.family) {
      webSerial.addMessage('system', `Still connected to the ${stillConnected.name} from before. Disconnecting it so you can pick the ${currentBoard}...`);
      await webSerial.disconnect();
      connected = false;
    }

    if (!connected) {
      // Connect as part of Upload: the browser shows its port list (this click counts as the permission).
      webSerial.addMessage('system', 'Connecting to your board. If a list of ports opens, choose it there (usually a COM port or "USB Serial Device").');
      const connection = await connectBoard();
      if (!connection.connected) {
        // Say why here too: this is the tab the learner is looking at.
        webSerial.addMessage('error', `Upload stopped. ${connection.problem}`);
        return;
      }
      if (!(await checkConnectedBoard(connection.board))) {
        webSerial.addMessage('error', 'Upload stopped: this is not the board the project is for.');
        return;
      }
    }

    if (supportsDeviceFiles) {
      setIsCompiling(true);
      // One turn with the board: a Device panel request waits until the board has restarted, and
      // one already running finishes (and restarts the board) before this upload starts.
      await webSerial.runBoardTask(async () => {
        if (webSerial.baudRate !== MICROPYTHON_BAUD_RATE) {
          // Connected earlier at the terminal's speed: MicroPython only answers at 115200.
          await webSerial.setBaudRate(MICROPYTHON_BAUD_RATE);
        }
        webSerial.addMessage('system', `Saving ${micropythonProjectFiles.length} file(s) on the ${currentBoard}...`);
        // The board's replies while files are saved are not the program's output: keep them out of
        // the Serial Monitor until the board restarts into main.py.
        webSerial.setBoardOutputQuiet(true);
        try {
          await syncMicroPythonProjectToDevice();
        } catch (error) {
          const wrongBoard = /^WRONG_BOARD:(.*)$/.exec((error as Error).message);
          if (wrongBoard) {
            reportWrongBoard(wrongBoard[1]);
            webSerial.addMessage('error', `Upload stopped before anything was saved on the ${wrongBoard[1]}. It is disconnected now: click Upload again and pick the ${currentBoard}.`);
            await webSerial.disconnect();
            return;
          }
          webSerial.addMessage('error', `Upload failed: ${(error as Error).message}`);
          if (picoFirmwareFor(currentBoard) && /did not answer/i.test((error as Error).message)) {
            usePicoInstallStore.getState().openDialog('no-answer');
          } else if (micropythonFirmwareFor(currentBoard) && /did not answer/i.test((error as Error).message)) {
            webSerial.addMessage(
              'system',
              `A new ${currentBoard} usually has no MicroPython on it yet. Click Install MicroPython (in the Device panel on the right, or the Connection tab under the blocks), once per board, then Upload again.`,
            );
          }
        } finally {
          webSerial.setBoardOutputQuiet(false);
          setIsCompiling(false);
        }
      });
      return;
    }

    setIsCompiling(true);
    clearCompileFeedback();
    webSerial.addMessage('system', `Compiling ${arduinoCompileScopeLabel} for ${currentBoard} before upload...`);
    if (boardConfig?.uploadTransport === 'esptool') {
      webSerial.addMessage('system', ESP32_FIRST_COMPILE_NOTE);
    }

    try {
      const res = await apiFetch('/api/compile/arduino', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildArduinoCompilePayload()),
      });
      const data = await safeJson<CompileResponse>(res);
      if (data?.log) data.log = tidyCompileLog(data.log);

      if (res.ok && data?.success && boardConfig?.uploadTransport === 'esptool' && data?.binHex) {
        clearCompileFeedback();
        webSerial.addMessage('system', 'Compilation successful. Starting upload...');
        const uploaded = await webSerial.flashEspProgram(data.binHex, data.binAddress ?? 0, currentBoard);
        if (uploaded) {
          // A fresh connection, as after installing MicroPython: the old one reads nothing back.
          await webSerial.disconnect();
          await connectBoard();
        }
      } else if (res.ok && data?.success && data?.hex) {
        clearCompileFeedback();
        webSerial.addMessage('system', 'Compilation successful. Starting upload...');
        await webSerial.flashArduino(data.hex, currentBoard);
      } else {
        const message = data?.error || (res.ok ? 'Compilation failed. Upload aborted.' : `Compiler API error (status ${res.status}).`);
        setCompileFeedback(extractCompileFeedback(data?.log || data?.error || message, message));
        webSerial.addMessage('error', message);
        const lines = (data?.log || '').split('\n').filter((line) => line.trim().length > 0);
        lines.forEach((line) => webSerial.addMessage('error', line));
      }
    } catch (error) {
      const message = `Compiler API offline at ${API_BASE_URL}: ${(error as Error).message}`;
      setCompileFeedback(extractCompileFeedback(message, message));
      webSerial.addMessage('error', message);
    } finally {
      setIsCompiling(false);
    }
  }, [
    arduinoCompileScopeLabel,
    boardConfig?.family,
    boardConfig?.uploadTransport,
    buildArduinoCompilePayload,
    compileStrategy,
    currentBoard,
    micropythonProjectFiles.length,
    openBlockTerminalTab,
    reportUnsupportedBoardAction,
    reportWrongBoard,
    sketchHasOneProgram,
    supportsDeviceFiles,
    syncMicroPythonProjectToDevice,
    checkConnectedBoard,
    connectBoard,
    webSerial,
    clearCompileFeedback,
    setCompileFeedback,
  ]);

  const handleConnectDevice = useCallback(async () => {
    openBlockTerminalTab('connection');
    if (webSerial.isConnected) {
      await webSerial.disconnect();
      return;
    }
    const connection = await connectBoard();
    if (connection.connected) {
      await checkConnectedBoard(connection.board);
    }
  }, [checkConnectedBoard, connectBoard, openBlockTerminalTab, webSerial]);

  const handleInstallMicroPython = useCallback(async () => {
    if (picoFirmwareFor(currentBoard)) {
      // A Pico installs from its USB drive, step by step in a dialog (PicoInstallDialog).
      usePicoInstallStore.getState().openDialog('manual');
      return;
    }
    openBlockTerminalTab('build');
    if (!webSerial.isConnected) {
      webSerial.addMessage('system', 'Connecting to your board. If a list of ports opens, choose it there (often "CP2102" or "USB-SERIAL CH340").');
      const connection = await connectBoard();
      if (!connection.connected) {
        return;
      }
    }
    setIsCompiling(true);
    try {
      const installed = await webSerial.installMicroPython(currentBoard);
      if (installed) {
        // Start a fresh connection, exactly as Connect does: after esptool has had the port, the
        // old connection reads nothing back (Upload then times out), while a new one works.
        await webSerial.disconnect();
        const connection = await connectBoard();
        if (connection.connected) {
          await checkConnectedBoard(connection.board);
        }
      }
    } finally {
      setIsCompiling(false);
    }
  }, [checkConnectedBoard, connectBoard, currentBoard, openBlockTerminalTab, webSerial]);

  const handleUploadAndSimulate = useCallback(async () => {
    if (!supportsSimulation || !simulationControls) {
      return;
    }

    if (isSimulationActive) {
      simulationControls.stop();
      return;
    }

    let latestSourceCode = sourceCode;
    if (isBlockMode) {
      latestSourceCode = syncBlocklySourceCode();
      if (latestSourceCode !== sourceCode) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
    }

    if (!latestSourceCode.trim()) {
      return;
    }

    await simulationControls.start();

    // The simulator only shows compile errors next to the circuit and the text editor. Put them in
    // Build output too, so a failed run from the Blocks screen never looks like nothing happened.
    const feedback = useSimulationStore.getState().compileFeedback;
    if (feedback) {
      openBlockTerminalTab('build');
      const diagnostics = feedback.diagnostics.map((diagnostic) => diagnostic.raw.trim()).filter(Boolean);
      if (diagnostics.length > 0) {
        webSerial.addMessage('error', 'Simulation did not start: the code did not compile.');
        diagnostics.forEach((line) => webSerial.addMessage('error', line));
      } else {
        webSerial.addMessage('error', `Simulation did not start: ${feedback.message}`);
      }
    }
  }, [isBlockMode, isSimulationActive, openBlockTerminalTab, simulationControls, sourceCode, supportsSimulation, syncBlocklySourceCode, webSerial]);

  useEffect(() => eventBus.on('compile:verify-request', () => { void handleVerify(); }), [eventBus, handleVerify]);
  useEffect(() => eventBus.on('compile:upload-request', () => { void handleUploadToBoard(); }), [eventBus, handleUploadToBoard]);
  useEffect(() => eventBus.on('device:connect-toggle-request', () => { void handleConnectDevice(); }), [eventBus, handleConnectDevice]);
  useEffect(() => eventBus.on('device:install-micropython-request', () => { void handleInstallMicroPython(); }), [eventBus, handleInstallMicroPython]);

  // Desktop app: progress of the ESP32 tools download on the first ESP32 compile (every 10%).
  // Depends only on addMessage (stable): webSerial itself changes with every terminal message.
  const addSerialMessage = webSerial.addMessage;
  useEffect(() => {
    let lastStep = -1;
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void desktopListen<Esp32ToolsProgress>('esp32-tools-progress', (progress) => {
      if (progress.phase === 'unpack') {
        addSerialMessage('system', 'Downloaded the ESP32 tools. Unpacking them (a minute or two)...');
        lastStep = -1;
        return;
      }
      if (progress.total > 0) {
        const step = Math.floor((progress.done / progress.total) * 10) * 10;
        if (step > lastStep) {
          lastStep = step;
          addSerialMessage('system', `Downloading the ESP32 tools: ${step}% (${Math.round(progress.done / 1e6)} of ${Math.round(progress.total / 1e6)} MB)`);
        }
      }
    }).then((stop) => {
      if (cancelled) stop();
      else unlisten = stop;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [addSerialMessage]);
  useEffect(() => eventBus.on('simulation:toggle-request', () => { void handleUploadAndSimulate(); }), [eventBus, handleUploadAndSimulate]);

  return useMemo(
    () => ({
      isCompiling,
      supportsDeviceFiles,
      supportsSimulation,
      boardSupportNote,
      connectForInstall,
      currentBoard,
    }),
    [boardSupportNote, connectForInstall, currentBoard, isCompiling, supportsDeviceFiles, supportsSimulation],
  );
}

export function CompileController({ children, webSerial }: { children: ReactNode; webSerial: WebSerialController }) {
  const value = useCompileFlow(webSerial);
  return (
    <CompileControllerContext.Provider value={value}>
      {children}
      <PicoInstallDialog webSerial={webSerial} board={value.currentBoard} onConnect={value.connectForInstall} />
      <SketchConflictDialog webSerial={webSerial} />
    </CompileControllerContext.Provider>
  );
}

export function useCompileController() {
  const context = useContext(CompileControllerContext);
  if (!context) {
    throw new Error('useCompileController must be used within CompileController');
  }
  return context;
}


