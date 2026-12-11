import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { SerialChunkListener, SerialMessageSink, SerialPartialLineSink } from './types';
import { BOARD_USB_VENDOR_IDS, isBoardUsbVendor } from '@/lib/serial/boardUsbIds';
import { describeUsbBoard, type UsbBoardDescription, type UsbBoardFamily } from '@/lib/serial/boardIdentity';
import { createTroubleWatcher } from '@/lib/serial/boardTroubleHints';

export type ConnectResult =
  | { connected: true; board: UsbBoardDescription }
  | {
      connected: false;
      problem: string;
      /** The port list was closed without picking a board (a new Pico is never in it). */
      cancelled?: boolean;
      /** Desktop app: the learner picked a Pico waiting in install mode (it needs MicroPython first). */
      installMode?: boolean;
    };

export interface SerialTransportController {
  isConnected: boolean;
  /** What the connected board is, in words (null when nothing is connected). */
  connectedBoard: UsbBoardDescription | null;
  /** Replaces the board's name once the board has said exactly what it is (MicroPython does). */
  nameConnectedBoard: (name: string) => void;
  /** Keeps the board's replies out of the Serial Monitor while the IDE talks to it (saving files). */
  setBoardOutputQuiet: (quiet: boolean) => void;
  baudRate: number;
  portRef: MutableRefObject<SerialPort | null>;
  readerRef: MutableRefObject<ReadableStreamDefaultReader<string> | null>;
  writerRef: MutableRefObject<WritableStreamDefaultWriter<Uint8Array> | null>;
  textDecoderRef: MutableRefObject<TextDecoderStream | null>;
  baudRateRef: MutableRefObject<number>;
  /** When the board last sent anything for the Serial Monitor (Date.now()), 0 if never. */
  lastBoardOutputAtRef: MutableRefObject<number>;
  keepReadingRef: MutableRefObject<boolean>;
  pipeAbortControllerRef: MutableRefObject<AbortController | null>;
  pipeToPromiseRef: MutableRefObject<Promise<void> | null>;
  /**
   * Asks the learner to pick a port and opens it. On failure, `problem` says what to do. With
   * `family`, a board used before is only reused when it can be that kind of board.
   */
  connect: (baudRate?: number, family?: UsbBoardFamily | null) => Promise<ConnectResult>;
  disconnect: () => Promise<void>;
  setBaudRate: (baudRate: number) => Promise<void>;
  /** Sends a line typed in the Serial Monitor, followed by `lineEnding` (a newline unless chosen otherwise). */
  writeText: (text: string, lineEnding?: string) => Promise<void>;
  writeBytes: (data: Uint8Array) => Promise<void>;
  setChunkListener: (listener: SerialChunkListener) => void;
  pauseDecodedReadPipeline: () => Promise<void>;
  resumeDecodedReadPipeline: () => Promise<void>;
  reopenPort: (baudRate: number) => Promise<void>;
  /**
   * Restarts an ESP32/ESP8266 board through its auto-reset lines (EN pulled low by RTS, BOOT left
   * high by DTR), so it starts its program normally: not held in reset, not left in install mode.
   */
  restartEspBoard: () => Promise<void>;
  /**
   * Restarts the connected board from the Serial Monitor, without unplugging it: an ESP board
   * through its EN/BOOT lines, an Arduino by switching DTR off and on (its auto-reset).
   */
  resetBoard: (family: 'arduino' | 'esp' | 'raspberry' | null) => Promise<boolean>;
}

interface UseSerialTransportOptions {
  addMessage: SerialMessageSink;
  /** Shows text the board printed without a newline yet (progress dots, a prompt). */
  showPartialLine?: SerialPartialLineSink;
}

function normalizeBaudRate(value: number) {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 9600;
}

export function useSerialTransport({ addMessage, showPartialLine }: UseSerialTransportOptions): SerialTransportController {
  const [isConnected, setIsConnected] = useState(false);
  const [connectedBoard, setConnectedBoard] = useState<UsbBoardDescription | null>(null);
  const [baudRate, setBaudRateState] = useState(9600);
  const portRef = useRef<SerialPort | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<string> | null>(null);
  const writerRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const textDecoderRef = useRef<TextDecoderStream | null>(null);
  const baudRateRef = useRef(9600);
  const keepReadingRef = useRef(true);
  const pipeAbortControllerRef = useRef<AbortController | null>(null);
  const pipeToPromiseRef = useRef<Promise<void> | null>(null);
  const chunkListenerRef = useRef<SerialChunkListener>(null);
  /** After a cancelled pick, the next list shows every port (for boards with unusual USB chips). */
  const showAllPortsNextRef = useRef(false);
  /** While true, what the board sends goes to the chunk listener only, not the Serial Monitor. */
  const quietRef = useRef(false);
  const lastBoardOutputAtRef = useRef(0);
  /** The write in progress: the next one waits for it. */
  const writeChainRef = useRef<Promise<void>>(Promise.resolve());
  /** Bumped by Connect and Disconnect: a wait for an unplugged board to come back then stops. */
  const reconnectTokenRef = useRef(0);
  /** Explains a power dip, crash or boot loop the board reports in its output. */
  const troubleWatcherRef = useRef(createTroubleWatcher());

  const readLoop = useCallback(async () => {
    let lineBuffer = '';
    let partialTimer: ReturnType<typeof setTimeout> | null = null;

    while (portRef.current?.readable && keepReadingRef.current && readerRef.current) {
      try {
        const { value, done } = await readerRef.current.read();
        if (done) {
          break;
        }

        if (!value) {
          continue;
        }

        chunkListenerRef.current?.(value);

        if (quietRef.current) {
          // The IDE is talking to the board (saving files): its replies are not the program's output.
          lineBuffer = '';
          if (partialTimer) {
            clearTimeout(partialTimer);
            partialTimer = null;
          }
          continue;
        }

        lastBoardOutputAtRef.current = Date.now();
        lineBuffer += value;
        const lines = lineBuffer.split('\n');
        lineBuffer = lines.pop() ?? '';

        lines.forEach((line) => {
          if (line.trim() !== '' || line === '\r') {
            addMessage('app', line.replace(/\r$/, ''));
            const hint = troubleWatcherRef.current(line);
            if (hint) addMessage('system', hint.text);
          }
        });

        // Text without a newline yet (a dot a second while Wi-Fi connects, the ">>>" prompt) would
        // otherwise stay hidden until the line ends. Show it once the board pauses.
        if (partialTimer) {
          clearTimeout(partialTimer);
          partialTimer = null;
        }
        if (showPartialLine && lineBuffer.trim() !== '') {
          partialTimer = setTimeout(() => {
            partialTimer = null;
            showPartialLine(lineBuffer.replace(/\r$/, ''));
          }, 150);
        }
      } catch (error) {
        if (keepReadingRef.current) {
          addMessage('error', `Read error: ${(error as Error).message}`);
        }
        break;
      }
    }
    if (partialTimer) {
      clearTimeout(partialTimer);
    }
  }, [addMessage, showPartialLine]);

  const pauseDecodedReadPipeline = useCallback(async () => {
    keepReadingRef.current = false;

    const activeReader = readerRef.current;
    readerRef.current = null;

    if (activeReader) {
      await activeReader.cancel().catch(() => undefined);
      try {
        activeReader.releaseLock();
      } catch {
        // Ignore stale reader locks while pausing the line reader.
      }
    }

    const pipeAbortController = pipeAbortControllerRef.current;
    pipeAbortControllerRef.current = null;
    if (pipeAbortController) {
      pipeAbortController.abort();
    }

    const pipeToPromise = pipeToPromiseRef.current;
    pipeToPromiseRef.current = null;
    if (pipeToPromise) {
      await pipeToPromise.catch(() => undefined);
    }

    textDecoderRef.current = null;

    if (writerRef.current) {
      try {
        writerRef.current.releaseLock();
      } catch {
        // Ignore stale writer locks while pausing the line reader.
      }
      writerRef.current = null;
    }
  }, []);

  const resumeDecodedReadPipeline = useCallback(async () => {
    const port = portRef.current;
    if (!port?.readable) {
      return;
    }

    keepReadingRef.current = true;

    const textDecoder = new TextDecoderStream();
    const abortController = new AbortController();
    pipeAbortControllerRef.current = abortController;

    const pipeToPromise = port.readable
      .pipeTo(textDecoder.writable, { signal: abortController.signal })
      .catch(() => undefined)
      .finally(() => {
        if (pipeToPromiseRef.current === pipeToPromise) {
          pipeToPromiseRef.current = null;
        }
      });
    pipeToPromiseRef.current = pipeToPromise;
    readerRef.current = textDecoder.readable.getReader();
    textDecoderRef.current = textDecoder;

    void readLoop();
  }, [readLoop]);

  const reopenPort = useCallback(async (nextBaudRate: number) => {
    const port = portRef.current;
    if (!port) {
      throw new Error('Port not available.');
    }

    await port.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await port.open({ baudRate: nextBaudRate });
  }, []);

  /** A board picked before reconnects straight away; otherwise the browser shows its port list. */
  const chooseBoardPort = useCallback(async (family?: UsbBoardFamily | null) => {
    // An Uno used for the last project is not reused for an ESP32 project: the list opens instead.
    const remembered = (await navigator.serial.getPorts()).filter((port) => {
      const info = port.getInfo();
      if (!isBoardUsbVendor(info.usbVendorId)) return false;
      const kind = describeUsbBoard(info).family;
      // A Pico always says it is one (its own USB IDs); a CP210x or CH340 chip could be an ESP32
      // or an Uno copy, so it is reused for those projects but never for a Pico project.
      if (family === 'raspberry') return kind === 'raspberry';
      return !family || !kind || kind === family;
    });
    if (remembered.length === 1) {
      return remembered[0];
    }

    const showAll = showAllPortsNextRef.current;
    showAllPortsNextRef.current = false;
    return navigator.serial.requestPort(
      { filters: showAll ? [] : BOARD_USB_VENDOR_IDS.map((usbVendorId) => ({ usbVendorId })) }
    );
  }, []);

  const connect = useCallback(async (requestedBaudRate?: number, family?: UsbBoardFamily | null): Promise<ConnectResult> => {
    const fail = (problem: string, extra: { cancelled?: boolean; installMode?: boolean } = {}): ConnectResult => {
      addMessage('error', problem);
      return { connected: false, problem, ...extra };
    };

    if (!(typeof navigator !== 'undefined' && 'serial' in navigator)) {
      return fail('This browser cannot connect to boards. Open Sticial Studio in Chrome or Edge, or use the desktop app.');
    }

    const nextBaudRate = normalizeBaudRate(requestedBaudRate ?? baudRateRef.current);
    reconnectTokenRef.current += 1;

    const askedAt = Date.now();
    try {
      const port = await chooseBoardPort(family);
      await port.open({ baudRate: nextBaudRate });

      portRef.current = port;
      // A write stuck on the last board (unplugged mid-write) must not hold up this one.
      writeChainRef.current = Promise.resolve();
      baudRateRef.current = nextBaudRate;
      setBaudRateState(nextBaudRate);
      setIsConnected(true);

      await resumeDecodedReadPipeline();

      const board = describeUsbBoard(port.getInfo());
      setConnectedBoard(board);
      addMessage('system', `Connected: ${board.name}.`);
      return { connected: true, board };
    } catch (error) {
      const serialError = error as Error;
      if (serialError.name === 'NotFoundError' && Date.now() - askedAt < 400) {
        // Refused faster than anyone could click: this window never showed the board list.
        return fail('This window cannot show the list of boards. Open Sticial Studio in Chrome or Edge, or use the desktop app, to connect a board.');
      }
      if (serialError.name === 'InstallModeError') {
        addMessage('system', 'The Pico is in install mode: it needs MicroPython before it can connect.');
        return { connected: false, problem: 'The Pico needs MicroPython first.', installMode: true };
      }
      if (serialError.name === 'NotFoundError') {
        showAllPortsNextRef.current = true;
        return fail(
          'No board was chosen. In the list, pick your board (for example "Arduino Uno (COM9)" or "USB-SERIAL CH340"). If it is not in the list, check the USB cable and try again: the next list shows every port.',
          { cancelled: true },
        );
      }
      if (serialError.name === 'NetworkError' || serialError.name === 'InvalidStateError') {
        return fail('The board is busy: another program is using it. Close the Sticial Studio app, other tabs connected to the board, the Arduino IDE or Thonny, then try again.');
      }
      return fail(`Could not connect to the board: ${serialError.message}`);
    }
  }, [addMessage, chooseBoardPort, resumeDecodedReadPipeline]);

  const disconnect = useCallback(async () => {
    keepReadingRef.current = false;
    reconnectTokenRef.current += 1;

    try {
      await pauseDecodedReadPipeline();

      const port = portRef.current;
      portRef.current = null;
      // Already closed (an uploader handed it back closed, or the board is gone): nothing to undo.
      await port?.close().catch(() => undefined);

      setIsConnected(false);
      setConnectedBoard(null);
      addMessage('system', 'Disconnected from the board.');
    } catch (error) {
      addMessage('error', `Disconnect error: ${(error as Error).message}`);
    }
  }, [addMessage, pauseDecodedReadPipeline]);

  const setBaudRate = useCallback(async (nextValue: number) => {
    const nextBaudRate = normalizeBaudRate(nextValue);
    const previousBaudRate = baudRateRef.current;

    if (nextBaudRate === previousBaudRate) {
      return;
    }

    baudRateRef.current = nextBaudRate;
    setBaudRateState(nextBaudRate);

    if (!portRef.current || !isConnected) {
      addMessage('system', `Baud rate set to ${nextBaudRate} for the next connection.`);
      return;
    }

    try {
      await pauseDecodedReadPipeline();
      await reopenPort(nextBaudRate);
      await resumeDecodedReadPipeline();
      addMessage('system', `Switched serial connection to ${nextBaudRate} baud.`);
    } catch (error) {
      baudRateRef.current = previousBaudRate;
      setBaudRateState(previousBaudRate);

      try {
        await reopenPort(previousBaudRate);
        await resumeDecodedReadPipeline();
      } catch {
        // Best-effort recovery only.
      }

      addMessage('error', `Baud rate change failed: ${(error as Error).message}`);
    }
  }, [addMessage, isConnected, pauseDecodedReadPipeline, reopenPort, resumeDecodedReadPipeline]);

  const writeBytes = useCallback((data: Uint8Array) => {
    // One write at a time: a second writer while the first holds the stream fails ("locked").
    const run = writeChainRef.current.then(async () => {
      if (!portRef.current?.writable) {
        addMessage('error', 'Port not writable or not connected.');
        return;
      }

      try {
        const writer = portRef.current.writable.getWriter();
        writerRef.current = writer;
        await writer.write(data);
        writer.releaseLock();
        writerRef.current = null;
      } catch (error) {
        addMessage('error', `WriteBytes error: ${(error as Error).message}`);
      }
    });
    writeChainRef.current = run;
    return run;
  }, [addMessage]);

  const writeText = useCallback(async (text: string, lineEnding: string = '\n') => {
    const encoder = new TextEncoder();
    await writeBytes(encoder.encode(`${text}${lineEnding}`));
    addMessage('sent', text);
  }, [addMessage, writeBytes]);

  const setBoardOutputQuiet = useCallback((quiet: boolean) => {
    quietRef.current = quiet;
    if (quiet) {
      showPartialLine?.(''); // a waiting ">>>" prompt is about to be stale
    }
  }, [showPartialLine]);

  const nameConnectedBoard = useCallback((name: string) => {
    setConnectedBoard((board) => (board ? { ...board, name } : board));
  }, []);

  const setChunkListener = useCallback((listener: SerialChunkListener) => {
    chunkListenerRef.current = listener;
  }, []);

  useEffect(() => {
    const handleDisconnect = (event: Event) => {
      // The browser reports every board it knows being unplugged, connected or not. Only the one in
      // use matters (a Pico restarting into its install mode, for one, is not an error here).
      // Chrome sends the event from the port itself; the desktop app's bridge sends it from
      // navigator.serial, and only for the open port.
      const fromAnotherPort = event.target !== event.currentTarget && event.target !== portRef.current;
      if (!portRef.current || fromAnotherPort) {
        return;
      }
      const lostPort = portRef.current;
      // False while an upload or install has the port: the uploader reports what went wrong.
      const wasMonitoring = keepReadingRef.current;
      setIsConnected(false);
      setConnectedBoard(null);
      keepReadingRef.current = false;
      portRef.current = null;
      readerRef.current = null;
      writerRef.current = null;
      textDecoderRef.current = null;
      pipeAbortControllerRef.current = null;
      pipeToPromiseRef.current = null;
      if (!wasMonitoring) {
        addMessage('error', 'The board was disconnected. Check the USB cable, then connect again.');
        return;
      }
      // Boards often drop off USB for a moment and come straight back: a power dip when a motor or
      // Wi-Fi starts, or an ESP32-S3/C3 restarting on its own USB. Wait for it, then carry on.
      addMessage('system', 'The board dropped off USB. Waiting a few seconds for it to come back...');
      void waitForBoardToReturn(lostPort, baudRateRef.current);
    };

    const waitForBoardToReturn = async (lostPort: SerialPort, baud: number) => {
      const token = (reconnectTokenRef.current += 1);
      const stillWanted = () => token === reconnectTokenRef.current && !portRef.current;
      const lostPath = (lostPort as unknown as { nativePath?: string }).nativePath;
      const lostInfo = lostPort.getInfo();
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        if (!stillWanted()) return;
        const ports = await navigator.serial.getPorts().catch(() => [] as SerialPort[]);
        const sameBoard = ports.filter((port) => {
          if (port === lostPort) return true;
          if (lostPath) return (port as unknown as { nativePath?: string }).nativePath === lostPath;
          const info = port.getInfo();
          return info.usbVendorId === lostInfo.usbVendorId && info.usbProductId === lostInfo.usbProductId && !port.readable;
        });
        // Two boards of the same kind: no way to tell which one came back, so let the learner pick.
        if (sameBoard.length !== 1) continue;
        const port = sameBoard[0];
        try {
          await port.open({ baudRate: baud });
        } catch {
          continue; // Listed a moment before it can be opened.
        }
        if (!stillWanted()) {
          await port.close().catch(() => undefined);
          return;
        }
        portRef.current = port;
        writeChainRef.current = Promise.resolve();
        setIsConnected(true);
        await resumeDecodedReadPipeline();
        const board = describeUsbBoard(port.getInfo());
        setConnectedBoard(board);
        addMessage('system', `Reconnected: ${board.name}. It restarted, so its program started again from the beginning.`);
        return;
      }
      if (!stillWanted()) return;
      addMessage(
        'error',
        'The board was disconnected and did not come back. Check the USB cable, then connect again. If this keeps happening once your circuit is connected, the circuit may draw more power than USB gives (motors, servos, LED strips, a relay): power those parts separately, or try a short data cable or another USB port.',
      );
    };

    if (typeof navigator !== 'undefined' && 'serial' in navigator) {
      navigator.serial.addEventListener('disconnect', handleDisconnect);
    }

    return () => {
      if (typeof navigator !== 'undefined' && 'serial' in navigator) {
        navigator.serial.removeEventListener('disconnect', handleDisconnect);
      }
      reconnectTokenRef.current += 1;
    };
  }, [addMessage, resumeDecodedReadPipeline]);

  const restartEspBoard = useCallback(async () => {
    const port = portRef.current as (SerialPort & {
      setSignals?: (signals: { dataTerminalReady?: boolean; requestToSend?: boolean }) => Promise<void>;
    }) | null;
    if (!port?.setSignals) return;
    try {
      // RTS on by itself holds EN (reset) low; with both off the board runs, with BOOT released.
      await port.setSignals({ dataTerminalReady: false, requestToSend: true });
      await new Promise((resolve) => setTimeout(resolve, 120));
      await port.setSignals({ dataTerminalReady: false, requestToSend: false });
      // MicroPython takes about a second to start and run main.py, which Upload then stops.
      await new Promise((resolve) => setTimeout(resolve, 1200));
    } catch {
      // Boards without the reset circuit simply keep running.
    }
  }, []);

  const resetBoard = useCallback(async (family: 'arduino' | 'esp' | 'raspberry' | null) => {
    const port = portRef.current as (SerialPort & {
      setSignals?: (signals: { dataTerminalReady?: boolean; requestToSend?: boolean }) => Promise<void>;
    }) | null;
    if (!port?.setSignals) return false;
    try {
      if (family === 'esp') {
        // RTS on by itself holds EN (reset) low; with both off the board runs normally.
        await port.setSignals({ dataTerminalReady: false, requestToSend: true });
        await new Promise((resolve) => setTimeout(resolve, 120));
        await port.setSignals({ dataTerminalReady: false, requestToSend: false });
      } else {
        // Arduino boards restart when DTR comes on (through a capacitor to RESET). A Pico ignores it.
        await port.setSignals({ dataTerminalReady: false, requestToSend: false });
        await new Promise((resolve) => setTimeout(resolve, 120));
        await port.setSignals({ dataTerminalReady: true, requestToSend: true });
      }
      return true;
    } catch {
      return false;
    }
  }, []);

  // One object for as long as nothing in it changes. A new object every render made everything
  // built on it change every render too: the Device panel's file list then asked the board again
  // after every line the Serial Monitor showed, and each answer was another line (a loop that
  // flooded the board and the monitor).
  return useMemo(() => ({
    isConnected,
    connectedBoard,
    nameConnectedBoard,
    setBoardOutputQuiet,
    baudRate,
    portRef,
    readerRef,
    writerRef,
    textDecoderRef,
    baudRateRef,
    lastBoardOutputAtRef,
    keepReadingRef,
    pipeAbortControllerRef,
    pipeToPromiseRef,
    connect,
    disconnect,
    setBaudRate,
    writeText,
    writeBytes,
    setChunkListener,
    pauseDecodedReadPipeline,
    resumeDecodedReadPipeline,
    reopenPort,
    restartEspBoard,
    resetBoard,
  }), [isConnected, connectedBoard, nameConnectedBoard, setBoardOutputQuiet, baudRate, connect, disconnect, setBaudRate, writeText, writeBytes, setChunkListener, pauseDecodedReadPipeline, resumeDecodedReadPipeline, reopenPort, restartEspBoard, resetBoard]);
}
