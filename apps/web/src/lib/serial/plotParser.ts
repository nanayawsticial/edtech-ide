/**
 * Turns a line the board printed into values for the Serial Plotter, the way the Arduino IDE's
 * plotter reads them:
 *
 *   23.5                      one value ("value 1")
 *   23.5 45 1013              three values, separated by spaces, tabs, commas or semicolons
 *   temp:23.5 hum:45          named values (also "temp=23.5")
 *   Light level: 512          a name, then its value; the name can have spaces
 *   Distance: 12 cm           words after the number are ignored
 *
 * Returns null when the line holds no number (a greeting, a blank line).
 */
export interface PlotValue {
  name: string;
  value: number;
}

const NUMBER_SOURCE = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?`;
const NUMBER = new RegExp(`^${NUMBER_SOURCE}$`);
// A name, ":" or "=", then a number not followed by more of a word, a decimal point or a colon
// (so a time such as 12:21:46 is not read as "12" = 21).
const NAMED_VALUE = new RegExp(String.raw`([A-Za-z_][\w .()%°/-]*?)\s*[:=]\s*(${NUMBER_SOURCE})(?![\w.:])`, 'g');

export function parsePlotLine(line: string): PlotValue[] | null {
  const text = line.trim();
  if (!text) return null;

  const named = [...text.matchAll(NAMED_VALUE)].map((match) => ({ name: match[1].trim(), value: Number(match[2]) }));
  if (named.length > 0) {
    return named.filter((entry) => entry.name && Number.isFinite(entry.value));
  }

  // Unnamed values only when the line is nothing but numbers ("23.5 45 1013"), as the Arduino
  // plotter expects: a sentence with a number in it ("Blink 12", a start-up date) is not a reading.
  const tokens = text.split(/[\s,;\t]+/).filter(Boolean);
  if (!tokens.every((token) => NUMBER.test(token))) return null;
  return tokens.map((token, index) => ({ name: `value ${index + 1}`, value: Number(token) }));
}
