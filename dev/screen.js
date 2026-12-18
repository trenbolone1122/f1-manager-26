// Screen harness (fm_shell_builder). Mounts one screen inside the real shell on a fresh or fixture state.
//   dev/screen.html?screen=<id>&team=<teamId>&fixture=<name>&nogl=1[&chrome=0][&bg=engineer][&q=low]
// screen   id given to registerScreen (default hub). "kit" shows every kit component.
// team     player's team id (default ferrari). Ignored when a fixture is given.
// fixture  dev/fixtures/<name>.json, a saved game state.
// nogl=1   no 3D showroom (use the dom lock). Without it the page renders WebGL (use your gl lock).
// After load: window.__shell (the shell), window.__state, window.__ready === true. Screens load from js/ui/screens/.
import { createShell, loadScreens } from '../js/ui/shell.js';
import { getScreen } from '../js/ui/kit.js';
import './shell-kitdemo.js';

const q = new URLSearchParams(location.search);
const optional = async (p) => { try { return await import(p); } catch (e) { console.warn('[harness] not available:', p, e.message); return null; } };

const game = await optional('../js/mgr/game.js');
const services = await optional('../js/mgr/services.js');
const report = await loadScreens();

let state = null, source = '';
const fixture = q.get('fixture');
if (fixture) {
  try {
    const text = await (await fetch(`./fixtures/${fixture}.json`)).text();
    state = game && game.deserialize ? game.deserialize(text) : JSON.parse(text); source = `fixture ${fixture}`;
  } catch (e) { console.error('[harness] fixture failed', e); }
}
if (!state && game && game.newGame) {
  try { state = game.newGame({ manager: { name: q.get('name') || 'Alex Morgan', cc: 'us', background: q.get('bg') || 'commercial' }, teamId: q.get('team') || 'ferrari', settings: {} }); source = 'game.newGame'; }
  catch (e) { console.error('[harness] game.newGame failed, using the mini state', e); }
}
if (!state) { const mini = await import('./shell-mini-state.js'); state = await mini.miniState(q.get('team') || 'ferrari'); source = 'mini state (game.js not ready)'; }

const shell = createShell({ game, services, cloud: null, gl: q.get('nogl') !== '1', harness: true });
// A stand-in for what js/main.js provides, so Saves and Settings work here. ?cloud=1 talks to the real save server.
const cloud = q.get('cloud') === '1' ? await optional('../js/cloud.js') : null;
const saves = cloud && cloud.saves ? cloud.saves : null;
if (saves) { saves.init({ getState: () => shell.state || null, onChange: () => shell.refreshSave() }); shell.hooks.onChanged = () => saves.changed(); }
shell.career = { saves, begin(s) { shell.setState(s); if (saves) saves.adopt(s); shell.nav('hub'); }, create(o) { const s = game.newGame(o); this.begin(s); return s; }, async quit() { shell.setState(null); shell.nav('title'); } };
shell.setState(q.get('career') === '0' ? null : state);
const id = q.get('screen') || 'hub';
const params = {}; for (const [k, v] of q) if (!['screen', 'team', 'fixture', 'nogl', 'bg', 'q', 'name', 'chrome', 'cloud', 'career'].includes(k)) params[k] = v;
if (q.get('chrome') === '0') document.getElementById('app').classList.add('harness-bare');
shell.nav(getScreen(id) ? id : id, params);
window.__shell = shell; window.__state = state; window.__harness = { source, report }; window.__ready = true;
console.info(`[harness] screen "${id}" on ${source}. Loaded: ${report.loaded.join(', ') || 'none'}. Missing: ${report.missing.join(', ') || 'none'}. Failed: ${report.failed.join(', ') || 'none'}.`);
