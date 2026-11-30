import { useCallback, useState } from 'react';
import type { SerialMessageSink } from './types';
import type { SerialTransportController } from './useSerialTransport';
import { chipMatchesFirmware, micropythonFirmwareFor } from '@/lib/serial/micropythonFirmware';

interface UseMicroPythonInstallOptions {
  addMessage: SerialMessageSink;
  transport: Pick<
    SerialTransportController,
    'portRef' | 'baudRateRef' | 'setBaudRate' | 'pauseDecodedReadPipeline' | 'resumeDecodedReadPipeline'
  >;
}

/** MicroPython's prompt speed: the port is left open at this speed afterwards. */
export const MICROPYTHON_BAUD_RATE = 115200;
/** Writing speed once esptool's helper runs on the chip (the CP2102 and CH340 both manage it). */
const FLASH_BAUD_RATE = 460800;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Turns esptool errors into what a learner can do about them. */
function explainInstallError(message: string) {
  if (/Failed to connect|Timeout|timed out|sync|Invalid head of packet|Wrong boot mode/i.test(message)) {
    return 'The board did not go into its install mode. Hold down the BOOT button on the board, click Install MicroPython again, and let go of BOOT when the progress starts.';
  }
  if (/busy|NetworkError|Access denied|in use/i.test(message)) {
    return 'The board is busy: another program is using it. Close the Arduino IDE, Thonny or other tabs connected to the board, then try again.';
  }
  if (/lost|disconnect/i.test(message)) {
    return 'The board was unplugged or stopped answering. Plug it back in, connect again and retry. The board is fine: installing again fixes it.';
  }
  return `Installing stopped (${message}). Unplug the board, plug it back in and try again.`;
}

/**
 * Installs MicroPython on an ESP32 over the open serial port: resets the chip into its ROM
 * bootloader, erases the flash and writes the official firmware (esptool-js, the same steps as
 * `esptool.py erase_flash` + `write_flash 0x1000`). Works in Chrome/Edge and in the desktop app,
 * whose navigator.serial bridge provides the open/close/setSignals/streams esptool-js uses.
 */
export function useMicroPythonInstall({ addMessage, transport }: UseMicroPythonInstallOptions) {
  const [isInstallingMicroPython, setIsInstalling] = useState(false);

  const installMicroPython = useCallback(async (board: string): Promise<boolean> => {
    const firmware = micropythonFirmwareFor(board);
    if (!firmware) {
      addMessage('error', `The app cannot install MicroPython on the ${board} yet.`);
      return false;
    }
    const port = transport.portRef.current;
    if (!port) {
      addMessage('error', 'Connect the board first.');
      return false;
    }

    setIsInstalling(true);
    let portHandedOver = false;
    try {
      addMessage('system', `Installing MicroPython ${firmware.version} on the ${board}. This takes about a minute: keep the board plugged in.`);
      const response = await fetch(firmware.url);
      if (!response.ok) {
        throw new Error(`the firmware file could not be loaded (${response.status})`);
      }
      const image = new Uint8Array(await response.arrayBuffer());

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
      if (!chipMatchesFirmware(chip, firmware)) {
        await espTransport.disconnect().catch(() => undefined);
        throw new Error(`WRONG_CHIP:${chip}`);
      }

      addMessage('system', 'Erasing the board and writing MicroPython...');
      let lastReported = -1;
      await loader.writeFlash({
        fileArray: [{ data: image, address: firmware.address }],
        flashMode: 'keep',
        flashFreq: 'keep',
        flashSize: firmware.flashSize,
        eraseAll: true,
        compress: true,
        reportProgress: (_index, written, total) => {
          const percent = Math.floor((written / total) * 100);
          const step = Math.floor(percent / 20) * 20;
          if (step > lastReported) {
            lastReported = step;
            addMessage('system', `Writing MicroPython: ${step}%`);
          }
        },
      });

      await loader.after('hard_reset');
      await espTransport.disconnect();

      // Back to the Serial Monitor, at MicroPython's speed.
      await port.open({ baudRate: MICROPYTHON_BAUD_RATE });
      portHandedOver = false;
      await transport.resumeDecodedReadPipeline();
      await sleep(1500); // MicroPython's first start sets up its file system
      addMessage('system', `MicroPython ${firmware.version} is installed. Reconnecting, then click Upload to run your code on the ${board}.`);
      return true;
    } catch (error) {
      const message = (error as Error)?.message || String(error);
      if (message.startsWith('WRONG_CHIP:')) {
        addMessage(
          'error',
          `This board has a ${message.slice('WRONG_CHIP:'.length)} chip, not the ${firmware.chipFamily} this MicroPython is for. Check the board picked in the board menu.`,
        );
      } else {
        addMessage('error', explainInstallError(message));
        addMessage('system', `Install details: ${message}`);
      }
      return false;
    } finally {
      if (portHandedOver) {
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
      }
      setIsInstalling(false);
    }
  }, [addMessage, transport]);

  return { isInstallingMicroPython, installMicroPython };
}
