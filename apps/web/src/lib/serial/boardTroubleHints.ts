/**
 * Watches what a board prints in the Serial Monitor for signs of trouble a learner cannot read
 * (an ESP32's reset reasons, a crash dump) and explains them in plain words, once each.
 */

export type TroubleHint = { id: 'brownout' | 'boot-loop' | 'crash' | 'no-program'; text: string };

const HINTS: Record<TroubleHint['id'], string> = {
  brownout:
    'The board restarted because its power dipped ("brownout"). Something in the circuit draws more than USB can give, often a motor, servo, LED strip or relay, or Wi-Fi starting up on a thin cable. Power those parts separately (not from the 3V3 or 5V pin), or try a short data cable or another USB port.',
  'boot-loop':
    'The board keeps restarting. Common causes: the circuit draws too much power, a wire on GPIO 0, 2, 12 or 15 changes how the ESP32 starts, or the program crashes straight away. Unplug the circuit and see whether it stops; then add parts back one at a time.',
  crash:
    'The program crashed and the board restarted ("Guru Meditation Error"). This often comes from using a pin that does not exist on this board, an array read past its end, or running out of memory. Check the last lines your program printed before it, to see where it stopped.',
  'no-program':
    'The board started but found no program to run. Click Upload to write your program again. If this keeps happening, something wired to GPIO 12 may be changing how the ESP32 starts: unplug it and upload again.',
};

/** This many restarts this close together is a board restarting over and over (an upload and a
 * click on Reset make two or three; a board short of power restarts every second or so). */
const BOOT_LOOP_WINDOW_MS = 10000;
const BOOT_LOOP_RESTARTS = 4;
/** The same hint is not repeated more often than this. */
const REPEAT_AFTER_MS = 60000;

export function createTroubleWatcher(now: () => number = Date.now) {
  const restarts: number[] = [];
  const lastShown = new Map<TroubleHint['id'], number>();

  const show = (id: TroubleHint['id']): TroubleHint | null => {
    const at = now();
    const before = lastShown.get(id);
    if (before !== undefined && at - before < REPEAT_AFTER_MS) return null;
    lastShown.set(id, at);
    return { id, text: HINTS[id] };
  };

  /** One line the board printed; a hint to show after it, or null. */
  return (line: string): TroubleHint | null => {
    if (/Brownout detector was triggered|rst:0x0f \(BROWNOUT_RST\)/i.test(line)) {
      return show('brownout');
    }
    if (/Guru Meditation Error/i.test(line)) {
      return show('crash');
    }
    if (/invalid header: 0x(ffffffff|00000000)/i.test(line)) {
      return show('no-program');
    }
    // ESP32 ROM start-up line, e.g. "rst:0xc (SW_CPU_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)".
    if (/^rst:0x[0-9a-f]+ \(/i.test(line.trim())) {
      const at = now();
      restarts.push(at);
      while (restarts.length > 0 && at - restarts[0] > BOOT_LOOP_WINDOW_MS) restarts.shift();
      if (restarts.length >= BOOT_LOOP_RESTARTS) {
        restarts.length = 0;
        return show('boot-loop');
      }
    }
    return null;
  };
}
