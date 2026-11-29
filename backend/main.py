import io
import os
from pathlib import Path
from threading import Lock
from typing import Optional

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from PIL import Image

app = FastAPI(title="LightShop Local Backend", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

ALLOWED_MODELS = {
    "bria-rmbg",
    "birefnet-general",
    "birefnet-general-lite",
    "birefnet-massive",
    "birefnet-portrait",
    "isnet-general-use",
    "isnet-anime",
    "u2net",
    "u2netp",
    "silueta",
}

_sessions: dict[str, object] = {}
_session_lock = Lock()


def get_rembg_session(model_name: str):
    from rembg import new_session

    if model_name not in ALLOWED_MODELS:
        model_name = "bria-rmbg"
    with _session_lock:
        if model_name not in _sessions:
            _sessions[model_name] = new_session(model_name)
        return _sessions[model_name]


def rembg_remove(img: Image.Image, **kwargs):
    from rembg import remove

    return remove(img, **kwargs)


def read_image_rgba(data: bytes) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(data))
        return img.convert("RGBA")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image: {exc}") from exc


def refine_alpha_mask(alpha: np.ndarray, erode_px: int, feather_px: int) -> np.ndarray:
    result = alpha.copy()
    if erode_px > 0:
        k = erode_px * 2 + 1
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
        result = cv2.erode(result, kernel, iterations=1)
    if feather_px > 0:
        k = feather_px * 2 + 1
        result = cv2.GaussianBlur(result, (k, k), 0)
    return result


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "models": sorted(ALLOWED_MODELS),
        "loaded_models": sorted(_sessions.keys()),
    }


@app.post("/api/remove-bg")
async def api_remove_bg(
    file: UploadFile = File(...),
    model: str = Form("isnet-general-use"),
    alpha_matting: bool = Form(False),
    erode_px: int = Form(0),
    feather_px: int = Form(0),
):
    data = await file.read()
    img = read_image_rgba(data)
    session = get_rembg_session(model)

    # Preserve existing transparency if image already has cutouts
    orig_alpha = np.array(img)[:, :, 3]

    out = rembg_remove(
        img,
        session=session,
        alpha_matting=alpha_matting,
        alpha_matting_foreground_threshold=240,
        alpha_matting_background_threshold=10,
        alpha_matting_erode_size=10,
    )
    out_np = np.array(out.convert("RGBA"))
    new_alpha = np.minimum(out_np[:, :, 3], orig_alpha)

    erode_clamped = max(0, min(10, int(erode_px)))
    feather_clamped = max(0, min(10, int(feather_px)))
    if erode_clamped > 0 or feather_clamped > 0:
        new_alpha = refine_alpha_mask(new_alpha, erode_clamped, feather_clamped)

    out_np[:, :, 3] = new_alpha
    result_img = Image.fromarray(out_np, mode="RGBA")
    buf = io.BytesIO()
    result_img.save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png")


@app.post("/api/smart-select")
async def api_smart_select(
    file: UploadFile = File(...),
    mode: str = Form("click"),
    x: Optional[float] = Form(None),
    y: Optional[float] = Form(None),
    bx: Optional[float] = Form(None),
    by: Optional[float] = Form(None),
    bw: Optional[float] = Form(None),
    bh: Optional[float] = Form(None),
    brush_mask: Optional[UploadFile] = File(None),
    sensitivity: float = Form(24.0),
    model: str = Form("isnet-general-use"),
):
    """
    Smart object selection returning a grayscale mask PNG (0..255).
    - mode='box': Runs OpenCV GrabCut inside the bounding box.
    - mode='brush': Uses painted brush strokes + AI foreground + GrabCut to segment the brushed object/region.
    - mode='click': Combines AI foreground connected-components & GrabCut fallback around the click point.
    """
    data = await file.read()
    img_rgba = read_image_rgba(data)
    rgba = np.array(img_rgba)
    h, w = rgba.shape[:2]
    rgb = rgba[:, :, :3]
    orig_alpha = rgba[:, :, 3]

    mask_out = np.zeros((h, w), dtype=np.uint8)

    if mode == "box":
        if None in (bx, by, bw, bh):
            raise HTTPException(status_code=400, detail="Box coordinates required")
        x0 = max(0, min(w - 2, int(round(bx))))
        y0 = max(0, min(h - 2, int(round(by))))
        rw = max(2, min(w - x0, int(round(bw))))
        rh = max(2, min(h - y0, int(round(bh))))

        # Downscale for speed if image is huge (> 1200px)
        scale = 1.0
        max_dim = max(w, h)
        if max_dim > 1200:
            scale = 1200.0 / max_dim
            sw, sh = max(2, int(w * scale)), max(2, int(h * scale))
            rgb_small = cv2.resize(rgb, (sw, sh), interpolation=cv2.INTER_AREA)
            rect = (
                max(0, int(x0 * scale)),
                max(0, int(y0 * scale)),
                max(2, min(sw - max(0, int(x0 * scale)), int(rw * scale))),
                max(2, min(sh - max(0, int(y0 * scale)), int(rh * scale))),
            )
        else:
            rgb_small = rgb
            sw, sh = w, h
            rect = (x0, y0, rw, rh)

        # Ensure rect doesn't cover the exact full image border (GrabCut needs some background margin)
        rx, ry, rrw, rrh = rect
        if rx == 0 and rrw >= sw:
            rx = 1
            rrw = max(2, sw - 2)
        if ry == 0 and rrh >= sh:
            ry = 1
            rrh = max(2, sh - 2)
        rect = (rx, ry, rrw, rrh)

        gc_mask = np.zeros((sh, sw), np.uint8)
        bgd_model = np.zeros((1, 65), np.float64)
        fgd_model = np.zeros((1, 65), np.float64)
        try:
            cv2.grabCut(
                cv2.cvtColor(rgb_small, cv2.COLOR_RGB2BGR),
                gc_mask,
                rect,
                bgd_model,
                fgd_model,
                5,
                cv2.GC_INIT_WITH_RECT,
            )
            fg_small = np.where((gc_mask == 2) | (gc_mask == 0), 0, 255).astype(np.uint8)
        except Exception:
            fg_small = np.zeros((sh, sw), np.uint8)
            fg_small[ry : ry + rrh, rx : rx + rrw] = 255

        if scale != 1.0:
            mask_out = cv2.resize(fg_small, (w, h), interpolation=cv2.INTER_LINEAR)
            mask_out = np.where(mask_out > 127, 255, 0).astype(np.uint8)
        else:
            mask_out = fg_small

        # Respect original transparency
        mask_out = np.where(orig_alpha > 10, mask_out, 0).astype(np.uint8)

    elif mode == "brush":
        if brush_mask is None:
            raise HTTPException(status_code=400, detail="brush_mask file is required for brush mode")
        bm_bytes = await brush_mask.read()
        bm_img = Image.open(io.BytesIO(bm_bytes)).convert("RGBA")
        if bm_img.size != (w, h):
            bm_img = bm_img.resize((w, h), Image.BILINEAR)
        bm_np = np.array(bm_img)
        stroke = np.maximum(bm_np[:, :, 3], bm_np[:, :, 0])

        brushed_full = (stroke > 64) & (orig_alpha > 10)
        if not np.any(brushed_full):
            buf = io.BytesIO()
            Image.fromarray(mask_out, mode="L").save(buf, format="PNG")
            return Response(content=buf.getvalue(), media_type="image/png")

        # Crop a tight local ROI around the brush stroke
        ys_idx, xs_idx = np.where(brushed_full)
        bx0, bx1 = int(xs_idx.min()), int(xs_idx.max())
        by0, by1 = int(ys_idx.min()), int(ys_idx.max())
        bw_stroke = bx1 - bx0 + 1
        bh_stroke = by1 - by0 + 1
        pad = max(36, int(max(bw_stroke, bh_stroke) * 0.65))

        rx0 = max(0, bx0 - pad)
        ry0 = max(0, by0 - pad)
        rx1 = min(w, bx1 + 1 + pad)
        ry1 = min(h, by1 + 1 + pad)

        rgb_roi = rgb[ry0:ry1, rx0:rx1]
        alpha_roi = orig_alpha[ry0:ry1, rx0:rx1]
        stroke_roi = stroke[ry0:ry1, rx0:rx1]
        rh_roi, rw_roi = rgb_roi.shape[:2]

        scale = 1.0
        max_dim = max(rw_roi, rh_roi)
        if max_dim > 700:
            scale = 700.0 / max_dim
            sw, sh = max(4, int(rw_roi * scale)), max(4, int(rh_roi * scale))
            rgb_small = cv2.resize(rgb_roi, (sw, sh), interpolation=cv2.INTER_AREA)
            alpha_small = cv2.resize(alpha_roi, (sw, sh), interpolation=cv2.INTER_NEAREST)
            stroke_small = cv2.resize(stroke_roi, (sw, sh), interpolation=cv2.INTER_NEAREST)
        else:
            rgb_small = rgb_roi
            alpha_small = alpha_roi
            stroke_small = stroke_roi
            sw, sh = rw_roi, rh_roi

        brushed = (stroke_small > 64) & (alpha_small > 10)
        if not np.any(brushed):
            buf = io.BytesIO()
            Image.fromarray(mask_out, mode="L").save(buf, format="PNG")
            return Response(content=buf.getvalue(), media_type="image/png")

        # Lab color + closed-edge Watershed segmentation (OpenCV uint8 Lab scales L,a,b to 0..255)
        sens = max(12.0, min(140.0, float(sensitivity) * 2.0))
        lab_small = cv2.cvtColor(rgb_small, cv2.COLOR_RGB2LAB).astype(np.float32)
        gx = cv2.Sobel(lab_small, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(lab_small, cv2.CV_32F, 0, 1, ksize=3)
        grad = np.sqrt(np.sum(gx**2 + gy**2, axis=2))

        brushed_labs = lab_small[brushed]
        if len(brushed_labs) > 48:
            step = max(1, len(brushed_labs) // 48)
            brushed_labs = brushed_labs[::step][:48]

        flat_lab = lab_small.reshape(-1, 3)
        dists = np.linalg.norm(flat_lab[:, None, :] - brushed_labs[None, :, :], axis=2)
        min_lab_dist = dists.min(axis=1).reshape(sh, sw)

        # Strict color gate so mask cannot jump across borders into completely different shades
        color_ok = (min_lab_dist <= sens) & (alpha_small > 10)

        # Close 1px anti-aliased pinholes in edges before finding the connected basin
        edge_thresh = max(24.0, float(np.percentile(grad, 82)))
        edge_wall = (grad >= edge_thresh).astype(np.uint8)
        k_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
        edge_wall_closed = cv2.dilate(edge_wall, k_close, iterations=1) > 0

        # Smooth region inside color gate and not crossing closed edge walls
        allowed = (color_ok & (~edge_wall_closed)) | brushed
        _, smooth_lbl = cv2.connectedComponents(allowed.astype(np.uint8))
        brush_basins = set(np.unique(smooth_lbl[brushed])) - {0}
        in_basin = (
            np.isin(smooth_lbl, list(brush_basins))
            if brush_basins
            else brushed.copy()
        )

        # Erode outside-basin mask so background markers stay strictly outside the edge wall
        k_erode = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
        outside_safe = cv2.erode((~in_basin).astype(np.uint8), k_erode, iterations=1) > 0
        outside_color_safe = cv2.erode((~color_ok).astype(np.uint8), k_erode, iterations=1) > 0

        inv_brushed = np.where(brushed, 0, 255).astype(np.uint8)
        dist_from_brush = cv2.distanceTransform(inv_brushed, cv2.DIST_L2, 3)

        markers = np.zeros((sh, sw), dtype=np.int32)
        markers[:2, :] = 2
        markers[-2:, :] = 2
        markers[:, :2] = 2
        markers[:, -2:] = 2
        markers[outside_safe & (dist_from_brush > 6)] = 2
        markers[outside_color_safe & (dist_from_brush > 6)] = 2
        markers[alpha_small <= 10] = 2
        markers[brushed] = 1

        has_bg = np.any(markers == 2)
        has_fg = np.any(markers == 1)

        if has_bg and has_fg:
            try:
                cv2.watershed(cv2.cvtColor(rgb_small, cv2.COLOR_RGB2BGR), markers)
                fg_small = np.where(markers == 1, 255, 0).astype(np.uint8)
            except Exception:
                fg_small = np.where(in_basin | brushed, 255, 0).astype(np.uint8)
        else:
            fg_small = np.where(in_basin | brushed, 255, 0).astype(np.uint8)

        # Final safety gate: never expand far outside color_ok (except directly brushed pixels)
        fg_small = np.where(((fg_small > 0) & color_ok) | brushed, 255, 0).astype(np.uint8)

        # Keep only components overlapping the user's brush strokes
        _, comp_labels = cv2.connectedComponents((fg_small > 0).astype(np.uint8))
        touched_comp_ids = set(np.unique(comp_labels[brushed])) - {0}
        if touched_comp_ids:
            fg_small = np.where(
                np.isin(comp_labels, list(touched_comp_ids)), 255, 0
            ).astype(np.uint8)

        if scale != 1.0:
            fg_roi = cv2.resize(fg_small, (rw_roi, rh_roi), interpolation=cv2.INTER_LINEAR)
            fg_roi = np.where(fg_roi > 127, 255, 0).astype(np.uint8)
        else:
            fg_roi = fg_small

        mask_out[ry0:ry1, rx0:rx1] = fg_roi
        mask_out = np.where(orig_alpha > 10, mask_out, 0).astype(np.uint8)

    else:
        # mode == 'click'
        if x is None or y is None:
            raise HTTPException(status_code=400, detail="Click coordinates (x, y) required")
        cx = max(0, min(w - 1, int(round(x))))
        cy = max(0, min(h - 1, int(round(y))))

        if orig_alpha[cy, cx] <= 10:
            # Clicked on transparent area -> return empty mask
            buf = io.BytesIO()
            Image.fromarray(mask_out, mode="L").save(buf, format="PNG")
            return Response(content=buf.getvalue(), media_type="image/png")

        # 1. Check if image already has alpha-separated objects (e.g. sticker sheet with alpha)
        alpha_binary = (orig_alpha > 20).astype(np.uint8)
        num_alpha_labels, alpha_labels = cv2.connectedComponents(alpha_binary)
        clicked_alpha_label = alpha_labels[cy, cx]

        # Run AI segmentation to find foreground objects
        session = get_rembg_session(model)
        ai_out = rembg_remove(img_rgba, session=session)
        ai_alpha = np.array(ai_out.convert("RGBA"))[:, :, 3]
        combined_alpha = np.minimum(ai_alpha, orig_alpha)

        fg_bin = (combined_alpha > 90).astype(np.uint8)
        # Small close to bridge tiny 1-2px gaps inside a character/sticker
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
        fg_closed = cv2.morphologyEx(fg_bin, cv2.MORPH_CLOSE, kernel, iterations=1)
        num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(fg_closed)
        clicked_label = labels[cy, cx]

        if clicked_label > 0:
            comp_mask = (labels == clicked_label).astype(np.uint8)
            comp_area = int(stats[clicked_label, cv2.CC_STAT_AREA])
            # If this is a distinct AI foreground object (or the main foreground), return it!
            # Keep soft edges from combined_alpha inside a 2px dilated region of the component
            dilated = cv2.dilate(comp_mask, kernel, iterations=2)
            mask_out = np.where(dilated > 0, combined_alpha, 0).astype(np.uint8)
            mask_out = np.where(mask_out > 40, mask_out, 0).astype(np.uint8)

            # Edge case: if user clicked inside an alpha-isolated sticker and AI cut out part of it,
            # check if alpha component is small & isolated (sticker sheet), keep full alpha sticker if AI missed chunks
            if num_alpha_labels > 2 and clicked_alpha_label > 0:
                alpha_comp_area = int(np.sum(alpha_labels == clicked_alpha_label))
                if alpha_comp_area < (w * h * 0.6) and comp_area < alpha_comp_area * 0.5:
                    mask_out = np.where(alpha_labels == clicked_alpha_label, orig_alpha, 0).astype(np.uint8)
        else:
            # User clicked outside AI foreground (e.g., on background object or car part)
            # Fall back to local GrabCut seeded around the click point
            scale = 1.0
            max_dim = max(w, h)
            if max_dim > 1000:
                scale = 1000.0 / max_dim
                sw, sh = max(2, int(w * scale)), max(2, int(h * scale))
                rgb_small = cv2.resize(rgb, (sw, sh), interpolation=cv2.INTER_AREA)
            else:
                rgb_small = rgb
                sw, sh = w, h

            scx, scy = int(cx * scale), int(cy * scale)
            gc_mask = np.full((sh, sw), cv2.GC_PR_BGD, dtype=np.uint8)

            # Seed probable foreground via floodfill in Lab color space from click point
            lab = cv2.cvtColor(rgb_small, cv2.COLOR_RGB2LAB)
            ff_mask = np.zeros((sh + 2, sw + 2), np.uint8)
            cv2.floodFill(
                lab,
                ff_mask,
                (scx, scy),
                (0, 0, 0),
                loDiff=(14, 14, 14),
                upDiff=(14, 14, 14),
                flags=cv2.FLOODFILL_MASK_ONLY | (255 << 8) | 4,
            )
            region = ff_mask[1:-1, 1:-1] > 0
            # Border is definite background unless flooded
            gc_mask[0, :] = cv2.GC_BGD
            gc_mask[-1, :] = cv2.GC_BGD
            gc_mask[:, 0] = cv2.GC_BGD
            gc_mask[:, -1] = cv2.GC_BGD
            gc_mask[region] = cv2.GC_PR_FGD
            cv2.circle(gc_mask, (scx, scy), max(3, min(12, min(sw, sh) // 40)), cv2.GC_FGD, -1)

            bgd_model = np.zeros((1, 65), np.float64)
            fgd_model = np.zeros((1, 65), np.float64)
            try:
                cv2.grabCut(
                    cv2.cvtColor(rgb_small, cv2.COLOR_RGB2BGR),
                    gc_mask,
                    None,
                    bgd_model,
                    fgd_model,
                    4,
                    cv2.GC_INIT_WITH_MASK,
                )
                fg_small = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(
                    np.uint8
                )
            except Exception:
                fg_small = np.where(region, 255, 0).astype(np.uint8)

            # Keep only the component containing the clicked point
            _, comp_labels = cv2.connectedComponents((fg_small > 0).astype(np.uint8))
            c_lbl = comp_labels[scy, scx]
            if c_lbl > 0:
                fg_small = np.where(comp_labels == c_lbl, 255, 0).astype(np.uint8)

            if scale != 1.0:
                mask_out = cv2.resize(fg_small, (w, h), interpolation=cv2.INTER_LINEAR)
                mask_out = np.where(mask_out > 127, 255, 0).astype(np.uint8)
            else:
                mask_out = fg_small

            mask_out = np.where(orig_alpha > 10, mask_out, 0).astype(np.uint8)

    buf = io.BytesIO()
    Image.fromarray(mask_out, mode="L").save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png")


# Serve built frontend if present
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="static")

