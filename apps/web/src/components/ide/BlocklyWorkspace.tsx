"use client";

import type { ReactNode } from "react";
import type { WorkspaceSvg } from "blockly";

import BlockEditor from "./BlockEditor";

interface BlocklyWorkspaceProps {
  generatorType: string;
  initialXml: string;
  onCodeChange: (code: string) => void;
  onXmlChange: (xml: string) => void;
  onWorkspaceReady?: (workspace: WorkspaceSvg | null) => void;
  selectedCategoryName?: string;
  onSelectCategory?: (category: string) => void;
  sourceCode?: string;
  isCompact?: boolean;
  /** The Serial Monitor for the right column under the code. */
  serialMonitor?: ReactNode;
  serialActive?: boolean;
}

export default function BlocklyWorkspace({
  generatorType,
  initialXml,
  onCodeChange,
  onXmlChange,
  onWorkspaceReady,
  selectedCategoryName,
  onSelectCategory,
  sourceCode,
  isCompact = false,
  serialMonitor,
  serialActive,
}: BlocklyWorkspaceProps) {
  return (
    <section className="relative flex h-full w-full min-h-0 min-w-0 flex-1 overflow-hidden rounded-[22px] border border-white/8 bg-[linear-gradient(180deg,var(--ui-immersive-from)_0%,var(--ui-immersive-to)_100%)] shadow-[0_28px_72px_-48px_rgba(0,0,0,1)] sm:rounded-[30px]">
      <BlockEditor
        generatorType={generatorType}
        initialXml={initialXml}
        onCodeChange={onCodeChange}
        onXmlChange={onXmlChange}
        onWorkspaceReady={onWorkspaceReady}
        selectedCategoryName={selectedCategoryName}
        onSelectCategory={onSelectCategory}
        sourceCode={sourceCode}
        isCompactLayout={isCompact}
        serialMonitor={serialMonitor}
        serialActive={serialActive}
      />
    </section>
  );
}
