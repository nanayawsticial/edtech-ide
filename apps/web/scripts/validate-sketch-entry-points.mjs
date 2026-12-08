import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTsModuleLoader } from './ts-module-loader.mjs';

// Two files in one sketch that both define setup() or loop() (a learner who added a file to write
// a second program): found before compiling, so the IDE can explain instead of a linker error.

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(scriptDir, '..', 'src');
const loader = createTsModuleLoader(srcRoot);
const { definedEntryPoints, findEntryPointConflicts, extraProgramPaths, describeConflictFunctions } = loader.loadModule(
  path.join(srcRoot, 'lib', 'projects', 'sketchEntryPoints.ts'),
);

const main = 'void setup() {\n  Serial.begin(9600);\n}\n\nvoid loop() {\n}\n';
const pray = 'void setup(){\n\n}\nvoid loop(){\n\n}\n';
const helper = '#include "helper.h"\nint twice(int x) { return x * 2; }\n';

assert.deepEqual(definedEntryPoints(main), ['setup', 'loop']);
assert.deepEqual(definedEntryPoints('void setup(void){}'), ['setup']);
assert.deepEqual(definedEntryPoints('void setup();\nvoid loop();'), [], 'declarations are not definitions');
assert.deepEqual(definedEntryPoints('// void setup() {\n/* void loop() { */\nconst char *s = "void loop() {";'), [], 'comments and strings');
assert.deepEqual(definedEntryPoints('void setupPins() {}\nvoid myloop() {}'), [], 'other names');

// The case from the classroom: main.cpp and pray.cpp both a whole program.
const conflicts = findEntryPointConflicts(
  [
    { path: 'pray.cpp', content: pray },
    { path: 'main.cpp', content: main },
  ],
  'main.cpp',
);
assert.deepEqual(conflicts, [
  { name: 'setup', paths: ['main.cpp', 'pray.cpp'] },
  { name: 'loop', paths: ['main.cpp', 'pray.cpp'] },
]);
assert.deepEqual(extraProgramPaths(conflicts), ['pray.cpp']);
assert.equal(describeConflictFunctions(conflicts), 'setup() and loop()');

// A helper file, or a header, is fine.
assert.deepEqual(
  findEntryPointConflicts([
    { path: 'main.cpp', content: main },
    { path: 'helper.cpp', content: helper },
    { path: 'helper.h', content: 'void setup() {}' },
  ], 'main.cpp'),
  [],
);
// One file only: nothing to say.
assert.deepEqual(findEntryPointConflicts([{ path: 'main.cpp', content: main }], 'main.cpp'), []);

// The library notes arduino-cli adds (here from the desktop app, with a learner's own copy too)
// come out of the log; the real error stays.
const { tidyCompileLog } = loader.loadModule(path.join(srcRoot, 'lib', 'simulator', 'compileFeedback.ts'));
const log = [
  'pray.cpp:6:2: error: expected initializer at end of input',
  '     6 | )',
  'Multiple libraries were found for "MFRC522.h"',
  '  Used: C:\\Users\\student\\AppData\\Local\\Sticial Studio\\arduino-libraries\\MFRC522',
  '  Not used: C:\\Users\\student\\Documents\\Arduino\\libraries\\MFRC522',
  'Multiple libraries were found for "LiquidCrystal_I2C.h"',
  '  Used: C:\\Users\\student\\AppData\\Local\\Sticial Studio\\arduino-libraries\\LiquidCrystal_I2C',
  '  Not used: C:\\Users\\student\\Documents\\Arduino\\libraries\\LiquidCrystal_I2C',
  'Error during build: exit status 1',
].join('\n');
assert.equal(
  tidyCompileLog(log),
  'pray.cpp:6:2: error: expected initializer at end of input\n     6 | )\nError during build: exit status 1',
);
assert.equal(tidyCompileLog('Sketch uses 924 bytes (2%) of program storage space.'), 'Sketch uses 924 bytes (2%) of program storage space.');

console.log('Sketch entry point checks passed.');
