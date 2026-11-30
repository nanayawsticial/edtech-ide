"use client";

import { Suspense, useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useBoard, type BoardKey, type CodingMode, type HardwareEnvironment } from "@/contexts/BoardContext";
import { useProject } from "@/contexts/ProjectContext";
import { BOARD_CONFIG } from "@/lib/boards/boardConfig";

/**
 * There is no board page any more: this picks a sensible board and opens the IDE straight away.
 * The learner changes the board from the board menu in the IDE's top bar.
 *
 * Kept as a route because the home page, the mode and language steps and old links still point
 * here with their choices in the query string.
 */
function pickBoard(current: BoardKey, language: string | null, virtual: boolean): BoardKey {
  const currentConfig = BOARD_CONFIG[current];
  if (virtual) {
    return currentConfig?.supportsBrowserSimulation ? current : "Arduino Uno";
  }
  if (language === "python") {
    return currentConfig?.language === "python" ? current : "ESP32";
  }
  if (language === "cpp") {
    return currentConfig?.language === "cpp" ? current : "Arduino Uno";
  }
  return currentConfig ? current : "Arduino Uno";
}

function OpenIdeWithBoard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    currentBoard,
    codingMode,
    hasHydrated,
    setCodingMode,
    setEnvironment,
    setLanguage,
    setGenerator,
    setCurrentBoard,
    setPendingProjectIntent,
  } = useBoard();
  const { setProjectId } = useProject();
  const startedRef = useRef(false);

  useEffect(() => {
    if (!hasHydrated || startedRef.current) {
      return;
    }
    startedRef.current = true;

    const entry = searchParams?.get("entry") ?? "";
    const modeParam = searchParams?.get("mode");
    const languageParam = searchParams?.get("language");
    const environmentParam = searchParams?.get("environment");

    const isDirectHomeEntry = entry === "block-home" || entry === "text-home";
    const isCircuitEntry = entry === "circuit-lab";
    const isVirtualEntry = entry === "virtual";

    const mode: CodingMode =
      entry === "block-home" ? "block" : entry === "text-home" ? "text" : modeParam === "block" || modeParam === "text" ? modeParam : codingMode ?? "block";
    const environment: HardwareEnvironment = isDirectHomeEntry
      ? "physical"
      : isCircuitEntry || isVirtualEntry || environmentParam === "virtual"
        ? "virtual"
        : "physical";

    const board = pickBoard(currentBoard, languageParam ?? null, environment === "virtual");
    const config = BOARD_CONFIG[board];

    setProjectId(null);
    setCurrentBoard(board);
    setEnvironment(environment);
    setCodingMode(mode);

    if (languageParam === "cpp") {
      setLanguage("cpp");
      setGenerator("arduino");
    } else if (languageParam === "python") {
      setLanguage("python");
      setGenerator("micropython");
    } else if (!isVirtualEntry) {
      setLanguage(config.language);
      setGenerator(config.generator);
    }

    setPendingProjectIntent({ source: "wizard" });
    if (!isCircuitEntry) {
      window.sessionStorage.setItem("edtech:ide-start-view", "code");
    }
    router.replace("/projects/ide");
  }, [
    codingMode,
    currentBoard,
    hasHydrated,
    router,
    searchParams,
    setCodingMode,
    setCurrentBoard,
    setEnvironment,
    setGenerator,
    setLanguage,
    setPendingProjectIntent,
    setProjectId,
  ]);

  return null;
}

export default function SelectBoardPage() {
  return (
    <Suspense fallback={null}>
      <OpenIdeWithBoard />
    </Suspense>
  );
}
