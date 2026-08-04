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

  it('the Rooms section lists ids, names, and descriptions', () => {
    const text = renderMarkdown(buildPlan(), 'T');
    expect(text).toContain('## Rooms\n');
    expect(text).toContain('- **A**: LIVING ROOM\n');
    expect(text).toContain('  - The formal gathering room: hearth, sofa.\n');
    expect(text).toContain("  - Margaret's chair.\n");
    expect(text).toContain('- **WEST GALLERY**\n');
  });

  it('a room with no label and no description contributes no bullet (but the room is still counted as unzoned)', () => {
    // Verified directly against Python: `_room_bullets` returns [] for this
    // room, but the "## Rooms" header still appears (with nothing under
    // it) because the room itself is still in the unzoned list — the
    // header's presence depends on room *count*, not bullet output. This
    // is the Python app's actual behavior, ported as-is, not "fixed".
    const plan = new FloorPlan({ cols: 10, rows: 10 });
    plan.addRoom(0, 0, 5, 4); // label="" description=""
    const text = renderMarkdown(plan, 'T');
    expect(text).not.toContain('unnamed room');
    expect(text).toBe('# T\n\n```text\n┌───┐\n│   │\n│   │\n└───┘\n```\n\n## Rooms\n\n');
  });

  it('"(unnamed room)" appears only when the description is set but the label is not', () => {
    const plan = new FloorPlan({ cols: 10, rows: 10 });
    const room = plan.addRoom(0, 0, 5, 4);
    plan.setRoomDescription(room.id, 'A room with no name yet.');
    const text = renderMarkdown(plan, 'T');
    expect(text).toContain('- **(unnamed room)**\n');
    expect(text).toContain('  - A room with no name yet.\n');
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
    expect(text.indexOf('- **B**: FOYER')).toBeLessThan(westIndex); // unzoned first
    expect(text.indexOf('- **WW1**: FORGE')).toBeGreaterThan(westIndex);
  });

  it("a zone's description opens its section", () => {
    const plan = new FloorPlan({ cols: 40, rows: 20 });
    const zone = plan.addZone(0, 0, 14, 10, 'WEST WING');
    plan.setZoneDescription(zone.id, 'The working wing.\nDiscreet production.');
    plan.addRoom(1, 1, 8, 5, '(WW1)\nFORGE');
    const text = renderMarkdown(plan, 'T');
    expect(text).not.toContain('## Rooms'); // nothing unzoned
    const section = text.split('## WEST WING')[1];
    expect(section.indexOf('The working wing.')).toBeLessThan(section.indexOf('- **WW1**: FORGE'));
    expect(section).toContain('Discreet production.');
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
