/**
 * Installing MicroPython on a Raspberry Pi Pico.
 *
 * A Pico in install mode (hold BOOTSEL while plugging it in, or `machine.bootloader()`) is not a
 * serial port: it is a small USB drive named RPI-RP2 (RP2040: Pico, Pico W) or RP2350 (Pico 2 W),
 * with an INFO_UF2.TXT file. Copying a .uf2 file onto it installs that firmware, and the Pico
 * restarts by itself as soon as it has the whole file.
 *
 * - Desktop app: the drive is found and written natively (uf2_drives / uf2_install in
 *   apps/desktop/src-tauri/src/main.rs), so the learner only plugs the Pico in.
 * - Chrome / Edge: the learner picks the drive once in a folder dialog (File System Access API).
 * - Anywhere else: the file is downloaded and the learner drags it onto the drive.
 */
import { desktopErrorMessage, desktopInvoke, isDesktopApp } from '@/lib/desktop/runtime';
import { chipOfUf2Drive, type PicoFirmware } from './micropythonFirmware';

export interface PicoDrive {
  /** "I:\" */
  path: string;
  model: string;
  boardId: string;
  chip: PicoFirmware['chip'];
}

/** The Pico's USB IDs: 0005 while MicroPython runs, 0003 / 000F in install mode. */
export const PICO_USB_VENDOR_ID = 0x2e8a;
export const PICO_MICROPYTHON_PRODUCT_ID = 0x0005;

/** What the install drive is called in the file manager, so the learner knows what to pick. */
export function picoDriveName(chip: PicoFirmware['chip']) {
  return chip === 'RP2350' ? 'RP2350' : 'RPI-RP2';
}

export function chipLabel(chip: PicoFirmware['chip']) {
  return chip === 'RP2350' ? 'RP2350 (Pico 2 / Pico 2 W)' : 'RP2040 (Pico / Pico W)';
}

/** Desktop app: Picos waiting in install mode. Always empty in the browser. */
export async function findPicoDrives(): Promise<PicoDrive[]> {
  if (!isDesktopApp()) return [];
  try {
    const drives = await desktopInvoke<Array<{ path: string; model: string; boardId: string }>>('uf2_drives');
    return drives.flatMap((drive) => {
      const chip = chipOfUf2Drive(drive.boardId);
      return chip ? [{ ...drive, chip }] : [];
    });
  } catch {
    return [];
  }
}

export async function loadFirmware(firmware: PicoFirmware): Promise<Uint8Array> {
  const response = await fetch(firmware.url);
  if (!response.ok) {
    throw new Error(`The MicroPython file could not be loaded (${response.status}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

const HEX = Array.from({ length: 256 }, (_, value) => value.toString(16).padStart(2, '0'));

function bytesToHex(bytes: Uint8Array) {
  const parts = new Array<string>(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) parts[index] = HEX[bytes[index]];
  return parts.join('');
}

/** Desktop app: copies the firmware onto the drive. Throws a message for the learner. */
export async function copyToDriveDesktop(drive: PicoDrive, image: Uint8Array): Promise<void> {
  try {
    await desktopInvoke<void>('uf2_install', { drive: drive.path, imageHex: bytesToHex(image) });
  } catch (error) {
    throw new Error(desktopErrorMessage(error, 'Copying MicroPython to the Pico failed.'));
  }
}

/** Desktop app: whether a Pico running MicroPython is plugged in (its serial port is back). */
export async function picoSerialPortPresent(): Promise<boolean> {
  if (!isDesktopApp()) return false;
  try {
    const ports = await desktopInvoke<Array<{ usbVendorId: number | null; usbProductId: number | null }>>('serial_list');
    return ports.some((port) => port.usbVendorId === PICO_USB_VENDOR_ID && port.usbProductId === PICO_MICROPYTHON_PRODUCT_ID);
  } catch {
    return false;
  }
}

export type BrowserCopyOutcome =
  | { result: 'copied' }
  | { result: 'cancelled' }
  /** The browser has no folder picker (Firefox, Safari): download instead. */
  | { result: 'unsupported' }
  /** The folder picked is not a Pico in install mode. */
  | { result: 'wrong-folder' }
  | { result: 'wrong-chip'; chip: PicoFirmware['chip'] }
  | { result: 'failed'; message: string };

type DirectoryPicker = (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
type WritableFileHandle = FileSystemFileHandle & {
  createWritable: () => Promise<{ write: (data: BufferSource) => Promise<void>; close: () => Promise<void> }>;
};

export function browserCanPickDrive() {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

async function readDriveChip(directory: FileSystemDirectoryHandle): Promise<PicoFirmware['chip'] | null | 'gone'> {
  try {
    const info = await (await directory.getFileHandle('INFO_UF2.TXT')).getFile();
    const boardId = (await info.text()).match(/Board-ID:\s*(\S+)/i)?.[1] ?? '';
    return chipOfUf2Drive(boardId);
  } catch (error) {
    return (error as DOMException).name === 'NotFoundError' ? null : 'gone';
  }
}

/** Chrome / Edge: the learner picks the Pico's drive, then the firmware is written onto it. */
export async function copyToDriveBrowser(image: Uint8Array, chip: PicoFirmware['chip']): Promise<BrowserCopyOutcome> {
  if (!browserCanPickDrive()) return { result: 'unsupported' };

  let directory: FileSystemDirectoryHandle;
  try {
    directory = await (window as unknown as { showDirectoryPicker: DirectoryPicker }).showDirectoryPicker({ id: 'pico-drive', mode: 'readwrite' });
  } catch (error) {
    const name = (error as DOMException).name;
    if (name === 'AbortError') return { result: 'cancelled' };
    // Chrome refuses some folders (it calls them system folders): the download still works.
    return { result: 'failed', message: (error as Error).message || 'The browser would not open that drive.' };
  }

  const found = await readDriveChip(directory);
  if (found === null || found === 'gone') return { result: 'wrong-folder' };
  if (found !== chip) return { result: 'wrong-chip', chip: found };

  try {
    const file = (await directory.getFileHandle('micropython.uf2', { create: true })) as WritableFileHandle;
    const writable = await file.createWritable();
    await writable.write(image as unknown as BufferSource);
    try {
      await writable.close();
    } catch (error) {
      // The Pico restarts once it has every block, so the drive can vanish before the browser
      // finishes: if it is gone, the copy worked.
      if ((await readDriveChip(directory)) !== 'gone') throw error;
    }
    return { result: 'copied' };
  } catch (error) {
    if ((await readDriveChip(directory)) === 'gone') return { result: 'copied' };
    return { result: 'failed', message: (error as Error).message || 'The file could not be written.' };
  }
}

/** Saves the firmware as a download, for the learner to drag onto the drive. */
export function downloadFirmware(firmware: PicoFirmware, image: Uint8Array) {
  const url = URL.createObjectURL(new Blob([image as unknown as BlobPart], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = firmware.fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
