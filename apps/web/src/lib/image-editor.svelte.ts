import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { editable, output } from './image-edit';

/** The picture open in the editor (ImageEditor.svelte, mounted once in MainApp) */
export const imageEditor = $state<{
  current: {
    image: ImageBitmap;
    type: string;
    done: (blob: Blob | null | Promise<Blob | null>) => void;
  } | null;
}>({ current: null });

/**
 * Opens a picture in the editor, over everything (the viewer too). Resolves with the edited
 * picture as `output(type, name)` says, or null when it's closed without saving (or nothing was
 * changed). Save closes the editor at once; the picture is encoded behind it (a phone photo
 * takes seconds, mtklRd0X), and one that fails to gets a note. A picture this browser can't
 * decode gets a note instead.
 */
export async function editImage(
  blob: Blob,
  type: string,
  name: string,
): Promise<{
  blob: Blob;
  type: string;
  name: string;
} | null> {
  let image: ImageBitmap;
  try {
    if (!editable(type)) throw new Error(`can't edit ${type}`);
    image = await createImageBitmap(blob);
  } catch {
    feedback.note(m.picture_cant_edit());
    return null;
  }
  imageEditor.current?.done(null);
  const out = output(type, name);
  const edited = await new Promise<Blob | null>((resolve) => {
    imageEditor.current = {
      image,
      type: out.type,
      done: (b) => {
        imageEditor.current = null;
        void Promise.resolve(b)
          .catch(() => {
            feedback.warn({ key: 'picture', message: m.picture_save_failed() });
            return null;
          })
          .then((blob) => {
            image.close();
            resolve(blob);
          });
      },
    };
  });
  return edited && { blob: edited, ...out };
}
