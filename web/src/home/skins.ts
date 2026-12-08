// The menu's look: ONE skeleton (layout, order and every word are the same in
// every scene) with a skin per scene taken from that scene's art. A skin is a small typed set of tokens:
// the band the text sits on, the inks, the selection colour, the status colours, two pixel fonts, an
// edge style and a selection marker. Text only ever sits on the solid band (or on the selection bar), so
// legibility is structural: every skin must pass contrastReport() (≥ 4.5:1, a test), whatever the room.
// A scene without a skin of its own uses the default (the rented room's) until it gets one.
import { setting } from '../settings.ts';

/** Fonts bundled with the page (OFL; web/assets/fonts). Pixel fonts are crisp only on their grid. */
export type PixelFont = 'press-start' | 'silkscreen' | 'silkscreen-bold' | 'jersey';
/** How the band's edge is drawn: rain-streak dither, an ordered (Bayer) dither, halftone dots, low-poly facets, or a straight rule. */
export type Edge = 'rain' | 'bayer' | 'halftone' | 'facets' | 'rule';
/**
 * The selection marker: a stepped pixel bar with an arrow; a full block with a caret; a chamfered plate
 * with a chevron; an inked comic box with a hard shadow; a rounded bar.
 */
export type Marker = 'pixel' | 'block' | 'chevron' | 'ink' | 'round';
/**
 * How panels come in (150–300 ms, never blocking input): a stepped slide; a wipe; the closet's terminal
 * reveal, line by line; the station's HUD slide; a comic panel's pop; a plain slide for the bright office.
 */
export type Motion = 'step' | 'wipe' | 'lines' | 'hud' | 'pop' | 'slide';
/** What frames the wider screens: nothing, a DOS double rule, or a station HUD's corner brackets. */
export type Frame = 'none' | 'double' | 'hud';

export interface MenuSkin {
  /** The solid band every word sits on. */
  band: string;
  /** Text: headings and items, body text, quiet text (labels, meta, placeholders). */
  ink: string; ink2: string; ink3: string;
  /** The selection bar and the text on it. */
  acc: string; accInk: string;
  /** Session states in the picker. */
  run: string; wait: string; end: string;
  /** Rules under headings. */
  line: string;
  /** A text field's background. */
  field: string;
  /** Title and headings; menu items, labels and values. Dense text is always IBM Plex Mono. */
  display: PixelFont; label: PixelFont;
  /** The colour of a hard one-unit drop shadow under the title (pixel-art shadow, never a glow), or none. */
  shadow: string | null;
  edge: Edge; marker: Marker; frame: Frame; motion: Motion;
  /** A second accent for small marks (orbital's LED red: the chevron, the rule's first segment). */
  led?: string;
}

/** Rented room, id nightshift (pixel 3D, a desk lamp, neon, rain): lamp-cream ink on a deep plum band, a neon-pink selection. */
const NIGHTSHIFT: MenuSkin = {
  band: '#140b20', ink: '#ffe9c7', ink2: '#d4c6ea', ink3: '#b3a3cf',
  acc: '#ff6fae', accInk: '#1a0f24',
  run: '#7dffb8', wait: '#ffd36f', end: '#b3a3cf',
  line: '#4a3566', field: '#0b0614',
  display: 'press-start', label: 'press-start', shadow: '#05020a',
  edge: 'rain', marker: 'pixel', frame: 'none', motion: 'step',
};

/** Empty office, id afterhours (comic ink on paper, halftone, red spot colour): a paper caption box, black ink, a red selection. */
const AFTERHOURS: MenuSkin = {
  band: '#f3ead6', ink: '#141414', ink2: '#2e2a26', ink3: '#4f4740',
  acc: '#c4202f', accInk: '#fff8ec',
  run: '#17612b', wait: '#7a4a00', end: '#4f4740',
  line: '#141414', field: '#fffaf0',
  display: 'jersey', label: 'silkscreen-bold', shadow: '#c4202f',
  edge: 'halftone', marker: 'ink', frame: 'none', motion: 'pop',
};
/** Server closet, id closet (1-bit amber dither): exactly two colours; state by form, not colour. */
const CLOSET: MenuSkin = {
  band: '#000000', ink: '#ffb000', ink2: '#ffb000', ink3: '#ffb000',
  acc: '#ffb000', accInk: '#000000',
  run: '#ffb000', wait: '#ffb000', end: '#ffb000',
  line: '#ffb000', field: '#000000',
  display: 'silkscreen-bold', label: 'silkscreen-bold', shadow: null,
  edge: 'bayer', marker: 'block', frame: 'double', motion: 'lines',
};
/** Space station, id orbital (a low-poly station): flat navy facets, a station HUD's brackets, LED red and LCD green, a pale-cyan plate. */
const ORBITAL: MenuSkin = {
  band: '#0e1034', ink: '#eef1ff', ink2: '#c3c8f0', ink3: '#a9b0e4',
  acc: '#86e8ff', accInk: '#0b0d2c',
  run: '#6dff8a', wait: '#ffbe6b', end: '#a9b0e4',
  line: '#3a3f86', field: '#090b26',
  display: 'jersey', label: 'silkscreen', shadow: null,
  edge: 'facets', marker: 'chevron', frame: 'hud', motion: 'hud', led: '#ff4a3a',
};
/** Open-plan office, id openplan (a bright, flat office): a white band, deep navy ink, a friendly violet-blue selection with round corners. */
const OPENPLAN: MenuSkin = {
  band: '#f6f6fb', ink: '#1b1d3a', ink2: '#34365a', ink3: '#55587a',
  acc: '#4446c9', accInk: '#ffffff',
  run: '#0f7a3d', wait: '#8a5200', end: '#55587a',
  line: '#c9cbe6', field: '#ffffff',
  display: 'silkscreen-bold', label: 'silkscreen', shadow: null,
  edge: 'rule', marker: 'round', frame: 'none', motion: 'slide',
};
/** High-rise office, id skyscraper (night glass above the city): near-black glass, warm white ink, a gold selection and gold rules. */
const SKYSCRAPER: MenuSkin = {
  band: '#0a0e18', ink: '#f3ead8', ink2: '#cfc7b6', ink3: '#a8a090',
  acc: '#e6b450', accInk: '#1a1203',
  run: '#7fe0a0', wait: '#f0c060', end: '#a8a090',
  line: '#3d3627', field: '#05070d',
  display: 'jersey', label: 'silkscreen', shadow: null,
  edge: 'rule', marker: 'chevron', frame: 'none', motion: 'wipe',
};
/** Co-working space, id coworking (warm brick and wood, a riso print's grain): a brown band, cream ink, an orange selection. */
const COWORKING: MenuSkin = {
  band: '#2b1711', ink: '#fbe8cc', ink2: '#ecd0ad', ink3: '#d2ad88',
  acc: '#ff8a3d', accInk: '#2a1004',
  run: '#9be27a', wait: '#ffd36f', end: '#d2ad88',
  line: '#6b3a24', field: '#1c0e0a',
  display: 'silkscreen-bold', label: 'silkscreen-bold', shadow: '#120804',
  edge: 'bayer', marker: 'block', frame: 'none', motion: 'step',
};

export const DEFAULT_SKIN: MenuSkin = NIGHTSHIFT;
/** Per-scene skins (a new scene without one uses DEFAULT_SKIN until it gets its own). */
export const SKINS: Record<string, MenuSkin> = {
  nightshift: NIGHTSHIFT, afterhours: AFTERHOURS, closet: CLOSET, orbital: ORBITAL,
  openplan: OPENPLAN, skyscraper: SKYSCRAPER, coworking: COWORKING,
};

export const skinFor = (sceneId: string, skins: Record<string, MenuSkin> = SKINS): MenuSkin => skins[sceneId] ?? DEFAULT_SKIN;

const FONT: Record<PixelFont, string> = {
  'press-start': "'Press Start 2P', monospace", silkscreen: "'Silkscreen', monospace", 'silkscreen-bold': "'Silkscreen Bold', monospace", jersey: "'Jersey 10', monospace",
};
/** The skin as CSS custom properties (home.css reads only these) plus the data attributes for edge and marker. */
export function skinVars(s: MenuSkin): Record<string, string> {
  return {
    '--band': s.band, '--ink': s.ink, '--ink2': s.ink2, '--ink3': s.ink3, '--acc': s.acc, '--accink': s.accInk,
    '--run': s.run, '--wait': s.wait, '--end': s.end, '--line': s.line, '--field': s.field,
    '--disp': FONT[s.display], '--lab': FONT[s.label], '--tshadow': s.shadow ? `var(--u) var(--u) 0 ${s.shadow}` : 'none',
    '--led': s.led ?? s.acc,
    // the edge: three strips of dither (75, 50, 25 % of the band's colour), cells on the unit grid
    ...edgeVars(s),
  };
}
/** Each edge's three strips (75, 50, 25 % of the band's colour) as SVG tiles on the unit grid: [w, h, shapes]. */
const TILES: Record<'rain' | 'bayer' | 'halftone', Array<[number, number, string]>> = {
  rain: [[4, 8, "<path d='M0 0h3v8H0zM3 0h1v3H3z'/>"], [4, 8, "<path d='M0 0h2v8H0zM2 2h1v3H2z'/>"], [4, 8, "<path d='M0 0h1v6H0zM2 4h1v3H2z'/>"]],
  bayer: [[2, 2, "<path d='M0 0h2v1H0zM0 1h1v1H0z'/>"], [2, 2, "<path d='M0 0h1v1H0zM1 1h1v1H1z'/>"], [4, 4, "<path d='M0 0h1v1H0zM2 2h1v1H2z'/>"]],
  halftone: [[4, 4, "<circle cx='2' cy='2' r='1.9'/><circle cx='0' cy='0' r='1.2'/><circle cx='4' cy='0' r='1.2'/><circle cx='0' cy='4' r='1.2'/><circle cx='4' cy='4' r='1.2'/>"], [4, 4, "<circle cx='2' cy='2' r='1.4'/><circle cx='0' cy='0' r='0.8'/><circle cx='4' cy='0' r='0.8'/><circle cx='0' cy='4' r='0.8'/><circle cx='4' cy='4' r='0.8'/>"], [4, 4, "<circle cx='2' cy='2' r='0.8'/>"]],
};
function edgeVars(s: MenuSkin): Record<string, string> {
  if (s.edge === 'facets' || s.edge === 'rule') return { '--pat75': 'none', '--pat50': 'none', '--pat25': 'none', '--tile75': '0 0', '--tile50': '0 0', '--tile25': '0 0' };
  const out: Record<string, string> = {};
  const crisp = s.edge === 'halftone' ? '' : " shape-rendering='crispEdges'";
  TILES[s.edge].forEach(([w, h, shapes], i) => {
    const k = ['75', '50', '25'][i]!;
    out[`--pat${k}`] = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'${crisp}><g fill='${s.band}'>${shapes}</g></svg>`)}")`;
    out[`--tile${k}`] = `calc(var(--u) * ${w}) calc(var(--u) * ${h})`;
  });
  return out;
}
/**
 * The plainer screens (Settings, the consent pop-up, the bar's pop-ups) take the current scene's palette,
 * accent and heading font, with the body font kept for reading (home.css `.skinned`).
 */
export function skinChrome(el: HTMLElement | null, sceneId?: string): void {
  if (!el) return;
  applySkin(el, skinFor(sceneId || setting('scene')));
  el.classList.add('skinned');
}
export function applySkin(el: HTMLElement, s: MenuSkin): void {
  for (const [k, v] of Object.entries(skinVars(s))) el.style.setProperty(k, v);
  el.dataset.edge = s.edge; el.dataset.marker = s.marker; el.dataset.frame = s.frame; el.dataset.display = s.display; el.dataset.motion = s.motion;
}

// ---------------------------------------------------------------- contrast (WCAG 2)
const lin = (c: number) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) throw new Error(`not a #rrggbb colour: ${hex}`);
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map(h => lin(parseInt(h, 16)));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}
/** Every text colour against what is behind it: the band, the selection bar, a field. */
export function contrastReport(s: MenuSkin): Array<{ what: string; ratio: number }> {
  const pairs: Array<[string, string, string]> = [
    ['ink on band', s.ink, s.band], ['ink2 on band', s.ink2, s.band], ['ink3 on band', s.ink3, s.band],
    ['running on band', s.run, s.band], ['waiting on band', s.wait, s.band], ['ended on band', s.end, s.band],
    ['selected text on the selection', s.accInk, s.acc], ['the selection on band (focus)', s.acc, s.band],
    ['ink in a field', s.ink, s.field], ['placeholder in a field', s.ink3, s.field],
  ];
  return pairs.map(([what, fg, bg]) => ({ what, ratio: Math.round(contrast(fg, bg) * 100) / 100 }));
}
