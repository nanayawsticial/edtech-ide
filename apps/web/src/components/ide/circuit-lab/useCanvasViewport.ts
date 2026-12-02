import { useCallback, useEffect, useRef, useState } from 'react';
import type { Point } from './types';

export interface CanvasTransform {
  x: number;
  y: number;
  scale: number;
}

interface PanSession {
  clientStart: Point;
  origin: Point;
}

export function useCanvasViewport(initialTransform: CanvasTransform = { x: 0, y: 0, scale: 0.85 }) {
  const [transform, setTransform] = useState<CanvasTransform>(initialTransform);
  const [isPanning, setIsPanning] = useState(false);

  const frameRef = useRef<number | null>(null);
  const pendingTransformRef = useRef<CanvasTransform>(initialTransform);
  const panSessionRef = useRef<PanSession | null>(null);

  useEffect(() => {
    pendingTransformRef.current = transform;
  }, [transform]);

  useEffect(() => {
    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
    };
  }, []);

  const commitTransform = useCallback((nextTransform: CanvasTransform) => {
    pendingTransformRef.current = nextTransform;
    if (frameRef.current !== null) {
      return;
    }

    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      setTransform(pendingTransformRef.current);
    });
  }, []);

  const beginPan = useCallback((clientX: number, clientY: number) => {
    panSessionRef.current = {
      clientStart: { x: clientX, y: clientY },
      origin: { x: pendingTransformRef.current.x, y: pendingTransformRef.current.y },
    };
    setIsPanning(true);
  }, []);

  const updatePan = useCallback((clientX: number, clientY: number) => {
    if (!panSessionRef.current) {
      return;
    }

    const { clientStart, origin } = panSessionRef.current;
    commitTransform({
      ...pendingTransformRef.current,
      x: origin.x + (clientX - clientStart.x),
      y: origin.y + (clientY - clientStart.y),
    });
  }, [commitTransform]);

  const endPan = useCallback(() => {
    panSessionRef.current = null;
    setIsPanning(false);
  }, []);

  /** Zoom by a factor (1.1 = 10% closer), keeping the point under (clientX, clientY) still. */
  const zoomBy = useCallback(
    (scaleFactor: number, clientX: number, clientY: number, bounds: DOMRect) => {
      const current = pendingTransformRef.current;
      const nextScale = Math.max(0.35, Math.min(2.4, current.scale * scaleFactor));
      const pointerX = clientX - bounds.left;
      const pointerY = clientY - bounds.top;
      const worldX = (pointerX - current.x) / current.scale;
      const worldY = (pointerY - current.y) / current.scale;

      commitTransform({
        scale: nextScale,
        x: pointerX - worldX * nextScale,
        y: pointerY - worldY * nextScale,
      });
    },
    [commitTransform]
  );

  /** Move the view (a two-finger swipe on a touchpad). */
  const panBy = useCallback(
    (deltaX: number, deltaY: number) => {
      const current = pendingTransformRef.current;
      commitTransform({ ...current, x: current.x + deltaX, y: current.y + deltaY });
    },
    [commitTransform]
  );

  const zoomAt = useCallback(
    (deltaY: number, clientX: number, clientY: number, bounds: DOMRect) => {
      const current = pendingTransformRef.current;
      const scaleFactor = deltaY > 0 ? 0.92 : 1.08;
      const nextScale = Math.max(0.35, Math.min(2.4, current.scale * scaleFactor));
      const pointerX = clientX - bounds.left;
      const pointerY = clientY - bounds.top;
      const worldX = (pointerX - current.x) / current.scale;
      const worldY = (pointerY - current.y) / current.scale;

      commitTransform({
        scale: nextScale,
        x: pointerX - worldX * nextScale,
        y: pointerY - worldY * nextScale,
      });
    },
    [commitTransform]
  );

  return {
    transform,
    isPanning,
    setTransform,
    beginPan,
    updatePan,
    endPan,
    zoomAt,
    zoomBy,
    panBy,
  };
}

/**
 * What a wheel event over a canvas means, so laptops without a mouse wheel work too:
 * - pinch on a touchpad (sent as Ctrl + wheel) or Ctrl + wheel: zoom by how far the fingers moved;
 * - a mouse wheel (big whole-number steps, nothing sideways): zoom one step, as before;
 * - a two-finger swipe on a touchpad (small or sideways movements): move the view.
 */
export function classifyCanvasWheel(event: WheelEvent): { kind: 'zoom'; factor: number } | { kind: 'pan'; dx: number; dy: number } {
  if (event.ctrlKey || event.metaKey) {
    return { kind: 'zoom', factor: Math.exp(-event.deltaY * 0.01) };
  }
  const isMouseWheel = event.deltaMode !== 0 || (event.deltaX === 0 && Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 50);
  if (isMouseWheel) {
    return { kind: 'zoom', factor: event.deltaY > 0 ? 0.92 : 1.08 };
  }
  return { kind: 'pan', dx: -event.deltaX, dy: -event.deltaY };
}
