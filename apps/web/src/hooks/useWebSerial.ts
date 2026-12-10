import { useMemo } from 'react';
import { useArduinoFlash } from './web-serial/useArduinoFlash';
import { useMicroPythonProtocol } from './web-serial/useMicroPythonProtocol';
import { useSerialMessages } from './web-serial/useSerialMessages';
import { useSerialTransport } from './web-serial/useSerialTransport';
import { useMicroPythonInstall } from './web-serial/useMicroPythonInstall';

export type { SerialMessage } from './web-serial/types';

export function useWebSerial() {
  const { messages, addMessage, showPartialLine, clearMessages } = useSerialMessages();
  const transport = useSerialTransport({ addMessage, showPartialLine });
  const { executeMicroPythonRaw, identifyMicroPythonBoard, restartMicroPython, runBoardTask, runMicroPythonCommand } = useMicroPythonProtocol({
    addMessage,
    transport,
  });
  const { isFlashing, flashArduino } = useArduinoFlash({
    addMessage,
    transport,
  });
  const { isInstallingMicroPython, installMicroPython, flashEspProgram } = useMicroPythonInstall({
    addMessage,
    transport,
  });

  return useMemo(() => ({
    isConnected: transport.isConnected,
    connectedBoard: transport.connectedBoard,
    nameConnectedBoard: transport.nameConnectedBoard,
    setBoardOutputQuiet: transport.setBoardOutputQuiet,
    isFlashing,
    baudRate: transport.baudRate,
    messages,
    connect: transport.connect,
    disconnect: transport.disconnect,
    setBaudRate: transport.setBaudRate,
    writeText: transport.writeText,
    writeBytes: transport.writeBytes,
    executeMicroPythonRaw,
    identifyMicroPythonBoard,
    restartMicroPython,
    runMicroPythonCommand,
    runBoardTask,
    flashArduino,
    isInstallingMicroPython,
    installMicroPython,
    flashEspProgram,
    restartEspBoard: transport.restartEspBoard,
    resetBoard: transport.resetBoard,
    clearMessages,
    addMessage,
  }), [
    flashEspProgram,
    installMicroPython,
    isInstallingMicroPython,
    transport.restartEspBoard,
    transport.resetBoard,
    addMessage,
    clearMessages,
    executeMicroPythonRaw,
    flashArduino,
    identifyMicroPythonBoard,
    isFlashing,
    messages,
    restartMicroPython,
    runMicroPythonCommand,
    runBoardTask,
    transport.baudRate,
    transport.connect,
    transport.connectedBoard,
    transport.nameConnectedBoard,
    transport.setBoardOutputQuiet,
    transport.disconnect,
    transport.isConnected,
    transport.setBaudRate,
    transport.writeBytes,
    transport.writeText,
  ]);
}

export type WebSerialController = ReturnType<typeof useWebSerial>;
