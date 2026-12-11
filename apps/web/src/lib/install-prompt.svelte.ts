/**
 * Installing the web app as an app (a PWA, Apps & devices): Chromium browsers fire
 * `beforeinstallprompt` once, soon after the page loads, when the app can be installed; it's kept
 * here to be shown on a tap. Imported by the root layout, so the listener is there before it
 * fires. Firefox and Safari never fire it (Safari on an iPhone: Share › Add to Home Screen).
 */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

class Install {
  #event = $state<InstallPrompt | null>(null);
  /** Running as an installed app already (its own window, or from the home screen) */
  installed = $state(
    typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches,
  );
  /** The browser offers to install it now */
  get available() {
    return !!this.#event && !this.installed;
  }

  constructor() {
    if (typeof window === 'undefined') return;
    addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.#event = e as InstallPrompt;
    });
    addEventListener('appinstalled', () => {
      this.#event = null;
      this.installed = true;
    });
  }

  async prompt() {
    const e = this.#event;
    if (!e) return;
    await e.prompt();
    const { outcome } = await e.userChoice;
    // Taken: it can't be offered again; dismissed: the browser fires the event again later.
    this.#event = null;
    if (outcome === 'accepted') this.installed = true;
  }
}

export const install = new Install();
