// Text that must fit a fixed width without being cut off mid-word or ellipsised: a preview of a message in a
// list. Pure (the measure is passed in): tested.

/** The first `maxLines` lines of `text` wrapped at word boundaries to `maxW`; no ellipsis. A single word wider
 *  than a line is broken where it reaches the edge (a path or a URL). Whatever doesn't fit is left out. */
export function linesAtWords(measure: (s: string) => number, text: string, maxW: number, maxLines: number): string[] {
  const out: string[] = [];
  let line = '';
  const push = (s: string) => { if (out.length < maxLines) out.push(s); };
  for (const word0 of String(text).replace(/\s+/g, ' ').trim().split(' ')) {
    let word = word0;
    // a word wider than a whole line: break it where it reaches the edge
    while (measure(word) > maxW && out.length < maxLines) {
      if (line) { push(line); line = ''; continue; }
      let n = word.length; while (n > 1 && measure(word.slice(0, n)) > maxW) n--;
      push(word.slice(0, n)); word = word.slice(n);
    }
    if (out.length >= maxLines) break;
    const t = line ? `${line} ${word}` : word;
    if (measure(t) > maxW && line) { push(line); line = word; } else line = t;
    if (out.length >= maxLines) break;
  }
  if (line && out.length < maxLines) out.push(line);
  return out;
}
