import * as Blockly from 'blockly';

/**
 * Everyday words a learner might type for a kind of block, keyed by a pattern of block types
 * ("wait" finds the delay blocks, "beep" finds the buzzer).
 */
const SEARCH_ALIASES: Array<[RegExp, string]> = [
  [/wait|delay|millis/, 'wait delay pause sleep time timer'],
  [/serial|print/, 'print show message serial monitor send text'],
  [/led|light|neopixel|rgb|traffic/, 'light led lamp colour color blink'],
  [/controls_if|logic_compare|logic_operation|logic_negate/, 'if decide condition else compare and or not'],
  [/repeat|forever|for_loop|while/, 'repeat loop again times forever count'],
  [/servo|motor|stepper|l298n|robot|pump/, 'move motor turn spin drive robot'],
  [/buzzer|tone/, 'sound beep music buzzer tone note speaker'],
  [/button|touch/, 'button press click switch touch'],
  [/ultrasonic|sonar/, 'distance ultrasonic sonar how far'],
  [/dht|bme280/, 'temperature humidity weather heat'],
  [/photo|bh1750/, 'light level brightness ldr dark'],
  [/potentiometer|analogread/i, 'knob dial potentiometer analog read'],
  [/oled|lcd|tft/, 'screen display show text'],
  [/math_number|math_arithmetic|math_single|math_round/, 'number maths math add plus minus times divide'],
  [/random/, 'random dice chance'],
  [/arduino_map|constrain/, 'map scale range limit'],
];

const textCache = new Map<string, string>();
let scratchWorkspace: Blockly.Workspace | null = null;

/**
 * The words a block shows ("set pin 13 to HIGH"), its type and everyday synonyms, lower-cased,
 * for matching a search. Worked out once per block type on an invisible workspace.
 */
export function getBlockSearchText(type: string) {
  const cached = textCache.get(type);
  if (cached !== undefined) return cached;
  let shown = '';
  try {
    scratchWorkspace ??= new Blockly.Workspace();
    const block = scratchWorkspace.newBlock(type);
    shown = block.toString();
    block.dispose(false);
  } catch {
    shown = '';
  }
  const aliases = SEARCH_ALIASES.filter(([pattern]) => pattern.test(type)).map(([, words]) => words);
  const text = [shown, type.replace(/_/g, ' '), ...aliases].join(' ').toLowerCase();
  textCache.set(type, text);
  return text;
}

/** True when every word of the query appears in the text ("red led" matches "set red LED on"). */
export function matchesSearch(text: string, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((word) => text.includes(word));
}
