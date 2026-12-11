/**
 * Reads an Intel HEX file (what the Arduino compiler produces) into the bytes to write to the
 * board's flash, starting at address 0. Gaps are filled with 0xFF, as erased flash reads.
 *
 * The upload library's own reader stopped after the first 8192 bytes: a bigger program reached the
 * board cut off, and its "verify" compared against the same cut-off copy, so the upload still said
 * "Complete 100%" while the board ran half a program (and printed nothing).
 */
export function parseIntelHex(text: string): Uint8Array {
  const chunks: Array<{ address: number; bytes: Uint8Array }> = [];
  let base = 0;
  let end = 0;
  let sawEndOfFile = false;

  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length && !sawEndOfFile; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;
    const lineNumber = index + 1;
    if (!line.startsWith(':') || line.length < 11 || line.length % 2 === 0) {
      throw new Error(`Line ${lineNumber} of the compiled program is not valid Intel HEX.`);
    }
    const record = new Uint8Array((line.length - 1) / 2);
    for (let i = 0; i < record.length; i += 1) {
      const value = Number.parseInt(line.slice(1 + i * 2, 3 + i * 2), 16);
      if (Number.isNaN(value)) throw new Error(`Line ${lineNumber} of the compiled program is not valid Intel HEX.`);
      record[i] = value;
    }
    const length = record[0];
    if (record.length !== length + 5) {
      throw new Error(`Line ${lineNumber} of the compiled program has the wrong length.`);
    }
    const sum = record.reduce((total, value) => (total + value) & 0xff, 0);
    if (sum !== 0) {
      throw new Error(`Line ${lineNumber} of the compiled program has a bad checksum.`);
    }
    const offset = (record[1] << 8) | record[2];
    const type = record[3];
    const data = record.subarray(4, 4 + length);

    switch (type) {
      case 0x00: {
        const address = base + offset;
        chunks.push({ address, bytes: data.slice() });
        end = Math.max(end, address + length);
        break;
      }
      case 0x01:
        sawEndOfFile = true;
        break;
      case 0x02:
        base = ((data[0] << 8) | data[1]) << 4;
        break;
      case 0x04:
        base = ((data[0] << 8) | data[1]) << 16;
        break;
      case 0x03:
      case 0x05:
        break; // start addresses: not needed to write flash
      default:
        throw new Error(`Line ${lineNumber} of the compiled program has an unknown record type (${type}).`);
    }
  }

  if (!sawEndOfFile) {
    throw new Error('The compiled program is incomplete (its end-of-file line is missing).');
  }

  const image = new Uint8Array(end).fill(0xff);
  for (const chunk of chunks) image.set(chunk.bytes, chunk.address);
  return image;
}

/** The parts of an STK500 bootloader connection the upload needs (the stk500-esm class has them). */
export interface StkConnection {
  sync(attempts: number): Promise<Uint8Array>;
  verifySignature(): Promise<Uint8Array>;
  setOptions(options: Record<string, number>): Promise<void>;
  enterProgrammingMode(): Promise<Uint8Array>;
  loadAddress(wordAddress: number): Promise<Uint8Array>;
  loadPage(bytes: Uint8Array): Promise<Uint8Array>;
  /** Reads a page back; the reply is INSYNC, the page's bytes, then OK. */
  verifyPage(bytes: Uint8Array): Promise<Uint8Array>;
  exitProgrammingMode(): Promise<Uint8Array>;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Writes the whole program page by page, then reads every page back and compares it, byte for
 * byte. (The library's own verify only checked that a reply of the right length came back.)
 */
export async function uploadProgram(
  stk: StkConnection,
  image: Uint8Array,
  pageSize: number,
  onProgress: (status: string, percentage: number) => void,
  pageGapMs = 4,
): Promise<void> {
  const pages: number[] = [];
  for (let address = 0; address < image.length; address += pageSize) pages.push(address);
  const pageAt = (address: number) => image.subarray(address, Math.min(address + pageSize, image.length));

  onProgress('Syncing', 0);
  await stk.sync(3);
  await stk.sync(3);
  await stk.sync(3);
  onProgress('Verifying signature', 10);
  await stk.verifySignature();
  onProgress('Setting options', 20);
  await stk.setOptions({ pagesizehigh: (pageSize >> 8) & 0xff, pagesizelow: pageSize & 0xff });
  onProgress('Entering programming mode', 30);
  await stk.enterProgrammingMode();

  for (let index = 0; index < pages.length; index += 1) {
    await stk.loadAddress(pages[index] >> 1); // the bootloader counts flash in 2-byte words
    await stk.loadPage(pageAt(pages[index]));
    if (pageGapMs) await pause(pageGapMs);
    onProgress('Uploading', 40 + ((index + 1) / pages.length) * 30);
  }

  for (let index = 0; index < pages.length; index += 1) {
    const expected = pageAt(pages[index]);
    await stk.loadAddress(pages[index] >> 1);
    const reply = await stk.verifyPage(expected);
    const stored = reply.subarray(1, 1 + expected.length);
    const mismatch = expected.findIndex((value, i) => stored[i] !== value);
    if (stored.length !== expected.length || mismatch !== -1) {
      const at = pages[index] + Math.max(mismatch, 0);
      throw new Error(`The program on the board does not match what was sent (from byte ${at}).`);
    }
    onProgress('Verifying', 70 + ((index + 1) / pages.length) * 25);
  }

  onProgress('Exiting programming mode', 95);
  await stk.exitProgrammingMode();
  onProgress('Complete', 100);
}
