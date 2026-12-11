/**
 * What a failed Uno/Nano upload says to the learner. Kept free of app imports so
 * `scripts/validate-upload-errors.mjs` can test it with Node.
 */

/** Turns uploader errors (the browser's STK500 code or avrdude) into something a learner can act on. */
export function explainUploadError(message: string, board: string) {
  if (/Sync failed|receiveData timeout|timeout|not in sync|not responding/i.test(message)) {
    return `The ${board} did not answer. Check that the USB cable is plugged in firmly (some cables only charge), that you picked the right port, that the board chosen in the app matches the real board, and that no other program such as the Arduino IDE has the board open. Then try Upload again.`;
  }
  if (/cannot find the file|disappeared|disconnected|not ready/i.test(message)) {
    return 'The board was unplugged or stopped responding during the upload. Plug it back in, connect again, and retry.';
  }
  if (/Failed to open|cannot open port|Access (is )?denied|busy|in use|NetworkError/i.test(message)) {
    return 'The board is busy. Close any other program that might be using it (the Arduino IDE Serial Monitor, another browser tab), unplug the board, plug it back in, and try again.';
  }
  if (/verification mismatch|does not match what was sent/i.test(message)) {
    return `The ${board} did not store the program correctly. Unplug it, plug it back in, and upload again. If this keeps happening, the board's chip may be faulty.`;
  }
  return `The upload did not finish (${message}). Unplug the board, plug it back in, and try again.`;
}

/** The line of avrdude's output that says what went wrong. */
export function avrdudeProblem(log: string) {
  const lines = log.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return (
    lines.find((line) => /not in sync|not responding|verification mismatch|cannot open port/i.test(line)) ??
    [...lines].reverse().find((line) => /error/i.test(line)) ??
    'avrdude stopped without saying why'
  );
}
