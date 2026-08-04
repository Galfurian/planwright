# Planwright

A browser-based editor for drawing aligned floor plans and exporting them as
Unicode box-drawing text. Rooms are first-class objects: they can be moved,
resized, renamed, and edited from an info panel. A project can hold several
maps connected by transitions, arranged spatially in an Overmap view.

No build step, no framework — plain ES modules loaded directly by the
browser.

## Layout

```
src/
  model.js                  the data model: Room, Door, WallSegment, TextNote,
                             Location, Transition, Zone, FloorPlan, Project
  project-codec.js          JSON (de)serialization + validation
  camera.js                 pan/zoom camera mapping cells to viewport pixels
  history.js                undo/redo snapshots
  editor.js                 pure editor state machine: modes, selection,
                             gestures, field editing, map/transition commands
  grid.js                   the DOM grid: incremental redraw, pointer events
  render.js                 model -> Unicode box-drawing text
  ascii-export.js           ASCII export
  markdown-export.js        Markdown export (lore-style page)
  document-controller.js    New/Open/Save/Save As/Export orchestration,
                             dirty tracking, busy guard
  document-state.js         current file's stem/name bookkeeping
  file-io.js                File System Access API + <input>/download fallback
  draft-store.js            localStorage draft recovery
  restore-initial-document.js
  confirm-dialog.js         reusable confirmation dialog
  grid-settings-dialog.js   canvas size / cell size / scale dialog
  map-dialog.js             New Map / Rename Map dialog
  overmap-geometry.js       pure coordinate/connector math for the Overmap
  overmap-view.js           the Overmap: draggable map cards, connectors
  paint-palette.js          the Brush's symbol palette data (box-drawing,
                             shading, themed sets)
  measurements.js           ruler geometry and scaled room measurements
  app.js                    DOM wiring: toolbar, shortcuts, info panel
tests/          unit tests (Vitest)
index.html
style.css
```

## Running it

Browsers block cross-file ES module imports under `file://`, so this must
be served over HTTP:

```bash
python3 -m http.server
# or: npx serve
```

Then open `http://localhost:8000/` in a browser.

## Development

```bash
npm install
npm run check   # format check + lint + tests
```

## Main controls

Every toolbar button with a keyboard shortcut shows it as a small
caption under its icon.

| Key                        | Action                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `S`                        | Select mode: click a room, wall, door, note, or transition to select it             |
|                            | Drag a room's inside to move it; drag its border to resize it                       |
| Mouse wheel                | Zoom the content                                                                    |
| `F`                        | Fit the whole plan in the window                                                    |
| `Del` / `Backspace`        | Delete the selection                                                                |
| Middle-click               | Delete whatever's at that cell, no selection needed                                 |
| `B`                        | Drag opposite corners to draw a new room                                            |
| `W`                        | Drag a horizontal or vertical standalone wall segment                               |
| `D`                        | Click a room wall to toggle a door                                                  |
| `T`                        | Click to place free text                                                            |
| `L`                        | Place a labeled map location with a selectable marker                               |
| `M`                        | Drag a ruler between two cells                                                      |
| `P`                        | Drag a transition area linking tiles to another map                                 |
| Double-click a transition  | Travel to its target map                                                            |
| `U`                        | Brush: click or drag to stamp the selected palette symbol                           |
| `Ctrl+Z` / `Ctrl+Y`        | Undo / redo                                                                         |
| `Ctrl+O`                   | Open a project                                                                      |
| `Ctrl+S`                   | Save                                                                                |
| `Ctrl+Shift+S`             | Save As                                                                             |
| `PageUp` / `PageDown`      | Cycle to the previous/next map                                                      |
| `V`                        | Multi-select: drag or click to select a filtered batch of objects                   |
| `Ctrl+C` / `Ctrl+V`        | Copy the current selection / paste it, following the mouse until a click commits it |
| **Overmap** toolbar button | Toggle the spatial multi-map view                                                   |

Doors (`D`) can be toggled on a room wall or a standalone wall segment
(`W`) alike.

Middle-click deletes in every mode, not just Select: whatever's under the
cursor goes, in the same order render.js draws on top — a painted glyph
first, then a location, a door, and finally the topmost remaining object —
with no prior selection required.

New rooms (`B`) start with single-line walls and immediately show their
ordinary object panel after drawing; its "Line style" dropdown can redraw
the selected room with single or double lines. Wall mode (`W`) retains a
small line-style panel for choosing how the next standalone segment is
drawn. Where a single-style and a double-style wall meet, the junction
renders with the matching Unicode mixed-weight character (e.g. `╞`, `╒`)
automatically, the same way two single-style walls already merge into a
plain `├` or `┬`.

## Measuring

The **Measure** tool (`M`, or the `↔` toolbar button) drags a straight ruler
between two cell centers and leaves its raster line highlighted after release.
The status bar reports straight-line distance in tiles plus horizontal and
vertical tile offsets. When Grid Settings defines meters per cell, the same
readout also includes the real-world distance in meters. Measurements are
temporary editor state: they are not saved or exported.

## Locations

The **Location** tool (`L`, or the `@` toolbar button) places a default `@`
marker and immediately shows its ordinary object panel. From there, edit
its label and description, choose from the categorized visual marker
palette, and put the label above or below the marker. The picker includes
every Brush palette—nature, water, vegetation, terrain, dungeons, buildings,
box drawing, and shading—plus a large dedicated set for settlements,
natural features, routes, notable sites, and factions. Glyph names appear
only as optional tooltips; the location's own label defines its meaning.
The label is centered automatically. All categories remain visible in one
continuous list; widen the sidebar from its left divider to fit more symbols
per row. The status bar shows a selected marker's map coordinates and its five
nearest locations, including real-world distances when a scale is configured.
The same nearest-five readout appears in the Location panel immediately above
the marker-symbol palette and refreshes whenever a marker moves.

A location's marker and label select, move, delete, undo, save, and export as
one object. Its same object panel remains available in Location mode and
Select mode. Label fields for rooms, transitions, and locations accept forced
line breaks with Enter (or Shift+Enter); each line is centered within its
object. Locations render above ordinary map structure; an intentional Brush
stamp remains the topmost layer. Markdown exports also collect them under
`## Locations`, with one named subsection and description per marker.

## Maps and transitions

A project holds any number of named maps in one JSON file. The **File**
menu creates/opens/saves projects; the **Overmap** view (toggle button in
the toolbar) shows every map as a draggable card positioned on a coarse
grid, connected by curved lines wherever a transition links two maps. From
there you can create, rename, move, and delete maps, each gated by a
confirmation when deleting one with inbound transitions pointing at it.

A **transition** (`P`, drag any set of tiles) links that area to another
map by name. It shows as a violet-tinted overlay in the editor — that
tint is editor-only, never exported — with an optional label centered
inside it; the label _does_ show up in the exported ASCII/Markdown, the
same as a room label or free text, and is never drawn over a wall/door
already there. Select an area to edit its target map and label in the
info panel; double-click it (or use the panel's "Go to map" button) to
jump to that map. Renaming or deleting a map keeps every transition that
pointed at it in sync.

## Painting

The **Brush** (`U`) stamps a single character onto the grid, freeform —
click or drag to paint a stroke, one undo step per stroke. The sidebar
shows every named set in one continuous categorized list (box-drawing
single/heavy/dashed/arcs & diagonals/double lines, shading blocks, or a
themed Nature/Dungeon/Buildings symbol set), with small square buttons for
each symbol and a dedicated Eraser. The whole sidebar scrolls as one surface
and can be resized from its left divider. The
box-drawing sets deliberately exclude every character that mixes a light
and a heavy line in one glyph (only pure-light, pure-heavy, or pure-
double glyphs are offered) — those mixed-weight junctions aren't
something the Brush composes automatically, unlike the single/double
mix Room and Wall produce on their own (see "Main controls" above).
Unlike everything else on the map, a painted glyph always overwrites
whatever was already there — a wall, a door, a room label, even a
transition label — and is part of the exported ASCII/Markdown, the same
as a wall.

## Multi-select

The **Multi-select** tool (`V`) selects more than one thing at once. The
sidebar shows a checkbox per category — Rooms, Walls, Notes, Transitions,
Locations, Doors, Painted symbols — all checked by default, plus Select
All/Select None. Drag a rectangle to select everything enabled that falls
inside it; click to select just the topmost matching thing under the
cursor (paint, then a location marker, then a door, then the topmost
remaining object). Shift+drag or Shift+click adds to the current
selection instead of replacing it. `Del`/`Backspace` deletes the whole
batch as one undo step.

`Ctrl+C` copies whatever's currently selected — a single object picked
in Select mode, or a Multi-select batch — to the clipboard; `Ctrl+V`
shows a preview of the copied group following the mouse until a
left-click commits it at that position (`Escape`, right-click, or
switching mode/map cancels it instead). Doors are excluded from the
clipboard — a copied door only makes sense bundled with its room/wall,
which already rides along automatically when that room/wall is part of
the copied group.

## Markdown export

**Export Markdown** writes a lore-style page — the map inside a fenced
code block followed by room/zone sections and, when present, `## Locations`.
Rooms and locations use named `###` subsections with prose descriptions. Room
sections report their identifier, top-left and center coordinates, bounds,
total and interior dimensions and areas, attached-door count, and wall style;
meter and square-meter equivalents are included when scale is configured.
Location exports also include a compact
coordinate index, the map's coordinate convention, and five precomputed nearest
neighbors per marker. This lets an LLM estimate arbitrary straight-line
distances without exporting every possible location pair. Descriptions are
edited in the info panel, saved in the project JSON, and never drawn on the
map. An optional meters-per-cell scale (Grid Settings) is included near the
top. **Export Markdown (All Maps)** (File menu) writes every map's page in
one action, into a chosen directory, instead of switching to each map and
exporting individually.

## The info panel

Selecting an object shows its editable fields — a room's ID/name/
description, a transition's target map, free text, and so on — driven by
a declarative field spec per object kind. Fields commit on blur/Enter and
participate in undo/redo as a single atomic step.

A selected room also shows a compact **Room facts** block with total and
interior dimensions, total and interior area, and attached door count. Tile
dimensions remain visible at all times; with meters per cell configured, the
same rows add meter dimensions and square-meter areas.

## Notes

- The JSON project file is the editable source of truth. ASCII/Markdown
  exports are one-way, for publishing elsewhere.
- Grid Settings (toolbar) controls canvas size, cell width/height (with a
  "square cells" toggle), and an optional meters-per-cell scale shown on
  the canvas and in Markdown export.
- An in-progress draft is kept in `localStorage` and restored on reload,
  including its dirty state, so a crash or accidental close doesn't
  silently look like everything was saved.
- Run `npm run check` for the full gate: Prettier format check, ESLint,
  and the Vitest suite.
