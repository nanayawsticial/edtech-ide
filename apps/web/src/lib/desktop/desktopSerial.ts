/**
 * `navigator.serial` for the desktop app.
 *
 * WebView2 has no Web Serial, so the desktop app provides the small part of it this IDE uses
 * (hooks/web-serial/*), backed by native serial ports in Rust (serial_* commands in
 * apps/desktop/src-tauri/src/main.rs). Uploading (STK500 flashing), the serial monitor and
 * MicroPython file sync then run through exactly the same code as in the browser.
 *
 * Behaviour copied from the Web Serial spec where the IDE depends on it:
 * - `readable` / `writable` are getters that return a fresh stream once the previous one was
 *   cancelled or closed while the port is open (the flasher cancels the monitor's reader, reopens
 *   the port at 115200 baud and takes a new reader).
 * - requestPort() rejects with a NotFoundError DOMException when the user cancels.
 * - navigator.serial fires `disconnect` when an open port goes away (e.g. USB unplugged).
 */
import { desktopErrorMessage, desktopInvoke, desktopListen } from './runtime';
import { isBoardUsbVendor } from '@/lib/serial/boardUsbIds';
import { portPickerLabel, type UsbBoardFamily } from '@/lib/serial/boardIdentity';

type NativePortInfo = {
  path: string;
  label: string;
  usbVendorId: number | null;
  usbProductId: number | null;
};

type SerialDataEvent = { id: number; data: number[] };
type SerialClosedEvent = { id: number; reason: string };

const openPorts = new Map<number, DesktopSerialPort>();

class DesktopSerialPort extends EventTarget {
  private portId: number | null = null;
  private readableStream: ReadableStream<Uint8Array> | null = null;
  private readController: ReadableStreamDefaultController<Uint8Array> | null = null;
  private writableStream: WritableStream<Uint8Array> | null = null;

  constructor(private readonly info: NativePortInfo, private readonly onLost: () => void) {
    super();
  }

  get readable(): ReadableStream<Uint8Array> | null {
    if (this.portId === null) return null;
    if (!this.readableStream) {
      this.readableStream = new ReadableStream<Uint8Array>({
        start: (controller) => {
          this.readController = controller;
        },
        cancel: () => {
          this.readableStream = null;
          this.readController = null;
        },
      });
    }
    return this.readableStream;
  }

  get writable(): WritableStream<Uint8Array> | null {
    if (this.portId === null) return null;
    if (!this.writableStream) {
      const id = this.portId;
      this.writableStream = new WritableStream<Uint8Array>({
        write: async (chunk) => {
          await desktopInvoke<void>('serial_write', { id, data: Array.from(chunk) });
        },
        close: () => {
          this.writableStream = null;
        },
        abort: () => {
          this.writableStream = null;
        },
      });
    }
    return this.writableStream;
  }

  /** The native port's name (COM40), for tools that open the port themselves (esp32_flash). */
  get nativePath() {
    return this.info.path;
  }

  getInfo() {
    return {
      usbVendorId: this.info.usbVendorId ?? undefined,
      usbProductId: this.info.usbProductId ?? undefined,
    };
  }

  async open(options: { baudRate: number }) {
    if (this.portId !== null) {
      throw new DOMException('The port is already open.', 'InvalidStateError');
    }
    try {
      const id = await desktopInvoke<number>('serial_open', { path: this.info.path, baudRate: options.baudRate });
      this.portId = id;
      openPorts.set(id, this);
      // MicroPython on a Pico only talks once the computer says it is listening (DTR), as Chrome does.
      if (this.info.usbVendorId === 0x2e8a) {
        await desktopInvoke<void>('serial_set_signals', { id, dtr: true, rts: null }).catch(() => undefined);
      }
    } catch (error) {
      throw new DOMException(desktopErrorMessage(error, `Could not open ${this.info.path}.`), 'NetworkError');
    }
  }

  async setSignals(signals: { dataTerminalReady?: boolean; requestToSend?: boolean }) {
    if (this.portId === null) {
      throw new DOMException('The port is not open.', 'InvalidStateError');
    }
    await desktopInvoke<void>('serial_set_signals', {
      id: this.portId,
      dtr: signals.dataTerminalReady ?? null,
      rts: signals.requestToSend ?? null,
    });
  }

  async close() {
    const id = this.portId;
    if (id === null) return;
    // Forget the port first so the reader thread's "closed" event is not reported as a disconnect.
    openPorts.delete(id);
    this.portId = null;
    this.endStreams();
    await desktopInvoke<void>('serial_close', { id });
  }

  async forget() {
    await this.close();
  }

  /** Bytes from the native reader thread. Dropped while nobody holds a readable stream. */
  receive(bytes: number[]) {
    try {
      this.readController?.enqueue(new Uint8Array(bytes));
    } catch {
      // The stream was closed or cancelled between events.
    }
  }

  /** The native port failed (unplugged, driver error). */
  lose(reason: string) {
    this.portId = null;
    try {
      this.readController?.error(new DOMException(reason || 'The device has been lost.', 'NetworkError'));
    } catch {
      // Already errored or closed.
    }
    this.readableStream = null;
    this.readController = null;
    this.writableStream = null;
    this.onLost();
  }

  private endStreams() {
    try {
      this.readController?.close();
    } catch {
      // Already cancelled.
    }
    this.readableStream = null;
    this.readController = null;
    this.writableStream = null;
  }
}

class DesktopSerial extends EventTarget {
  /** The ports picked since the app started, by name (COM9), as Chrome remembers the boards it was allowed. */
  private readonly picked = new Map<string, NativePortInfo>();

  private wrap(info: NativePortInfo) {
    return new DesktopSerialPort(info, () => this.dispatchEvent(new Event('disconnect')));
  }

  async requestPort(options?: { filters?: Array<{ usbVendorId?: number }> }) {
    // With filters (as the app passes them), boards come first and other ports wait behind a button.
    const boardsFirst = Boolean(options?.filters?.length);
    const info = (boardsFirst ? await onlyBoardPort() : null) ?? (await choosePort(boardsFirst));
    this.picked.set(info.path, info);
    return this.wrap(info);
  }

  /**
   * Ports picked before that are plugged in now, as in Chrome. Connect then goes straight back to
   * the same board, and a board that dropped off USB for a moment can be reconnected by itself.
   * Not remembered between sessions.
   */
  async getPorts() {
    if (this.picked.size === 0) return [];
    try {
      const present = await desktopInvoke<NativePortInfo[]>('serial_list');
      return present.filter((port) => this.picked.has(port.path)).map((port) => this.wrap(port));
    } catch {
      return [];
    }
  }
}

// --- Port picker ----------------------------------------------------------------------------

/** The board the project is for, so the picker can say where to look for it. */
let pickerBoard: { name: string; family: string | null } | null = null;

/** Tells the port picker which board the learner is connecting (its help depends on it). */
export function setPortPickerBoard(name: string, family: string | null) {
  pickerBoard = { name, family };
}

type Uf2DriveInfo = { path: string; model: string; boardId: string };

/** The one board plugged in, when there is exactly one (and no Pico waiting in install mode). */
async function onlyBoardPort(): Promise<NativePortInfo | null> {
  try {
    const [ports, drives] = await Promise.all([
      desktopInvoke<NativePortInfo[]>('serial_list'),
      desktopInvoke<Uf2DriveInfo[]>('uf2_drives').catch(() => [] as Uf2DriveInfo[]),
    ]);
    const boards = ports.filter((port) => isBoardUsbVendor(port.usbVendorId));
    return boards.length === 1 && drives.length === 0 ? boards[0] : null;
  } catch {
    return null;
  }
}

/** The project's board family, which settles whether a CP210x or CH340 chip is an ESP32 or an Uno copy. */
function pickerFamily(): UsbBoardFamily | null {
  const family = pickerBoard?.family;
  return family === 'arduino' || family === 'esp' || family === 'raspberry' ? family : null;
}

function boardHelp(): string {
  switch (pickerBoard?.family) {
    case 'raspberry':
      return 'A Pico shows up as "USB Serial Device". A new Pico is not listed until it has MicroPython: hold its BOOTSEL button while you plug it in, and the app installs MicroPython for you.';
    case 'esp':
      return 'An ESP32 usually shows up as "CP210x" or "USB-SERIAL CH340". If it is not listed, try another USB cable: some cables only charge.';
    case 'arduino':
      return 'An Uno shows up as "Arduino Uno" or, for many copies, "USB-SERIAL CH340". If it is not listed, try another USB cable: some cables only charge.';
    default:
      return 'If your board is not listed, try another USB cable: some cables only charge.';
  }
}

const PICKER_STYLES = `
.sticial-port-picker{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(15,10,35,.55);font-family:inherit}
.sticial-port-picker__card{width:min(440px,calc(100% - 32px));border-radius:18px;background:#fff;color:#1e1638;box-shadow:0 30px 80px -30px rgba(0,0,0,.6);padding:20px}
.sticial-port-picker h2{margin:0;font-size:17px;font-weight:700}
.sticial-port-picker p{margin:6px 0 14px;font-size:13px;line-height:1.5;color:#5b5275}
.sticial-port-picker ul{list-style:none;margin:0 0 14px;padding:0;display:flex;flex-direction:column;gap:8px;max-height:300px;overflow:auto}
.sticial-port-picker__port{width:100%;text-align:left;border:1px solid #ddd6f3;border-radius:12px;background:#faf8ff;padding:10px 12px;cursor:pointer;font:inherit;color:inherit}
.sticial-port-picker__port:hover,.sticial-port-picker__port:focus-visible{border-color:#7641ea;background:#f1ebff;outline:none}
.sticial-port-picker__port strong{display:block;font-size:14px}
.sticial-port-picker__port span{display:block;font-size:12px;color:#5b5275;margin-top:2px}
.sticial-port-picker__port--install{border-color:#f0b35a;background:#fff8ec}
.sticial-port-picker__empty{font-size:13px;line-height:1.5;color:#5b5275;border:1px dashed #ddd6f3;border-radius:12px;padding:12px}
.sticial-port-picker__warning{font-size:13px;line-height:1.5;color:#7a4a00;border:1px solid #f0b35a;background:#fff8ec;border-radius:12px;padding:12px}
.sticial-port-picker__help{margin:0 0 14px!important;font-size:12px!important}
.sticial-port-picker__actions{display:flex;justify-content:flex-end;gap:8px}
.sticial-port-picker__actions button{border-radius:10px;padding:8px 14px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;border:1px solid #ddd6f3;background:#fff;color:#1e1638}
.sticial-port-picker__actions button:focus-visible{outline:2px solid #7641ea;outline-offset:2px}
`;

/** Rejects with this when the learner picks a Pico in install mode: it needs MicroPython first. */
function installModeError(drive: Uf2DriveInfo) {
  return new DOMException(`The Pico on drive ${drive.path} is in install mode.`, 'InstallModeError');
}

function choosePort(boardsFirst: boolean): Promise<NativePortInfo> {
  let showOtherPorts = !boardsFirst;
  return new Promise((resolve, reject) => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const overlay = document.createElement('div');
    overlay.className = 'sticial-port-picker';
    overlay.innerHTML = `
      <style>${PICKER_STYLES}</style>
      <div class="sticial-port-picker__card" role="dialog" aria-modal="true" aria-labelledby="sticial-port-picker-title">
        <h2 id="sticial-port-picker-title">Choose your board</h2>
        <p>Plug the board into this computer with a USB cable, then pick its port. The list updates by itself.</p>
        <ul aria-live="polite"></ul>
        <p class="sticial-port-picker__help"></p>
        <div class="sticial-port-picker__actions">
          <button type="button" data-action="refresh">Refresh</button>
          <button type="button" data-action="cancel">Cancel</button>
        </div>
      </div>`;
    const list = overlay.querySelector('ul')!;
    (overlay.querySelector('.sticial-port-picker__help') as HTMLElement).textContent = boardHelp();
    let lastSignature = '';
    let missingDrivers: string[] | null = null;
    let closed = false;

    const finish = (result: NativePortInfo | null, error?: DOMException) => {
      if (closed) return;
      closed = true;
      window.clearInterval(timer);
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      previousFocus?.focus?.();
      if (result) resolve(result);
      else reject(error ?? new DOMException('No port selected by the user.', 'NotFoundError'));
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(null);
      }
    };

    const addOption = (titleText: string, detailText: string, onPick: () => void, extraClass = '') => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `sticial-port-picker__port ${extraClass}`.trim();
      const title = document.createElement('strong');
      title.textContent = titleText;
      const detail = document.createElement('span');
      detail.textContent = detailText;
      button.append(title, detail);
      button.addEventListener('click', onPick);
      item.append(button);
      list.append(item);
    };
    const addNote = (text: string, className = 'sticial-port-picker__empty') => {
      const item = document.createElement('li');
      item.className = className;
      item.textContent = text;
      list.append(item);
    };

    /** Redraws the list when what is plugged in changed (or when asked), keeping focus otherwise. */
    let rendering = false;
    let forceAgain = false;
    const render = async (force = false) => {
      // A slow look (Windows busy with a board that keeps reconnecting) never piles up more looks.
      if (rendering) {
        if (force) forceAgain = true;
        return;
      }
      rendering = true;
      try {
        await renderOnce(force);
        while (forceAgain && !closed) {
          forceAgain = false;
          await renderOnce(true);
        }
      } finally {
        rendering = false;
      }
    };
    const renderOnce = async (force: boolean) => {
      let ports: NativePortInfo[] = [];
      let drives: Uf2DriveInfo[] = [];
      try {
        [ports, drives] = await Promise.all([
          desktopInvoke<NativePortInfo[]>('serial_list'),
          desktopInvoke<Uf2DriveInfo[]>('uf2_drives').catch(() => [] as Uf2DriveInfo[]),
        ]);
      } catch (error) {
        list.innerHTML = '';
        addNote(desktopErrorMessage(error, 'Could not list serial ports.'));
        return;
      }
      if (closed) return;
      const boardPorts = ports.filter((port) => isBoardUsbVendor(port.usbVendorId));
      const otherPorts = ports.filter((port) => !isBoardUsbVendor(port.usbVendorId));
      const shown = showOtherPorts ? [...boardPorts, ...otherPorts] : boardPorts;

      // Windows sees a board but has no driver for it: it never becomes a port. Checked once.
      if (boardPorts.length === 0 && drives.length === 0 && missingDrivers === null) {
        missingDrivers = await desktopInvoke<string[]>('usb_boards_without_driver').catch(() => []);
        if (closed) return;
      }
      const signature = JSON.stringify([shown.map((port) => port.path), drives.map((drive) => drive.path), otherPorts.length, showOtherPorts, missingDrivers]);
      if (!force && signature === lastSignature) return;
      lastSignature = signature;
      list.innerHTML = '';

      for (const drive of drives) {
        addOption(
          `Raspberry Pi Pico in install mode (drive ${drive.path.replace(/\\$/, '')})`,
          'It needs MicroPython before it can connect. Click to install it now.',
          () => finish(null, installModeError(drive)),
          'sticial-port-picker__port--install',
        );
      }
      if (shown.length === 0 && drives.length === 0) {
        addNote('No boards found yet. Plug your board in with a USB cable: it appears here by itself.');
        if (missingDrivers && missingDrivers.length > 0) {
          addNote(
            `Windows found "${missingDrivers[0]}" but has no driver for it, so it cannot be used yet. Open Settings, Windows Update, Advanced options, Optional updates, Driver updates, and install the driver for it (or ask your teacher). Then unplug the board and plug it back in.`,
            'sticial-port-picker__warning',
          );
        }
      }
      for (const port of shown) {
        const { title, detail } = portPickerLabel(
          { path: port.path, label: port.label, usbVendorId: port.usbVendorId ?? undefined, usbProductId: port.usbProductId ?? undefined },
          pickerFamily(),
        );
        addOption(title, detail, () => finish(port));
      }
      if (!showOtherPorts && otherPorts.length > 0) {
        addOption(`Show other ports (${otherPorts.length})`, 'Bluetooth and built-in ports. Use this if your board is not listed above.', () => {
          showOtherPorts = true;
          void render(true);
        });
      }
      const focused = document.activeElement;
      if (!focused || !overlay.contains(focused) || !list.contains(focused)) {
        const firstButton = list.querySelector('button') as HTMLButtonElement | null;
        (firstButton ?? (overlay.querySelector('[data-action="refresh"]') as HTMLButtonElement)).focus();
      }
    };

    overlay.addEventListener('click', (event) => {
      const action = (event.target as HTMLElement).closest('[data-action]')?.getAttribute('data-action');
      if (action === 'cancel' || event.target === overlay) finish(null);
      if (action === 'refresh') {
        missingDrivers = null;
        void render(true);
      }
    });
    document.addEventListener('keydown', onKeyDown, true);
    document.body.append(overlay);
    list.innerHTML = '<li class="sticial-port-picker__empty">Looking for boards…</li>';
    void render(true);
    // Boards plugged in while the list is open show up without pressing Refresh.
    const timer = window.setInterval(() => void render(), 1500);
  });
}

// --- Install ----------------------------------------------------------------------------------

let installed = false;

/** Provide navigator.serial in the desktop app. Safe to call more than once. */
export function installDesktopSerial() {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const serial = new DesktopSerial();
  Object.defineProperty(navigator, 'serial', { value: serial, configurable: true });

  // A reload or page change forgets open ports while the app still holds them, which blocks the
  // board for every uploader (here, the Arduino IDE, the browser) until the app quits.
  void desktopInvoke<void>('serial_close_all').catch(() => undefined);

  void desktopListen<SerialDataEvent>('serial-data', ({ id, data }) => openPorts.get(id)?.receive(data));
  void desktopListen<SerialClosedEvent>('serial-closed', ({ id, reason }) => {
    const port = openPorts.get(id);
    if (!port) return;
    openPorts.delete(id);
    port.lose(reason);
  });
}
