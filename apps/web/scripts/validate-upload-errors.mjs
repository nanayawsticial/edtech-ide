import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTsModuleLoader } from './ts-module-loader.mjs';

// Uno/Nano uploads: what a failed upload tells the learner, from avrdude (desktop app) or the
// browser's STK500 code. The avrdude logs below are real ones, captured from avrdude 8.0.0-arduino1
// on an Uno.

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(scriptDir, '..', 'src');
const loader = createTsModuleLoader(srcRoot);
const { avrdudeProblem, explainUploadError } = loader.loadModule(path.join(srcRoot, 'lib', 'serial', 'uploadErrors.ts'));

const explain = (log) => explainUploadError(avrdudeProblem(log), 'Arduino Uno');

// Wrong speed or a board that never answered: avrdude retries 10 times, then says it could not
// "open" the port. The learner hears that the board did not answer, not that it is busy.
const noAnswer = [
  'Warning: attempt 1 of 10: not in sync: resp=0x00',
  'Warning: attempt 2 of 10: not in sync: resp=0xfc',
  'Warning: attempt 10 of 10: not in sync: resp=0x00',
  'Error: unable to open port COM44 for programmer arduino',
  '',
  'Avrdude done.  Thank you.',
].join('\r\n');
assert.match(avrdudeProblem(noAnswer), /not in sync/);
assert.match(explain(noAnswer), /did not answer/);

// A port that is not there any more: unplugged.
const gone = 'Error: cannot open port \\\\.\\COM99: The system cannot find the file specified.\r\r\n\r\nError: unable to open port COM99 for programmer arduino\r\n\r\nAvrdude done.  Thank you.\r\n';
assert.match(explain(gone), /unplugged/);

// Another program holds the port.
const busy = 'Error: cannot open port \\\\.\\COM44: Access is denied.\r\n\r\nError: unable to open port COM44 for programmer arduino\r\n';
assert.match(explain(busy), /busy/);

// The read-back found different bytes.
const mismatch = [
  'Verifying 9178 bytes of flash against input file irtest.ino.hex',
  'Reading | ################################################## | 100% 0.95s',
  'Warning: flash verification mismatch',
  '  device 0x61 != input 0x76 at addr 0x0002 (error)',
  'Error: flash verification mismatch',
].join('\r\n');
assert.match(avrdudeProblem(mismatch), /verification mismatch/);
assert.match(explain(mismatch), /did not store the program correctly/);

// Something unexpected: the last error line, and a generic message around it.
assert.equal(avrdudeProblem('Error: something new\r\nAvrdude done.'), 'Error: something new');
assert.equal(avrdudeProblem(''), 'avrdude stopped without saying why');
assert.match(explain('Error: something new'), /did not finish \(Error: something new\)/);

// The browser uploader's messages still map as before.
assert.match(explainUploadError('Sync failed after 3 attempts', 'Arduino Nano'), /Arduino Nano did not answer/);
assert.match(explainUploadError('Failed to open serial port', 'Arduino Uno'), /busy/);
assert.match(explainUploadError('The program on the board does not match what was sent (from byte 8192).', 'Arduino Uno'), /did not store/);

console.log('Validated upload error messages: avrdude (no answer, unplugged, busy, mismatch) and the browser uploader.');
