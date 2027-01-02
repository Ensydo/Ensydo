/**
 * What a line said before a link's menu changed it, until the view has the change: the view comes
 * again with the old text meanwhile, and a second change made from that would undo the first.
 */
export class OlderTexts {
  #texts: string[] = [];

  /** The line says `to` now, no longer `from`. */
  changed(from: string, to: string) {
    // Back to what it said: from here on, any text that comes may be another device's.
    if (this.#texts.includes(to)) this.#texts = [];
    else this.#texts.push(from);
  }

  /** Whether `text`, from the view, is to be shown: not one from before the changes. */
  takes(text: string) {
    if (this.#texts.includes(text)) return false;
    this.#texts = [];
    return true;
  }

  clear() {
    this.#texts = [];
  }
}
