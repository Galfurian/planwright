import { transitionTargetStatus } from './model.js';
import {
  OVERMAP_CARD_WIDTH,
  OVERMAP_CARD_HEIGHT,
  OVERMAP_GRID_GAP,
  computeOvermapBounds,
  worldToDisplay,
  displayToWorld,
  overmapGridDimensions,
  pixelToDisplayCell,
  computeConnectors,
  computeConnectorGeometry,
} from './overmap-geometry.js';

const DRAG_THRESHOLD = 5;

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
  let dragState = null; // { name, pointerId, cardEl, startClientX, startClientY, originX, originY, dragging }
  let selectedName = null;
  let emptySelection = null; // { col, row } in world coordinates
  let renameEl = null; // the <input> currently replacing a card's name, if any
  let lastClick = null; // { name, time } — the most recent non-drag click, for our own double-click detection

  function trackW() {
    return OVERMAP_CARD_WIDTH + OVERMAP_GRID_GAP;
  }
  function trackH() {
    return OVERMAP_CARD_HEIGHT + OVERMAP_GRID_GAP;
  }

  function cardPixelOrigin(displayCol, displayRow) {
    return { x: (displayCol - 1) * trackW(), y: (displayRow - 1) * trackH() };
  }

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

  function buildCard(plan, project, bounds) {
    const { displayCol, displayRow } = worldToDisplay(plan.overmapCol, plan.overmapRow, bounds);
    const card = document.createElement('div');
    card.className = 'overmap-card';
    if (plan.name === project.active) card.classList.add('active');
    if (plan.name === selectedName) card.classList.add('selected');
    card.dataset.mapName = plan.name;
    card.style.gridColumn = String(displayCol);
    card.style.gridRow = String(displayRow);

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

  function buildEmptySlot(bounds) {
    if (emptySelection === null) return null;
    const { displayCol, displayRow } = worldToDisplay(
      emptySelection.col,
      emptySelection.row,
      bounds,
    );
    const origin = cardPixelOrigin(displayCol, displayRow);
    const slot = document.createElement('div');
    slot.className = 'overmap-empty-slot';
    slot.style.left = `${origin.x}px`;
    slot.style.top = `${origin.y}px`;
    slot.style.width = `${OVERMAP_CARD_WIDTH}px`;
    slot.style.height = `${OVERMAP_CARD_HEIGHT}px`;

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

  function renderConnectors(project, cardRects, overrideName = null, overrideRect = null) {
    connectorLayer.textContent = ''; // connectorLayer is a <g>, never the <svg> root with its <defs>
    for (const connector of computeConnectors(project)) {
      const rectA = connector.mapA === overrideName ? overrideRect : cardRects.get(connector.mapA);
      const rectB = connector.mapB === overrideName ? overrideRect : cardRects.get(connector.mapB);
      if (!rectA || !rectB) continue;
      const geometry = computeConnectorGeometry(rectA, rectB);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', geometry.d);
      path.setAttribute('class', 'overmap-connector');
      if (connector.aToB > 0) path.setAttribute('marker-end', 'url(#overmap-arrow-end)');
      if (connector.bToA > 0) path.setAttribute('marker-start', 'url(#overmap-arrow-start)');
      connectorLayer.appendChild(path);
      if (connector.aToB > 1) appendBadge(geometry.pointAt(0.85), connector.aToB);
      if (connector.bToA > 1) appendBadge(geometry.pointAt(0.15), connector.bToA);
    }
  }

  function appendBadge(point, count) {
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    text.setAttribute('x', String(point.x));
    text.setAttribute('y', String(point.y));
    text.setAttribute('class', 'overmap-connector-badge');
    text.textContent = `×${count}`;
    connectorLayer.appendChild(text);
  }

  function currentCardRects(bounds) {
    const rects = new Map();
    for (const plan of editor.project.maps) {
      const { displayCol, displayRow } = worldToDisplay(plan.overmapCol, plan.overmapRow, bounds);
      const origin = cardPixelOrigin(displayCol, displayRow);
      rects.set(plan.name, {
        x: origin.x,
        y: origin.y,
        width: OVERMAP_CARD_WIDTH,
        height: OVERMAP_CARD_HEIGHT,
      });
    }
    return rects;
  }

  function render() {
    const project = editor.project;
    if (selectedName !== null && project.getMap(selectedName) === null) selectedName = null;
    deleteButton.hidden = selectedName === null;

    const bounds = computeOvermapBounds(project);
    const { gridCols, gridRows } = overmapGridDimensions(bounds);
    surface.style.width = `${gridCols * OVERMAP_CARD_WIDTH + (gridCols - 1) * OVERMAP_GRID_GAP}px`;
    surface.style.height = `${gridRows * OVERMAP_CARD_HEIGHT + (gridRows - 1) * OVERMAP_GRID_GAP}px`;

    for (const el of Array.from(surface.querySelectorAll('.overmap-card, .overmap-empty-slot'))) {
      el.remove();
    }
    for (const plan of project.maps) {
      surface.appendChild(buildCard(plan, project, bounds));
    }
    const slot = buildEmptySlot(bounds);
    if (slot !== null) surface.appendChild(slot);
    renderConnectors(project, currentCardRects(bounds));
  }

  /** A card/slot's current box, in #overmap-surface's own content-box
   * coordinate space — measured directly from the live, already-
   * rendered layout via getBoundingClientRect() rather than recomputed
   * from grid-track math. Used for both the live drag preview and the
   * final drop calculation, so the dragged card is always positioned
   * from where it visually, actually is, never from a reconstructed
   * coordinate system that could disagree with reality. */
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
    // card's real position (unlike the previous position: absolute +
    // left/top approach, which took the card out of Grid's implicit-
    // track accounting entirely — able to shift how the grid laid out
    // its *remaining* tracks against the surface's fixed size, an
    // effect that scaled with how far the dragged card's own grid
    // line was from the rest, exactly matching the reported bug).
    dragState.cardEl.style.transform = `translate(${dx}px, ${dy}px)`;
    const bounds = computeOvermapBounds(editor.project);
    renderConnectors(
      editor.project,
      currentCardRects(bounds),
      dragState.name,
      surfaceRelativeRect(dragState.cardEl),
    );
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
    const cell = pixelToDisplayCell(rect.x + rect.width / 2, rect.y + rect.height / 2);
    let changed = false;
    if (cell !== null) {
      const bounds = computeOvermapBounds(editor.project);
      const { col, row } = displayToWorld(cell.displayCol, cell.displayRow, bounds);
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
    const rect = surface.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const cell = pixelToDisplayCell(px, py);
    if (cell === null) {
      emptySelection = null;
      render();
      return; // a gap click
    }
    const bounds = computeOvermapBounds(editor.project);
    const { col, row } = displayToWorld(cell.displayCol, cell.displayRow, bounds);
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
