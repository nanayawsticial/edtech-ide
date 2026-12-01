import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTsModuleLoader } from './ts-module-loader.mjs';

// How the Serial Plotter reads the lines a board prints (src/lib/serial/plotParser.ts): the same
// formats the Arduino IDE's plotter accepts, plus "Name: value" lines that lessons often print.

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(scriptDir, '..', 'src');
const loader = createTsModuleLoader(srcRoot);
const { parsePlotLine } = loader.loadModule(path.join(srcRoot, 'lib', 'serial', 'plotParser.ts'));

const cases = [
  ['23.5', [['value 1', 23.5]]],
  ['23.5 45 1013', [['value 1', 23.5], ['value 2', 45], ['value 3', 1013]]],
  ['23.5,45,1013', [['value 1', 23.5], ['value 2', 45], ['value 3', 1013]]],
  ['23.5\t45', [['value 1', 23.5], ['value 2', 45]]],
  ['temp:23.5 hum:45', [['temp', 23.5], ['hum', 45]]],
  ['temp=23.5', [['temp', 23.5]]],
  ['Light level: 512', [['Light level', 512]]],
  ['Distance: 12 cm', [['Distance', 12]]],
  ['Temp (C): 25.4', [['Temp (C)', 25.4]]],
  ['Analog A0 = 512', [['Analog A0', 512]]],
  ['x:-3.2e2 y:+4', [['x', -320], ['y', 4]]],
  ['-7', [['value 1', -7]]],
];
for (const [line, expected] of cases) {
  assert.deepEqual(
    parsePlotLine(line),
    expected.map(([name, value]) => ({ name, value })),
    `"${line}"`,
  );
}

// Lines with no reading are not plotted.
// A sentence with a number in it, and an ESP32's start-up line, are not readings either.
for (const line of ['', '   ', 'Hello world', 'v1 v2', '192.168.1.42', 'Connected!', 'Blink 12', 'ets Jul 29 2019 12:21:46', 'rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)']) {
  assert.equal(parsePlotLine(line), null, `"${line}" has no reading`);
}

console.log(`Validated the Serial Plotter's line reading (${cases.length} formats, and lines with no reading).`);
