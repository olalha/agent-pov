// The page. The address decides (home/route.ts): the home menu by default (the dev dozing; home/home.ts), or a deep link that skips it: /live/<id> and ?follow=<id> follow a live session,
// ?replay=<id> replays a saved one, ?pair=<code> opens the pairing panel, ?demo plays the bundled demo.
// Sessions need the access token's cookie; without it a deep link shows "Open the link the server printed".
import './shell.css';
import './home/home.css';
import { WatchView } from './watch.ts';
import { SCENES } from './scenes/index.ts';
import { Home } from './home/home.ts';
import { ServerSettings } from './home/server-settings.ts';
import { routeFor } from './home/route.ts';
import { tradeToken, tokenHTML, refusedLink } from './home/api.ts';
import { SceneSwitcher } from './scene-switch.ts';
import { sceneMenu } from './home/scene-pop.ts';
import { visitScene, heldScene } from './home/scene-pick.ts';
import { skinChrome } from './home/skins.ts';
import { setting, setSetting, isSaved, onSettings } from './settings.ts';
import { demoFor } from './demo-pick.ts';
import { nav } from './home/back-stack.ts';
// the demo's variants (one per personality; the voice is applied at play time): Pick the dev's choice picks one
const DEMOS = Object.fromEntries(Object.entries(import.meta.glob('../assets/demo/*.json', { query: '?url', import: 'default', eager: true }) as Record<string, string>)
  .map(([path, url]) => [path.replace(/^.*\/|\.json$/g, ''), url]));
const demoUrl = (): string => demoFor(DEMOS, setting('persona')) ?? '';

await tradeToken();
const route = routeFor(location.pathname, location.search);
const menu = route.kind === 'menu' || route.kind === 'pair';
// the back stack (a phone's back gesture): the menu is the base entry; a deep link's address goes to the layer it opens
const deep = route.kind === 'menu' ? null : location.pathname + location.search;
nav.start(deep);
// the menu (and the demo's choice step) comes first: the watch view's chrome (Watch, the bar) stays hidden while
// the room builds, never a bare replay player for a moment before the wake screen (Home sets the same class)
if (menu || route.kind === 'demo') document.body.classList.add('in-menu');
const server = new ServerSettings();
const loaded = server.load();
// the scene for this visit (Scenes: one, a few or shuffle; drawn once per page load, never on a timer;
// ?scene= still wins for this visit)
const ids = Object.keys(SCENES);
// the very first visit (no scene saved in this browser) always opens in the Rented room
const first = !isSaved('scene') && !isSaved('sceneMode');
// a scene picked by hand in this tab holds for the tab (a reload, a link opened in it)
const scene = new URLSearchParams(location.search).get('scene') || visitScene(ids, setting('sceneMode'), setting('scene'), setting('sceneSet'), Math.random, first, heldScene());
if (SCENES[scene]) setSetting('scene', scene);
let home: Home | null = null;
let switcher: SceneSwitcher | null = null;
// back from an episode stays in this page: the tilt up to the menu (no reload, no wake screen)
const backToMenu = (to?: 'picker'): void => { home ??= new Home({ view, server, switcher: switcher!, demoUrl, awake: true }); home.back(to); };
const view = await WatchView.mount(document.getElementById('app')!, {
  scene,
  back: '/',
  onBack: backToMenu,
  onScenes: (b) => scenes(b),
  extras: server.extras(),
});
server.mirror();
switcher = new SceneSwitcher(view);
// a change of the room's time shows through the blink, on the scene as it is
onSettings((name) => { if (name === 'clock') void switcher?.blink(() => {}); });
skinChrome(document.getElementById('settings'), view.stage.skin.id);
const scenes = sceneMenu(switcher);
// the browser's Back (a phone's back gesture): Settings shuts, a menu screen returns to the main menu, an episode
// returns to the menu; from the menu it leaves (home/back-stack.ts)
nav.onBack = (layer) => {
  if (layer === 'settings') view.panel.close();
  else if (layer === 'screen') { if (home && ['picker', 'setup', 'scenes', 'library'].includes(home.state)) home.showMain(); }
  else if (!home || home.state === 'away') backToMenu();
};
addEventListener('popstate', (e) => nav.popped(e.state));
document.addEventListener('pov-settings', (e) => { if ((e as CustomEvent<boolean>).detail) nav.open('settings'); else nav.closed('settings'); });
(window as unknown as { view: WatchView }).view = view; // the page-level handle for checks (the smoke test)

/** The page is up (the wake screen, or a deep link's view): index.html's loading line goes. */
const booted = (): void => { document.getElementById('boot')?.remove(); };

function tokenScreen(): void {
  const el = document.createElement('div');
  el.id = 'token-screen'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-labelledby', 'token-h');
  el.innerHTML = `<div class="card">${tokenHTML().replace('<h2>', '<h2 id="token-h">')}<p><a class="btn go" href="/?demo">Watch the demo instead</a></p></div>`;
  document.body.appendChild(el);
}

if (route.kind === 'menu' || route.kind === 'pair') {
  if (refusedLink) await loaded; // still signed in (an earlier cookie)? then a refused link needs no word
  home = new Home({ view, server, switcher, demoUrl, note: (route.kind === 'menu' ? route.note : undefined) ?? (refusedLink && server.status !== 200 ? "That link's token was refused (an old link?). Use the newest link the server printed; the demo plays without it." : undefined) });
  (window as unknown as { home: Home }).home = home;
  booted();
  if (route.kind === 'pair') { await loaded; home.openPair(route.code); }
} else if (route.kind === 'demo') {
  // the demo by its address (a reload, a phone reopening a background tab): its choice step, then Start
  home = new Home({ view, server, switcher, demoUrl });
  (window as unknown as { home: Home }).home = home;
  booted();
  home.openDemo(route.at);
} else {
  await loaded;
  booted();
  if (server.status === 401 || server.status === 403) { history.replaceState(history.state, '', deep); tokenScreen(); } // the link stays in the address (it works once signed in)
  else if (route.kind === 'follow') { nav.open('episode'); view.follow(route.id, { persona: route.persona, voice: route.voice, autostart: route.autostart }); }
  else if (route.kind === 'replay') { nav.open('episode'); await view.replaySaved(route.id, route.at, { full: route.full, until: route.until, view: route.view }); }
}
