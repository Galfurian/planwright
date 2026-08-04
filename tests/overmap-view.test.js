// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Project } from '../src/model.js';
import { Editor } from '../src/editor.js';
import { wireOvermapView } from '../src/overmap-view.js';
import {
  OVERMAP_CARD_WIDTH,
  OVERMAP_CARD_HEIGHT,
  OVERMAP_GRID_GAP,
} from '../src/overmap-geometry.js';

// jsdom performs no real layout, so getBoundingClientRect() always
// returns zeros — but overmap-view.js's drag preview/drop now measures
// live rendered positions via getBoundingClientRect() rather than
// reconstructing them from grid-track math (see surfaceRelativeRect's
// own comment: a reimplementation-vs-reality mismatch is exactly what
// caused a real drag-start jump bug). This mock reproduces what a real
// browser would report for the #overmap-surface CSS Grid layout
// (style.css's #overmap-surface: grid-auto-columns/rows sized to
// OVERMAP_CARD_WIDTH/HEIGHT, gap: OVERMAP_GRID_GAP), including a
// dragging card's base grid position plus its live `transform:
// translate(dx, dy)` offset — never position: absolute + left/top,
// which the real implementation no longer uses either — so drag tests
// keep exercising the same pixel math a real browser would produce.
function mockGetBoundingClientRect() {
  Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'overmap-surface') {
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    }
    const col = Number(this.style.gridColumn);
    const row = Number(this.style.gridRow);
    let x = (col - 1) * (OVERMAP_CARD_WIDTH + OVERMAP_GRID_GAP);
    let y = (row - 1) * (OVERMAP_CARD_HEIGHT + OVERMAP_GRID_GAP);
    const match = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(this.style.transform || '');
    if (match !== null) {
      x += Number(match[1]);
      y += Number(match[2]);
    }
    return {
      left: x,
      top: y,
      right: x + OVERMAP_CARD_WIDTH,
      bottom: y + OVERMAP_CARD_HEIGHT,
      width: OVERMAP_CARD_WIDTH,
      height: OVERMAP_CARD_HEIGHT,
    };
  };
}

function buildDom() {
  document.body.innerHTML = `
    <dialog id="overmap-dialog">
      <div id="overmap-container">
        <div id="overmap-surface">
          <svg><g id="overmap-connectors"></g></svg>
        </div>
      </div>
      <button type="button" id="overmap-delete-btn" hidden>Delete</button>
      <button type="button" id="overmap-close-btn">Close</button>
    </dialog>
  `;
  window.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  window.HTMLElement.prototype.setPointerCapture = function () {};
  window.HTMLElement.prototype.releasePointerCapture = function () {};
  Element.prototype.scrollIntoView = function () {}; // jsdom doesn't implement it
  mockGetBoundingClientRect();
  return {
    dialog: document.getElementById('overmap-dialog'),
    surface: document.getElementById('overmap-surface'),
    connectorLayer: document.getElementById('overmap-connectors'),
    deleteButton: document.getElementById('overmap-delete-btn'),
    closeButton: document.getElementById('overmap-close-btn'),
  };
}

window.PointerEvent = class PointerEvent extends Event {
  constructor(type, props = {}) {
    super(type, props);
    this.pointerId = props.pointerId || 1;
    this.clientX = props.clientX || 0;
    this.clientY = props.clientY || 0;
  }
};

function pointerEvent(type, { pointerId = 1, clientX = 0, clientY = 0 } = {}) {
  return new PointerEvent(type, { pointerId, clientX, clientY, bubbles: true });
}

describe('wireOvermapView', () => {
  let dom;
  let editor;
  let onSwitchedAway;
  let onChange;
  let overmapView;

  beforeEach(() => {
    dom = buildDom();
    editor = new Editor(Project.new(10, 10, 'a'));
    editor.project.addMap('b', 10, 10, { overmapCol: 1, overmapRow: 0 });
    onSwitchedAway = vi.fn();
    onChange = vi.fn();
    overmapView = wireOvermapView({
      ...dom,
      editor,
      onSwitchedAway,
      onChange,
    });
  });

  it('renders one card per map, with the active map marked', () => {
    overmapView.render();
    const cards = dom.surface.querySelectorAll('.overmap-card');
    expect(cards.length).toBe(2);
    const namesToActive = new Map(
      Array.from(cards).map((card) => [card.dataset.mapName, card.classList.contains('active')]),
    );
    expect(namesToActive.get('a')).toBe(true);
    expect(namesToActive.get('b')).toBe(false);
  });

  it('clicking a card selects it (without switching) and reveals the Delete button', () => {
    overmapView.render();
    const cardB = dom.surface.querySelector('.overmap-card[data-map-name="b"]');
    cardB.dispatchEvent(pointerEvent('pointerdown', { clientX: 10, clientY: 10 }));
    cardB.dispatchEvent(pointerEvent('pointerup', { clientX: 10, clientY: 10 })); // no movement -> a click
    expect(editor.project.active).toBe('a'); // unchanged — a click only selects
    expect(onSwitchedAway).not.toHaveBeenCalled();
    expect(dom.deleteButton.hidden).toBe(false);
    // render() rebuilt the card list — re-query rather than reuse the
    // stale, now-detached `cardB` reference.
    const rebuiltCardB = dom.surface.querySelector('.overmap-card[data-map-name="b"]');
    expect(rebuiltCardB.classList.contains('selected')).toBe(true);
  });

  it('clicking empty background clears the selection and hides Delete', () => {
    overmapView.render();
    const cardA = dom.surface.querySelector('.overmap-card[data-map-name="a"]');
    cardA.dispatchEvent(pointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    cardA.dispatchEvent(pointerEvent('pointerup', { clientX: 0, clientY: 0 }));
    expect(dom.deleteButton.hidden).toBe(false);
    // A gap click, well outside the grid entirely.
    dom.surface.dispatchEvent(
      new MouseEvent('click', { clientX: 9999, clientY: 9999, bubbles: true }),
    );
    expect(dom.deleteButton.hidden).toBe(true);
  });

  describe('double-click detection (own timing/name check, not the native dblclick event)', () => {
    // render() rebuilds every card's DOM node on every single click (see
    // its own call inside the pointerup handler) — so the two clicks of
    // a real double-click never land on the same DOM node instance,
    // which is exactly the situation that used to make a real browser's
    // native `dblclick` event silently fail to fire. Always re-query the
    // card fresh before each click here, the same way a real click's
    // hit-testing would, to exercise that path honestly.
    function clickFreshCard(name, clientX = 10, clientY = 10) {
      const card = dom.surface.querySelector(`.overmap-card[data-map-name="${name}"]`);
      card.dispatchEvent(pointerEvent('pointerdown', { clientX, clientY }));
      card.dispatchEvent(pointerEvent('pointerup', { clientX, clientY }));
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('two quick clicks on the same card switch to it and call onSwitchedAway', () => {
      overmapView.render();
      clickFreshCard('b');
      vi.advanceTimersByTime(100); // well inside the double-click window
      clickFreshCard('b');
      expect(editor.project.active).toBe('b');
      expect(onSwitchedAway).toHaveBeenCalledTimes(1);
    });

    it('two clicks spaced further apart than the threshold are two separate single clicks, not a switch', () => {
      overmapView.render();
      clickFreshCard('b');
      vi.advanceTimersByTime(1000); // well past the double-click window
      clickFreshCard('b');
      expect(editor.project.active).toBe('a'); // never switched
      expect(onSwitchedAway).not.toHaveBeenCalled();
    });

    it('quick clicks on two different cards do not count as a double-click on either', () => {
      overmapView.render();
      clickFreshCard('a');
      vi.advanceTimersByTime(100);
      clickFreshCard('b');
      expect(editor.project.active).toBe('a'); // never switched
      expect(onSwitchedAway).not.toHaveBeenCalled();
      const rebuiltCardB = dom.surface.querySelector('.overmap-card[data-map-name="b"]');
      expect(rebuiltCardB.classList.contains('selected')).toBe(true); // just a normal select
    });

    it('a third quick click right after a completed double-click switch does not immediately re-trigger', () => {
      overmapView.render();
      clickFreshCard('b');
      vi.advanceTimersByTime(100);
      clickFreshCard('b'); // switches to 'b'
      onSwitchedAway.mockClear();
      vi.advanceTimersByTime(100);
      clickFreshCard('b'); // a single click on the now-active card
      expect(onSwitchedAway).not.toHaveBeenCalled();
    });
  });

  it('dragging a card past the threshold and dropping on a free cell moves it, calling onChange', () => {
    overmapView.render();
    const cardA = dom.surface.querySelector('.overmap-card[data-map-name="a"]');
    // 'a' is at (0,0), 'b' at (1,0). With both maps on row 0, dragging 'a'
    // by exactly *two* tracks right lands it on (2, 0) — verified free
    // (only 'a'/'b' exist, at columns 0/1).
    const dx = 2 * (OVERMAP_CARD_WIDTH + OVERMAP_GRID_GAP);
    cardA.dispatchEvent(pointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    cardA.dispatchEvent(pointerEvent('pointermove', { clientX: dx, clientY: 0 }));
    cardA.dispatchEvent(pointerEvent('pointerup', { clientX: dx, clientY: 0 }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(editor.project.getMap('a').overmapCol).toBe(2);
    expect(editor.project.getMap('a').overmapRow).toBe(0);
  });

  it('a drag below the 5px threshold is treated as a click (select), not a move', () => {
    overmapView.render();
    const cardA = dom.surface.querySelector('.overmap-card[data-map-name="a"]');
    cardA.dispatchEvent(pointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    cardA.dispatchEvent(pointerEvent('pointermove', { clientX: 2, clientY: 2 })); // below threshold
    cardA.dispatchEvent(pointerEvent('pointerup', { clientX: 2, clientY: 2 }));
    expect(onChange).not.toHaveBeenCalled();
    expect(dom.deleteButton.hidden).toBe(false); // treated as a select-click
  });

  it('dropping a dragged card onto an already-occupied cell swaps the two maps, calling onChange', () => {
    overmapView.render();
    const cardA = dom.surface.querySelector('.overmap-card[data-map-name="a"]');
    // 'a' is at (0,0), 'b' at (1,0) — dragging 'a' by exactly *one* track
    // right lands it precisely on 'b''s own occupied cell.
    const dx = OVERMAP_CARD_WIDTH + OVERMAP_GRID_GAP;
    cardA.dispatchEvent(pointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    cardA.dispatchEvent(pointerEvent('pointermove', { clientX: dx, clientY: 0 }));
    cardA.dispatchEvent(pointerEvent('pointerup', { clientX: dx, clientY: 0 }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(editor.project.getMap('a').overmapCol).toBe(1);
    expect(editor.project.getMap('a').overmapRow).toBe(0);
    expect(editor.project.getMap('b').overmapCol).toBe(0);
    expect(editor.project.getMap('b').overmapRow).toBe(0);
  });

  it('pointercancel restores the card without any mutation', () => {
    overmapView.render();
    const cardA = dom.surface.querySelector('.overmap-card[data-map-name="a"]');
    const before = editor.project.getMap('a').overmapCol;
    cardA.dispatchEvent(pointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    cardA.dispatchEvent(pointerEvent('pointermove', { clientX: 50, clientY: 0 }));
    cardA.dispatchEvent(pointerEvent('pointercancel', { clientX: 50, clientY: 0 }));
    expect(onChange).not.toHaveBeenCalled();
    expect(editor.project.getMap('a').overmapCol).toBe(before);
  });

  it('clicking an empty cell shows an Add button there; clicking it creates and selects the map', () => {
    overmapView.render();
    // 'a' is at (0,0), 'b' at (1,0) — both render at displayRow 2 (world
    // row 0 -> displayRow 0-0+2). Pixel (10, 10) resolves to display cell
    // (1, 1) -> world (-1, -1) (verified: the padded top-left corner,
    // never occupied by any card).
    dom.surface.dispatchEvent(new MouseEvent('click', { clientX: 10, clientY: 10, bubbles: true }));
    const addButton = dom.surface.querySelector('.overmap-empty-slot button');
    expect(addButton).not.toBeNull();
    addButton.click();
    expect(editor.project.getMap('map1')).not.toBeNull(); // suggested default, since 'a'/'b' are taken
    expect(editor.project.getMap('map1').overmapCol).toBe(-1);
    expect(editor.project.getMap('map1').overmapRow).toBe(-1);
    expect(editor.project.active).toBe('a'); // adding does not switch
    expect(onSwitchedAway).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(
      dom.surface.querySelector('.overmap-card[data-map-name="map1"].selected'),
    ).not.toBeNull();
  });

  it('clicking a card name replaces it with an input, committing the rename on Enter', () => {
    overmapView.render();
    const cardA = dom.surface.querySelector('.overmap-card[data-map-name="a"]');
    cardA.querySelector('.overmap-card-name').click();
    const input = cardA.querySelector('.overmap-card-name-input');
    expect(input).not.toBeNull();
    expect(input.value).toBe('a');
    input.value = 'renamed';
    // The Enter handler itself calls input.blur() (the input was
    // focused by beginRename) — that's what fires the commit, via the
    // 'blur' listener below. No separate blur dispatch needed here.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(editor.project.getMap('renamed')).not.toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('Escape while renaming reverts without committing', () => {
    overmapView.render();
    const cardA = dom.surface.querySelector('.overmap-card[data-map-name="a"]');
    cardA.querySelector('.overmap-card-name').click();
    const input = document.body.querySelector('.overmap-card-name-input');
    input.value = 'discarded';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(editor.project.getMap('a')).not.toBeNull();
    expect(editor.project.getMap('discarded')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Delete removes the selected map immediately, with no confirmation step', () => {
    overmapView.render();
    const cardB = dom.surface.querySelector('.overmap-card[data-map-name="b"]');
    cardB.dispatchEvent(pointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    cardB.dispatchEvent(pointerEvent('pointerup', { clientX: 0, clientY: 0 }));
    dom.deleteButton.click();
    expect(editor.project.getMap('b')).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(dom.deleteButton.hidden).toBe(true);
  });

  it('Delete on the last remaining map is a rejected no-op, keeping the selection', () => {
    editor.removeMap('b');
    overmapView.render();
    const cardA = dom.surface.querySelector('.overmap-card[data-map-name="a"]');
    cardA.dispatchEvent(pointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    cardA.dispatchEvent(pointerEvent('pointerup', { clientX: 0, clientY: 0 }));
    dom.deleteButton.click();
    expect(editor.project.getMap('a')).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(dom.deleteButton.hidden).toBe(false);
  });

  it('shows an unresolved-transition badge counting empty/missing/self targets', () => {
    editor.plan.addTransition(1, 1, 1, 1, ''); // empty
    editor.plan.addTransition(2, 2, 1, 1, 'nope'); // missing
    overmapView.render();
    const cardA = dom.surface.querySelector('.overmap-card[data-map-name="a"]');
    expect(cardA.querySelector('.overmap-card-badge').textContent).toMatch(/2/);
  });

  it('renders a connector path for a resolvable transition', () => {
    editor.plan.addTransition(1, 1, 1, 1, 'b');
    overmapView.render();
    expect(dom.connectorLayer.querySelectorAll('path').length).toBe(1);
  });

  it('renders no connector for an unresolved transition', () => {
    editor.plan.addTransition(1, 1, 1, 1, '');
    overmapView.render();
    expect(dom.connectorLayer.querySelectorAll('path').length).toBe(0);
  });

  it('the Close button closes the dialog', () => {
    overmapView.show();
    expect(dom.dialog.open).toBe(true);
    dom.closeButton.click();
    expect(dom.dialog.open).toBe(false);
  });

  it('show() opens the dialog, resets any stale selection, and scrolls the active card into view', () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    overmapView.render();
    const cardB = dom.surface.querySelector('.overmap-card[data-map-name="b"]');
    cardB.dispatchEvent(pointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
    cardB.dispatchEvent(pointerEvent('pointerup', { clientX: 0, clientY: 0 }));
    expect(dom.deleteButton.hidden).toBe(false);
    expect(scrollSpy).not.toHaveBeenCalled();
    overmapView.show();
    expect(dom.dialog.open).toBe(true);
    expect(dom.deleteButton.hidden).toBe(true); // selection reset on (re)open
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });
});
