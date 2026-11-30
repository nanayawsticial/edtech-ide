/**
 * MicroPython firmware the app can install on a board, with one click.
 *
 * Boards such as the ESP32 DevKit V1 come without MicroPython; the IDE's upload (saving main.py
 * over MicroPython's prompt) only works once it is installed. The firmware files are the official
 * builds from micropython.org (MIT licence), shipped in public/firmware so installing works
 * offline in the desktop app.
 */

export interface MicroPythonFirmware {
  /** The chip esptool reports, e.g. "ESP32-D0WD-V3 (revision v3.1)" starts with "ESP32-D0WD". */
  chipFamily: 'ESP32';
  /** Served from public/. */
  url: string;
  version: string;
  /** Flash address the image is written to (0x1000 for the original ESP32). */
  address: number;
}

const FIRMWARE: Record<string, MicroPythonFirmware> = {
  ESP32: {
    chipFamily: 'ESP32',
    url: '/firmware/ESP32_GENERIC-20260824-v1.29.0.bin',
    version: '1.29.0',
    address: 0x1000,
  },
};

export function micropythonFirmwareFor(board: string): MicroPythonFirmware | null {
  return FIRMWARE[board] ?? null;
}

/**
 * True when esptool's chip description is the chip the firmware is for. The plain ESP32 reports
 * "ESP32-D0WD…" or "ESP32-D2WD…"; the S2, S3, C3 and others need their own firmware.
 */
export function chipMatchesFirmware(chipDescription: string, firmware: MicroPythonFirmware): boolean {
  const chip = chipDescription.trim().toUpperCase();
  if (firmware.chipFamily === 'ESP32') {
    return chip.startsWith('ESP32') && !/^ESP32-(S|C|H|P)\d/.test(chip);
  }
  return false;
}
