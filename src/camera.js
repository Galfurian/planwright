/**
 * Pan/zoom camera mapping grid cells to viewport pixels. Ports
 * src/planwright/camera.py exactly — zoom acts on content only, offsets are
 * pixels relative to the viewport's top-left corner, world coordinates are
 * cell indices.
 */

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4.0;

export class Camera {
  static ZOOM_MIN = ZOOM_MIN;
  static ZOOM_MAX = ZOOM_MAX;

  constructor({ cellW, cellH, offsetX = 0, offsetY = 0, zoom = 1.0 }) {
    this.cellW = cellW;
    this.cellH = cellH;
    this.offsetX = offsetX;
    this.offsetY = offsetY;
    this.zoom = zoom;
  }

  get scaledW() {
    return this.cellW * this.zoom;
  }

  get scaledH() {
    return this.cellH * this.zoom;
  }

  worldToScreen(cx, cy) {
    return [this.offsetX + cx * this.scaledW, this.offsetY + cy * this.scaledH];
  }

  screenToCell(sx, sy) {
    return [
      Math.floor((sx - this.offsetX) / this.scaledW),
      Math.floor((sy - this.offsetY) / this.scaledH),
    ];
  }

  pan(dx, dy) {
    this.offsetX += dx;
    this.offsetY += dy;
  }

  /** Zoom by `factor`, keeping the world point under (sx, sy) fixed.
   * Returns whether the zoom level actually changed. */
  zoomAt(sx, sy, factor) {
    const newZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.zoom * factor));
    if (newZoom === this.zoom) return false;
    const wx = (sx - this.offsetX) / this.scaledW;
    const wy = (sy - this.offsetY) / this.scaledH;
    this.zoom = newZoom;
    this.offsetX = sx - wx * this.scaledW;
    this.offsetY = sy - wy * this.scaledH;
    return true;
  }

  /** Adjust zoom and offsets to center the whole grid in the viewport. */
  fit(cols, rows, viewW, viewH, padding = 20) {
    const availableW = viewW - padding * 2;
    const availableH = viewH - padding * 2;
    if (availableW <= 0 || availableH <= 0 || cols <= 0 || rows <= 0) return;
    const zoom = Math.min(availableW / (cols * this.cellW), availableH / (rows * this.cellH));
    this.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom));
    this.offsetX = (viewW - cols * this.scaledW) / 2;
    this.offsetY = (viewH - rows * this.scaledH) / 2;
  }

  /** Cell-index bounds visible in the viewport, clamped to the grid.
   * Returns [startX, startY, endX, endY]; ends are one past the last
   * visible index, suitable for a half-open range. */
  visibleCells(cols, rows, viewW, viewH) {
    const startX = Math.max(0, Math.floor(-this.offsetX / this.scaledW));
    const startY = Math.max(0, Math.floor(-this.offsetY / this.scaledH));
    const endX = Math.min(cols, Math.floor((viewW - this.offsetX) / this.scaledW) + 1);
    const endY = Math.min(rows, Math.floor((viewH - this.offsetY) / this.scaledH) + 1);
    return [startX, startY, Math.max(startX, endX), Math.max(startY, endY)];
  }
}
