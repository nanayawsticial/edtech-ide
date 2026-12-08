"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Download, FolderOpen, Loader2, Usb, X, Zap } from "lucide-react";
import type { WebSerialController } from "@/hooks/useWebSerial";
import { isDesktopApp } from "@/lib/desktop/runtime";
import { picoFirmwareFor, type PicoFirmware } from "@/lib/serial/micropythonFirmware";
import {
  browserCanPickDrive,
  chipLabel,
  copyToDriveBrowser,
  copyToDriveDesktop,
  downloadFirmware,
  findPicoDrives,
  loadFirmware,
  PICO_USB_VENDOR_ID,
  picoDriveName,
  picoSerialPortPresent,
  sleep,
  type PicoDrive,
} from "@/lib/serial/picoInstall";
import { usePicoInstallStore, type PicoInstallReason } from "@/stores/picoInstallStore";

type Phase =
  | { step: "intro" }
  | { step: "restarting-into-install" }
  | { step: "copying"; drive?: string }
  | { step: "starting" }
  | { step: "download" }
  | { step: "done"; connected: boolean }
  | { step: "error"; message: string };

const INTRO: Record<PicoInstallReason, string | null> = {
  manual: null,
  "install-mode": "Your Pico is plugged in and waiting for MicroPython.",
  "not-listed": "Can't see your Pico in the list? A new Pico has no MicroPython yet, so it doesn't show up as a port.",
  "no-answer": "The Pico did not answer. It probably has no MicroPython yet (a new Pico never does).",
};

interface PicoInstallDialogProps {
  webSerial: WebSerialController;
  board: string;
  /** Connects the board, as the Connect button does. Resolves true when connected. */
  onConnect: () => Promise<boolean>;
}

/**
 * Installs MicroPython on a Raspberry Pi Pico, step by step, in words a learner can follow. In the
 * desktop app it finds the Pico's install drive by itself; in Chrome the learner picks the drive.
 */
export default function PicoInstallDialog({ webSerial, board, onConnect }: PicoInstallDialogProps) {
  const open = usePicoInstallStore((state) => state.open);
  const reason = usePicoInstallStore((state) => state.reason);
  const closeDialog = usePicoInstallStore((state) => state.closeDialog);
  const firmware = picoFirmwareFor(board);
  const desktop = isDesktopApp();
  const [phase, setPhase] = useState<Phase>({ step: "intro" });
  const imageRef = useRef<Uint8Array | null>(null);
  const busyRef = useRef(false);
  const { addMessage } = webSerial;

  const picoConnected = webSerial.isConnected && webSerial.connectedBoard?.family === "raspberry";

  useEffect(() => {
    if (open) setPhase({ step: "intro" });
  }, [open]);

  const getImage = useCallback(async (target: PicoFirmware) => {
    if (!imageRef.current) imageRef.current = await loadFirmware(target);
    return imageRef.current;
  }, []);

  const fail = useCallback(
    (message: string) => {
      addMessage("error", `Installing MicroPython stopped: ${message}`);
      setPhase({ step: "error", message });
    },
    [addMessage],
  );

  const wrongChipMessage = useCallback(
    (found: PicoFirmware["chip"]) =>
      `This Pico has an ${chipLabel(found)} chip, but the board chosen in the app is the ${board}. Pick the right Pico in the board menu, then try again.`,
    [board],
  );

  /** After the copy: the Pico restarts with MicroPython and comes back as a serial port. */
  const finish = useCallback(async () => {
    if (!firmware) return;
    setPhase({ step: "starting" });
    addMessage("system", `MicroPython ${firmware.version} is on the Pico. It is restarting...`);
    let connected = false;
    if (desktop) {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline && !(await picoSerialPortPresent())) await sleep(500);
      await sleep(1500); // MicroPython sets up its file system on its first start
      connected = await onConnect();
    } else {
      await sleep(4000);
      // Chrome reconnects by itself only to a Pico it was allowed to use before.
      const known = (await navigator.serial?.getPorts?.()) ?? [];
      if (known.some((port) => port.getInfo().usbVendorId === PICO_USB_VENDOR_ID)) {
        connected = await onConnect();
      }
    }
    setPhase({ step: "done", connected });
  }, [addMessage, desktop, firmware, onConnect]);

  const installOnDrive = useCallback(
    async (drive: PicoDrive) => {
      if (!firmware || busyRef.current) return;
      if (drive.chip !== firmware.chip) {
        fail(wrongChipMessage(drive.chip));
        return;
      }
      busyRef.current = true;
      try {
        setPhase({ step: "copying", drive: drive.path });
        addMessage("system", `Copying MicroPython ${firmware.version} onto the Pico (drive ${drive.path})...`);
        await copyToDriveDesktop(drive, await getImage(firmware));
        await finish();
      } catch (error) {
        fail((error as Error).message);
      } finally {
        busyRef.current = false;
      }
    },
    [addMessage, fail, finish, firmware, getImage, wrongChipMessage],
  );

  // Desktop app: watch for the Pico's drive while the dialog waits, and carry on by itself.
  useEffect(() => {
    if (!open || !desktop || (phase.step !== "intro" && phase.step !== "restarting-into-install")) return;
    let cancelled = false;
    const look = async () => {
      while (!cancelled) {
        const [drive] = await findPicoDrives();
        if (cancelled) return;
        if (drive) {
          void installOnDrive(drive);
          return;
        }
        await sleep(700);
      }
    };
    void look();
    return () => {
      cancelled = true;
    };
  }, [desktop, installOnDrive, open, phase.step]);

  /** A connected Pico is told to restart into install mode, so nobody has to hold BOOTSEL. */
  const restartIntoInstallMode = useCallback(async () => {
    setPhase({ step: "restarting-into-install" });
    addMessage("system", "Restarting the Pico into install mode...");
    const runningMicroPython = !/not running MicroPython/i.test(webSerial.connectedBoard?.name ?? "");
    try {
      if (runningMicroPython) {
        await webSerial.writeBytes(new Uint8Array([3, 3]));
        await sleep(150);
        await webSerial.writeText("import machine; machine.bootloader()", "\r\n");
        await sleep(600);
      } else {
        // A Pico running a C/C++ program restarts into install mode when opened at 1200 baud.
        await webSerial.setBaudRate(1200);
        await sleep(300);
      }
    } catch {
      // The Pico left USB as asked.
    }
    await webSerial.disconnect().catch(() => undefined);
    if (!desktop) {
      await sleep(1500);
      setPhase({ step: "intro" });
    }
  }, [addMessage, desktop, webSerial]);

  const chooseDriveInBrowser = useCallback(async () => {
    if (!firmware) return;
    try {
      const image = await getImage(firmware);
      const outcome = await copyToDriveBrowser(image, firmware.chip);
      if (outcome.result === "cancelled") return;
      if (outcome.result === "copied") {
        addMessage("system", `Copied MicroPython ${firmware.version} onto the Pico.`);
        await finish();
      } else if (outcome.result === "wrong-folder") {
        fail(`That folder is not the Pico. Pick the drive named ${picoDriveName(firmware.chip)}. It appears only while the Pico is in install mode.`);
      } else if (outcome.result === "wrong-chip") {
        fail(wrongChipMessage(outcome.chip));
      } else if (outcome.result === "unsupported") {
        downloadFirmware(firmware, image);
        setPhase({ step: "download" });
      } else {
        fail(`${outcome.message} Use "Download the file instead" below.`);
      }
    } catch (error) {
      fail((error as Error).message);
    }
  }, [addMessage, fail, finish, firmware, getImage, wrongChipMessage]);

  const downloadInstead = useCallback(async () => {
    if (!firmware) return;
    try {
      downloadFirmware(firmware, await getImage(firmware));
      setPhase({ step: "download" });
    } catch (error) {
      fail((error as Error).message);
    }
  }, [fail, firmware, getImage]);

  const connectNow = useCallback(async () => {
    const connected = await onConnect();
    setPhase({ step: "done", connected });
  }, [onConnect]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current) closeDialog();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeDialog, open]);

  if (!open || typeof document === "undefined") return null;

  const driveName = firmware ? picoDriveName(firmware.chip) : "RPI-RP2";
  const intro = INTRO[reason];
  const working = phase.step === "copying" || phase.step === "starting" || phase.step === "restarting-into-install";

  const steps = (
    <ol className="mt-3 space-y-2 text-[15px] leading-6 text-[var(--ui-color-text-muted)]">
      <li className="flex gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[color:var(--ui-color-primary)]/15 text-xs font-bold text-[var(--ui-color-primary)]">1</span>
        Unplug the Pico&apos;s USB cable.
      </li>
      <li className="flex gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[color:var(--ui-color-primary)]/15 text-xs font-bold text-[var(--ui-color-primary)]">2</span>
        <span>
          Press and hold the small white <strong className="text-[var(--ui-color-text)]">BOOTSEL</strong> button on the Pico.
        </span>
      </li>
      <li className="flex gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[color:var(--ui-color-primary)]/15 text-xs font-bold text-[var(--ui-color-primary)]">3</span>
        <span>
          Keep holding it while you plug the cable back in, then let go. A drive called{" "}
          <strong className="text-[var(--ui-color-text)]">{driveName}</strong> appears.
        </span>
      </li>
    </ol>
  );

  let body: React.ReactNode;
  if (!firmware) {
    body = <p className="mt-3 text-[15px] text-[var(--ui-color-text-muted)]">Pick a Raspberry Pi Pico in the board menu first.</p>;
  } else if (phase.step === "intro") {
    body = (
      <>
        {picoConnected ? (
          <>
            <p className="mt-3 text-[15px] leading-6 text-[var(--ui-color-text-muted)]">
              Your Pico is connected. The app can restart it into install mode and put MicroPython {firmware.version} on it.
              This replaces what is on the Pico.
            </p>
            <button
              type="button"
              onClick={() => void restartIntoInstallMode()}
              className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-[color:var(--ui-color-primary-fill)] text-sm font-semibold text-white hover:opacity-90"
            >
              <Zap size={16} /> Install MicroPython {firmware.version}
            </button>
            <p className="mt-4 text-xs font-semibold uppercase tracking-[0.12em] text-[var(--ui-color-text-soft)]">Or do it by hand</p>
          </>
        ) : null}
        {steps}
        {desktop ? (
          <div className="mt-4 flex items-center gap-3 rounded-[12px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] px-3 py-3 text-sm text-[var(--ui-color-text-muted)]">
            <Loader2 size={16} className="shrink-0 animate-spin text-[var(--ui-color-primary)]" />
            Waiting for the Pico. The app installs MicroPython {firmware.version} by itself when the drive appears.
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => void chooseDriveInBrowser()}
              className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-[color:var(--ui-color-primary-fill)] text-sm font-semibold text-white hover:opacity-90"
            >
              <FolderOpen size={16} /> {browserCanPickDrive() ? `Choose the ${driveName} drive` : "Download MicroPython"}
            </button>
            {browserCanPickDrive() ? (
              <p className="mt-2 text-xs leading-5 text-[var(--ui-color-text-soft)]">
                In the window that opens, click the {driveName} drive, then Select Folder and allow editing.
              </p>
            ) : null}
            {browserCanPickDrive() ? (
              <button
                type="button"
                onClick={() => void downloadInstead()}
                className="mt-2 flex items-center gap-1.5 text-sm font-medium text-[var(--ui-color-primary)] hover:underline"
              >
                <Download size={14} /> Download the file instead
              </button>
            ) : null}
          </>
        )}
      </>
    );
  } else if (phase.step === "download") {
    body = (
      <>
        <p className="mt-3 text-[15px] leading-6 text-[var(--ui-color-text-muted)]">
          The file <strong className="text-[var(--ui-color-text)]">{firmware.fileName}</strong> is in your Downloads folder.
        </p>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[15px] leading-6 text-[var(--ui-color-text-muted)]">
          <li>Put the Pico in install mode (hold BOOTSEL while plugging it in).</li>
          <li>Drag the file onto the {driveName} drive.</li>
          <li>The drive closes by itself after a few seconds: MicroPython is installed.</li>
        </ol>
        <button
          type="button"
          onClick={() => void connectNow()}
          className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-[color:var(--ui-color-primary-fill)] text-sm font-semibold text-white hover:opacity-90"
        >
          <Usb size={16} /> The drive closed: connect the Pico
        </button>
      </>
    );
  } else if (working) {
    const text =
      phase.step === "restarting-into-install"
        ? "Restarting the Pico into install mode..."
        : phase.step === "copying"
          ? `Copying MicroPython ${firmware.version} onto the Pico. Keep it plugged in.`
          : "MicroPython is installed. The Pico is restarting...";
    body = (
      <div className="mt-4 flex items-center gap-3 rounded-[12px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] px-3 py-4 text-[15px] text-[var(--ui-color-text)]">
        <Loader2 size={18} className="shrink-0 animate-spin text-[var(--ui-color-primary)]" />
        {text}
      </div>
    );
  } else if (phase.step === "done") {
    body = (
      <>
        <div className="mt-4 flex items-start gap-3 rounded-[12px] border border-emerald-400/30 bg-emerald-400/10 px-3 py-3 text-[15px] leading-6 text-[var(--ui-color-text)]">
          <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-400" />
          {phase.connected
            ? `MicroPython ${firmware.version} is on your Pico and it is connected. Click Upload to run your code.`
            : `MicroPython ${firmware.version} is on your Pico. Connect it, then click Upload to run your code.`}
        </div>
        {phase.connected ? null : (
          <button
            type="button"
            onClick={() => void connectNow()}
            className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-[color:var(--ui-color-primary-fill)] text-sm font-semibold text-white hover:opacity-90"
          >
            <Usb size={16} /> Connect the Pico
          </button>
        )}
      </>
    );
  } else {
    body = (
      <>
        <p className="mt-4 rounded-[12px] border border-rose-400/30 bg-rose-500/10 px-3 py-3 text-[15px] leading-6 text-[var(--ui-color-text)]">{phase.message}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setPhase({ step: "intro" })}
            className="flex h-10 items-center rounded-[12px] bg-[color:var(--ui-color-primary-fill)] px-4 text-sm font-semibold text-white hover:opacity-90"
          >
            Try again
          </button>
          {desktop ? null : (
            <button
              type="button"
              onClick={() => void downloadInstead()}
              className="flex h-10 items-center gap-1.5 rounded-[12px] border border-[color:var(--ui-border-soft)] px-4 text-sm font-semibold text-[var(--ui-color-text)]"
            >
              <Download size={14} /> Download the file instead
            </button>
          )}
        </div>
      </>
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[950] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pico-install-title"
        className="my-auto w-full max-w-[460px] rounded-[20px] border border-[color:var(--ui-border-strong)] bg-[color:var(--ui-color-surface)] p-5 text-[var(--ui-color-text)] shadow-[0_40px_90px_-40px_rgba(0,0,0,0.9)] sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--ui-color-primary)]">{board.replace(/ 2W$/, " 2 W")}</p>
            <h2 id="pico-install-title" className="mt-1 text-xl font-bold tracking-[-0.02em]">
              Install MicroPython
            </h2>
          </div>
          <button
            type="button"
            onClick={closeDialog}
            disabled={working}
            aria-label="Close"
            className="-m-1 rounded-[8px] p-1 text-[var(--ui-color-text-soft)] hover:text-[var(--ui-color-text)] disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>
        {intro && phase.step === "intro" ? <p className="mt-2 text-[15px] font-medium leading-6">{intro}</p> : null}
        {phase.step === "intro" && !picoConnected ? (
          <p className="mt-2 text-[15px] leading-6 text-[var(--ui-color-text-muted)]">
            Do this once per Pico. It takes about 20 seconds and replaces what is on the Pico.
          </p>
        ) : null}
        {body}
        {phase.step === "done" ? (
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={closeDialog}
              className="flex h-10 items-center rounded-[12px] border border-[color:var(--ui-border-soft)] px-4 text-sm font-semibold"
            >
              Close
            </button>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
