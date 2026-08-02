/**
 * Browser file-access adapter: native File System Access API where
 * available (Chrome/Edge/Opera), falling back to <input type=file> plus
 * a Blob download elsewhere. Feature-detected per call, not cached at
 * module load, so tests can toggle
 * window.showOpenFilePicker/showSaveFilePicker freely without
 * controlling import order.
 */

function canOpen() {
  return typeof window.showOpenFilePicker === 'function';
}

function canSave() {
  return typeof window.showSaveFilePicker === 'function';
}

function canPickDirectory() {
  return typeof window.showDirectoryPicker === 'function';
}

function isAbortError(error) {
  return error instanceof DOMException && error.name === 'AbortError';
}

const JSON_TYPES = [
  { description: 'Planwright project', accept: { 'application/json': ['.json'] } },
];

/** -> { text, name, handle } | null (null = user cancelled) */
export async function openProject() {
  if (canOpen()) {
    let handle;
    try {
      [handle] = await window.showOpenFilePicker({ types: JSON_TYPES });
    } catch (error) {
      if (isAbortError(error)) return null;
      throw error;
    }
    const file = await handle.getFile();
    const text = await file.text();
    return { text, name: file.name, handle };
  }
  return openProjectFallback();
}

function openProjectFallback() {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.style.display = 'none';
    let settled = false;
    function cleanup() {
      input.remove();
    }
    input.addEventListener('change', async () => {
      if (settled) return;
      settled = true;
      const file = input.files[0];
      cleanup();
      if (!file) {
        resolve(null);
        return;
      }
      try {
        const text = await file.text();
        resolve({ text, name: file.name, handle: null });
      } catch (error) {
        reject(error);
      }
    });
    input.addEventListener('cancel', () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(null);
    });
    document.body.appendChild(input);
    input.click();
  });
}

async function writeToHandle(handle, text) {
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
}

/** -> { kind: 'written' | 'downloaded', handle, name } | null */
export async function saveProject(handle, text, suggestedName) {
  if (handle !== null) {
    await writeToHandle(handle, text);
    return { kind: 'written', handle, name: handle.name };
  }
  if (canSave()) {
    let newHandle;
    try {
      newHandle = await window.showSaveFilePicker({ suggestedName, types: JSON_TYPES });
    } catch (error) {
      if (isAbortError(error)) return null;
      throw error;
    }
    await writeToHandle(newHandle, text);
    return { kind: 'written', handle: newHandle, name: newHandle.name };
  }
  downloadText(suggestedName, text, 'application/json');
  return { kind: 'downloaded', handle: null, name: suggestedName };
}

function extensionOf(filename) {
  const lastDot = filename.lastIndexOf('.');
  return lastDot >= 0 ? filename.slice(lastDot) : '';
}

/** -> { kind: 'written' | 'downloaded', name } | null — structurally
 * incapable of returning a handle: an export destination must never be
 * assignable to a project's fileHandle. */
export async function downloadOrPickSave(filename, content, mimeType) {
  if (canSave()) {
    let handle;
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: mimeType, accept: { [mimeType]: [extensionOf(filename)] } }],
      });
    } catch (error) {
      if (isAbortError(error)) return null;
      throw error;
    }
    await writeToHandle(handle, content);
    return { kind: 'written', name: handle.name };
  }
  downloadText(filename, content, mimeType);
  return { kind: 'downloaded', name: filename };
}

/** -> { kind: 'written' | 'downloaded', count } | null (null = user
 * cancelled the directory picker). Writes every {filename, content}
 * entry as its own file — the multi-map counterpart to
 * downloadOrPickSave, for exporting every map in one action instead of
 * switching to each and exporting individually. Primary path: one
 * directory picker, then every entry written straight into it via its
 * own writable stream, no per-file confirmation. Fallback (no File
 * System Access API): each entry downloads individually through the
 * ordinary download flow, landing wherever the browser's default
 * downloads location is rather than a chosen directory — a lesser
 * experience, but the closest an unsupported browser can get to
 * "write several files at once." */
export async function exportManyToDirectory(entries) {
  if (canPickDirectory()) {
    let dirHandle;
    try {
      dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    } catch (error) {
      if (isAbortError(error)) return null;
      throw error;
    }
    for (const { filename, content } of entries) {
      const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
      await writeToHandle(fileHandle, content);
    }
    return { kind: 'written', count: entries.length };
  }
  for (const { filename, content } of entries) {
    downloadText(filename, content, 'text/markdown');
  }
  return { kind: 'downloaded', count: entries.length };
}

function downloadText(filename, text, mimeType) {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
