// Stage: one renderer + the global laptop + the camera, sized to a host element, showing one scene set.
// A scene (web/src/scenes/<id>/, contract in scenes/types.ts) supplies the set, the camera anchors, the
// post-process and the idle gags; everything else is global.
//
// Scene sets and the blink switch (the menu changes scenes behind closed eyes; measured: a warm swap
// costs one frame, a cold build 0.2–1.4 s on desktop and up to ~4 s on phones). The stage keeps the
// pieces apart so that switch is a few calls:
//   buildSet(id)   cold: load + build the room (a scene's build may be async and yield between parts)
//                  + its pipeline; nothing shows yet. Several sets share this renderer, so they share
//                  compiled programs and the laptop's texture.
//   prewarm(set)   compileAsync (parallel compile where the browser has it), then 2–3 hidden frames
//                  through the set's own pipeline (compile alone misses the post and shadow programs)
//   useSet(set)    the warm swap: ~one frame. The room, its anchors, quality, motion and ambience follow.
//   disposeSet(set) frees a set that is no longer kept warm (desktop keeps 2, phones 1 at low).
//   suspend()/resume()  stop and restart drawing (a stage behind a menu, a hidden tab)
// The eyes over the swap are a page-level CSS overlay (cover.ts), not these lids: a cold build
// blocks the main thread, and only a compositor animation keeps moving then. `lids` here are the
// in-scene eyelids for slow, unblocked moments (dozing at the desk on the home screen).
import { roomNow, todFor } from './time-ui.ts';
import * as THREE from 'three';
import { Laptop } from './laptop.ts';
import { CameraRig } from './camera.ts';
import { loadScene } from './scenes/index.ts';
import { ShadowWatch } from './shadow-watch.ts';
import { glOptions } from './gl-options.ts';
import { compileInSteps } from './compile-steps.ts';
import { driverDone } from './gl-settle.ts';
import { headStill, RestPacer, type Pose } from './rest.ts';
import { setting, onSettings } from './settings.ts';
import type { Audio } from './audio.ts';
import type { Pipeline, QualityLevel, RoomState, Scene, Tod } from './scenes/types.ts';

/** Give the main thread back for a moment (between the parts of a scene build). */
export function yieldToMain(): Promise<void> {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return s?.yield ? s.yield() : new Promise(r => setTimeout(r, 0));
}

/** One built scene: its module, its own THREE.Scene and room handle, and its art-style pipeline. */
export interface SceneSet {
  skin: Scene<unknown>; scene: THREE.Scene; room: unknown; pipe: Pipeline; tod: Tod; warm: boolean;
  /** Stand-ins for its shadow passes' depth programs (compileSet), kept with the room so those programs stay compiled. */
  depthStandIns?: { dispose(): void } | null;
}

export interface StageOptions {
  scene?: string; tod?: Tod | null; quality?: QualityLevel;
  /** The first room's pipeline exists, sized to the host: the page lays the stage out for it (a pixel room's whole-pixel
   *  snap) before the canvas gets its first size, so it gets it once (every new size waits for the graphics process). */
  beforeShow?: (pipe: Pipeline) => void;
}
/** Called after every drawn frame; `rest`: drawn under the rest cap (REST_FPS), so its timing says nothing of the device. */
type Sampler = (now: number, cpuMs: number, rest: boolean) => void;

export class Stage {
  host: HTMLElement;
  quality: QualityLevel;
  todOverride: Tod | null;
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  portrait: boolean;
  laptop: Laptop;
  // the scene set showing now (useSet); kept as plain fields because scenes and tools read them
  set!: SceneSet;
  skin!: Scene<unknown>;
  scene!: THREE.Scene;
  room: unknown;
  pipe!: Pipeline;
  rig!: CameraRig;
  tod: Tod;
  samplers = new Set<Sampler>();
  /** Shadow maps at low quality: at most every shadowEvery-th drawn frame. */
  shadowEvery = 1;
  /** Shadow maps are redrawn only when a light or a shadow caster changed (shadow-watch.ts). */
  shadows = new ShadowWatch();
  motion: { blinking: boolean };
  offSettings: () => void;
  /** The viewer's own time, always (menu, every episode, live): the room's light, sky and clocks follow it. */
  clockDate = new Date();
  /** A panel is open over the room (Settings, a pop-up): draw every other frame. */
  throttled = false; private drawN = 0; private frameN = 0;
  /** Is a panel open over the room? (the page tells; checked every few frames) */
  panelOpen: (() => boolean) | null = null;
  /** The eyes are shut over the stage (a scene switch building a room): the room isn't drawn, only a prewarm's hidden
   *  frames, so the graphics chip spends that time on the new room's programs instead of an unseen picture. */
  veiled = false;
  /** Recordings running (a video export, its dialog open over the room): every frame is drawn meanwhile. */
  private recording = 0;
  onFrame: ((dt: number, t: number) => void) | null = null;
  aspect = 16 / 9;
  last = performance.now(); t = 0; running = true; paused = false;
  manualMode = false; suspended = false;
  workload = 0;
  /** Frames a second while the head is still (0: every display refresh): the page sets REST_FPS in the menu and Zen (rest.ts). */
  restFps = 0;
  /** The head has been still since the last frame (see REST_FPS); `rested` the frames left out for it. */
  atRest = false; rested = 0;
  /** Which display refreshes are drawn at rest (rest.ts). */
  private pacer = new RestPacer();
  private camWas: Pose & { t: number } = { q: new THREE.Quaternion(), p: new THREE.Vector3(), fov: 0, t: 0 };
  /** In-scene eyelids (0 open … 1 shut) on top of the rig's blinks; they move toward `to` at `speed`/s. */
  lids = { value: 0, to: 0, speed: 6 };
  /** Hidden renders queued by prewarm: each runs before the visible frame, which then draws over it. */
  private hidden: Array<() => void> = [];
  private _audio: Audio | null = null;

  static async create(host: HTMLElement, { scene = 'nightshift', tod = null, quality = 'high', beforeShow }: StageOptions = {}): Promise<Stage> {
    const mod = await loadScene(scene);
    const stage = new Stage(host, mod, { tod, quality });
    const set = await stage.buildSet(mod);
    if (beforeShow) { stage.hookSet(set); beforeShow(set.pipe); }
    stage.useSet(set);
    // the first room's programs compile before its first frame, as a prewarm's do (else that frame waits for all of them at once)
    await stage.compileSet(set);
    stage.start();
    return stage;
  }
  // the renderer, laptop and camera; the room comes from buildSet + useSet (create does both)
  constructor(host: HTMLElement, first: Scene<unknown>, { tod = null, quality = 'high' }: StageOptions = {}) {
    this.host = host;
    // quality: 'high' = the scene's full look, 'low' = its cheaper variant (scenes/types.ts, setQuality)
    this.quality = quality === 'low' ? 'low' : 'high';
    // time of day follows the scene clock (one time per scene: lights, wall clocks, phone,
    // menu bar) unless todOverride is set (tools/scenes.ts)
    this.todOverride = tod;
    this.tod = tod || 'night';
    // canvas MSAA is fixed at creation (the first scene decides): a page that starts at low never gets it
    this.renderer = new THREE.WebGLRenderer(glOptions(!!first.antialias && this.quality !== 'low'));
    // shader error checks make the page wait for every compile (seconds on a slow GPU when a room is built):
    // on while developing (unless ?fastShaders), off in a release, as three.js advises
    this.renderer.debug.checkShaderErrors = !!import.meta.env.DEV && !/[?&]fastShaders/.test(globalThis.location?.search || '');
    this.renderer.setPixelRatio(this.pixelRatioFor(this.quality));
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.BasicShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%';
    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.03, 40);
    const portrait = this.portrait = host.clientWidth < host.clientHeight;
    this.laptop = new Laptop({ scale: portrait ? 4 : 3, portrait, theme: first.laptopTheme ?? null });
    // motion: blinking off (the default, and always with reduced motion) makes every blink, flicker
    // and strobe steady: the scenes' setMotion hook, the eyelids here. Follows the Settings panel.
    this.motion = { blinking: !!setting('blinking') };
    this.offSettings = onSettings((name, value) => { if (name === 'blinking') this.setMotion({ blinking: !!value }); });
  }
  private start(): void {
    new ResizeObserver(() => this.resize()).observe(this.host);
    // manual mode (offline capture): the rAF loop idles and step(dt) advances exact time slices
    const loop = (now: number) => {
      if (!this.running) return; requestAnimationFrame(loop);
      if (this.manualMode || this.suspended) return;
      // at rest, about restFps frames a second, evenly paced (every n-th display refresh)
      if (this.pacer.skip(now, this.atRest, this.restFps)) { this.rested++; return; }
      this.frame();
    };
    requestAnimationFrame(loop);
  }

  // ---------------------------------------------------------------- scene sets
  /** Build a scene's room and pipeline without showing it (cold: the JS build runs here). */
  async buildSet(which: string | Scene<unknown>): Promise<SceneSet> {
    const skin = typeof which === 'string' ? await loadScene(which) : which;
    const scene = new THREE.Scene();
    const room = await skin.build(scene, { screenTexture: this.laptop.texture, renderer: this.renderer, portrait: this.portrait, quality: this.quality, yield: yieldToMain });
    skin.setTimeOfDay?.(room, scene, this.tod);
    const pipe = skin.createPipeline(this.renderer, { quality: this.quality });
    this._audio?.loadRoom(skin.id, skin.ambience); // its sounds load with it, so a switch to it is heard at once
    return { skin, scene, room, pipe, tod: this.tod, warm: false };
  }
  /** Compile a set's programs and render it a few times hidden, so showing it costs about one frame. */
  async prewarm(set: SceneSet, frames = 3): Promise<void> {
    this.hookSet(set);
    await this.compileSet(set);
    for (let k = 0; k < frames; k++) await new Promise<void>((done) => this.hidden.push(() => { this.asRoom(set, () => set.pipe.render(set.scene, this.camera, this.laptop.texture, this.t, 0)); done(); }));
    set.warm = true;
  }
  /**
   * Every program a room will use, compiled before its first frame: the room as drawn into the pipeline's own target,
   * mesh by mesh; the pipeline's override materials (`overrides`) on each mesh; its full-screen passes, into a target
   * and onto the screen; and its shadow passes' depth programs through stand-ins (shadowDepthScene), which the set
   * keeps until it is freed (three deletes a program when its last material goes). The steps go one program at a
   * time, each waited for without blocking until the driver has finished it (compile-steps.ts): issued all at once,
   * the first question about any of them would make the page wait for the whole queue (single blocks of seconds; tens of
   * seconds on a software GPU), the menu and the wake click frozen meanwhile. Asking about a finished program costs
   * nothing, so the first use of each is then taken here too, and the room's textures go to the graphics chip one per
   * task (all of them with the first frame would be 30–60 MB at once).
   */
  private async compileSet(set: SceneSet): Promise<void> {
    await this.startCompiles(set);
    for (const p of (this.renderer.info.programs ?? []) as Array<{ getUniforms(): unknown; getAttributes(): unknown }>) {
      if (this.firstUsed.has(p)) continue;
      this.firstUsed.add(p);
      await yieldToMain();
      p.getUniforms(); p.getAttributes();
    }
    const texs = new Set<THREE.Texture>();
    set.scene.traverse((o) => {
      const mats = (o as THREE.Mesh).material; if (!mats) return;
      for (const m of Array.isArray(mats) ? mats : [mats]) for (const v of [...Object.values(m), ...Object.values((m as THREE.ShaderMaterial).uniforms ?? {}).map(u => (u as { value?: unknown })?.value)]) if (v instanceof THREE.Texture && !(v as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture) texs.add(v);
    });
    for (const t of texs) { await yieldToMain(); this.renderer.initTexture(t); }
  }
  private firstUsed = new WeakSet<object>();
  /** The programs made ahead by compileSet's steps (not by a frame). */
  readonly ahead = new WeakSet<object>();
  /** The programs a frame had to make (each a wait on the driver in that frame; a check counts them). */
  readonly framed = new WeakSet<object>();
  private programCount(): number { return (this.renderer.info.programs ?? []).length; }
  private noteFramed(before: number): void { const ps = (this.renderer.info.programs ?? []) as object[]; for (let i = before; i < ps.length; i++) this.framed.add(ps[i]!); }
  /** A wait that never blocks the page until the driver has finished every program issued so far (gl-settle.ts). */
  private settled = (): Promise<void> => driverDone(this.renderer, this.firstUsed);
  private async startCompiles(set: SceneSet): Promise<void> {
    const r = this.renderer, pipe = set.pipe as unknown as Record<string, unknown>;
    // what the pipeline holds, one level down (arrays and plain objects; never a typed array's numbers, and a render
    // target whole: the room's programs must be the variant for drawing into one, not into the canvas)
    const leaf = (v: object) => ArrayBuffer.isView(v) || (v as THREE.Material).isMaterial || (v as THREE.Object3D).isObject3D || (v as THREE.WebGLRenderTarget).isWebGLRenderTarget;
    const own = Object.values(pipe).flatMap(v => (Array.isArray(v) ? v : v && typeof v === 'object' && !leaf(v) ? Object.values(v) : [v]));
    const target = own.find(v => (v as THREE.WebGLRenderTarget)?.isWebGLRenderTarget) as THREE.WebGLRenderTarget | undefined;
    const passes = own.filter(v => (v as THREE.Material)?.isMaterial) as THREE.Material[];
    const overrides = ((pipe.overrides as THREE.Material[] | undefined) ?? []).filter(m => m?.isMaterial);
    const drawn: THREE.Object3D[] = []; set.scene.traverse(o => { const m = o as THREE.Mesh & { isPoints?: boolean; isLine?: boolean; isSprite?: boolean }; if (m.isMesh || m.isPoints || m.isLine || m.isSprite) drawn.push(o); });
    const meshes = drawn.filter(o => (o as THREE.Mesh).isMesh) as THREE.Mesh[];
    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), plane = new THREE.PlaneGeometry(2, 2), prev = r.getRenderTarget();
    // the shadow maps' depth programs (three makes them on the first shadow render, all in one block): the same
    // variants compiled ahead, into a target as the maps are and with the room's lights; the set keeps the stand-ins
    // (freed with it), else their programs would be deleted before the room's first shadow pass could use them
    const depth = shadowDepthScene(set.scene), tmp = new THREE.WebGLRenderTarget(1, 1);
    set.depthStandIns?.dispose(); set.depthStandIns = depth;
    const into = (t: THREE.WebGLRenderTarget | null, f: () => void) => () => this.asRoom(set, () => { r.setRenderTarget(t); try { f(); } finally { r.setRenderTarget(prev); } });
    const steps: Array<() => void> = [
      // the room is drawn into the pipeline's target (every pipeline here), one mesh, sprite or line at a time
      ...drawn.map(o => into(target ?? null, () => r.compile(o, this.camera, set.scene))),
      // the override materials on each mesh, as the pipeline draws them over the room (its own variants per mesh kind)
      ...overrides.flatMap(m => meshes.map(o => into(target ?? null, () => { const keep = o.material; o.material = m; try { r.compile(o, this.camera, set.scene); } finally { o.material = keep; } }))),
      // the full-screen passes: into targets and, last, the screen
      ...passes.flatMap(m => { const q = new THREE.Mesh(plane, m); return [into(target ?? null, () => r.compile(q, ortho)), ...(target ? [into(null, () => r.compile(q, ortho))] : [])]; }),
      // the depth programs twice: three's first shadow pass of a room runs before its lights are set up (no lights in the
      // programs' keys), later ones after (the room's lights)
      ...(depth ? depth.scene.children.flatMap(o => [into(tmp, () => r.compile(o, this.camera)), into(tmp, () => r.compile(o, this.camera, set.scene))]) : []),
    ];
    // each program a step makes is known as made ahead (a check can tell them from any a frame still has to make)
    const list = () => (r.info.programs ?? []) as object[];
    const marked = steps.map(step => () => { const before = new Set(list()); step(); for (const p of list()) if (!before.has(p)) this.ahead.add(p); });
    try { await compileInSteps(marked, { programs: () => list().length, settled: this.settled, pause: yieldToMain }); }
    finally { plane.dispose(); tmp.dispose(); }
    // last, a dry run of the room's first frame: each render its pipeline makes compiles instead, pass by pass (its
    // target, its camera's layers and so the lights it sees, its override material), so the variants only a real frame
    // asks for are made ahead too, and waited for without blocking
    const before = new Set(list());
    this.asRoom(set, () => dryRun(r, () => set.pipe.render(set.scene, this.camera, this.laptop.texture, this.t, 0)));
    for (const p of list()) if (!before.has(p)) this.ahead.add(p);
    if (list().length !== before.size) await this.settled();
  }
  /** Run f as for drawing `set`: its own kind of shadow map (three has one for the whole renderer), the showing room's back after. */
  private asRoom<T>(set: SceneSet, f: () => T): T {
    const sm = this.renderer.shadowMap, keep = sm.type; sm.type = set.skin.shadowType ?? THREE.BasicShadowMap;
    try { return f(); } finally { sm.type = keep; }
  }
  /** Show a set (the warm swap). The head lands on the same anchor name in the new room. */
  useSet(set: SceneSet): void {
    const first = !this.set;
    this.renderer.shadowMap.type = set.skin.shadowType ?? THREE.BasicShadowMap; // the room's own kind of shadow
    this.set = set; this.skin = set.skin; this.scene = set.scene; this.room = set.room; this.pipe = set.pipe;
    this.laptop.setTheme(set.skin.laptopTheme);
    if (set.tod !== this.tod) { set.skin.setTimeOfDay?.(set.room, set.scene, this.tod); set.tod = this.tod; }
    if (first) this.rig = new CameraRig(this.camera, set.skin.shots, set.skin.alias);
    else this.rig.setShots(set.skin.shots, set.skin.alias);
    // the rig frames the phone's leaned-in view from the real screen (less palm rest, more room above)
    this.rig.setScreen(this.findScreen(set.scene));
    // frame-time samplers (quality.ts: the auto governor, the debug overlay) stay with the stage
    this.applyQuality(); this.applyMotion(); this.resize();
    this._audio?.setScene(set.skin.id);
    if (!first) this._audio?.changeAmbience(set.skin.ambience);
    this.applyAmbience();
  }
  /** Free a set that is no longer kept warm (never the one showing). */
  disposeSet(set: SceneSet): void { if (set === this.set) return; set.depthStandIns?.dispose(); set.depthStandIns = null; disposeScene(set.scene, this.laptop.texture); set.pipe.dispose ? set.pipe.dispose() : disposeOwned(set.pipe, this.laptop.texture); }
  /** Stop drawing (a stage behind a menu or in a hidden tab); resume() picks up without a time jump. */
  suspend(): void { this.suspended = true; }
  resume(): void { this.suspended = false; this.last = performance.now(); }
  // a set's quality, motion and size hooks, so a prewarm compiles the variants it will show
  private hookSet(set: SceneSet): void {
    set.skin.setQuality?.(set.room, this.quality, { renderer: this.renderer, scene: set.scene, camera: this.camera, pipe: set.pipe, portrait: this.portrait, stage: this });
    set.pipe.setQuality?.(this.quality);
    set.skin.setMotion?.(set.room, { ...this.motion }, { renderer: this.renderer, scene: set.scene, pipe: set.pipe, stage: this });
    const w = this.host.clientWidth, h = this.host.clientHeight; if (w && h) set.pipe.setSize(w, h);
  }
  private findScreen(scene: THREE.Scene): THREE.Mesh | null {
    let scr: THREE.Mesh | null = null;
    scene.traverse(o => { const m = o as THREE.Mesh; if (!scr && m.isMesh && (m.material as THREE.MeshBasicMaterial)?.map === this.laptop.texture) scr = m; });
    return scr;
  }

  // ---------------------------------------------------------------- size, quality, motion
  // the canvas and the pipeline as last sized: setting a WebGL canvas's size, even to the size it has, makes a new drawing
  // buffer and waits for the graphics process (behind whatever it is still doing: up to seconds while a room compiles),
  // and a pipeline's setSize makes its targets anew; both only when something changed
  private canvasAt = ''; private pipeAt = '';
  resize(): void {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h || !this.pipe) return;
    const canvas = `${w}x${h}@${this.renderer.getPixelRatio()}`, pipe = `${canvas}/${this.quality}`;
    if (canvas !== this.canvasAt) { this.renderer.setSize(w, h, false); this.canvasAt = canvas; }
    if (pipe !== this.pipeAt || this.pipe !== this.sizedPipe) { this.pipe.setSize(w, h); this.pipeAt = pipe; this.sizedPipe = this.pipe; }
    this.applyInset();
  }
  private sizedPipe: Pipeline | null = null;
  // The phone menu's band covers the foot of the stage: the picture moves up (a view offset, the shot itself
  // unchanged) so the laptop shows above the band. Eases toward its goal (back to 0 on the tilt into an episode).
  private inset = 0; private insetGoal = 0;
  /** How far the picture is moved up now (CSS px). */
  get viewShift(): number { return this.inset; }
  /** Move the picture up by this many CSS px (0: none). */
  setViewInset(px: number, instant = false): void { this.insetGoal = Math.max(0, px); if (instant) { this.inset = this.insetGoal; this.applyInset(); } }
  private applyInset(): void {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return;
    const up = Math.min(this.inset, h * 0.6);
    if (up > 0.5) this.camera.setViewOffset(w, h, 0, up, w, h);
    else if (this.camera.view?.enabled) this.camera.clearViewOffset();
    this.aspect = w / h;
  }
  // device pixels per css px: 2 at most; low caps it at 1.5 (the composite passes run at this size)
  pixelRatioFor(level: QualityLevel): number { return Math.min(level === 'low' ? 1.5 : 2, window.devicePixelRatio || 1); }
  // switch quality at runtime: the scene's hook, then the pipeline's, then a fresh setSize so the
  // pipeline can re-allocate its targets. Returns true if the level changed.
  setQuality(level: string): boolean {
    const lv: QualityLevel = level === 'low' ? 'low' : 'high';
    if (lv === this.quality) return false;
    this.quality = lv;
    this.renderer.setPixelRatio(this.pixelRatioFor(lv));
    this.applyQuality();
    this.resize();
    return true;
  }
  applyQuality(): void {
    // low: shadow maps refresh every other frame (a scene's setQuality may change this)
    this.shadowEvery = this.quality === 'low' ? 2 : 1;
    this.skin.setQuality?.(this.room, this.quality, { renderer: this.renderer, scene: this.scene, camera: this.camera, pipe: this.pipe, portrait: this.portrait, stage: this });
    this.pipe.setQuality?.(this.quality);
  }
  setMotion(patch: Partial<{ blinking: boolean }>): void { Object.assign(this.motion, patch); this.applyMotion(); }
  applyMotion(): void { this.skin?.setMotion?.(this.room, { ...this.motion }, { renderer: this.renderer, scene: this.scene, pipe: this.pipe, stage: this }); }

  // ---------------------------------------------------------------- the frame
  setManual(on = true): void { this.manualMode = on; this.last = performance.now(); }
  step(dt: number): void { this.frame(dt); }
  frame(fixedDt?: number): void {
    const now = performance.now(); let dt = fixedDt ?? Math.min(0.1, (now - this.last) / 1000); this.last = now;
    const capped = this.restFps > 0 && this.atRest; // drawn under the rest cap (the loop above)
    if (this.paused && fixedDt == null) dt = 0;
    this.t += dt;
    if (this.onFrame) this.onFrame(dt, this.t);
    this.clockDate = roomNow();
    if (!this.todOverride) {
      const tod = todFor(this.clockDate.getHours());
      if (tod !== this.tod) { this.tod = tod; this.set.tod = tod; this.skin.setTimeOfDay?.(this.room, this.scene, tod); this.applyAmbience(tod); }
    }
    this.laptop.update(dt);
    this.skin.update(this.room, this.t, dt, { clock: this.clockDate, glow: this.laptop.glowColor(), workload: this.workload || 0, camera: this.camera, sfx: (name) => this._audio?.sfx(name) });
    if (this.inset !== this.insetGoal) { const d = this.insetGoal - this.inset; this.inset = Math.abs(d) < 0.5 ? this.insetGoal : this.inset + d * Math.min(1, (dt || 1 / 60) * 5); this.applyInset(); }
    const blink = this.rig.update(dt, this.aspect || 16 / 9);
    // the stage's own eyelids move in real seconds, also while paused
    const L = this.lids, ldt = fixedDt ?? Math.min(0.1, (dt || 1 / 60));
    L.value += Math.sign(L.to - L.value) * Math.min(Math.abs(L.to - L.value), L.speed * ldt);
    // a prewarm's hidden render first (its shadow maps too, so their programs compile): the visible frame
    // below draws over it before the page shows it
    const sm = this.renderer.shadowMap, hide = this.hidden.shift();
    sm.autoUpdate = false;
    if (hide) { const made = this.programCount(); sm.needsUpdate = true; hide(); this.noteFramed(made); }
    // no eyelid blinks unless blinking is on; a deliberate one (stretching, rubbing the eyes) stays: rare
    const lid = Math.max(this.motion.blinking ? blink : this.rig.deliberateBlink, L.value);
    // behind an open panel the room draws every other frame: the panel's motion keeps its frame time
    if (this.panelOpen && (this.frameN++ & 7) === 0) this.throttled = !this.recording && this.panelOpen();
    if (!this.veiled && !(this.throttled && (this.drawN++ & 1))) {
      // shadow maps render once per drawn frame (its first scene pass), not again in every extra pass (normals, mask),
      // and only when something they show changed since they were last drawn; at low at most every shadowEvery-th frame
      sm.needsUpdate = this.shadows.due(this.scene, sm.type, this.shadowEvery || 1);
      const made = this.programCount(); this.pipe.render(this.scene, this.camera, this.laptop.texture, this.t, lid); this.lastLid = lid; this.noteFramed(made);
      for (const f of this.rendered) f(this.renderer.domElement);
    }
    this.atRest = this.headStill(now);
    if (this.samplers.size) { const cpu = performance.now() - now; for (const f of this.samplers) f(now, cpu, capped); }
  }
  // the eye since the last frame: still enough for the rest cap? (rest.ts)
  private headStill(now: number): boolean {
    const c = this.camera, w = this.camWas, dt = (now - w.t) / 1000;
    const still = headStill(w, { q: c.quaternion, p: c.position, fov: c.fov }, dt);
    w.q.copy(c.quaternion); w.p.copy(c.position); w.fov = c.fov; w.t = now;
    return still;
  }
  /** Move the in-scene eyelids to `to` (1 shut … 0 open) over about `seconds` (dozing, waking). */
  setEyes(to: number, seconds = 0.2): void {
    const L = this.lids; L.to = Math.max(0, Math.min(1, to)); L.speed = Math.abs(L.to - L.value) / Math.max(0.01, seconds) || 6;
  }

  // ---------------------------------------------------------------- room, time, sound
  // generic room state: { cans, butts, droop, smoking } — each scene maps it to its own props
  setRoom(patch: Partial<RoomState>): void { this.skin.setState(this.room, patch); }
  roomState(): RoomState { return this.skin.getState(this.room); }
  setTimeOfDay(tod: Tod): void { this.skin.setTimeOfDay?.(this.room, this.scene, tod); this.applyAmbience(tod); }
  // the scene's ambience for its time of day (ambienceFor): handed to the audio engine when audio is
  // attached and whenever the time of day changes; scenes without it: no change
  get audio(): Audio | null { return this._audio; }
  set audio(a: Audio | null) { this._audio = a; a?.setScene(this.skin.id); this.applyAmbience(); }
  applyAmbience(tod: Tod = this.tod): void { const lv = this.skin.ambienceFor?.(tod); if (lv) this._audio?.setAmbience(lv); }
  // scenes play their own sounds mid-gag (e.g. a mug smashing 10 s into the cat's walk)
  sfx(name: string): void { this._audio?.sfx(name); }
  // a named set event (knock, …); returns false if the scene doesn't have it
  event(name: string): boolean { const f = this.skin.events?.[name]; if (f) { f(this.room, this); return true; } return false; }
  /** Readers of each frame the loop draws, run right after it while its pixels are there (the video export). */
  rendered = new Set<(canvas: HTMLCanvasElement) => void>();
  /** A recording starts (true) or ends (false): while one runs, the room is drawn on every frame, even with a panel open. */
  record(on: boolean): void { this.recording = Math.max(0, this.recording + (on ? 1 : -1)); if (this.recording) this.throttled = false; }
  private lastLid = 0;
  /**
   * The canvas's pixels now: the room is drawn once more as it is (no time passes) and read in the same task. The
   * drawing buffer isn't kept after a frame is shown (gl-options.ts), so a still or a clip frame reads through this.
   */
  capture<T>(read: (canvas: HTMLCanvasElement) => T): T {
    this.renderer.shadowMap.needsUpdate = true;
    this.pipe.render(this.scene, this.camera, this.laptop.texture, this.t, this.lastLid);
    return read(this.renderer.domElement);
  }
  dispose(): void { this.offSettings?.(); this.running = false; this.set?.depthStandIns?.dispose(); disposeScene(this.scene, this.laptop.texture); this.renderer.dispose(); this.renderer.domElement.remove(); }
}

/**
 * Run a frame (a pipeline's render) with every render compiling instead of drawing: per render, the objects its camera
 * sees (visible, on its layers; one per material and kind) are compiled with the lights that camera sees and the scene's
 * override material if it has one, into the render target set at that moment, as three would on drawing them. Nothing
 * is drawn or cleared. Used to compile ahead the variants only a real frame would make.
 */
function dryRun(r: THREE.WebGLRenderer, frame: () => void): void {
  const keep = { render: r.render, clear: r.clear, clearColor: r.clearColor, clearDepth: r.clearDepth, clearStencil: r.clearStencil };
  r.render = (scene: THREE.Object3D, camera: THREE.Camera): void => {
    const s = scene as THREE.Scene, o = s.overrideMaterial, seen = new Set<string>();
    s.traverseVisible((x) => {
      const m = x as THREE.Mesh & { isInstancedMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean; isBatchedMesh?: boolean };
      if (!(m.isMesh || m.isPoints || m.isLine || m.isSprite) || !m.layers.test(camera.layers)) return;
      const mats = o && m.isMesh ? [o] : Array.isArray(m.material) ? m.material : [m.material];
      const key = `${mats.map(z => z?.id).join('+')}|${m.type}|${!!m.isInstancedMesh}|${!!m.geometry?.morphAttributes?.position}`;
      if (seen.has(key)) return; seen.add(key);
      if (!o || !m.isMesh) { r.compile(m, camera, s); return; }
      const own = m.material; m.material = o;
      try { r.compile(m, camera, s); } finally { m.material = own; }
    });
  };
  r.clear = r.clearColor = r.clearDepth = r.clearStencil = () => {};
  try { frame(); } finally { Object.assign(r, keep); }
}

/**
 * Stand-ins for the shadow passes' depth programs: one mesh per variant three will make (caster plain or
 * instanced; depth for spot and sun lights, distance for point lights; the face drawn, and the map, alpha map,
 * alpha test, displacement and wireframe it copies from the caster's material). Same parameters, same programs: three
 * shares one program per variant, so the shadow pass finds them compiled.
 */
function shadowDepthScene(room: THREE.Scene): { scene: THREE.Scene; dispose: () => void } | null {
  let dist = false, depthLit = false;
  room.traverseVisible((o) => { const l = o as THREE.Light & { isPointLight?: boolean }; if (l.isLight && l.castShadow) { if (l.isPointLight) dist = true; else depthLit = true; } });
  if (!dist && !depthLit) return null;
  const scene = new THREE.Scene(), mats: THREE.Material[] = [], seen = new Set<string>();
  room.traverse((o) => {
    const m = o as THREE.Mesh & { isInstancedMesh?: boolean };
    if (!m.isMesh || !m.castShadow) return;
    for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as Array<THREE.MeshStandardMaterial>) {
      if (!mat) continue;
      // what three copies from the caster onto its depth material (WebGLShadowMap getDepthMaterial): these choose the variant
      const alphaTest = mat.alphaToCoverage ? 0.5 : mat.alphaTest || 0, disp = !!mat.displacementMap;
      // the depth pass draws the other face (front-sided casters with their back faces), unless shadowSide says
      const side = mat.shadowSide ?? (mat.side === THREE.FrontSide ? THREE.BackSide : mat.side === THREE.BackSide ? THREE.FrontSide : THREE.DoubleSide);
      for (const kind of [...(depthLit ? ['depth'] : []), ...(dist ? ['distance'] : [])]) {
        const key = [kind, !!m.isInstancedMesh, side, mat.map ? mat.map.channel : -1, mat.alphaMap ? mat.alphaMap.channel : -1, alphaTest > 0, disp, !!mat.wireframe].join('|');
        if (seen.has(key)) continue; seen.add(key);
        const d = kind === 'depth' ? new THREE.MeshDepthMaterial() : new THREE.MeshDistanceMaterial(); // as three's own (default packing: the maps are depth textures)
        d.side = side; d.map = mat.map ?? null; d.alphaMap = mat.alphaMap ?? null; d.alphaTest = alphaTest; (d as { wireframe?: boolean }).wireframe = !!mat.wireframe;
        d.displacementMap = mat.displacementMap ?? null; d.displacementScale = mat.displacementScale ?? 1; d.displacementBias = mat.displacementBias ?? 0;
        mats.push(d);
        scene.add(m.isInstancedMesh ? new THREE.InstancedMesh(m.geometry, d, 1) : new THREE.Mesh(m.geometry, d));
      }
    }
  });
  return { scene, dispose: () => { for (const d of mats) d.dispose(); } };
}

// free a room's GPU resources (geometry, materials and every texture they hold, shader uniforms included, and
// the lights' shadow maps), keeping the laptop's canvas. A room's own render targets go with it; a texture drawn
// by another (an environment cube a scene caches) is left alone, as it can't be uploaded again.
function disposeScene(scene: THREE.Scene, keep: THREE.Texture): void {
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) disposeMaterial(mat, keep);
    (o as THREE.Light & { shadow?: THREE.LightShadow }).shadow?.dispose?.();
  });
}
function disposeMaterial(mat: THREE.Material, keep: THREE.Texture): void {
  const texs = [...Object.values(mat), ...Object.values((mat as THREE.ShaderMaterial).uniforms ?? {}).map(u => (u as { value?: unknown })?.value)];
  for (const v of texs) if (v instanceof THREE.Texture && v !== keep && !(v as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture) v.dispose();
  mat.dispose();
}
// a pipeline without its own dispose(): its render targets and materials (its own fields, one level into arrays and objects)
function disposeOwned(pipe: object, keep: THREE.Texture): void {
  const seen = new Set<unknown>();
  const free = (v: unknown, depth: number): void => {
    if (!v || typeof v !== 'object' || seen.has(v) || ArrayBuffer.isView(v)) return;
    seen.add(v);
    if ((v as THREE.WebGLRenderTarget).isWebGLRenderTarget) { (v as THREE.WebGLRenderTarget).dispose(); return; }
    if ((v as THREE.Material).isMaterial) { disposeMaterial(v as THREE.Material, keep); return; }
    if ((v as THREE.Object3D).isObject3D || (v as THREE.Texture).isTexture || v instanceof THREE.WebGLRenderer || depth > 1) return;
    for (const x of Array.isArray(v) ? v : Object.values(v)) free(x, depth + 1);
  };
  for (const v of Object.values(pipe)) free(v, 0);
}
