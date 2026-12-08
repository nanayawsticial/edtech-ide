/**
 * An Arduino sketch builds every .ino/.cpp file in it into one program, so setup() and loop() may
 * appear only once. A learner who adds a file to write a second program gets "multiple definition
 * of setup()" from the linker; this finds that before compiling, so the IDE can say it plainly.
 */

export interface SketchSourceFile {
  path: string;
  content: string;
}

export interface EntryPointConflict {
  /** The function defined more than once. */
  name: 'setup' | 'loop';
  /** Every file that defines it, the sketch's main file first. */
  paths: string[];
}

/** Code with comments, strings and character literals blanked out (lengths kept). */
export function stripCommentsAndStrings(source: string): string {
  return source.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
    (match) => match.replace(/[^\n]/g, ' '),
  );
}

const DEFINITION = /\bvoid\s+(setup|loop)\s*\(\s*(?:void\s*)?\)\s*\{/g;

/** The entry points (setup, loop) a file defines. */
export function definedEntryPoints(source: string): Array<'setup' | 'loop'> {
  const found = new Set<'setup' | 'loop'>();
  for (const match of stripCommentsAndStrings(source).matchAll(DEFINITION)) {
    found.add(match[1] as 'setup' | 'loop');
  }
  return [...found];
}

const isCodeFile = (path: string) => /\.(ino|cpp|cc|cxx|c)$/i.test(path);

/** setup()/loop() defined in more than one of the sketch's files. */
export function findEntryPointConflicts(files: SketchSourceFile[], entryPath?: string | null): EntryPointConflict[] {
  const byName = new Map<'setup' | 'loop', string[]>();
  for (const file of files) {
    if (!isCodeFile(file.path)) continue;
    for (const name of definedEntryPoints(file.content)) {
      byName.set(name, [...(byName.get(name) ?? []), file.path]);
    }
  }
  const conflicts: EntryPointConflict[] = [];
  for (const name of ['setup', 'loop'] as const) {
    const paths = byName.get(name) ?? [];
    if (paths.length < 2) continue;
    const ordered = entryPath && paths.includes(entryPath) ? [entryPath, ...paths.filter((path) => path !== entryPath)] : paths;
    conflicts.push({ name, paths: ordered });
  }
  return conflicts;
}

/** The files to move out (all but the main one), from conflicts. */
export function extraProgramPaths(conflicts: EntryPointConflict[]): string[] {
  const extra = new Set<string>();
  for (const conflict of conflicts) {
    conflict.paths.slice(1).forEach((path) => extra.add(path));
  }
  return [...extra];
}

/** "setup()", "setup() and loop()". */
export function describeConflictFunctions(conflicts: EntryPointConflict[]): string {
  return conflicts.map((conflict) => `${conflict.name}()`).join(' and ');
}
