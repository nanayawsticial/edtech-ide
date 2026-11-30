"use client";

import React from 'react';

import ComponentRenderer from './ComponentRenderer';
import GridLayer from './GridLayer';
import InteractionLayer from './InteractionLayer';
import type { CanvasTransform, MountPreviewState, SceneGraph, WireDraftState, WorldPinNode } from './sceneTypes';
import WireEngine from './WireEngine';
import { canMountToBreadboard } from '@/lib/wiring/breadboardMounting';

// Rendered once: an inline <style> inside the canvas was rewritten on every drag frame, which made
// the browser re-parse it and restyle every element on the page (thousands of breadboard holes).
const CANVAS_CSS = `
    wokwi-arduino-uno, wokwi-led, wokwi-servo, wokwi-hc-sr04, wokwi-dht22, wokwi-ssd1306, wokwi-pushbutton, wokwi-potentiometer, wokwi-lcd1602, wokwi-resistor,
    wokwi-buzzer, wokwi-rgb-led, wokwi-photoresistor-sensor, wokwi-small-sound-sensor {
      display: block;
      width: 100%;
      height: 100%;
    }
    @keyframes wire-pulse {
      0%   { filter: drop-shadow(0 0 4px var(--wire-color)); opacity: 0.16; }
      50%  { filter: drop-shadow(0 0 12px var(--wire-color)) drop-shadow(0 0 24px var(--wire-color)); opacity: 0.55; }
      100% { filter: drop-shadow(0 0 4px var(--wire-color)); opacity: 0.16; }
    }
    @keyframes wire-draw {
      from { stroke-dashoffset: 1000; }
      to   { stroke-dashoffset: 0; }
    }
    @keyframes wire-preview-flow {
      from { stroke-dashoffset: 0; }
      to   { stroke-dashoffset: -40; }
    }
    @keyframes led-glow {
      0%   { filter: drop-shadow(0 0 10px var(--led-color)); box-shadow: inset 0 0 10px var(--led-color); opacity: 0.7; }
      50%  { filter: drop-shadow(0 0 25px var(--led-color)); box-shadow: inset 0 0 20px var(--led-color); opacity: 1; }
      100% { filter: drop-shadow(0 0 10px var(--led-color)); box-shadow: inset 0 0 10px var(--led-color); opacity: 0.7; }
    }
    @keyframes component-selected-halo {
      0%, 100% { opacity: 0.3; }
      50%      { opacity: 0.9; }
    }
    .animate-wire-draw { stroke-dasharray: 1000; animation: wire-draw 400ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards; }
    .animate-wire-preview { animation: wire-preview-flow 1s linear infinite; }
    .animate-wire-pulse { animation: wire-pulse 2s ease-in-out infinite; }
    .animate-led-glow { animation: led-glow 1.5s ease-in-out infinite; }
    .animate-component-selected-halo { animation: component-selected-halo 2s ease-in-out infinite; will-change: opacity; }
`;
const CANVAS_STYLE = <style dangerouslySetInnerHTML={{ __html: CANVAS_CSS }} />;

interface CanvasInteractionProps {
  pins: WorldPinNode[];
  visiblePinTargetIds: Set<string>;
  highlightedPinIds: Set<string>;
  validTargetPinId: string | null;
  mountPreview: MountPreviewState | null;
  isDraggingComponent?: boolean;
  wireDraft: WireDraftState | null;
  cursor: string;
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onWheel: (event: React.WheelEvent<HTMLDivElement>) => void;
}

interface CanvasEngineProps {
  scene: SceneGraph;
  transform: CanvasTransform;
  interactionProps: CanvasInteractionProps;
  containerRef?: React.RefObject<HTMLDivElement | null>;
  recentlyCreatedWireId?: string | null;
  recentlyConnectedPinId?: string | null;
  /** Wires picked with a selection box. */
  selectedWireIds?: ReadonlySet<string>;
}

export default function CanvasEngine({
  scene,
  transform,
  interactionProps,
  containerRef,
  recentlyCreatedWireId,
  recentlyConnectedPinId,
  selectedWireIds,
}: CanvasEngineProps) {
  const connectedComponentIds = new Set<string>();
  scene.wires.forEach((wire) => {
    const fromPin = wire.fromAnchorId ? scene.pinById[wire.fromAnchorId] : null;
    const toPin = wire.toAnchorId ? scene.pinById[wire.toAnchorId] : null;
    if (fromPin?.componentId) connectedComponentIds.add(fromPin.componentId);
    if (toPin?.componentId) connectedComponentIds.add(toPin.componentId);
  });

  // Parts lying on top of the breadboard without their legs in its holes (for example after a
  // rotation that does not fit there): drawn as "not plugged in", since they connect to nothing.
  const breadboardRects = scene.components
    .filter((node) => node.definition.id === 'BREADBOARD')
    .map((node) => ({ x: node.position.x, y: node.position.y, width: node.size.width, height: node.size.height }));
  const looseOnBreadboardIds = new Set<string>();
  if (breadboardRects.length > 0) {
    scene.components.forEach((node) => {
      if (node.definition.id === 'BREADBOARD' || node.isDragging || node.component.mountedPlacement?.mounted) return;
      if (!canMountToBreadboard(node.definition)) return;
      const centerX = node.position.x + node.size.width / 2;
      const centerY = node.position.y + node.size.height / 2;
      if (breadboardRects.some((rect) => centerX >= rect.x && centerX <= rect.x + rect.width && centerY >= rect.y && centerY <= rect.y + rect.height)) {
        looseOnBreadboardIds.add(node.id);
      }
    });
  }

  const selectedWireId = scene.wires.find((wire) => wire.isSelected)?.id ?? null;
  const hoveredWireId = scene.wires.find((wire) => wire.isHovered)?.id ?? null;
  const svgTransform = `translate(${transform.x}, ${transform.y}) scale(${transform.scale})`;
  const htmlTransform = {
    transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
    transformOrigin: '0 0',
  } as const;

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden rounded-[20px] bg-[color:var(--cl-bg)]"
      data-canvas-root="true"
      data-testid="circuit-canvas-root"
    >
      {CANVAS_STYLE}

      <div className="absolute inset-0 z-0 bg-[linear-gradient(180deg,var(--cl-raised)_0%,var(--cl-bg-deep)_100%)]" aria-hidden="true" />

      <div className="absolute inset-0 z-[5]" aria-hidden="true">
        <svg className="h-full w-full" width="100%" height="100%">
          <g transform={svgTransform}>
            <GridLayer />
          </g>
        </svg>
      </div>

      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden="true">
        <div style={htmlTransform}>
          {scene.components.map((node) => (
            <ComponentRenderer
              key={node.id}
              node={node}
              isSelected={node.isSelected}
              isHovered={node.isHovered}
              isConnected={node.definition.pins.length === 0 || connectedComponentIds.has(node.id)}
              isDragging={node.isDragging}
              isLooseOnBreadboard={looseOnBreadboardIds.has(node.id)}
            />
          ))}
        </div>
      </div>

      <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden="true">
        <svg className="h-full w-full overflow-visible" width="100%" height="100%">
          <g transform={svgTransform}>
            <WireEngine
              wires={scene.wires}
              selectedWireId={selectedWireId}
              selectedWireIds={selectedWireIds}
              hoveredWireId={hoveredWireId}
              wireDraft={interactionProps.wireDraft}
              recentlyCreatedWireId={recentlyCreatedWireId}
            />
            {recentlyConnectedPinId && scene.pinById[recentlyConnectedPinId] ? (
              <g>
                <circle cx={scene.pinById[recentlyConnectedPinId].position.x} cy={scene.pinById[recentlyConnectedPinId].position.y} r={16} fill="rgba(16,185,129,0.16)" className="animate-ping" />
                <circle cx={scene.pinById[recentlyConnectedPinId].position.x} cy={scene.pinById[recentlyConnectedPinId].position.y} r={9} fill="rgba(16,185,129,0.18)" />
                <circle cx={scene.pinById[recentlyConnectedPinId].position.x} cy={scene.pinById[recentlyConnectedPinId].position.y} r={4.8} fill="#10b981" stroke="rgba(240,253,250,0.9)" strokeWidth={1.2} />
              </g>
            ) : null}
          </g>
        </svg>
      </div>

      <div className="absolute inset-0 z-30">
        <InteractionLayer transform={transform} {...interactionProps} />
      </div>
    </div>
  );
}





