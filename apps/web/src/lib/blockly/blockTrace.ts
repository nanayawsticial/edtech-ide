import type { BlockLineRanges } from '@/lib/blockly/codeLineMap';

/**
 * "Which block is running?" during an Arduino Uno simulation.
 *
 * For the simulator only, the first line of each statement block's code also writes the block's
 * number (1, 2, 3, ...) to two spare registers of the Uno's chip, GPIOR1 (high byte) then GPIOR0
 * (low byte). The emulator watches GPIOR0 and reports the number, and the block editor lights up
 * that block. The writes go on the same line as the block's code, so compiler line numbers do not
 * change; the code shown, saved and uploaded never contains them.
 */
export interface BlockTraceProgram {
  /** The program with the register writes added. */
  code: string;
  /** Block id for each number: blockIds[number - 1]. */
  blockIds: string[];
}

/** GPIOR0 and GPIOR1 in the ATmega328P's data space (I/O 0x1E and 0x2A). */
export const BLOCK_TRACE_LOW_ADDRESS = 0x3e;
export const BLOCK_TRACE_HIGH_ADDRESS = 0x4a;

export function instrumentForBlockTrace(code: string, ranges: BlockLineRanges): BlockTraceProgram {
  const lines = code.split('\n');
  // The block whose code starts on each line (the innermost one when several do).
  const starts = new Map<number, { id: string; span: number }>();
  for (const [id, blockRanges] of Object.entries(ranges)) {
    for (const range of blockRanges) {
      if (range.kind !== 'code') continue;
      const span = range.end - range.start;
      const existing = starts.get(range.start);
      if (!existing || span < existing.span) starts.set(range.start, { id, span });
    }
  }

  const blockIds: string[] = [];
  for (const [line, { id }] of [...starts.entries()].sort((left, right) => left[0] - right[0])) {
    const text = lines[line - 1];
    if (text === undefined || !text.trim() || blockIds.length >= 0xffff) continue;
    blockIds.push(id);
    const number = blockIds.length;
    const indent = text.match(/^\s*/)?.[0] ?? '';
    lines[line - 1] = `${indent}GPIOR1 = ${number >> 8}; GPIOR0 = ${number & 0xff}; ${text.slice(indent.length)}`;
  }
  return { code: lines.join('\n'), blockIds };
}
