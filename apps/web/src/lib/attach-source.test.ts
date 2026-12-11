import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A stand-in for AttachPickerPlugin.kt */
const fake = {
  available: true,
  scan: true,
  picked: [] as { path: string; name: string; type: string }[],
  fail: false,
  done: [] as string[],
};
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isPluginAvailable: () => fake.available,
    convertFileSrc: (url: string) => url.replace('file://', 'local:'),
  },
  registerPlugin: () => ({
    options: async () => ({ scan: fake.scan }),
    photos: async () => {
      if (fake.fail) throw new Error('picker broke');
      return { files: fake.picked };
    },
    scan: async () => {
      if (fake.fail) throw new Error('no scanner');
      return { files: fake.picked };
    },
    done: async ({ path }: { path: string }) => void fake.done.push(path),
  }),
}));
const notes: string[] = [];
vi.mock('./feedback.svelte', () => ({ feedback: { note: (m: string) => notes.push(m) } }));
vi.mock('./report', () => ({ reportError: () => {} }));
vi.mock('./i18n', () => ({ m: new Proxy({}, { get: (_, key) => () => String(key) }) }));
// The app: platform.ts reads it at import.
vi.stubGlobal('Capacitor', { isNativePlatform: () => true });
vi.stubGlobal('fetch', async (url: string) => new Response(`contents of ${url}`));

const load = async () => {
  vi.resetModules();
  return import('./attach-source.svelte');
};
const input = () =>
  Object.assign(new EventTarget(), { click: vi.fn() }) as unknown as HTMLInputElement & {
    click: () => void;
  };
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  Object.assign(fake, { available: true, scan: true, picked: [], fail: false, done: [] });
  notes.length = 0;
});

describe('the paperclip in the app', () => {
  it('opens the plain file picker while no sheet is mounted', async () => {
    const { pickAttachments, attachSource } = await load();
    const files = input();
    pickAttachments(files, () => {});
    expect(files.click).toHaveBeenCalled();
    expect(attachSource.open).toBe(false);
  });

  it('opens the plain file picker on an APK without the plugin', async () => {
    fake.available = false;
    const { pickAttachments, attachSource } = await load();
    attachSource.sheets = 1;
    const files = input();
    pickAttachments(files, () => {});
    expect(files.click).toHaveBeenCalled();
  });

  it('asks where from, and offers the scanner where the phone has it', async () => {
    const { pickAttachments, attachSource } = await load();
    attachSource.sheets = 1;
    const files = input();
    pickAttachments(files, () => {});
    expect(files.click).not.toHaveBeenCalled();
    expect(attachSource.open).toBe(true);
    await tick();
    expect(attachSource.scan).toBe(true);
  });

  it('Files opens the file picker', async () => {
    const { pickAttachments, attachSource, chooseSource } = await load();
    attachSource.sheets = 1;
    const files = input();
    pickAttachments(files, () => {});
    chooseSource('files');
    expect(files.click).toHaveBeenCalled();
    expect(attachSource.open).toBe(false);
  });

  it('hands over picked photos as files and lets the app delete its copies', async () => {
    fake.picked = [
      { path: '/data/picked/a/IMG_1.jpg', name: 'IMG_1.jpg', type: 'image/jpeg' },
      { path: '/data/picked/b/IMG_2.jpg', name: 'IMG_2.jpg', type: 'image/jpeg' },
    ];
    const { pickAttachments, attachSource, chooseSource } = await load();
    attachSource.sheets = 1;
    const got = new Promise<File[]>((resolve) => pickAttachments(input(), resolve));
    chooseSource('photos');
    const files = await got;
    expect(files.map((f) => [f.name, f.type])).toEqual([
      ['IMG_1.jpg', 'image/jpeg'],
      ['IMG_2.jpg', 'image/jpeg'],
    ]);
    expect(await files[0]!.text()).toBe('contents of local:/data/picked/a/IMG_1.jpg');
    await tick();
    expect(fake.done).toEqual(['/data/picked/a/IMG_1.jpg', '/data/picked/b/IMG_2.jpg']);
  });

  it('adds nothing when the picker was backed out of', async () => {
    const { pickAttachments, attachSource, chooseSource } = await load();
    attachSource.sheets = 1;
    const take = vi.fn();
    pickAttachments(input(), take);
    chooseSource('scan');
    await tick();
    await tick();
    expect(take).not.toHaveBeenCalled();
  });

  it('says so when the scanner fails', async () => {
    fake.fail = true;
    const { pickAttachments, attachSource, chooseSource } = await load();
    attachSource.sheets = 1;
    pickAttachments(input(), () => {});
    chooseSource('scan');
    await tick();
    await tick();
    expect(notes).toEqual(['attach_scan_failed']);
  });

  it('passes photos from the camera on', async () => {
    const { pickAttachments, attachSource, took } = await load();
    attachSource.sheets = 1;
    const take = vi.fn();
    pickAttachments(input(), take);
    const photo = new File(['x'], 'photo.jpg');
    took([photo]);
    took([]);
    expect(take).toHaveBeenCalledTimes(1);
    expect(take).toHaveBeenCalledWith([photo]);
  });

  describe('a drawing from the paperclip (XHNK3oSe)', () => {
    it('on the web the phone sheet offers Files and Drawing, without the camera', async () => {
      fake.available = false;
      const { pickAttachments, attachSource, chooseSource } = await load();
      attachSource.sheets = 1;
      const files = input();
      const draw = vi.fn();
      const after = vi.fn();
      pickAttachments(files, () => {}, after, draw);
      expect(files.click).not.toHaveBeenCalled();
      expect(attachSource).toMatchObject({ open: true, native: false, draw: true });
      chooseSource('drawing');
      expect(draw).toHaveBeenCalledTimes(1);
      expect(after).toHaveBeenCalledTimes(1);
      expect(attachSource.open).toBe(false);
    });

    it('in the app it is one more row; a pick without a drawing hides it', async () => {
      const { pickAttachments, attachSource } = await load();
      attachSource.sheets = 1;
      pickAttachments(
        input(),
        () => {},
        undefined,
        () => {},
      );
      expect(attachSource).toMatchObject({ open: true, native: true, draw: true });
      pickAttachments(input(), () => {});
      expect(attachSource.draw).toBe(false);
    });

    it('a desktop (no sheet) keeps the plain file picker', async () => {
      fake.available = false;
      const { pickAttachments, attachSource } = await load();
      const files = input();
      pickAttachments(
        files,
        () => {},
        undefined,
        () => {},
      );
      expect(files.click).toHaveBeenCalled();
      expect(attachSource.open).toBe(false);
    });
  });

  // The details put the focus back in the title then (031Mddhb).
  describe('tells once when the picking is over', () => {
    it('the browser picker: files picked or none (cancel)', async () => {
      const { pickAttachments } = await load();
      const files = input();
      const after = vi.fn();
      pickAttachments(files, () => {}, after);
      expect(after).not.toHaveBeenCalled();
      files.dispatchEvent(new Event('change'));
      files.dispatchEvent(new Event('cancel'));
      expect(after).toHaveBeenCalledTimes(1);
      const again = vi.fn();
      pickAttachments(files, () => {}, again);
      files.dispatchEvent(new Event('cancel'));
      expect(again).toHaveBeenCalledTimes(1);
    });

    it('the sheet: Files, photos, the camera, or closed without a choice', async () => {
      const { pickAttachments, attachSource, chooseSource, took, sheetClosed } = await load();
      attachSource.sheets = 1;
      const files = input();
      const viaFiles = vi.fn();
      pickAttachments(files, () => {}, viaFiles);
      chooseSource('files');
      sheetClosed();
      expect(viaFiles).not.toHaveBeenCalled();
      files.dispatchEvent(new Event('change'));
      expect(viaFiles).toHaveBeenCalledTimes(1);

      const viaPhotos = vi.fn();
      pickAttachments(input(), () => {}, viaPhotos);
      chooseSource('photos');
      sheetClosed();
      await tick();
      await tick();
      expect(viaPhotos).toHaveBeenCalledTimes(1);

      const viaCamera = vi.fn();
      pickAttachments(input(), () => {}, viaCamera);
      chooseSource('camera');
      sheetClosed();
      expect(viaCamera).not.toHaveBeenCalled();
      took([]);
      expect(viaCamera).toHaveBeenCalledTimes(1);

      const dismissed = vi.fn();
      pickAttachments(input(), () => {}, dismissed);
      sheetClosed();
      expect(dismissed).toHaveBeenCalledTimes(1);
    });
  });
});
