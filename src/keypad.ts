// What the Keypad keys of one Stream Deck typed: digits, one decimal separator, one decimal. The Go keys of that
// Stream Deck show it and send it. Cleared after Go, or when nothing was typed for a while. No Stream Deck import.

/** Typing stops counting after this long without a key. */
export const IDLE_MS = 15_000;
/** How long a Go key shows "Sent" with the value it sent. */
export const SENT_MS = 2_000;

export type Typed = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'decimal' | 'delete';

export class KeypadEntry {
  /** The typed text, with a point as the separator: "", "12", "123.", "123.5". */
  #text = '';
  /** The value a Go key just sent, shown until the time is up. */
  #sent: { text: string; until: number } | null = null;
  readonly #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  get text(): string {
    return this.#text;
  }

  /** The typed value in degrees, or undefined when nothing (or only a separator) is typed. */
  value(): number | undefined {
    if (!/\d/.test(this.#text)) return undefined;
    return Number(this.#text.endsWith('.') ? this.#text.slice(0, -1) : this.#text);
  }

  /** The value just sent, while a Go key shows it. */
  sent(): string | undefined {
    return this.#sent && this.#sent.until > this.#now() ? this.#sent.text : undefined;
  }

  /**
   * A key was pressed. False when it adds nothing: a fourth digit before the separator, a second separator, a second
   * decimal, Delete with nothing typed.
   */
  type(key: Typed): boolean {
    const t = this.#text;
    let next: string;
    if (key === 'delete') {
      if (!t) return false;
      next = t.slice(0, -1);
    } else if (key === 'decimal') {
      if (t.includes('.')) return false;
      next = `${t || '0'}.`;
    } else {
      const [whole = '', decimals] = t.split('.');
      if (decimals !== undefined) {
        if (decimals.length >= 1) return false;
        next = `${t}${key}`;
      } else {
        if (whole.length >= 3) return false;
        // "0" then "4" is 4, not 04.
        next = whole === '0' ? key : `${t}${key}`;
      }
    }
    this.#sent = null;
    this.#set(next);
    return true;
  }

  /** A Go key sent the value: it shows "Sent" for a moment, and typing starts again. */
  markSent(display: string): void {
    this.#sent = { text: display, until: this.#now() + SENT_MS };
    this.#set('');
    setTimeout(() => this.#changed(), SENT_MS + 10).unref?.();
  }

  clear(): void {
    this.#sent = null;
    this.#set('');
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(text: string): void {
    this.#text = text;
    clearTimeout(this.#timer);
    if (text) {
      this.#timer = setTimeout(() => this.clear(), IDLE_MS);
      this.#timer.unref?.();
    }
    this.#changed();
  }

  #changed(): void {
    for (const l of [...this.#listeners]) {
      try {
        l();
      } catch {
        // A key reports its own errors.
      }
    }
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#listeners.clear();
  }
}

/** The typed text as the keys show it, with the separator of the user's language: "123,5°". Empty: "". */
export function typedText(text: string, decimal: string): string {
  return text ? `${text.replace('.', decimal)}°` : '';
}
