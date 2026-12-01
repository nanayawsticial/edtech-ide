"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import type { SerialMessage } from '../../hooks/useWebSerial';
import { parsePlotLine } from '@/lib/serial/plotParser';

/** Line colours that read on every theme's dark background. */
const PALETTE = ['#38bdf8', '#f59e0b', '#34d399', '#f472b6', '#a78bfa', '#facc15', '#fb7185', '#2dd4bf'];
const MAX_STORED = 2000;
const WINDOW_OPTIONS = [50, 100, 300, 1000];

interface Series {
  name: string;
  color: string;
  values: (number | null)[];
  hidden: boolean;
}

/**
 * The Serial Plotter: a live graph of the numbers the board prints, one coloured line per value,
 * read the way the Arduino IDE's plotter reads them (see lib/serial/plotParser.ts).
 */
export default function SerialPlotter({ messages }: { messages: SerialMessage[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const seriesRef = useRef<Series[]>([]);
  const samplesRef = useRef(0);
  const seenRef = useRef(new WeakSet<SerialMessage>());
  const [paused, setPaused] = useState(false);
  const [windowSize, setWindowSize] = useState(300);
  const [version, setVersion] = useState(0);
  const [size, setSize] = useState({ width: 0, height: 0 });

  // Take in lines not seen yet (paused: they are passed over, so resuming continues live).
  useEffect(() => {
    let added = false;
    for (const message of messages) {
      if (seenRef.current.has(message)) continue;
      seenRef.current.add(message);
      if (paused || message.type !== 'app' || message.partial) continue;
      const values = parsePlotLine(message.text);
      if (!values) continue;
      const series = seriesRef.current;
      for (const { name } of values) {
        if (!series.some((entry) => entry.name === name)) {
          series.push({
            name,
            color: PALETTE[series.length % PALETTE.length],
            values: new Array(samplesRef.current).fill(null),
            hidden: false,
          });
        }
      }
      for (const entry of series) {
        const found = values.find((value) => value.name === entry.name);
        entry.values.push(found ? found.value : null);
        if (entry.values.length > MAX_STORED) entry.values.shift();
      }
      samplesRef.current = Math.min(samplesRef.current + 1, MAX_STORED);
      added = true;
    }
    if (added) setVersion((value) => value + 1);
  }, [messages, paused]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) });
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Draw (once per change, at the screen's pixel density).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0 || size.height === 0) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = size.width * ratio;
    canvas.height = size.height * ratio;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);

    const styles = getComputedStyle(canvas);
    const textColor = styles.getPropertyValue('--ui-color-text-soft').trim() || '#94a3b8';
    const gridColor = styles.getPropertyValue('--ui-border-soft').trim() || 'rgba(148,163,184,0.18)';

    const visible = seriesRef.current.filter((entry) => !entry.hidden);
    const count = Math.min(windowSize, samplesRef.current);
    if (visible.length === 0 || count === 0) return;

    let min = Infinity;
    let max = -Infinity;
    for (const entry of visible) {
      for (const value of entry.values.slice(-count)) {
        if (value === null) continue;
        if (value < min) min = value;
        if (value > max) max = value;
      }
    }
    if (!Number.isFinite(min)) return;
    if (min === max) {
      min -= 1;
      max += 1;
    }
    const pad = (max - min) * 0.08;
    min -= pad;
    max += pad;

    const left = 52;
    const right = 10;
    const top = 10;
    const bottom = 22;
    const plotWidth = Math.max(10, size.width - left - right);
    const plotHeight = Math.max(10, size.height - top - bottom);
    const y = (value: number) => top + plotHeight - ((value - min) / (max - min)) * plotHeight;
    const x = (index: number) => left + (count <= 1 ? plotWidth : (index / (windowSize - 1)) * plotWidth);

    // Grid and value labels.
    context.font = '11px ui-monospace, Consolas, monospace';
    context.fillStyle = textColor;
    context.strokeStyle = gridColor;
    context.lineWidth = 1;
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    const steps = 5;
    for (let step = 0; step <= steps; step += 1) {
      const value = min + ((max - min) * step) / steps;
      const lineY = Math.round(y(value)) + 0.5;
      context.beginPath();
      context.moveTo(left, lineY);
      context.lineTo(left + plotWidth, lineY);
      context.stroke();
      const label = Math.abs(value) >= 1000 || Number.isInteger(value) ? value.toFixed(0) : value.toFixed(2);
      context.fillText(label, left - 6, lineY);
    }
    context.textAlign = 'left';
    context.textBaseline = 'top';
    const firstSample = Math.max(0, samplesRef.current - count);
    context.fillText(`${firstSample}`, left, top + plotHeight + 6);
    context.textAlign = 'right';
    context.fillText(`${samplesRef.current}`, left + plotWidth, top + plotHeight + 6);

    // One line per value; gaps where a line had no value.
    context.lineWidth = 1.8;
    context.lineJoin = 'round';
    for (const entry of visible) {
      const values = entry.values.slice(-count);
      context.strokeStyle = entry.color;
      context.beginPath();
      let drawing = false;
      values.forEach((value, index) => {
        if (value === null) {
          drawing = false;
          return;
        }
        const pointX = x(index);
        const pointY = y(value);
        if (drawing) context.lineTo(pointX, pointY);
        else context.moveTo(pointX, pointY);
        drawing = true;
      });
      context.stroke();
    }
  }, [size, version, windowSize]);

  const clear = useCallback(() => {
    seriesRef.current = [];
    samplesRef.current = 0;
    setVersion((value) => value + 1);
  }, []);

  const toggleSeries = (name: string) => {
    const entry = seriesRef.current.find((candidate) => candidate.name === name);
    if (entry) entry.hidden = !entry.hidden;
    setVersion((value) => value + 1);
  };

  const series = seriesRef.current;
  const latest = (entry: Series) => {
    for (let index = entry.values.length - 1; index >= 0; index -= 1) {
      if (entry.values[index] !== null) return entry.values[index];
    }
    return null;
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-plot-version={version}>
      <div className="flex flex-shrink-0 flex-wrap items-center gap-2 px-3 py-2">
        {series.length === 0 ? (
          <span className="text-xs text-[var(--ui-color-text-soft)]">Waiting for numbers…</span>
        ) : (
          series.map((entry) => (
            <button
              key={entry.name}
              type="button"
              onClick={() => toggleSeries(entry.name)}
              className={`inline-flex items-center gap-1.5 rounded-full border border-[color:var(--ui-border-soft)] px-2.5 py-1 text-xs transition-opacity ${entry.hidden ? 'opacity-40' : ''}`}
              title={entry.hidden ? `Show ${entry.name}` : `Hide ${entry.name}`}
              aria-pressed={!entry.hidden}
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: entry.color }} />
              <span className="text-[var(--ui-color-text)]">{entry.name}</span>
              <span className="font-mono text-[var(--ui-color-text-soft)]">{latest(entry) ?? '–'}</span>
            </button>
          ))
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <select
            aria-label="Points shown"
            value={windowSize}
            onChange={(event) => setWindowSize(Number(event.target.value))}
            className="h-7 rounded-[8px] border border-[color:var(--ui-border-soft)] bg-transparent px-1.5 text-xs text-[var(--ui-color-text)] outline-none"
            title="How many readings the graph shows"
          >
            {WINDOW_OPTIONS.map((option) => (
              <option key={option} value={option}>Last {option}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setPaused((value) => !value)}
            className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-[color:var(--ui-border-soft)] px-2 text-xs text-[var(--ui-color-text)]"
            title={paused ? 'Continue the graph' : 'Freeze the graph'}
            aria-pressed={paused}
          >
            {paused ? <Play size={12} /> : <Pause size={12} />} {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={clear}
            className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-[color:var(--ui-border-soft)] px-2 text-xs text-[var(--ui-color-text)]"
            title="Clear the graph"
          >
            <RotateCcw size={12} /> Clear
          </button>
        </div>
      </div>
      <div ref={wrapRef} className="relative min-h-0 flex-1 px-1 pb-2">
        <canvas ref={canvasRef} className="h-full w-full" aria-label="Serial Plotter graph" role="img" />
        {series.length === 0 ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center">
            <div className="max-w-sm space-y-2">
              <p className="text-sm font-semibold text-[var(--ui-color-text)]">Print numbers to graph them</p>
              <p className="text-xs leading-5 text-[var(--ui-color-text-muted)]">
                One reading per line: <code className="font-mono">Serial.println(value);</code> or, for several lines,{' '}
                <code className="font-mono">temp:23.5 hum:45</code>. In MicroPython, <code className="font-mono">print(value)</code>.
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
