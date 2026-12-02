"use client";

import { useEffect, useRef, useState } from 'react';
import * as Blockly from 'blockly';

/** A question Blockly asks: name a variable, confirm deleting one, or a notice. */
export type BlockDialogRequest =
  | { kind: 'prompt'; message: string; defaultValue: string; resolve: (value: string | null) => void }
  | { kind: 'confirm'; message: string; resolve: (ok: boolean) => void }
  | { kind: 'alert'; message: string; resolve: () => void };

/**
 * Routes Blockly's questions ("New variable name:", "Delete 3 uses of 'count'?") to an in-app
 * dialog instead of the browser's prompt()/confirm(), which look out of place and may not open in
 * the desktop app. Returns the open request (or null) for <BlockDialog>.
 */
export function useBlocklyDialogs() {
  const [request, setRequest] = useState<BlockDialogRequest | null>(null);

  useEffect(() => {
    Blockly.dialog.setPrompt((message, defaultValue, callback) => {
      setRequest({ kind: 'prompt', message, defaultValue, resolve: callback });
    });
    Blockly.dialog.setConfirm((message, callback) => {
      setRequest({ kind: 'confirm', message, resolve: callback });
    });
    Blockly.dialog.setAlert((message, callback) => {
      setRequest({ kind: 'alert', message, resolve: () => callback?.() });
    });
  }, []);

  return { request, close: () => setRequest(null) };
}

export function BlockDialog({ request, onClose }: { request: BlockDialogRequest; onClose: () => void }) {
  const [value, setValue] = useState(request.kind === 'prompt' ? request.defaultValue : '');
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (request.kind === 'prompt') {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else {
      confirmRef.current?.focus();
    }
  }, [request]);

  const finish = (accepted: boolean) => {
    if (request.kind === 'prompt') request.resolve(accepted ? value : null);
    else if (request.kind === 'confirm') request.resolve(accepted);
    else request.resolve();
    onClose();
  };

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center bg-[color:var(--blockly-sidebar-overlay)] px-6 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={request.message}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          finish(false);
        }
      }}
    >
      <form
        className="w-full max-w-[420px] overflow-hidden rounded-[24px] border border-[color:var(--blockly-sidebar-border-strong)] bg-[color:var(--blockly-flyout-fill)] shadow-[0_42px_110px_-54px_rgba(0,0,0,0.92)]"
        onSubmit={(event) => {
          event.preventDefault();
          finish(true);
        }}
      >
        <div className="px-6 pb-4 pt-6">
          {/* A blank line separates a heading line from the rest (e.g. a block and what it does). */}
          {request.message.split('\n\n').map((part, index) => (
            <p
              key={index}
              className={`whitespace-pre-line leading-6 ${
                index === 0 ? 'text-sm font-semibold text-[color:var(--blockly-sidebar-text)]' : 'mt-2 text-sm text-[color:var(--blockly-sidebar-text-soft)]'
              }`}
            >
              {part}
            </p>
          ))}
          {request.kind === 'prompt' ? (
            <input
              ref={inputRef}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="mt-3 w-full rounded-[12px] border border-[color:var(--blockly-sidebar-border)] bg-[color:var(--blockly-sidebar-input-bg)] px-3 py-2 text-sm text-[color:var(--blockly-sidebar-text)] outline-none focus:border-[color:var(--blockly-sidebar-border-strong)]"
              aria-label={request.message}
              spellCheck={false}
            />
          ) : null}
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-[color:var(--blockly-sidebar-border)] bg-[color:var(--blockly-sidebar-input-bg)] px-6 py-3">
          {request.kind !== 'alert' ? (
            <button
              type="button"
              onClick={() => finish(false)}
              className="rounded-[12px] border border-[color:var(--blockly-sidebar-border)] bg-[color:var(--blockly-sidebar-card)] px-4 py-2 text-sm font-medium text-[color:var(--blockly-sidebar-text)] hover:border-[color:var(--blockly-sidebar-border-strong)]"
            >
              Cancel
            </button>
          ) : null}
          <button
            ref={confirmRef}
            type="submit"
            disabled={request.kind === 'prompt' && !value.trim()}
            className="rounded-[12px] border border-amber-300/20 bg-[linear-gradient(180deg,#f2a640_0%,#dc8a26_100%)] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {request.kind === 'prompt' ? 'OK' : request.kind === 'confirm' ? 'Yes' : 'OK'}
          </button>
        </div>
      </form>
    </div>
  );
}
