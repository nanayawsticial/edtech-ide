import { useCallback, useEffect, useRef, useState } from 'react';
import type { SerialMessage, SerialMessageSink, SerialPartialLineSink } from './types';

/** Lines kept in the Serial Monitor: older ones drop off, so long sessions stay quick. */
const DEFAULT_MESSAGE_LIMIT = 5000;

type PendingChange = { kind: 'add'; message: SerialMessage } | { kind: 'partial'; text: string };

/**
 * The Serial Monitor's lines. A board can print hundreds of lines a second, so changes are queued
 * and applied together once per animation frame instead of re-rendering the monitor for every line.
 */
export function useSerialMessages(limit: number = DEFAULT_MESSAGE_LIMIT) {
  const [messages, setMessages] = useState<SerialMessage[]>([]);
  const pendingRef = useRef<PendingChange[]>([]);
  const frameRef = useRef<number | null>(null);

  const flush = useCallback(() => {
    frameRef.current = null;
    const changes = pendingRef.current;
    pendingRef.current = [];
    if (changes.length === 0) return;
    setMessages((previousMessages) => {
      let next = previousMessages.slice();
      for (const change of changes) {
        const last = next[next.length - 1];
        if (change.kind === 'add') {
          const message = change.message;
          if (!last?.partial) {
            next.push(message);
          } else if (message.type === 'app') {
            // The board finished its line: the whole line replaces the unfinished one.
            next[next.length - 1] = message;
          } else {
            // Keep the board's unfinished line last, where its next characters will appear.
            next[next.length - 1] = message;
            next.push(last);
          }
        } else {
          if (last?.partial) next.pop();
          if (change.text) {
            next.push({ type: 'app', text: change.text, timestamp: last?.partial ? last.timestamp : Date.now(), partial: true });
          }
        }
      }
      if (next.length > limit) {
        next = next.slice(next.length - limit);
      }
      return next;
    });
  }, [limit]);

  const schedule = useCallback(() => {
    if (frameRef.current !== null) return;
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      flush();
      return;
    }
    frameRef.current = window.requestAnimationFrame(flush);
  }, [flush]);

  useEffect(() => () => {
    if (frameRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(frameRef.current);
    }
  }, []);

  const addMessage = useCallback<SerialMessageSink>((type, text) => {
    pendingRef.current.push({ kind: 'add', message: { type, text, timestamp: Date.now() } });
    schedule();
  }, [schedule]);

  const showPartialLine = useCallback<SerialPartialLineSink>((text) => {
    pendingRef.current.push({ kind: 'partial', text });
    schedule();
  }, [schedule]);

  const clearMessages = useCallback(() => {
    pendingRef.current = [];
    setMessages([]);
  }, []);

  return {
    messages,
    addMessage,
    showPartialLine,
    clearMessages,
  };
}
