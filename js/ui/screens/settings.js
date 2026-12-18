// Settings (fm_shell_builder): how the career plays and looks, plus the way back to the title screen.
import { retryImport } from '../../retry-import.js';
import { h, ui, registerScreen, teamInfo } from '../kit.js';
import { postOf, postTitle, principalOf } from '../parts.js';

let WORLD = null; try { WORLD = await retryImport('../../data/world.js', import.meta.url); } catch (e) { WORLD = null; }
const DIFF = [{ value: 25, label: 'Relaxed' }, { value: 50, label: 'Realistic' }, { value: 70, label: 'Hard' }, { value: 90, label: 'Brutal' }];
const nearest = (v) => DIFF.reduce((a, d) => (Math.abs(d.value - v) < Math.abs(a.value - v) ? d : a), DIFF[0]).value;

registerScreen({
  id: 'settings', title: 'Settings', group: 'team', order: 9, icon: 'settings',
  render(root, ctx) {
    const { state: st, shell } = ctx; if (!st) return;
    const s = st.settings; const team = teamInfo(st.teamId);
    const set = (k, v, note) => { s[k] = v; ctx.changed(); if (note) ctx.toast(note, 'info'); };
    const bg = WORLD && WORLD.backgroundById ? WORLD.backgroundById(st.manager.background) : null;

    async function quit() {
      const ok = await ctx.ask({ title: 'Quit to the title screen', text: 'The career is saved first. Continue career on the title screen picks it up again.', yes: 'Save and quit', no: 'Stay' });
      if (ok) await shell.career.quit();
    }

    root.append(ui.page({ title: 'Settings' },
      ui.grid({ cols: 2 },
        ui.card({ title: 'Racing' },
          ui.segmented({ label: 'Race length', block: true, value: s.raceLength, options: [{ value: 25, label: '25%' }, { value: 50, label: '50%' }, { value: 100, label: '100%' }],
            onChange: (v) => set('raceLength', v, st.weekend ? 'Race length changes from the next session.' : null), hint: 'Share of the real race distance. Tyre wear and fuel scale with it, so strategy stays the same shape.' }),
          ui.segmented({ label: 'Difficulty', block: true, value: nearest(s.difficulty), options: DIFF, onChange: (v) => set('difficulty', v), hint: 'Moves the pace of rival cars. Realistic keeps the real 2026 order.' }),
          ui.segmented({ label: 'Starting speed of live sessions', block: true, value: s.speed || 1, options: [{ value: 1, label: '1x' }, { value: 2, label: '2x' }, { value: 4, label: '4x' }, { value: 8, label: '8x' }], onChange: (v) => set('speed', v), hint: 'You can change speed at any time on the pit wall.' }),
          ui.toggle({ label: 'Drive sessions yourself', value: !!s.driveMode, hint: 'Adds a choice on the race weekend screen to drive practice, qualifying, sprints and races yourself on devices with a keyboard or gamepad. Watch stays the default for each session.', onChange: (v) => set('driveMode', !!v, v ? 'You can now choose Watch or Drive on the race weekend screen.' : 'Driving hidden. Weekend sessions return to Watch and Sim.') })),
        ui.card({ title: 'Display' },
          ui.segmented({ label: 'Graphics quality', block: true, value: s.quality || 'auto', options: [{ value: 'auto', label: 'Auto' }, { value: 'low', label: 'Low' }, { value: 'med', label: 'Medium' }, { value: 'high', label: 'High' }],
            onChange: (v) => set('quality', v, 'Graphics quality applies the next time a 3D view opens.'), hint: 'Auto picks the level for this device and eases off if the frame rate drops. You can also change it from the pause menu of a live session.' }),
          ui.segmented({ label: 'Speed units', block: true, value: s.units || 'kmh', options: [{ value: 'kmh', label: 'km/h' }, { value: 'mph', label: 'mph' }], onChange: (v) => set('units', v) }),
          ui.toggle({ label: 'Sound', value: s.sound !== false, hint: 'Sound in live sessions.', onChange: (v) => set('sound', v) }),
          ui.toggle({ label: 'Autosave', value: s.autosave !== false, hint: 'Saves on this device a moment after every change. Save now in the top bar always works.', onChange: (v) => { set('autosave', v); shell.refreshSave(); } }))),
      ui.grid({ cols: 2 },
        ui.card({ title: 'Chief executive' },
          h('div.row', ui.avatar(st.manager.name, team.color, { size: 48 }), h('div.stack-sm.stack', h('b.set-name', st.manager.name), h('span.muted', [ui.flag(st.manager.cc, { size: 12 }), ` ${bg ? bg.name : ''} background`]))),
          bg ? h('p.muted', bg.blurb) : null,
          ui.kv([['Team', team.name], ['Post', (() => { const tp = postOf(st) === 'ceo' ? principalOf(st, st.teamId) : null; return tp ? `CEO. ${tp.name} is team principal` : postTitle(st); })()], ['Career', (st.meta && st.meta.name) || ''], ['Started', '16 February 2026'], ['Seasons completed', String((st.history || []).length)]], { dense: true })),
        ui.card({ title: 'Career' },
          h('div.set-links',
            ui.btn('Saves', { kind: 'secondary', icon: 'save', block: true, onClick: () => ctx.nav('saves') }),
            ui.btn('Career records', { kind: 'secondary', icon: 'trophy', block: true, onClick: () => ctx.nav('records') }),
            ui.btn('About and sources', { kind: 'secondary', icon: 'info', block: true, onClick: () => ctx.nav('about') }),
            ui.btn('Quit to title', { kind: 'ghost', icon: 'log-out', block: true, onClick: quit }))))));
  },
});
