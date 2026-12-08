// The scene contract. One recorded session plays on any scene with the same lines, voice and
// screen actions; a scene supplies only the room, the camera anchors, the art style and the idle
// gags. Everything else is global: the laptop desktop and its apps, the player, the audio engine,
// the camera rig and attention.
//
// A scene lives in web/src/scenes/<id>/index.ts (or .js behind this interface) and default-exports a
// SceneModule; the registry (./index.ts) adds its id.
import type * as THREE from 'three';
import type { LaptopTheme } from '../laptop.ts';
import type { Stage } from '../stage.ts';

export type Vec3 = [number, number, number];
export type Tod = 'night' | 'dawn' | 'day' | 'evening';
export type QualityLevel = 'high' | 'low';

/**
 * A camera anchor. hfov = [landscape, portrait] horizontal field of view in degrees; posP/lookP are
 * portrait overrides. The head is seated: `locked` and `back` set the lean line; for the other anchors
 * the eye TURNS to `look`, and their `pos` only sets how far the dev leans back and a torso shift toward it
 * (≤ 20 cm), so frame them by the look point and the fov, not by moving the camera.
 */
export interface Anchor { pos: Vec3; look: Vec3; hfov: [number, number]; posP?: Vec3; lookP?: Vec3 }
/**
 * Where the head may look. `locked` (leaned in, the screen ~70 % of the frame landscape, ~90 % of the
 * width portrait) and `back` (leaned back, the set reads at a glance) are required; the usual others are
 * window, door, desk, clock, shelf, poster, ceiling. Any extra name is an anchor the idle wander may use.
 */
export type Anchors = { locked: Anchor; back: Anchor } & Record<string, Anchor>;

/** The generic room state (effort, stress, decay, a vice): each scene maps it to its own props. */
export interface RoomState { cans: number; butts: number; droop: number; smoking: boolean }

export interface BuildContext {
  /** The laptop's canvas: put it on one 16:10 plane (UVs 0..1) with SCREEN_LAYER enabled (pixel.ts). */
  screenTexture: THREE.CanvasTexture;
  renderer: THREE.WebGLRenderer;
  portrait: boolean;
  /** The starting level; a scene may ignore it and implement only setQuality. */
  quality: QualityLevel;
  /**
   * Gives the main thread back (scheduler.yield, else a 0 ms timeout). A big scene builds as an async
   * function and awaits this between its parts (shell, props, textures, lights), so a cold build never
   * blocks the page for long; the stage awaits whatever build returns.
   */
  yield: () => Promise<void>;
}
export interface FrameInfo {
  clock: Date;
  /** CSS colour of the screen (red on errors): make the screen the key light. */
  glow: string;
  /** 0..1: typing and reading intensity. */
  workload: number;
  camera: THREE.PerspectiveCamera;
  /** Plays a manifest sound (e.g. a relay clunk when lights switch). */
  sfx: (name: string) => void;
}
export interface SceneHookContext { renderer: THREE.WebGLRenderer; scene: THREE.Scene; pipe: Pipeline; stage: Stage; camera?: THREE.PerspectiveCamera; portrait?: boolean }

/** The art style: renders the room and composites the laptop screen sharp. */
export interface Pipeline {
  setSize(cssW: number, cssH: number): void;
  render(scene: THREE.Scene, camera: THREE.Camera, screenTexture: THREE.Texture | null, t: number, blink: number): void;
  setQuality?(level: QualityLevel): void;
  /** [w, h] of the main scene target, for the debug overlay. */
  renderSize?(): [number, number];
  /** CSS px per art pixel when that's a whole number (pixel styles), else 0: the page snaps the stage to it. */
  pixelSnap?(): number;
  /** Free its render targets (a scene set dropped from the warm ones). */
  dispose?(): void;
}

/**
 * Something that happens in the room in a wait: the player picks one, the head looks at `shot`, the scene's
 * events[name] runs and `sfx` plays. `react`: the room event a person reacts to (a knock, the
 * mosquito, the dog): it happens only when a reviewed reaction for it exists in the episode's voice and
 * personality, and that reaction follows its sound (never an event that looks off-cue). `reactOptional`:
 * the dev's own doing (a burp) may happen without one. Without `react`: ambient, now and then at random.
 */
export interface IdleGag {
  name: string; shot?: string; sfx?: string; weight?: number;
  /** At least this many seconds between two of the same gag (people don't walk in every wait). */
  every?: number;
  react?: string; reactOptional?: boolean;
  /** What happens, in a few plain lower-case words, as the narrator is told it ("a thump from the flat upstairs");
   *  the shared events have theirs in src/shared/room-facts.ts. */
  says?: string;
  /** A sound s seconds before the event (footsteps up to the door): it plays even if the event is then dropped. */
  lead?: { sfx: string; s: number };
  /** The second half of one move, s seconds after the event (the mug back down after the sip): both or neither. */
  then?: { sfx: string; s: number };
  /** A small ambient sound that may also come while the dev works (the room clock's, every few minutes): heard, and
   *  at most a quick glance at it. Never a person or anything that needs a reaction. */
  work?: boolean;
  /** Not before this many seconds into a wait: people come late in a long wait (the cleaner, the pizza). */
  after?: number;
}

export interface SceneModule<R = unknown> {
  name: string;
  /** Camera anchors. A JS scene may still carry `_alias` inside them; the registry moves it to `alias`. */
  shots: Anchors;
  /** Names the director may use that this room maps to one of its anchors (window → a porthole). */
  alias?: Record<string, string>;
  build(scene: THREE.Scene, ctx: BuildContext): R | Promise<R>;
  createPipeline(renderer: THREE.WebGLRenderer, opts: { quality: QualityLevel }): Pipeline;
  update(room: R, t: number, dt: number, info: FrameInfo): void;
  setState(room: R, patch: Partial<RoomState>): void;
  getState(room: R): RoomState;
  /** night, dawn, day, evening, from the scene clock (one time per scene): never force one. */
  setTimeOfDay?(room: R, scene: THREE.Scene, tod: Tod): void;
  /** knock, bossMessage, failure, success, plus the scene's own gags. */
  events?: Record<string, (room: R, stage: Stage) => void>;
  idle?: IdleGag[];
  /** Where the dev sits: the laptop's pastimes fit it (no "I'm in the next room" texts on a space station). Default home. */
  place?: 'home' | 'office' | 'orbit';
  /** How a food delivery reaches the dev here (a knock at the door, the lift, a bell at the front desk): its sound and
   *  where the eyes go. Its name runs the scene's event of that name, when it has one. */
  arrival?: IdleGag;
  /** Things in the room the eyes wander to in a long wait: words resolved to the rig's shots (as a gag's shot is). */
  lookAt?: string[];
  /** Ambience loop levels by manifest name. */
  ambience: Record<string, number>;
  /** Ambience levels for a time of day (only loops listed in `ambience` are re-levelled). */
  ambienceFor?(tod: Tod): Record<string, number> | null;
  /** Per-scene sound swaps; null mutes a sound here. */
  sfxMap?: Record<string, string | null>;
  laptopTheme?: LaptopTheme;
  /** Blinking off: every blink, flicker, strobe and chase holds steady (slow ambient motion stays). */
  setMotion?(room: R, motion: { blinking: boolean }, ctx: SceneHookContext): void;
  setQuality?(room: R, level: QualityLevel, ctx: SceneHookContext): void;
  /** Renderer MSAA (off for pixel styles); fixed when the renderer is made. */
  antialias?: boolean;
  /** Its shadow maps' kind (default basic, hard-edged): three keeps one for the whole renderer, so the stage sets the
   *  room's own whenever it draws it (the room showing, a room warming up), never one room's for another. */
  shadowType?: THREE.ShadowMapType;
}

/** A loaded scene: the module plus its registry id and a resolved alias map. */
export type Scene<R = unknown> = SceneModule<R> & { id: string; alias: Record<string, string> };

export interface SceneEntry { name: string; blurb: string; thumb: string; load: () => Promise<{ default: SceneModule<any> }> }
