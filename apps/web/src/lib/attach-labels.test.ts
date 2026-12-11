import { describe, expect, it } from 'vitest';
import de from '../../messages/de.json';
import en from '../../messages/en.json';

/**
 * The Android paperclip's photo entry opens a picker for photos and videos
 * (AttachPickerPlugin.photosRequest, ImageAndVideo; its own Kotlin test), so it says both.
 */
describe('the photo entry of the attach sheet', () => {
  it('names videos too', () => {
    expect(en.attach_photos).toBe('Choose photos or videos');
    expect(de.attach_photos).toBe('Fotos oder Videos auswählen');
  });
});
