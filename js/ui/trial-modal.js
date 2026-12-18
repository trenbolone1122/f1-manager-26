// Time trial launch modal: reachable from the Title screen and Hub.
// Lets the player pick any circuit, team car and weather, previews any device personal best saved via js/save-store.js,
// and opens ./drive.html in time trial mode without modifying the career state.
import { h, ui, mount, fmtLap, teamInfo, driverInfo, TEAMS, teamById } from './kit.js';
import { circuitMap, safe } from './parts.js';
import { CIRCUITS, circuitById } from '../circuits/index.js';
import { createTrialBestStore } from '../save-store.js';

const WEATHER_OPTS = [
  { value: '0', label: 'Dry' },
  { value: '0.28', label: 'Light rain' },
  { value: '0.6', label: 'Rain' },
];

export function openTimeTrialModal(ctx, { from = 'title', defaultCircuit = null, defaultTeam = null } = {}) {
  const store = createTrialBestStore();
  const available = CIRCUITS.filter((c) => c.available);
  const st = ctx && ctx.state ? ctx.state : null;
  const game = ctx && ctx.game ? ctx.game : null;
  const shell = ctx && ctx.shell ? ctx.shell : null;

  // Build selectable team list: all 2026 teams, plus a founded 12th team if the player is running one in Hub
  const teams = [];
  const seen = new Set();
  if (st && st.teamId && !teamById[st.teamId]) {
    const info = teamInfo(st.teamId);
    teams.push({ id: st.teamId, label: info.short || info.name || st.teamId, custom: true });
    seen.add(st.teamId);
  }
  for (const t of TEAMS) {
    if (seen.has(t.id)) continue;
    const live = st && st.teams && st.teams[t.id] ? teamInfo(t.id) : t;
    const chassis = t.chassis ? ` (${t.chassis})` : '';
    teams.push({ id: t.id, label: `${live.short || t.short}${chassis}`, custom: false });
    seen.add(t.id);
  }

  let circuitId = (defaultCircuit && circuitById[defaultCircuit] && circuitById[defaultCircuit].available)
    ? defaultCircuit
    : (available[0] ? available[0].id : 'spa');
  let teamId = (defaultTeam && seen.has(defaultTeam)) ? defaultTeam : (teams[0] ? teams[0].id : 'ferrari');
  let rain = '0';

  const preview = h('div.tt-preview');
  const pbRow = h('div.tt-pb');
  const controlsHost = h('div.tt-controls');

  function teamNameOf(id) {
    if (!id) return '';
    if (st && st.teams && st.teams[id]) return teamInfo(id).short || id;
    return (teamById[id] && teamById[id].short) || id;
  }

  function buildCircuitOptions() {
    const allBest = store.all();
    return available.map((c) => {
      const rec = allBest[c.id];
      const tag = rec && Number.isFinite(rec.time) ? ` · ${fmtLap(rec.time)}` : '';
      return { value: c.id, label: `${c.name}${tag}` };
    });
  }

  let circuitSel = null;
  function redrawControls() {
    circuitSel = ui.select({
      label: 'Circuit',
      value: circuitId,
      options: buildCircuitOptions(),
      onChange: (v) => { circuitId = v; redrawPreview(); },
    });
    const teamSel = ui.select({
      label: 'Team car',
      value: teamId,
      options: teams.map((t) => ({ value: t.id, label: t.label })),
      onChange: (v) => { teamId = v; redrawPreview(); },
    });
    const wxSeg = ui.segmented({
      label: 'Weather',
      value: rain,
      options: WEATHER_OPTS,
      onChange: (v) => { rain = v; },
    });
    mount(controlsHost, h('div.tt-grid', circuitSel, teamSel), wxSeg);
  }

  function redrawPreview() {
    const c = circuitById[circuitId] || available[0] || {};
    const tInfo = (st && st.teams && st.teams[teamId]) ? teamInfo(teamId) : (teamById[teamId] || teamInfo(teamId));
    const rec = store.get(circuitId);
    mount(preview,
      h('div.tt-map', circuitMap(circuitId)),
      h('div.tt-meta',
        h('div.tt-circuit', ui.flag(c.cc, { size: 14 }), h('b', c.name || circuitId)),
        h('div.tt-car', ui.teamBadge(teamId, { size: 'md', name: 'short' }), tInfo && tInfo.chassis ? h('span.muted', tInfo.chassis) : null)));

    if (rec && Number.isFinite(rec.time)) {
      const carTxt = teamNameOf(rec.teamId);
      mount(pbRow,
        h('div.tt-pb-main',
          h('span.tt-pb-k', 'Device best'),
          h('b.num', fmtLap(rec.time)),
          carTxt ? h('span.muted', carTxt) : null),
        ui.btn('Clear best', {
          kind: 'ghost',
          size: 'sm',
          onClick: () => {
            store.clear(circuitId);
            redrawControls();
            redrawPreview();
          },
        }));
      pbRow.classList.add('has-pb');
    } else {
      mount(pbRow, h('div.tt-pb-main', h('span.muted', 'No best lap saved on this circuit yet. Set a clean lap to create a ghost.')));
      pbRow.classList.remove('has-pb');
    }
  }

  redrawControls();
  redrawPreview();

  const body = h('div.tt-modal',
    preview,
    pbRow,
    controlsHost,
    ui.note('Time trial runs solo with a live ghost of your saved best lap. Best laps are kept on this device and never change your career.', 'info'));

  let launching = false;
  async function launch() {
    if (launching) return;
    launching = true;

    // Preserve career custom livery or founded 12th team visual for drive.html if selected from Hub
    if (st && game && st.teams && st.teams[teamId]) {
      const vis = safe(() => game.teamVisual(st, teamId), null);
      const drvId = ((st.teams[teamId].drivers || [])[0]) || null;
      const drv = drvId ? safe(() => driverInfo(drvId), null) : null;
      if (vis) store.setLaunchCar({ teamId, team: vis, driver: drv });
      else store.setLaunchCar(null);
    } else {
      store.setLaunchCar(null);
    }

    let saveParam = '';
    if (from === 'hub' && shell && shell.hooks && shell.hooks.save) {
      try {
        const curStatus = shell.hooks.save.status ? shell.hooks.save.status() : null;
        if (curStatus && curStatus.raw && curStatus.raw.id) saveParam = `&save=${encodeURIComponent(curStatus.raw.id)}`;
        if (shell.hooks.save.now) {
          await Promise.race([shell.hooks.save.now(), new Promise((r) => setTimeout(r, 700))]);
          const after = shell.hooks.save.status ? shell.hooks.save.status() : null;
          if (after && after.raw && after.raw.id) saveParam = `&save=${encodeURIComponent(after.raw.id)}`;
        }
      } catch (e) { /* keep going */ }
    }

    const url = `./drive.html?mode=trial&circuit=${encodeURIComponent(circuitId)}&team=${encodeURIComponent(teamId)}&rain=${encodeURIComponent(rain)}&go=1&from=${encodeURIComponent(from)}${saveParam}`;
    window.location.href = url;
  }

  return ctx.modal({
    kicker: 'Solo session',
    title: 'Time trial',
    wide: true,
    body,
    actions: [
      { label: 'Cancel', kind: 'ghost' },
      { label: 'Start time trial', kind: 'primary', icon: 'play', onClick: () => { launch(); return false; } },
    ],
  });
}

export default { openTimeTrialModal };
