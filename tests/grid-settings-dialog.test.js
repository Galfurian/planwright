// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Project } from '../src/model.js';
import { Editor } from '../src/editor.js';
import { wireGridSettingsDialog } from '../src/grid-settings-dialog.js';

// jsdom does not implement <dialog>'s showModal()/close() behavior (as of
// jsdom 25 the HTMLDialogElement impl is a bare stub) — polyfilled here the
// same minimal way grid.test.js/app.js don't need to (they never call these
// methods), purely so this controller test can assert open/close state.
beforeEach(() => {
  window.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});

function buildDom() {
  document.body.innerHTML = `
    <button id="open">Grid Settings</button>
    <dialog id="dialog">
      <form id="form">
        <input id="cols" type="number" />
        <input id="rows" type="number" />
        <input id="cellWidth" type="number" />
        <input id="cellHeight" type="number" />
        <input id="square" type="checkbox" />
        <input id="meters" type="number" />
        <input id="showScale" type="checkbox" />
        <input id="glyphScale" type="number" />
        <p id="error" hidden></p>
        <p id="area" hidden></p>
        <button type="button" id="cancel">Cancel</button>
        <button type="submit" id="apply">Apply</button>
      </form>
    </dialog>
  `;
  return {
    dialog: document.getElementById('dialog'),
    form: document.getElementById('form'),
    openButton: document.getElementById('open'),
    cancelButton: document.getElementById('cancel'),
    squareCheckbox: document.getElementById('square'),
    errorEl: document.getElementById('error'),
    areaPreviewEl: document.getElementById('area'),
    fields: {
      cols: document.getElementById('cols'),
      rows: document.getElementById('rows'),
      cellWidth: document.getElementById('cellWidth'),
      cellHeight: document.getElementById('cellHeight'),
      metersPerCell: document.getElementById('meters'),
      showScale: document.getElementById('showScale'),
      glyphScale: document.getElementById('glyphScale'),
    },
  };
}

describe('wireGridSettingsDialog', () => {
  let dom;
  let editor;
  let onApplied;

  beforeEach(() => {
    dom = buildDom();
    const project = Project.new(30, 16, 'floor0');
    editor = new Editor(project);
    onApplied = vi.fn();
    wireGridSettingsDialog({ ...dom, editor, onApplied });
  });

  it('populates fields from the editor on open', () => {
    dom.openButton.click();
    expect(dom.fields.cols.value).toBe('30');
    expect(dom.fields.rows.value).toBe('16');
    expect(dom.fields.cellWidth.value).toBe('13');
    expect(dom.fields.cellHeight.value).toBe('24');
    expect(dom.fields.metersPerCell.value).toBe('');
    expect(dom.fields.showScale.checked).toBe(false);
    expect(dom.fields.showScale.disabled).toBe(true);
    expect(dom.fields.glyphScale.value).toBe('0.55');
    expect(dom.squareCheckbox.checked).toBe(false); // 13 !== 24
  });

  it('initializes the square checkbox checked when cellWidth already equals cellHeight', () => {
    editor.project.cellWidth = 20;
    editor.project.cellHeight = 20;
    dom.openButton.click();
    expect(dom.squareCheckbox.checked).toBe(true);
  });

  it('checking square copies width into height immediately', () => {
    dom.openButton.click();
    dom.fields.cellWidth.value = '30';
    dom.squareCheckbox.checked = true;
    dom.squareCheckbox.dispatchEvent(new Event('change'));
    expect(dom.fields.cellHeight.value).toBe('30');
  });

  it('mirrors either field into the other while square stays checked', () => {
    dom.openButton.click();
    dom.squareCheckbox.checked = true;
    dom.squareCheckbox.dispatchEvent(new Event('change'));
    dom.fields.cellWidth.value = '40';
    dom.fields.cellWidth.dispatchEvent(new Event('input'));
    expect(dom.fields.cellHeight.value).toBe('40');
    dom.fields.cellHeight.value = '50';
    dom.fields.cellHeight.dispatchEvent(new Event('input'));
    expect(dom.fields.cellWidth.value).toBe('50');
  });

  it('unchecking square stops the sync', () => {
    dom.openButton.click();
    dom.squareCheckbox.checked = false;
    dom.squareCheckbox.dispatchEvent(new Event('change'));
    dom.fields.cellWidth.value = '99';
    dom.fields.cellWidth.dispatchEvent(new Event('input'));
    expect(dom.fields.cellHeight.value).not.toBe('99');
  });

  it('enables Show scale only once Meters per cell has a value, and clears it when blanked', () => {
    dom.openButton.click();
    expect(dom.fields.showScale.disabled).toBe(true);
    dom.fields.metersPerCell.value = '1.5';
    dom.fields.metersPerCell.dispatchEvent(new Event('input'));
    expect(dom.fields.showScale.disabled).toBe(false);
    dom.fields.showScale.checked = true;
    dom.fields.metersPerCell.value = '';
    dom.fields.metersPerCell.dispatchEvent(new Event('input'));
    expect(dom.fields.showScale.disabled).toBe(true);
    expect(dom.fields.showScale.checked).toBe(false);
  });

  it('shows a live area preview from cols/rows/metersPerCell, hidden when metersPerCell is blank', () => {
    dom.openButton.click();
    expect(dom.areaPreviewEl.hidden).toBe(true);
    dom.fields.metersPerCell.value = '2';
    dom.fields.metersPerCell.dispatchEvent(new Event('input'));
    expect(dom.areaPreviewEl.hidden).toBe(false);
    expect(dom.areaPreviewEl.textContent).toBe('Canvas area: 60.0 × 32.0 m');
    dom.fields.cols.value = '10';
    dom.fields.cols.dispatchEvent(new Event('input'));
    expect(dom.areaPreviewEl.textContent).toBe('Canvas area: 20.0 × 32.0 m');
  });

  it('submitting valid values applies them, closes the dialog, and calls onApplied', () => {
    dom.openButton.click();
    dom.fields.cols.value = '40';
    dom.fields.rows.value = '20';
    dom.fields.cellWidth.value = '13';
    dom.fields.cellHeight.value = '24';
    dom.form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(editor.plan.cols).toBe(40);
    expect(editor.plan.rows).toBe(20);
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(dom.dialog.open).toBe(false);
  });

  it('a rejected submission shows the reason and does not close the dialog or call onApplied', () => {
    dom.openButton.click();
    dom.fields.cols.value = '999';
    dom.fields.rows.value = '20';
    dom.fields.cellWidth.value = '13';
    dom.fields.cellHeight.value = '24';
    dom.form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(dom.errorEl.hidden).toBe(false);
    expect(dom.errorEl.textContent.length).toBeGreaterThan(0);
    expect(onApplied).not.toHaveBeenCalled();
    expect(editor.plan.cols).toBe(30); // unchanged
  });

  it('submitting a new glyphScale applies it', () => {
    dom.openButton.click();
    dom.fields.glyphScale.value = '0.9';
    dom.form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(editor.project.glyphScale).toBe(0.9);
    expect(onApplied).toHaveBeenCalledTimes(1);
  });

  it('a glyphScale outside 0.2..2 is rejected, leaving it unchanged', () => {
    dom.openButton.click();
    dom.fields.glyphScale.value = '5';
    dom.form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(dom.errorEl.hidden).toBe(false);
    expect(onApplied).not.toHaveBeenCalled();
    expect(editor.project.glyphScale).toBe(0.55); // unchanged
  });

  it('Cancel closes the dialog without applying', () => {
    dom.openButton.click();
    dom.fields.cols.value = '999';
    dom.cancelButton.click();
    expect(dom.dialog.open).toBe(false);
    expect(editor.plan.cols).toBe(30);
  });
});
