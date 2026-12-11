import { useCallback, useState } from 'react';
import { desktopErrorMessage, desktopInvoke, desktopListen, isDesktopApp } from '@/lib/desktop/runtime';
import { parseIntelHex, uploadProgram } from '@/lib/serial/intelHex';
import { avrdudeProblem, explainUploadError } from '@/lib/serial/uploadErrors';
import { createStkBridge, type StkBridge } from '@/lib/serial/stkBridge';
import STK500 from 'stk500-esm';
import type { SerialMessageSink } from './types';
import type { SerialTransportController } from './useSerialTransport';

interface UseArduinoFlashOptions {
  addMessage: SerialMessageSink;
  transport: Pick<
    SerialTransportController,
    | 'portRef'
    | 'baudRateRef'
    | 'lastBoardOutputAtRef'
    | 'pauseDecodedReadPipeline'
    | 'resumeDecodedReadPipeline'
    | 'reopenPort'
  >;
}

interface BootloaderSettings {
  /** Shown when this attempt runs, e.g. "old bootloader". */
  label?: string;
  baudRate: number;
}

const ATMEGA328P = { signature: new Uint8Array([0x1e, 0x95, 0x0f]), pageSize: 128 };

/**
 * STK500v1 boards and the bootloader speeds to try, in order. Nano clones often still have the
 * "old bootloader", which listens at 57600 baud instead of 115200.
 */
const STK500_BOARDS: Record<string, BootloaderSettings[]> = {
  // A second try covers a reset that lands a moment too early or late.
  'Arduino Uno': [{ baudRate: 115200 }, { label: 'second try', baudRate: 115200 }],
  'Arduino Nano': [{ baudRate: 115200 }, { label: 'old bootloader', baudRate: 57600 }],
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** How long a just-uploaded program may stay silent before the monitor says that is normal. */
const QUIET_PROGRAM_NOTICE_MS = 4000;
/** After avrdude: how long to wait for the program's first output before restarting it ourselves. */
const RESTART_WAIT_MS = 2000;

interface AvrFlashOutcome {
  success: boolean;
  log: string;
}

interface AvrFlashProgress {
  phase: 'connecting' | 'writing' | 'verifying' | 'done';
  percent: number;
}

export function useArduinoFlash({ addMessage, transport }: UseArduinoFlashOptions) {
  const [isFlashing, setIsFlashing] = useState(false);

  /** Resets the board into its bootloader and sends the program at one bootloader speed. */
  const flashOnce = useCallback(
    async (hexData: string, settings: BootloaderSettings) => {
      let keepReadingBridge = true;
      let rawReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      let rawWriter: WritableStreamDefaultWriter<Uint8Array> | undefined;
      let streamBridge: StkBridge | null = null;
      let readError = '';

      const releaseRawStreams = async () => {
        keepReadingBridge = false;
        streamBridge?.destroy();
        await rawReader?.cancel().catch(() => undefined);
        try {
          rawReader?.releaseLock();
        } catch {
          // Already released.
        }
        try {
          rawWriter?.releaseLock();
        } catch {
          // Already released.
        }
      };

      try {
        const port = transport.portRef.current;
        if (!port) {
          throw new Error('Port disappeared before flashing could start.');
        }

        // Same order as the official uploader (avrdude's "arduino" programmer): open the port at the
        // bootloader speed first, then reset the board through DTR/RTS on that open port. Reopening
        // after the reset can reset the board again at an unknown moment and miss its ~1 s window.
        await transport.reopenPort(settings.baudRate);

        const flashingPort = transport.portRef.current;
        if (!flashingPort?.readable || !flashingPort.writable) {
          throw new Error('Serial port is not ready for flashing.');
        }

        rawReader = flashingPort.readable.getReader();
        rawWriter = flashingPort.writable.getWriter();
        const writer = rawWriter;
        const reader = rawReader;

        const bridge = createStkBridge((bytes) => writer.write(bytes));
        streamBridge = bridge;

        // Bytes from before the reset (the old program printing) would confuse the first sync.
        let discardIncoming = true;
        void (async () => {
          while (keepReadingBridge) {
            try {
              const { value, done } = await reader.read();
              if (done) break;
              if (value && !discardIncoming) bridge.deliver(value);
            } catch (error) {
              readError = (error as Error)?.message || String(error);
              break;
            }
          }
        })();

        const portWithSignals = flashingPort as SerialPort & {
          setSignals?: (signals: { dataTerminalReady: boolean; requestToSend: boolean }) => Promise<void>;
        };
        await portWithSignals.setSignals?.({ dataTerminalReady: false, requestToSend: false });
        await sleep(250);
        await portWithSignals.setSignals?.({ dataTerminalReady: true, requestToSend: true });
        await sleep(50);
        discardIncoming = false;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the library types expect a Node stream
        const stk = new STK500(bridge.stream as any, { name: 'Arduino', baudRate: settings.baudRate, ...ATMEGA328P, timeout: 400 }, { quiet: true });
        let lastReported = -1;
        // Our own HEX reader and page loop, not stk.bootload(): the library read only the first
        // 8 KB of the program and never compared what it read back.
        await uploadProgram(stk, parseIntelHex(hexData), ATMEGA328P.pageSize, (status, percentage) => {
          const step = Math.floor(percentage / 25) * 25;
          if (step > lastReported) {
            lastReported = step;
            addMessage('system', `Upload progress: ${status} ${step}%`);
          }
        });
      } catch (error) {
        const wire = streamBridge?.wire ?? { sent: 0, received: 0, firstBytes: [] };
        const bytes = wire.firstBytes.map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
        const detail = `sent ${wire.sent} bytes, received ${wire.received}${bytes ? ` (${bytes})` : ''}${readError ? `, read error: ${readError}` : ''}`;
        throw new Error(`${(error as Error).message} [${detail}]`);
      } finally {
        await releaseRawStreams();
      }
    },
    [addMessage, transport]
  );

  /**
   * Desktop app: avrdude (installed with the Arduino AVR tools, what the Arduino IDE runs) opens the
   * port itself, restarts the board, writes the program and reads it all back. The app's own handle
   * on the port must be closed first. Progress shows as the same messages as the browser's uploader.
   */
  const flashWithAvrdude = useCallback(
    async (hexData: string, settings: BootloaderSettings, path: string) => {
      let lastReported = -1;
      const report = (status: string, percentage: number) => {
        const step = Math.floor(percentage / 25) * 25;
        if (step > lastReported) {
          lastReported = step;
          addMessage('system', `Upload progress: ${status} ${step}%`);
        }
      };
      const stopListening = await desktopListen<AvrFlashProgress>('avr-flash-progress', ({ phase, percent }) => {
        if (phase === 'connecting') report('Syncing', 0);
        else if (phase === 'writing') report('Uploading', percent / 2);
        else if (phase === 'verifying') report('Verifying', 50 + percent * 0.45);
      });
      try {
        let outcome: AvrFlashOutcome;
        try {
          outcome = await desktopInvoke<AvrFlashOutcome>('avr_flash', { path, hex: hexData, baudRate: settings.baudRate });
        } catch (error) {
          throw new Error(desktopErrorMessage(error, 'The upload could not start.'));
        }
        if (!outcome.success) throw new Error(avrdudeProblem(outcome.log));
        report('Complete', 100);
      } finally {
        stopListening();
      }
    },
    [addMessage]
  );

  /** Uploads a compiled program. Returns true when the board accepted it. */
  const flashArduino = useCallback(
    async (hexData: string, board = 'Arduino Uno') => {
      if (typeof window === 'undefined' || !('serial' in navigator)) {
        return false;
      }

      const port = transport.portRef.current;
      if (!port) {
        addMessage('error', 'Cannot upload: no board is connected.');
        return false;
      }
      // The desktop app runs avrdude; the browser uses its own STK500 code (flashOnce).
      const nativePath = (port as unknown as { nativePath?: string }).nativePath;
      const avrdudePath = isDesktopApp() && nativePath ? nativePath : null;

      const attempts = STK500_BOARDS[board] ?? STK500_BOARDS['Arduino Uno'];
      let lastError: Error | null = null;
      let uploaded = false;

      setIsFlashing(true);
      addMessage('system', `Uploading to the ${board}...`);
      await transport.pauseDecodedReadPipeline();

      try {
        if (avrdudePath) await port.close();
        for (const settings of attempts) {
          try {
            if (settings.label) {
              addMessage('system', settings.label === 'second try' ? 'No answer yet. Resetting the board and trying once more...' : `Trying again for a board with the ${settings.label} (${settings.baudRate} baud)...`);
            }
            if (avrdudePath) await flashWithAvrdude(hexData, settings, avrdudePath);
            else await flashOnce(hexData, settings);
            addMessage('system', 'Done uploading.');
            uploaded = true;
            return true;
          } catch (error) {
            lastError = error as Error;
            // avrdude could not open the port (another program has it, or the board is unplugged) or is
            // missing: another try would only fail the same way, under a misleading "No answer yet".
            if (avrdudePath && /cannot open port|not installed/i.test(lastError.message)) break;
          }
        }

        addMessage('error', explainUploadError(lastError?.message ?? 'unknown error', board));
        // For whoever helps the learner: what the uploader saw.
        addMessage('system', `Upload details: ${lastError?.message ?? 'unknown error'}`);
        return false;
      } finally {
        // Back to the Serial Monitor at the learner's baud rate.
        try {
          if (transport.portRef.current) {
            const reopenedAt = Date.now();
            // After avrdude, Windows can take a moment to hand the port back.
            for (let tries = avrdudePath ? 8 : 1; ; tries -= 1) {
              try {
                await transport.reopenPort(transport.baudRateRef.current);
                break;
              } catch (error) {
                if (tries <= 1) throw error;
                await sleep(400);
              }
            }
            await transport.resumeDecodedReadPipeline();
            if (uploaded) {
              addMessage('system', `Your program is running on the ${board}. What it prints appears below.`);
              // The program starts the moment the upload ends, while the monitor is not listening at its
              // speed: what setup() prints first arrives garbled or not at all. Restart it now that the
              // monitor listens, as the Arduino IDE's Serial Monitor does. After avrdude, reopening the
              // port usually restarts the board already: then a second restart would run setup() twice
              // (its first lines cut off), so it only happens if the program has said nothing yet.
              let restart = true;
              if (avrdudePath) {
                const deadline = Date.now() + RESTART_WAIT_MS;
                while (Date.now() < deadline && transport.lastBoardOutputAtRef.current < reopenedAt) {
                  await sleep(100);
                }
                restart = transport.lastBoardOutputAtRef.current < reopenedAt;
              }
              const port = transport.portRef.current as SerialPort & {
                setSignals?: (signals: { dataTerminalReady: boolean; requestToSend: boolean }) => Promise<void>;
              };
              if (restart) {
                try {
                  await port.setSignals?.({ dataTerminalReady: false, requestToSend: false });
                  await sleep(100);
                  await port.setSignals?.({ dataTerminalReady: true, requestToSend: true });
                } catch {
                  // The program still runs; only its first lines may be missing.
                }
              }
              // A program that prints nothing (or only when a button, sensor or remote is used) left the
              // monitor looking stuck after "Done uploading": say that this is normal.
              const runningSince = restart ? Date.now() : reopenedAt;
              const portAfterUpload = transport.portRef.current;
              setTimeout(() => {
                if (transport.portRef.current !== portAfterUpload || transport.lastBoardOutputAtRef.current >= runningSince) return;
                addMessage(
                  'system',
                  `Nothing printed yet. That is normal if your program only prints when something happens (a button, a sensor, a remote) or does not use Serial. If it should print, check that its Serial.begin() speed matches Baud above (${transport.baudRateRef.current}).`,
                );
              }, QUIET_PROGRAM_NOTICE_MS);
            }
          }
        } catch {
          addMessage('error', 'The Serial Monitor could not reconnect after the upload. Click Connect to open it again.');
        }
        setIsFlashing(false);
      }
    },
    [addMessage, flashOnce, flashWithAvrdude, transport]
  );

  return {
    isFlashing,
    flashArduino,
  };
}
