import React, { useState } from 'react';
import { X } from 'lucide-react';

interface NewDocModalProps {
  onClose: () => void;
  onCreate: (width: number, height: number, bg: string, name: string) => void;
}

const PRESETS = [
  { label: 'Full HD', w: 1920, h: 1080, bg: 'transparent' },
  { label: '2K Развёртка (квадрат)', w: 2048, h: 2048, bg: 'transparent' },
  { label: '4K Развёртка (квадрат)', w: 4096, h: 4096, bg: 'transparent' },
  { label: '1080×1080 Пост', w: 1080, h: 1080, bg: 'transparent' },
  { label: '1280×720 Превью', w: 1280, h: 720, bg: '#18181b' },
  { label: '1080×1920 Сторис', w: 1080, h: 1920, bg: 'transparent' },
];

export const NewDocModal: React.FC<NewDocModalProps> = ({ onClose, onCreate }) => {
  const [name, setName] = useState('Новый проект');
  const [width, setWidth] = useState(2048);
  const [height, setHeight] = useState(2048);
  const [bgMode, setBgMode] = useState<'transparent' | 'white' | 'black' | 'custom'>(
    'transparent'
  );
  const [customColor, setCustomColor] = useState('#1e293b');

  const resolvedBg =
    bgMode === 'transparent'
      ? 'transparent'
      : bgMode === 'white'
        ? '#ffffff'
        : bgMode === 'black'
          ? '#000000'
          : customColor;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>Создать новый холст</span>
          <button className="btn btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          <div className="field">
            <label>Название проекта</label>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Быстрые пресеты</label>
            <div className="preset-grid">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  className="preset-btn"
                  onClick={() => {
                    setWidth(p.w);
                    setHeight(p.h);
                    if (p.bg === 'transparent') setBgMode('transparent');
                    else {
                      setBgMode('custom');
                      setCustomColor(p.bg);
                    }
                  }}
                >
                  <strong>{p.label}</strong>
                  <span>
                    {p.w} × {p.h} px
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>Ширина (px)</label>
              <input
                type="number"
                className="input"
                min={16}
                max={8192}
                value={width}
                onChange={(e) => setWidth(Math.max(16, Number(e.target.value) || 16))}
              />
            </div>
            <div className="field">
              <label>Высота (px)</label>
              <input
                type="number"
                className="input"
                min={16}
                max={8192}
                value={height}
                onChange={(e) => setHeight(Math.max(16, Number(e.target.value) || 16))}
              />
            </div>
          </div>

          <div className="field">
            <label>Фон холста</label>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <select
                className="select"
                style={{ flex: 1 }}
                value={bgMode}
                onChange={(e) => setBgMode(e.target.value as any)}
              >
                <option value="transparent">Прозрачный</option>
                <option value="white">Белый</option>
                <option value="black">Чёрный</option>
                <option value="custom">Свой цвет</option>
              </select>
              {bgMode === 'custom' && (
                <input
                  type="color"
                  className="color-swatch-input"
                  value={customColor}
                  onChange={(e) => setCustomColor(e.target.value)}
                />
              )}
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn btn-primary"
            onClick={() =>
              onCreate(
                Math.min(8192, Math.max(16, width)),
                Math.min(8192, Math.max(16, height)),
                resolvedBg,
                name.trim() || 'Проект'
              )
            }
          >
            Создать
          </button>
        </div>
      </div>
    </div>
  );
};

interface ExportModalProps {
  docName: string;
  docWidth: number;
  docHeight: number;
  hasOverlayGuides: boolean;
  onClose: () => void;
  onExport: (
    format: 'image/png' | 'image/jpeg' | 'image/webp',
    quality: number,
    includeOverlayGuides: boolean,
    fileName: string
  ) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  docName,
  docWidth,
  docHeight,
  hasOverlayGuides,
  onClose,
  onExport,
}) => {
  const [format, setFormat] = useState<'image/png' | 'image/jpeg' | 'image/webp'>(
    'image/png'
  );
  const [quality, setQuality] = useState(95);
  const [includeGuides, setIncludeGuides] = useState(false);
  const [fileName, setFileName] = useState(docName || 'export');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>Экспорт изображения</span>
          <button className="btn btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          <div className="doc-pill" style={{ textAlign: 'center' }}>
            Разрешение экспорта: {docWidth} × {docHeight} px
          </div>

          <div className="field">
            <label>Имя файла</label>
            <input
              className="input"
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Формат</label>
            <select
              className="select"
              value={format}
              onChange={(e) => setFormat(e.target.value as any)}
            >
              <option value="image/png">PNG (с прозрачностью, без потерь)</option>
              <option value="image/webp">WebP (лёгкий, с прозрачностью)</option>
              <option value="image/jpeg">JPEG (без прозрачности)</option>
            </select>
          </div>

          {format !== 'image/png' && (
            <div className="slider-row">
              <div className="slider-header">
                <span>Качество</span>
                <strong>{quality}%</strong>
              </div>
              <input
                type="range"
                className="range"
                min={20}
                max={100}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
              />
            </div>
          )}

          {hasOverlayGuides && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={includeGuides}
                onChange={(e) => setIncludeGuides(e.target.checked)}
              />
              Включить слои-сетки («Поверх как шаблон») в экспорт
            </label>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn btn-primary"
            onClick={() =>
              onExport(
                format,
                quality / 100,
                includeGuides,
                fileName.trim() || 'export'
              )
            }
          >
            Скачать файл
          </button>
        </div>
      </div>
    </div>
  );
};

