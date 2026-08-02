/**
 * A reusable, generic confirmation dialog — DOM-injected the same way as
 * grid-settings-dialog.js, never touches global document/window. Returns
 * a confirmDialog({title, message, confirmLabel, danger}) function
 * resolving true (confirmed) or false (Cancel, Escape/any other native
 * <dialog> close, or a second concurrent call — see the reentrancy guard
 * below). Generalizes the previous confirm-discard-dialog.js so both
 * "unsaved changes" and "delete this map" flows (final wiring task)
 * share one component instead of near-duplicating it.
 */
export function wireConfirmDialog({ dialog, titleEl, messageEl, cancelButton, confirmButton }) {
  let resolveCurrent = null;

  function settle(result) {
    if (resolveCurrent === null) return;
    const resolve = resolveCurrent;
    resolveCurrent = null;
    resolve(result);
  }

  cancelButton.addEventListener('click', () => {
    settle(false);
    dialog.close();
  });
  confirmButton.addEventListener('click', () => {
    settle(true);
    dialog.close();
  });
  dialog.addEventListener('close', () => settle(false));

  return function confirmDialog({ title, message, confirmLabel, danger = false }) {
    // Fail-closed reentrancy guard: the previous confirm-discard-dialog.js
    // would have silently overwritten resolveCurrent on a second
    // concurrent call, orphaning the first call's promise forever — never
    // triggered by DocumentController's own busy guard, but a
    // generalized, more widely-used component must not rely on every
    // caller happening to prevent this itself. A second call while one is
    // already pending resolves immediately to false, leaving the first
    // call's still-open dialog completely untouched. Caller-side
    // disabling (e.g. the Overmap disabling further Rename/Delete clicks
    // while its own confirmation is open) remains the primary,
    // better-UX protection — this is the fallback, not the only guard.
    if (resolveCurrent !== null) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      resolveCurrent = resolve;
      titleEl.textContent = title;
      messageEl.textContent = message;
      confirmButton.textContent = confirmLabel;
      confirmButton.classList.toggle('btn-danger', danger);
      dialog.showModal();
      cancelButton.focus();
    });
  };
}
