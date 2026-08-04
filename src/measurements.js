/** Pure geometry/formatting shared by the transient ruler and room facts. */

export function formatMeasurementNumber(value) {
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(2)));
}

/** Every grid cell touched by a straight raster line between two cells. */
export function rasterLineCells(start, end) {
  const reversed = start[0] > end[0] || (start[0] === end[0] && start[1] > end[1]);
  let [x, y] = reversed ? end : start;
  const [endX, endY] = reversed ? start : end;
  const dx = Math.abs(endX - x);
  const dy = Math.abs(endY - y);
  const stepX = x < endX ? 1 : -1;
  const stepY = y < endY ? 1 : -1;
  let error = dx - dy;
  const cells = [];

  while (true) {
    cells.push([x, y]);
    if (x === endX && y === endY) break;
    const doubled = error * 2;
    if (doubled > -dy) {
      error -= dy;
      x += stepX;
    }
    if (doubled < dx) {
      error += dx;
      y += stepY;
    }
  }
  return reversed ? cells.reverse() : cells;
}

export function measurementBetween(start, end, metersPerCell = null) {
  const dx = Math.abs(end[0] - start[0]);
  const dy = Math.abs(end[1] - start[1]);
  const tiles = Math.hypot(dx, dy);
  return {
    dx,
    dy,
    tiles,
    meters: metersPerCell === null ? null : tiles * metersPerCell,
  };
}

export function measurementSummary(start, end, metersPerCell = null) {
  const result = measurementBetween(start, end, metersPerCell);
  const scaled = result.meters === null ? '' : ` (${formatMeasurementNumber(result.meters)} m)`;
  return (
    `Measure: ${formatMeasurementNumber(result.tiles)} tiles${scaled}` +
    ` · Offset ${result.dx} × ${result.dy} tiles`
  );
}

function dimensionsValue(width, height, metersPerCell) {
  const tiles = `${width} × ${height} tiles`;
  if (metersPerCell === null) return tiles;
  return (
    `${tiles} (` +
    `${formatMeasurementNumber(width * metersPerCell)} × ` +
    `${formatMeasurementNumber(height * metersPerCell)} m)`
  );
}

function areaValue(area, metersPerCell) {
  const tiles = `${area} tiles²`;
  if (metersPerCell === null) return tiles;
  return `${tiles} (${formatMeasurementNumber(area * metersPerCell ** 2)} m²)`;
}

export function roomMetricRows(plan, room, metersPerCell = null) {
  const innerWidth = Math.max(0, room.w - 2);
  const innerHeight = Math.max(0, room.h - 2);
  const doorCount = plan.doors.filter((door) => door.room_id === room.id).length;
  return [
    { label: 'Total size', value: dimensionsValue(room.w, room.h, metersPerCell) },
    {
      label: 'Interior size',
      value: dimensionsValue(innerWidth, innerHeight, metersPerCell),
    },
    { label: 'Total area', value: areaValue(room.w * room.h, metersPerCell) },
    {
      label: 'Interior area',
      value: areaValue(innerWidth * innerHeight, metersPerCell),
    },
    { label: 'Doors', value: String(doorCount) },
  ];
}
