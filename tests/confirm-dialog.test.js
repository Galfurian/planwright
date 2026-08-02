// @vitest-environment jsdom

import { describe, it, expect, beforeEach } from 'vitest';
import { wireConfirmDialog } from '../src/confirm-dialog.js';

function buildDom() {
  document.body.innerHTML = `
    <dialog id="confirm-dialog">
      <h2 id="cf-title"></h2>
      <p id="cf-message"></p>
      <button id="cf-cancel">Cancel</button>
      <button id="cf-confirm">Confirm</button>
    </dialog>
  `;
  // jsdom doesn't implement <dialog>'s showModal()/close() — polyfilled
  // here exactly as confirm-discard-dialog.test.js did, including
  // dispatching the 'close' event a real browser fires automatically.
  window.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  return {
    dialog: document.getElementById('confirm-dialog'),
    titleEl: document.getElementById('cf-title'),
    messageEl: document.getElementById('cf-message'),
    cancelButton: document.getElementById('cf-cancel'),
    confirmButton: document.getElementById('cf-confirm'),
  };
}

describe('wireConfirmDialog', () => {
  let dom;
  let confirmDialog;

  beforeEach(() => {
    dom = buildDom();
    confirmDialog = wireConfirmDialog(dom);
  });

  it('shows the given title/message/confirmLabel and opens the dialog', () => {
    confirmDialog({
      title: 'Delete map?',
      message: '3 transitions point here.',
      confirmLabel: 'Delete',
    });
    expect(dom.titleEl.textContent).toBe('Delete map?');
    expect(dom.messageEl.textContent).toBe('3 transitions point here.');
    expect(dom.confirmButton.textContent).toBe('Delete');
    expect(dom.dialog.open).toBe(true);
  });

  it('applies the danger style only when requested', () => {
    confirmDialog({ title: 't', message: 'm', confirmLabel: 'Delete', danger: true });
    expect(dom.confirmButton.classList.contains('btn-danger')).toBe(true);
  });

  it('does not apply the danger style by default', () => {
    confirmDialog({ title: 't', message: 'm', confirmLabel: 'Go' });
    expect(dom.confirmButton.classList.contains('btn-danger')).toBe(false);
  });

  it('resolves true when the confirm button is clicked', async () => {
    const promise = confirmDialog({ title: 't', message: 'm', confirmLabel: 'Go' });
    dom.confirmButton.click();
    expect(await promise).toBe(true);
    expect(dom.dialog.open).toBe(false);
  });

  it('resolves false when Cancel is clicked', async () => {
    const promise = confirmDialog({ title: 't', message: 'm', confirmLabel: 'Go' });
    dom.cancelButton.click();
    expect(await promise).toBe(false);
  });

  it('resolves false when closed without a button (Escape)', async () => {
    const promise = confirmDialog({ title: 't', message: 'm', confirmLabel: 'Go' });
    dom.dialog.close();
    expect(await promise).toBe(false);
  });

  it('Cancel is focused by default, not the confirm button', () => {
    confirmDialog({ title: 't', message: 'm', confirmLabel: 'Go' });
    expect(document.activeElement).toBe(dom.cancelButton);
  });

  it('a second call while one is pending resolves immediately to false, without disturbing the first', async () => {
    const first = confirmDialog({ title: 'First', message: 'm', confirmLabel: 'Go' });
    const second = confirmDialog({ title: 'Second', message: 'm', confirmLabel: 'Go' });
    expect(await second).toBe(false);
    expect(dom.titleEl.textContent).toBe('First'); // the first call's dialog is untouched
    dom.confirmButton.click();
    expect(await first).toBe(true);
  });

  it('a later call after the first has resolved works normally', async () => {
    const first = confirmDialog({ title: 'First', message: 'm', confirmLabel: 'Go' });
    dom.cancelButton.click();
    expect(await first).toBe(false);
    const second = confirmDialog({ title: 'Second', message: 'm', confirmLabel: 'Go' });
    expect(dom.titleEl.textContent).toBe('Second');
    dom.confirmButton.click();
    expect(await second).toBe(true);
  });
});
