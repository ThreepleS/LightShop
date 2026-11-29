import { Layer } from '../types';
import { layerLocalToDoc, trimTransparentCanvas } from './pixelOps';

export interface Point2D {
  x: number;
  y: number;
}

export interface WarpGridState {
  layerId: string;
  rows: number; // number of cells vertically (1 = 4 corners perspective, 3 = 3x3 cells, 4 = 4x4 cells)
  cols: number;
  points: Point2D[][]; // [rows + 1][cols + 1] in document coordinates
}

export function createInitialWarpGrid(
  layer: Layer,
  rows: number,
  cols: number
): WarpGridState {
  const points: Point2D[][] = [];
  for (let r = 0; r <= rows; r++) {
    const rowPts: Point2D[] = [];
    const v = r / rows;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      rowPts.push(layerLocalToDoc(layer, u * layer.width, v * layer.height));
    }
    points.push(rowPts);
  }
  return { layerId: layer.id, rows, cols, points };
}

function catmullRom1D(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number
): Point2D {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

function evalSplineRow(pts: Point2D[], u: number): Point2D {
  const n = pts.length - 1;
  if (n <= 0) return pts[0];
  if (n === 1) {
    return {
      x: pts[0].x + (pts[1].x - pts[0].x) * u,
      y: pts[0].y + (pts[1].y - pts[0].y) * u,
    };
  }
  const scaled = Math.max(0, Math.min(n - 1e-6, u * n));
  const i = Math.floor(scaled);
  const t = scaled - i;

  const p1 = pts[i];
  const p2 = pts[i + 1];
  const p0 =
    i > 0
      ? pts[i - 1]
      : { x: 2 * pts[0].x - pts[1].x, y: 2 * pts[0].y - pts[1].y };
  const p3 =
    i + 2 <= n
      ? pts[i + 2]
      : { x: 2 * pts[n].x - pts[n - 1].x, y: 2 * pts[n].y - pts[n - 1].y };

  return catmullRom1D(p0, p1, p2, p3, t);
}

/**
 * Solve 3x3 homography mapping unit square (0,0),(1,0),(1,1),(0,1) -> p00,p10,p11,p01
 */
function solveUnitSquareHomography(
  p00: Point2D,
  p10: Point2D,
  p11: Point2D,
  p01: Point2D
): number[] | null {
  const src: [number, number][] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  const dst = [p00, p10, p11, p01];
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const [u, v] = src[i];
    const { x, y } = dst[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    b.push(y);
  }

  // Gaussian elimination with partial pivoting (8x8)
  const n = 8;
  for (let col = 0; col < n; col++) {
    let maxRow = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[maxRow][col])) maxRow = r;
    }
    if (Math.abs(A[maxRow][col]) < 1e-9) return null;
    [A[col], A[maxRow]] = [A[maxRow], A[col]];
    [b[col], b[maxRow]] = [b[maxRow], b[col]];

    const piv = A[col][col];
    for (let j = col; j < n; j++) A[col][j] /= piv;
    b[col] /= piv;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      for (let j = col; j < n; j++) A[r][j] -= factor * A[col][j];
      b[r] -= factor * b[col];
    }
  }
  return [...b, 1];
}

export function createSurfaceEvaluator(
  grid: WarpGridState
): (u: number, v: number) => Point2D {
  if (grid.rows === 1 && grid.cols === 1) {
    const p00 = grid.points[0][0];
    const p10 = grid.points[0][1];
    const p01 = grid.points[1][0];
    const p11 = grid.points[1][1];
    const H = solveUnitSquareHomography(p00, p10, p11, p01);
    if (H) {
      return (u: number, v: number) => {
        const w = H[6] * u + H[7] * v + H[8];
        if (Math.abs(w) < 1e-6) return p00;
        return {
          x: (H[0] * u + H[1] * v + H[2]) / w,
          y: (H[3] * u + H[4] * v + H[5]) / w,
        };
      };
    }
  }

  return (u: number, v: number) => {
    const colCurve: Point2D[] = [];
    for (let r = 0; r <= grid.rows; r++) {
      colCurve.push(evalSplineRow(grid.points[r], u));
    }
    return evalSplineRow(colCurve, v);
  };
}

function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  srcCanvas: HTMLCanvasElement,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  dx0: number,
  dy0: number,
  dx1: number,
  dy1: number,
  dx2: number,
  dy2: number
) {
  const denom = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
  if (Math.abs(denom) < 1e-5) return;

  // Expand clip triangle slightly outward from centroid to eliminate subpixel hairline seams
  const cx = (dx0 + dx1 + dx2) / 3;
  const cy = (dy0 + dy1 + dy2) / 3;
  const expand = (px: number, py: number): Point2D => {
    const vx = px - cx;
    const vy = py - cy;
    const len = Math.hypot(vx, vy) || 1;
    const pad = 0.65;
    return { x: px + (vx / len) * pad, y: py + (vy / len) * pad };
  };
  const e0 = expand(dx0, dy0);
  const e1 = expand(dx1, dy1);
  const e2 = expand(dx2, dy2);

  const a = ((dx1 - dx0) * (sy2 - sy0) - (dx2 - dx0) * (sy1 - sy0)) / denom;
  const b = ((dy1 - dy0) * (sy2 - sy0) - (dy2 - dy0) * (sy1 - sy0)) / denom;
  const c = ((dx2 - dx0) * (sx1 - sx0) - (dx1 - dx0) * (sx2 - sx0)) / denom;
  const d = ((dy2 - dy0) * (sx1 - sx0) - (dy1 - dy0) * (sx2 - sx0)) / denom;
  const e = dx0 - a * sx0 - c * sy0;
  const f = dy0 - b * sx0 - d * sy0;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(e0.x, e0.y);
  ctx.lineTo(e1.x, e1.y);
  ctx.lineTo(e2.x, e2.y);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(srcCanvas, 0, 0);
  ctx.restore();
}

export function renderWarpedCanvas(
  ctx: CanvasRenderingContext2D,
  srcCanvas: HTMLCanvasElement,
  grid: WarpGridState,
  subdivisions = 14,
  offsetX = 0,
  offsetY = 0
) {
  const evalPt = createSurfaceEvaluator(grid);
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;

  // Precompute grid of points
  const dstGrid: Point2D[][] = [];
  for (let iy = 0; iy <= subdivisions; iy++) {
    const v = iy / subdivisions;
    const row: Point2D[] = [];
    for (let ix = 0; ix <= subdivisions; ix++) {
      const u = ix / subdivisions;
      const p = evalPt(u, v);
      row.push({ x: p.x - offsetX, y: p.y - offsetY });
    }
    dstGrid.push(row);
  }

  for (let iy = 0; iy < subdivisions; iy++) {
    const sy0 = (iy / subdivisions) * sh;
    const sy1 = ((iy + 1) / subdivisions) * sh;
    for (let ix = 0; ix < subdivisions; ix++) {
      const sx0 = (ix / subdivisions) * sw;
      const sx1 = ((ix + 1) / subdivisions) * sw;

      const d00 = dstGrid[iy][ix];
      const d10 = dstGrid[iy][ix + 1];
      const d11 = dstGrid[iy + 1][ix + 1];
      const d01 = dstGrid[iy + 1][ix];

      drawTexturedTriangle(
        ctx,
        srcCanvas,
        sx0,
        sy0,
        sx1,
        sy0,
        sx1,
        sy1,
        d00.x,
        d00.y,
        d10.x,
        d10.y,
        d11.x,
        d11.y
      );
      drawTexturedTriangle(
        ctx,
        srcCanvas,
        sx0,
        sy0,
        sx1,
        sy1,
        sx0,
        sy1,
        d00.x,
        d00.y,
        d11.x,
        d11.y,
        d01.x,
        d01.y
      );
    }
  }
}

export function bakeWarpedLayerCanvas(
  rawCanvas: HTMLCanvasElement,
  grid: WarpGridState
): {
  canvas: HTMLCanvasElement;
  docCenterX: number;
  docCenterY: number;
} {
  const evalPt = createSurfaceEvaluator(grid);
  const sampleSteps = 24;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let iy = 0; iy <= sampleSteps; iy++) {
    const v = iy / sampleSteps;
    for (let ix = 0; ix <= sampleSteps; ix++) {
      const u = ix / sampleSteps;
      const p = evalPt(u, v);
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }

  const pad = 4;
  const rx0 = Math.floor(minX) - pad;
  const ry0 = Math.floor(minY) - pad;
  const rw = Math.max(2, Math.min(8192, Math.ceil(maxX - rx0) + pad));
  const rh = Math.max(2, Math.min(8192, Math.ceil(maxY - ry0) + pad));

  const out = document.createElement('canvas');
  out.width = rw;
  out.height = rh;
  const octx = out.getContext('2d')!;
  renderWarpedCanvas(octx, rawCanvas, grid, 24, rx0, ry0);

  const trimmed = trimTransparentCanvas(out);
  const oldCenterX = rx0 + rw / 2;
  const oldCenterY = ry0 + rh / 2;

  return {
    canvas: trimmed.canvas,
    docCenterX: oldCenterX + trimmed.localCenterOffsetX,
    docCenterY: oldCenterY + trimmed.localCenterOffsetY,
  };
}

