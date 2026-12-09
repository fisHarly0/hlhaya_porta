/**
 * Pure RGBA buffer & HTML5 Canvas pixel cutout and N*M grid splitting utilities
 * for Porta Studio V3 Gallery quick toolbox.
 */

export interface RgbaSlice {
  row: number;
  col: number;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

function colorDist(
  data: Uint8ClampedArray,
  offset: number,
  bgR: number,
  bgG: number,
  bgB: number,
): number {
  const dr = data[offset]! - bgR;
  const dg = data[offset + 1]! - bgG;
  const db = data[offset + 2]! - bgB;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export interface SmartEdgeMatteOptions {
  tolerance?: number;
  edgeSensitivity?: number;
  featherRadius?: number;
}

function estimateBorderBackground(
  sourceRgba: Uint8ClampedArray,
  width: number,
  height: number,
): [number, number, number] {
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  const sample = (idx: number) => {
    const off = idx * 4;
    sumR += sourceRgba[off]!;
    sumG += sourceRgba[off + 1]!;
    sumB += sourceRgba[off + 2]!;
    count++;
  };
  for (let x = 0; x < width; x++) {
    sample(x);
    if (height > 1) sample((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    sample(y * width);
    if (width > 1) sample(y * width + (width - 1));
  }
  return [sumR / Math.max(1, count), sumG / Math.max(1, count), sumB / Math.max(1, count)];
}

/**
 * 结合边界 Sobel 梯度约束、距离羽化与去白边色彩净化的智能边缘抠图（纯 RGBA 像素运算）。
 */
export function smartEdgeMatteRgba(
  sourceRgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: SmartEdgeMatteOptions = {},
): Uint8ClampedArray {
  if (width <= 0 || height <= 0 || sourceRgba.length !== width * height * 4) {
    throw new Error("INVALID_RGBA_BUFFER");
  }
  const tolerance = options.tolerance ?? 40;
  const edgeSensitivity = options.edgeSensitivity ?? 42;
  const featherRadius = Math.max(0, Math.min(4, Math.round(options.featherRadius ?? 2)));
  const total = width * height;
  const out = new Uint8ClampedArray(sourceRgba);
  const [bgR, bgG, bgB] = estimateBorderBackground(sourceRgba, width, height);

  const lum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const off = i * 4;
    lum[i] = 0.299 * sourceRgba[off]! + 0.587 * sourceRgba[off + 1]! + 0.114 * sourceRgba[off + 2]!;
  }

  const grad = new Float32Array(total);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const gx =
        -lum[idx - width - 1]! +
        lum[idx - width + 1]! -
        2 * lum[idx - 1]! +
        2 * lum[idx + 1]! -
        lum[idx + width - 1]! +
        lum[idx + width + 1]!;
      const gy =
        -lum[idx - width - 1]! -
        2 * lum[idx - width]! -
        lum[idx - width + 1]! +
        lum[idx + width - 1]! +
        2 * lum[idx + width]! +
        lum[idx + width + 1]!;
      grad[idx] = Math.hypot(gx, gy) / 4;
    }
  }

  const visited = new Uint8Array(total);
  const bgMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (idx: number, isBorder = false) => {
    if (visited[idx]) return;
    visited[idx] = 1;
    const dist = colorDist(sourceRgba, idx * 4, bgR, bgG, bgB);
    if (dist <= tolerance && (isBorder || grad[idx]! <= edgeSensitivity)) {
      bgMask[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x, true);
    trySeed((height - 1) * width + x, true);
  }
  for (let y = 1; y < height - 1; y++) {
    trySeed(y * width, true);
    trySeed(y * width + (width - 1), true);
  }

  while (head < tail) {
    const curr = queue[head++]!;
    const cx = curr % width;
    const cy = (curr - cx) / width;
    if (cx > 0) trySeed(curr - 1);
    if (cx + 1 < width) trySeed(curr + 1);
    if (cy > 0) trySeed(curr - width);
    if (cy + 1 < height) trySeed(curr + width);
  }

  for (let i = 0; i < total; i++) {
    if (bgMask[i]) {
      out[i * 4 + 3] = 0;
    }
  }

  if (featherRadius > 0) {
    const distMap = new Int16Array(total).fill(-1);
    let dHead = 0;
    let dTail = 0;
    for (let i = 0; i < total; i++) {
      if (bgMask[i]) {
        distMap[i] = 0;
        queue[dTail++] = i;
      }
    }
    while (dHead < dTail) {
      const curr = queue[dHead++]!;
      const nextDist = distMap[curr]! + 1;
      if (nextDist > featherRadius) continue;
      const cx = curr % width;
      const cy = (curr - cx) / width;
      const pushNeighbor = (nIdx: number) => {
        if (distMap[nIdx] === -1) {
          distMap[nIdx] = nextDist;
          queue[dTail++] = nIdx;
        }
      };
      if (cx > 0) pushNeighbor(curr - 1);
      if (cx + 1 < width) pushNeighbor(curr + 1);
      if (cy > 0) pushNeighbor(curr - width);
      if (cy + 1 < height) pushNeighbor(curr + width);
    }

    for (let i = 0; i < total; i++) {
      const d = distMap[i]!;
      if (d <= 0 || d > featherRadius) continue;
      const off = i * 4;
      const factor = Math.min(1, d / (featherRadius + 0.5));
      out[off + 3] = Math.round(out[off + 3]! * factor);
      // 去溢色边缘净化：按混合系数剥离背景底色残余
      const mix = Math.max(0.45, factor);
      out[off] = Math.max(0, Math.min(255, Math.round((out[off]! - (1 - mix) * bgR) / mix)));
      out[off + 1] = Math.max(0, Math.min(255, Math.round((out[off + 1]! - (1 - mix) * bgG) / mix)));
      out[off + 2] = Math.max(0, Math.min(255, Math.round((out[off + 2]! - (1 - mix) * bgB) / mix)));
    }
  }

  return out;
}

export function floodFillMatteRgba(
  sourceRgba: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance = 36,
  featherPx = 1,
): Uint8ClampedArray {
  if (width <= 0 || height <= 0 || sourceRgba.length !== width * height * 4) {
    throw new Error("INVALID_RGBA_BUFFER");
  }
  const out = new Uint8ClampedArray(sourceRgba);
  const corners = [
    0,
    width - 1,
    (height - 1) * width,
    height * width - 1,
  ];
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (const idx of corners) {
    const off = idx * 4;
    sumR += sourceRgba[off]!;
    sumG += sourceRgba[off + 1]!;
    sumB += sourceRgba[off + 2]!;
  }
  const bgR = sumR / corners.length;
  const bgG = sumG / corners.length;
  const bgB = sumB / corners.length;

  const visited = new Uint8Array(width * height);
  const bgMask = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const trySeed = (idx: number) => {
    if (visited[idx]) return;
    visited[idx] = 1;
    if (colorDist(sourceRgba, idx * 4, bgR, bgG, bgB) <= tolerance) {
      bgMask[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x);
    trySeed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    trySeed(y * width);
    trySeed(y * width + (width - 1));
  }

  while (head < tail) {
    const curr = queue[head++]!;
    const cx = curr % width;
    const cy = (curr - cx) / width;
    if (cx > 0) trySeed(curr - 1);
    if (cx + 1 < width) trySeed(curr + 1);
    if (cy > 0) trySeed(curr - width);
    if (cy + 1 < height) trySeed(curr + width);
  }

  for (let i = 0; i < width * height; i++) {
    if (bgMask[i]) {
      out[i * 4 + 3] = 0;
    }
  }

  if (featherPx > 0) {
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * width + x;
        if (bgMask[idx]) continue;
        const neighborBgCount =
          bgMask[idx - 1]! +
          bgMask[idx + 1]! +
          bgMask[idx - width]! +
          bgMask[idx + width]!;
        if (neighborBgCount > 0) {
          const curAlpha = out[idx * 4 + 3]!;
          out[idx * 4 + 3] = Math.round(curAlpha * (1 - neighborBgCount * 0.16));
        }
      }
    }
  }

  return out;
}

export function splitGridRgba(
  sourceRgba: Uint8ClampedArray,
  width: number,
  height: number,
  rows: number,
  cols: number,
  trimPx = 0,
): RgbaSlice[] {
  if (
    rows < 1 ||
    rows > 6 ||
    cols < 1 ||
    cols > 6 ||
    width < cols * 2 ||
    height < rows * 2 ||
    sourceRgba.length !== width * height * 4
  ) {
    throw new Error("INVALID_GRID_SPLIT_ARGS");
  }
  const cellW = Math.floor(width / cols);
  const cellH = Math.floor(height / rows);
  const safeTrim = Math.max(0, Math.min(trimPx, Math.floor(Math.min(cellW, cellH) / 4)));
  const outW = cellW - safeTrim * 2;
  const outH = cellH - safeTrim * 2;

  const slices: RgbaSlice[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const dst = new Uint8ClampedArray(outW * outH * 4);
      const startX = c * cellW + safeTrim;
      const startY = r * cellH + safeTrim;
      for (let y = 0; y < outH; y++) {
        const srcRowStart = ((startY + y) * width + startX) * 4;
        const dstRowStart = y * outW * 4;
        dst.set(sourceRgba.subarray(srcRowStart, srcRowStart + outW * 4), dstRowStart);
      }
      slices.push({ row: r, col: c, width: outW, height: outH, rgba: dst });
    }
  }
  return slices;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("CANVAS_PNG_EXPORT_FAILED"));
    }, "image/png");
  });
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${blob.type || "image/png"};base64,${btoa(bin)}`;
}

export async function smartEdgeMatteToPng(
  img: HTMLImageElement,
  options: SmartEdgeMatteOptions = {},
): Promise<Blob> {
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("CANVAS_2D_UNAVAILABLE");
  ctx.drawImage(img, 0, 0, width, height);
  const imgData = ctx.getImageData(0, 0, width, height);
  const matted = smartEdgeMatteRgba(imgData.data, width, height, options);
  ctx.putImageData(new ImageData(Uint8ClampedArray.from(matted), width, height), 0, 0);
  return canvasToPngBlob(canvas);
}

export async function FloodFillMatteToPng(
  img: HTMLImageElement,
  tolerance = 36,
  featherPx = 1,
): Promise<Blob> {
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("CANVAS_2D_UNAVAILABLE");
  ctx.drawImage(img, 0, 0, width, height);
  const imgData = ctx.getImageData(0, 0, width, height);
  const matted = floodFillMatteRgba(imgData.data, width, height, tolerance, featherPx);
  ctx.putImageData(new ImageData(Uint8ClampedArray.from(matted), width, height), 0, 0);
  return canvasToPngBlob(canvas);
}

export async function splitGridImageToBlobs(
  img: HTMLImageElement,
  rows: number,
  cols: number,
  trimPx = 0,
): Promise<Blob[]> {
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) throw new Error("CANVAS_2D_UNAVAILABLE");
  srcCtx.drawImage(img, 0, 0, width, height);
  const srcData = srcCtx.getImageData(0, 0, width, height);
  const slices = splitGridRgba(srcData.data, width, height, rows, cols, trimPx);

  const blobs: Blob[] = [];
  for (const slice of slices) {
    const c = document.createElement("canvas");
    c.width = slice.width;
    c.height = slice.height;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("CANVAS_2D_UNAVAILABLE");
    ctx.putImageData(new ImageData(Uint8ClampedArray.from(slice.rgba), slice.width, slice.height), 0, 0);
    blobs.push(await canvasToPngBlob(c));
  }
  return blobs;
}
