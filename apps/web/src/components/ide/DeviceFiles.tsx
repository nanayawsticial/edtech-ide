import React, { useState, useCallback, useRef } from 'react';
import { CircuitBoard, Download, File, RefreshCw, Zap } from 'lucide-react';
import { installMicroPythonCopy, micropythonFirmwareFor } from '@/lib/serial/micropythonFirmware';
import { useSplitViewEventBus } from './split-view/SplitViewEventBus';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/Button';
import { fadeInUp } from '@/components/ui/motion';
import { useEditorStore } from '@/stores/editorStore';
import { useBoard } from '@/contexts/BoardContext';
import type { useWebSerial } from '@/hooks/useWebSerial';

interface DeviceFile {
    name: string;
    isDir: boolean;
}

function inferFileType(filename: string): string {
    const lower = filename.toLowerCase();
    if (lower.endsWith('.cpp') || lower.endsWith('.ino') || lower.endsWith('.h')) return 'cpp';
    if (lower.endsWith('.py')) return 'python';
    if (lower.endsWith('.blockly') || lower.endsWith('.xml')) return 'blockly';
    return 'text';
}

const LIST_FILES_SCRIPT = `
import os
def _ls():
 res=[]
 for f in os.listdir():
  try:
   s=os.stat(f)
   res.append('{"name":"'+f+'","isDir":'+('true' if s[0] & 0x4000 else 'false')+'}')
  except: pass
 print('['+','.join(res)+']')
_ls()
`;

function readFileScript(filename: string): string {
    return `
try:
 with open(${JSON.stringify(filename)},'r') as f:
  print('====BEGIN====')
  print(f.read())
  print('====END====')
except Exception as e:
 print('ERROR:', e)
`;
}

export default function DeviceFiles({ webSerial }: { webSerial: ReturnType<typeof useWebSerial> }) {
    const {
        isConnected,
        runMicroPythonCommand,
        restartMicroPython,
        runBoardTask,
        setBoardOutputQuiet,
        addMessage,
        isFlashing,
        isInstallingMicroPython,
        connectedBoard,
    } = webSerial;
    const { compileStrategy, currentBoard } = useBoard();
    const eventBus = useSplitViewEventBus();
    const firmware = micropythonFirmwareFor(currentBoard);
    // null until the learner asks for the list: listing stops the program running on the board, so
    // it never happens on its own when the panel opens or the board connects.
    const [files, setFiles] = useState<DeviceFile[] | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const busyRef = useRef(false);
    const createFile = useEditorStore((state) => state.createFile);

    // A list from before a disconnect may belong to another board.
    const [wasConnected, setWasConnected] = useState(isConnected);
    if (wasConnected !== isConnected) {
        setWasConnected(isConnected);
        if (!isConnected) {
            setFiles(null);
            setProblem(null);
        }
    }

    const canTalkToBoard = isConnected && compileStrategy === 'micropython-flash' && !isFlashing && !isInstallingMicroPython;

    /**
     * Talking to the board through the raw REPL stops the learner's program (Ctrl-C). Keep that
     * exchange out of the Serial Monitor, then restart the board into main.py as Upload does.
     */
    const withProgramPaused = useCallback(<T,>(task: () => Promise<T>): Promise<T> => runBoardTask(async () => {
        setBoardOutputQuiet(true);
        try {
            return await task();
        } finally {
            try {
                addMessage('system', 'Restarting the board so your program runs again...');
                await restartMicroPython(); // turns the monitor back on just before the restart
            } catch (error) {
                addMessage('error', `Could not restart the board: ${(error as Error).message} Press its reset button to run your program again.`);
            } finally {
                setBoardOutputQuiet(false);
            }
        }
    }), [addMessage, restartMicroPython, runBoardTask, setBoardOutputQuiet]);

    const fetchFiles = useCallback(async () => {
        if (!canTalkToBoard || busyRef.current) {
            return;
        }
        busyRef.current = true;
        setIsLoading(true);
        setProblem(null);
        try {
            addMessage('system', "Reading the list of files on the board. Your program pauses for a moment.");
            const out = await withProgramPaused(() => runMicroPythonCommand(LIST_FILES_SCRIPT));
            const cleanOut = out.trim();
            if (cleanOut.startsWith('[') && cleanOut.endsWith(']')) {
                setFiles(JSON.parse(cleanOut) as DeviceFile[]);
            } else {
                console.error('Failed to parse device files:', cleanOut);
                setProblem('The board sent back something unexpected. Try Refresh again.');
            }
        } catch (error) {
            console.error(error);
            setProblem((error as Error).message);
        } finally {
            busyRef.current = false;
            setIsLoading(false);
        }
    }, [addMessage, canTalkToBoard, runMicroPythonCommand, withProgramPaused]);

    const handleReadFile = async (filename: string) => {
        if (!canTalkToBoard || busyRef.current) {
            return;
        }
        busyRef.current = true;
        setIsLoading(true);
        setProblem(null);
        try {
            addMessage('system', `Copying ${filename} from the board. Your program pauses for a moment.`);
            const out = await withProgramPaused(() => runMicroPythonCommand(readFileScript(filename)));
            if (out.includes('====BEGIN====') && out.includes('====END====')) {
                // The board ends its printed lines with \r\n.
                const content = out.split('====BEGIN====')[1].split('====END====')[0].replace(/\r\n/g, '\n').replace(/^\n/, '').replace(/\n$/, '');
                await createFile(filename, inferFileType(filename), null, content);
            } else {
                setProblem(`Could not read ${filename}: ${out.replace(/^ERROR:\s*/, '').trim() || 'the board sent nothing back.'}`);
            }
        } catch (e) {
            console.error(e);
            setProblem((e as Error).message);
        } finally {
            busyRef.current = false;
            setIsLoading(false);
        }
    };

    return (
        <motion.div
            className="flex h-full w-full flex-col overflow-hidden"
            variants={fadeInUp}
            initial="hidden"
            animate="visible"
        >
            <div className="border-b border-[color:var(--ui-border-soft)] px-4 py-4">
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-[var(--ui-color-text-soft)]">
                            <CircuitBoard size={13} className="text-[var(--ui-color-accent)]" />
                            Device files
                        </div>
                    </div>
                    <Button
                        variant="secondary"
                        icon={<RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />}
                        onClick={fetchFiles}
                        disabled={!canTalkToBoard || isLoading}
                        className="min-h-10 rounded-[16px] px-4 py-2 text-sm"
                    >
                        Refresh
                    </Button>
                </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4">
                {firmware ? (
                    <div className="ui-elevated-surface mb-4 rounded-[18px] px-4 py-4">
                        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ui-color-text)]">
                            <Zap size={15} className="text-[var(--ui-color-accent)]" />
                            Install MicroPython
                        </div>
                        <p className="mt-2 text-xs leading-5 text-[var(--ui-color-text-muted)]">
                            {installMicroPythonCopy(currentBoard, firmware, isConnected && connectedBoard?.family === 'raspberry' && !/not running|install mode/i.test(connectedBoard.name))}
                        </p>
                        <Button
                            icon={<Zap size={14} />}
                            onClick={() => eventBus.emit('device:install-micropython-request', undefined)}
                            disabled={isInstallingMicroPython || isFlashing}
                            className="mt-3 min-h-10 w-full rounded-[14px] px-4 py-2 text-sm"
                        >
                            {isInstallingMicroPython ? 'Installing… see the terminal' : `Install MicroPython ${firmware.version}`}
                        </Button>
                    </div>
                ) : null}
                {!isConnected ? (
                    <div className="ui-quiet-surface rounded-[18px] px-4 py-5 text-sm text-[var(--ui-color-text-muted)]">
                        Connect a board to browse device files.
                    </div>
                ) : compileStrategy !== 'micropython-flash' ? (
                    <div className="ui-quiet-surface rounded-[18px] px-4 py-5 text-sm text-[var(--ui-color-text-muted)]">
                        Device files are available on MicroPython workflows only.
                    </div>
                ) : (
                <>
                {problem && !isLoading ? (
                    <div role="alert" className="ui-quiet-surface mb-4 rounded-[18px] px-4 py-4 text-sm text-[var(--ui-color-text-muted)]">
                        {problem}
                    </div>
                ) : null}
                {isLoading ? (
                    <div className="space-y-3">
                        {[0, 1, 2].map((item) => (
                            <div key={item} className="ui-elevated-surface rounded-[18px] px-4 py-4 animate-pulse">
                                <div className="h-4 w-32 rounded-full bg-[color:var(--ui-border-strong)]" />
                            </div>
                        ))}
                    </div>
                ) : files === null ? (
                    <div className="ui-quiet-surface rounded-[18px] px-4 py-5 text-sm text-[var(--ui-color-text-muted)]">
                        <p className="leading-5">
                            Looking at the files on the board stops the program running on it for a moment. The board
                            restarts afterwards and runs main.py again.
                        </p>
                        <Button
                            variant="secondary"
                            icon={<File size={14} />}
                            onClick={fetchFiles}
                            disabled={!canTalkToBoard}
                            className="mt-3 min-h-10 w-full rounded-[14px] px-4 py-2 text-sm"
                        >
                            Show files on the board
                        </Button>
                    </div>
                ) : files.length === 0 ? (
                    <div className="ui-quiet-surface rounded-[18px] px-4 py-5 text-sm text-[var(--ui-color-text-muted)]">
                        No files found on the device yet.
                    </div>
                ) : (
                    <div className="space-y-3">
                        {files.map((file) => (
                            <div key={file.name} className="ui-elevated-surface flex items-center justify-between gap-3 rounded-[18px] px-4 py-4">
                                <div className="flex min-w-0 items-center gap-3">
                                    <div className="ui-icon-surface flex h-10 w-10 items-center justify-center rounded-[14px]">
                                        <File size={16} />
                                    </div>
                                    <div className="min-w-0">
                                        <p className="truncate text-sm font-semibold text-[var(--ui-color-text)]">{file.name}</p>
                                        <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--ui-color-text-soft)]">
                                            {file.isDir ? 'Folder' : 'File'}
                                        </p>
                                    </div>
                                </div>

                                {!file.isDir ? (
                                    <Button
                                        variant="secondary"
                                        icon={<Download size={14} />}
                                        onClick={() => handleReadFile(file.name)}
                                        disabled={!canTalkToBoard}
                                        className="min-h-10 rounded-[16px] px-4 py-2 text-sm"
                                    >
                                        Import
                                    </Button>
                                ) : null}
                            </div>
                        ))}
                        <p className="px-1 text-xs leading-5 text-[var(--ui-color-text-soft)]">
                            Refresh and Import pause your program, then restart the board so it runs main.py again.
                        </p>
                    </div>
                )}
                </>
                )}
            </div>
        </motion.div>
    );
}

