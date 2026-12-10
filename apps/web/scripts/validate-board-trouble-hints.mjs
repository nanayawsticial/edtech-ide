import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTsModuleLoader } from './ts-module-loader.mjs';

// What a board prints when it is in trouble (an ESP32 short of power, crashing or restarting over
// and over) becomes one plain-words hint in the Serial Monitor, not repeated every restart.

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(scriptDir, '..', 'src');
const loader = createTsModuleLoader(srcRoot);
const { createTroubleWatcher } = loader.loadModule(path.join(srcRoot, 'lib', 'serial', 'boardTroubleHints.ts'));

let clock = 0;
const watch = createTroubleWatcher(() => clock);

// Ordinary output: nothing.
assert.equal(watch('Hello from setup'), null);
assert.equal(watch('Temperature: 24.5'), null);

// Brownout: once, then quiet for a minute.
assert.equal(watch('Brownout detector was triggered')?.id, 'brownout');
clock += 1000;
assert.equal(watch('Brownout detector was triggered'), null, 'not repeated straight away');
clock += 61000;
assert.equal(watch('Brownout detector was triggered')?.id, 'brownout', 'again after a minute');

// Upload, then the Reset button, makes up to three restarts: normal. A fourth within 10 s is a boot loop.
const fresh = createTroubleWatcher(() => clock);
const resetLine = 'rst:0xc (SW_CPU_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)';
for (let index = 0; index < 3; index += 1) {
  assert.equal(fresh(resetLine), null, `restart ${index + 1}`);
  clock += 1500;
}
assert.equal(fresh(resetLine)?.id, 'boot-loop');

// Restarts far apart are not a loop.
const spaced = createTroubleWatcher(() => clock);
for (let index = 0; index < 5; index += 1) {
  clock += 4000;
  assert.equal(spaced(resetLine), null, 'restarts 4 s apart');
}

// A crash and an empty flash.
const other = createTroubleWatcher(() => clock);
assert.equal(other("Guru Meditation Error: Core  1 panic'ed (LoadProhibited). Exception was unhandled.")?.id, 'crash');
assert.equal(other('invalid header: 0xffffffff')?.id, 'no-program');

console.log('Board trouble hints validated.');
