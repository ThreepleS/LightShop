import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  BrushOptions,
  DocumentState,
  Layer,
  SelectionActionMode,
  SmartSelectOptions,
  ToolId,
  WandOptions,
} from '../types';
import {
  LayerCanvasCache,
  ensureLayerRawCanvas,
  renderDocumentToContext,
} from '../engine/canvasRenderer';
import {
  cloneCanvas,
  docSelectionToLayerLocalMask,
  docToLayerLocal,
  getLayerTransformMatrix,
  layerLocalToDoc,
  rgbToHex,
  stampBrushLine,
} from '../engine/pixelOps';
import {
  Point2D,
  WarpGridState,
  createSurfaceEvaluator,
  renderWarpedCanvas,
} from '../engine/warpEngine';

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CanvasViewportProps {
  doc: DocumentState;
  activeLayerId: string | null;
  tool: ToolId;
  zoom: number;
  panX: number;
  panY: number;
  cache: LayerCanvasCache;
  selectionMask: HTMLCanvasElement | null;
  selectionMode: SelectionActionMode;
  selectionBrushSize: number;
  brushOpts: BrushOptions;
  wandOpts: WandOptions;
  smartOpts: SmartSelectOptions;
  cropRect: CropRect | null;
  warpGrid: WarpGridState | null;
  busyMessage: string | null;
  onUpdateWarpGrid: (grid: WarpGridState) => void;
  onSetZoomPan: (zoom: number, panX: number, panY: number) => void;
  onSelectLayer: (id: string) => void;
  onUpdateLayerLive: (id: string, patch: Partial<Layer>) => void;
  onCommitLayerTransform: () => void;
  onCommitBrushStroke: (layerId: string, canvas: HTMLCanvasElement) => void;
  onRectSelect: (
    rect: { x: number; y: number; w: number; h: number },
    mod: 'replace' | 'add' | 'subtract'
  ) => void;
  onLassoSelect: (
    pts: { x: number; y: number }[],
    mod: 'replace' | 'add' | 'subtract'
  ) => void;
  onMagicWandClick: (
    layerId: string,
    localX: number,
    localY: number,
    mod: 'replace' | 'add' | 'subtract'
  ) => void;
  onSmartSelectClick: (
    layerId: string,
    localX: number,
    localY: number,
    mod: 'replace' | 'add' | 'subtract'
  ) => void;
  onSmartSelectBox: (
    layerId: string,
    docBox: { x: number; y: number; w: number; h: number },
    mod: 'replace' | 'add' | 'subtract'
  ) => void;
  onSmartSelectBrush: (
    layerId: string,
    localBrushCanvas: HTMLCanvasElement,
    mod: SelectionActionMode
  ) => void;
  onManualSelectionBrush: (
    docBrushCanvas: HTMLCanvasElement,
    mod: SelectionActionMode
  ) => void;
  onBucketClick: (layerId: string, localX: number, localY: number) => void;
  onEyedropColor: (hex: string) => void;
  onPlaceText: (docX: number, docY: number) => void;
  onChangeCropRect: (rect: CropRect) => void;
  onDropFiles: (files: FileList) => void;
}

type HandleKind =
  | 'tl'
  | 't'
  | 'tr'
  | 'r'
  | 'br'
  | 'b'
  | 'bl'
  | 'l'
  | 'rot';

function buildSelectionOverlay(mask: HTMLCanvasElement): HTMLCanvasElement {
  const w = mask.width;
  const h = mask.height;
  const src = mask.getContext('2d')!.getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d')!;
  const outImg = octx.createImageData(w, h);
  const od = outImg.data;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const a = src[idx * 4 + 3];
      if (a > 127) {
        const isEdge =
          x === 0 ||
          x === w - 1 ||
          y === 0 ||
          y === h - 1 ||
          src[(idx - 1) * 4 + 3] <= 127 ||
          src[(idx + 1) * 4 + 3] <= 127 ||
          src[(idx - w) * 4 + 3] <= 127 ||
          src[(idx + w) * 4 + 3] <= 127;

        const p = idx * 4;
        if (isEdge) {
          od[p] = 56;
          od[p + 1] = 189;
          od[p + 2] = 248;
          od[p + 3] = 255;
        } else {
          od[p] = 79;
          od[p + 1] = 140;
          od[p + 2] = 255;
          od[p + 3] = 48;
        }
      }
    }
  }
  octx.putImageData(outImg, 0, 0);
  return out;
}

function getHandlePositions(layer: Layer): Record<HandleKind, { x: number; y: number }> {
  const w = layer.width;
  const h = layer.height;
  return {
    tl: layerLocalToDoc(layer, 0, 0),
    t: layerLocalToDoc(layer, w / 2, 0),
    tr: layerLocalToDoc(layer, w, 0),
    r: layerLocalToDoc(layer, w, h / 2),
    br: layerLocalToDoc(layer, w, h),
    b: layerLocalToDoc(layer, w / 2, h),
    bl: layerLocalToDoc(layer, 0, h),
    l: layerLocalToDoc(layer, 0, h / 2),
    rot: layerLocalToDoc(layer, w / 2, -32 / Math.max(0.1, layer.scaleY)),
  };
}

export const CanvasViewport: React.FC<CanvasViewportProps> = ({
  doc,
  activeLayerId,
  tool,
  zoom,
  panX,
  panY,
  cache,
  selectionMask,
  selectionMode,
  selectionBrushSize,
  brushOpts,
  smartOpts,
  cropRect,
  warpGrid,
  busyMessage,
  onUpdateWarpGrid,
  onSetZoomPan,
  onSelectLayer,
  onUpdateLayerLive,
  onCommitLayerTransform,
  onCommitBrushStroke,
  onRectSelect,
  onLassoSelect,
  onMagicWandClick,
  onSmartSelectClick,
  onSmartSelectBox,
  onSmartSelectBrush,
  onManualSelectionBrush,
  onBucketClick,
  onEyedropColor,
  onPlaceText,
  onChangeCropRect,
  onDropFiles,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [cursorDoc, setCursorDoc] = useState<{ x: number; y: number } | null>(
    null
  );
  const [cacheVersion, setCacheVersion] = useState(0);

  // Precomputed selection overlay
  const selOverlayRef = useRef<{
    src: HTMLCanvasElement | null;
    overlay: HTMLCanvasElement | null;
  }>({ src: null, overlay: null });

  // Live interaction state
  const interactionRef = useRef<
    | { kind: 'none' }
    | { kind: 'pan'; startClientX: number; startClientY: number; origPanX: number; origPanY: number }
    | { kind: 'move-layer'; layerId: string; startDocX: number; startDocY: number; origX: number; origY: number; snapX: boolean; snapY: boolean }
    | { kind: 'resize-layer'; layerId: string; handle: HandleKind; origLayer: Layer; startDocX: number; startDocY: number }
    | { kind: 'rotate-layer'; layerId: string; origRotation: number; startAngle: number }
    | {
        kind: 'brush';
        layerId: string;
        origCanvas: HTMLCanvasElement;
        strokeAccum: HTMLCanvasElement;
        localSelMask: HTMLCanvasElement | null;
        liveCanvas: HTMLCanvasElement;
        lastLocalX: number;
        lastLocalY: number;
      }
    | {
        kind: 'smart-brush';
        layerId: string;
        brushCanvas: HTMLCanvasElement;
        lastLocalX: number;
        lastLocalY: number;
        mode: SelectionActionMode;
      }
    | {
        kind: 'manual-sel-brush';
        brushCanvas: HTMLCanvasElement;
        lastDocX: number;
        lastDocY: number;
        mode: SelectionActionMode;
      }
    | { kind: 'rect-marquee'; startX: number; startY: number; curX: number; curY: number; mode: 'replace' | 'add' | 'subtract'; target: 'rect' | 'smart-box' }
    | { kind: 'lasso'; points: { x: number; y: number }[]; mode: 'replace' | 'add' | 'subtract' }
    | { kind: 'crop-drag'; startX: number; startY: number }
    | {
        kind: 'warp-point';
        row: number;
        col: number;
      }
    | {
        kind: 'warp-move-all';
        startDocX: number;
        startDocY: number;
        origPoints: Point2D[][];
      }
  >({ kind: 'none' });

  const [, forceTick] = useState(0);

  // Load any uncached layer canvases
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let loadedAny = false;
      for (const layer of doc.layers) {
        const had = cache.rawByLayerId.get(layer.id);
        const key =
          layer.type === 'text' ? JSON.stringify(layer.textProps) : layer.dataUrl;
        if (!had || had.key !== key) {
          await ensureLayerRawCanvas(layer, cache);
          loadedAny = true;
        }
      }
      if (!cancelled && loadedAny) {
        setCacheVersion((v) => v + 1);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [doc.layers, cache]);

  // Update selection overlay cache
  useEffect(() => {
    if (!selectionMask) {
      selOverlayRef.current = { src: null, overlay: null };
    } else if (selOverlayRef.current.src !== selectionMask) {
      selOverlayRef.current = {
        src: selectionMask,
        overlay: buildSelectionOverlay(selectionMask),
      };
    }
    forceTick((t) => t + 1);
  }, [selectionMask]);

  // Spacebar panning
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (
        e.code === 'Space' &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes(
          (e.target as HTMLElement)?.tagName
        )
      ) {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // Resize observer to keep canvas crisp at DPR
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => forceTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const screenToDoc = (clientX: number, clientY: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - panX) / zoom,
      y: (sy - panY) / zoom,
      sx,
      sy,
    };
  };

  // Main render pass
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const dpr = window.devicePixelRatio || 1;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    if (cw === 0 || ch === 0) return;

    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }

    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    // Document screen frame
    const docScreenX = panX;
    const docScreenY = panY;
    const docScreenW = doc.width * zoom;
    const docScreenH = doc.height * zoom;

    // Drop shadow behind document
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = '#1f222a';
    ctx.fillRect(docScreenX, docScreenY, docScreenW, docScreenH);
    ctx.restore();

    // Checkerboard inside document
    ctx.save();
    ctx.beginPath();
    ctx.rect(docScreenX, docScreenY, docScreenW, docScreenH);
    ctx.clip();

    const tile = 10;
    const patCanvas = document.createElement('canvas');
    patCanvas.width = tile * 2;
    patCanvas.height = tile * 2;
    const pctx = patCanvas.getContext('2d')!;
    pctx.fillStyle = '#2a2d36';
    pctx.fillRect(0, 0, tile * 2, tile * 2);
    pctx.fillStyle = '#20232b';
    pctx.fillRect(0, 0, tile, tile);
    pctx.fillRect(tile, tile, tile, tile);
    const pattern = ctx.createPattern(patCanvas, 'repeat');
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(docScreenX, docScreenY, docScreenW, docScreenH);
    }

    // Render Document Layers
    ctx.save();
    ctx.translate(panX, panY);
    ctx.scale(zoom, zoom);

    const liveBrush =
      interactionRef.current.kind === 'brush'
        ? {
            layerId: interactionRef.current.layerId,
            canvas: interactionRef.current.liveCanvas,
          }
        : null;

    renderDocumentToContext(ctx, doc, cache, {
      includeOverlayGuides: true,
      liveCanvasOverride: liveBrush,
      customLayerDraw: warpGrid
        ? {
            layerId: warpGrid.layerId,
            draw: (dctx, _layer, processedCanvas) => {
              renderWarpedCanvas(dctx, processedCanvas, warpGrid, 14);
            },
          }
        : null,
    });

    // Render Selection Mask Overlay
    if (selOverlayRef.current.overlay) {
      ctx.drawImage(selOverlayRef.current.overlay, 0, 0);
    }

    // Render Smart Select Brush preview
    if (interactionRef.current.kind === 'smart-brush') {
      const sb = interactionRef.current;
      const sbLayer = doc.layers.find((l) => l.id === sb.layerId);
      if (sbLayer) {
        ctx.save();
        ctx.globalAlpha = 0.58;
        const m = getLayerTransformMatrix(sbLayer);
        ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
        ctx.drawImage(sb.brushCanvas, 0, 0);
        ctx.restore();
      }
    }

    // Render Manual Selection Brush preview
    if (interactionRef.current.kind === 'manual-sel-brush') {
      ctx.save();
      ctx.globalAlpha = 0.52;
      ctx.drawImage(interactionRef.current.brushCanvas, 0, 0);
      ctx.restore();
    }

    ctx.restore();
    ctx.restore();

    // Crisp border around document
    ctx.strokeStyle = '#474d5d';
    ctx.lineWidth = 1;
    ctx.strokeRect(docScreenX, docScreenY, docScreenW, docScreenH);

    // Move Tool Transform Box & Snapping Guides (hidden during Warp mode)
    const activeLayer = doc.layers.find((l) => l.id === activeLayerId);
    if (warpGrid) {
      ctx.save();
      ctx.translate(panX, panY);
      ctx.scale(zoom, zoom);

      const evalPt = createSurfaceEvaluator(warpGrid);
      const samples = 18;

      // Draw curved mesh lines
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = 1.35 / zoom;
      for (let r = 0; r <= warpGrid.rows; r++) {
        const v = r / warpGrid.rows;
        ctx.beginPath();
        for (let i = 0; i <= samples; i++) {
          const p = evalPt(i / samples, v);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
      for (let c = 0; c <= warpGrid.cols; c++) {
        const u = c / warpGrid.cols;
        ctx.beginPath();
        for (let i = 0; i <= samples; i++) {
          const p = evalPt(u, i / samples);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }

      // Draw draggable control points
      const ptRad = 6 / zoom;
      for (let r = 0; r <= warpGrid.rows; r++) {
        for (let c = 0; c <= warpGrid.cols; c++) {
          const pt = warpGrid.points[r][c];
          const isActive =
            interactionRef.current.kind === 'warp-point' &&
            interactionRef.current.row === r &&
            interactionRef.current.col === c;
          const isCorner =
            (r === 0 || r === warpGrid.rows) &&
            (c === 0 || c === warpGrid.cols);

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, isActive ? ptRad * 1.25 : ptRad, 0, Math.PI * 2);
          ctx.fillStyle = isActive
            ? '#f59e0b'
            : isCorner
              ? '#a855f7'
              : '#38bdf8';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.75 / zoom;
          ctx.stroke();
        }
      }
      ctx.restore();
    } else if (tool === 'move' && activeLayer && activeLayer.visible) {
      ctx.save();
      ctx.translate(panX, panY);
      ctx.scale(zoom, zoom);

      if (interactionRef.current.kind === 'move-layer') {
        if (interactionRef.current.snapX) {
          ctx.strokeStyle = '#ec4899';
          ctx.lineWidth = 1 / zoom;
          ctx.beginPath();
          ctx.moveTo(doc.width / 2, 0);
          ctx.lineTo(doc.width / 2, doc.height);
          ctx.stroke();
        }
        if (interactionRef.current.snapY) {
          ctx.strokeStyle = '#ec4899';
          ctx.lineWidth = 1 / zoom;
          ctx.beginPath();
          ctx.moveTo(0, doc.height / 2);
          ctx.lineTo(doc.width, doc.height / 2);
          ctx.stroke();
        }
      }

      const tl = layerLocalToDoc(activeLayer, 0, 0);
      const tr = layerLocalToDoc(activeLayer, activeLayer.width, 0);
      const br = layerLocalToDoc(
        activeLayer,
        activeLayer.width,
        activeLayer.height
      );
      const bl = layerLocalToDoc(activeLayer, 0, activeLayer.height);

      ctx.strokeStyle = activeLayer.locked ? '#f59e0b' : '#4f8cff';
      ctx.lineWidth = 1.5 / zoom;
      ctx.beginPath();
      ctx.moveTo(tl.x, tl.y);
      ctx.lineTo(tr.x, tr.y);
      ctx.lineTo(br.x, br.y);
      ctx.lineTo(bl.x, bl.y);
      ctx.closePath();
      ctx.stroke();

      if (!activeLayer.locked) {
        const handles = getHandlePositions(activeLayer);
        const topMid = handles.t;
        const rot = handles.rot;

        ctx.beginPath();
        ctx.moveTo(topMid.x, topMid.y);
        ctx.lineTo(rot.x, rot.y);
        ctx.stroke();

        const r = 4.5 / zoom;
        (['tl', 't', 'tr', 'r', 'br', 'b', 'bl', 'l'] as HandleKind[]).forEach(
          (k) => {
            const p = handles[k];
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = '#4f8cff';
            ctx.lineWidth = 1.5 / zoom;
            ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
            ctx.strokeRect(p.x - r, p.y - r, r * 2, r * 2);
          }
        );

        // Rotation handle circle
        ctx.beginPath();
        ctx.arc(rot.x, rot.y, 5 / zoom, 0, Math.PI * 2);
        ctx.fillStyle = '#a855f7';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }

      ctx.restore();
    }

    // Marquee / Smart Box preview
    if (interactionRef.current.kind === 'rect-marquee') {
      const { startX, startY, curX, curY, target } = interactionRef.current;
      const rx = Math.min(startX, curX) * zoom + panX;
      const ry = Math.min(startY, curY) * zoom + panY;
      const rw = Math.abs(curX - startX) * zoom;
      const rh = Math.abs(curY - startY) * zoom;
      ctx.save();
      ctx.strokeStyle = target === 'smart-box' ? '#c084fc' : '#38bdf8';
      ctx.fillStyle =
        target === 'smart-box'
          ? 'rgba(168, 85, 247, 0.14)'
          : 'rgba(56, 189, 248, 0.12)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.restore();
    }

    // Lasso preview
    if (
      interactionRef.current.kind === 'lasso' &&
      interactionRef.current.points.length > 1
    ) {
      const pts = interactionRef.current.points;
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(pts[0].x * zoom + panX, pts[0].y * zoom + panY);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x * zoom + panX, pts[i].y * zoom + panY);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Crop overlay
    if (tool === 'crop' && cropRect) {
      const cx = cropRect.x * zoom + panX;
      const cy = cropRect.y * zoom + panY;
      const cwidth = cropRect.w * zoom;
      const cheight = cropRect.h * zoom;
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.beginPath();
      ctx.rect(0, 0, cw, ch);
      ctx.rect(cx, cy, cwidth, cheight);
      ctx.fill('evenodd');
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx, cy, cwidth, cheight);
      ctx.restore();
    }

    // Brush / Eraser / Smart-Brush / Manual-Sel-Brush cursor ring
    const isSmartBrush = tool === 'smart-select' && smartOpts.mode === 'brush';
    const isManualSelBrush = tool === 'selection-brush';
    if (
      (tool === 'brush' ||
        tool === 'eraser' ||
        isSmartBrush ||
        isManualSelBrush) &&
      cursorDoc &&
      !spaceDown
    ) {
      const sx = cursorDoc.x * zoom + panX;
      const sy = cursorDoc.y * zoom + panY;
      const scaleAvg =
        !isManualSelBrush && activeLayer
          ? (activeLayer.scaleX + activeLayer.scaleY) / 2
          : 1;
      const bSize = isSmartBrush
        ? smartOpts.brushSize
        : isManualSelBrush
          ? selectionBrushSize
          : brushOpts.size;
      const rad = Math.max(2, (bSize / 2) * scaleAvg * zoom);
      ctx.save();
      ctx.strokeStyle = isSmartBrush
        ? '#c084fc'
        : isManualSelBrush
          ? selectionMode === 'subtract'
            ? '#f87171'
            : '#38bdf8'
          : tool === 'eraser'
            ? '#f87171'
            : '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  });

  const pickLayerAtDocPoint = (docX: number, docY: number): Layer | null => {
    const ordered = [
      ...doc.layers.filter((l) => l.visible && !l.locked && l.isOverlayGuide),
      ...doc.layers.filter((l) => l.visible && !l.locked && !l.isOverlayGuide),
    ];
    for (let i = ordered.length - 1; i >= 0; i--) {
      const l = ordered[i];
      const loc = docToLayerLocal(l, docX, docY);
      if (loc.x >= 0 && loc.y >= 0 && loc.x <= l.width && loc.y <= l.height) {
        if (l.type === 'text') return l;
        const raw = cache.rawByLayerId.get(l.id)?.canvas;
        if (!raw) return l;
        const px = Math.floor(loc.x);
        const py = Math.floor(loc.y);
        const a = raw.getContext('2d')!.getImageData(px, py, 1, 1).data[3];
        if (a > 10) return l;
      }
    }
    return null;
  };

  const getSelectionModifier = (
    e: React.PointerEvent,
    defaultMode: 'replace' | 'add' | 'subtract'
  ): 'replace' | 'add' | 'subtract' => {
    if (e.shiftKey) return 'add';
    if (e.altKey) return 'subtract';
    return defaultMode;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x: docX, y: docY } = screenToDoc(e.clientX, e.clientY);

    // Middle mouse or Space+click -> Pan
    if (e.button === 1 || spaceDown) {
      interactionRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origPanX: panX,
        origPanY: panY,
      };
      return;
    }

    if (e.button !== 0) return;

    if (warpGrid) {
      const hitTol = 14 / zoom;
      let bestDist = hitTol;
      let bestR = -1;
      let bestC = -1;
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;

      for (let r = 0; r <= warpGrid.rows; r++) {
        for (let c = 0; c <= warpGrid.cols; c++) {
          const p = warpGrid.points[r][c];
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
          const d = Math.hypot(docX - p.x, docY - p.y);
          if (d <= bestDist) {
            bestDist = d;
            bestR = r;
            bestC = c;
          }
        }
      }

      if (bestR >= 0) {
        interactionRef.current = { kind: 'warp-point', row: bestR, col: bestC };
        forceTick((t) => t + 1);
        return;
      }

      if (docX >= minX && docX <= maxX && docY >= minY && docY <= maxY) {
        interactionRef.current = {
          kind: 'warp-move-all',
          startDocX: docX,
          startDocY: docY,
          origPoints: warpGrid.points.map((row) =>
            row.map((pt) => ({ ...pt }))
          ),
        };
      }
      return;
    }

    const activeLayer = doc.layers.find((l) => l.id === activeLayerId) || null;

    if (tool === 'move') {
      // 1. Check handles on active layer
      if (activeLayer && activeLayer.visible && !activeLayer.locked) {
        const handles = getHandlePositions(activeLayer);
        const thresholdDoc = 10 / zoom;
        for (const key of Object.keys(handles) as HandleKind[]) {
          const hp = handles[key];
          if (Math.hypot(docX - hp.x, docY - hp.y) <= thresholdDoc) {
            if (key === 'rot') {
              const startAngle = Math.atan2(
                docY - activeLayer.y,
                docX - activeLayer.x
              );
              interactionRef.current = {
                kind: 'rotate-layer',
                layerId: activeLayer.id,
                origRotation: activeLayer.rotation,
                startAngle,
              };
            } else {
              interactionRef.current = {
                kind: 'resize-layer',
                layerId: activeLayer.id,
                handle: key,
                origLayer: { ...activeLayer },
                startDocX: docX,
                startDocY: docY,
              };
            }
            return;
          }
        }
      }

      // 2. Hit-test layers (prefer topmost non-transparent, or active if inside bounds)
      let target = pickLayerAtDocPoint(docX, docY);
      if (!target && activeLayer && activeLayer.visible && !activeLayer.locked) {
        const loc = docToLayerLocal(activeLayer, docX, docY);
        if (
          loc.x >= 0 &&
          loc.y >= 0 &&
          loc.x <= activeLayer.width &&
          loc.y <= activeLayer.height
        ) {
          target = activeLayer;
        }
      }
      if (target) {
        onSelectLayer(target.id);
        interactionRef.current = {
          kind: 'move-layer',
          layerId: target.id,
          startDocX: docX,
          startDocY: docY,
          origX: target.x,
          origY: target.y,
          snapX: false,
          snapY: false,
        };
      }
      return;
    }

    if (tool === 'rect-select') {
      interactionRef.current = {
        kind: 'rect-marquee',
        startX: docX,
        startY: docY,
        curX: docX,
        curY: docY,
        mode: getSelectionModifier(e, selectionMode),
        target: 'rect',
      };
      return;
    }

    if (tool === 'lasso') {
      interactionRef.current = {
        kind: 'lasso',
        points: [{ x: docX, y: docY }],
        mode: getSelectionModifier(e, selectionMode),
      };
      return;
    }

    if (tool === 'selection-brush') {
      const mode = getSelectionModifier(e, selectionMode);
      const brushCanvas = document.createElement('canvas');
      brushCanvas.width = doc.width;
      brushCanvas.height = doc.height;
      stampBrushLine(
        brushCanvas,
        docX,
        docY,
        docX,
        docY,
        selectionBrushSize,
        100,
        100,
        mode === 'subtract' ? '#f87171' : '#38bdf8',
        false
      );
      interactionRef.current = {
        kind: 'manual-sel-brush',
        brushCanvas,
        lastDocX: docX,
        lastDocY: docY,
        mode,
      };
      forceTick((t) => t + 1);
      return;
    }

    if (tool === 'crop') {
      interactionRef.current = { kind: 'crop-drag', startX: docX, startY: docY };
      onChangeCropRect({ x: Math.round(docX), y: Math.round(docY), w: 1, h: 1 });
      return;
    }

    if (tool === 'text') {
      onPlaceText(docX, docY);
      return;
    }

    if (tool === 'eyedropper') {
      const off = document.createElement('canvas');
      off.width = doc.width;
      off.height = doc.height;
      const octx = off.getContext('2d')!;
      renderDocumentToContext(octx, doc, cache, { includeOverlayGuides: false });
      const px = Math.max(0, Math.min(doc.width - 1, Math.floor(docX)));
      const py = Math.max(0, Math.min(doc.height - 1, Math.floor(docY)));
      const d = octx.getImageData(px, py, 1, 1).data;
      if (d[3] > 0) {
        onEyedropColor(rgbToHex(d[0], d[1], d[2]));
      }
      return;
    }

    // Tools requiring an active layer
    if (!activeLayer || activeLayer.locked) return;
    const localPt = docToLayerLocal(activeLayer, docX, docY);

    if (tool === 'magic-wand') {
      onMagicWandClick(
        activeLayer.id,
        localPt.x,
        localPt.y,
        getSelectionModifier(e, selectionMode)
      );
      return;
    }

    if (tool === 'smart-select') {
      if (smartOpts.mode === 'box') {
        interactionRef.current = {
          kind: 'rect-marquee',
          startX: docX,
          startY: docY,
          curX: docX,
          curY: docY,
          mode: getSelectionModifier(e, selectionMode),
          target: 'smart-box',
        };
      } else if (smartOpts.mode === 'brush') {
        if (activeLayer.type !== 'raster') return;
        const brushCanvas = document.createElement('canvas');
        brushCanvas.width = activeLayer.width;
        brushCanvas.height = activeLayer.height;
        stampBrushLine(
          brushCanvas,
          localPt.x,
          localPt.y,
          localPt.x,
          localPt.y,
          smartOpts.brushSize,
          100,
          100,
          '#a855f7',
          false
        );
        interactionRef.current = {
          kind: 'smart-brush',
          layerId: activeLayer.id,
          brushCanvas,
          lastLocalX: localPt.x,
          lastLocalY: localPt.y,
          mode: getSelectionModifier(e, selectionMode),
        };
        forceTick((t) => t + 1);
      } else {
        onSmartSelectClick(
          activeLayer.id,
          localPt.x,
          localPt.y,
          getSelectionModifier(e, selectionMode)
        );
      }
      return;
    }

    if (tool === 'bucket') {
      if (activeLayer.type === 'raster') {
        onBucketClick(activeLayer.id, localPt.x, localPt.y);
      }
      return;
    }

    if ((tool === 'brush' || tool === 'eraser') && activeLayer.type === 'raster') {
      const raw = cache.rawByLayerId.get(activeLayer.id)?.canvas;
      if (!raw) return;
      const origCanvas = cloneCanvas(raw);
      const strokeAccum = document.createElement('canvas');
      strokeAccum.width = raw.width;
      strokeAccum.height = raw.height;
      const localSelMask = selectionMask
        ? docSelectionToLayerLocalMask(selectionMask, activeLayer)
        : null;
      const liveCanvas = cloneCanvas(raw);

      stampBrushLine(
        strokeAccum,
        localPt.x,
        localPt.y,
        localPt.x,
        localPt.y,
        brushOpts.size,
        brushOpts.hardness,
        100,
        tool === 'eraser' ? '#000000' : brushOpts.color,
        false
      );

      // Composite strokeAccum (clipped to localSelMask if present) onto liveCanvas
      const lctx = liveCanvas.getContext('2d')!;
      lctx.clearRect(0, 0, liveCanvas.width, liveCanvas.height);
      lctx.drawImage(origCanvas, 0, 0);

      let toApply = strokeAccum;
      if (localSelMask) {
        const clipped = cloneCanvas(strokeAccum);
        const cctx = clipped.getContext('2d')!;
        cctx.globalCompositeOperation = 'destination-in';
        cctx.drawImage(localSelMask, 0, 0);
        toApply = clipped;
      }
      lctx.save();
      lctx.globalAlpha = Math.max(0.01, Math.min(1, brushOpts.opacity / 100));
      lctx.globalCompositeOperation =
        tool === 'eraser' ? 'destination-out' : 'source-over';
      lctx.drawImage(toApply, 0, 0);
      lctx.restore();

      interactionRef.current = {
        kind: 'brush',
        layerId: activeLayer.id,
        origCanvas,
        strokeAccum,
        localSelMask,
        liveCanvas,
        lastLocalX: localPt.x,
        lastLocalY: localPt.y,
      };
      forceTick((t) => t + 1);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x: docX, y: docY } = screenToDoc(e.clientX, e.clientY);
    setCursorDoc({ x: docX, y: docY });

    const cur = interactionRef.current;
    if (cur.kind === 'none') return;

    if (cur.kind === 'pan') {
      const dx = e.clientX - cur.startClientX;
      const dy = e.clientY - cur.startClientY;
      onSetZoomPan(zoom, cur.origPanX + dx, cur.origPanY + dy);
      return;
    }

    if (cur.kind === 'move-layer') {
      let nx = cur.origX + (docX - cur.startDocX);
      let ny = cur.origY + (docY - cur.startDocY);
      const snapTol = 8 / zoom;
      let snapX = false;
      let snapY = false;
      if (Math.abs(nx - doc.width / 2) < snapTol) {
        nx = doc.width / 2;
        snapX = true;
      }
      if (Math.abs(ny - doc.height / 2) < snapTol) {
        ny = doc.height / 2;
        snapY = true;
      }
      cur.snapX = snapX;
      cur.snapY = snapY;
      onUpdateLayerLive(cur.layerId, { x: nx, y: ny });
      return;
    }

    if (cur.kind === 'rotate-layer') {
      const layer = doc.layers.find((l) => l.id === cur.layerId);
      if (!layer) return;
      const angle = Math.atan2(docY - layer.y, docX - layer.x);
      let deg = cur.origRotation + ((angle - cur.startAngle) * 180) / Math.PI;
      if (e.shiftKey) {
        deg = Math.round(deg / 15) * 15;
      }
      while (deg > 180) deg -= 360;
      while (deg < -180) deg += 360;
      onUpdateLayerLive(cur.layerId, { rotation: deg });
      return;
    }

    if (cur.kind === 'resize-layer') {
      const orig = cur.origLayer;
      // Project pointer into unscaled rotated axes centered at orig center
      const rad = (-orig.rotation * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const dx = docX - orig.x;
      const dy = docY - orig.y;
      const localRx = dx * cos - dy * sin;
      const localRy = dx * sin + dy * cos;

      const sdx = cur.startDocX - orig.x;
      const sdy = cur.startDocY - orig.y;
      const startRx = sdx * cos - sdy * sin;
      const startRy = sdx * sin + sdy * cos;

      let newScaleX = orig.scaleX;
      let newScaleY = orig.scaleY;

      const minScale = 10 / Math.max(1, orig.width);
      const minScaleY = 10 / Math.max(1, orig.height);

      if (cur.handle.includes('l') || cur.handle.includes('r')) {
        if (Math.abs(startRx) > 1) {
          newScaleX = Math.max(minScale, orig.scaleX * (localRx / startRx));
        }
      }
      if (cur.handle.includes('t') || cur.handle.includes('b')) {
        if (Math.abs(startRy) > 1) {
          newScaleY = Math.max(minScaleY, orig.scaleY * (localRy / startRy));
        }
      }

      const isCorner =
        cur.handle === 'tl' ||
        cur.handle === 'tr' ||
        cur.handle === 'br' ||
        cur.handle === 'bl';

      if (isCorner && !e.shiftKey) {
        const ratioX = newScaleX / Math.max(0.0001, orig.scaleX);
        const ratioY = newScaleY / Math.max(0.0001, orig.scaleY);
        const avgRatio = (ratioX + ratioY) / 2;
        newScaleX = Math.max(minScale, orig.scaleX * avgRatio);
        newScaleY = Math.max(minScaleY, orig.scaleY * avgRatio);
      }

      onUpdateLayerLive(cur.layerId, { scaleX: newScaleX, scaleY: newScaleY });
      return;
    }

    if (cur.kind === 'rect-marquee') {
      cur.curX = docX;
      cur.curY = docY;
      forceTick((t) => t + 1);
      return;
    }

    if (cur.kind === 'lasso') {
      const last = cur.points[cur.points.length - 1];
      if (Math.hypot(docX - last.x, docY - last.y) >= 3 / zoom) {
        cur.points.push({ x: docX, y: docY });
        forceTick((t) => t + 1);
      }
      return;
    }

    if (cur.kind === 'warp-point' && warpGrid) {
      const nextPoints = warpGrid.points.map((row, r) =>
        r === cur.row
          ? row.map((pt, c) => (c === cur.col ? { x: docX, y: docY } : pt))
          : row
      );
      onUpdateWarpGrid({ ...warpGrid, points: nextPoints });
      return;
    }

    if (cur.kind === 'warp-move-all' && warpGrid) {
      const dx = docX - cur.startDocX;
      const dy = docY - cur.startDocY;
      const nextPoints = cur.origPoints.map((row) =>
        row.map((pt) => ({ x: pt.x + dx, y: pt.y + dy }))
      );
      onUpdateWarpGrid({ ...warpGrid, points: nextPoints });
      return;
    }

    if (cur.kind === 'crop-drag') {
      const x = Math.max(0, Math.round(Math.min(cur.startX, docX)));
      const y = Math.max(0, Math.round(Math.min(cur.startY, docY)));
      const x2 = Math.min(doc.width, Math.round(Math.max(cur.startX, docX)));
      const y2 = Math.min(doc.height, Math.round(Math.max(cur.startY, docY)));
      onChangeCropRect({
        x,
        y,
        w: Math.max(8, x2 - x),
        h: Math.max(8, y2 - y),
      });
      return;
    }

    if (cur.kind === 'manual-sel-brush') {
      stampBrushLine(
        cur.brushCanvas,
        cur.lastDocX,
        cur.lastDocY,
        docX,
        docY,
        selectionBrushSize,
        100,
        100,
        cur.mode === 'subtract' ? '#f87171' : '#38bdf8',
        false
      );
      cur.lastDocX = docX;
      cur.lastDocY = docY;
      forceTick((t) => t + 1);
      return;
    }

    if (cur.kind === 'smart-brush') {
      const layer = doc.layers.find((l) => l.id === cur.layerId);
      if (!layer) return;
      const loc = docToLayerLocal(layer, docX, docY);
      stampBrushLine(
        cur.brushCanvas,
        cur.lastLocalX,
        cur.lastLocalY,
        loc.x,
        loc.y,
        smartOpts.brushSize,
        100,
        100,
        '#a855f7',
        false
      );
      cur.lastLocalX = loc.x;
      cur.lastLocalY = loc.y;
      forceTick((t) => t + 1);
      return;
    }

    if (cur.kind === 'brush') {
      const layer = doc.layers.find((l) => l.id === cur.layerId);
      if (!layer) return;
      const loc = docToLayerLocal(layer, docX, docY);
      stampBrushLine(
        cur.strokeAccum,
        cur.lastLocalX,
        cur.lastLocalY,
        loc.x,
        loc.y,
        brushOpts.size,
        brushOpts.hardness,
        100,
        tool === 'eraser' ? '#000000' : brushOpts.color,
        false
      );

      const lctx = cur.liveCanvas.getContext('2d')!;
      lctx.clearRect(0, 0, cur.liveCanvas.width, cur.liveCanvas.height);
      lctx.drawImage(cur.origCanvas, 0, 0);

      let toApply = cur.strokeAccum;
      if (cur.localSelMask) {
        const clipped = cloneCanvas(cur.strokeAccum);
        const cctx = clipped.getContext('2d')!;
        cctx.globalCompositeOperation = 'destination-in';
        cctx.drawImage(cur.localSelMask, 0, 0);
        toApply = clipped;
      }
      lctx.save();
      lctx.globalAlpha = Math.max(0.01, Math.min(1, brushOpts.opacity / 100));
      lctx.globalCompositeOperation =
        tool === 'eraser' ? 'destination-out' : 'source-over';
      lctx.drawImage(toApply, 0, 0);
      lctx.restore();

      cur.lastLocalX = loc.x;
      cur.lastLocalY = loc.y;
      forceTick((t) => t + 1);
    }
  };

  const handlePointerUp = () => {
    const cur = interactionRef.current;
    interactionRef.current = { kind: 'none' };

    if (
      cur.kind === 'move-layer' ||
      cur.kind === 'resize-layer' ||
      cur.kind === 'rotate-layer'
    ) {
      onCommitLayerTransform();
    } else if (cur.kind === 'brush') {
      onCommitBrushStroke(cur.layerId, cur.liveCanvas);
    } else if (cur.kind === 'smart-brush') {
      onSmartSelectBrush(cur.layerId, cur.brushCanvas, cur.mode);
    } else if (cur.kind === 'manual-sel-brush') {
      // Convert colored preview strokes into crisp white alpha mask
      const cctx = cur.brushCanvas.getContext('2d')!;
      cctx.globalCompositeOperation = 'source-in';
      cctx.fillStyle = '#ffffff';
      cctx.fillRect(0, 0, cur.brushCanvas.width, cur.brushCanvas.height);
      onManualSelectionBrush(cur.brushCanvas, cur.mode);
    } else if (cur.kind === 'rect-marquee') {
      const x = Math.min(cur.startX, cur.curX);
      const y = Math.min(cur.startY, cur.curY);
      const w = Math.abs(cur.curX - cur.startX);
      const h = Math.abs(cur.curY - cur.startY);
      if (w > 2 && h > 2) {
        if (cur.target === 'smart-box' && activeLayerId) {
          onSmartSelectBox(activeLayerId, { x, y, w, h }, cur.mode);
        } else {
          onRectSelect({ x, y, w, h }, cur.mode);
        }
      }
    } else if (cur.kind === 'lasso') {
      if (cur.points.length >= 3) {
        onLassoSelect(cur.points, cur.mode);
      }
    }
    forceTick((t) => t + 1);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = canvasRef.current!.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextZoom = Math.max(0.05, Math.min(16, zoom * factor));
    const docX = (sx - panX) / zoom;
    const docY = (sy - panY) / zoom;
    const nextPanX = sx - docX * nextZoom;
    const nextPanY = sy - docY * nextZoom;
    onSetZoomPan(nextZoom, nextPanX, nextPanY);
  };

  const cursorStyle = spaceDown
    ? 'grab'
    : tool === 'move'
      ? 'default'
      : (tool === 'smart-select' && smartOpts.mode === 'brush') ||
          tool === 'selection-brush' ||
          tool === 'brush' ||
          tool === 'eraser'
        ? 'none'
        : tool === 'eyedropper' || tool === 'magic-wand' || tool === 'smart-select' || tool === 'bucket'
          ? 'crosshair'
          : tool === 'text'
            ? 'text'
            : 'crosshair';

  return (
    <div
      ref={containerRef}
      className="viewport-container"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) {
          onDropFiles(e.dataTransfer.files);
        }
      }}
    >
      <canvas
        ref={canvasRef}
        className="viewport-canvas"
        style={{ cursor: cursorStyle }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
      />

      {dragOver && (
        <div className="drop-overlay">
          Брось сюда картинку — добавится как новый слой
        </div>
      )}

      {busyMessage && (
        <div className="busy-toast">
          <Loader2 size={15} className="spin" color="#c084fc" />
          <span>{busyMessage}</span>
        </div>
      )}

      <div className="viewport-hud">
        <span>Масштаб: {Math.round(zoom * 100)}%</span>
        {cursorDoc && (
          <span>
            X: {Math.round(cursorDoc.x)} • Y: {Math.round(cursorDoc.y)}
          </span>
        )}
        <span>Пробел + мышь — двигать холст • Колёсико — зум</span>
      </div>
    </div>
  );
};

