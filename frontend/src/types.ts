export type ToolId =
  | 'move'
  | 'rect-select'
  | 'lasso'
  | 'selection-brush'
  | 'magic-wand'
  | 'smart-select'
  | 'brush'
  | 'eraser'
  | 'bucket'
  | 'text'
  | 'eyedropper'
  | 'crop';

export type SelectionActionMode = 'replace' | 'add' | 'subtract';

export type BlendMode =
  | 'source-over'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color'
  | 'soft-light'
  | 'difference';

export interface LayerAdjustments {
  hue: number; // -180..180
  saturation: number; // 0..200
  brightness: number; // 0..200
  contrast: number; // 0..200
  invert: boolean;
  grayscale: boolean;
  colorOverlayEnabled: boolean;
  colorOverlayColor: string;
  colorOverlayOpacity: number; // 0..1
  outlineEnabled: boolean;
  outlineColor: string;
  outlineWidth: number; // 1..30
}

export interface TextProperties {
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: 'normal' | 'bold';
  fontStyle: 'normal' | 'italic';
  color: string;
  strokeColor: string;
  strokeWidth: number;
  align: 'left' | 'center' | 'right';
}

export interface Layer {
  id: string;
  name: string;
  type: 'raster' | 'text';
  visible: boolean;
  locked: boolean;
  isOverlayGuide: boolean;
  x: number; // center X in document coords
  y: number; // center Y in document coords
  width: number; // natural pixel width
  height: number; // natural pixel height
  scaleX: number;
  scaleY: number;
  flipX: boolean;
  flipY: boolean;
  rotation: number; // degrees
  opacity: number; // 0..1
  blendMode: BlendMode;
  adjustments: LayerAdjustments;
  dataUrl?: string; // PNG data URL for raster layers
  textProps?: TextProperties;
}

export interface DocumentState {
  name: string;
  width: number;
  height: number;
  backgroundColor: string; // 'transparent' or hex
  layers: Layer[];
}

export interface SmartSelectOptions {
  mode: 'click' | 'box' | 'brush';
  brushSize: number;
  sensitivity: number; // 8..60
  model: AiModelId;
  actionMode: 'replace' | 'add' | 'subtract';
}

export type AiModelId =
  | 'bria-rmbg'
  | 'birefnet-general'
  | 'birefnet-general-lite'
  | 'birefnet-massive'
  | 'birefnet-portrait'
  | 'isnet-general-use'
  | 'isnet-anime'
  | 'u2net'
  | 'u2netp';

export interface BrushOptions {
  size: number;
  hardness: number; // 0..100
  opacity: number; // 1..100
  color: string;
}

export interface WandOptions {
  tolerance: number; // 0..150
  contiguous: boolean;
  feather: number; // 0..10
  actionMode: 'replace' | 'add' | 'subtract';
}

export interface ProjectFile {
  version: 1;
  app: 'LightShop';
  document: DocumentState;
}

