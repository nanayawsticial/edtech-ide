/**
 * MicroPython firmware the app can install on a board, with one click.
 *
 * Boards such as the ESP32 DevKit V1 and a new Raspberry Pi Pico come without MicroPython; the
 * IDE's upload (saving main.py over MicroPython's prompt) only works once it is installed. The
 * firmware files are the official builds from micropython.org (MIT licence), shipped in
 * public/firmware so installing works offline in the desktop app.
 *
 * ESP boards are written over their serial port with esptool. A Pico is different: in install
 * mode (BOOTSEL) it shows up as a USB drive, and the .uf2 file is copied onto that drive.
 */

export interface EspFirmware {
  method: 'esptool';
  /** The chip esptool reports, e.g. "ESP32-D0WD-V3 (revision v3.1)" starts with "ESP32-D0WD". */
  chipFamily: 'ESP32' | 'ESP8266';
  /** Served from public/. */
  url: string;
  version: string;
  /** Flash address the image is written to (0x1000 for the original ESP32, 0 for the ESP8266). */
  address: number;
  /**
   * 'keep' uses the size in the image; 'detect' reads the chip's flash first, as the ESP8266
   * instructions ask (its boards come with 1, 2 or 4 MB).
   */
  flashSize: 'keep' | 'detect';
}

export interface PicoFirmware {
  method: 'uf2';
  /** The chip, as the install drive's INFO_UF2.TXT names it: "RP2350", or "RPI-RP2" for the RP2040. */
  chip: 'RP2040' | 'RP2350';
  /** Served from public/. */
  url: string;
  /** The file name for a download the learner drags onto the drive themselves. */
  fileName: string;
  version: string;
}

export type MicroPythonFirmware = EspFirmware | PicoFirmware;

const pico = (build: string, chip: PicoFirmware['chip']): PicoFirmware => ({
  method: 'uf2',
  chip,
  url: `/firmware/${build}-20260824-v1.29.0.uf2`,
  fileName: `${build}-v1.29.0.uf2`,
  version: '1.29.0',
});

const FIRMWARE: Record<string, MicroPythonFirmware> = {
  ESP32: {
    method: 'esptool',
    chipFamily: 'ESP32',
    url: '/firmware/ESP32_GENERIC-20260824-v1.29.0.bin',
    version: '1.29.0',
    address: 0x1000,
    flashSize: 'keep',
  },
  // The build for boards with 2 MB of flash or more: NodeMCU and Wemos D1 mini have 4 MB.
  ESP8266: {
    method: 'esptool',
    chipFamily: 'ESP8266',
    url: '/firmware/ESP8266_GENERIC-20260824-v1.29.0.bin',
    version: '1.29.0',
    address: 0,
    flashSize: 'detect',
  },
  'Raspberry Pi Pico': pico('RPI_PICO', 'RP2040'),
  'Raspberry Pi Pico W': pico('RPI_PICO_W', 'RP2040'),
  'Raspberry Pi Pico 2W': pico('RPI_PICO2_W', 'RP2350'),
};

export function micropythonFirmwareFor(board: string): MicroPythonFirmware | null {
  return FIRMWARE[board] ?? null;
}

/** The firmware for an ESP board (installed with esptool), or null. */
export function espFirmwareFor(board: string): EspFirmware | null {
  const firmware = FIRMWARE[board];
  return firmware?.method === 'esptool' ? firmware : null;
}

/** The firmware for a Raspberry Pi Pico (a .uf2 copied onto its install drive), or null. */
export function picoFirmwareFor(board: string): PicoFirmware | null {
  const firmware = FIRMWARE[board];
  return firmware?.method === 'uf2' ? firmware : null;
}

/**
 * The chip a Pico's install drive belongs to, from INFO_UF2.TXT's Board-ID ("RP2350", "RPI-RP2").
 * Null for other UF2 boards (Adafruit, micro:bit), which this app does not install.
 */
export function chipOfUf2Drive(boardId: string): PicoFirmware['chip'] | null {
  const id = boardId.trim().toUpperCase();
  if (id.startsWith('RP2350')) return 'RP2350';
  if (id.startsWith('RPI-RP2') || id.startsWith('RP2040')) return 'RP2040';
  return null;
}

/**
 * True when esptool's chip description is the chip the firmware is for. The plain ESP32 reports
 * "ESP32-D0WD…" or "ESP32-D2WD…"; the S2, S3, C3 and others need their own firmware.
 */
export function chipMatchesFirmware(chipDescription: string, firmware: EspFirmware): boolean {
  const chip = chipDescription.trim().toUpperCase();
  if (firmware.chipFamily === 'ESP32') {
    return chip.startsWith('ESP32') && !/^ESP32-(S|C|H|P)\d/.test(chip);
  }
  if (firmware.chipFamily === 'ESP8266') {
    return chip.startsWith('ESP8266') || chip.startsWith('ESP8285');
  }
  return false;
}

/** What the Install MicroPython cards say, for the board chosen and whether it is connected. */
export function installMicroPythonCopy(boardKey: string, firmware: MicroPythonFirmware, connectedRunningMicroPython: boolean) {
  const board = boardKey.replace(/ 2W$/, ' 2 W');
  if (firmware.method === 'uf2') {
    return connectedRunningMicroPython
      ? `MicroPython is running on this ${board}. Install it again only to update or repair it (it replaces what is on the Pico).`
      : `A new ${board} has no MicroPython yet, so it is not in the port list and Upload cannot reach it. Install it once per Pico: about 20 seconds.`;
  }
  return `A new ${board} has no MicroPython yet, so Upload cannot reach it. Install it once per board (about a minute; it erases what is on the board). Keep the USB cable plugged in.`;
}
