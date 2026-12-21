/**
 * Reads the JSON a model wrote, the way it wrote it. Models put real line breaks and unescaped
 * quotes inside long text, leave a comma behind, or stop in the middle when they run out of
 * room. JSON.parse throws a whole world bible away for any one of those.
 */

export interface ReadJson {
  value: unknown;
  /** False when the text ended before the JSON did. What was finished is in `value`. */
  complete: boolean;
}

/** Where a value can start: an object with a key, or a list of something. */
const START = /\{\s*(?:["}]|[A-Za-z_]\w*\s*:)|\[\s*(?:[[{"\]]|-?\d)/;
const CUT = Symbol('cut');
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' };

type Place = 'key' | 'value' | 'item';

class Reader {
  at = 0;
  cut = false;
  constructor(private readonly s: string) {}

  private space(): void {
    while (this.at < this.s.length && /\s/.test(this.s[this.at])) this.at += 1;
  }

  /** Whether the quote just passed ends the text, judged by what comes after it. */
  private ends(place: Place): boolean {
    const rest = this.s.slice(this.at, this.at + 200);
    if (/^\s*$/.test(rest)) return true;
    if (place === 'key') return /^\s*:/.test(rest);
    // The next key, with or without the comma before it.
    if (place === 'value') return /^\s*(?:,\s*)?(?:\}|"[^"\n]{1,80}"\s*:|$)/.test(rest);
    return /^\s*(?:\]|,\s*(?:["[{\]]|-?\d|true\b|false\b|null\b|$))/.test(rest);
  }

  private text(place: Place): string | typeof CUT {
    this.at += 1;
    let out = '';
    while (this.at < this.s.length) {
      const ch = this.s[this.at];
      this.at += 1;
      if (ch === '\\') {
        const next = this.s[this.at] ?? '';
        const hex = next === 'u' ? this.s.slice(this.at + 1, this.at + 5) : '';
        if (/^[0-9a-f]{4}$/i.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          this.at += 5;
        } else {
          out += ESCAPES[next] ?? next;
          this.at += 1;
        }
      } else if (ch === '"' && this.ends(place)) {
        return out;
      } else {
        out += ch;
      }
    }
    this.cut = true;
    return CUT;
  }

  private bare(): unknown {
    const from = this.at;
    while (this.at < this.s.length && !/[,}\]\n]/.test(this.s[this.at])) this.at += 1;
    if (this.at >= this.s.length) {
      this.cut = true;
      return CUT;
    }
    const word = this.s.slice(from, this.at).trim();
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null' || word === '') return null;
    return /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(word) ? Number(word) : word;
  }

  value(place: Place): unknown {
    this.space();
    const ch = this.s[this.at];
    if (ch === undefined) {
      this.cut = true;
      return CUT;
    }
    if (ch === '{') return this.object();
    if (ch === '[') return this.list();
    return ch === '"' ? this.text(place) : this.bare();
  }

  private object(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    this.at += 1;
    for (;;) {
      this.space();
      const ch = this.s[this.at];
      if (ch === undefined) {
        this.cut = true;
        return out;
      }
      this.at += ch === '}' || ch === ',' ? 1 : 0;
      if (ch === '}') return out;
      if (ch === ',') continue;
      let key: string | typeof CUT;
      if (ch === '"') key = this.text('key');
      else {
        const word = /^[^:,}\]\n]+/.exec(this.s.slice(this.at, this.at + 120))?.[0];
        // Nothing that can be a key: step over it, so a stray mark never stops the reading.
        if (!word) { this.at += 1; continue; }
        this.at += word.length;
        key = word.trim();
      }
      if (key === CUT) return out;
      this.space();
      if (this.s[this.at] !== ':') continue;
      this.at += 1;
      const v = this.value('value');
      if (v === CUT) return out;
      // Never through assignment: a key called __proto__ must stay an ordinary key.
      Object.defineProperty(out, key, { value: v, enumerable: true, configurable: true, writable: true });
      if (this.cut) return out;
    }
  }

  private list(): unknown[] {
    const out: unknown[] = [];
    this.at += 1;
    for (;;) {
      this.space();
      const ch = this.s[this.at];
      if (ch === undefined) {
        this.cut = true;
        return out;
      }
      this.at += ch === ']' || ch === ',' ? 1 : 0;
      if (ch === ']') return out;
      if (ch === ',') continue;
      if (ch === '}') { this.at += 1; continue; }
      const v = this.value('item');
      // A half-written row (a person with a name and nothing else) is worse than none.
      if (v === CUT || this.cut) return out;
      out.push(v);
    }
  }
}

/** The JSON in a model's reply, or null when it holds none. */
export function readJson(raw: string): ReadJson | null {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '').trim();
  const start = text.search(START);
  if (start < 0) return null;
  const close = text[start] === '{' ? '}' : ']';
  const end = text.lastIndexOf(close);
  if (end > start) {
    try {
      return { value: JSON.parse(text.slice(start, end + 1)), complete: true };
    } catch { /* read it the patient way */ }
  }
  const reader = new Reader(text.slice(start));
  const value = reader.value('item');
  return { value, complete: !reader.cut };
}
