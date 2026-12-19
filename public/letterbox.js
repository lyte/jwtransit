export const LETTERBOX_WIDTH = 1920;
export const LETTERBOX_HEIGHT = 1080;
export const LETTERBOX_JPEG_QUALITY = 0.92;

export function letterboxFit(width, height, frameWidth = LETTERBOX_WIDTH, frameHeight = LETTERBOX_HEIGHT) {
  const srcW = Number(width);
  const srcH = Number(height);
  if (!Number.isFinite(srcW) || !Number.isFinite(srcH) || srcW <= 0 || srcH <= 0) {
    throw new Error("Image dimensions are missing.");
  }
  const scale = Math.min(frameWidth / srcW, frameHeight / srcH);
  const drawWidth = srcW * scale;
  const drawHeight = srcH * scale;
  return {
    scale,
    width: drawWidth,
    height: drawHeight,
    x: (frameWidth - drawWidth) / 2,
    y: (frameHeight - drawHeight) / 2,
  };
}

export function jpegFileName(name) {
  const base = String(name || "image").replace(/\.[^.]+$/, "").trim() || "image";
  return `${base}.jpg`;
}
