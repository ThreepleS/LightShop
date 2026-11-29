import { Layer, TextProperties } from '../types';

export function defaultAdjustments() {
  return {
    hue: 0,
    saturation: 100,
    brightness: 100,
    contrast: 100,
    invert: false,
    grayscale: false,
    colorOverlayEnabled: false,
    colorOverlayColor: '#ffffff',
    colorOverlayOpacity: 1,
    outlineEnabled: false,
    outlineColor: '#ffffff',
    outlineWidth: 4,
  };
}

export function getLayerTransformMatrix(layer: Layer): DOMMatrix {
  const m = new DOMMatrix();
  m.translateSelf(layer.x, layer.y);
  m.rotateSelf(layer.rotation);
  m.scaleSelf(
    layer.scaleX * (layer.flipX ? -1 : 1),
    layer.scaleY * (layer.flipY ? -1 : 1)
  );
  m.translateSelf(-layer.width / 2, -layer.height / 2);
  return m;
}

export function docToLayerLocal(
  layer: Layer,
  docX: number,
  docY: number
): { x: number; y: number } {
  const inv = getLayerTransformMatrix(layer).inverse();
  const pt = inv.transformPoint(new DOMPoint(docX, docY));
  return { x: pt.x, y: pt.y };
}

export function layerLocalToDoc(
  layer: Layer,
  localX: number,
  localY: number
): { x: number; y: number } {
  const m = getLayerTransformMatrix(layer);
  const pt = m.transformPoint(new DOMPoint(localX, localY));
  return { x: pt.x, y: pt.y };
}

export function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = url;
  });
}

export function imageToCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width;
  c.height = img.naturalHeight || img.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  return c;
}

export function cloneCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(src, 0, 0);
  return c;
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode canvas to PNG'));
    }, 'image/png');
  });
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean.padEnd(6, '0');
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function renderTextLayerToCanvas(props: TextProperties): HTMLCanvasElement {
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d')!;
  const font = `${props.fontStyle} ${props.fontWeight} ${props.fontSize}px ${props.fontFamily}`;
  mctx.font = font;

  const lines = (props.text || 'Текст').split('\n');
  const lineHeight = Math.ceil(props.fontSize * 1.25);
  const pad = Math.max(12, Math.ceil(props.strokeWidth * 2) + 8);

  let maxWidth = 40;
  for (const line of lines) {
    const w = mctx.measureText(line || ' ').width;
    if (w > maxWidth) maxWidth = w;
  }

  const width = Math.ceil(maxWidth + pad * 2);
  const height = Math.ceil(lines.length * lineHeight + pad * 2);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.font = font;
  ctx.textBaseline = 'top';
  ctx.textAlign = props.align;

  const anchorX =
    props.align === 'left'
      ? pad
      : props.align === 'right'
        ? width - pad
        : width / 2;

  lines.forEach((line, idx) => {
    const y = pad + idx * lineHeight;
    if (props.strokeWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = props.strokeWidth * 2;
      ctx.strokeStyle = props.strokeColor;
      ctx.strokeText(line, anchorX, y);
    }
    ctx.fillStyle = props.color;
    ctx.fillText(line, anchorX, y);
  });

  return canvas;
}

export function trimTransparentCanvas(src: HTMLCanvasElement): {
  canvas: HTMLCanvasElement;
  localCenterOffsetX: number;
  localCenterOffsetY: number;
} {
  const w = src.width;
  const h = src.height;
  const ctx = src.getContext('2d')!;
  const data = ctx.getImageData(0, 0, w, h).data;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[rowOff + x * 4 + 3] > 2) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    // Completely empty: keep 1x1 transparent
    const empty = document.createElement('canvas');
    empty.width = 1;
    empty.height = 1;
    return { canvas: empty, localCenterOffsetX: 0, localCenterOffsetY: 0 };
  }

  const nw = maxX - minX + 1;
  const nh = maxY - minY + 1;
  const out = document.createElement('canvas');
  out.width = nw;
  out.height = nh;
  out.getContext('2d')!.drawImage(src, minX, minY, nw, nh, 0, 0, nw, nh);

  const oldCx = w / 2;
  const oldCy = h / 2;
  const newCx = minX + nw / 2;
  const newCy = minY + nh / 2;

  return {
    canvas: out,
    localCenterOffsetX: newCx - oldCx,
    localCenterOffsetY: newCy - oldCy,
  };
}

export function magicWandMask(
  src: HTMLCanvasElement,
  startX: number,
  startY: number,
  tolerance: number,
  contiguous: boolean,
  feather: number
): HTMLCanvasElement {
  const w = src.width;
  const h = src.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return out;

  const ctx = src.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, w, h).data;
  const startIdx = (sy * w + sx) * 4;
  const sr = imgData[startIdx];
  const sg = imgData[startIdx + 1];
  const sb = imgData[startIdx + 2];
  const sa = imgData[startIdx + 3];

  // Max Euclidean distance in RGBA space ~ 510; scale tolerance 0..150 nicely
  const maxDist = tolerance * 2.2 + 4;
  const maxDistSq = maxDist * maxDist;

  const selected = new Uint8Array(w * h);

  const matches = (idx: number) => {
    const dr = imgData[idx] - sr;
    const dg = imgData[idx + 1] - sg;
    const db = imgData[idx + 2] - sb;
    const da = imgData[idx + 3] - sa;
    return dr * dr + dg * dg + db * db + da * da <= maxDistSq;
  };

  if (contiguous) {
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;
    const startPos = sy * w + sx;
    queue[tail++] = startPos;
    selected[startPos] = 1;

    while (head < tail) {
      const pos = queue[head++];
      const x = pos % w;
      const y = (pos - x) / w;

      if (x > 0) {
        const np = pos - 1;
        if (!selected[np] && matches(np * 4)) {
          selected[np] = 1;
          queue[tail++] = np;
        }
      }
      if (x < w - 1) {
        const np = pos + 1;
        if (!selected[np] && matches(np * 4)) {
          selected[np] = 1;
          queue[tail++] = np;
        }
      }
      if (y > 0) {
        const np = pos - w;
        if (!selected[np] && matches(np * 4)) {
          selected[np] = 1;
          queue[tail++] = np;
        }
      }
      if (y < h - 1) {
        const np = pos + w;
        if (!selected[np] && matches(np * 4)) {
          selected[np] = 1;
          queue[tail++] = np;
        }
      }
    }
  } else {
    for (let i = 0; i < w * h; i++) {
      if (matches(i * 4)) selected[i] = 1;
    }
  }

  const outCtx = out.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const od = outImg.data;
  for (let i = 0; i < w * h; i++) {
    if (selected[i]) {
      const p = i * 4;
      od[p] = 255;
      od[p + 1] = 255;
      od[p + 2] = 255;
      od[p + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);

  if (feather > 0) {
    const blurred = document.createElement('canvas');
    blurred.width = w;
    blurred.height = h;
    const bctx = blurred.getContext('2d')!;
    bctx.filter = `blur(${feather}px)`;
    bctx.drawImage(out, 0, 0);
    return blurred;
  }

  return out;
}

export function floodFillCanvas(
  src: HTMLCanvasElement,
  startX: number,
  startY: number,
  fillHex: string,
  tolerance: number,
  localSelectionMask?: HTMLCanvasElement | null
): HTMLCanvasElement {
  const out = cloneCanvas(src);
  const w = out.width;
  const h = out.height;
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return out;

  const maskData = localSelectionMask
    ? localSelectionMask.getContext('2d')!.getImageData(0, 0, w, h).data
    : null;

  const startPos = sy * w + sx;
  if (maskData && maskData[startPos * 4 + 3] < 64) {
    return out;
  }

  const ctx = out.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const [fr, fg, fb] = hexToRgb(fillHex);
  const startIdx = startPos * 4;
  const sr = data[startIdx];
  const sg = data[startIdx + 1];
  const sb = data[startIdx + 2];
  const sa = data[startIdx + 3];

  if (sr === fr && sg === fg && sb === fb && sa === 255) return out;

  const maxDist = tolerance * 2.2 + 4;
  const maxDistSq = maxDist * maxDist;

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const matches = (pos: number) => {
    if (maskData && maskData[pos * 4 + 3] < 64) return false;
    const idx = pos * 4;
    const dr = data[idx] - sr;
    const dg = data[idx + 1] - sg;
    const db = data[idx + 2] - sb;
    const da = data[idx + 3] - sa;
    return dr * dr + dg * dg + db * db + da * da <= maxDistSq;
  };

  queue[tail++] = startPos;
  visited[startPos] = 1;

  while (head < tail) {
    const pos = queue[head++];
    const p = pos * 4;
    data[p] = fr;
    data[p + 1] = fg;
    data[p + 2] = fb;
    data[p + 3] = 255;

    const x = pos % w;
    const y = (pos - x) / w;

    if (x > 0 && !visited[pos - 1] && matches(pos - 1)) {
      visited[pos - 1] = 1;
      queue[tail++] = pos - 1;
    }
    if (x < w - 1 && !visited[pos + 1] && matches(pos + 1)) {
      visited[pos + 1] = 1;
      queue[tail++] = pos + 1;
    }
    if (y > 0 && !visited[pos - w] && matches(pos - w)) {
      visited[pos - w] = 1;
      queue[tail++] = pos - w;
    }
    if (y < h - 1 && !visited[pos + w] && matches(pos + w)) {
      visited[pos + w] = 1;
      queue[tail++] = pos + w;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

export function removeColorKeyFromCanvas(
  src: HTMLCanvasElement,
  targetHex: string,
  tolerance: number,
  feather = 12
): HTMLCanvasElement {
  const out = cloneCanvas(src);
  const w = out.width;
  const h = out.height;
  const ctx = out.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  const [tr, tg, tb] = hexToRgb(targetHex);
  const hardDist = Math.max(2, tolerance * 2.2);
  const softDist = hardDist + Math.max(4, feather * 2.5);

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const dr = d[i] - tr;
    const dg = d[i + 1] - tg;
    const db = d[i + 2] - tb;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    if (dist <= hardDist) {
      d[i + 3] = 0;
    } else if (dist < softDist) {
      const t = (dist - hardDist) / (softDist - hardDist);
      d[i + 3] = Math.round(d[i + 3] * t);
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

export async function grayscaleMaskBlobToAlphaCanvas(
  blob: Blob
): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImageFromUrl(url);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const luma = d[i]; // grayscale mask PNG (0..255)
      d[i] = 255;
      d[i + 1] = 255;
      d[i + 2] = 255;
      d[i + 3] = luma;
    }
    ctx.putImageData(imgData, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function localMaskToDocSelection(
  localMask: HTMLCanvasElement,
  layer: Layer,
  docWidth: number,
  docHeight: number
): HTMLCanvasElement {
  const docMask = document.createElement('canvas');
  docMask.width = docWidth;
  docMask.height = docHeight;
  const ctx = docMask.getContext('2d')!;
  ctx.setTransform(getLayerTransformMatrix(layer));
  ctx.drawImage(localMask, 0, 0);
  return docMask;
}

export function combineSelections(
  current: HTMLCanvasElement | null,
  incoming: HTMLCanvasElement,
  mode: 'replace' | 'add' | 'subtract',
  docWidth: number,
  docHeight: number
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = docWidth;
  out.height = docHeight;
  const ctx = out.getContext('2d')!;

  if (mode === 'replace' || !current) {
    ctx.drawImage(incoming, 0, 0);
    return out;
  }

  ctx.drawImage(current, 0, 0);
  if (mode === 'add') {
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(incoming, 0, 0);
  } else {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(incoming, 0, 0);
  }
  return out;
}

export function invertSelectionCanvas(
  current: HTMLCanvasElement | null,
  docWidth: number,
  docHeight: number
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = docWidth;
  out.height = docHeight;
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, docWidth, docHeight);
  if (current) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(current, 0, 0);
  }
  return out;
}

export function hasAnySelectionPixels(sel: HTMLCanvasElement | null): boolean {
  if (!sel) return false;
  const ctx = sel.getContext('2d')!;
  const d = ctx.getImageData(0, 0, sel.width, sel.height).data;
  for (let i = 3; i < d.length; i += 16) {
    if (d[i] > 5) return true;
  }
  // Fine scan if sparse
  for (let i = 3; i < d.length; i += 4) {
    if (d[i] > 5) return true;
  }
  return false;
}

export function docSelectionToLayerLocalMask(
  docSelection: HTMLCanvasElement,
  layer: Layer
): HTMLCanvasElement {
  const localMask = document.createElement('canvas');
  localMask.width = layer.width;
  localMask.height = layer.height;
  const ctx = localMask.getContext('2d')!;
  ctx.setTransform(getLayerTransformMatrix(layer).inverse());
  ctx.drawImage(docSelection, 0, 0);
  return localMask;
}

export function recolorSelectionOnLayerCanvas(
  layerCanvas: HTMLCanvasElement,
  layer: Layer,
  docSelection: HTMLCanvasElement,
  hexColor: string,
  opacity = 1
): HTMLCanvasElement {
  const out = cloneCanvas(layerCanvas);
  const localSel = docSelectionToLayerLocalMask(docSelection, layer);

  // Tint only pixels that are both opaque in layer AND inside localSel
  const tint = document.createElement('canvas');
  tint.width = layerCanvas.width;
  tint.height = layerCanvas.height;
  const tctx = tint.getContext('2d')!;
  tctx.drawImage(layerCanvas, 0, 0);
  tctx.globalCompositeOperation = 'source-in';
  tctx.fillStyle = hexColor;
  tctx.fillRect(0, 0, tint.width, tint.height);
  tctx.globalCompositeOperation = 'destination-in';
  tctx.drawImage(localSel, 0, 0);

  const ctx = out.getContext('2d')!;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
  ctx.drawImage(tint, 0, 0);
  ctx.restore();
  return out;
}

export function mergeModifiedCanvasInSelection(
  origCanvas: HTMLCanvasElement,
  modifiedCanvas: HTMLCanvasElement,
  layer: Layer,
  docSelection: HTMLCanvasElement
): HTMLCanvasElement {
  const localSel = docSelectionToLayerLocalMask(docSelection, layer);
  const out = cloneCanvas(origCanvas);
  const octx = out.getContext('2d')!;
  octx.globalCompositeOperation = 'destination-out';
  octx.drawImage(localSel, 0, 0);

  const modPart = cloneCanvas(modifiedCanvas);
  const mctx = modPart.getContext('2d')!;
  mctx.globalCompositeOperation = 'destination-in';
  mctx.drawImage(localSel, 0, 0);

  octx.globalCompositeOperation = 'source-over';
  octx.drawImage(modPart, 0, 0);
  return out;
}

export function applySelectionMaskToLayerCanvas(
  layerCanvas: HTMLCanvasElement,
  layer: Layer,
  docSelection: HTMLCanvasElement,
  operation: 'erase' | 'keep'
): HTMLCanvasElement {
  const out = cloneCanvas(layerCanvas);
  const ctx = out.getContext('2d')!;
  const inv = getLayerTransformMatrix(layer).inverse();
  ctx.save();
  ctx.setTransform(inv);
  ctx.globalCompositeOperation =
    operation === 'erase' ? 'destination-out' : 'destination-in';
  ctx.drawImage(docSelection, 0, 0);
  ctx.restore();
  return out;
}

export function fillSelectionOnLayerCanvas(
  layerCanvas: HTMLCanvasElement,
  layer: Layer,
  docSelection: HTMLCanvasElement,
  hexColor: string
): HTMLCanvasElement {
  const out = cloneCanvas(layerCanvas);
  const ctx = out.getContext('2d')!;
  // Create masked color layer in local space
  const colorMask = document.createElement('canvas');
  colorMask.width = layerCanvas.width;
  colorMask.height = layerCanvas.height;
  const mctx = colorMask.getContext('2d')!;
  mctx.setTransform(getLayerTransformMatrix(layer).inverse());
  mctx.drawImage(docSelection, 0, 0);
  mctx.setTransform(1, 0, 0, 1, 0, 0);
  mctx.globalCompositeOperation = 'source-in';
  mctx.fillStyle = hexColor;
  mctx.fillRect(0, 0, colorMask.width, colorMask.height);

  ctx.drawImage(colorMask, 0, 0);
  return out;
}

export function stampBrushLine(
  target: HTMLCanvasElement,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  size: number,
  hardness: number,
  opacity: number,
  color: string,
  isEraser: boolean
) {
  const ctx = target.getContext('2d')!;
  const radius = Math.max(0.5, size / 2);
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const step = Math.max(1, radius * 0.25);
  const steps = Math.max(1, Math.ceil(dist / step));
  const [r, g, b] = hexToRgb(color);
  const alpha = Math.max(0.01, Math.min(1, opacity / 100));

  ctx.save();
  ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';

  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 0 : i / steps;
    const cx = x0 + (x1 - x0) * t;
    const cy = y0 + (y1 - y0) * t;

    if (hardness >= 95) {
      ctx.fillStyle = isEraser
        ? `rgba(0,0,0,${alpha})`
        : `rgba(${r},${g},${b},${alpha})`;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const innerStop = Math.max(0, Math.min(0.95, hardness / 100));
      const grad = ctx.createRadialGradient(cx, cy, radius * innerStop, cx, cy, radius);
      const cStr = isEraser
        ? `rgba(0,0,0,${alpha})`
        : `rgba(${r},${g},${b},${alpha})`;
      const cZero = isEraser ? 'rgba(0,0,0,0)' : `rgba(${r},${g},${b},0)`;
      grad.addColorStop(0, cStr);
      grad.addColorStop(1, cZero);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

