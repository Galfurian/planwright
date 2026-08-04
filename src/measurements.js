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

function locationName(location) {
  const label = typeof location.label === 'string' ? location.label : '';
  const singleLine = label
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');
  return singleLine || location.symbol || '(unnamed)';
}

/** Nearest regional-map markers, ordered by straight-line tile distance. */
export function nearestLocationRows(plan, location, metersPerCell = null, limit = 5) {
  return plan.locations
    .filter((other) => other.id !== location.id)
    .map((other) => ({
      location: other,
      measurement: measurementBetween([location.x, location.y], [other.x, other.y], metersPerCell),
    }))
    .sort(
      (left, right) =>
        left.measurement.tiles - right.measurement.tiles || left.location.id - right.location.id,
    )
    .slice(0, Math.max(0, limit))
    .map(({ location: other, measurement }) => ({
      id: other.id,
      name: locationName(other),
      tiles: measurement.tiles,
      meters: measurement.meters,
    }));
}

/** Coordinates and nearest neighbors for a selected regional-map marker. */
export function locationStatusSummary(plan, location, metersPerCell = null, limit = 5) {
  const prefix = `Location: x ${location.x}, y ${location.y}`;
  const nearest = nearestLocationRows(plan, location, metersPerCell, limit);
  if (nearest.length === 0) return prefix;

  const neighbors = nearest.map(({ name, tiles, meters }) => {
    const scaled = meters === null ? '' : ` / ${formatMeasurementNumber(meters)} m`;
    return `${name} ${formatMeasurementNumber(tiles)} tiles${scaled}`;
  });
  return `${prefix} · Nearest: ${neighbors.join(' · ')}`;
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
