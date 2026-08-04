/**
 * Markdown (.md) export: a lore-style page — the map in a ```text fence,
 * unzoned rooms under ## Rooms, then one ## section per zone opened by the
 * zone's description. Ports render_markdown/save_markdown from
 * src/planwright/ascii_io.py exactly, including the room-omission rule.
 */

import { renderAscii } from './render.js';
import { splitLabel } from './model.js';
import { formatMeasurementNumber, nearestLocationRows } from './measurements.js';

function roomBullets(room) {
  if (!room.label && !room.description) return [];
  const [ident, rawName] = splitLabel(room.label);
  const name = rawName.split('\n').filter(Boolean).join(' ');
  let lines;
  if (ident && name) {
    lines = [`- **${ident}**: ${name}`];
  } else if (ident || name) {
    lines = [`- **${ident || name}**`];
  } else {
    lines = ['- **(unnamed room)**'];
  }
  for (const descriptionLine of room.description.split('\n')) {
    if (descriptionLine.trim()) lines.push(`  - ${descriptionLine}`);
  }
  return lines;
}

function locationName(location) {
  return location.label.split('\n').filter(Boolean).join(' ').trim() || '(unnamed location)';
}

function tableCell(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function markerCode(symbol) {
  const escaped = symbol.replace(/\|/g, '\\|');
  if (escaped.includes('`')) return `\`\` ${escaped} \`\``;
  return `\`${escaped}\``;
}

function nearestDistance(tiles, meters) {
  const scaled = meters === null ? '' : ` (${formatMeasurementNumber(meters)} m)`;
  return `${formatMeasurementNumber(tiles)} tiles${scaled}`;
}

function appendLocationSections(lines, plan, locations, metersPerCell) {
  if (!locations.length) return;
  lines.push(
    '',
    '## Locations',
    '',
    '*Coordinates identify zero-based cell centers. The origin `(0, 0)` is the top-left; ' +
      'X increases right/east and Y increases down/south. Distances are straight-line estimates.*',
    '',
    '| Location | Marker | X | Y |',
    '|---|:---:|---:|---:|',
  );
  for (const location of locations) {
    lines.push(
      `| ${tableCell(locationName(location))} | ${markerCode(location.symbol)} | ` +
        `${location.x} | ${location.y} |`,
    );
  }

  for (const location of locations) {
    const name = locationName(location);
    lines.push('', `### ${name}`, '', `- **Coordinates:** x=${location.x}, y=${location.y}`);
    const nearest = nearestLocationRows(plan, location, metersPerCell, 5);
    if (nearest.length === 0) {
      lines.push('- **Nearest locations:** none');
    } else {
      lines.push('- **Nearest locations:**');
      for (const row of nearest) {
        lines.push(`  - ${row.name} — ${nearestDistance(row.tiles, row.meters)}`);
      }
    }
    const description = location.description.trim();
    if (description) lines.push('', ...description.split('\n'));
  }
}

export function renderMarkdown(plan, title, { metersPerCell = null } = {}) {
  const lines = [`# ${title}`];
  if (metersPerCell !== null) {
    lines.push('', `*Scale: 1 cell ≈ ${metersPerCell} m*`);
  }
  lines.push('', '```text', renderAscii(plan).replace(/\n+$/, ''), '```');
  const rooms = [...plan.rooms].sort((a, b) => a.y - b.y || a.x - b.x);
  const unzoned = rooms.filter((room) => !plan.zoneOfRoom(room));
  if (unzoned.length) {
    lines.push('', '## Rooms', '');
    for (const room of unzoned) lines.push(...roomBullets(room));
  }
  const zoneNames = [];
  const sortedZones = [...plan.zones].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const zone of sortedZones) {
    if (zone.name && !zoneNames.includes(zone.name)) zoneNames.push(zone.name);
  }
  for (const zoneName of zoneNames) {
    const members = rooms.filter((room) => plan.zoneOfRoom(room) === zoneName);
    if (!members.length) continue;
    lines.push('', `## ${zoneName}`, '');
    const description = plan.zoneDescription(zoneName);
    if (description) {
      lines.push(...description.split('\n'));
      lines.push('');
    }
    for (const room of members) lines.push(...roomBullets(room));
  }
  const locations = [...plan.locations].sort((a, b) => a.y - b.y || a.x - b.x);
  appendLocationSections(lines, plan, locations, metersPerCell);
  return `${lines.join('\n')}\n`;
}

/** Returns { filename, content } for `plan`'s Markdown export — the
 * active map by default, or an explicit one (e.g. exportMarkdownAll
 * exporting every map without switching the active one in between). */
export function markdownExport(project, documentState, plan = project.activeMap) {
  return {
    filename: documentState.exportName(project, '.md', plan),
    content: renderMarkdown(plan, documentState.markdownTitle(project, plan), {
      metersPerCell: project.metersPerCell,
    }),
  };
}
