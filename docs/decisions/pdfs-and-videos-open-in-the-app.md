# PDFs and videos open in the app

A PDF or video attachment opens full screen in the app instead of downloading (`FileViewer`),
black like the pictures' viewer, with the same top-bar buttons.

- **PDFs are drawn by pdf.js everywhere**, not by the browser's own viewer in an `<iframe>`.
  **Why:** Android's WebView has no PDF viewer and phone browsers download PDFs; one way for every
  platform. It needs no CSP change: its worker and the page's decrypted bytes are this origin's,
  and pdf.js evaluates no code from the PDF.
- **pdf.js's standard fonts and JPEG 2000/JBIG2 decoders are bundled** (`lib/pdf.ts`, handed to
  its worker by file name), not left out or fetched from a CDN. **Why:** PDFs that name Helvetica
  without embedding it (common) render the same on every device, offline too; a CDN would break
  the CSP and leak which files are opened. CMaps (CJK PDFs with non-embedded fonts) and the CMYK
  ICC profile are left out (1.7 MB, rare); pdf.js falls back.
- **Files are still decrypted whole** into a Blob (no streaming). **Why:** the format is one
  encrypted blob per file and files are at most 25 MB by default; a video plays from its object
  URL with seeking. Streaming would need a chunked file format first.
