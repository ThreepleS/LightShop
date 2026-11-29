import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal,
  FlipVertical,
  Grid,
  Layers,
  Lock,
  Merge,
  Paintbrush,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Type,
  Unlock,
  Wand2,
} from 'lucide-react';
import { AiModelId, BlendMode, Layer, LayerAdjustments } from '../types';
import { defaultAdjustments } from '../engine/pixelOps';

interface RightPanelProps {
  layers: Layer[];
  activeLayerId: string | null;
  docWidth: number;
  docHeight: number;
  aiAvailable: boolean;
  aiBusy: boolean;
  aiModel: AiModelId;
  onChangeAiModel: (m: AiModelId) => void;
  onSelectLayer: (id: string) => void;
  onUpdateLayer: (
    id: string,
    patch: Partial<Layer>,
    commitHistory?: boolean
  ) => void;
  onUpdateAdjustments: (
    id: string,
    patch: Partial<LayerAdjustments>,
    commitHistory?: boolean
  ) => void;
  onCommitHistorySnapshot: () => void;
  onAiRemoveBg: (
    erodePx: number,
    featherPx: number,
    alphaMatting: boolean
  ) => void;
  onRemoveColorKey: (hex: string, tolerance: number) => void;
  onBakeAdjustments: (id: string) => void;
  onMirrorCopyAcrossCanvas: (id: string) => void;
  onFitLayerToCanvas: (id: string) => void;
  onStartWarp: (id: string) => void;
  onAddEmptyLayer: () => void;
  onAddTextLayer: () => void;
  onDuplicateLayer: (id: string) => void;
  onMergeDown: (id: string) => void;
  onDeleteLayer: (id: string) => void;
  onMoveLayerOrder: (id: string, dir: 'up' | 'down') => void;
  onRasterizeTextLayer: (id: string) => void;
}

const BLEND_MODES: { value: BlendMode; label: string }[] = [
  { value: 'source-over', label: 'Обычный' },
  { value: 'multiply', label: 'Умножение (Multiply)' },
  { value: 'screen', label: 'Экран (Screen)' },
  { value: 'overlay', label: 'Перекрытие (Overlay)' },
  { value: 'darken', label: 'Затемнение (Darken)' },
  { value: 'lighten', label: 'Осветление (Lighten)' },
  { value: 'soft-light', label: 'Мягкий свет' },
  { value: 'color', label: 'Цветность (Color)' },
  { value: 'difference', label: 'Разница' },
];

export const RightPanel: React.FC<RightPanelProps> = ({
  layers,
  activeLayerId,
  docWidth,
  docHeight,
  aiAvailable,
  aiBusy,
  aiModel,
  onChangeAiModel,
  onSelectLayer,
  onUpdateLayer,
  onUpdateAdjustments,
  onCommitHistorySnapshot,
  onAiRemoveBg,
  onRemoveColorKey,
  onBakeAdjustments,
  onMirrorCopyAcrossCanvas,
  onFitLayerToCanvas,
  onStartWarp,
  onAddEmptyLayer,
  onAddTextLayer,
  onDuplicateLayer,
  onMergeDown,
  onDeleteLayer,
  onMoveLayerOrder,
  onRasterizeTextLayer,
}) => {
  const [tab, setTab] = useState<'magic' | 'transform'>('magic');
  const [erodePx, setErodePx] = useState(0);
  const [featherPx, setFeatherPx] = useState(0);
  const [alphaMatting, setAlphaMatting] = useState(false);
  const [colorKeyHex, setColorKeyHex] = useState('#ffffff');
  const [colorKeyTol, setColorKeyTol] = useState(28);
  const [lockAspect, setLockAspect] = useState(true);
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [editingNameVal, setEditingNameVal] = useState('');

  const activeLayer = layers.find((l) => l.id === activeLayerId) || null;
  const activeIdx = activeLayer
    ? layers.findIndex((l) => l.id === activeLayer.id)
    : -1;

  const displayLayers = [...layers].reverse();

  const handleSizeInput = (axis: 'w' | 'h', pxValue: number) => {
    if (!activeLayer || !Number.isFinite(pxValue) || pxValue < 1) return;
    if (axis === 'w') {
      const newScaleX = pxValue / Math.max(1, activeLayer.width);
      const patch: Partial<Layer> = { scaleX: newScaleX };
      if (lockAspect) {
        const ratio = activeLayer.scaleY / Math.max(0.0001, activeLayer.scaleX);
        patch.scaleY = newScaleX * ratio;
      }
      onUpdateLayer(activeLayer.id, patch, true);
    } else {
      const newScaleY = pxValue / Math.max(1, activeLayer.height);
      const patch: Partial<Layer> = { scaleY: newScaleY };
      if (lockAspect) {
        const ratio = activeLayer.scaleX / Math.max(0.0001, activeLayer.scaleY);
        patch.scaleX = newScaleY * ratio;
      }
      onUpdateLayer(activeLayer.id, patch, true);
    }
  };

  return (
    <aside className="right-sidebar">
      <div className="panel-tabs">
        <button
          className={`panel-tab ${tab === 'magic' ? 'active' : ''}`}
          onClick={() => setTab('magic')}
        >
          <Sparkles size={13} />
          Магия и цвет
        </button>
        <button
          className={`panel-tab ${tab === 'transform' ? 'active' : ''}`}
          onClick={() => setTab('transform')}
        >
          <FlipHorizontal size={13} />
          Позиция и текст
        </button>
      </div>

      <div className="sidebar-scroll">
        {!activeLayer ? (
          <div className="section-card" style={{ color: 'var(--text-muted)' }}>
            Выберите или добавьте слой, чтобы редактировать его.
          </div>
        ) : tab === 'magic' ? (
          <>
            {/* AI Background Removal */}
            {activeLayer.type === 'raster' && (
              <div className="section-card">
                <div className="section-title">
                  <span>Умное удаление фона (AI)</span>
                  <Wand2 size={13} />
                </div>

                <div className="field">
                  <label>Модель нейросети</label>
                  <select
                    className="select"
                    value={aiModel}
                    onChange={(e) => onChangeAiModel(e.target.value as AiModelId)}
                  >
                    <option value="bria-rmbg">
                      BRIA RMBG-2.0 (Топ качество — авто, фото, объекты)
                    </option>
                    <option value="birefnet-general">
                      BiRefNet General (Очень чёткие края)
                    </option>
                    <option value="birefnet-general-lite">
                      BiRefNet Lite (Быстрая + точная)
                    </option>
                    <option value="birefnet-massive">
                      BiRefNet Massive (Сложные сцены и детали)
                    </option>
                    <option value="birefnet-portrait">
                      BiRefNet Portrait (Люди, волосы)
                    </option>
                    <option value="isnet-anime">
                      ISNet Anime (Аниме, стикеры, арты)
                    </option>
                    <option value="isnet-general-use">
                      ISNet General (Старая универсальная)
                    </option>
                    <option value="u2netp">U2Net-P (Ультра-быстрая, черновая)</option>
                  </select>
                </div>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={alphaMatting}
                    onChange={(e) => setAlphaMatting(e.target.checked)}
                  />
                  Тонкая доводка краёв (Alpha Matting)
                </label>

                <div className="grid-2">
                  <div className="slider-row">
                    <div className="slider-header">
                      <span>Сжать край</span>
                      <strong>{erodePx} px</strong>
                    </div>
                    <input
                      type="range"
                      className="range"
                      min={0}
                      max={5}
                      value={erodePx}
                      onChange={(e) => setErodePx(Number(e.target.value))}
                    />
                  </div>
                  <div className="slider-row">
                    <div className="slider-header">
                      <span>Мягкость</span>
                      <strong>{featherPx} px</strong>
                    </div>
                    <input
                      type="range"
                      className="range"
                      min={0}
                      max={5}
                      value={featherPx}
                      onChange={(e) => setFeatherPx(Number(e.target.value))}
                    />
                  </div>
                </div>

                <button
                  className="btn btn-magic"
                  disabled={!aiAvailable || aiBusy || activeLayer.locked}
                  onClick={() => onAiRemoveBg(erodePx, featherPx, alphaMatting)}
                >
                  <Sparkles size={14} />
                  {aiBusy ? 'Обработка...' : 'Убрать фон в 1 клик'}
                </button>
                {!aiAvailable && (
                  <span style={{ fontSize: 11, color: 'var(--warn)' }}>
                    AI-сервер не отвечает. Запустите start.bat или backend.
                  </span>
                )}
              </div>
            )}

            {/* Color Key Removal */}
            {activeLayer.type === 'raster' && (
              <div className="section-card">
                <div className="section-title">
                  <span>Удалить однотонный фон</span>
                  <Eraser size={13} />
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="color"
                    className="color-swatch-input"
                    value={colorKeyHex}
                    onChange={(e) => setColorKeyHex(e.target.value)}
                    title="Цвет фона для удаления"
                  />
                  <div className="slider-row" style={{ flex: 1 }}>
                    <div className="slider-header">
                      <span>Допуск</span>
                      <strong>{colorKeyTol}</strong>
                    </div>
                    <input
                      type="range"
                      className="range"
                      min={2}
                      max={120}
                      value={colorKeyTol}
                      onChange={(e) => setColorKeyTol(Number(e.target.value))}
                    />
                  </div>
                </div>
                <div className="grid-2">
                  <button
                    className="btn btn-sm"
                    onClick={() => setColorKeyHex('#ffffff')}
                  >
                    Белый фон
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => setColorKeyHex('#000000')}
                  >
                    Чёрный фон
                  </button>
                </div>
                <button
                  className="btn"
                  disabled={activeLayer.locked}
                  onClick={() => onRemoveColorKey(colorKeyHex, colorKeyTol)}
                >
                  Удалить выбранный цвет
                </button>
              </div>
            )}

            {/* Color Overlay / Recolor */}
            <div className="section-card">
              <div className="section-title">
                <span>Перекраска и цвет</span>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    onUpdateAdjustments(activeLayer.id, defaultAdjustments(), true)
                  }
                  title="Сбросить коррекцию"
                >
                  <RotateCcw size={11} />
                  Сброс
                </button>
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={activeLayer.adjustments.colorOverlayEnabled}
                    onChange={(e) =>
                      onUpdateAdjustments(
                        activeLayer.id,
                        { colorOverlayEnabled: e.target.checked },
                        true
                      )
                    }
                  />
                  Залить одним цветом
                </label>
                <input
                  type="color"
                  className="color-swatch-input"
                  style={{ width: 26, height: 24 }}
                  value={activeLayer.adjustments.colorOverlayColor}
                  onChange={(e) =>
                    onUpdateAdjustments(activeLayer.id, {
                      colorOverlayEnabled: true,
                      colorOverlayColor: e.target.value,
                    })
                  }
                  onBlur={onCommitHistorySnapshot}
                />
              </div>

              {activeLayer.adjustments.colorOverlayEnabled && (
                <div className="slider-row">
                  <div className="slider-header">
                    <span>Сила заливки</span>
                    <strong>
                      {Math.round(activeLayer.adjustments.colorOverlayOpacity * 100)}%
                    </strong>
                  </div>
                  <input
                    type="range"
                    className="range"
                    min={0}
                    max={100}
                    value={Math.round(activeLayer.adjustments.colorOverlayOpacity * 100)}
                    onChange={(e) =>
                      onUpdateAdjustments(activeLayer.id, {
                        colorOverlayOpacity: Number(e.target.value) / 100,
                      })
                    }
                    onPointerUp={onCommitHistorySnapshot}
                  />
                </div>
              )}

              <div className="slider-row">
                <div className="slider-header">
                  <span>Оттенок (Hue)</span>
                  <strong>{activeLayer.adjustments.hue}°</strong>
                </div>
                <input
                  type="range"
                  className="range"
                  min={-180}
                  max={180}
                  value={activeLayer.adjustments.hue}
                  onChange={(e) =>
                    onUpdateAdjustments(activeLayer.id, {
                      hue: Number(e.target.value),
                    })
                  }
                  onPointerUp={onCommitHistorySnapshot}
                />
              </div>

              <div className="slider-row">
                <div className="slider-header">
                  <span>Насыщенность</span>
                  <strong>{activeLayer.adjustments.saturation}%</strong>
                </div>
                <input
                  type="range"
                  className="range"
                  min={0}
                  max={200}
                  value={activeLayer.adjustments.saturation}
                  onChange={(e) =>
                    onUpdateAdjustments(activeLayer.id, {
                      saturation: Number(e.target.value),
                    })
                  }
                  onPointerUp={onCommitHistorySnapshot}
                />
              </div>

              <div className="slider-row">
                <div className="slider-header">
                  <span>Яркость</span>
                  <strong>{activeLayer.adjustments.brightness}%</strong>
                </div>
                <input
                  type="range"
                  className="range"
                  min={0}
                  max={200}
                  value={activeLayer.adjustments.brightness}
                  onChange={(e) =>
                    onUpdateAdjustments(activeLayer.id, {
                      brightness: Number(e.target.value),
                    })
                  }
                  onPointerUp={onCommitHistorySnapshot}
                />
              </div>

              <div className="slider-row">
                <div className="slider-header">
                  <span>Контраст</span>
                  <strong>{activeLayer.adjustments.contrast}%</strong>
                </div>
                <input
                  type="range"
                  className="range"
                  min={0}
                  max={200}
                  value={activeLayer.adjustments.contrast}
                  onChange={(e) =>
                    onUpdateAdjustments(activeLayer.id, {
                      contrast: Number(e.target.value),
                    })
                  }
                  onPointerUp={onCommitHistorySnapshot}
                />
              </div>

              <div className="grid-2">
                <button
                  className={`btn btn-sm ${
                    activeLayer.adjustments.invert ? 'btn-primary' : ''
                  }`}
                  onClick={() =>
                    onUpdateAdjustments(
                      activeLayer.id,
                      { invert: !activeLayer.adjustments.invert },
                      true
                    )
                  }
                >
                  Инверсия
                </button>
                <button
                  className={`btn btn-sm ${
                    activeLayer.adjustments.grayscale ? 'btn-primary' : ''
                  }`}
                  onClick={() =>
                    onUpdateAdjustments(
                      activeLayer.id,
                      { grayscale: !activeLayer.adjustments.grayscale },
                      true
                    )
                  }
                >
                  Ч/Б
                </button>
              </div>

              {/* Sticker Outline */}
              <div
                style={{
                  borderTop: '1px solid var(--border)',
                  paddingTop: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={activeLayer.adjustments.outlineEnabled}
                      onChange={(e) =>
                        onUpdateAdjustments(
                          activeLayer.id,
                          { outlineEnabled: e.target.checked },
                          true
                        )
                      }
                    />
                    Обводка стикера
                  </label>
                  <input
                    type="color"
                    className="color-swatch-input"
                    style={{ width: 26, height: 24 }}
                    value={activeLayer.adjustments.outlineColor}
                    onChange={(e) =>
                      onUpdateAdjustments(activeLayer.id, {
                        outlineEnabled: true,
                        outlineColor: e.target.value,
                      })
                    }
                    onBlur={onCommitHistorySnapshot}
                  />
                </div>
                {activeLayer.adjustments.outlineEnabled && (
                  <div className="slider-row">
                    <div className="slider-header">
                      <span>Толщина обводки</span>
                      <strong>{activeLayer.adjustments.outlineWidth} px</strong>
                    </div>
                    <input
                      type="range"
                      className="range"
                      min={1}
                      max={30}
                      value={activeLayer.adjustments.outlineWidth}
                      onChange={(e) =>
                        onUpdateAdjustments(activeLayer.id, {
                          outlineWidth: Number(e.target.value),
                        })
                      }
                      onPointerUp={onCommitHistorySnapshot}
                    />
                  </div>
                )}
              </div>

              {activeLayer.type === 'raster' && (
                <button
                  className="btn btn-sm"
                  onClick={() => onBakeAdjustments(activeLayer.id)}
                  title="Зафиксировать перекраску и эффекты прямо в пикселях слоя"
                >
                  <Paintbrush size={12} />
                  Применить эффекты в пиксели
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            {/* Transform Controls */}
            <div className="section-card">
              <div className="section-title">
                <span>Положение и размер</span>
                <label
                  style={{
                    fontSize: 11,
                    textTransform: 'none',
                    fontWeight: 500,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={lockAspect}
                    onChange={(e) => setLockAspect(e.target.checked)}
                  />
                  Пропорции
                </label>
              </div>

              <div className="grid-2">
                <div className="field">
                  <label>Позиция X</label>
                  <input
                    type="number"
                    className="input input-sm"
                    value={Math.round(activeLayer.x)}
                    onChange={(e) =>
                      onUpdateLayer(
                        activeLayer.id,
                        { x: Number(e.target.value) || 0 },
                        true
                      )
                    }
                  />
                </div>
                <div className="field">
                  <label>Позиция Y</label>
                  <input
                    type="number"
                    className="input input-sm"
                    value={Math.round(activeLayer.y)}
                    onChange={(e) =>
                      onUpdateLayer(
                        activeLayer.id,
                        { y: Number(e.target.value) || 0 },
                        true
                      )
                    }
                  />
                </div>
                <div className="field">
                  <label>Ширина (px)</label>
                  <input
                    type="number"
                    className="input input-sm"
                    value={Math.round(activeLayer.width * activeLayer.scaleX)}
                    onChange={(e) => handleSizeInput('w', Number(e.target.value))}
                  />
                </div>
                <div className="field">
                  <label>Высота (px)</label>
                  <input
                    type="number"
                    className="input input-sm"
                    value={Math.round(activeLayer.height * activeLayer.scaleY)}
                    onChange={(e) => handleSizeInput('h', Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="slider-row">
                <div className="slider-header">
                  <span>Поворот</span>
                  <strong>{Math.round(activeLayer.rotation)}°</strong>
                </div>
                <input
                  type="range"
                  className="range"
                  min={-180}
                  max={180}
                  value={Math.round(activeLayer.rotation)}
                  onChange={(e) =>
                    onUpdateLayer(activeLayer.id, {
                      rotation: Number(e.target.value),
                    })
                  }
                  onPointerUp={onCommitHistorySnapshot}
                />
              </div>

              <div className="grid-2">
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    onUpdateLayer(
                      activeLayer.id,
                      { flipX: !activeLayer.flipX },
                      true
                    )
                  }
                >
                  <FlipHorizontal size={13} />
                  Отразить X
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    onUpdateLayer(
                      activeLayer.id,
                      { flipY: !activeLayer.flipY },
                      true
                    )
                  }
                >
                  <FlipVertical size={13} />
                  Отразить Y
                </button>
              </div>

              <button
                className="btn btn-sm btn-magic"
                disabled={activeLayer.locked}
                onClick={() => onStartWarp(activeLayer.id)}
                title="Деформировать наклейку сеткой под изгибы капота или в перспективе"
              >
                <Grid size={13} />
                Сетка деформации (Изгиб / Перспектива)
              </button>

              <button
                className="btn btn-sm btn-primary"
                onClick={() => onMirrorCopyAcrossCanvas(activeLayer.id)}
                title="Создать отзеркаленную копию симметрично относительно центра холста"
              >
                <FlipHorizontal size={13} />
                Отзеркалить копию на другой край
              </button>

              <div className="grid-2">
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    onUpdateLayer(
                      activeLayer.id,
                      { x: docWidth / 2, y: docHeight / 2 },
                      true
                    )
                  }
                >
                  По центру холста
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => onFitLayerToCanvas(activeLayer.id)}
                >
                  Вписать в холст
                </button>
              </div>
            </div>

            {/* Text Properties */}
            {activeLayer.type === 'text' && activeLayer.textProps && (
              <div className="section-card">
                <div className="section-title">
                  <span>Настройки текста</span>
                  <Type size={13} />
                </div>

                <textarea
                  className="input"
                  style={{ height: 64, padding: 6, resize: 'vertical' }}
                  value={activeLayer.textProps.text}
                  onChange={(e) =>
                    onUpdateLayer(
                      activeLayer.id,
                      {
                        textProps: {
                          ...activeLayer.textProps!,
                          text: e.target.value,
                        },
                      },
                      false
                    )
                  }
                  onBlur={onCommitHistorySnapshot}
                />

                <div className="grid-2">
                  <div className="field">
                    <label>Шрифт</label>
                    <select
                      className="select input-sm"
                      value={activeLayer.textProps.fontFamily}
                      onChange={(e) =>
                        onUpdateLayer(
                          activeLayer.id,
                          {
                            textProps: {
                              ...activeLayer.textProps!,
                              fontFamily: e.target.value,
                            },
                          },
                          true
                        )
                      }
                    >
                      <option value="Inter, Segoe UI, sans-serif">Современный Sans</option>
                      <option value="Impact, Arial Black, sans-serif">Impact (Жирный)</option>
                      <option value="Georgia, serif">Georgia (Классика)</option>
                      <option value="Consolas, monospace">Моноширинный</option>
                      <option value="Comic Sans MS, cursive">Комикс</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Размер (px)</label>
                    <input
                      type="number"
                      className="input input-sm"
                      min={8}
                      max={600}
                      value={activeLayer.textProps.fontSize}
                      onChange={(e) =>
                        onUpdateLayer(
                          activeLayer.id,
                          {
                            textProps: {
                              ...activeLayer.textProps!,
                              fontSize: Math.max(8, Number(e.target.value) || 12),
                            },
                          },
                          true
                        )
                      }
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <button
                    className={`btn btn-sm ${
                      activeLayer.textProps.fontWeight === 'bold' ? 'btn-primary' : ''
                    }`}
                    onClick={() =>
                      onUpdateLayer(
                        activeLayer.id,
                        {
                          textProps: {
                            ...activeLayer.textProps!,
                            fontWeight:
                              activeLayer.textProps!.fontWeight === 'bold'
                                ? 'normal'
                                : 'bold',
                          },
                        },
                        true
                      )
                    }
                  >
                    <strong>B</strong>
                  </button>
                  <button
                    className={`btn btn-sm ${
                      activeLayer.textProps.fontStyle === 'italic' ? 'btn-primary' : ''
                    }`}
                    onClick={() =>
                      onUpdateLayer(
                        activeLayer.id,
                        {
                          textProps: {
                            ...activeLayer.textProps!,
                            fontStyle:
                              activeLayer.textProps!.fontStyle === 'italic'
                                ? 'normal'
                                : 'italic',
                          },
                        },
                        true
                      )
                    }
                  >
                    <em>I</em>
                  </button>
                  <input
                    type="color"
                    className="color-swatch-input"
                    style={{ width: 26, height: 24 }}
                    value={activeLayer.textProps.color}
                    title="Цвет текста"
                    onChange={(e) =>
                      onUpdateLayer(activeLayer.id, {
                        textProps: {
                          ...activeLayer.textProps!,
                          color: e.target.value,
                        },
                      })
                    }
                    onBlur={onCommitHistorySnapshot}
                  />
                  <input
                    type="color"
                    className="color-swatch-input"
                    style={{ width: 26, height: 24 }}
                    value={activeLayer.textProps.strokeColor}
                    title="Цвет контура"
                    onChange={(e) =>
                      onUpdateLayer(activeLayer.id, {
                        textProps: {
                          ...activeLayer.textProps!,
                          strokeColor: e.target.value,
                        },
                      })
                    }
                    onBlur={onCommitHistorySnapshot}
                  />
                  <input
                    type="number"
                    className="input input-sm"
                    style={{ width: 52 }}
                    min={0}
                    max={40}
                    title="Толщина контура (px)"
                    value={activeLayer.textProps.strokeWidth}
                    onChange={(e) =>
                      onUpdateLayer(
                        activeLayer.id,
                        {
                          textProps: {
                            ...activeLayer.textProps!,
                            strokeWidth: Math.max(0, Number(e.target.value) || 0),
                          },
                        },
                        true
                      )
                    }
                  />
                </div>

                <button
                  className="btn btn-sm"
                  onClick={() => onRasterizeTextLayer(activeLayer.id)}
                >
                  Растрировать в обычный слой
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Layers Panel */}
      <div className="layers-section">
        <div className="layers-header">
          <span
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontWeight: 700,
              fontSize: 12,
            }}
          >
            <Layers size={14} />
            Слои ({layers.length})
          </span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className="btn btn-icon"
              title="Новый пустой слой"
              onClick={onAddEmptyLayer}
            >
              <Plus size={14} />
            </button>
            <button
              className="btn btn-icon"
              title="Добавить текстовый слой"
              onClick={onAddTextLayer}
            >
              <Type size={13} />
            </button>
            <button
              className="btn btn-icon"
              title="Дублировать слой (Ctrl+J)"
              disabled={!activeLayer}
              onClick={() => activeLayer && onDuplicateLayer(activeLayer.id)}
            >
              <Copy size={13} />
            </button>
            <button
              className="btn btn-icon"
              title="Объединить с нижним слоем (Ctrl+E)"
              disabled={!activeLayer || activeIdx <= 0}
              onClick={() => activeLayer && onMergeDown(activeLayer.id)}
            >
              <Merge size={13} />
            </button>
            <button
              className="btn btn-icon btn-danger"
              title="Удалить слой"
              disabled={!activeLayer}
              onClick={() => activeLayer && onDeleteLayer(activeLayer.id)}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>

        {activeLayer && (
          <div className="layers-blend-row">
            <select
              className="select input-sm"
              style={{ flex: 1 }}
              value={activeLayer.blendMode}
              onChange={(e) =>
                onUpdateLayer(
                  activeLayer.id,
                  { blendMode: e.target.value as BlendMode },
                  true
                )
              }
              title="Режим наложения"
            >
              {BLEND_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                width: 112,
              }}
              title="Непрозрачность слоя"
            >
              <input
                type="range"
                className="range"
                min={0}
                max={100}
                value={Math.round(activeLayer.opacity * 100)}
                onChange={(e) =>
                  onUpdateLayer(activeLayer.id, {
                    opacity: Number(e.target.value) / 100,
                  })
                }
                onPointerUp={onCommitHistorySnapshot}
              />
              <span style={{ fontSize: 11, width: 32, textAlign: 'right' }}>
                {Math.round(activeLayer.opacity * 100)}%
              </span>
            </div>
          </div>
        )}

        <div className="layers-list">
          {displayLayers.map((layer) => {
            const isSelected = layer.id === activeLayerId;
            return (
              <div
                key={layer.id}
                className={`layer-item ${isSelected ? 'active' : ''}`}
                onClick={() => onSelectLayer(layer.id)}
              >
                <div className="layer-thumb">
                  {layer.type === 'text' ? (
                    <Type size={16} color="var(--accent)" />
                  ) : layer.dataUrl ? (
                    <img src={layer.dataUrl} alt="" />
                  ) : null}
                </div>

                <div className="layer-meta">
                  {editingNameId === layer.id ? (
                    <input
                      className="input input-sm"
                      autoFocus
                      value={editingNameVal}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setEditingNameVal(e.target.value)}
                      onBlur={() => {
                        if (editingNameVal.trim()) {
                          onUpdateLayer(
                            layer.id,
                            { name: editingNameVal.trim() },
                            true
                          );
                        }
                        setEditingNameId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          (e.target as HTMLInputElement).blur();
                        } else if (e.key === 'Escape') {
                          setEditingNameId(null);
                        }
                      }}
                    />
                  ) : (
                    <span
                      className="layer-name"
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setEditingNameId(layer.id);
                        setEditingNameVal(layer.name);
                      }}
                      title="Двойной клик — переименовать"
                    >
                      {layer.name}
                    </span>
                  )}
                  <span className="layer-sub">
                    {Math.round(layer.width * layer.scaleX)}×
                    {Math.round(layer.height * layer.scaleY)}
                    {layer.isOverlayGuide ? ' • Сетка поверх' : ''}
                  </span>
                </div>

                <div
                  className="layer-actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    className="icon-toggle"
                    title="Выше"
                    onClick={() => onMoveLayerOrder(layer.id, 'up')}
                  >
                    <ArrowUp size={12} />
                  </button>
                  <button
                    className="icon-toggle"
                    title="Ниже"
                    onClick={() => onMoveLayerOrder(layer.id, 'down')}
                  >
                    <ArrowDown size={12} />
                  </button>
                  <button
                    className={`icon-toggle ${layer.isOverlayGuide ? 'warn' : ''}`}
                    title="Сетка / Шаблон поверх всех слоёв (удобно для развёртки, скрывается при экспорте)"
                    onClick={() =>
                      onUpdateLayer(
                        layer.id,
                        { isOverlayGuide: !layer.isOverlayGuide },
                        true
                      )
                    }
                  >
                    <Grid size={13} />
                  </button>
                  <button
                    className={`icon-toggle ${layer.locked ? 'warn' : ''}`}
                    title={layer.locked ? 'Разблокировать' : 'Закрепить слой'}
                    onClick={() =>
                      onUpdateLayer(layer.id, { locked: !layer.locked }, true)
                    }
                  >
                    {layer.locked ? <Lock size={13} /> : <Unlock size={13} />}
                  </button>
                  <button
                    className={`icon-toggle ${layer.visible ? 'on' : ''}`}
                    title={layer.visible ? 'Скрыть' : 'Показать'}
                    onClick={() =>
                      onUpdateLayer(layer.id, { visible: !layer.visible }, true)
                    }
                  >
                    {layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
};

