// Settings' search (pure, tested): every word typed must appear in what a row shows or is about: its own
// words (label, choices, hint, keywords) or its group's title and note (the line under the title).
export const searchWords = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);
/** Does a row match? No words: everything does. */
export function rowMatches(words: string[], rowText: string, group: { title: string; note?: string }): boolean {
  const text = `${rowText} ${group.title} ${group.note ?? ''}`.toLowerCase();
  return words.every(w => text.includes(w));
}
