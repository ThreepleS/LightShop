import { AiModelId } from '../types';

export interface RemoveBgParams {
  blob: Blob;
  model: AiModelId;
  alphaMatting?: boolean;
  erodePx?: number;
  featherPx?: number;
}

export async function checkBackendHealth(): Promise<{
  ok: boolean;
  models: string[];
  loadedModels: string[];
}> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return { ok: false, models: [], loadedModels: [] };
    const data = await res.json();
    return {
      ok: data.status === 'ok',
      models: data.models ?? [],
      loadedModels: data.loaded_models ?? [],
    };
  } catch {
    return { ok: false, models: [], loadedModels: [] };
  }
}

export async function removeBackgroundApi(params: RemoveBgParams): Promise<Blob> {
  const form = new FormData();
  form.append('file', params.blob, 'layer.png');
  form.append('model', params.model);
  form.append('alpha_matting', String(Boolean(params.alphaMatting)));
  form.append('erode_px', String(params.erodePx ?? 0));
  form.append('feather_px', String(params.featherPx ?? 0));

  const res = await fetch('/api/remove-bg', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `HTTP ${res.status}`);
  }
  return await res.blob();
}

export interface SmartSelectClickParams {
  blob: Blob;
  mode: 'click';
  x: number;
  y: number;
  model: AiModelId;
}

export interface SmartSelectBoxParams {
  blob: Blob;
  mode: 'box';
  bx: number;
  by: number;
  bw: number;
  bh: number;
  model: AiModelId;
}

export interface SmartSelectBrushParams {
  blob: Blob;
  mode: 'brush';
  brushMaskBlob: Blob;
  sensitivity?: number;
  model: AiModelId;
}

export async function smartSelectApi(
  params: SmartSelectClickParams | SmartSelectBoxParams | SmartSelectBrushParams
): Promise<Blob> {
  const form = new FormData();
  form.append('file', params.blob, 'layer.png');
  form.append('mode', params.mode);
  form.append('model', params.model);

  if (params.mode === 'click') {
    form.append('x', String(params.x));
    form.append('y', String(params.y));
  } else if (params.mode === 'box') {
    form.append('bx', String(params.bx));
    form.append('by', String(params.by));
    form.append('bw', String(params.bw));
    form.append('bh', String(params.bh));
  } else {
    form.append('brush_mask', params.brushMaskBlob, 'brush_mask.png');
    if (params.sensitivity !== undefined) {
      form.append('sensitivity', String(params.sensitivity));
    }
  }

  const res = await fetch('/api/smart-select', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `HTTP ${res.status}`);
  }
  return await res.blob();
}

