import { useCallback, useState } from 'react';
import type { SerialMessageSink } from './types';
import type { SerialTransportController } from './useSerialTransport';
import { chipMatchesFirmware, espFirmwareFor, type EspFirmware } from '@/lib/serial/micropythonFirmware';
import { desktopErrorMessage, desktopInvoke, desktopListen, isDesktopApp } from '@/lib/desktop/runtime';

interface UseMicroPythonInstallOptions {
  addMessage: SerialMessageSink;
  transport: Pick<
    SerialTransportController,
    'portRef' | 'baudRateRef' | 'setBaudRate' | 'pauseDecodedReadPipeline' | 'resumeDecodedReadPipeline'
  >;
}

/** MicroPython's prompt speed, and the usual Serial.begin speed on an ESP32: the port is left open at it. */
export const MICROPYTHON_BAUD_RATE = 115200;
/** Writing speed once esptool's helper runs on the chip (the CP2102 and CH340 both manage it). */
const FLASH_BAUD_RATE = 460800;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A board that sent nothing at all while being restarted: no software can upload to it. */
const SILENT_BOARD_MESSAGE =
  'The board sent nothing back, not even its start-up messages. Try another USB cable (some only charge) and another USB port. If it stays silent, the board may be faulty: try another board.';

/** Pins that decide how an ESP32 starts: wires on them can keep it out of install mode. */
const STRAPPING_PIN_ADVICE =
  'If your circuit is connected, something wired to GPIO 0, 2, 12 or 15 may be stopping it: these pins decide how the ESP32 starts. Unplug the wires from those pins, upload, then plug them back (or move them to other pins).';

/** A board that drops off USB while it is written is usually short of power, or on a poor cable. */
const POWER_ADVICE =
  'The board dropped off USB while it was being written. This usually means the circuit draws more power than the USB port gives (motors, servos, LED strips, a relay) or the cable is thin or long. Unplug power-hungry parts or the wire to 5V/VIN, use a short data cable or another USB port on the computer, then try again.';

/** Turns esptool errors into what a learner can do about them. `action` is the button to press again. */
export function explainFlashError(message: string, action: string) {
  if (/No serial data received/i.test(message)) {
    return SILENT_BOARD_MESSAGE;
  }
  if (/brownout/i.test(message)) {
    return POWER_ADVICE;
  }
  if (/Access is denied|Access denied|busy|in use|NetworkError|PermissionError/i.test(message)) {
    return 'The board is busy: another program is using it. Close the Arduino IDE, Thonny or other tabs connected to the board, then try again.';
  }
  if (/Wrong boot mode|boot mode detected/i.test(message)) {
    return `The board restarted but did not go into its install mode. ${STRAPPING_PIN_ADVICE} Or hold down the BOOT button, click ${action} again, and let go when the progress starts.`;
  }
  if (/Failed to connect|Timeout|timed out|sync|Invalid head of packet/i.test(message)) {
    if (/Writing at|Compressed \d+ bytes/i.test(message)) {
      return POWER_ADVICE;
    }
    return `The board did not go into its install mode. Hold down the BOOT button on the board, click ${action} again, and let go of BOOT when the progress starts. ${STRAPPING_PIN_ADVICE}`;
  }
  if (/lost|disconnect|FileNotFoundError|could not open port|does not recognize|ClearCommError|WriteFile failed|device not configured|Serial exception/i.test(message)) {
    return POWER_ADVICE;
  }
  return `Writing to the board stopped (${message}). Unplug the board, plug it back in and try again.`;
}

/**
 * Restart timings tried in turn (browser uploads). Many ESP32 boards' auto-restart circuits only
 * catch the default timing some of the time; Espressif's esptool needs several tries on them
 * too. Each round holds the board in reset longer and keeps it in install mode longer while it
 * starts. Each round makes up to 7 attempts, alternating its two timings.
 */
const RESET_ROUNDS: Array<{ hold: number; release: [number, number] }> = [
  { hold: 100, release: [50, 550] },
  { hold: 250, release: [100, 900] },
  { hold: 500, release: [200, 1400] },
];

type SignalTransport = { setSignals: (dtr: boolean, rts: boolean) => Promise<void> };

/** esptool's classic restart (EN low, then IO0 low while EN rises) with this round's timings. */
class TimedClassicReset {
  constructor(
    private readonly transport: SignalTransport,
    private readonly hold: number,
    private readonly release: number,
  ) {}

  async reset() {
    await this.transport.setSignals(false, true); // EN low: hold the chip in reset
    await sleep(this.hold);
    await this.transport.setSignals(true, false); // IO0 low while EN rises: start in install mode
    await sleep(this.release);
    await this.transport.setSignals(false, false);
  }
}

type FlashOutcome = { success: boolean; chip: string | null; log: string };
type FlashProgressEvent = { phase: 'connecting' | 'writing' | 'slower' | 'done'; percent: number };

/** The slower writing speed tried when writing at FLASH_BAUD_RATE stops partway. */
const SAFE_FLASH_BAUD_RATE = 115200;

/**
 * Opens the port again after writing. The board has just restarted: an ESP32-S3/C3 on its own USB
 * comes back as a new device and a board with a weak supply can drop off USB for a moment, so a
 * failed open is tried again for a few seconds before giving up. Never throws: false if not back.
 */
async function openWhenBack(port: SerialPort, baudRate: number, limitMs = 8000): Promise<boolean> {
  const deadline = Date.now() + limitMs;
  for (;;) {
    try {
      await port.open({ baudRate });
      return true;
    } catch (error) {
      // Still open from before: usable as it is.
      if ((error as Error)?.name === 'InvalidStateError' && port.readable) return true;
      if (Date.now() > deadline) return false;
      await sleep(400);
    }
  }
}

function bytesToHex(bytes: Uint8Array) {
  let hex = '';
  for (let index = 0; index < bytes.length; index += 1) {
    hex += bytes[index].toString(16).padStart(2, '0');
  }
  return hex;
}

interface FlashJob {
  image: Uint8Array;
  address: number;
  /** esptool's name for the chip the image is for (desktop uploads). */
  esptoolChip: 'esp32' | 'esp8266';
  flashSize: 'keep' | 'detect';
  /** Erase the whole chip first (installing MicroPython); a program upload only rewrites what it needs. */
  eraseAll: boolean;
  /** Which chips the image fits; the job stops before writing anything to another. */
  chipFits: (chip: string) => boolean;
  /** Names what is written in the progress messages, e.g. "MicroPython" or "your program". */
  what: string;
  /** The button the learner presses again if it fails, e.g. "Upload". */
  action: string;
  wrongChipMessage: (chip: string) => string;
}

/**
 * Writes an image to an ESP32/ESP8266 over the open serial port with esptool-js: resets the chip
 * into its ROM bootloader, writes the image and restarts it. Used to install MicroPython and to
 * upload Arduino C++ programs. Works in Chrome/Edge and in the desktop app, whose navigator.serial
 * bridge provides the open/close/setSignals/streams esptool-js uses.
 */
export function useMicroPythonInstall({ addMessage, transport }: UseMicroPythonInstallOptions) {
  const [isInstallingMicroPython, setIsInstalling] = useState(false);

  /**
   * Desktop app: writes the image with Espressif's esptool from the ESP32 tools pack (esp32_flash
   * in apps/desktop), which gets boards into install mode reliably. The port must already be
   * closed. 'unavailable' when not in the desktop app or the tools pack is not installed yet
   * (e.g. installing MicroPython before any ESP32 C++ compile): the caller then uses esptool-js.
   */
  const writeWithDesktopEsptool = useCallback(
    async (job: FlashJob, port: SerialPort): Promise<'written' | 'failed' | 'unavailable'> => {
      const path = (port as unknown as { nativePath?: string }).nativePath;
      if (!isDesktopApp() || !path) return 'unavailable';

      let lastReported = -1;
      const stopListening = await desktopListen<FlashProgressEvent>('esp32-flash-progress', ({ phase, percent }) => {
        if (phase === 'connecting') {
          addMessage('system', 'Restarting the board into install mode...');
        } else if (phase === 'slower') {
          lastReported = -1;
          addMessage('system', 'Writing stopped partway. Trying once more at a slower, steadier speed...');
        } else if (phase === 'writing') {
          const step = Math.floor(percent / 20) * 20;
          if (step > lastReported) {
            if (lastReported < 0) {
              addMessage('system', job.eraseAll ? `Erasing the board and writing ${job.what}...` : `Writing ${job.what}...`);
            }
            lastReported = step;
            addMessage('system', `Writing ${job.what}: ${step}%`);
          }
        }
      });
      try {
        const outcome = await desktopInvoke<FlashOutcome>('esp32_flash', {
          path,
          imageHex: bytesToHex(job.image),
          address: job.address,
          chip: job.esptoolChip,
          eraseAll: job.eraseAll,
          flashSize: job.flashSize,
        });
        if (outcome.chip) addMessage('system', `Found the chip: ${outcome.chip}.`);
        if (outcome.success) return 'written';

        const wrongChip = outcome.log.match(/This chip is ([^,\n]+?)(?:,|\s+not\b)/i);
        if (wrongChip) {
          addMessage('error', job.wrongChipMessage(wrongChip[1].trim()));
        } else {
          addMessage('error', explainFlashError(outcome.log, job.action));
          const detail = outcome.log.split(/\r?\n/).reverse().find((line) => /error|failed|fatal/i.test(line));
          if (detail) addMessage('system', `Upload details: ${detail.trim()}`);
        }
        return 'failed';
      } catch (error) {
        const message = desktopErrorMessage(error, 'The upload could not start.');
        if (/not installed/i.test(message)) return 'unavailable';
        addMessage('error', message);
        return 'failed';
      } finally {
        stopListening();
      }
    },
    [addMessage],
  );

  const writeImage = useCallback(async (job: FlashJob): Promise<boolean> => {
    const port = transport.portRef.current;
    if (!port) {
      addMessage('error', 'Connect the board first.');
      return false;
    }

    setIsInstalling(true);
    let portHandedOver = false;
    try {
      // esptool-js opens and closes the port itself.
      if (transport.baudRateRef.current !== MICROPYTHON_BAUD_RATE) {
        await transport.setBaudRate(MICROPYTHON_BAUD_RATE);
      }
      await transport.pauseDecodedReadPipeline();
      await port.close();
      portHandedOver = true;

      // Desktop app: Espressif's own esptool from the ESP32 tools pack (what the Arduino IDE runs).
      const desktop = await writeWithDesktopEsptool(job, port);
      if (desktop !== 'unavailable') {
        if (desktop === 'written') {
          // The program is on the board whether or not the port is back yet: never report it as failed.
          if (await openWhenBack(port, MICROPYTHON_BAUD_RATE)) {
            await transport.resumeDecodedReadPipeline();
          }
          portHandedOver = false;
        }
        return desktop === 'written';
      }

      const { ESPLoader, Transport } = await import('esptool-js');
      addMessage('system', 'Restarting the board into install mode...');

      // Up to three rounds of restarts, each with longer timings (RESET_ROUNDS). The board
      // "talked" if any round saw its start-up messages: then it is not faulty, only hard to restart.
      let boardTalked = false;
      const connectLoader = async (baudrate: number) => {
        let lastError: unknown = null;
        for (let round = 0; round < RESET_ROUNDS.length; round += 1) {
          const timing = RESET_ROUNDS[round];
          if (round > 0) {
            addMessage('system', `The board did not answer yet. Trying again with slower restarts (${round + 1} of ${RESET_ROUNDS.length})...`);
          }
          const espTransport = new Transport(port, false);
          const loader = new ESPLoader({
            transport: espTransport,
            baudrate,
            romBaudrate: MICROPYTHON_BAUD_RATE,
            debugLogging: true,
            terminal: {
              clean: () => undefined,
              write: () => undefined,
              // "bootMode:0x13 ..." means the board printed its start-up line after a restart.
              writeLine: (line: string) => {
                if (/bootMode:0x/i.test(line)) boardTalked = true;
              },
            },
            resetConstructors: {
              // esptool-js asks for its two timings (50 and 550 ms); this round's are used instead.
              // Only reset() is called, so the type is the library's ClassicReset in name only.
              classicReset: (resetTransport, resetDelay) =>
                new TimedClassicReset(
                  resetTransport as unknown as SignalTransport,
                  timing.hold,
                  resetDelay > 100 ? timing.release[1] : timing.release[0],
                ) as unknown as InstanceType<typeof import('esptool-js').ClassicReset>,
            },
          });
          try {
            const chip = await loader.main();
            if (chip) return { chip, loader, espTransport };
          } catch (error) {
            lastError = error;
          }
          await espTransport.disconnect().catch(() => undefined);
        }
        const message = (lastError as Error)?.message || String(lastError);
        throw new Error(boardTalked || !/Failed to connect/i.test(message) ? message : 'No serial data received');
      };

      let { chip, loader, espTransport } = await connectLoader(FLASH_BAUD_RATE);
      addMessage('system', `Found the chip: ${chip}.`);
      if (!job.chipFits(chip)) {
        await espTransport.disconnect().catch(() => undefined);
        throw new Error(`WRONG_CHIP:${chip}`);
      }

      const write = async () => {
        addMessage('system', job.eraseAll ? `Erasing the board and writing ${job.what}...` : `Writing ${job.what}...`);
        let lastReported = -1;
        await loader.writeFlash({
          fileArray: [{ data: job.image, address: job.address }],
          flashMode: 'keep',
          flashFreq: 'keep',
          flashSize: job.flashSize,
          eraseAll: job.eraseAll,
          compress: true,
          reportProgress: (_index, written, total) => {
            const percent = Math.floor((written / total) * 100);
            const step = Math.floor(percent / 20) * 20;
            if (step > lastReported) {
              lastReported = step;
              addMessage('system', `Writing ${job.what}: ${step}%`);
            }
          },
        });
      };
      try {
        await write();
      } catch (error) {
        // Writing stopped partway at the fast speed (CH340 chips and thin or long cables drop
        // bytes at 460800 baud): once more at the speed every board manages.
        addMessage('system', 'Writing stopped partway. Trying once more at a slower, steadier speed...');
        addMessage('system', `Upload details: ${(error as Error)?.message || String(error)}`);
        await espTransport.disconnect().catch(() => undefined);
        ({ chip, loader, espTransport } = await connectLoader(SAFE_FLASH_BAUD_RATE));
        await write();
      }

      await loader.after('hard_reset');
      await espTransport.disconnect();

      // Back to the Serial Monitor (the caller starts a fresh connection after this). The program
      // is written either way: a port that does not come back in time is not a failed upload.
      if (await openWhenBack(port, MICROPYTHON_BAUD_RATE)) {
        await transport.resumeDecodedReadPipeline();
      }
      portHandedOver = false;
      return true;
    } catch (error) {
      const message = (error as Error)?.message || String(error);
      if (message.startsWith('WRONG_CHIP:')) {
        addMessage('error', job.wrongChipMessage(message.slice('WRONG_CHIP:'.length)));
      } else {
        addMessage('error', explainFlashError(message, job.action));
        addMessage('system', `Upload details: ${message}`);
      }
      return false;
    } finally {
      if (portHandedOver && transport.portRef.current === port) {
        // esptool-js may have left it closed: reopen so the learner is still connected.
        try {
          await port.open({ baudRate: MICROPYTHON_BAUD_RATE });
        } catch {
          // Already open (esptool-js stopped before closing it) or unplugged.
        }
        try {
          await transport.resumeDecodedReadPipeline();
        } catch {
          addMessage('error', 'The Serial Monitor could not reconnect. Click Connect to open it again.');
        }
      } else if (portHandedOver) {
        // The board dropped off USB meanwhile and the app already counts it as disconnected: make
        // sure the port is released, or the next Connect finds it "busy".
        await port.close().catch(() => undefined);
      }
      setIsInstalling(false);
    }
  }, [addMessage, transport, writeWithDesktopEsptool]);

  /** Installs MicroPython (erases the chip and writes the official firmware). */
  const installMicroPython = useCallback(async (board: string): Promise<boolean> => {
    const firmware: EspFirmware | null = espFirmwareFor(board);
    if (!firmware) {
      addMessage('error', `The app cannot install MicroPython on the ${board} yet.`);
      return false;
    }
    addMessage('system', `Installing MicroPython ${firmware.version} on the ${board}. This takes about a minute: keep the board plugged in.`);
    let image: Uint8Array;
    try {
      const response = await fetch(firmware.url);
      if (!response.ok) {
        throw new Error(`the firmware file could not be loaded (${response.status})`);
      }
      image = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      addMessage('error', `Installing stopped: ${(error as Error).message}.`);
      return false;
    }

    const written = await writeImage({
      image,
      address: firmware.address,
      esptoolChip: firmware.chipFamily === 'ESP8266' ? 'esp8266' : 'esp32',
      flashSize: firmware.flashSize,
      eraseAll: true,
      chipFits: (chip) => chipMatchesFirmware(chip, firmware),
      what: 'MicroPython',
      action: 'Install MicroPython',
      wrongChipMessage: (chip) =>
        `This board has a ${chip} chip, not the ${firmware.chipFamily} this MicroPython is for. Check the board picked in the board menu.`,
    });
    if (written) {
      await sleep(1500); // MicroPython's first start sets up its file system
      addMessage('system', `MicroPython ${firmware.version} is installed. Reconnecting, then click Upload to run your code on the ${board}.`);
    }
    return written;
  }, [addMessage, writeImage]);

  /**
   * Uploads a compiled Arduino C++ program to a plain ESP32: the whole flash image (bootloader,
   * partition table and program) from the compiler, written at `address` (0). Replaces MicroPython
   * if it was installed.
   */
  const flashEspProgram = useCallback(async (imageHex: string, address: number, board: string): Promise<boolean> => {
    const image = hexToBytes(imageHex);
    if (!image) {
      addMessage('error', 'The compiled program could not be read. Click Upload to try again.');
      return false;
    }
    addMessage('system', `Uploading to the ${board} (${Math.round(image.length / 1024)} KB): keep the board plugged in.`);
    const written = await writeImage({
      image,
      address,
      esptoolChip: 'esp32',
      flashSize: 'keep',
      eraseAll: false,
      // The program is built for the original ESP32; the S2, S3, C3 and others need their own build.
      chipFits: (chip) => chip.trim().toUpperCase().startsWith('ESP32') && !/^ESP32-(S|C|H|P)\d/i.test(chip.trim()),
      what: 'your program',
      action: 'Upload',
      wrongChipMessage: (chip) =>
        `This board has a ${chip} chip, but the program was built for the original ESP32. Check the board picked in the board menu.`,
    });
    if (written) {
      addMessage('system', `Upload complete. The ${board} restarted and is running your program; what it prints comes next.`);
    }
    return written;
  }, [addMessage, writeImage]);

  return { isInstallingMicroPython, installMicroPython, flashEspProgram };
}

/** "0aff…" to bytes; null if it is not whole hex bytes. */
function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}
