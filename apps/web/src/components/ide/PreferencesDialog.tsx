"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Check, Flame, Minus, MoonStar, Plus, RotateCcw, Settings2, Sparkles, Type, WrapText } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { pageTransition } from "@/components/ui/motion";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  clampEditorFontSize,
  MAX_EDITOR_FONT_SIZE,
  MIN_EDITOR_FONT_SIZE,
  type EditorReadabilityMode,
  type EditorWordWrapMode,
} from "@/contexts/StudioPreferencesContext";
import type { ThemeMode } from "@/contexts/ThemeContext";
import { isDesktopApp } from "@/lib/desktop/runtime";
import { useAppVersion } from "@/lib/desktop/useAppVersion";
import ToolsFolderSetting from "./ToolsFolderSetting";

interface PreferencesDialogProps {
  open: boolean;
  theme: ThemeMode;
  autoSave: boolean;
  showAdvancedBlocks: boolean;
  editorFontSize: number;
  editorWordWrap: EditorWordWrapMode;
  editorReadabilityMode: EditorReadabilityMode;
  onClose: () => void;
  onThemeChange: (theme: ThemeMode) => void;
  onAutoSaveChange: (value: boolean) => void;
  onShowAdvancedBlocksChange: (value: boolean) => void;
  onEditorFontSizeChange: (value: number) => void;
  onEditorWordWrapChange: (value: EditorWordWrapMode) => void;
  onEditorReadabilityModeChange: (value: EditorReadabilityMode) => void;
  onResetApp: () => void;
}

type PreferenceToggleProps = {
  title: string;
  description: string;
  enabled: boolean;
  onToggle: (value: boolean) => void;
};

type PreferenceChoiceOption<T extends string> = {
  id: T;
  label: string;
  description: string;
};

const themeOptions: Array<{
  id: ThemeMode;
  label: string;
  description: string;
  icon: React.ComponentType<{ size?: number }>;
}> = [
  {
    id: "dark",
    label: "Dark",
    description: "Cool contrast for longer coding sessions.",
    icon: MoonStar,
  },
  {
    id: "magma",
    label: "Magma",
    description: "Warm amber accents with a focused studio feel.",
    icon: Flame,
  },
];

const wrapOptions: PreferenceChoiceOption<EditorWordWrapMode>[] = [
  {
    id: "off",
    label: "Off",
    description: "Keep long code lines on one row for a classic IDE layout.",
  },
  {
    id: "on",
    label: "On",
    description: "Wrap long lines inside the editor when you need a tighter reading column.",
  },
];

const readabilityOptions: PreferenceChoiceOption<EditorReadabilityMode>[] = [
  {
    id: "auto",
    label: "Auto",
    description: "Turn on the readability spacing boost automatically at larger text sizes.",
  },
  {
    id: "always",
    label: "Always",
    description: "Always favor wider spacing and simpler glyph rendering while you code.",
  },
];

function PreferenceToggle({ title, description, enabled, onToggle }: PreferenceToggleProps) {
  return (
    <div className="ui-foundation-panel-quiet flex items-center justify-between gap-4 rounded-[22px] px-4 py-4">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-[var(--ui-color-text)]">{title}</h3>
        <p className="mt-1 text-sm leading-6 text-[var(--ui-color-text-muted)]">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        onClick={() => onToggle(!enabled)}
        className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition-colors duration-150 ${
          enabled
            ? "border-[color:var(--ui-color-primary)]/25 bg-[color:var(--ui-color-primary-fill)]"
            : "border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-quiet)]"
        }`}
      >
        <span
          className={`ml-1 inline-flex h-6 w-6 items-center justify-center rounded-full bg-white text-[var(--ui-color-primary)] shadow-[0_12px_24px_-18px_rgba(15,23,42,0.45)] transition-transform duration-150 ${
            enabled ? "translate-x-6" : "translate-x-0"
          }`}
        >
          <Sparkles size={12} />
        </span>
      </button>
    </div>
  );
}

function PreferenceChoiceGroup<T extends string>({
  title,
  description,
  value,
  options,
  onChange,
  icon: Icon,
}: {
  title: string;
  description: string;
  value: T;
  options: PreferenceChoiceOption<T>[];
  onChange: (value: T) => void;
  icon: React.ComponentType<{ size?: number }>;
}) {
  return (
    <div className="ui-foundation-panel-quiet rounded-[22px] px-4 py-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] text-[var(--ui-color-primary)]">
          <Icon size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-[var(--ui-color-text)]">{title}</h3>
          <p className="mt-1 text-sm leading-6 text-[var(--ui-color-text-muted)]">{description}</p>
        </div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {options.map((option) => {
          const isActive = option.id === value;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => onChange(option.id)}
              className={`rounded-[20px] border px-4 py-3 text-left transition-colors ${
                isActive
                  ? "border-[color:var(--ui-color-primary)]/28 bg-[color:var(--ui-color-primary)]/10 shadow-[0_18px_38px_-32px_rgba(24,39,75,0.45)]"
                  : "border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] hover:border-[color:var(--ui-border-strong)]"
              }`}
            >
              <div className="text-sm font-semibold text-[var(--ui-color-text)]">{option.label}</div>
              <div className="mt-1 text-xs leading-5 text-[var(--ui-color-text-muted)]">{option.description}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function FontSizeControl({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="ui-foundation-panel-quiet rounded-[22px] px-4 py-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] text-[var(--ui-color-primary)]">
          <Type size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-[var(--ui-color-text)]">Code text size</h3>
          <p className="mt-1 text-sm leading-6 text-[var(--ui-color-text-muted)]">
            Set a shared editor font size for text coding, previews, and any Monaco-powered code surfaces. Larger sizes automatically relax the IDE side panels so code keeps breathing room.
          </p>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-4 rounded-[18px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] px-4 py-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--ui-color-text-soft)]">Editor font size</div>
          <div className="mt-1 text-2xl font-semibold tracking-[-0.04em] text-[var(--ui-color-text)]">{value}px</div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            onClick={() => onChange(clampEditorFontSize(value - 1))}
            className="min-h-10 min-w-10 rounded-[14px] px-0"
            disabled={value <= MIN_EDITOR_FONT_SIZE}
          >
            <Minus size={16} />
          </Button>
          <Button
            variant="ghost"
            onClick={() => onChange(clampEditorFontSize(value + 1))}
            className="min-h-10 min-w-10 rounded-[14px] px-0"
            disabled={value >= MAX_EDITOR_FONT_SIZE}
          >
            <Plus size={16} />
          </Button>
        </div>
      </div>
      <input
        type="range"
        min={MIN_EDITOR_FONT_SIZE}
        max={MAX_EDITOR_FONT_SIZE}
        step={1}
        value={value}
        onChange={(event) => onChange(clampEditorFontSize(Number(event.target.value)))}
        className="mt-4 h-2 w-full cursor-pointer accent-[var(--ui-color-primary)]"
      />
      <div className="mt-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ui-color-text-soft)]">
        <span>{MIN_EDITOR_FONT_SIZE}px</span>
        <span>{MAX_EDITOR_FONT_SIZE}px</span>
      </div>
    </div>
  );
}

export default function PreferencesDialog({
  open,
  theme,
  autoSave,
  showAdvancedBlocks,
  editorFontSize,
  editorWordWrap,
  editorReadabilityMode,
  onClose,
  onThemeChange,
  onAutoSaveChange,
  onShowAdvancedBlocksChange,
  onEditorFontSizeChange,
  onEditorWordWrapChange,
  onEditorReadabilityModeChange,
  onResetApp,
}: PreferencesDialogProps) {
  const [confirmResetOpen, setConfirmResetOpen] = React.useState(false);
  const appVersion = useAppVersion();
  // Read after mounting: the page is first rendered where there is no desktop app to ask.
  const [isDesktop, setIsDesktop] = React.useState(false);
  React.useEffect(() => setIsDesktop(isDesktopApp()), []);

  React.useEffect(() => {
    if (!open) {
      setConfirmResetOpen(false);
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (confirmResetOpen) {
          setConfirmResetOpen(false);
          return;
        }
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [confirmResetOpen, onClose, open]);

  return (
    <>
      <AnimatePresence>
        {open ? (
          <motion.div
            className="fixed inset-0 z-[210] flex justify-end bg-slate-950/28 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: pageTransition }}
            exit={{ opacity: 0, transition: { duration: 0.18, ease: "easeOut" } }}
            onClick={onClose}
          >
            <motion.aside
              role="dialog"
              aria-modal="true"
              aria-label="Preferences"
              className="ui-foundation-panel flex h-full w-full max-w-[440px] flex-col overflow-hidden rounded-none border-l border-[color:var(--ui-border-soft)] px-5 py-5 sm:px-6"
              initial={{ x: 36, opacity: 0.82 }}
              animate={{ x: 0, opacity: 1, transition: pageTransition }}
              exit={{ x: 28, opacity: 0, transition: { duration: 0.18, ease: "easeOut" } }}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4 border-b border-[color:var(--ui-border-soft)] pb-4">
                <div>
                  <div className="inline-flex items-center gap-2 rounded-full border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-quiet)] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--ui-color-text-soft)]">
                    <Settings2 size={13} />
                    Preferences
                  </div>
                  <h2 className="mt-4 text-[1.65rem] font-semibold tracking-[-0.04em] text-[var(--ui-color-text)]">Studio controls</h2>
                  <p className="mt-2 max-w-sm text-sm leading-6 text-[var(--ui-color-text-muted)]">
                    Tune how the IDE behaves without leaving the workspace. Changes apply immediately.
                  </p>
                  {appVersion ? (
                    <p className="mt-2 text-xs font-semibold text-[var(--ui-color-text-soft)]" data-app-version={appVersion}>
                      Sticial Studio {appVersion}{isDesktop ? " · desktop app" : ""}
                    </p>
                  ) : null}
                </div>
                <Button variant="ghost" onClick={onClose} className="min-h-10 rounded-[16px] px-3 text-sm">
                  Close
                </Button>
              </div>

              <div className="mt-6 flex-1 space-y-6 overflow-y-auto pr-1">
                <section>
                  <div className="mb-3">
                    <h3 className="text-sm font-semibold uppercase tracking-[0.18em] text-[var(--ui-color-text-soft)]">Theme</h3>
                    <p className="mt-1 text-sm text-[var(--ui-color-text-muted)]">Preview the editor and Blockly workspace in one click.</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {themeOptions.map((option) => {
                      const Icon = option.icon;
                      const isActive = option.id === theme;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => onThemeChange(option.id)}
                          // .ui-foundation-panel sets border and box-shadow outside Tailwind's layers,
                          // so the selected state uses an outline, which that class leaves alone.
                          className={`relative text-left transition-all ${
                            isActive
                              ? "ui-foundation-panel rounded-[24px] outline outline-2 -outline-offset-1 outline-[color:var(--ui-color-primary)]"
                              : "ui-foundation-panel-quiet rounded-[24px] hover:border-[color:var(--ui-border-strong)]"
                          } px-4 py-4`}
                        >
                          {isActive ? (
                            <span className="absolute right-3 top-3 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--ui-color-primary-fill)] text-white">
                              <Check size={13} strokeWidth={3} />
                            </span>
                          ) : null}
                          <span className="inline-flex h-10 w-10 items-center justify-center rounded-[14px] border border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)] text-[var(--ui-color-primary)]">
                            <Icon size={16} />
                          </span>
                          <div className="mt-4 text-sm font-semibold text-[var(--ui-color-text)]">{option.label}</div>
                          <div className="mt-1 text-xs leading-5 text-[var(--ui-color-text-muted)]">{option.description}</div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold uppercase tracking-[0.18em] text-[var(--ui-color-text-soft)]">Editor</h3>
                    <p className="mt-1 text-sm text-[var(--ui-color-text-muted)]">Keep code readable and consistent across text editing surfaces.</p>
                  </div>
                  <FontSizeControl value={editorFontSize} onChange={onEditorFontSizeChange} />
                  <PreferenceChoiceGroup
                    title="Line wrapping"
                    description="Choose whether long lines stay single-row or wrap in tighter layouts."
                    value={editorWordWrap}
                    options={wrapOptions}
                    onChange={onEditorWordWrapChange}
                    icon={WrapText}
                  />
                  <PreferenceChoiceGroup
                    title="Readability mode"
                    description="Control when the editor switches to wider spacing and simplified glyph rendering."
                    value={editorReadabilityMode}
                    options={readabilityOptions}
                    onChange={onEditorReadabilityModeChange}
                    icon={Sparkles}
                  />
                </section>

                <section className="space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold uppercase tracking-[0.18em] text-[var(--ui-color-text-soft)]">Workflow</h3>
                    <p className="mt-1 text-sm text-[var(--ui-color-text-muted)]">Control save behavior and how much of the toolbox is exposed.</p>
                  </div>
                  <PreferenceToggle
                    title="Auto Save"
                    description="Save project changes in the background after edits settle. Manual save still works anytime."
                    enabled={autoSave}
                    onToggle={onAutoSaveChange}
                  />
                  <PreferenceToggle
                    title="Advanced Blocks"
                    description="Keep Messaging and Color visible. Turn this off for a simpler starter toolbox."
                    enabled={showAdvancedBlocks}
                    onToggle={onShowAdvancedBlocksChange}
                  />
                </section>

                {isDesktop ? <ToolsFolderSetting /> : null}

                <section className="ui-foundation-panel-quiet rounded-[26px] px-4 py-4">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-[16px] border border-rose-400/30 bg-rose-500/10 text-rose-300">
                      <AlertTriangle size={18} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-[var(--ui-color-text)]">Reset app state</h3>
                      <p className="mt-1 text-sm leading-6 text-[var(--ui-color-text-muted)]">
                        Clear saved theme, editor preferences, board selection, active project memory, and the in-memory circuit workspace for a fresh start.
                      </p>
                      <Button
                        variant="secondary"
                        icon={<RotateCcw size={15} />}
                        onClick={() => setConfirmResetOpen(true)}
                        className="mt-4 min-h-10 rounded-[16px] border-rose-400/30 bg-rose-500/10 px-4 py-2 text-sm text-rose-300 hover:border-rose-400/45 hover:bg-rose-500/20"
                      >
                        Reset App
                      </Button>
                    </div>
                  </div>
                </section>
              </div>
            </motion.aside>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <ConfirmDialog
        open={confirmResetOpen}
        title="Reset the IDE state?"
        description="This clears local preferences, the remembered project and board context, and the current circuit workspace. Saved cloud projects are not deleted."
        confirmLabel="Reset app"
        confirmTone="danger"
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={() => {
          setConfirmResetOpen(false);
          onResetApp();
        }}
      />
    </>
  );
}
