import { describe, it, expect } from 'vitest';
import { FloorPlan, Project } from '../src/model.js';
import { renderMarkdown, markdownExport } from '../src/markdown-export.js';
import { DocumentState } from '../src/document-state.js';

function buildPlan() {
  const plan = new FloorPlan({ cols: 30, rows: 12, name: 'floor0' });
  const hall = plan.addRoom(0, 0, 12, 6, '(A)\nLIVING\nROOM');
  plan.setRoomDescription(hall.id, "The formal gathering room: hearth, sofa.\nMargaret's chair.");
  plan.addRoom(11, 0, 10, 6, 'WEST GALLERY');
  return plan;
}

describe('markdown export', () => {
  it('fences the map as a text block', () => {
    const text = renderMarkdown(buildPlan(), 'Valerius Estate — Floor 0');
    expect(text.startsWith('# Valerius Estate — Floor 0\n')).toBe(true);
    expect(text).toContain('```text\n');
    expect(text.split('```')[1]).toContain('LIVING'); // the map inside the fence
    expect((text.match(/```/g) ?? []).length).toBe(2);
  });

  it('the Rooms section gives each room a heading, identity, geometry, and description', () => {
    const text = renderMarkdown(buildPlan(), 'T');
    expect(text).toContain('## Rooms\n');
    expect(text).toContain('### LIVING ROOM\n');
    expect(text).toContain('- **Identifier:** A\n');
    expect(text).toContain('- **Position:** top-left x=0, y=0; center x=5.5, y=2.5\n');
    expect(text).toContain('- **Bounds (inclusive):** x=0–11, y=0–5\n');
    expect(text).toContain('- **Total size:** 12 × 6 tiles\n');
    expect(text).toContain('- **Interior area:** 40 tiles²\n');
    expect(text).toContain('The formal gathering room: hearth, sofa.\n');
    expect(text).toContain("Margaret's chair.\n");
    expect(text).toContain('### WEST GALLERY\n');
  });

  it('an unnamed room still contributes its useful structural metadata', () => {
    const plan = new FloorPlan({ cols: 10, rows: 10 });
    plan.addRoom(0, 0, 5, 4); // label="" description=""
    const text = renderMarkdown(plan, 'T');
    expect(text).toContain('### (unnamed room)\n');
    expect(text).toContain('- **Total area:** 20 tiles²\n');
    expect(text).toContain('- **Interior area:** 6 tiles²\n');
  });

  it('keeps an unnamed room description as prose below its facts', () => {
    const plan = new FloorPlan({ cols: 10, rows: 10 });
    const room = plan.addRoom(0, 0, 5, 4);
    plan.setRoomDescription(room.id, 'A room with no name yet.');
    const text = renderMarkdown(plan, 'T');
    expect(text).toContain('### (unnamed room)\n');
    expect(text).toContain('- **Wall style:** Single line\n\nA room with no name yet.\n');
  });

  it('zones become sections grouping their rooms', () => {
    const plan = new FloorPlan({ cols: 40, rows: 20 });
    plan.addZone(0, 0, 14, 10, 'WEST WING');
    plan.addRoom(1, 1, 8, 5, '(WW1)\nFORGE');
    plan.addRoom(20, 1, 8, 5, '(B)\nFOYER');
    const text = renderMarkdown(plan, 'T');
    expect(text).toContain('## Rooms\n'); // the unzoned room
    expect(text).toContain('## WEST WING\n');
    const westIndex = text.indexOf('## WEST WING');
    expect(text.indexOf('### FOYER')).toBeLessThan(westIndex); // unzoned first
    expect(text.indexOf('### FORGE')).toBeGreaterThan(westIndex);
    expect(text).toContain('- **Identifier:** WW1');
  });

  it("a zone's description opens its section", () => {
    const plan = new FloorPlan({ cols: 40, rows: 20 });
    const zone = plan.addZone(0, 0, 14, 10, 'WEST WING');
    plan.setZoneDescription(zone.id, 'The working wing.\nDiscreet production.');
    plan.addRoom(1, 1, 8, 5, '(WW1)\nFORGE');
    const text = renderMarkdown(plan, 'T');
    expect(text).not.toContain('## Rooms'); // nothing unzoned
    const section = text.split('## WEST WING')[1];
    expect(section.indexOf('The working wing.')).toBeLessThan(section.indexOf('### FORGE'));
    expect(section).toContain('Discreet production.');
  });

  it('adds scaled dimensions and areas, doors, and wall style', () => {
    const plan = new FloorPlan({ cols: 20, rows: 12 });
    const room = plan.addRoom(2, 2, 5, 4, '(LAB)\nAlchemy Lab');
    plan.setRoomStyle(room.id, 'double');
    plan.toggleDoor(3, 2);
    const text = renderMarkdown(plan, 'T', { metersPerCell: 1.5 });
    expect(text).toContain('- **Position:** top-left x=2, y=2; center x=4, y=3.5');
    expect(text).toContain('- **Total size:** 5 × 4 tiles (7.5 × 6 m)');
    expect(text).toContain('- **Interior size:** 3 × 2 tiles (4.5 × 3 m)');
    expect(text).toContain('- **Total area:** 20 tiles² (45 m²)');
    expect(text).toContain('- **Interior area:** 6 tiles² (13.5 m²)');
    expect(text).toContain('- **Doors:** 1');
    expect(text).toContain('- **Wall style:** Double line');
  });

  it('rooms appear in reading order', () => {
    const plan = new FloorPlan({ cols: 30, rows: 20 });
    plan.addRoom(0, 8, 5, 4, '(B)\nLOWER');
    plan.addRoom(0, 0, 5, 4, '(A)\nUPPER');
    const text = renderMarkdown(plan, 'T');
    expect(text.indexOf('UPPER')).toBeLessThan(text.indexOf('LOWER'));
  });
});

describe('optional scale line', () => {
  it('renderMarkdown includes a scale line when metersPerCell is given', () => {
    const plan = new FloorPlan({ cols: 6, rows: 4 });
    const text = renderMarkdown(plan, 'estate', { metersPerCell: 1.5 });
    expect(text).toContain('Scale: 1 cell ≈ 1.5 m');
  });

  it('renderMarkdown omits the scale line when metersPerCell is absent (existing behavior unchanged)', () => {
    const plan = new FloorPlan({ cols: 6, rows: 4 });
    const text = renderMarkdown(plan, 'estate');
    expect(text).not.toContain('Scale:');
  });

  it('markdownExport includes the scale whenever metersPerCell is set, regardless of showScale', () => {
    const project = Project.new(6, 4, 'floor0');
    const documentState = new DocumentState('estate');
    project.metersPerCell = 2;
    project.showScale = false; // the on-canvas ruler is off — export still gets the fact
    expect(markdownExport(project, documentState).content).toContain('Scale: 1 cell ≈ 2 m');
    project.showScale = true;
    expect(markdownExport(project, documentState).content).toContain('Scale: 1 cell ≈ 2 m');
  });

  it('markdownExport omits the scale entirely when metersPerCell is unset', () => {
    const project = Project.new(6, 4, 'floor0');
    const documentState = new DocumentState('estate');
    expect(markdownExport(project, documentState).content).not.toContain('Scale:');
  });
});

describe('location sections', () => {
  it('exports locations in reading order with named headings and descriptions', () => {
    const plan = new FloorPlan({ cols: 30, rows: 12 });
    plan.addLocation(10, 7, "Ren's\nHome", '@', 'above', 'A warm cottage.\nVisitors welcome.');
    plan.addLocation(4, 2, 'Northwatch', '^', 'below', 'An old signal tower.');
    const text = renderMarkdown(plan, 'Regional Map');

    expect(text).toContain('| Location | Marker | X | Y |');
    expect(text).toContain('| Northwatch | `^` | 4 | 2 |');
    expect(text).toContain("| Ren's Home | `@` | 10 | 7 |");
    expect(text).toContain(
      '### Northwatch\n\n- **Coordinates:** x=4, y=2\n- **Nearest locations:**\n' +
        "  - Ren's Home — 7.81 tiles\n\nAn old signal tower.",
    );
    expect(text).toContain(
      "### Ren's Home\n\n- **Coordinates:** x=10, y=7\n- **Nearest locations:**\n" +
        '  - Northwatch — 7.81 tiles\n\nA warm cottage.\nVisitors welcome.',
    );
    expect(text).toContain(
      'Coordinates identify zero-based cell centers. The origin `(0, 0)` is the top-left',
    );
    expect(text.indexOf('### Northwatch')).toBeLessThan(text.indexOf("### Ren's Home"));
  });

  it('uses a stable heading for an unlabeled location and omits the section when none exist', () => {
    const empty = new FloorPlan({ cols: 6, rows: 4 });
    expect(renderMarkdown(empty, 'Empty')).not.toContain('## Locations');

    empty.addLocation(2, 2, '', '@', 'above', 'Name unknown.');
    const text = renderMarkdown(empty, 'Mapped');
    expect(text).toContain('| (unnamed location) | `@` | 2 | 2 |');
    expect(text).toContain(
      '### (unnamed location)\n\n- **Coordinates:** x=2, y=2\n' +
        '- **Nearest locations:** none\n\nName unknown.\n',
    );
  });

  it('includes scaled nearest-five distances without emitting every pair', () => {
    const plan = new FloorPlan({ cols: 40, rows: 20 });
    plan.addLocation(10, 10, 'Center');
    for (let offset = 1; offset <= 6; offset++) {
      plan.addLocation(10 + offset, 10, `Place ${offset}`);
    }
    const text = renderMarkdown(plan, 'Scaled', { metersPerCell: 2 });
    const centerStart = text.indexOf('### Center');
    const nextSection = text.indexOf('### Place 1', centerStart);
    const centerSection = text.slice(centerStart, nextSection);
    expect(centerSection).toContain('  - Place 1 — 1 tiles (2 m)');
    expect(centerSection).toContain('  - Place 5 — 5 tiles (10 m)');
    expect(centerSection).not.toContain('Place 6');
    expect(centerSection.match(/^ {2}- Place/gm)).toHaveLength(5);
  });

  it('escapes table separators in labels and marker symbols', () => {
    const plan = new FloorPlan({ cols: 10, rows: 10 });
    plan.addLocation(2, 2, 'Gate | West', '|');
    plan.addLocation(5, 5, 'Backtick', '`');
    const text = renderMarkdown(plan, 'Escaped');
    expect(text).toContain('| Gate \\| West | `\\|` | 2 | 2 |');
    expect(text).toContain('| Backtick | `` ` `` | 5 | 5 |');
  });
});

describe('markdownExport with an explicit plan', () => {
  it('exports a non-active map without switching to it', () => {
    const project = Project.new(6, 4, 'floor0');
    project.addMap('garden', 6, 4);
    const garden = project.getMap('garden');
    garden.addRoom(0, 0, 4, 3, '(A)\nGARDEN ROOM');
    const documentState = new DocumentState('estate');
    const { filename, content } = markdownExport(project, documentState, garden);
    expect(filename).toBe('estate.garden.md');
    expect(content).toContain('# estate — garden');
    expect(content).toContain('GARDEN ROOM');
    expect(project.active).toBe('floor0'); // untouched
  });
});
