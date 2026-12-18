// Title screen (fm_shell_builder): Continue career first when a save exists, then New career, Load career, About.
import { h, ui, registerScreen, mount, teamInfo, savedTeam } from '../kit.js';
import { ago, saveLine } from '../parts.js';
import { openTimeTrialModal } from '../trial-modal.js';

let cache = null;          // last list of saved careers ([] = none, null = not known or server unreachable)
let cacheState = 'idle';   // idle | loading | ready | offline

registerScreen({
  id: 'title', title: 'Title', group: 'home', order: 0, nav: false, chrome: false,
  render(root, ctx) {
    const { shell } = ctx; const career = shell.career || null; const saves = career && career.saves;
    let alive = true;
    const slot = h('div.title-continue');
    const hint = h('p.title-hint', { hidden: true });   // why there is no Continue button, and the way back to a career
    const newBtn = ui.btn('New career', { kind: 'primary', size: 'lg', block: true, iconRight: 'arrow-right', onClick: () => ctx.nav('newgame') });
    const page = h('div.title',
      h('div.title-panel',
        h('div.title-head',
          h('div.title-kicker', '2026 season onwards · Career mode'),
          h('h1.title-mark', 'F1 Manager', h('i', '26')),
          h('p.title-sub', 'Take charge of one of the eleven real teams. Build the car, sign drivers and partners, and call the strategy from the pit wall.')),
        h('div.title-actions',
          slot,
          newBtn,
          ui.btn('Load career', { kind: 'secondary', size: 'lg', block: true, icon: 'upload', onClick: () => ctx.nav('saves', { find: true }) }),
          ui.btn('Time trial', { kind: 'secondary', size: 'lg', block: true, icon: 'timer', onClick: () => openTimeTrialModal(ctx, { from: 'title', defaultTeam: (cache && cache[0] && cache[0].teamId) || 'ferrari' }) }),
          hint,
          ui.btn('About and sources', { kind: 'ghost', block: true, icon: 'info', onClick: () => ctx.nav('about') })),
        h('p.title-legal', 'Unofficial fan project. Team, driver, sponsor and series names and logos are trademarks of their owners.')));
    root.append(page);

    function drawContinue() {
      if (!alive) return;
      const s = cache && cache[0];
      newBtn.classList.toggle('btn-primary', !s); newBtn.classList.toggle('btn-secondary', !!s);
      hint.hidden = !!s || !saves || !(cacheState === 'ready' || cacheState === 'offline');
      hint.textContent = cacheState === 'offline' ? 'Your saved careers could not be read just now. Load career tries again.'
        : 'Played on another device? Load career takes its save file.';
      if (!s) { mount(slot); slot.hidden = true; return; }
      slot.hidden = false;
      // the career is not loaded here: its team is drawn from the line in the saves list (logo and colours of the identity it wears)
      const rec = savedTeam(s); const t = s.teamId ? teamInfo(s.teamId, rec) : null;
      const btn = h('button.title-resume', { type: 'button', style: { '--tc': t ? t.color : '#e10600' }, onClick: () => resume(s) },
        h('span.title-resume-main', h('small', 'Continue career'), h('b', s.name || s.manager || 'Career'),
          h('span', [s.team, saveLine(s)].filter(Boolean).join(' · ')), h('span.dim', `Saved ${ago(s.updated)}`)),
        s.teamId ? ui.teamBadge(s.teamId, { size: 'lg', record: rec }) : null, ui.icon('play', { size: 22 }));
      mount(slot, btn);
    }
    let busy = false;
    async function resume(s) {
      if (busy) return; busy = true;
      try { const state = await saves.load(s.id); career.begin(state); }
      catch (e) { busy = false; ctx.toast(e && e.message ? e.message : 'That career could not be loaded.', 'neg'); }
    }
    drawContinue();
    if (saves && cacheState !== 'loading') {
      cacheState = 'loading';
      saves.list().then((list) => { cache = list; cacheState = list ? 'ready' : 'offline'; drawContinue(); showCar(); }, () => { cacheState = 'offline'; drawContinue(); });
    }
    // The car in the studio behind the title: the team of the latest career, Ferrari on a first visit. The list of
    // careers arrives a moment after the screen opens, so the car is set again once the latest career is known.
    let shownTeam = null;
    function showCar() {
      if (!alive) return;
      const teamId = (cache && cache[0] && cache[0].teamId) || 'ferrari';
      if (teamId === shownTeam) return;
      shownTeam = teamId;
      ctx.showroom.show({ teamId, view: 'car' });
    }
    showCar();
    return () => { alive = false; };
  },
});
