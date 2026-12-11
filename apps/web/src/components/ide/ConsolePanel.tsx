"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Clock,
  Copy,
  Download,
  LineChart,
  MoreHorizontal,
  Pause,
  Play,
  Power,
  RotateCcw,
  Search,
  SendHorizontal,
  Terminal,
  X,
} from 'lucide-react';
import type { SerialMessage, useWebSerial } from '../../hooks/useWebSerial';
import { useSimulationStore } from '@/stores/simulationStore';
import { useBoard } from '@/contexts/BoardContext';
import { BOARD_CONFIG } from '@/lib/boards/boardConfig';
import SerialPlotter from './SerialPlotter';

interface ConsolePanelProps {
  webSerial: ReturnType<typeof useWebSerial>;
  /** Only these messages (the blocks screen's Serial tab passes the board's output). */
  messages?: SerialMessage[];
  emptyTitle?: string;
  emptyBody?: string;
}

/** The speeds the Arduino IDE offers, plus 74880 (what an ESP8266 prints at while starting). */
const BAUD_OPTIONS = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 74880, 115200, 230400, 250000, 500000, 921600, 1000000, 2000000];

const LINE_ENDINGS = [
  // `short` is shown in the narrow picker next to the send box; `label` is the full name.
  { id: 'none', short: 'None', label: 'No line ending', value: '' },
  { id: 'nl', short: 'NL', label: 'Newline', value: '\n' },
  { id: 'cr', short: 'CR', label: 'Carriage return', value: '\r' },
  { id: 'both', short: 'NL+CR', label: 'Both NL & CR', value: '\r\n' },
] as const;
type LineEndingId = (typeof LINE_ENDINGS)[number]['id'];

const SETTINGS_KEY = 'edtech:serial-monitor';

interface MonitorSettings {
  lineEnding: LineEndingId;
  autoscroll: boolean;
  timestamps: boolean;
  showAppMessages: boolean;
  hex: boolean;
}

const DEFAULT_SETTINGS: MonitorSettings = { lineEnding: 'nl', autoscroll: true, timestamps: false, showAppMessages: true, hex: false };

function readSettings(): MonitorSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<MonitorSettings>) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function formatTime(timestamp: number) {
  const date = new Date(timestamp);
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

function toHex(text: string) {
  return Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

/** What a line looks like in the log and in a saved file: board output as it came, the app's own notes marked. */
function lineLabel(message: SerialMessage) {
  switch (message.type) {
    case 'sent':
      return '→ ';
    case 'system':
      return '· ';
    case 'error':
      return '! ';
    default:
      return '';
  }
}

/** How many lines dropped off the front between `cached` and `lines` (the smallest shift that lines them up). */
function simulatedShift(cached: SerialMessage[], lines: string[]) {
  for (let shift = 0; shift < cached.length; shift += 1) {
    const overlap = Math.min(cached.length - shift, lines.length);
    let matches = true;
    for (let index = 0; index < overlap; index += 1) {
      if (cached[shift + index].text !== lines[index]) {
        matches = false;
        break;
      }
    }
    if (matches) return shift;
  }
  return cached.length;
}

/**
 * Lines drawn in the monitor. The monitor keeps more (see useSerialMessages) for Copy and Save, but
 * drawing thousands of lines makes every new one slow to show, and slows the whole computer down.
 */
const DRAWN_LINE_LIMIT = 1000;

// Each line keeps one key for as long as it is shown. A key from its position would change for every
// line once the oldest start dropping off, and the monitor would then rebuild all of them each time.
const lineKeys = new WeakMap<SerialMessage, number>();
let nextLineKey = 0;
function lineKey(message: SerialMessage) {
  let key = lineKeys.get(message);
  if (key === undefined) {
    key = nextLineKey;
    nextLineKey += 1;
    lineKeys.set(message, key);
  }
  return key;
}

/** One line of the monitor. Drawn again only when the line itself or a display setting changes. */
const MonitorLine = React.memo(function MonitorLine({
  message,
  timestamps,
  hex,
}: {
  message: SerialMessage;
  timestamps: boolean;
  hex: boolean;
}) {
  const tone =
    message.type === 'error'
      ? 'text-rose-300'
      : message.type === 'system'
        ? 'text-sky-300/80 italic'
        : message.type === 'sent'
          ? 'text-emerald-300'
          : message.source === 'simulation'
            ? 'text-violet-200'
            : '';
  const label = lineLabel(message);
  return (
    <div className={`whitespace-pre-wrap break-all ${tone}`} data-line-type={message.type}>
      {timestamps && message.source !== 'simulation' ? (
        <span className="mr-2 select-none text-[var(--ui-color-text-soft)]">{formatTime(message.timestamp)}</span>
      ) : null}
      {label ? <span className="select-none opacity-70">{label}</span> : null}
      {hex && message.type === 'app' ? toHex(message.text) : message.text}
    </div>
  );
});

/** Lines per block of the monitor (see MonitorBlock). */
const BLOCK_SIZE = 100;

/**
 * Splits the lines into blocks of up to BLOCK_SIZE by their keys, so a line stays in the same block
 * as long as it is shown: new lines change only the last block, and old ones dropping off only the first.
 */
function splitIntoBlocks(messages: SerialMessage[]) {
  const blocks: { key: string; messages: SerialMessage[] }[] = [];
  // A group can come back after another (a line shown late, after a search): it then gets its own key.
  const seen = new Map<number, number>();
  let currentGroup = -1;
  for (const message of messages) {
    const group = Math.floor(lineKey(message) / BLOCK_SIZE);
    if (group !== currentGroup || blocks.length === 0) {
      const repeat = seen.get(group) ?? 0;
      seen.set(group, repeat + 1);
      blocks.push({ key: `${group}-${repeat}`, messages: [] });
      currentGroup = group;
    }
    blocks[blocks.length - 1].messages.push(message);
  }
  return blocks;
}

/**
 * A block of lines. Drawn again only when one of its own lines changes, so a new line costs the same
 * whether the monitor shows ten lines or a thousand.
 */
const MonitorBlock = React.memo(
  function MonitorBlock({ messages, timestamps, hex }: { messages: SerialMessage[]; timestamps: boolean; hex: boolean }) {
    return (
      <>
        {messages.map((message) => (
          <MonitorLine key={lineKey(message)} message={message} timestamps={timestamps} hex={hex} />
        ))}
      </>
    );
  },
  (previous, next) =>
    previous.timestamps === next.timestamps &&
    previous.hex === next.hex &&
    previous.messages.length === next.messages.length &&
    previous.messages.every((message, index) => message === next.messages[index]),
);

const toolbarButton =
  'inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--ui-color-text-muted)] transition-colors hover:bg-white/[0.06] hover:text-[var(--ui-color-text)] disabled:opacity-40';
const toggleOn = 'bg-[color:var(--ui-color-primary)]/18 text-[var(--ui-color-text)]';

/**
 * The Serial Monitor (what the board prints, and a box to send it text) and the Serial Plotter (a
 * live graph of the numbers it prints), with what the Arduino IDE offers: baud rate, line ending,
 * auto-scroll, timestamps, search, pause, copy, save to a file, reset the board, and a hex view.
 */
export default function ConsolePanel({
  webSerial,
  messages: filteredMessages,
  emptyTitle = 'No output yet',
  emptyBody = 'Connect a board or run something to see messages here.',
}: ConsolePanelProps) {
  const { isConnected, messages, writeText, clearMessages, baudRate, setBaudRate, resetBoard } = webSerial;
  const simulatedLines = useSimulationStore((state) => state.simulatedSerialLines);
  const clearSimulatedLines = useSimulationStore((state) => state.clearSimulatedSerialLines);
  const { currentBoard } = useBoard();
  const family = BOARD_CONFIG[currentBoard]?.family ?? null;

  const [view, setView] = useState<'monitor' | 'plotter'>('monitor');
  const [settings, setSettings] = useState<MonitorSettings>(DEFAULT_SETTINGS);
  useEffect(() => setSettings(readSettings()), []);
  const updateSettings = useCallback((patch: Partial<MonitorSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      try {
        window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // Storage can be blocked; the choice then lasts until the app closes.
      }
      return next;
    });
  }, []);

  // What the simulated board prints, as messages that keep their identity from one render to the
  // next (the plotter counts each message once, by identity, and the monitor redraws only new lines).
  // Once the store is full, each new line pushes the oldest off the front, so the cached messages are
  // matched up after that shift rather than by position.
  const simulatedCacheRef = useRef<SerialMessage[]>([]);
  const simulatedMessages = useMemo(() => {
    const cache = simulatedCacheRef.current;
    const shift = simulatedShift(cache, simulatedLines);
    const next = simulatedLines.map((text, index) =>
      cache[shift + index]?.text === text
        ? cache[shift + index]
        : { type: 'app' as const, text, timestamp: index, source: 'simulation' as const },
    );
    simulatedCacheRef.current = next;
    return next;
  }, [simulatedLines]);
  // The simulated board's lines come after the real board's messages.
  const allMessages = useMemo<SerialMessage[]>(
    () => [...(filteredMessages ?? messages), ...simulatedMessages],
    [filteredMessages, messages, simulatedMessages],
  );

  // Pause: keep showing what was there, while new lines keep arriving (and are counted).
  const [pausedAt, setPausedAt] = useState<SerialMessage[] | null>(null);
  const shownSource = pausedAt ?? allMessages;
  const newWhilePaused = pausedAt ? Math.max(0, allMessages.length - pausedAt.length) : 0;

  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const visibleMessages = useMemo(() => {
    const query = search.trim().toLowerCase();
    return shownSource.filter((message) => {
      if (!settings.showAppMessages && (message.type === 'system' || message.type === 'error')) return false;
      return !query || message.text.toLowerCase().includes(query);
    });
  }, [search, settings.showAppMessages, shownSource]);
  const drawnMessages = useMemo(
    () => (visibleMessages.length > DRAWN_LINE_LIMIT ? visibleMessages.slice(-DRAWN_LINE_LIMIT) : visibleMessages),
    [visibleMessages],
  );
  const hiddenLineCount = visibleMessages.length - drawnMessages.length;
  const drawnBlocks = useMemo(() => splitIntoBlocks(drawnMessages), [drawnMessages]);


  // Auto-scroll follows new lines; scrolling up to read stops it until "Jump to latest".
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const handleScroll = () => {
    const box = scrollRef.current;
    if (!box) return;
    setAtBottom(box.scrollHeight - box.scrollTop - box.clientHeight < 24);
  };
  const followOutput = settings.autoscroll && atBottom;
  useLayoutEffect(() => {
    if (view !== 'monitor' || !followOutput) return;
    const box = scrollRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [followOutput, view, visibleMessages]);
  const jumpToLatest = () => {
    const box = scrollRef.current;
    if (box) box.scrollTop = box.scrollHeight;
    setAtBottom(true);
    if (!settings.autoscroll) updateSettings({ autoscroll: true });
  };

  // Send box, with Up/Down to bring back earlier messages.
  const [inputValue, setInputValue] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const lineEnding = LINE_ENDINGS.find((entry) => entry.id === settings.lineEnding)?.value ?? '\n';
  const handleSend = () => {
    if (!inputValue) return;
    void writeText(inputValue, lineEnding);
    setHistory((previous) => [inputValue, ...previous.filter((entry) => entry !== inputValue)].slice(0, 50));
    setHistoryIndex(-1);
    setInputValue('');
  };
  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      handleSend();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (historyIndex < history.length - 1) {
        setHistoryIndex(historyIndex + 1);
        setInputValue(history[historyIndex + 1]);
      }
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (historyIndex > 0) {
        setHistoryIndex(historyIndex - 1);
        setInputValue(history[historyIndex - 1]);
      } else if (historyIndex === 0) {
        setHistoryIndex(-1);
        setInputValue('');
      }
    }
  };

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // The More menu closes on Escape or a click anywhere outside it.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [menuOpen]);
  const [notice, setNotice] = useState<string | null>(null);
  const showNotice = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((current) => (current === text ? null : current)), 2500);
  };
  const logText = () =>
    visibleMessages
      .map((message) => `${settings.timestamps && message.source !== 'simulation' ? `[${formatTime(message.timestamp)}] ` : ''}${lineLabel(message)}${message.text}`)
      .join('\n');
  const copyAll = async () => {
    setMenuOpen(false);
    try {
      await navigator.clipboard.writeText(logText());
      showNotice('Copied the output.');
    } catch {
      showNotice('Copying is not allowed here: use Save to file instead.');
    }
  };
  const saveToFile = () => {
    setMenuOpen(false);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const blob = new Blob([`${logText()}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `serial-monitor-${stamp}.txt`;
    link.style.display = 'none';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    showNotice(`Saved ${link.download}.`);
  };
  const handleReset = async () => {
    setMenuOpen(false);
    const done = await resetBoard(family);
    showNotice(done ? 'Restarted the board.' : 'Connect the board first.');
  };
  const clearAll = () => {
    clearMessages();
    clearSimulatedLines();
    setPausedAt(null);
  };

  return (
    <div
      className="flex h-full w-full min-h-0 flex-col overflow-hidden"
      style={{
        background:
          'linear-gradient(180deg, color-mix(in srgb, var(--ui-surface-quiet) 96%, black 4%) 0%, color-mix(in srgb, var(--ui-color-background) 92%, black 8%) 100%)',
      }}
    >
      {/* Top bar: Monitor / Plotter, connection speed, and the main controls. */}
      <div className="flex flex-shrink-0 flex-wrap items-center gap-1.5 border-b border-[color:var(--ui-border-soft)] px-3 py-2">
        <div className="inline-flex rounded-[10px] border border-[color:var(--ui-border-soft)] p-0.5" role="tablist" aria-label="Serial view">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'monitor'}
            onClick={() => setView('monitor')}
            className={`${toolbarButton} h-7 ${view === 'monitor' ? toggleOn : ''}`}
          >
            <Terminal size={13} /> Monitor
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'plotter'}
            onClick={() => setView('plotter')}
            className={`${toolbarButton} h-7 ${view === 'plotter' ? toggleOn : ''}`}
            title="Graph the numbers the board prints"
          >
            <LineChart size={13} /> Plotter
          </button>
        </div>

        <label className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-[color:var(--ui-border-soft)] px-2 text-xs" title={isConnected ? 'Change the connection speed now.' : 'The speed for the next connection.'}>
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--ui-color-text-soft)]">Baud</span>
          <select
            aria-label="Baud rate"
            value={baudRate}
            onChange={(event) => void setBaudRate(Number(event.target.value))}
            className="bg-transparent text-[var(--ui-color-text)] outline-none"
          >
            {(BAUD_OPTIONS.includes(baudRate) ? BAUD_OPTIONS : [...BAUD_OPTIONS, baudRate].sort((a, b) => a - b)).map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </label>

        {view === 'monitor' ? (
          <>
            <button
              type="button"
              onClick={() => updateSettings({ autoscroll: !settings.autoscroll })}
              className={`${toolbarButton} ${settings.autoscroll ? toggleOn : ''}`}
              aria-pressed={settings.autoscroll}
              title="Auto-scroll: follow new lines"
            >
              <ArrowDownToLine size={13} /> <span className="hidden min-[1500px]:inline">Auto-scroll</span>
            </button>
            <button
              type="button"
              onClick={() => updateSettings({ timestamps: !settings.timestamps })}
              className={`${toolbarButton} ${settings.timestamps ? toggleOn : ''}`}
              aria-pressed={settings.timestamps}
              title="Show the time each line arrived"
            >
              <Clock size={13} /> <span className="hidden min-[1500px]:inline">Time</span>
            </button>
            <button
              type="button"
              onClick={() => setPausedAt(pausedAt ? null : allMessages)}
              className={`${toolbarButton} ${pausedAt ? toggleOn : ''}`}
              aria-pressed={Boolean(pausedAt)}
              title={pausedAt ? 'Show new lines again' : 'Freeze the output to read it (new lines are still received)'}
            >
              {pausedAt ? <Play size={13} /> : <Pause size={13} />}
              <span className="hidden min-[1500px]:inline">{pausedAt ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSearchOpen((open) => !open)}
              className={`${toolbarButton} ${searchOpen || search ? toggleOn : ''}`}
              aria-pressed={searchOpen}
              title="Search the output"
            >
              <Search size={13} />
            </button>
          </>
        ) : null}

        <button type="button" onClick={clearAll} className={toolbarButton} title="Clear the output">
          <RotateCcw size={13} /> <span className="hidden min-[1500px]:inline">Clear</span>
        </button>

        <div ref={menuRef} className="relative ml-auto">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            className={toolbarButton}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="More: copy, save, reset the board, advanced"
          >
            <MoreHorizontal size={15} />
          </button>
          {menuOpen ? (
            <div
              role="menu"
              className="absolute right-0 top-full z-30 mt-1 w-60 rounded-[12px] border border-[color:var(--ui-border-strong)] bg-[color:var(--ui-menu-bg)] p-1.5 text-sm shadow-[0_18px_40px_-18px_rgba(0,0,0,0.85)]"
              onMouseLeave={() => setMenuOpen(false)}
            >
              <button type="button" role="menuitem" onClick={() => void copyAll()} className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[var(--ui-color-text)] hover:bg-white/[0.06]">
                <Copy size={14} /> Copy all output
              </button>
              <button type="button" role="menuitem" onClick={saveToFile} className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[var(--ui-color-text)] hover:bg-white/[0.06]">
                <Download size={14} /> Save output to a file
              </button>
              <button type="button" role="menuitem" onClick={() => void handleReset()} disabled={!isConnected} className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[var(--ui-color-text)] hover:bg-white/[0.06] disabled:opacity-40">
                <Power size={14} /> Reset the board
              </button>
              <div className="my-1 border-t border-[color:var(--ui-border-soft)]" />
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-[var(--ui-color-text)] hover:bg-white/[0.06]">
                Show app messages
                <input type="checkbox" checked={settings.showAppMessages} onChange={(event) => updateSettings({ showAppMessages: event.target.checked })} />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-[var(--ui-color-text)] hover:bg-white/[0.06]" title="Advanced: show each byte as hexadecimal">
                Hex view (advanced)
                <input type="checkbox" checked={settings.hex} onChange={(event) => updateSettings({ hex: event.target.checked })} />
              </label>
            </div>
          ) : null}
        </div>
      </div>

      {view === 'monitor' && searchOpen ? (
        <div className="flex flex-shrink-0 items-center gap-2 border-b border-[color:var(--ui-border-soft)] px-3 py-1.5">
          <Search size={13} className="text-[var(--ui-color-text-soft)]" />
          <input
            autoFocus
            aria-label="Search the output"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setSearch('');
                setSearchOpen(false);
              }
            }}
            placeholder="Show only lines containing…"
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--ui-color-text)] outline-none placeholder:text-[var(--ui-color-text-soft)]"
          />
          {search ? <span className="text-[11px] text-[var(--ui-color-text-soft)]">{visibleMessages.length} lines</span> : null}
          <button type="button" onClick={() => { setSearch(''); setSearchOpen(false); }} className="text-[var(--ui-color-text-soft)] hover:text-[var(--ui-color-text)]" aria-label="Close search">
            <X size={13} />
          </button>
        </div>
      ) : null}

      {view === 'plotter' ? (
        <div className="min-h-0 flex-1">
          <SerialPlotter messages={allMessages} />
        </div>
      ) : (
        <div className="relative min-h-0 flex-1">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="h-full overflow-y-auto px-3 py-2 font-mono text-[12.5px] leading-[1.55] text-[var(--ui-color-text)]"
            data-testid="serial-output"
          >
            {visibleMessages.length === 0 ? (
              <div className="flex h-full min-h-[80px] items-center justify-center text-center font-sans">
                <div className="space-y-2">
                  <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[var(--ui-color-text-soft)]">{search ? 'No matching lines' : emptyTitle}</p>
                  <p className="text-xs text-[var(--ui-color-text-muted)]">{search ? 'Try a different search.' : emptyBody}</p>
                </div>
              </div>
            ) : (
              <>
                {hiddenLineCount > 0 ? (
                  <p className="mb-1 select-none font-sans text-[11px] text-[var(--ui-color-text-soft)]" data-testid="serial-earlier-lines">
                    {hiddenLineCount.toLocaleString()} earlier {hiddenLineCount === 1 ? 'line is' : 'lines are'} not shown here. Copy and Save include them.
                  </p>
                ) : null}
                {drawnBlocks.map((block) => (
                  <MonitorBlock key={block.key} messages={block.messages} timestamps={settings.timestamps} hex={settings.hex} />
                ))}
              </>
            )}
          </div>

          {pausedAt ? (
            <button
              type="button"
              onClick={() => setPausedAt(null)}
              className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-amber-500/90 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-lg"
            >
              Paused{newWhilePaused ? ` · ${newWhilePaused} new line${newWhilePaused === 1 ? '' : 's'}` : ''} · Resume
            </button>
          ) : !followOutput && visibleMessages.length > 0 ? (
            <button
              type="button"
              onClick={jumpToLatest}
              className="absolute bottom-3 right-4 inline-flex items-center gap-1.5 rounded-full bg-[color:var(--ui-color-primary-fill)] px-3 py-1.5 text-xs font-semibold text-white shadow-lg"
            >
              <ArrowDownToLine size={13} /> Jump to latest
            </button>
          ) : null}

          {notice ? (
            <div className="absolute right-3 top-2 rounded-[10px] bg-[color:var(--ui-menu-bg)] px-3 py-1.5 text-xs text-[var(--ui-color-text)] shadow-lg" role="status">
              {notice}
            </div>
          ) : null}
        </div>
      )}

      {/* Send a line to the board, with the chosen line ending. */}
      <div className="flex flex-shrink-0 items-center gap-2 border-t border-[color:var(--ui-border-soft)] px-3 py-2">
        <div className="ui-input-surface flex min-w-0 flex-1 items-center gap-2 rounded-[10px] px-3 py-1.5">
          <input
            type="text"
            aria-label="Message to send to the board"
            value={inputValue}
            onChange={(event) => setInputValue(event.target.value)}
            onKeyDown={handleKeyDown}
            disabled={!isConnected}
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--ui-color-text)] outline-none placeholder:text-[var(--ui-color-text-soft)] disabled:opacity-50"
            placeholder={isConnected ? 'Send to the board (Enter; ↑ for earlier ones)' : 'Connect a board to send messages'}
          />
          <button
            type="button"
            onClick={handleSend}
            disabled={!isConnected || !inputValue}
            className="inline-flex items-center gap-1 rounded-[8px] px-2 py-1 text-xs font-semibold text-[var(--ui-color-primary)] disabled:opacity-40"
            title="Send"
          >
            <SendHorizontal size={13} />
            <span className="hidden min-[1500px]:inline">Send</span>
          </button>
        </div>
        <select
          aria-label="Line ending"
          value={settings.lineEnding}
          onChange={(event) => updateSettings({ lineEnding: event.target.value as LineEndingId })}
          className="h-8 w-[74px] flex-shrink-0 rounded-[10px] border border-[color:var(--ui-border-soft)] bg-transparent px-1.5 text-xs text-[var(--ui-color-text)] outline-none"
          title={`Line ending: ${LINE_ENDINGS.find((entry) => entry.id === settings.lineEnding)?.label ?? 'Newline'} (added after each message you send)`}
        >
          {LINE_ENDINGS.map((entry) => (
            <option key={entry.id} value={entry.id} title={entry.label}>{entry.short}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
