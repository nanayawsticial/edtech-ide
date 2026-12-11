import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTsModuleLoader } from './ts-module-loader.mjs';

// Uno uploads: the whole compiled program reaches the board, however big, and the read-back
// catches a board that did not store it. (The upload library read only the first 8192 bytes, and
// its verify compared against that same cut-off copy: a 9 KB IR-remote sketch "uploaded" fine and
// then printed nothing.)

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(scriptDir, '..', 'src');
const loader = createTsModuleLoader(srcRoot);
const { parseIntelHex, uploadProgram } = loader.loadModule(path.join(srcRoot, 'lib', 'serial', 'intelHex.ts'));

const hexByte = (value) => value.toString(16).padStart(2, '0').toUpperCase();
function record(type, offset, data) {
  const bytes = [data.length, (offset >> 8) & 0xff, offset & 0xff, type, ...data];
  const checksum = (0x100 - (bytes.reduce((sum, value) => sum + value, 0) & 0xff)) & 0xff;
  return `:${[...bytes, checksum].map(hexByte).join('')}`;
}
function toIntelHex(image) {
  const lines = [];
  for (let address = 0; address < image.length; address += 16) {
    lines.push(record(0, address & 0xffff, Array.from(image.subarray(address, Math.min(address + 16, image.length)))));
  }
  lines.push(record(1, 0, []));
  return `${lines.join('\r\n')}\r\n`;
}

// A program the size of the IR-remote sketch that failed (9178 bytes).
const program = Uint8Array.from({ length: 9178 }, (_, index) => (index * 7 + 3) & 0xff);
const parsed = parseIntelHex(toIntelHex(program));
assert.equal(parsed.length, 9178, 'all 9178 bytes, not cut off at 8192');
assert.deepEqual(Array.from(parsed), Array.from(program));

// Gaps between records read as erased flash (0xFF).
const gapped = parseIntelHex([record(0, 0, [1, 2]), record(0, 4, [5]), record(1, 0, [])].join('\n'));
assert.deepEqual(Array.from(gapped), [1, 2, 0xff, 0xff, 5]);

// An extended linear address record moves the base address.
const extended = parseIntelHex([record(4, 0, [0, 0]), record(0, 2, [9]), record(1, 0, [])].join('\n'));
assert.deepEqual(Array.from(extended), [0xff, 0xff, 9]);

// Broken files are refused rather than uploaded half.
const good = toIntelHex(Uint8Array.of(1, 2, 3));
assert.throws(() => parseIntelHex(good.replace(/..\r\n:00000001FF/, '00\r\n:00000001FF')), /checksum/);
assert.throws(() => parseIntelHex(good.replace(':00000001FF', '')), /incomplete/);
assert.throws(() => parseIntelHex('hello'), /not valid Intel HEX/);

// A pretend Uno bootloader with 32 KB of flash.
function fakeBoard({ ignoreWritesFrom = Infinity } = {}) {
  const flash = new Uint8Array(32 * 1024).fill(0xff);
  let address = 0;
  const calls = { pagesWritten: 0, pagesRead: 0 };
  return {
    flash,
    calls,
    stk: {
      sync: async () => Uint8Array.of(0x14, 0x10),
      verifySignature: async () => Uint8Array.of(0x14, 0x1e, 0x95, 0x0f, 0x10),
      setOptions: async () => {},
      enterProgrammingMode: async () => Uint8Array.of(0x14, 0x10),
      loadAddress: async (wordAddress) => {
        address = wordAddress * 2;
        return Uint8Array.of(0x14, 0x10);
      },
      loadPage: async (bytes) => {
        calls.pagesWritten += 1;
        if (address < ignoreWritesFrom) flash.set(bytes, address);
        return Uint8Array.of(0x14, 0x10);
      },
      verifyPage: async (bytes) => {
        calls.pagesRead += 1;
        return Uint8Array.of(0x14, ...flash.subarray(address, address + bytes.length), 0x10);
      },
      exitProgrammingMode: async () => Uint8Array.of(0x14, 0x10),
    },
  };
}

const steps = [];
const board = fakeBoard();
await uploadProgram(board.stk, parsed, 128, (status, percentage) => steps.push([status, Math.round(percentage)]), 0);
assert.deepEqual(Array.from(board.flash.subarray(0, 9178)), Array.from(program), 'the whole program is on the board');
assert.equal(board.calls.pagesWritten, Math.ceil(9178 / 128));
assert.equal(board.calls.pagesRead, Math.ceil(9178 / 128));
assert.deepEqual(steps[0], ['Syncing', 0]);
assert.deepEqual(steps.at(-1), ['Complete', 100]);
assert.ok(steps.some(([status]) => status === 'Verifying'));

// A board that stops storing at 8 KB: the read-back says so instead of "Complete 100%".
const stuck = fakeBoard({ ignoreWritesFrom: 8192 });
await assert.rejects(
  uploadProgram(stuck.stk, parsed, 128, () => {}, 0),
  /does not match what was sent \(from byte 8192\)/,
);

console.log('Validated Uno uploads: whole programs past 8 KB, gaps, broken files, and a read-back that catches a bad write.');
