// Choosing a picture for an app. This runs in the host page, outside the
// app's sandbox: the app asks, the person chooses a file here, and the app is
// handed a scaled-down copy. The app never sees the file, its name or its path.
// The rules (what is refused, how far it is scaled) are in dist/apps.

import { fitWithin, refuseFile } from '../dist/apps/index.js';
import { t } from '../ui/i18n.js';

const REFUSALS = { 'not-image': 'apps.picture.notImage', 'too-large': 'apps.picture.tooLarge' };

const asDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(t('apps.picture.notImage')));
    reader.readAsDataURL(blob);
  });

/** One file as a picture no longer than `side` on its longest side, re-encoded, as a data: address. */
export async function scaledPicture(file, side) {
  const refusal = refuseFile(file);
  if (refusal) throw new Error(t(REFUSALS[refusal]));
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // Named as a picture, but it does not open as one.
    throw new Error(t('apps.picture.notImage'));
  }
  const { width, height } = fitWithin(bitmap.width, bitmap.height, side);
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  // Drawn again and saved anew: what the file carried besides the picture (place, camera) is left behind.
  return asDataUrl(await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 }));
}

/** Opens the browser's file chooser. Resolves to the chosen file, or null when the person closed it. */
function chooseFile() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}

/**
 * @param {{ box: HTMLElement, yes: HTMLElement, no: HTMLElement }} dialog shown when the app asks without a click of the
 *   person's behind it; the browser opens a file chooser only on a click, so they are asked here first.
 * @returns {(side: number) => Promise<string | null>}
 */
export function createPictureChooser(dialog) {
  let answer = null;
  const close = (value) => {
    dialog.box.hidden = true;
    answer?.(value);
    answer = null;
  };
  dialog.yes.addEventListener('click', () => close(true));
  dialog.no.addEventListener('click', () => close(false));
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !dialog.box.hidden) close(false);
  });
  const askFirst = () =>
    new Promise((resolve) => {
      close(false);
      answer = resolve;
      dialog.box.hidden = false;
      dialog.yes.focus();
    });

  return async (side) => {
    if (!navigator.userActivation?.isActive && !(await askFirst())) return null;
    const file = await chooseFile();
    return file ? scaledPicture(file, side) : null;
  };
}
