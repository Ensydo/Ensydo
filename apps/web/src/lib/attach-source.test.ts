import { describe, expect, it, vi } from 'vitest';

const load = async () => {
  vi.resetModules();
  return import('./attach-source.svelte');
};
const input = () =>
  Object.assign(new EventTarget(), { click: vi.fn() }) as unknown as HTMLInputElement & {
    click: () => void;
  };

describe('the paperclip', () => {
  it('opens the plain file picker while no sheet is mounted (a desktop)', async () => {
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

  it('opens the plain file picker where no drawing can be started', async () => {
    const { pickAttachments, attachSource } = await load();
    attachSource.sheets = 1;
    const files = input();
    pickAttachments(files, () => {});
    expect(files.click).toHaveBeenCalled();
    expect(attachSource.open).toBe(false);
  });

  it('Files opens the file picker', async () => {
    const { pickAttachments, attachSource, chooseSource } = await load();
    attachSource.sheets = 1;
    const files = input();
    const draw = vi.fn();
    pickAttachments(files, () => {}, undefined, draw);
    expect(files.click).not.toHaveBeenCalled();
    chooseSource('files');
    expect(files.click).toHaveBeenCalled();
    expect(draw).not.toHaveBeenCalled();
    expect(attachSource.open).toBe(false);
  });

  it('the phone sheet offers Files and Drawing (XHNK3oSe)', async () => {
    const { pickAttachments, attachSource, chooseSource } = await load();
    attachSource.sheets = 1;
    const files = input();
    const draw = vi.fn();
    const after = vi.fn();
    pickAttachments(files, () => {}, after, draw);
    expect(files.click).not.toHaveBeenCalled();
    expect(attachSource.open).toBe(true);
    chooseSource('drawing');
    expect(draw).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
    expect(attachSource.open).toBe(false);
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

    it('the sheet: Files, or closed without a choice', async () => {
      const { pickAttachments, attachSource, chooseSource, sheetClosed } = await load();
      attachSource.sheets = 1;
      const files = input();
      const draw = () => {};
      const viaFiles = vi.fn();
      pickAttachments(files, () => {}, viaFiles, draw);
      chooseSource('files');
      sheetClosed();
      expect(viaFiles).not.toHaveBeenCalled();
      files.dispatchEvent(new Event('change'));
      expect(viaFiles).toHaveBeenCalledTimes(1);

      const dismissed = vi.fn();
      pickAttachments(input(), () => {}, dismissed, draw);
      sheetClosed();
      expect(dismissed).toHaveBeenCalledTimes(1);
    });
  });
});
