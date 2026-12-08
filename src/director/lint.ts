// Line lint + speech text, shared by replay and live.
//
// lintLine: the shared script plays in every scene, so a line that names a set's
// props, or reads out digits the screen already shows, is dropped.
// speakText: what the TTS reads (subtitles keep the original). Pronunciation only, never different
// words: no swear asterisks, numbers, times and file names as they are said.

const PROP_WORDS = /\b(cans|(?:a|the|another|empty|energy|this|one more|first|second|third|fourth|fifth|sixth) can|cigarettes?|smok(e|ing)|ashtray|lighter|plant|fern|rain|raining|neon|window|blinds?|mugs?|tea|coffee|pizza|cat|kitty|birds?|snow|stove|fireplace|poster|lamp|bulb|racks?|pipe|drip|porthole|earth|stars|cleaner|balloon|whiteboard|landlord|pho|radiator)\b/i;
const DIGITS = /\d/;
// figures spelled out (for a persona whose front matter says `figures: off`): amounts ("eight thousand off", "half a
// million"), counts ("four red"), spans and clock readings ("nineteen minutes", "six forty-one"). A
// magnitude in plain words stays: "a hundred times too much", "one test still red".
const NUM = '(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:-(?:one|two|three|four|five|six|seven|eight|nine))?';
const SPOKEN_FIGURES = new RegExp(`\\b(?:${NUM}|one)[\\s-]+hundred\\b|\\b(?:thousand|million|billion)s?\\b|\\b${NUM}\\s+(?:red|green|tests?|failures?|failed|passed|minutes?|seconds?)\\b|\\b${NUM}\\s+(?:oh\\s+)?(?:ten|twenty|thirty|forty|fifty)(?:-\\w+)?\\b`, 'i');

/** `props`: a line written for one room (it carries its scene, and plays only there) may name that room's props. */
export function lintLine(text: string, { figures = true, props = false }: { figures?: boolean; props?: boolean } = {}): 'prop' | 'digits' | 'figures' | null {
  const plain = String(text).replace(/\[[^\]]+\]/g, ' ');
  if (!props && PROP_WORDS.test(plain)) return 'prop';
  if (DIGITS.test(plain)) return 'digits';
  if (!figures && SPOKEN_FIGURES.test(plain)) return 'figures';
  return null;
}

const ONES: string[] = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS: string[] = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function words(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
  if (n < 1000) return ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' and ' + words(n % 100) : '');
  if (n < 1e6) return words(Math.floor(n / 1000)) + ' thousand' + (n % 1000 ? ' ' + words(n % 1000) : '');
  return String(n);
}

export function speakText(text: string): string {
  let s = String(text).replace(/\*([^*]+)\*/g, '$1');
  // pronunciation only: the caption shows what the dev says (currency codes are the narrator's to write as spoken)
  s = s.replace(/\b(UTC|GMT|CET|CEST|EST|EDT|PST|PDT)\b/g, (m: string) => m.split('').join('.') + '.');
  s = s.replace(/\b(\d{1,2}):(\d{2})\b/g, (_m, h: string, mi: string) => `${words(+h)} ${+mi === 0 ? "o'clock" : +mi < 10 ? 'oh ' + words(+mi) : words(+mi)}`);
  s = s.replace(/\b(\d+)\.(\d+)\b/g, (_m, a: string, b: string) => `${words(+a)} point ${b.split('').map(d => ONES[+d]!).join(' ')}`);
  s = s.replace(/\b\d{1,6}\b/g, (m: string) => words(+m));
  s = s.replace(/\.py\b/g, ' dot py').replace(/_/g, ' ');
  // capitalise sentence starts the substitutions may have lowered
  return s.replace(/(^|[.!?]\s+|\]\s*)([a-z])/g, (_m, a: string, c: string) => a + c.toUpperCase());
}
