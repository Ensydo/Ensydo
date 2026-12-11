import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Files imported with `?url` whose names end in `.gz` (OCR's language models, lib/ocr.ts) get
 * `.bin` added to their built name (`eng.traineddata.gz.<hash>.bin`), on every platform
 * (F0gbKIcd): the Android build (AGP's asset merge) unpacks every `.gz` asset and drops the
 * suffix, so the APK had `eng.traineddata.<hash>` and the app's fetch of `….gz` got a 404. The
 * content stays gzipped; Tesseract unpacks it. `pnpm -C apps/android check:assets` checks that
 * every file of the web build is in the APK under its own name.
 */
export function noGzAssets(): Plugin {
  return {
    name: 'no-gz-assets',
    apply: 'build',
    enforce: 'pre',
    load: {
      filter: { id: /\.gz\?url$/ },
      handler(id) {
        const path = id.slice(0, -'?url'.length);
        const ref = this.emitFile({
          type: 'asset',
          name: `${basename(path)}.bin`,
          originalFileName: path,
          source: readFileSync(path),
        });
        return `export default import.meta.ROLLUP_FILE_URL_${ref};`;
      },
    },
  };
}
