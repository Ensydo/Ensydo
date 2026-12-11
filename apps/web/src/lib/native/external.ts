import { desktop } from './desktop';

/** Opens a page in the system browser, from the Android app (a Custom Tab) or the desktop app. */
export async function openExternal(url: string): Promise<void> {
  if (desktop) return desktop.openExternal(url);
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url });
}
