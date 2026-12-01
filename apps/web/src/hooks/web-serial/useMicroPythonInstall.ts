import { useCallback, useState } from 'react';
import type { SerialMessageSink } from './types';
import type { SerialTransportController } from './useSerialTransport';
import { chipMatchesFirmware, micropythonFirmwareFor, type MicroPythonFirmware } from '@/lib/serial/micropythonFirmware';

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

/** Turns esptool errors into what a learner can do about them. `action` is the button to press again. */
function explainFlashError(message: string, action: string) {
  if (/Failed to connect|Timeout|timed out|sync|Invalid head of packet|Wrong boot mode/i.test(message)) {
    return `The board did not go into its install mode. Hold down the BOOT button on the board, click ${action} again, and let go of BOOT when the progress starts.`;
  }
  if (/busy|NetworkError|Access denied|in use/i.test(message)) {
    return 'The board is busy: another program is using it. Close the Arduino IDE, Thonny or other tabs connected to the board, then try again.';
  }
  if (/lost|disconnect/i.test(message)) {
    return 'The board was unplugged or stopped answering. Plug it back in, connect again and retry. The board is fine: writing it again fixes it.';
  }
  return `Writing to the board stopped (${message}). Unplug the board, plug it back in and try again.`;
}

interface FlashJob {
  image: Uint8Array;
  address: number;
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

      const { ESPLoader, Transport } = await import('esptool-js');
      const espTransport = new Transport(port, false);
      const loader = new ESPLoader({
        transport: espTransport,
        baudrate: FLASH_BAUD_RATE,
        romBaudrate: MICROPYTHON_BAUD_RATE,
        terminal: { clean: () => undefined, write: () => undefined, writeLine: () => undefined },
      });

      addMessage('system', 'Restarting the board into install mode...');
      const chip = await loader.main();
      addMessage('system', `Found the chip: ${chip}.`);
      if (!job.chipFits(chip)) {
        await espTransport.disconnect().catch(() => undefined);
        throw new Error(`WRONG_CHIP:${chip}`);
      }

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

      await loader.after('hard_reset');
      await espTransport.disconnect();

      // Back to the Serial Monitor (the caller starts a fresh connection after this).
      await port.open({ baudRate: MICROPYTHON_BAUD_RATE });
      portHandedOver = false;
      await transport.resumeDecodedReadPipeline();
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
  }, [addMessage, transport]);

  /** Installs MicroPython (erases the chip and writes the official firmware). */
  const installMicroPython = useCallback(async (board: string): Promise<boolean> => {
    const firmware: MicroPythonFirmware | null = micropythonFirmwareFor(board);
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
