import { DocumentState, Layer, LayerAdjustments } from '../types';
import {
  getLayerTransformMatrix,
  imageToCanvas,
  loadImageFromUrl,
  renderTextLayerToCanvas,
} from './pixelOps';

export interface LayerCanvasCache {
  rawByLayerId: Map<string, { key: string; canvas: HTMLCanvasElement }>;
  processedByLayerId: Map<string, { key: string; canvas: HTMLCanvasElement }>;
}

export function createLayerCache(): LayerCanvasCache {
  return {
    rawByLayerId: new Map(),
    processedByLayerId: new Map(),
  };
}

function adjustmentsKey(adj: LayerAdjustments): string {
  return `${adj.hue}|${adj.saturation}|${adj.brightness}|${adj.contrast}|${adj.invert}|${adj.grayscale}|${adj.colorOverlayEnabled}|${adj.colorOverlayColor}|${adj.colorOverlayOpacity}|${adj.outlineEnabled}|${adj.outlineColor}|${adj.outlineWidth}`;
}

function hasNonDefaultAdjustments(adj: LayerAdjustments): boolean {
  return (
    adj.hue !== 0 ||
    adj.saturation !== 100 ||
    adj.brightness !== 100 ||
    adj.contrast !== 100 ||
    adj.invert ||
    adj.grayscale ||
    adj.colorOverlayEnabled ||
    adj.outlineEnabled
  );
}

export async function ensureLayerRawCanvas(
  layer: Layer,
  cache: LayerCanvasCache
): Promise<HTMLCanvasElement | null> {
  if (layer.type === 'text' && layer.textProps) {
    const key = JSON.stringify(layer.textProps);
    const existing = cache.rawByLayerId.get(layer.id);
    if (existing && existing.key === key) {
      return existing.canvas;
    }
    const canvas = renderTextLayerToCanvas(layer.textProps);
    cache.rawByLayerId.set(layer.id, { key, canvas });
    return canvas;
  }

  if (layer.type === 'raster' && layer.dataUrl) {
    const existing = cache.rawByLayerId.get(layer.id);
    if (existing && existing.key === layer.dataUrl) {
      return existing.canvas;
    }
    const img = await loadImageFromUrl(layer.dataUrl);
    const canvas = imageToCanvas(img);
    cache.rawByLayerId.set(layer.id, { key: layer.dataUrl, canvas });
    return canvas;
  }

  return null;
}

export function getRawCanvasSync(
  layer: Layer,
  cache: LayerCanvasCache
): HTMLCanvasElement | null {
  if (layer.type === 'text' && layer.textProps) {
    const key = JSON.stringify(layer.textProps);
    const existing = cache.rawByLayerId.get(layer.id);
    if (existing && existing.key === key) return existing.canvas;
    const canvas = renderTextLayerToCanvas(layer.textProps);
    cache.rawByLayerId.set(layer.id, { key, canvas });
    return canvas;
  }
  const existing = cache.rawByLayerId.get(layer.id);
  if (existing && (!layer.dataUrl || existing.key === layer.dataUrl)) {
    return existing.canvas;
  }
  return null;
}

export function renderAdjustmentsToCanvas(
  rawCanvas: HTMLCanvasElement,
  adj: LayerAdjustments
): { canvas: HTMLCanvasElement; pad: number } {
  const pad = adj.outlineEnabled ? Math.ceil(adj.outlineWidth) + 2 : 0;
  const w = rawCanvas.width + pad * 2;
  const h = rawCanvas.height + pad * 2;

  const filtered = document.createElement('canvas');
  filtered.width = rawCanvas.width;
  filtered.height = rawCanvas.height;
  const fctx = filtered.getContext('2d')!;

  const filters: string[] = [];
  if (adj.hue !== 0) filters.push(`hue-rotate(${adj.hue}deg)`);
  if (adj.saturation !== 100) filters.push(`saturate(${adj.saturation}%)`);
  if (adj.brightness !== 100) filters.push(`brightness(${adj.brightness}%)`);
  if (adj.contrast !== 100) filters.push(`contrast(${adj.contrast}%)`);
  if (adj.invert) filters.push('invert(100%)');
  if (adj.grayscale) filters.push('grayscale(100%)');

  fctx.filter = filters.length > 0 ? filters.join(' ') : 'none';
  fctx.drawImage(rawCanvas, 0, 0);
  fctx.filter = 'none';

  if (adj.colorOverlayEnabled && adj.colorOverlayOpacity > 0) {
    fctx.save();
    fctx.globalCompositeOperation = 'source-atop';
    fctx.globalAlpha = Math.max(0, Math.min(1, adj.colorOverlayOpacity));
    fctx.fillStyle = adj.colorOverlayColor;
    fctx.fillRect(0, 0, filtered.width, filtered.height);
    fctx.restore();
  }

  if (!adj.outlineEnabled || adj.outlineWidth <= 0) {
    return { canvas: filtered, pad: 0 };
  }

  // Create solid silhouette in outlineColor
  const sil = document.createElement('canvas');
  sil.width = rawCanvas.width;
  sil.height = rawCanvas.height;
  const sctx = sil.getContext('2d')!;
  sctx.drawImage(rawCanvas, 0, 0);
  sctx.globalCompositeOperation = 'source-in';
  sctx.fillStyle = adj.outlineColor;
  sctx.fillRect(0, 0, sil.width, sil.height);

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d')!;
  const r = adj.outlineWidth;
  const samples = Math.max(12, Math.min(32, Math.ceil(r * 4)));
  for (let i = 0; i < samples; i++) {
    const angle = (i / samples) * Math.PI * 2;
    octx.drawImage(
      sil,
      pad + Math.cos(angle) * r,
      pad + Math.sin(angle) * r
    );
  }
  octx.drawImage(filtered, pad, pad);
  return { canvas: out, pad };
}

export function getProcessedCanvasSync(
  layer: Layer,
  cache: LayerCanvasCache,
  rawOverride?: HTMLCanvasElement | null
): { canvas: HTMLCanvasElement; pad: number } | null {
  const raw = rawOverride ?? getRawCanvasSync(layer, cache);
  if (!raw) return null;

  if (!hasNonDefaultAdjustments(layer.adjustments)) {
    return { canvas: raw, pad: 0 };
  }

  const rawKey =
    layer.type === 'text'
      ? JSON.stringify(layer.textProps)
      : layer.dataUrl || 'live';
  const key = `${rawKey}::${adjustmentsKey(layer.adjustments)}`;

  if (!rawOverride) {
    const cached = cache.processedByLayerId.get(layer.id);
    if (cached && cached.key === key) {
      const pad = layer.adjustments.outlineEnabled
        ? Math.ceil(layer.adjustments.outlineWidth) + 2
        : 0;
      return { canvas: cached.canvas, pad };
    }
  }

  const res = renderAdjustmentsToCanvas(raw, layer.adjustments);
  if (!rawOverride) {
    cache.processedByLayerId.set(layer.id, { key, canvas: res.canvas });
  }
  return res;
}

export function renderDocumentToContext(
  ctx: CanvasRenderingContext2D,
  doc: DocumentState,
  cache: LayerCanvasCache,
  options: {
    includeOverlayGuides: boolean;
    liveCanvasOverride?: { layerId: string; canvas: HTMLCanvasElement } | null;
    customLayerDraw?: {
      layerId: string;
      draw: (
        ctx: CanvasRenderingContext2D,
        layer: Layer,
        processedCanvas: HTMLCanvasElement
      ) => void;
    } | null;
  }
) {
  ctx.save();
  if (doc.backgroundColor !== 'transparent') {
    ctx.fillStyle = doc.backgroundColor;
    ctx.fillRect(0, 0, doc.width, doc.height);
  }

  const normalLayers = doc.layers.filter((l) => l.visible && !l.isOverlayGuide);
  const guideLayers = options.includeOverlayGuides
    ? doc.layers.filter((l) => l.visible && l.isOverlayGuide)
    : [];

  const ordered = [...normalLayers, ...guideLayers];

  for (const layer of ordered) {
    const override =
      options.liveCanvasOverride?.layerId === layer.id
        ? options.liveCanvasOverride.canvas
        : null;
    const processed = getProcessedCanvasSync(layer, cache, override);
    if (!processed) continue;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
    ctx.globalCompositeOperation = layer.blendMode;
    if (options.customLayerDraw?.layerId === layer.id) {
      options.customLayerDraw.draw(ctx, layer, processed.canvas);
    } else {
      const m = getLayerTransformMatrix(layer);
      ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
      ctx.drawImage(processed.canvas, -processed.pad, -processed.pad);
    }
    ctx.restore();
  }
  ctx.restore();
}

export async function exportDocumentBlob(
  doc: DocumentState,
  cache: LayerCanvasCache,
  format: 'image/png' | 'image/jpeg' | 'image/webp',
  quality: number,
  includeOverlayGuides: boolean
): Promise<Blob> {
  // Ensure all visible layers have loaded raw canvases
  for (const l of doc.layers) {
    if (l.visible) {
      await ensureLayerRawCanvas(l, cache);
    }
  }

  const out = document.createElement('canvas');
  out.width = doc.width;
  out.height = doc.height;
  const ctx = out.getContext('2d')!;

  if (format === 'image/jpeg' && doc.backgroundColor === 'transparent') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, doc.width, doc.height);
  }

  renderDocumentToContext(ctx, doc, cache, { includeOverlayGuides });

  return new Promise((resolve, reject) => {
    out.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Export failed'));
      },
      format,
      quality
    );
  });
}

