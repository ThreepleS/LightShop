import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BrainCircuit,
  Brush,
  Check,
  Crop,
  Download,
  Eraser,
  FilePlus2,
  FlipHorizontal,
  FlipVertical,
  FolderOpen,
  Grid,
  Highlighter,
  ImagePlus,
  Lasso,
  Maximize2,
  MousePointer2,
  PaintBucket,
  Pipette,
  Redo2,
  Save,
  Scissors,
  SquareDashed,
  Trash2,
  Type,
  Undo2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AiModelId,
  BrushOptions,
  DocumentState,
  Layer,
  LayerAdjustments,
  ProjectFile,
  SelectionActionMode,
  SmartSelectOptions,
  ToolId,
  WandOptions,
} from './types';
import {
  checkBackendHealth,
  removeBackgroundApi,
  smartSelectApi,
} from './api/aiApi';
import {
  createLayerCache,
  ensureLayerRawCanvas,
  exportDocumentBlob,
  renderAdjustmentsToCanvas,
} from './engine/canvasRenderer';
import {
  applySelectionMaskToLayerCanvas,
  canvasToBlob,
  combineSelections,
  defaultAdjustments,
  docSelectionToLayerLocalMask,
  docToLayerLocal,
  fillSelectionOnLayerCanvas,
  floodFillCanvas,
  getLayerTransformMatrix,
  grayscaleMaskBlobToAlphaCanvas,
  hasAnySelectionPixels,
  invertSelectionCanvas,
  layerLocalToDoc,
  loadImageFromUrl,
  localMaskToDocSelection,
  magicWandMask,
  mergeModifiedCanvasInSelection,
  recolorSelectionOnLayerCanvas,
  removeColorKeyFromCanvas,
  renderTextLayerToCanvas,
  trimTransparentCanvas,
} from './engine/pixelOps';
import {
  WarpGridState,
  bakeWarpedLayerCanvas,
  createInitialWarpGrid,
} from './engine/warpEngine';
import { CanvasViewport, CropRect } from './components/CanvasViewport';
import { RightPanel } from './components/RightPanel';
import { ExportModal, NewDocModal } from './components/Modals';

function uid(prefix = 'layer'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}_${Date.now().toString(36)}`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function createEmptyDocument(): DocumentState {
  return {
    name: 'Новый проект',
    width: 1920,
    height: 1080,
    backgroundColor: 'transparent',
    layers: [],
  };
}

export function App() {
  const [doc, setDoc] = useState<DocumentState>(createEmptyDocument);
  const [activeLayerId, setActiveLayerId] = useState<string | null>(null);
  const [tool, setTool] = useState<ToolId>('move');
  const [zoom, setZoom] = useState(0.5);
  const [panX, setPanX] = useState(80);
  const [panY, setPanY] = useState(60);

  const [aiAvailable, setAiAvailable] = useState(false);
  const [aiModel, setAiModel] = useState<AiModelId>('bria-rmbg');
  const [busyMessage, setBusyMessage] = useState<string | null>(null);

  const [selectionMask, setSelectionMask] = useState<HTMLCanvasElement | null>(
    null
  );
  const [hasSelection, setHasSelection] = useState(false);

  const [brushOpts, setBrushOpts] = useState<BrushOptions>({
    size: 28,
    hardness: 85,
    opacity: 100,
    color: '#ff3b5c',
  });

  const [wandOpts, setWandOpts] = useState<WandOptions>({
    tolerance: 28,
    contiguous: true,
    feather: 0,
    actionMode: 'replace',
  });

  const [smartOpts, setSmartOpts] = useState<SmartSelectOptions>({
    mode: 'click',
    brushSize: 36,
    sensitivity: 24,
    model: 'bria-rmbg',
    actionMode: 'replace',
  });

  const [selectionMode, setSelectionMode] =
    useState<SelectionActionMode>('replace');
  const [selectionBrushSize, setSelectionBrushSize] = useState(32);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNoticeMessage(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setNoticeMessage(null);
    }, 3200);
  }, []);

  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [warpGrid, setWarpGrid] = useState<WarpGridState | null>(null);
  useEffect(() => {
    if (warpGrid && (tool !== 'move' || activeLayerId !== warpGrid.layerId)) {
      setWarpGrid(null);
    }
  }, [tool, activeLayerId, warpGrid]);
  const [showNewModal, setShowNewModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);

  const cache = useMemo(() => createLayerCache(), []);
  type HistoryEntry = {
    doc: DocumentState;
    selection: HTMLCanvasElement | null;
  };
  const docRef = useRef(doc);
  docRef.current = doc;
  const selectionRef = useRef(selectionMask);
  selectionRef.current = selectionMask;

  const historyRef = useRef<{ past: HistoryEntry[]; future: HistoryEntry[] }>({
    past: [],
    future: [],
  });
  const liveBaseRef = useRef<DocumentState | null>(null);
  const [, setHistoryVersion] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const internalClipboardRef = useRef<Layer | null>(null);

  const fitToScreen = useCallback(
    (targetDoc: DocumentState = doc) => {
      const vw = Math.max(300, window.innerWidth - 50 - 324);
      const vh = Math.max(300, window.innerHeight - 44 - 40);
      const pad = 48;
      const z = Math.min(
        1.5,
        Math.max(
          0.08,
          Math.min(
            (vw - pad * 2) / targetDoc.width,
            (vh - pad * 2) / targetDoc.height
          )
        )
      );
      setZoom(z);
      setPanX((vw - targetDoc.width * z) / 2);
      setPanY((vh - targetDoc.height * z) / 2);
    },
    [doc]
  );

  useEffect(() => {
    fitToScreen(doc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll AI backend health
  useEffect(() => {
    let active = true;
    const check = async () => {
      const res = await checkBackendHealth();
      if (active) setAiAvailable(res.ok);
    };
    check();
    const id = setInterval(check, 6000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  const commitDoc = useCallback(
    (
      updater: (prev: DocumentState) => DocumentState,
      clearSelection = false
    ) => {
      const prevDoc = docRef.current;
      const prevSel = selectionRef.current;
      const nextDoc = updater(prevDoc);
      historyRef.current.past = [
        ...historyRef.current.past.slice(-29),
        { doc: prevDoc, selection: prevSel },
      ];
      historyRef.current.future = [];
      liveBaseRef.current = null;
      docRef.current = nextDoc;
      setDoc(nextDoc);
      if (clearSelection && prevSel) {
        selectionRef.current = null;
        setSelectionMask(null);
        setHasSelection(false);
      }
      setHistoryVersion((v) => v + 1);
    },
    []
  );

  const updateDocLive = useCallback(
    (updater: (prev: DocumentState) => DocumentState) => {
      setDoc((prev) => {
        if (!liveBaseRef.current) {
          liveBaseRef.current = prev;
        }
        return updater(prev);
      });
    },
    []
  );

  const commitLiveSnapshot = useCallback(() => {
    if (liveBaseRef.current) {
      historyRef.current.past = [
        ...historyRef.current.past.slice(-29),
        { doc: liveBaseRef.current, selection: selectionRef.current },
      ];
      historyRef.current.future = [];
      liveBaseRef.current = null;
      setHistoryVersion((v) => v + 1);
    }
  }, []);

  const undo = useCallback(() => {
    const past = historyRef.current.past;
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    historyRef.current.past = past.slice(0, -1);
    historyRef.current.future = [
      { doc: docRef.current, selection: selectionRef.current },
      ...historyRef.current.future.slice(0, 29),
    ];
    liveBaseRef.current = null;
    docRef.current = previous.doc;
    selectionRef.current = previous.selection;
    setDoc(previous.doc);
    setSelectionMask(previous.selection);
    setHasSelection(Boolean(previous.selection));
    if (
      activeLayerId &&
      !previous.doc.layers.some((l) => l.id === activeLayerId)
    ) {
      setActiveLayerId(
        previous.doc.layers[previous.doc.layers.length - 1]?.id ?? null
      );
    }
    setHistoryVersion((v) => v + 1);
  }, [activeLayerId]);

  const redo = useCallback(() => {
    const future = historyRef.current.future;
    if (future.length === 0) return;
    const next = future[0];
    historyRef.current.future = future.slice(1);
    historyRef.current.past = [
      ...historyRef.current.past.slice(-29),
      { doc: docRef.current, selection: selectionRef.current },
    ];
    liveBaseRef.current = null;
    docRef.current = next.doc;
    selectionRef.current = next.selection;
    setDoc(next.doc);
    setSelectionMask(next.selection);
    setHasSelection(Boolean(next.selection));
    if (activeLayerId && !next.doc.layers.some((l) => l.id === activeLayerId)) {
      setActiveLayerId(next.doc.layers[next.doc.layers.length - 1]?.id ?? null);
    }
    setHistoryVersion((v) => v + 1);
  }, [activeLayerId]);

  const updateSelection = useCallback(
    (mask: HTMLCanvasElement | null, pushHistory = true) => {
      const nextSel = mask && hasAnySelectionPixels(mask) ? mask : null;
      const prevSel = selectionRef.current;
      if (nextSel === null && prevSel === null) return;
      if (pushHistory) {
        historyRef.current.past = [
          ...historyRef.current.past.slice(-29),
          { doc: docRef.current, selection: prevSel },
        ];
        historyRef.current.future = [];
        setHistoryVersion((v) => v + 1);
      }
      selectionRef.current = nextSel;
      setSelectionMask(nextSel);
      setHasSelection(Boolean(nextSel));
    },
    []
  );

  const addImageFilesAsLayers = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter((f) =>
        f.type.startsWith('image/')
      );
      if (list.length === 0) return;

      const addedLayers: Layer[] = [];
      let shouldResizeDoc = doc.layers.length === 0;
      let firstW = doc.width;
      let firstH = doc.height;

      for (let i = 0; i < list.length; i++) {
        const file = list[i];
        const dataUrl = await blobToDataUrl(file);
        const img = await loadImageFromUrl(dataUrl);
        const w = img.naturalWidth;
        const h = img.naturalHeight;

        if (shouldResizeDoc && i === 0) {
          firstW = w;
          firstH = h;
        }

        const targetW = shouldResizeDoc ? firstW : doc.width;
        const targetH = shouldResizeDoc ? firstH : doc.height;

        // If adding onto existing document and image is bigger than doc, fit nicely
        let scale = 1;
        if (!shouldResizeDoc && (w > targetW * 0.9 || h > targetH * 0.9)) {
          scale = Math.min((targetW * 0.85) / w, (targetH * 0.85) / h);
        }

        const cleanName = file.name.replace(/\.[^.]+$/, '') || 'Изображение';
        addedLayers.push({
          id: uid('img'),
          name: cleanName,
          type: 'raster',
          visible: true,
          locked: false,
          isOverlayGuide: false,
          x: targetW / 2,
          y: targetH / 2,
          width: w,
          height: h,
          scaleX: scale,
          scaleY: scale,
          flipX: false,
          flipY: false,
          rotation: 0,
          opacity: 1,
          blendMode: 'source-over',
          adjustments: defaultAdjustments(),
          dataUrl,
        });
      }

      if (shouldResizeDoc && list.length > 0) {
        const nextDoc: DocumentState = {
          ...doc,
          name: addedLayers[0].name,
          width: firstW,
          height: firstH,
          layers: addedLayers,
        };
        commitDoc(() => nextDoc);
        fitToScreen(nextDoc);
      } else {
        commitDoc((prev) => ({
          ...prev,
          layers: [...prev.layers, ...addedLayers],
        }));
      }
      setActiveLayerId(addedLayers[addedLayers.length - 1].id);
    },
    [doc, commitDoc, fitToScreen]
  );

  // Layer Update Helpers
  const handleUpdateLayer = useCallback(
    (id: string, patch: Partial<Layer>, commitHistory = false) => {
      const fn = commitHistory ? commitDoc : updateDocLive;
      fn((prev) => ({
        ...prev,
        layers: prev.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
      }));
    },
    [commitDoc, updateDocLive]
  );

  const handleUpdateAdjustments = useCallback(
    (
      id: string,
      patch: Partial<LayerAdjustments>,
      commitHistory = false
    ) => {
      const fn = commitHistory ? commitDoc : updateDocLive;
      fn((prev) => ({
        ...prev,
        layers: prev.layers.map((l) =>
          l.id === id
            ? { ...l, adjustments: { ...l.adjustments, ...patch } }
            : l
        ),
      }));
    },
    [commitDoc, updateDocLive]
  );

  // Layer Actions
  const handleAddEmptyLayer = useCallback(() => {
    const c = document.createElement('canvas');
    c.width = doc.width;
    c.height = doc.height;
    const dataUrl = c.toDataURL('image/png');
    const newLayer: Layer = {
      id: uid('layer'),
      name: `Слой ${doc.layers.length + 1}`,
      type: 'raster',
      visible: true,
      locked: false,
      isOverlayGuide: false,
      x: doc.width / 2,
      y: doc.height / 2,
      width: doc.width,
      height: doc.height,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      rotation: 0,
      opacity: 1,
      blendMode: 'source-over',
      adjustments: defaultAdjustments(),
      dataUrl,
    };
    commitDoc((prev) => ({ ...prev, layers: [...prev.layers, newLayer] }));
    setActiveLayerId(newLayer.id);
  }, [doc.width, doc.height, doc.layers.length, commitDoc]);

  const handleAddTextLayer = useCallback(
    (docX = doc.width / 2, docY = doc.height / 2) => {
      const textProps = {
        text: 'Новый текст',
        fontFamily: 'Inter, Segoe UI, sans-serif',
        fontSize: Math.max(36, Math.round(Math.min(doc.width, doc.height) * 0.06)),
        fontWeight: 'bold' as const,
        fontStyle: 'normal' as const,
        color: brushOpts.color,
        strokeColor: '#000000',
        strokeWidth: 0,
        align: 'center' as const,
      };
      const measured = renderTextLayerToCanvas(textProps);
      const newLayer: Layer = {
        id: uid('text'),
        name: 'Текст',
        type: 'text',
        visible: true,
        locked: false,
        isOverlayGuide: false,
        x: docX,
        y: docY,
        width: measured.width,
        height: measured.height,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        rotation: 0,
        opacity: 1,
        blendMode: 'source-over',
        adjustments: defaultAdjustments(),
        textProps,
      };
      commitDoc((prev) => ({ ...prev, layers: [...prev.layers, newLayer] }));
      setActiveLayerId(newLayer.id);
      setTool('move');
    },
    [doc.width, doc.height, brushOpts.color, commitDoc]
  );

  const handleDuplicateLayer = useCallback(
    (id: string) => {
      const src = doc.layers.find((l) => l.id === id);
      if (!src) return;
      const copy: Layer = {
        ...src,
        id: uid('copy'),
        name: `${src.name} (копия)`,
        x: src.x + 24,
        y: src.y + 24,
        locked: false,
        adjustments: { ...src.adjustments },
        textProps: src.textProps ? { ...src.textProps } : undefined,
      };
      commitDoc((prev) => {
        const idx = prev.layers.findIndex((l) => l.id === id);
        const next = [...prev.layers];
        next.splice(idx + 1, 0, copy);
        return { ...prev, layers: next };
      });
      setActiveLayerId(copy.id);
    },
    [doc.layers, commitDoc]
  );

  const handleMirrorCopyAcrossCanvas = useCallback(
    (id: string) => {
      const src = doc.layers.find((l) => l.id === id);
      if (!src) return;
      const copy: Layer = {
        ...src,
        id: uid('mirror'),
        name: `${src.name} (зеркало)`,
        x: doc.width - src.x,
        flipX: !src.flipX,
        rotation: -src.rotation,
        locked: false,
        adjustments: { ...src.adjustments },
        textProps: src.textProps ? { ...src.textProps } : undefined,
      };
      commitDoc((prev) => {
        const idx = prev.layers.findIndex((l) => l.id === id);
        const next = [...prev.layers];
        next.splice(idx + 1, 0, copy);
        return { ...prev, layers: next };
      });
      setActiveLayerId(copy.id);
    },
    [doc.layers, doc.width, commitDoc]
  );

  const handleFitLayerToCanvas = useCallback(
    (id: string) => {
      const src = doc.layers.find((l) => l.id === id);
      if (!src) return;
      const s = Math.min(doc.width / src.width, doc.height / src.height);
      handleUpdateLayer(
        id,
        {
          x: doc.width / 2,
          y: doc.height / 2,
          scaleX: s,
          scaleY: s,
          rotation: 0,
        },
        true
      );
    },
    [doc.layers, doc.width, doc.height, handleUpdateLayer]
  );

  const handleDeleteLayer = useCallback(
    (id: string) => {
      commitDoc((prev) => {
        const remaining = prev.layers.filter((l) => l.id !== id);
        if (activeLayerId === id) {
          setActiveLayerId(remaining[remaining.length - 1]?.id ?? null);
        }
        return { ...prev, layers: remaining };
      });
    },
    [activeLayerId, commitDoc]
  );

  const handleMoveLayerOrder = useCallback(
    (id: string, dir: 'up' | 'down') => {
      commitDoc((prev) => {
        const idx = prev.layers.findIndex((l) => l.id === id);
        if (idx === -1) return prev;
        const targetIdx = dir === 'up' ? idx + 1 : idx - 1;
        if (targetIdx < 0 || targetIdx >= prev.layers.length) return prev;
        const next = [...prev.layers];
        const [item] = next.splice(idx, 1);
        next.splice(targetIdx, 0, item);
        return { ...prev, layers: next };
      });
    },
    [commitDoc]
  );

  const handleMergeDown = useCallback(
    async (id: string) => {
      const idx = doc.layers.findIndex((l) => l.id === id);
      if (idx <= 0) return;
      const top = doc.layers[idx];
      const bot = doc.layers[idx - 1];

      const topRaw = await ensureLayerRawCanvas(top, cache);
      const botRaw = await ensureLayerRawCanvas(bot, cache);
      if (!topRaw || !botRaw) return;

      const out = document.createElement('canvas');
      out.width = doc.width;
      out.height = doc.height;
      const ctx = out.getContext('2d')!;

      for (const l of [bot, top]) {
        const raw = l.id === top.id ? topRaw : botRaw;
        const proc = renderAdjustmentsToCanvas(raw, l.adjustments);
        ctx.save();
        ctx.globalAlpha = l.opacity;
        ctx.globalCompositeOperation = l.blendMode;
        const m = getLayerTransformMatrix(l);
        ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
        ctx.drawImage(proc.canvas, -proc.pad, -proc.pad);
        ctx.restore();
      }

      const trimmed = trimTransparentCanvas(out);
      const mergedDataUrl = trimmed.canvas.toDataURL('image/png');
      const mergedLayer: Layer = {
        id: uid('merged'),
        name: bot.name,
        type: 'raster',
        visible: true,
        locked: false,
        isOverlayGuide: bot.isOverlayGuide,
        x: doc.width / 2 + trimmed.localCenterOffsetX,
        y: doc.height / 2 + trimmed.localCenterOffsetY,
        width: trimmed.canvas.width,
        height: trimmed.canvas.height,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        rotation: 0,
        opacity: 1,
        blendMode: 'source-over',
        adjustments: defaultAdjustments(),
        dataUrl: mergedDataUrl,
      };

      commitDoc((prev) => {
        const next = [...prev.layers];
        next.splice(idx - 1, 2, mergedLayer);
        return { ...prev, layers: next };
      });
      setActiveLayerId(mergedLayer.id);
    },
    [doc.layers, doc.width, doc.height, cache, commitDoc]
  );

  const handleRasterizeTextLayer = useCallback(
    async (id: string) => {
      const layer = doc.layers.find((l) => l.id === id);
      if (!layer || layer.type !== 'text' || !layer.textProps) return;
      const canvas = renderTextLayerToCanvas(layer.textProps);
      const dataUrl = canvas.toDataURL('image/png');
      handleUpdateLayer(
        id,
        {
          type: 'raster',
          width: canvas.width,
          height: canvas.height,
          dataUrl,
          textProps: undefined,
        },
        true
      );
    },
    [doc.layers, handleUpdateLayer]
  );

  const handleBakeAdjustments = useCallback(
    async (id: string) => {
      const layer = doc.layers.find((l) => l.id === id);
      if (!layer || layer.type !== 'raster') return;
      const raw = await ensureLayerRawCanvas(layer, cache);
      if (!raw) return;
      const proc = renderAdjustmentsToCanvas(raw, layer.adjustments);
      const trimmed = trimTransparentCanvas(proc.canvas);
      const dataUrl = trimmed.canvas.toDataURL('image/png');

      // Compensate center shift if outline/trim changed size
      const oldCx = proc.canvas.width / 2;
      const oldCy = proc.canvas.height / 2;
      const newLocalCx = oldCx + trimmed.localCenterOffsetX - proc.pad;
      const newLocalCy = oldCy + trimmed.localCenterOffsetY - proc.pad;
      const newDocCenter = layerLocalToDoc(layer, newLocalCx, newLocalCy);

      handleUpdateLayer(
        id,
        {
          dataUrl,
          width: trimmed.canvas.width,
          height: trimmed.canvas.height,
          x: newDocCenter.x,
          y: newDocCenter.y,
          adjustments: defaultAdjustments(),
        },
        true
      );
    },
    [doc.layers, cache, handleUpdateLayer]
  );

  // AI Background Removal
  const handleAiRemoveBg = useCallback(
    async (erodePx: number, featherPx: number, alphaMatting = false) => {
      const layer = doc.layers.find((l) => l.id === activeLayerId);
      if (!layer || layer.type !== 'raster' || layer.locked) return;
      const raw = await ensureLayerRawCanvas(layer, cache);
      if (!raw) return;

      try {
        setBusyMessage(
          'Нейросеть убирает фон... (при первом запуске скачивается модель)'
        );
        const blob = await canvasToBlob(raw);
        const outBlob = await removeBackgroundApi({
          blob,
          model: aiModel,
          alphaMatting,
          erodePx,
          featherPx,
        });
        const outUrl = await blobToDataUrl(outBlob);
        const outImg = await loadImageFromUrl(outUrl);
        const outCanvas = document.createElement('canvas');
        outCanvas.width = outImg.naturalWidth;
        outCanvas.height = outImg.naturalHeight;
        outCanvas.getContext('2d')!.drawImage(outImg, 0, 0);

        const finalCanvas = selectionMask
          ? mergeModifiedCanvasInSelection(raw, outCanvas, layer, selectionMask)
          : outCanvas;
        const trimmed = trimTransparentCanvas(finalCanvas);
        const finalUrl = trimmed.canvas.toDataURL('image/png');
        const newCenter = layerLocalToDoc(
          layer,
          layer.width / 2 + trimmed.localCenterOffsetX,
          layer.height / 2 + trimmed.localCenterOffsetY
        );

        handleUpdateLayer(
          layer.id,
          {
            dataUrl: finalUrl,
            width: trimmed.canvas.width,
            height: trimmed.canvas.height,
            x: newCenter.x,
            y: newCenter.y,
          },
          true
        );
      } catch (err: any) {
        alert(`Ошибка AI удаления фона: ${err?.message || err}`);
      } finally {
        setBusyMessage(null);
      }
    },
    [doc.layers, activeLayerId, cache, aiModel, selectionMask, handleUpdateLayer]
  );

  // Color Key Background Removal
  const handleRemoveColorKey = useCallback(
    async (hex: string, tolerance: number) => {
      const layer = doc.layers.find((l) => l.id === activeLayerId);
      if (!layer || layer.type !== 'raster' || layer.locked) return;
      const raw = await ensureLayerRawCanvas(layer, cache);
      if (!raw) return;

      const res = removeColorKeyFromCanvas(raw, hex, tolerance, 10);
      const finalCanvas = selectionMask
        ? mergeModifiedCanvasInSelection(raw, res, layer, selectionMask)
        : res;
      const trimmed = trimTransparentCanvas(finalCanvas);
      const newCenter = layerLocalToDoc(
        layer,
        layer.width / 2 + trimmed.localCenterOffsetX,
        layer.height / 2 + trimmed.localCenterOffsetY
      );
      handleUpdateLayer(
        layer.id,
        {
          dataUrl: trimmed.canvas.toDataURL('image/png'),
          width: trimmed.canvas.width,
          height: trimmed.canvas.height,
          x: newCenter.x,
          y: newCenter.y,
        },
        true
      );
    },
    [doc.layers, activeLayerId, cache, selectionMask, handleUpdateLayer]
  );

  // Selection Handlers
  const handleRectSelect = useCallback(
    (
      rect: { x: number; y: number; w: number; h: number },
      mod: 'replace' | 'add' | 'subtract'
    ) => {
      const c = document.createElement('canvas');
      c.width = doc.width;
      c.height = doc.height;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      updateSelection(
        combineSelections(selectionMask, c, mod, doc.width, doc.height)
      );
    },
    [doc.width, doc.height, selectionMask, updateSelection]
  );

  const handleLassoSelect = useCallback(
    (
      pts: { x: number; y: number }[],
      mod: 'replace' | 'add' | 'subtract'
    ) => {
      const c = document.createElement('canvas');
      c.width = doc.width;
      c.height = doc.height;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      ctx.fill();
      updateSelection(
        combineSelections(selectionMask, c, mod, doc.width, doc.height)
      );
    },
    [doc.width, doc.height, selectionMask, updateSelection]
  );

  const handleMagicWandClick = useCallback(
    async (
      layerId: string,
      localX: number,
      localY: number,
      mod: 'replace' | 'add' | 'subtract'
    ) => {
      const layer = doc.layers.find((l) => l.id === layerId);
      if (!layer) return;
      const raw = await ensureLayerRawCanvas(layer, cache);
      if (!raw) return;

      const localMask = magicWandMask(
        raw,
        localX,
        localY,
        wandOpts.tolerance,
        wandOpts.contiguous,
        wandOpts.feather
      );
      if (!hasAnySelectionPixels(localMask)) {
        showNotice('На активном слое здесь пусто — выберите нужный слой справа');
        return;
      }
      const docMask = localMaskToDocSelection(
        localMask,
        layer,
        doc.width,
        doc.height
      );
      updateSelection(
        combineSelections(selectionMask, docMask, mod, doc.width, doc.height)
      );
    },
    [
      doc.layers,
      doc.width,
      doc.height,
      cache,
      wandOpts,
      selectionMask,
      updateSelection,
      showNotice,
    ]
  );

  const handleSmartSelectClick = useCallback(
    async (
      layerId: string,
      localX: number,
      localY: number,
      mod: 'replace' | 'add' | 'subtract'
    ) => {
      const layer = doc.layers.find((l) => l.id === layerId);
      if (!layer || layer.type !== 'raster') return;
      if (!aiAvailable) {
        alert('AI-сервер недоступен. Проверьте, запущен ли backend.');
        return;
      }
      const raw = await ensureLayerRawCanvas(layer, cache);
      if (!raw) return;

      try {
        setBusyMessage('Умное выделение объекта...');
        const blob = await canvasToBlob(raw);
        const maskBlob = await smartSelectApi({
          blob,
          mode: 'click',
          x: localX,
          y: localY,
          model: smartOpts.model,
        });
        const localMask = await grayscaleMaskBlobToAlphaCanvas(maskBlob);
        if (!hasAnySelectionPixels(localMask)) {
          showNotice('В этом месте активного слоя пусто — выберите нужный слой справа');
          return;
        }
        const docMask = localMaskToDocSelection(
          localMask,
          layer,
          doc.width,
          doc.height
        );
        updateSelection(
          combineSelections(selectionMask, docMask, mod, doc.width, doc.height)
        );
      } catch (err: any) {
        alert(`Ошибка умного выделения: ${err?.message || err}`);
      } finally {
        setBusyMessage(null);
      }
    },
    [
      doc.layers,
      doc.width,
      doc.height,
      cache,
      aiAvailable,
      smartOpts.model,
      selectionMask,
      updateSelection,
      showNotice,
    ]
  );

  const handleSmartSelectBox = useCallback(
    async (
      layerId: string,
      docBox: { x: number; y: number; w: number; h: number },
      mod: 'replace' | 'add' | 'subtract'
    ) => {
      const layer = doc.layers.find((l) => l.id === layerId);
      if (!layer || layer.type !== 'raster') return;
      if (!aiAvailable) {
        alert('AI-сервер недоступен. Проверьте, запущен ли backend.');
        return;
      }
      const raw = await ensureLayerRawCanvas(layer, cache);
      if (!raw) return;

      const corners = [
        docToLayerLocal(layer, docBox.x, docBox.y),
        docToLayerLocal(layer, docBox.x + docBox.w, docBox.y),
        docToLayerLocal(layer, docBox.x + docBox.w, docBox.y + docBox.h),
        docToLayerLocal(layer, docBox.x, docBox.y + docBox.h),
      ];
      const xs = corners.map((c) => c.x);
      const ys = corners.map((c) => c.y);
      const bx = Math.max(0, Math.min(...xs));
      const by = Math.max(0, Math.min(...ys));
      const bx2 = Math.min(layer.width, Math.max(...xs));
      const by2 = Math.min(layer.height, Math.max(...ys));
      const bw = bx2 - bx;
      const bh = by2 - by;
      if (bw < 3 || bh < 3) return;

      try {
        setBusyMessage('Умное выделение по рамке...');
        const blob = await canvasToBlob(raw);
        const maskBlob = await smartSelectApi({
          blob,
          mode: 'box',
          bx,
          by,
          bw,
          bh,
          model: smartOpts.model,
        });
        const localMask = await grayscaleMaskBlobToAlphaCanvas(maskBlob);
        if (!hasAnySelectionPixels(localMask)) {
          showNotice('В этом месте активного слоя пусто — выберите нужный слой справа');
          return;
        }
        const docMask = localMaskToDocSelection(
          localMask,
          layer,
          doc.width,
          doc.height
        );
        updateSelection(
          combineSelections(selectionMask, docMask, mod, doc.width, doc.height)
        );
      } catch (err: any) {
        alert(`Ошибка умного выделения: ${err?.message || err}`);
      } finally {
        setBusyMessage(null);
      }
    },
    [
      doc.layers,
      doc.width,
      doc.height,
      cache,
      aiAvailable,
      smartOpts.model,
      selectionMask,
      updateSelection,
      showNotice,
    ]
  );

  const handleSmartSelectBrush = useCallback(
    async (
      layerId: string,
      localBrushCanvas: HTMLCanvasElement,
      mod: 'replace' | 'add' | 'subtract'
    ) => {
      const layer = doc.layers.find((l) => l.id === layerId);
      if (!layer || layer.type !== 'raster') return;
      if (!aiAvailable) {
        alert('AI-сервер недоступен. Проверьте, запущен ли backend.');
        return;
      }
      const raw = await ensureLayerRawCanvas(layer, cache);
      if (!raw) return;

      try {
        setBusyMessage('Умное выделение кистью...');
        const [blob, brushMaskBlob] = await Promise.all([
          canvasToBlob(raw),
          canvasToBlob(localBrushCanvas),
        ]);
        const maskBlob = await smartSelectApi({
          blob,
          mode: 'brush',
          brushMaskBlob,
          sensitivity: smartOpts.sensitivity,
          model: smartOpts.model,
        });
        const localMask = await grayscaleMaskBlobToAlphaCanvas(maskBlob);
        if (!hasAnySelectionPixels(localMask)) {
          showNotice(
            'В этом месте активного слоя пусто — проверьте, что справа выбран нужный слой'
          );
          return;
        }
        const docMask = localMaskToDocSelection(
          localMask,
          layer,
          doc.width,
          doc.height
        );
        updateSelection(
          combineSelections(selectionMask, docMask, mod, doc.width, doc.height)
        );
      } catch (err: any) {
        alert(`Ошибка умного выделения: ${err?.message || err}`);
      } finally {
        setBusyMessage(null);
      }
    },
    [
      doc.layers,
      doc.width,
      doc.height,
      cache,
      aiAvailable,
      smartOpts.model,
      smartOpts.sensitivity,
      selectionMask,
      updateSelection,
      showNotice,
    ]
  );

  const handleManualSelectionBrush = useCallback(
    (docBrushCanvas: HTMLCanvasElement, mod: SelectionActionMode) => {
      updateSelection(
        combineSelections(selectionMask, docBrushCanvas, mod, doc.width, doc.height)
      );
    },
    [doc.width, doc.height, selectionMask, updateSelection]
  );

  // Apply Selection Operations
  const applySelectionAction = useCallback(
    async (
      action: 'erase' | 'keep' | 'extract-cut' | 'extract-copy' | 'fill' | 'recolor'
    ) => {
      if (!selectionMask || !activeLayerId) return;
      const layer = doc.layers.find((l) => l.id === activeLayerId);
      if (!layer || layer.type !== 'raster' || layer.locked) return;
      const raw = await ensureLayerRawCanvas(layer, cache);
      if (!raw) return;

      if (action === 'erase') {
        const nextCanvas = applySelectionMaskToLayerCanvas(
          raw,
          layer,
          selectionMask,
          'erase'
        );
        handleUpdateLayer(
          layer.id,
          { dataUrl: nextCanvas.toDataURL('image/png') },
          true
        );
        return;
      }

      if (action === 'fill') {
        const nextCanvas = fillSelectionOnLayerCanvas(
          raw,
          layer,
          selectionMask,
          brushOpts.color
        );
        handleUpdateLayer(
          layer.id,
          { dataUrl: nextCanvas.toDataURL('image/png') },
          true
        );
        return;
      }

      if (action === 'recolor') {
        const nextCanvas = recolorSelectionOnLayerCanvas(
          raw,
          layer,
          selectionMask,
          brushOpts.color,
          1
        );
        handleUpdateLayer(
          layer.id,
          { dataUrl: nextCanvas.toDataURL('image/png') },
          true
        );
        return;
      }

      if (action === 'keep') {
        const kept = applySelectionMaskToLayerCanvas(
          raw,
          layer,
          selectionMask,
          'keep'
        );
        const trimmed = trimTransparentCanvas(kept);
        const newCenter = layerLocalToDoc(
          layer,
          layer.width / 2 + trimmed.localCenterOffsetX,
          layer.height / 2 + trimmed.localCenterOffsetY
        );
        commitDoc(
          (prev) => ({
            ...prev,
            layers: prev.layers.map((l) =>
              l.id === layer.id
                ? {
                    ...l,
                    dataUrl: trimmed.canvas.toDataURL('image/png'),
                    width: trimmed.canvas.width,
                    height: trimmed.canvas.height,
                    x: newCenter.x,
                    y: newCenter.y,
                  }
                : l
            ),
          }),
          true
        );
        return;
      }

      // Extract (cut or copy) to new layer
      const extracted = applySelectionMaskToLayerCanvas(
        raw,
        layer,
        selectionMask,
        'keep'
      );
      const trimmed = trimTransparentCanvas(extracted);
      const newCenter = layerLocalToDoc(
        layer,
        layer.width / 2 + trimmed.localCenterOffsetX,
        layer.height / 2 + trimmed.localCenterOffsetY
      );
      const newLayer: Layer = {
        ...layer,
        id: uid('cut'),
        name: `${layer.name} (вырезка)`,
        x: newCenter.x,
        y: newCenter.y,
        width: trimmed.canvas.width,
        height: trimmed.canvas.height,
        dataUrl: trimmed.canvas.toDataURL('image/png'),
        locked: false,
      };

      const erasedSrcUrl =
        action === 'extract-cut'
          ? applySelectionMaskToLayerCanvas(
              raw,
              layer,
              selectionMask,
              'erase'
            ).toDataURL('image/png')
          : layer.dataUrl;

      commitDoc((prev) => {
        const idx = prev.layers.findIndex((l) => l.id === layer.id);
        const nextLayers = prev.layers.map((l) =>
          l.id === layer.id ? { ...l, dataUrl: erasedSrcUrl } : l
        );
        nextLayers.splice(idx + 1, 0, newLayer);
        return { ...prev, layers: nextLayers };
      }, true);
      setActiveLayerId(newLayer.id);
      setTool('move');
    },
    [
      selectionMask,
      activeLayerId,
      doc.layers,
      cache,
      brushOpts.color,
      handleUpdateLayer,
      updateSelection,
      commitDoc,
    ]
  );

  const handleBucketClick = useCallback(
    async (layerId: string, localX: number, localY: number) => {
      const layer = doc.layers.find((l) => l.id === layerId);
      if (!layer || layer.type !== 'raster' || layer.locked) return;
      const raw = await ensureLayerRawCanvas(layer, cache);
      if (!raw) return;

      const localSel = selectionMask
        ? docSelectionToLayerLocalMask(selectionMask, layer)
        : null;

      const filled = floodFillCanvas(
        raw,
        localX,
        localY,
        brushOpts.color,
        wandOpts.tolerance,
        localSel
      );
      handleUpdateLayer(
        layer.id,
        { dataUrl: filled.toDataURL('image/png') },
        true
      );
    },
    [
      doc.layers,
      cache,
      selectionMask,
      brushOpts.color,
      wandOpts.tolerance,
      handleUpdateLayer,
    ]
  );

  const handleCommitBrushStroke = useCallback(
    (layerId: string, canvas: HTMLCanvasElement) => {
      handleUpdateLayer(
        layerId,
        { dataUrl: canvas.toDataURL('image/png') },
        true
      );
    },
    [handleUpdateLayer]
  );

  // Crop Canvas
  const applyCrop = useCallback(() => {
    if (!cropRect) return;
    commitDoc(
      (prev) => ({
        ...prev,
        width: cropRect.w,
        height: cropRect.h,
        layers: prev.layers.map((l) => ({
          ...l,
          x: l.x - cropRect.x,
          y: l.y - cropRect.y,
        })),
      }),
      true
    );
    setCropRect(null);
    setTool('move');
  }, [cropRect, commitDoc, updateSelection]);

  // Mesh Warp / Perspective
  const startWarp = useCallback(
    async (layerId: string, rows = 3, cols = 3) => {
      let layer = docRef.current.layers.find((l) => l.id === layerId);
      if (!layer || layer.locked) return;
      if (layer.type === 'text' && layer.textProps) {
        const canvas = renderTextLayerToCanvas(layer.textProps);
        const dataUrl = canvas.toDataURL('image/png');
        const rasterized: Layer = {
          ...layer,
          type: 'raster',
          width: canvas.width,
          height: canvas.height,
          dataUrl,
          textProps: undefined,
        };
        commitDoc((prev) => ({
          ...prev,
          layers: prev.layers.map((l) => (l.id === layer!.id ? rasterized : l)),
        }));
        layer = rasterized;
      }
      await ensureLayerRawCanvas(layer, cache);
      setTool('move');
      setWarpGrid(createInitialWarpGrid(layer, rows, cols));
    },
    [cache, commitDoc]
  );

  const applyWarp = useCallback(async () => {
    if (!warpGrid) return;
    const layer = docRef.current.layers.find((l) => l.id === warpGrid.layerId);
    if (!layer) {
      setWarpGrid(null);
      return;
    }
    const raw = await ensureLayerRawCanvas(layer, cache);
    if (!raw) {
      setWarpGrid(null);
      return;
    }
    const baked = bakeWarpedLayerCanvas(raw, warpGrid);
    const dataUrl = baked.canvas.toDataURL('image/png');
    commitDoc((prev) => ({
      ...prev,
      layers: prev.layers.map((l) =>
        l.id === layer.id
          ? {
              ...l,
              dataUrl,
              width: baked.canvas.width,
              height: baked.canvas.height,
              x: baked.docCenterX,
              y: baked.docCenterY,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
              flipX: false,
              flipY: false,
            }
          : l
      ),
    }));
    setWarpGrid(null);
  }, [warpGrid, cache, commitDoc]);

  const cancelWarp = useCallback(() => {
    setWarpGrid(null);
  }, []);

  // Save / Load Project (.lps)
  const handleSaveProject = () => {
    const project: ProjectFile = {
      version: 1,
      app: 'LightShop',
      document: doc,
    };
    const blob = new Blob([JSON.stringify(project)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.name || 'project'}.lps`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleOpenProjectFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ProjectFile;
      if (parsed?.app !== 'LightShop' || !parsed.document) {
        throw new Error('Неверный формат файла .lps');
      }
      historyRef.current = { past: [], future: [] };
      docRef.current = parsed.document;
      setDoc(parsed.document);
      setActiveLayerId(
        parsed.document.layers[parsed.document.layers.length - 1]?.id ?? null
      );
      updateSelection(null, false);
      fitToScreen(parsed.document);
    } catch (err: any) {
      alert(`Не удалось открыть проект: ${err?.message || err}`);
    }
  };

  const handleExport = async (
    format: 'image/png' | 'image/jpeg' | 'image/webp',
    quality: number,
    includeGuides: boolean,
    fileName: string
  ) => {
    try {
      setBusyMessage('Экспортирую в полном разрешении...');
      const blob = await exportDocumentBlob(
        doc,
        cache,
        format,
        quality,
        includeGuides
      );
      const ext =
        format === 'image/png'
          ? 'png'
          : format === 'image/jpeg'
            ? 'jpg'
            : 'webp';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${fileName}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
      setShowExportModal(false);
    } catch (err: any) {
      alert(`Ошибка экспорта: ${err?.message || err}`);
    } finally {
      setBusyMessage(null);
    }
  };

  // Paste from Clipboard (image or internal selection)
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;

      const items = e.clipboardData?.items;
      if (items) {
        const files: File[] = [];
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const f = item.getAsFile();
            if (f) files.push(f);
          }
        }
        if (files.length > 0) {
          e.preventDefault();
          await addImageFilesAsLayers(files);
          return;
        }
      }

      if (internalClipboardRef.current) {
        e.preventDefault();
        const src = internalClipboardRef.current;
        const copy: Layer = {
          ...src,
          id: uid('paste'),
          name: `${src.name} (вставка)`,
          x: src.x + 20,
          y: src.y + 20,
        };
        commitDoc((prev) => ({ ...prev, layers: [...prev.layers, copy] }));
        setActiveLayerId(copy.id);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addImageFilesAsLayers, commitDoc]);

  // Global Hotkeys
  useEffect(() => {
    const onKeyDown = async (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;

      if (warpGrid) {
        if (e.key === 'Enter') {
          e.preventDefault();
          applyWarp();
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          cancelWarp();
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
        e.preventDefault();
        redo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD') {
        e.preventDefault();
        updateSelection(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyI') {
        e.preventDefault();
        updateSelection(
          invertSelectionCanvas(selectionMask, doc.width, doc.height)
        );
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyJ') {
        e.preventDefault();
        if (activeLayerId) handleDuplicateLayer(activeLayerId);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyE') {
        e.preventDefault();
        if (activeLayerId) handleMergeDown(activeLayerId);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC') {
        if (hasSelection && activeLayerId) {
          const layer = doc.layers.find((l) => l.id === activeLayerId);
          if (layer && layer.type === 'raster' && selectionMask) {
            const raw = await ensureLayerRawCanvas(layer, cache);
            if (raw) {
              const extracted = applySelectionMaskToLayerCanvas(
                raw,
                layer,
                selectionMask,
                'keep'
              );
              const trimmed = trimTransparentCanvas(extracted);
              const center = layerLocalToDoc(
                layer,
                layer.width / 2 + trimmed.localCenterOffsetX,
                layer.height / 2 + trimmed.localCenterOffsetY
              );
              internalClipboardRef.current = {
                ...layer,
                x: center.x,
                y: center.y,
                width: trimmed.canvas.width,
                height: trimmed.canvas.height,
                dataUrl: trimmed.canvas.toDataURL('image/png'),
              };
            }
          }
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        fitToScreen();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '1') {
        e.preventDefault();
        setZoom(1);
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (hasSelection) {
          applySelectionAction('erase');
        } else if (activeLayerId) {
          handleDeleteLayer(activeLayerId);
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      switch (e.code) {
        case 'KeyV':
          setTool('move');
          break;
        case 'KeyM':
          setTool('rect-select');
          break;
        case 'KeyL':
          setTool('lasso');
          break;
        case 'KeyQ':
          setTool('selection-brush');
          break;
        case 'KeyW':
          setTool('magic-wand');
          break;
        case 'KeyA':
          setTool('smart-select');
          break;
        case 'KeyB':
          setTool('brush');
          break;
        case 'KeyE':
          setTool('eraser');
          break;
        case 'KeyG':
          setTool('bucket');
          break;
        case 'KeyT':
          setTool('text');
          break;
        case 'KeyI':
          setTool('eyedropper');
          break;
        case 'KeyC':
          setCropRect({ x: 0, y: 0, w: doc.width, h: doc.height });
          setTool('crop');
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    undo,
    redo,
    updateSelection,
    activeLayerId,
    handleDuplicateLayer,
    handleMergeDown,
    handleDeleteLayer,
    hasSelection,
    applySelectionAction,
    doc.layers,
    doc.width,
    doc.height,
    selectionMask,
    cache,
    fitToScreen,
    warpGrid,
    applyWarp,
    cancelWarp,
  ]);

  const activeLayer = doc.layers.find((l) => l.id === activeLayerId) || null;
  const canUndo = historyRef.current.past.length > 0;
  const canRedo = historyRef.current.future.length > 0;

  return (
    <div className="app-shell">
      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files?.length) addImageFilesAsLayers(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={projectInputRef}
        type="file"
        accept=".lps,application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleOpenProjectFile(f);
          e.target.value = '';
        }}
      />

      {/* Top Bar */}
      <header className="top-bar">
        <div className="top-group">
          <div className="brand">
            <div className="brand-badge">L</div>
            <span>LightShop</span>
          </div>
          <div className="doc-pill">
            {doc.name} • {doc.width}×{doc.height} px
          </div>
          <button className="btn" onClick={() => setShowNewModal(true)}>
            <FilePlus2 size={14} />
            Новый
          </button>
          <button
            className="btn btn-primary"
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus size={14} />
            Добавить картинку
          </button>
          <button
            className="btn"
            onClick={() => projectInputRef.current?.click()}
            title="Открыть сохранённый проект (.lps)"
          >
            <FolderOpen size={14} />
            Открыть
          </button>
          <button
            className="btn"
            onClick={handleSaveProject}
            title="Сохранить проект со всеми слоями (.lps)"
          >
            <Save size={14} />
            Сохранить
          </button>
          <button
            className="btn"
            style={{
              background: 'rgba(34, 197, 94, 0.16)',
              borderColor: 'rgba(34, 197, 94, 0.45)',
              color: '#86efac',
            }}
            onClick={() => setShowExportModal(true)}
          >
            <Download size={14} />
            Экспорт PNG/JPG
          </button>
        </div>

        <div className="top-group">
          <button
            className="btn btn-icon"
            disabled={!canUndo}
            onClick={undo}
            title="Отменить (Ctrl+Z)"
          >
            <Undo2 size={15} />
          </button>
          <button
            className="btn btn-icon"
            disabled={!canRedo}
            onClick={redo}
            title="Повторить (Ctrl+Shift+Z)"
          >
            <Redo2 size={15} />
          </button>

          <div className="opt-divider" />

          <button
            className="btn btn-icon"
            onClick={() => setZoom((z) => Math.max(0.05, z / 1.25))}
            title="Уменьшить"
          >
            <ZoomOut size={14} />
          </button>
          <button
            className="btn btn-sm"
            onClick={() => setZoom(1)}
            title="100% масштаб (Ctrl+1)"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            className="btn btn-icon"
            onClick={() => setZoom((z) => Math.min(16, z * 1.25))}
            title="Увеличить"
          >
            <ZoomIn size={14} />
          </button>
          <button
            className="btn btn-sm"
            onClick={() => fitToScreen()}
            title="Вместить холст в экран (Ctrl+0)"
          >
            <Maximize2 size={13} />
            Вместить
          </button>

          <div className="status-pill" title="Локальный Python AI сервер">
            <span className={`status-dot ${aiAvailable ? 'ok' : 'err'}`} />
            {aiAvailable ? 'AI готов' : 'AI оффлайн'}
          </div>
        </div>
      </header>

      {/* Contextual Options Bar */}
      <div className="options-bar">
        {warpGrid ? (
          <>
            <div className="opt-group">
              <span
                className="opt-label"
                style={{ color: '#38bdf8', fontWeight: 700 }}
              >
                Сетка деформации:
              </span>
              <button
                className={`btn btn-sm ${
                  warpGrid.rows === 1 ? 'btn-magic' : ''
                }`}
                onClick={() => startWarp(warpGrid.layerId, 1, 1)}
                title="4 угловые точки — точная перспектива на плоский капот или крыло"
              >
                4 угла (Перспектива)
              </button>
              <button
                className={`btn btn-sm ${
                  warpGrid.rows === 3 ? 'btn-magic' : ''
                }`}
                onClick={() => startWarp(warpGrid.layerId, 3, 3)}
                title="Сетка 3×3 — плавные изгибы под выпуклый капот"
              >
                3×3 (Изгиб)
              </button>
              <button
                className={`btn btn-sm ${
                  warpGrid.rows === 4 ? 'btn-magic' : ''
                }`}
                onClick={() => startWarp(warpGrid.layerId, 4, 4)}
                title="Сетка 4×4 — для сложных рельефных поверхностей"
              >
                4×4 (Детально)
              </button>
            </div>
            <div className="opt-divider" />
            <div className="opt-group">
              <button className="btn btn-sm btn-primary" onClick={applyWarp}>
                <Check size={13} />
                Применить (Enter)
              </button>
              <button
                className="btn btn-sm"
                onClick={() =>
                  startWarp(warpGrid.layerId, warpGrid.rows, warpGrid.cols)
                }
              >
                Сбросить сетку
              </button>
              <button className="btn btn-sm" onClick={cancelWarp}>
                <X size={13} />
                Отмена (Esc)
              </button>
            </div>
            <div className="opt-divider" />
            <span
              style={{
                fontSize: 11,
                color: 'var(--text-muted)',
                whiteSpace: 'nowrap',
              }}
            >
              Тяните точки по изгибам капота • Для теней кузова справа ставьте режим «Умножение»
            </span>
          </>
        ) : (
          <>
            {tool === 'move' && (
              <>
                <div className="opt-group">
                  <span className="opt-label">Слой:</span>
                  <button
                    className="btn btn-sm btn-magic"
                    disabled={!activeLayer || activeLayer.locked}
                    onClick={() =>
                      activeLayer && startWarp(activeLayer.id, 3, 3)
                    }
                    title="Изогнуть наклейку сеткой под капот / крыло или выставить перспективу"
                  >
                    <Grid size={13} />
                    Сетка деформации
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={!activeLayer || activeLayer.locked}
                    onClick={() =>
                      activeLayer &&
                      handleUpdateLayer(
                        activeLayer.id,
                        { flipX: !activeLayer.flipX },
                        true
                      )
                    }
                    title="Отразить слой по горизонтали"
                  >
                    <FlipHorizontal size={13} />
                    Отразить ↔
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={!activeLayer || activeLayer.locked}
                    onClick={() =>
                      activeLayer &&
                      handleUpdateLayer(
                        activeLayer.id,
                        { flipY: !activeLayer.flipY },
                        true
                      )
                    }
                    title="Отразить слой по вертикали"
                  >
                    <FlipVertical size={13} />
                    Отразить ↕
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={!activeLayer}
                    onClick={() =>
                      activeLayer && handleMirrorCopyAcrossCanvas(activeLayer.id)
                    }
                    title="Создать отзеркаленную копию на противоположной стороне холста"
                  >
                    <FlipHorizontal size={13} />
                    Зеркало-копия
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={!activeLayer || activeLayer.locked}
                    onClick={() =>
                      activeLayer &&
                      handleUpdateLayer(
                        activeLayer.id,
                        { x: doc.width / 2, y: doc.height / 2 },
                        true
                      )
                    }
                  >
                    По центру
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={!activeLayer || activeLayer.locked}
                    onClick={() =>
                      activeLayer && handleFitLayerToCanvas(activeLayer.id)
                    }
                  >
                    Вписать
                  </button>
                </div>
              </>
            )}

        {(tool === 'rect-select' ||
          tool === 'lasso' ||
          tool === 'selection-brush' ||
          tool === 'magic-wand' ||
          tool === 'smart-select') && (
          <>
            <div className="opt-group">
              <span className="opt-label">Выделение:</span>
              <button
                className={`btn btn-sm ${
                  selectionMode === 'replace' ? 'btn-primary' : ''
                }`}
                onClick={() => setSelectionMode('replace')}
                title="Создать новое выделение"
              >
                Новое
              </button>
              <button
                className={`btn btn-sm ${
                  selectionMode === 'add' ? 'btn-primary' : ''
                }`}
                onClick={() => setSelectionMode('add')}
                title="Добавить к существующему выделению (или зажать Shift)"
              >
                + Добавить
              </button>
              <button
                className={`btn btn-sm ${
                  selectionMode === 'subtract' ? 'btn-danger' : ''
                }`}
                onClick={() => setSelectionMode('subtract')}
                title="Вычесть из существующего выделения (или зажать Alt)"
              >
                − Вычесть
              </button>
            </div>
            <div className="opt-divider" />
          </>
        )}

        {tool === 'selection-brush' && (
          <div className="opt-group">
            <span className="opt-label">Ручная кисть (без ИИ):</span>
            <input
              type="range"
              style={{ width: 95 }}
              min={4}
              max={200}
              value={selectionBrushSize}
              onChange={(e) => setSelectionBrushSize(Number(e.target.value))}
            />
            <strong>{selectionBrushSize} px</strong>
          </div>
        )}

        {tool === 'magic-wand' && (
          <>
            <div className="opt-group">
              <span className="opt-label">Допуск:</span>
              <input
                type="range"
                style={{ width: 90 }}
                min={0}
                max={150}
                value={wandOpts.tolerance}
                onChange={(e) =>
                  setWandOpts((o) => ({ ...o, tolerance: Number(e.target.value) }))
                }
              />
              <strong>{wandOpts.tolerance}</strong>
            </div>
            <label className="opt-group" style={{ cursor: 'pointer', fontSize: 12 }}>
              <input
                type="checkbox"
                checked={wandOpts.contiguous}
                onChange={(e) =>
                  setWandOpts((o) => ({ ...o, contiguous: e.target.checked }))
                }
              />
              Только соседние
            </label>
            <div className="opt-group">
              <span className="opt-label">Мягкость:</span>
              <input
                type="number"
                className="input input-sm"
                style={{ width: 48 }}
                min={0}
                max={10}
                value={wandOpts.feather}
                onChange={(e) =>
                  setWandOpts((o) => ({
                    ...o,
                    feather: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
              />
            </div>
          </>
        )}

        {tool === 'smart-select' && (
          <>
            <div className="opt-group">
              <span className="opt-label" style={{ color: '#c084fc', fontWeight: 600 }}>
                AI:
              </span>
              <button
                className={`btn btn-sm ${
                  smartOpts.mode === 'click' ? 'btn-magic' : ''
                }`}
                onClick={() => setSmartOpts((o) => ({ ...o, mode: 'click' }))}
              >
                Клик
              </button>
              <button
                className={`btn btn-sm ${
                  smartOpts.mode === 'brush' ? 'btn-magic' : ''
                }`}
                onClick={() => setSmartOpts((o) => ({ ...o, mode: 'brush' }))}
              >
                Кисточка
              </button>
              <button
                className={`btn btn-sm ${
                  smartOpts.mode === 'box' ? 'btn-magic' : ''
                }`}
                onClick={() => setSmartOpts((o) => ({ ...o, mode: 'box' }))}
              >
                Рамка
              </button>
            </div>
            {smartOpts.mode === 'brush' && (
              <>
                <div className="opt-group">
                  <span className="opt-label">Кисть:</span>
                  <input
                    type="range"
                    style={{ width: 75 }}
                    min={5}
                    max={160}
                    value={smartOpts.brushSize}
                    onChange={(e) =>
                      setSmartOpts((o) => ({
                        ...o,
                        brushSize: Number(e.target.value),
                      }))
                    }
                  />
                  <strong>{smartOpts.brushSize}px</strong>
                </div>
                <div className="opt-group">
                  <span
                    className="opt-label"
                    title="Насколько далеко кисть может захватывать похожие оттенки. Меньше = строже внутри границ."
                  >
                    Чувствит.:
                  </span>
                  <input
                    type="range"
                    style={{ width: 75 }}
                    min={8}
                    max={60}
                    value={smartOpts.sensitivity}
                    onChange={(e) =>
                      setSmartOpts((o) => ({
                        ...o,
                        sensitivity: Number(e.target.value),
                      }))
                    }
                  />
                  <strong>{smartOpts.sensitivity}</strong>
                </div>
              </>
            )}
            <div className="opt-divider" />
            <div className="opt-group">
              <span className="opt-label">Модель:</span>
              <select
                className="select input-sm"
                value={smartOpts.model}
                onChange={(e) =>
                  setSmartOpts((o) => ({
                    ...o,
                    model: e.target.value as AiModelId,
                  }))
                }
              >
                <option value="bria-rmbg">BRIA RMBG-2.0 (Топ)</option>
                <option value="birefnet-general-lite">BiRefNet Lite</option>
                <option value="birefnet-general">BiRefNet General</option>
                <option value="isnet-anime">Стикеры / Аниме</option>
                <option value="isnet-general-use">ISNet Стандарт</option>
                <option value="u2netp">Быстрая</option>
              </select>
            </div>
          </>
        )}

        {(tool === 'brush' || tool === 'eraser') && (
          <>
            <div className="opt-group">
              <span className="opt-label">Размер:</span>
              <input
                type="range"
                style={{ width: 90 }}
                min={1}
                max={250}
                value={brushOpts.size}
                onChange={(e) =>
                  setBrushOpts((o) => ({ ...o, size: Number(e.target.value) }))
                }
              />
              <strong>{brushOpts.size} px</strong>
            </div>
            <div className="opt-group">
              <span className="opt-label">Жёсткость:</span>
              <input
                type="range"
                style={{ width: 70 }}
                min={0}
                max={100}
                value={brushOpts.hardness}
                onChange={(e) =>
                  setBrushOpts((o) => ({
                    ...o,
                    hardness: Number(e.target.value),
                  }))
                }
              />
              <strong>{brushOpts.hardness}%</strong>
            </div>
            <div className="opt-group">
              <span className="opt-label">Сила:</span>
              <input
                type="range"
                style={{ width: 70 }}
                min={1}
                max={100}
                value={brushOpts.opacity}
                onChange={(e) =>
                  setBrushOpts((o) => ({
                    ...o,
                    opacity: Number(e.target.value),
                  }))
                }
              />
              <strong>{brushOpts.opacity}%</strong>
            </div>
            {tool === 'brush' && (
              <input
                type="color"
                className="color-swatch-input"
                style={{ width: 26, height: 24 }}
                value={brushOpts.color}
                onChange={(e) =>
                  setBrushOpts((o) => ({ ...o, color: e.target.value }))
                }
              />
            )}
          </>
        )}

        {tool === 'bucket' && (
          <div className="opt-group">
            <span className="opt-label">Заливка цветом:</span>
            <input
              type="color"
              className="color-swatch-input"
              style={{ width: 26, height: 24 }}
              value={brushOpts.color}
              onChange={(e) =>
                setBrushOpts((o) => ({ ...o, color: e.target.value }))
              }
            />
            <span className="opt-label">Допуск:</span>
            <input
              type="range"
              style={{ width: 85 }}
              min={0}
              max={150}
              value={wandOpts.tolerance}
              onChange={(e) =>
                setWandOpts((o) => ({ ...o, tolerance: Number(e.target.value) }))
              }
            />
            <strong>{wandOpts.tolerance}</strong>
          </div>
        )}

        {tool === 'text' && (
          <div className="opt-group">
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Кликните в любое место холста, чтобы поставить текст
            </span>
          </div>
        )}

        {tool === 'eyedropper' && (
          <div className="opt-group">
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Кликните по картинке, чтобы взять цвет в кисть/заливку
            </span>
          </div>
        )}

        {tool === 'crop' && cropRect && (
          <div className="opt-group">
            <span className="opt-label">Обрезка холста:</span>
            <span style={{ fontSize: 12 }}>
              {cropRect.w} × {cropRect.h} px
            </span>
            <button className="btn btn-sm btn-primary" onClick={applyCrop}>
              <Check size={13} />
              Применить
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                setCropRect(null);
                setTool('move');
              }}
            >
              <X size={13} />
              Отмена
            </button>
          </div>
        )}

        {/* Active Selection Actions */}
        {hasSelection && (
          <>
            <div className="opt-divider" />
            <div className="opt-group">
              <span
                className="opt-label"
                style={{ color: '#38bdf8', fontWeight: 600 }}
              >
                Выделение:
              </span>
              <button
                className="btn btn-sm btn-danger"
                disabled={!activeLayer || activeLayer.type !== 'raster'}
                onClick={() => applySelectionAction('erase')}
                title="Удалить выделенную область с активного слоя (Del)"
              >
                <Trash2 size={12} />
                Удалить (Del)
              </button>
              <button
                className="btn btn-sm btn-primary"
                disabled={!activeLayer || activeLayer.type !== 'raster'}
                onClick={() => applySelectionAction('extract-cut')}
                title="Вырезать объект на отдельный новый слой"
              >
                <Scissors size={12} />
                Вырезать в новый слой
              </button>
              <button
                className="btn btn-sm"
                disabled={!activeLayer || activeLayer.type !== 'raster'}
                onClick={() => applySelectionAction('keep')}
                title="Удалить всё КРОМЕ выделенного"
              >
                Оставить только это
              </button>
              <button
                className="btn btn-sm"
                disabled={!activeLayer || activeLayer.type !== 'raster'}
                onClick={() => applySelectionAction('recolor')}
                title="Перекрасить непрозрачные пиксели внутри выделения выбранным цветом"
              >
                Перекрасить
              </button>
              <button
                className="btn btn-sm"
                disabled={!activeLayer || activeLayer.type !== 'raster'}
                onClick={() => applySelectionAction('fill')}
              >
                Залить цветом
              </button>
              <button
                className="btn btn-sm"
                onClick={() =>
                  updateSelection(
                    invertSelectionCanvas(selectionMask, doc.width, doc.height)
                  )
                }
                title="Инвертировать (Ctrl+Shift+I) — рисование и удаление будут работать по всему КРОМЕ выбранного"
              >
                Инвертировать
              </button>
              <button
                className="btn btn-sm"
                onClick={() => updateSelection(null)}
              >
                Снять (Ctrl+D)
              </button>
            </div>
          </>
        )}
          </>
        )}
      </div>

      {/* Workspace Row */}
      <div className="workspace-row">
        {/* Left Toolbar */}
        <nav className="left-toolbar">
          <button
            className={`tool-btn ${tool === 'move' ? 'active' : ''}`}
            onClick={() => setTool('move')}
            title="Перемещение и размер (V)"
          >
            <MousePointer2 size={17} />
          </button>
          <button
            className={`tool-btn ${tool === 'rect-select' ? 'active' : ''}`}
            onClick={() => setTool('rect-select')}
            title="Прямоугольное выделение (M)"
          >
            <SquareDashed size={17} />
          </button>
          <button
            className={`tool-btn ${tool === 'lasso' ? 'active' : ''}`}
            onClick={() => setTool('lasso')}
            title="Лассо (L)"
          >
            <Lasso size={17} />
          </button>
          <button
            className={`tool-btn ${tool === 'selection-brush' ? 'active' : ''}`}
            onClick={() => setTool('selection-brush')}
            title="Кисть выделения — вручную без ИИ (Q)"
          >
            <Highlighter size={17} />
          </button>
          <button
            className={`tool-btn ${tool === 'magic-wand' ? 'active' : ''}`}
            onClick={() => setTool('magic-wand')}
            title="Волшебная палочка по цвету (W)"
          >
            <Wand2 size={17} />
          </button>
          <button
            className={`tool-btn magic ${tool === 'smart-select' ? 'active' : ''}`}
            onClick={() => setTool('smart-select')}
            title="Умное выделение объекта AI (A)"
          >
            <BrainCircuit size={17} />
          </button>

          <div className="tool-sep" />

          <button
            className={`tool-btn ${tool === 'brush' ? 'active' : ''}`}
            onClick={() => setTool('brush')}
            title="Кисть (B)"
          >
            <Brush size={17} />
          </button>
          <button
            className={`tool-btn ${tool === 'eraser' ? 'active' : ''}`}
            onClick={() => setTool('eraser')}
            title="Ластик (E)"
          >
            <Eraser size={17} />
          </button>
          <button
            className={`tool-btn ${tool === 'bucket' ? 'active' : ''}`}
            onClick={() => setTool('bucket')}
            title="Заливка (G)"
          >
            <PaintBucket size={17} />
          </button>
          <button
            className={`tool-btn ${tool === 'text' ? 'active' : ''}`}
            onClick={() => setTool('text')}
            title="Текст (T)"
          >
            <Type size={17} />
          </button>
          <button
            className={`tool-btn ${tool === 'eyedropper' ? 'active' : ''}`}
            onClick={() => setTool('eyedropper')}
            title="Пипетка (I)"
          >
            <Pipette size={17} />
          </button>
          <button
            className={`tool-btn ${tool === 'crop' ? 'active' : ''}`}
            onClick={() => {
              setCropRect({ x: 0, y: 0, w: doc.width, h: doc.height });
              setTool('crop');
            }}
            title="Обрезка холста (C)"
          >
            <Crop size={17} />
          </button>

          <div className="color-swatch-wrap">
            <input
              type="color"
              className="color-swatch-input"
              value={brushOpts.color}
              onChange={(e) =>
                setBrushOpts((o) => ({ ...o, color: e.target.value }))
              }
              title="Основной цвет (кисть / заливка / текст)"
            />
            <span style={{ fontSize: 9, color: 'var(--text-muted)' }}>Цвет</span>
          </div>
        </nav>

        {/* Center Canvas */}
        <div style={{ position: 'relative', flex: 1, display: 'flex', minWidth: 0 }}>
          <CanvasViewport
            doc={doc}
            activeLayerId={activeLayerId}
            tool={tool}
            zoom={zoom}
            panX={panX}
            panY={panY}
            cache={cache}
            selectionMask={selectionMask}
            selectionMode={selectionMode}
            selectionBrushSize={selectionBrushSize}
            brushOpts={brushOpts}
            wandOpts={wandOpts}
            smartOpts={smartOpts}
            cropRect={cropRect}
            warpGrid={warpGrid}
            busyMessage={busyMessage}
            onUpdateWarpGrid={setWarpGrid}
            onSetZoomPan={(z, px, py) => {
              setZoom(z);
              setPanX(px);
              setPanY(py);
            }}
            onSelectLayer={setActiveLayerId}
            onUpdateLayerLive={(id, patch) => handleUpdateLayer(id, patch, false)}
            onCommitLayerTransform={commitLiveSnapshot}
            onCommitBrushStroke={handleCommitBrushStroke}
            onRectSelect={handleRectSelect}
            onLassoSelect={handleLassoSelect}
            onMagicWandClick={handleMagicWandClick}
            onSmartSelectClick={handleSmartSelectClick}
            onSmartSelectBox={handleSmartSelectBox}
            onSmartSelectBrush={handleSmartSelectBrush}
            onManualSelectionBrush={handleManualSelectionBrush}
            onBucketClick={handleBucketClick}
            onEyedropColor={(hex) => {
              setBrushOpts((o) => ({ ...o, color: hex }));
            }}
            onPlaceText={(x, y) => handleAddTextLayer(x, y)}
            onChangeCropRect={setCropRect}
            onDropFiles={(files) => addImageFilesAsLayers(files)}
          />

          {noticeMessage && !busyMessage && (
            <div
              className="busy-toast"
              style={{ borderColor: 'var(--warn)', color: '#fde68a' }}
            >
              <span>{noticeMessage}</span>
            </div>
          )}

          {doc.layers.length === 0 && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'grid',
                placeItems: 'center',
                pointerEvents: 'none',
              }}
            >
              <div
                style={{
                  background: 'rgba(20, 21, 25, 0.88)',
                  border: '1px solid var(--border-strong)',
                  borderRadius: 12,
                  padding: '20px 26px',
                  textAlign: 'center',
                  maxWidth: 420,
                  boxShadow: '0 12px 36px rgba(0,0,0,0.45)',
                }}
              >
                <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>
                  Холст пуст — бросай картинку сюда
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                  Перетащи фото/развёртку/стикеры прямо в окно, вставь из буфера
                  (<b>Ctrl+V</b>) или нажми <b>«Добавить картинку»</b> сверху.
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Sidebar */}
        <RightPanel
          layers={doc.layers}
          activeLayerId={activeLayerId}
          docWidth={doc.width}
          docHeight={doc.height}
          aiAvailable={aiAvailable}
          aiBusy={Boolean(busyMessage)}
          aiModel={aiModel}
          onChangeAiModel={setAiModel}
          onSelectLayer={setActiveLayerId}
          onUpdateLayer={handleUpdateLayer}
          onUpdateAdjustments={handleUpdateAdjustments}
          onCommitHistorySnapshot={commitLiveSnapshot}
          onAiRemoveBg={handleAiRemoveBg}
          onRemoveColorKey={handleRemoveColorKey}
          onBakeAdjustments={handleBakeAdjustments}
          onMirrorCopyAcrossCanvas={handleMirrorCopyAcrossCanvas}
          onFitLayerToCanvas={handleFitLayerToCanvas}
          onStartWarp={(id) => startWarp(id, 3, 3)}
          onAddEmptyLayer={handleAddEmptyLayer}
          onAddTextLayer={() => handleAddTextLayer()}
          onDuplicateLayer={handleDuplicateLayer}
          onMergeDown={handleMergeDown}
          onDeleteLayer={handleDeleteLayer}
          onMoveLayerOrder={handleMoveLayerOrder}
          onRasterizeTextLayer={handleRasterizeTextLayer}
        />
      </div>

      {/* Modals */}
      {showNewModal && (
        <NewDocModal
          onClose={() => setShowNewModal(false)}
          onCreate={(w, h, bg, name) => {
            const nextDoc: DocumentState = {
              name,
              width: w,
              height: h,
              backgroundColor: bg,
              layers: [],
            };
            historyRef.current = { past: [], future: [] };
            docRef.current = nextDoc;
            setDoc(nextDoc);
            setActiveLayerId(null);
            updateSelection(null, false);
            setShowNewModal(false);
            fitToScreen(nextDoc);
          }}
        />
      )}

      {showExportModal && (
        <ExportModal
          docName={doc.name}
          docWidth={doc.width}
          docHeight={doc.height}
          hasOverlayGuides={doc.layers.some((l) => l.isOverlayGuide)}
          onClose={() => setShowExportModal(false)}
          onExport={handleExport}
        />
      )}
    </div>
  );
}

export default App;

