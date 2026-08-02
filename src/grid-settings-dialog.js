/**
 * Wires the Grid Settings dialog: populate-on-open, the square-cells
 * sync, the meters-gates-show-scale sync, a live area preview, and
 * submit validation/display. Every DOM node is passed in — this module
 * never touches the global `document`/`window` — so it's exactly as
 * jsdom-testable as grid.js's attachPointerEvents, without needing the
 * browser-globals ESLint carve-out grid.js/app.js need.
 */

export function wireGridSettingsDialog({
  dialog,
  form,
  openButton,
  cancelButton,
  fields,
  squareCheckbox,
  errorEl,
  areaPreviewEl,
  editor,
  onApplied,
}) {
  function updateAreaPreview() {
    const metersRaw = fields.metersPerCell.value.trim();
    const cols = Number(fields.cols.value);
    const rows = Number(fields.rows.value);
    const meters = Number(metersRaw);
    if (
      metersRaw === '' ||
      !Number.isFinite(cols) ||
      !Number.isFinite(rows) ||
      !Number.isFinite(meters) ||
      meters <= 0
    ) {
      areaPreviewEl.hidden = true;
      return;
    }
    areaPreviewEl.textContent = `Canvas area: ${(cols * meters).toFixed(1)} × ${(rows * meters).toFixed(1)} m`;
    areaPreviewEl.hidden = false;
  }

  function populate() {
    fields.cols.value = String(editor.plan.cols);
    fields.rows.value = String(editor.plan.rows);
    fields.cellWidth.value = String(editor.project.cellWidth);
    fields.cellHeight.value = String(editor.project.cellHeight);
    fields.metersPerCell.value =
      editor.project.metersPerCell === null ? '' : String(editor.project.metersPerCell);
    fields.showScale.checked = editor.project.showScale;
    fields.showScale.disabled = fields.metersPerCell.value === '';
    fields.glyphScale.value = String(editor.project.glyphScale);
    squareCheckbox.checked = editor.project.cellWidth === editor.project.cellHeight;
    errorEl.hidden = true;
    updateAreaPreview();
  }

  openButton.addEventListener('click', () => {
    populate();
    dialog.showModal();
  });

  cancelButton.addEventListener('click', () => dialog.close());

  // Square-cells sync: initializes from equality in populate(), above;
  // the moment it's checked, copy Width -> Height; while checked, editing
  // either field mirrors into the other. Unchecking imposes no sync.
  squareCheckbox.addEventListener('change', () => {
    if (squareCheckbox.checked) fields.cellHeight.value = fields.cellWidth.value;
  });
  fields.cellWidth.addEventListener('input', () => {
    if (squareCheckbox.checked) fields.cellHeight.value = fields.cellWidth.value;
  });
  fields.cellHeight.addEventListener('input', () => {
    if (squareCheckbox.checked) fields.cellWidth.value = fields.cellHeight.value;
  });

  // "Show scale" can't be checked without a meters-per-cell value.
  fields.metersPerCell.addEventListener('input', () => {
    const hasValue = fields.metersPerCell.value.trim() !== '';
    fields.showScale.disabled = !hasValue;
    if (!hasValue) fields.showScale.checked = false;
    updateAreaPreview();
  });
  fields.cols.addEventListener('input', updateAreaPreview);
  fields.rows.addEventListener('input', updateAreaPreview);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const metersRaw = fields.metersPerCell.value.trim();
    const result = editor.applyGridSettings({
      cols: Number(fields.cols.value),
      rows: Number(fields.rows.value),
      cellWidth: Number(fields.cellWidth.value),
      cellHeight: Number(fields.cellHeight.value),
      metersPerCell: metersRaw === '' ? null : Number(metersRaw),
      showScale: fields.showScale.checked,
      glyphScale: Number(fields.glyphScale.value),
    });
    if (!result.ok) {
      errorEl.textContent = result.reason;
      errorEl.hidden = false;
      return;
    }
    dialog.close();
    onApplied();
  });
}
