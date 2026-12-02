import type * as Blockly from 'blockly';

/** Styles Blockly sets in its stylesheet that must travel with the picture (an <img> of an SVG can't see the page's CSS). */
const COPIED_STYLES = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'opacity',
  'display',
  'visibility',
  'font-family',
  'font-size',
  'font-weight',
  'dominant-baseline',
  'text-anchor',
] as const;

function copyComputedStyles(source: Element, target: Element) {
  const computed = window.getComputedStyle(source);
  const style = COPIED_STYLES.map((name) => `${name}:${computed.getPropertyValue(name)}`).join(';');
  target.setAttribute('style', `${target.getAttribute('style') ?? ''};${style}`);
  const sourceChildren = source.children;
  const targetChildren = target.children;
  for (let index = 0; index < sourceChildren.length && index < targetChildren.length; index += 1) {
    copyComputedStyles(sourceChildren[index], targetChildren[index]);
  }
}

/**
 * The program's blocks as a PNG (twice the screen size, on the canvas colour), for worksheets and
 * marking. Returns null when there are no blocks.
 */
export async function renderWorkspacePng(workspace: Blockly.WorkspaceSvg, background: string): Promise<Blob | null> {
  const canvas = workspace.getCanvas();
  const box = workspace.getBlocksBoundingBox();
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  if (!canvas || width <= 0 || height <= 0) return null;

  const padding = 24;
  const clone = canvas.cloneNode(true) as SVGGElement;
  copyComputedStyles(canvas, clone);
  // The canvas is moved and zoomed on screen; the picture is at 1:1 with the blocks at the top left.
  clone.setAttribute('transform', `translate(${padding - box.left}, ${padding - box.top})`);
  clone.removeAttribute('class');

  const pictureWidth = Math.ceil(width + padding * 2);
  const pictureHeight = Math.ceil(height + padding * 2);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('width', String(pictureWidth));
  svg.setAttribute('height', String(pictureHeight));
  svg.setAttribute('viewBox', `0 0 ${pictureWidth} ${pictureHeight}`);
  const backdrop = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  backdrop.setAttribute('width', '100%');
  backdrop.setAttribute('height', '100%');
  backdrop.setAttribute('fill', background);
  svg.appendChild(backdrop);
  svg.appendChild(clone);

  const markup = new XMLSerializer().serializeToString(svg);
  const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('The blocks could not be drawn as a picture.'));
      image.src = url;
    });
    const scale = 2;
    const output = document.createElement('canvas');
    output.width = pictureWidth * scale;
    output.height = pictureHeight * scale;
    const context = output.getContext('2d');
    if (!context) return null;
    context.scale(scale, scale);
    context.drawImage(image, 0, 0);
    return await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Saves a file through the browser's download (the desktop app saves it to Downloads). */
export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
