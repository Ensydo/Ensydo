/**
 * Where someone's own words show (titles, notes, list and section names, tags, comments, names
 * and addresses, search), for Send feedback's screenshot to grey them out unless they choose to
 * show them. Kept here, by the parts' test IDs, rather than marked in each component; everything
 * typed into (fields, editors) is in it by itself. More greyed out than needed beats less.
 */
export const PRIVATE = [
  // Typed in: fields, the rich text editor (descriptions, comments, list notes), titles
  'input:not([type=checkbox], [type=radio], [type=range], [type=color])',
  'textarea',
  '[contenteditable]:not([contenteditable=false])',
  '.markdown-editor',
  // Tasks: rows, cards, the detail, checklists, comments, files
  ...[
    'task-title',
    'title-link',
    'task-up',
    'task-list',
    'task-section',
    'task-description',
    'checklist-item',
    'checklist-done-list',
    'detail-title',
    'inline-title',
    'card-folded-title',
    'card-place',
    'detail-place',
    'detail-checklist',
    'assignee',
    'tag',
    'tag-option',
    'comment-author',
    'comment-body',
    'comments-latest',
    'comment-file',
    'attachment',
    // Lists, areas, sections, the header, navigation
    'list-name',
    'area-name',
    'saved-filter',
    'section-name',
    'group',
    'header-section',
    'header-section-menu',
    'header-filter-tag',
    'list-notes',
    'nav-place',
    'nav-recent',
    'nav-recent-task',
    'nav-strip-label',
    'sidebar-account-name',
    'drawer-account',
    // Calendar
    'calendar-event',
    'calendar-task',
    'calendar-span',
    'calendar-month-item',
    'calendar-drop-preview',
    'schedule-event',
    'event-details',
    'calendar',
    // Habits
    'habit-name',
    'habit-title',
    'list-habit-name',
    'list-habit-list',
    'habit-category',
    // Search
    'search-task',
    'search-task-place',
    'search-context',
    'search-context-file',
    'search-recent-change',
    'search-habit',
    'search-list',
    'search-list-info',
    'tag-view',
    'fs-result',
    'fs-search',
    // Undo, history, drafts, reminders
    'undo-dock',
    'activity-title',
    'history-list-name',
    'draft-title',
    'draft-where',
    'reminder-title',
    // People: the account, members, invites
    'account-card',
    'person',
    'person-details',
    'pending-invite',
    'template-name',
  ].map((id) => `[data-testid="${id}"]`),
  'h1[data-page-title]',
  '.pill-label',
].join(', ');

/**
 * A picture of what's on screen, drawn from the page itself (no permission prompt, works in the
 * Android app too), leaving out `skip` and everything in it: Send feedback's own sheet and its
 * shade, so what's under them shows. At the screen's pixel density, up to 2×. Two copies of the
 * same moment: `shown` as it is, and `greyed`, where the text of everything `PRIVATE` is a grey
 * bar where it stood and its pictures grey boxes (in the copy only: the page doesn't change), so
 * the layout shows and the words don't. The page is copied once (the slow part) and drawn twice.
 * The library is loaded only when someone takes one.
 */
export async function captureView(
  skip: readonly Element[],
): Promise<{ shown: Blob; greyed: Blob }> {
  const { domToBlob, domToForeignObjectSvg } = await import('modern-screenshot');
  const body = document.body;
  const style = getComputedStyle(body);
  const options = {
    width: innerWidth,
    height: innerHeight,
    scale: Math.min(2, devicePixelRatio || 1),
    backgroundColor: style.backgroundColor,
    type: 'image/png',
  };
  const svg = await domToForeignObjectSvg(body, {
    ...options,
    filter: (node) => !(node instanceof Element && skip.includes(node)),
  });
  // An SVG it made is drawn as it is.
  const shown = await domToBlob(svg, options);
  const root = svg.querySelector('foreignObject')?.firstElementChild;
  if (!root) throw new Error('screenshot: nothing copied');
  // Opaque, so it covers colour emoji too: the text's colour a fifth of the way into the page's.
  const bar = `color-mix(in srgb, ${style.color} 22%, ${style.backgroundColor})`;
  for (const el of root.querySelectorAll<HTMLElement | SVGElement>(
    `:is(${PRIVATE}), :is(${PRIVATE}) *`,
  ))
    greyOut(el, bar);
  // Text a ::before or ::after writes (a bare task link's title): the library gives each a rule
  // of its own with its colour, which the inline colour greyOut sets doesn't reach.
  const sheet = document.createElementNS('http://www.w3.org/1999/xhtml', 'style');
  sheet.textContent =
    '[data-greyed]::before, [data-greyed]::after { color: transparent !important; ' +
    '-webkit-text-fill-color: transparent !important; text-shadow: none !important; ' +
    `background-image: none !important; text-decoration: line-through ${bar} !important; ` +
    'text-decoration-thickness: 1.05em !important; text-decoration-skip-ink: none !important }';
  root.append(sheet);
  return { shown, greyed: await domToBlob(svg, options) };
}

/** Pictures in someone's own things (attachments, images in notes, photos): a grey box instead */
const MEDIA = new Set(['IMG', 'VIDEO', 'CANVAS', 'PICTURE', 'IFRAME', 'OBJECT', 'EMBED']);

/**
 * One element's text as a grey bar along each of its lines; a field's value, a picture or a
 * background image as a grey box
 */
function greyOut(el: HTMLElement | SVGElement, bar: string) {
  // An empty field shows only its hint (ours, not theirs).
  if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && !el.value) return;
  if (MEDIA.has(el.tagName)) {
    // A box of its size and place (its styles came along inline), with nothing to load.
    const box = document.createElement('span');
    box.style.cssText = el.style.cssText;
    if (!/display:/.test(box.style.cssText)) box.style.display = 'inline-block';
    box.style.setProperty('background', bar, 'important');
    el.replaceWith(box);
    return;
  }
  el.setAttribute('data-greyed', '');
  const set = (name: string, value: string) => el.style.setProperty(name, value, 'important');
  if (el.style.backgroundImage && el.style.backgroundImage !== 'none') set('background', bar);
  set('color', 'transparent');
  set('-webkit-text-fill-color', 'transparent');
  set('text-shadow', 'none');
  set('caret-color', 'transparent');
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    set('background', bar);
    return;
  }
  // A line through the text as thick as it is tall: a bar that follows its words and lines,
  // clipped where the text is.
  set('text-decoration-line', 'line-through');
  set('text-decoration-thickness', '1.05em');
  set('text-decoration-color', bar);
  set('text-decoration-skip-ink', 'none');
}
