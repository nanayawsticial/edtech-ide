"use client";

import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Blocks, CircuitBoard, Code2, Download, FolderOpen, Plus, Save, Settings2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { fadeInUp } from '@/components/ui/motion';
import { useCircuitStore } from '@/stores/circuitStore';
import { SimulationWarningBar } from './SimulationWarningBar';
import BackHomeButtons from '@/components/layout/BackHomeButtons';

interface CircuitLabTopBarProps {
  projectName: string;
  boardName: string;
  codingMode: 'block' | 'text' | null;
  hasUnsavedChanges: boolean;
  isSaving: boolean;
  isConnected: boolean;
  onProjectNameChange: (name: string) => void;
  onUpload: () => void;
  onConnectDevice: () => void;
  onSaveProject: () => void;
  onOpenProject: () => void;
  onNewSketch: () => void;
  onOpenPreferences: () => void;
  /** Saves the project as a .sticial file. */
  onExportProject?: () => void;
  onOpenCodingEnvironment: () => void;
  saveStatusText?: string | null;
  saveStatusTone?: 'neutral' | 'success' | 'error';
}

function getStatusToneClass(tone: 'neutral' | 'success' | 'error') {
  switch (tone) {
    case 'success':
      return 'text-emerald-300';
    case 'error':
      return 'text-rose-300';
    default:
      return 'text-slate-400';
  }
}

export default function TopBar({
  projectName,
  boardName,
  codingMode,
  hasUnsavedChanges,
  isSaving,
  isConnected,
  onProjectNameChange,
  onUpload,
  onConnectDevice,
  onSaveProject,
  onOpenProject,
  onNewSketch,
  onOpenPreferences,
  onExportProject,
  onOpenCodingEnvironment,
  saveStatusText,
  saveStatusTone = 'neutral',
}: CircuitLabTopBarProps) {
  const clearCircuit = useCircuitStore((state) => state.clearCircuit);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const nextWorkspaceLabel = useMemo(() => (codingMode === 'block' ? 'Open Blocks' : 'Open Code'), [codingMode]);
  const nextWorkspaceIcon = codingMode === 'block' ? <Blocks size={15} /> : <Code2 size={15} />;
  const saveStatusClass = getStatusToneClass(saveStatusTone);

  void onUpload;
  void onConnectDevice;

  return (
    <>
      <motion.header
        className="overflow-hidden rounded-[18px] border border-white/6 bg-[color:var(--cl-raised)] shadow-[0_24px_54px_-42px_rgba(0,0,0,0.95)] sm:rounded-[22px]"
        variants={fadeInUp}
        initial="hidden"
        animate="visible"
      >
        <div className="flex flex-col gap-3 px-3 py-3 sm:px-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-[240px] flex-1">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] border border-white/8 bg-white/[0.04] text-slate-200">
                <CircuitBoard size={17} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">
                  <span className="rounded-full border border-white/8 bg-white/[0.04] px-2.5 py-1 text-slate-300">Circuit Lab</span>
                  <span>{boardName}</span>
                  <span className="text-slate-600">&middot;</span>
                  <span className={isConnected ? 'text-emerald-300' : 'text-slate-500'}>
                    {isConnected ? 'Device connected' : 'Virtual build stage'}
                  </span>
                  {hasUnsavedChanges ? (
                    <>
                      <span className="text-slate-600">&middot;</span>
                      <span className="text-amber-300">Unsaved</span>
                    </>
                  ) : null}
                  {saveStatusText ? (
                    <>
                      <span className="text-slate-600">&middot;</span>
                      <span className={saveStatusClass}>{saveStatusText}</span>
                    </>
                  ) : null}
                </div>
                <input
                  type="text"
                  value={projectName}
                  onChange={(event) => onProjectNameChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.currentTarget.blur();
                      onSaveProject();
                    }
                  }}
                  placeholder="Untitled Project"
                  className="mt-2 w-full bg-transparent text-[1.05rem] font-semibold tracking-[-0.04em] text-white outline-none placeholder:text-slate-500"
                />
              </div>
            </div>
          </div>

          <div className="flex w-full items-center gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 lg:w-auto lg:flex-wrap lg:justify-end lg:overflow-visible lg:pb-0">
            <BackHomeButtons
              backFallbackHref="/dashboard"
              variant="ghost"
              size="sm"
              labelClassName="hidden min-[1440px]:inline"
              buttonClassName="min-h-10 rounded-full border border-white/8 bg-white/[0.03] px-4 text-sm text-slate-300 hover:border-white/14 hover:bg-white/[0.06] hover:text-white"
            />
            <Button
              icon={nextWorkspaceIcon}
              onClick={onOpenCodingEnvironment}
              className="min-h-10 rounded-full border border-cyan-300/16 bg-[linear-gradient(180deg,var(--cl-accent-from)_0%,var(--cl-accent-to)_100%)] px-4 text-sm text-white shadow-[0_16px_32px_-24px_var(--cl-accent-glow)] hover:bg-[linear-gradient(180deg,var(--cl-accent-hover-from)_0%,var(--cl-accent-hover-to)_100%)]"
            >
              {nextWorkspaceLabel}
            </Button>
            <Button
              variant="inverse"
              icon={<Save size={15} />}
              onClick={onSaveProject}
              disabled={isSaving}
              className="min-h-10 rounded-full px-4 text-sm"
            >
              {isSaving ? 'Saving...' : 'Save'}
            </Button>
            <Button
              variant="ghost"
              icon={<FolderOpen size={15} />}
              onClick={onOpenProject}
              className="min-h-10 rounded-full border border-white/8 bg-white/[0.03] px-4 text-sm text-slate-300 hover:border-white/14 hover:bg-white/[0.06] hover:text-white"
              title="Projects"
            >
              <span className="hidden min-[1440px]:inline">Projects</span>
            </Button>
            {onExportProject ? (
              <Button
                variant="ghost"
                icon={<Download size={15} />}
                onClick={onExportProject}
                title="Save this project as a file you can copy to another computer or hand in"
                className="min-h-10 rounded-full border border-white/8 bg-white/[0.03] px-4 text-sm text-slate-300 hover:border-white/14 hover:bg-white/[0.06] hover:text-white"
              >
                <span className="hidden min-[1440px]:inline">Export</span>
              </Button>
            ) : null}
            <Button
              variant="ghost"
              icon={<Plus size={15} />}
              onClick={onNewSketch}
              className="min-h-10 rounded-full border border-white/8 bg-white/[0.03] px-4 text-sm text-slate-300 hover:border-white/14 hover:bg-white/[0.06] hover:text-white"
              title="New Sketch"
            >
              <span className="hidden min-[1440px]:inline">New Sketch</span>
            </Button>
            <Button
              variant="ghost"
              icon={<Settings2 size={15} />}
              onClick={onOpenPreferences}
              className="min-h-10 rounded-full border border-white/8 bg-white/[0.03] px-4 text-sm text-slate-300 hover:border-white/14 hover:bg-white/[0.06] hover:text-white"
              title="Preferences"
            >
              <span className="hidden min-[1440px]:inline">Preferences</span>
            </Button>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              title="Clear the circuit"
              className="inline-flex min-h-10 items-center gap-2 rounded-full border border-rose-400/16 bg-rose-400/8 px-4 py-2 text-sm font-semibold text-rose-100 transition-all hover:-translate-y-0.5 hover:border-rose-300/26 hover:bg-rose-400/12"
            >
              <Trash2 size={15} />
              <span className="hidden min-[1440px]:inline">Clear</span>
            </button>
          </div>
        </div>
      </motion.header>

      <div className="mt-2 empty:hidden">
        <SimulationWarningBar />
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Clear the whole circuit?"
        description="This removes all placed parts and wires from the current circuit canvas."
        confirmLabel="Clear circuit"
        confirmTone="danger"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          clearCircuit();
          setConfirmOpen(false);
        }}
      />
    </>
  );
}



