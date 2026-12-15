// The translator without the dictionary, so the browser only downloads the Hindi strings when
// Hindi is on (the server passes them down; see app/layout.tsx and lib/i18n.tsx).

// Empty (null or undefined) gives '' so a message that may be missing can be passed straight in.
export type T = (text: string | null | undefined, ...values: unknown[]) => string;

// Same as a template string: every value is turned into text with String().
const fill = (text: string, values: unknown[]) => (values.length ? text.replace(/\{(\d+)\}/g, (m, i) => (Number(i) < values.length ? String(values[Number(i)]) : m)) : text);

// With no dictionary every text is shown as written (English).
export function makeT(dict: Record<string, string> | null): T {
  if (dict) return (text, ...values) => (text == null ? '' : fill(dict[text] ?? text, values));
  return (text, ...values) => (text == null ? '' : fill(text, values));
}
