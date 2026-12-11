// Draws the page's Mermaid diagrams in the site's colours, and again when the theme changes
// (Starlight sets <html data-theme>). Mermaid is loaded only on pages that have one.
//
// The sources stay plain Mermaid (docs/crypto.md, which GitHub draws too). Here each labelled node
// gets an icon for its kind (:::key, :::cipher, :::way) and a bold first line, before Mermaid
// measures the labels, so the boxes are sized with them. The icons are CSS masks
// (MarkdownContent.astro).

let count = 0;

/** `id["Title<br/><small>…</small>"]:::kind` → icon + bold title, for every node shape we use. */
export function decorate(source: string): string {
  return source.replace(
    /(\(?\[")([^"]*)("\]\)?)(:::(\w+))?/g,
    (_, open: string, label: string, close: string, cls = '', kind = '') => {
      const [head, ...rest] = label.split('<br/>');
      const icon = ['key', 'cipher', 'way'].includes(kind) ? `<i class='mi mi-${kind}'></i>` : '';
      const title = `<b>${icon}${head}</b>`;
      return `${open}${[title, ...rest].join('<br/>')}${close}${cls}`;
    },
  );
}

/**
 * A CSS colour as `rgb()`/`rgba()`: Mermaid's colour code reads only hex, rgb and hsl, and throws
 * on the theme's `oklch()` (then no diagram is drawn at all). Painted on a pixel and read back,
 * which takes any colour the browser knows.
 */
let pixel: CanvasRenderingContext2D | null = null;
export function toRgb(color: string): string {
  if (!color) return color;
  pixel ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!pixel) return color;
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = '#000';
  pixel.fillStyle = color;
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
  return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${(a! / 255).toFixed(3)})`;
}

function themeVariables() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => toRgb(css.getPropertyValue(name).trim());
  const dark = document.documentElement.dataset.theme === 'dark';
  return {
    darkMode: dark,
    fontFamily: getComputedStyle(document.body).fontFamily,
    fontSize: '14px',
    background: v('--sl-color-bg'),
    primaryColor: v('--md-plain-bg'),
    primaryTextColor: v('--sl-color-white'),
    primaryBorderColor: v('--md-plain-line'),
    lineColor: v('--sl-color-gray-4'),
    textColor: v('--sl-color-gray-2'),
    secondaryColor: v('--sl-color-gray-6'),
    tertiaryColor: v('--sl-color-gray-6'),
    clusterBkg: v('--md-cluster-bg'),
    clusterBorder: v('--md-cluster-line'),
    edgeLabelBackground: v('--sl-color-bg'),
    // Sequence diagrams
    actorBkg: v('--md-plain-bg'),
    actorBorder: v('--md-plain-line'),
    actorTextColor: v('--sl-color-white'),
    actorLineColor: v('--md-cluster-line'),
    signalColor: v('--sl-color-gray-3'),
    signalTextColor: v('--sl-color-gray-2'),
    noteBkgColor: v('--md-key-bg'),
    noteBorderColor: v('--md-key-line'),
    noteTextColor: v('--sl-color-white'),
  };
}

async function draw(figures: HTMLElement[]) {
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({
    startOnLoad: false,
    theme: 'base',
    look: 'neo',
    themeVariables: themeVariables(),
    flowchart: {
      curve: 'basis',
      padding: 18,
      wrappingWidth: 240,
      nodeSpacing: 36,
      rankSpacing: 52,
      htmlLabels: true,
    },
    sequence: { mirrorActors: false, messageAlign: 'center', actorMargin: 70, boxMargin: 12 },
  });
  for (const figure of figures) {
    const source = figure.querySelector('.mermaid-source')?.textContent ?? '';
    const { svg } = await mermaid.render(`mermaid-${++count}`, decorate(source));
    figure.querySelector('svg')?.remove();
    figure.insertAdjacentHTML('beforeend', svg);
    const drawn = figure.querySelector('svg');
    // On phones a diagram keeps a readable size and scrolls sideways instead of shrinking.
    const natural = parseFloat(drawn?.style.maxWidth ?? '') || 0;
    if (drawn && natural) drawn.style.minWidth = `${Math.min(natural, 620)}px`;
    figure.dataset.drawn = '';
  }
}

export function drawDiagrams() {
  const figures = [...document.querySelectorAll<HTMLElement>('.mermaid-diagram')];
  if (!figures.length) return;
  void draw(figures);
  new MutationObserver(() => void draw(figures)).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
}
