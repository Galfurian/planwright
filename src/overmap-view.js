import { transitionTargetStatus } from './model.js';
import {
  OVERMAP_CELL_WIDTH,
  OVERMAP_CELL_HEIGHT,
  computeOvermapBounds,
  displayToWorld,
  overmapGridDimensions,
  computeConnectors,
  computeConnectorGeometry,
} from './overmap-geometry.js';

const DRAG_THRESHOLD = 5;

/** Ctrl/pinch+wheel zoom bounds and per-tick factor — mirrors the main
 * canvas's own wheel-zoom convention (Camera.zoomAt in camera.js), even
 * though the overmap zooms by scaling --overmap-cell-w/h directly
 * rather than a CSS transform, since native `overflow: auto` scrolling
 * (this dialog's whole panning mechanism) tracks a transformed
 * descendant's scrollable extent inconsistently across browsers, while
 * an actual grid-track size change is a normal layout change no browser
 * gets wrong. */
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2.5;
const ZOOM_STEP = 1.15;

/** A second click on the same card within this many ms counts as a
 * double-click. render() below tears down and rebuilds every card's DOM
 * node on every single click (selection needs to happen immediately, not
 * just on the eventual second click), so the two clicks of an intended
 * double-click never land on the same DOM node instance — real browsers'
 * native `dblclick` detection can depend on that node identity and
 * silently fail to fire at all when it changes out from under them.
 * Detecting the double-click ourselves, from click *timing* and the
 * clicked map's *name* rather than DOM identity, sidesteps that
 * entirely. 400ms matches typical OS double-click intervals. */
const DOUBLE_CLICK_THRESHOLD_MS = 400;

/**
 * The Overmap: a modal <dialog> (opened/closed exactly like
 * grid-settings-dialog.js) showing every map as a card on a coarse
 * grid, plus an SVG connector layer. Everything happens inline, with
 * no nested popups: click an empty cell for an Add button, click a
 * card to select it (revealing the dialog's own Delete button), drag
 * a card onto an empty cell to move it or onto another card to swap
 * them, click a card's name to rename it in place. `editor` owns
 * every mutation (moveMap/addMap/renameMap/removeMap/swapMaps/
 * switchMap, from Task 4 + swapMaps) — this module never touches
 * `Project` directly.
 *
 * The grid itself is one real, bordered `.overmap-cell` element per
 * world position in the padded bounding box (occupied or empty) — never
 * a painted background standing in for cells that don't exist as DOM
 * elements. A map's `.overmap-card` is a smaller, centered child of its
 * cell, not the grid item itself, so cell borders and card centering
 * are both ordinary CSS, and connector anchors/hit-testing can always
 * be read from the browser's own real layout instead of a parallel
 * pixel formula.
 */
export function wireOvermapView({
  dialog,
  surface,
  connectorLayer,
  deleteButton,
  closeButton,
  editor,
  onSwitchedAway,
  onChange,
}) {
  let dragState = null; // { name, pointerId, cardEl, startClientX, startClientY, dragging }
  let selectedName = null;
  let emptySelection = null; // { col, row } in world coordinates
  let renameEl = null; // the <input> currently replacing a card's name, if any
  let lastClick = null; // { name, time } — the most recent non-drag click, for our own double-click detection
  let zoom = 1; // persists across show()/close() the same way native scroll position does

  function suggestedName(project) {
    let n = 1;
    while (project.getMap(`map${n}`) !== null) n += 1;
    return `map${n}`;
  }

  function commitRename(input, name) {
    const trimmed = input.value.trim();
    if (trimmed !== '' && trimmed !== name) editor.renameMap(name, trimmed);
    renameEl = null;
    render();
    onChange();
  }

  function beginRename(nameEl, name) {
    if (renameEl !== null) return; // one inline rename at a time
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'overmap-card-name-input';
    input.value = name;
    renameEl = input;
    let cancelled = false;
    input.addEventListener('pointerdown', (event) => event.stopPropagation());
    input.addEventListener('click', (event) => event.stopPropagation());
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        input.blur();
      } else if (event.key === 'Escape') {
        cancelled = true;
        renameEl = null;
        render();
      }
    });
    input.addEventListener('blur', () => {
      if (cancelled) return;
      commitRename(input, name);
    });
    nameEl.replaceWith(input);
    input.focus();
    input.select();
  }

  function buildCard(plan, project) {
    const card = document.createElement('div');
    card.className = 'overmap-card';
    if (plan.name === project.active) card.classList.add('active');
    if (plan.name === selectedName) card.classList.add('selected');
    card.dataset.mapName = plan.name;

    const nameEl = document.createElement('div');
    nameEl.className = 'overmap-card-name';
    nameEl.textContent = plan.name;
    nameEl.addEventListener('pointerdown', (event) => event.stopPropagation());
    nameEl.addEventListener('click', (event) => {
      event.stopPropagation();
      beginRename(nameEl, plan.name);
    });
    card.appendChild(nameEl);

    const unresolvedCount = plan.transitions.filter(
      (spot) => transitionTargetStatus(project, plan, spot).status !== 'ok',
    ).length;
    if (unresolvedCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'overmap-card-badge';
      badge.textContent = `${unresolvedCount} unresolved`;
      card.appendChild(badge);
    }

    return card;
  }

  function buildEmptySlotButton() {
    const slot = document.createElement('div');
    slot.className = 'overmap-empty-slot';

    const addButton = document.createElement('button');
    addButton.type = 'button';
    addButton.textContent = 'Add';
    addButton.addEventListener('pointerdown', (event) => event.stopPropagation());
    addButton.addEventListener('click', (event) => {
      event.stopPropagation();
      const { col, row } = emptySelection;
      const name = suggestedName(editor.project);
      emptySelection = null;
      if (editor.addMap(name, col, row)) {
        selectedName = name;
        render();
        onChange();
      } else {
        render();
      }
    });
    slot.appendChild(addButton);
    return slot;
  }

  /** One real `.overmap-cell` per world position — occupied cells get a
   * `.overmap-card` child, the selected empty cell gets the Add-slot
   * child, everything else is just its own bordered box. `data-col`/
   * `data-row` (world coordinates) let every consumer — click handling,
   * drag drop resolution — read a cell's position straight off the DOM
   * element it already has in hand, with no separate coordinate lookup. */
  function buildCell(col, row, displayCol, displayRow, project) {
    const cell = document.createElement('div');
    cell.className = 'overmap-cell';
    cell.style.gridColumn = String(displayCol);
    cell.style.gridRow = String(displayRow);
    cell.dataset.col = String(col);
    cell.dataset.row = String(row);

    const plan = editor.project.mapAtOvermapCell(col, row);
    if (plan !== null) {
      cell.appendChild(buildCard(plan, project));
    } else if (emptySelection !== null && emptySelection.col === col && emptySelection.row === row) {
      cell.appendChild(buildEmptySlotButton());
    }
    return cell;
  }

  function renderConnectors(project, cardRects) {
    connectorLayer.textContent = ''; // connectorLayer is a <g>, never the <svg> root with its <defs>
    for (const connector of computeConnectors(project)) {
      const rectA = cardRects.get(connector.mapA);
      const rectB = cardRects.get(connector.mapB);
      if (!rectA || !rectB) continue;
      const geometry = computeConnectorGeometry(rectA, rectB);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', geometry.d);
      path.setAttribute('class', 'overmap-connector');
      // Direction is shown by which end(s) get an arrowhead — a single
      // shared marker (see index.html), never a transition count: at
      // overview scale, how many transitions share a direction is more
      // detail than the grid needs to convey.
      if (connector.aToB > 0) path.setAttribute('marker-end', 'url(#overmap-arrow)');
      if (connector.bToA > 0) path.setAttribute('marker-start', 'url(#overmap-arrow)');
      connectorLayer.appendChild(path);
    }
  }

  /** A card's current box, in #overmap-surface's own content-box
   * coordinate space — measured directly from the live, already-
   * rendered layout via getBoundingClientRect() rather than recomputed
   * from grid-track math. Used uniformly for connector anchors (static
   * or mid-drag — a dragged card's own live `transform` is already
   * baked into its real rect, so no separate override path is needed)
   * and for drop-target resolution, so a card or cell is always
   * positioned from where it visually, actually is, never from a
   * reconstructed coordinate system that could disagree with reality. */
  function surfaceRelativeRect(el) {
    const elRect = el.getBoundingClientRect();
    const surfaceRect = surface.getBoundingClientRect();
    return {
      x: elRect.left - surfaceRect.left,
      y: elRect.top - surfaceRect.top,
      width: elRect.width,
      height: elRect.height,
    };
  }

  function currentCardRects() {
    const rects = new Map();
    for (const cardEl of surface.querySelectorAll('.overmap-card')) {
      rects.set(cardEl.dataset.mapName, surfaceRelativeRect(cardEl));
    }
    return rects;
  }

  /** The real `.overmap-cell` whose measured box contains (px, py), or
   * null — used for drag-drop resolution, where pointer capture means
   * `event.target` is always the captured surface, not whatever the
   * pointer is actually over. */
  function cellAtPoint(px, py) {
    for (const cellEl of surface.querySelectorAll('.overmap-cell')) {
      const rect = surfaceRelativeRect(cellEl);
      if (px >= rect.x && px < rect.x + rect.width && py >= rect.y && py < rect.y + rect.height) {
        return cellEl;
      }
    }
    return null;
  }

  /** The only thing zoom actually changes: --overmap-cell-w/h, read by
   * both grid-template-columns/rows and every .overmap-cell's implicit
   * track size — a local override on `surface` beats the root-level
   * default app.js sets once at boot. Cell count/positions (world
   * bounds) don't depend on zoom, so a zoom change alone never needs
   * the cell/card DOM rebuilt, only re-measured (see zoomAt below). */
  function applyCellSize() {
    surface.style.setProperty('--overmap-cell-w', `${OVERMAP_CELL_WIDTH * zoom}px`);
    surface.style.setProperty('--overmap-cell-h', `${OVERMAP_CELL_HEIGHT * zoom}px`);
  }

  /** Ctrl/pinch+wheel zoom, keeping the content point under (clientX,
   * clientY) visually fixed. Every pixel distance from #overmap-surface's
   * own origin scales uniformly with zoom (it's the same grid, just
   * bigger/smaller tracks), so the same content point's new scroll
   * offset is just its old one scaled by the zoom ratio, then
   * re-anchored under the still-fixed pointer position. */
  function zoomAt(clientX, clientY, factor) {
    const newZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom * factor));
    if (newZoom === zoom) return;
    const container = surface.parentElement; // #overmap-container — the overflow:auto scroller
    const containerRect = container.getBoundingClientRect();
    const pointerX = clientX - containerRect.left;
    const pointerY = clientY - containerRect.top;
    const contentX = container.scrollLeft + pointerX;
    const contentY = container.scrollTop + pointerY;
    const ratio = newZoom / zoom;
    zoom = newZoom;
    applyCellSize();
    renderConnectors(editor.project, currentCardRects()); // reposition, no DOM rebuild needed
    container.scrollLeft = contentX * ratio - pointerX;
    container.scrollTop = contentY * ratio - pointerY;
  }

  surface.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey) return; // plain/Shift+wheel: native vertical/horizontal scroll, untouched
      event.preventDefault(); // otherwise this would zoom the whole page, not just the overmap
      const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
      zoomAt(event.clientX, event.clientY, factor);
    },
    { passive: false },
  );

  function render() {
    const project = editor.project;
    if (selectedName !== null && project.getMap(selectedName) === null) selectedName = null;
    deleteButton.hidden = selectedName === null;

    const bounds = computeOvermapBounds(project);
    const { gridCols, gridRows } = overmapGridDimensions(bounds);
    applyCellSize();
    surface.style.gridTemplateColumns = `repeat(${gridCols}, var(--overmap-cell-w))`;
    surface.style.gridTemplateRows = `repeat(${gridRows}, var(--overmap-cell-h))`;

    for (const el of Array.from(surface.querySelectorAll('.overmap-cell'))) el.remove();
    for (let displayRow = 1; displayRow <= gridRows; displayRow += 1) {
      for (let displayCol = 1; displayCol <= gridCols; displayCol += 1) {
        const { col, row } = displayToWorld(displayCol, displayRow, bounds);
        surface.appendChild(buildCell(col, row, displayCol, displayRow, project));
      }
    }
    renderConnectors(project, currentCardRects());
  }

  surface.addEventListener('pointerdown', (event) => {
    if (dragState !== null) return;
    const card = event.target.closest('.overmap-card');
    if (card === null) return;
    dragState = {
      name: card.dataset.mapName,
      pointerId: event.pointerId,
      cardEl: card,
      startClientX: event.clientX,
      startClientY: event.clientY,
      dragging: false,
    };
    surface.setPointerCapture(event.pointerId);
  });

  surface.addEventListener('pointermove', (event) => {
    if (dragState === null || event.pointerId !== dragState.pointerId) return;
    const dx = event.clientX - dragState.startClientX;
    const dy = event.clientY - dragState.startClientY;
    if (!dragState.dragging) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      dragState.dragging = true;
      dragState.cardEl.classList.add('dragging');
    }
    // A pure paint-time offset from wherever the card already, truly
    // is — never removed from CSS Grid flow, so there's no coordinate
    // system to reconstruct and no way for this to disagree with the
    // card's real position.
    dragState.cardEl.style.transform = `translate(${dx}px, ${dy}px)`;
    renderConnectors(editor.project, currentCardRects());
  });

  surface.addEventListener('pointerup', (event) => {
    if (dragState === null || event.pointerId !== dragState.pointerId) return;
    const state = dragState;
    dragState = null;
    if (!state.dragging) {
      const now = Date.now();
      const isDoubleClick =
        lastClick !== null &&
        lastClick.name === state.name &&
        now - lastClick.time <= DOUBLE_CLICK_THRESHOLD_MS;
      if (isDoubleClick) {
        lastClick = null;
        const switched = editor.switchMap(state.name);
        if (switched) {
          onSwitchedAway();
          return;
        }
      }
      lastClick = { name: state.name, time: now };
      emptySelection = null;
      selectedName = state.name;
      render();
      return;
    }
    const rect = surfaceRelativeRect(state.cardEl);
    const targetCell = cellAtPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    let changed = false;
    if (targetCell !== null) {
      const col = Number(targetCell.dataset.col);
      const row = Number(targetCell.dataset.row);
      const occupant = editor.project.mapAtOvermapCell(col, row);
      if (occupant === null) {
        changed = editor.moveMap(state.name, col, row);
      } else if (occupant.name !== state.name) {
        changed = editor.swapMaps(state.name, occupant.name);
      }
    }
    state.cardEl.style.transform = ''; // render() rebuilds regardless, but tidy either way
    render(); // commits the new position(s), or (rejected/no valid cell) snaps back
    if (changed) onChange();
  });

  function cancelDrag(event) {
    if (dragState === null || event.pointerId !== dragState.pointerId) return;
    dragState = null;
    render(); // no mutation — snaps back to the committed position
  }
  surface.addEventListener('pointercancel', cancelDrag);
  surface.addEventListener('lostpointercapture', cancelDrag);

  surface.addEventListener('click', (event) => {
    if (event.target.closest('.overmap-card') !== null) return; // handled by pointerup
    if (event.target.closest('.overmap-empty-slot') !== null) return; // handled by its own button
    selectedName = null;
    const cell = event.target.closest('.overmap-cell');
    if (cell === null) {
      emptySelection = null;
      render();
      return; // a click outside any cell (e.g. the surface's own padding)
    }
    const col = Number(cell.dataset.col);
    const row = Number(cell.dataset.row);
    emptySelection = editor.project.isOvermapCellFree(col, row) ? { col, row } : null;
    render();
  });

  deleteButton.addEventListener('click', () => {
    if (selectedName === null) return;
    const name = selectedName;
    // Only clears the selection on success — e.g. a rejected delete of
    // the last remaining map leaves the card selected and the button
    // visible, rather than silently looking like nothing is selected.
    if (editor.removeMap(name)) {
      selectedName = null;
      onChange();
    }
    render();
  });

  closeButton.addEventListener('click', () => dialog.close());

  return {
    show() {
      selectedName = null;
      emptySelection = null;
      lastClick = null;
      dialog.showModal();
      render();
      const activeCard = surface.querySelector('.overmap-card.active');
      if (activeCard !== null) activeCard.scrollIntoView({ block: 'center', inline: 'center' });
    },
    render,
  };
}
