"use client";

import { useCallback, useEffect, useState } from 'react';
import { HardDrive } from 'lucide-react';
import { desktopErrorMessage, desktopInvoke } from '@/lib/desktop/runtime';

interface ToolsFolderInfo {
  path: string;
  defaultPath: string;
  freeBytes: number | null;
  esp32Installed: boolean;
  spaceNeeded: number;
}

interface DriveSpace {
  path: string;
  freeBytes: number;
}

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/**
 * Desktop app only: where large board tools (the ESP32 tools pack, about 2.6 GB with its download)
 * are kept. Lists the computer's drives with their free space, so a full C: drive can be avoided.
 */
export default function ToolsFolderSetting() {
  const [info, setInfo] = useState<ToolsFolderInfo | null>(null);
  const [drives, setDrives] = useState<DriveSpace[]>([]);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [folder, driveList] = await Promise.all([
        desktopInvoke<ToolsFolderInfo>('tools_folder_get'),
        desktopInvoke<DriveSpace[]>('drives_list'),
      ]);
      setInfo(folder);
      setDraft(folder.path);
      setDrives(driveList);
    } catch (error) {
      setStatus({ tone: 'error', text: desktopErrorMessage(error, 'Could not read the tools folder.') });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (path: string) => {
    setSaving(true);
    setStatus(null);
    try {
      const next = await desktopInvoke<ToolsFolderInfo>('tools_folder_set', { path });
      setInfo(next);
      setDraft(next.path);
      setStatus({
        tone: 'ok',
        text: next.esp32Installed
          ? 'Saved. The ESP32 tools are already in this folder.'
          : 'Saved. The next ESP32 compile installs the ESP32 tools here.',
      });
    } catch (error) {
      setStatus({ tone: 'error', text: desktopErrorMessage(error, 'Could not use that folder.') });
    } finally {
      setSaving(false);
    }
  };

  const enoughSpace = info?.freeBytes == null || info.freeBytes >= (info?.spaceNeeded ?? 0);

  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold uppercase tracking-[0.18em] text-[var(--ui-color-text-soft)]">ESP32 tools folder</h3>
        <p className="mt-1 text-sm text-[var(--ui-color-text-muted)]">
          The first ESP32 C++ compile downloads the ESP32 tools (about 550 MB, 1.6 GB once unpacked). Keep them on a drive
          with space.
        </p>
      </div>

      <div className="ui-foundation-panel-quiet space-y-3 rounded-[22px] px-4 py-4">
        <div className="flex items-start gap-3">
          <HardDrive size={18} className="mt-0.5 shrink-0 text-[var(--ui-color-text-soft)]" />
          <div className="min-w-0 text-sm">
            <p className="break-all font-medium text-[var(--ui-color-text)]">{info?.path ?? '…'}</p>
            <p className={enoughSpace ? 'text-[var(--ui-color-text-muted)]' : 'text-amber-300'}>
              {info?.freeBytes != null ? `${gb(info.freeBytes)} free` : 'Free space unknown'}
              {info?.esp32Installed ? ' · ESP32 tools installed' : ''}
              {!enoughSpace && info ? ` · needs about ${gb(info.spaceNeeded)}: pick another drive below` : ''}
            </p>
          </div>
        </div>

        {drives.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {drives.map((drive) => (
              <button
                key={drive.path}
                type="button"
                disabled={saving}
                onClick={() => void save(`${drive.path}SticialStudio\\tools`)}
                className="rounded-full border border-[color:var(--ui-border-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--ui-color-text)] transition-colors hover:border-[color:var(--ui-color-primary)] disabled:opacity-60"
                title={`Keep the tools in ${drive.path}SticialStudio\\tools`}
              >
                Use {drive.path.replace('\\', '')} ({gb(drive.freeBytes)} free)
              </button>
            ))}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <input
            id="tools-folder-path"
            aria-label="ESP32 tools folder"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="min-w-0 flex-1 rounded-[14px] border border-[color:var(--ui-border-soft)] bg-transparent px-3 py-2 text-sm text-[var(--ui-color-text)] outline-none focus:border-[color:var(--ui-color-primary)]"
            placeholder="G:\SticialStudio\tools"
          />
          <button
            type="button"
            disabled={saving || !draft.trim() || draft.trim() === info?.path}
            onClick={() => void save(draft)}
            className="rounded-[14px] bg-[color:var(--ui-color-primary-fill)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Use this folder'}
          </button>
          {info && info.path !== info.defaultPath ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void save('')}
              className="rounded-[14px] border border-[color:var(--ui-border-soft)] px-3 py-2 text-sm text-[var(--ui-color-text-muted)] disabled:opacity-50"
            >
              Default
            </button>
          ) : null}
        </div>

        {status ? (
          <p className={`text-sm ${status.tone === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}>{status.text}</p>
        ) : null}
      </div>
    </section>
  );
}
