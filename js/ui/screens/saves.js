// Saves (fm_shell_builder): the career in play, every saved career as a named slot, the save code, and save files.
import { h, ui, registerScreen, mount, fmtMoney, teamInfo, savedTeam } from '../kit.js';
import { ago, saveLine } from '../parts.js';

async function copyText(text) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* blocked in a frame: fall through */ }
  try {
    const ta = h('textarea', { style: { position: 'fixed', left: '-999px', top: '0' }, readOnly: true }); ta.value = text; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch (e) { return false; }
}

registerScreen({
  id: 'saves', title: 'Saves', group: 'team', order: 8, icon: 'save',
  render(root, ctx) {
    const { state: st, shell } = ctx; const career = shell.career || null; const saves = career && career.saves;
    let alive = true; let list = undefined; let busy = false;   // list: undefined = loading, null = unreachable
    const currentBox = h('div'); const listBox = h('div'); const loadBox = h('div');
    const guard = async (fn) => { if (busy) return; busy = true; try { await fn(); } catch (e) { ctx.toast(e && e.message ? e.message : 'That did not work. Try again.', 'neg'); } finally { busy = false; } };

    async function refreshList() {
      if (!saves) { list = null; drawList(); return; }
      list = undefined; drawList();
      try { list = await saves.list(); } catch (e) { list = null; }
      if (alive) { drawList(); drawCurrent(); }
    }
    /** Puts a loaded state into play, saving the career in memory first. */
    async function switchTo(load, what, touch = false) {
      if (shell.state) {
        const ok = await ctx.ask({ title: `Load ${what}`, text: 'The career you are playing is saved first, then this one takes its place.', yes: 'Load', no: 'Cancel' });
        if (!ok) return;
        if (saves) { const r = await saves.saveNow(); if (!r.ok && !(await ctx.ask({ title: 'The current career could not be saved', text: `${r.message || ''} Load the other career anyway?`, yes: 'Load anyway', no: 'Stay', danger: true }))) return; }
      }
      const state = await load();
      career.begin(state);
      // The title resumes the most recently saved career: stamp the one now in play (identical data only moves the time).
      if (saves && touch) saves.saveNow().then(() => shell.refreshSave(), () => {});
      ctx.toast(`${state.meta && state.meta.name ? state.meta.name : 'Career'} loaded.`, 'pos');
    }

    // ---------------- the career in play
    function drawCurrent() {
      if (!st) { mount(currentBox); return; }
      const s = shell.hooks.save && shell.hooks.save.status ? shell.hooks.save.status() : { status: 'none', label: '' };
      const raw = s.raw || {}; const code = s.code || null; const team = teamInfo(st.teamId);
      const autoOn = st.settings.autosave !== false;
      const nameInput = ui.input({ label: 'Career name', value: (st.meta && st.meta.name) || '', maxlength: 40, onEnter: () => rename() });
      const nameField = nameInput.querySelector('input');
      async function rename() {
        const v = nameField.value.trim(); if (!v || v === st.meta.name) return;
        await guard(async () => { const r = saves ? await saves.rename(v) : (st.meta.name = v.slice(0, 40), { ok: true }); shell.refreshSave(); ctx.toast(r.ok ? 'Career renamed.' : `Renamed here. ${r.message || ''}`, r.ok ? 'pos' : 'warn'); refreshList(); });
      }
      mount(currentBox, ui.card({ title: 'Career in play', sub: `${team.name} · ${saveLine({ season: st.season, phase: st.phase, round: st.round, rounds: st.calendar.length })}`,
        actions: h('span.save-state', h('i.save-dot', { class: s.status }), h('b', s.label || 'Not saved yet')) },
        h('div.sv-current',
          h('div.stack',
            h('div.sv-name', nameInput, ui.btn('Rename', { kind: 'secondary', icon: 'pencil', onClick: rename })),
            h('div.row.row-wrap',
              ui.btn('Save now', { kind: 'primary', icon: 'save', onClick: () => guard(async () => { const r = await shell.hooks.save.now(); shell.refreshSave(); ctx.toast(r.ok ? 'Career saved.' : r.message, r.ok ? 'pos' : 'neg'); drawCurrent(); refreshList(); }) }),
              ui.btn('Save a copy', { kind: 'secondary', icon: 'copy', disabled: !saves, onClick: () => copyAs() }),
              ui.btn('Download file', { kind: 'secondary', icon: 'download', onClick: () => { const r = saves ? saves.download() : { ok: false }; ctx.toast(r.ok ? `Saved to ${r.filename}.` : 'The file could not be created.', r.ok ? 'pos' : 'neg'); } })),
            ui.toggle({ label: 'Autosave', value: autoOn, hint: 'Saves on this device a moment after every change and at every stop.', onChange: (v) => { st.settings.autosave = v; ctx.changed(); if (v && saves) saves.saveNow().then(() => { shell.refreshSave(); drawCurrent(); }); shell.refreshSave(); } })),
          h('div.sv-code',
            h('span.section-title', 'Stored on this device'),
            h('p.muted', 'Careers are kept in this browser. To play on another phone or computer, download the file here and upload it there.'),
            raw.bytes ? h('small.muted', `${Math.round(raw.bytes / 1024)} KB${raw.savedAt ? ` · saved ${ago(raw.savedAt)}` : ''}`) : null)),
        saves && saves.persistent === false ? ui.note('This preview has no browser storage, so careers last only until the tab is closed. Download a file to keep one.', 'warn') : null,
        s.status === 'offline' ? ui.note(`${s.title || 'The career could not be saved.'} Download a file to be safe.`, 'warn') : null));
    }
    function copyAs() {
      const input = ui.input({ label: 'Name of the copy', value: `${st.meta.name} copy`.slice(0, 40), maxlength: 40 });
      ctx.modal({ title: 'Save a copy', body: h('div.stack', h('p', 'The copy is stored as its own slot. You keep playing this career.'), input),
        actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save copy', kind: 'primary', onClick: () => { const name = input.querySelector('input').value; guard(async () => { const r = await saves.saveAs(name); if (r.ok) { await saves.saveNow(); shell.refreshSave(); } ctx.toast(r.ok ? 'Copy saved.' : r.message, r.ok ? 'pos' : 'neg'); refreshList(); }); } }] });
    }

    // ---------------- slots
    function slot(s) {
      // the career in play follows the live state; any other slot is drawn from its own line, not from the teams of the career in play
      const rec = s.current && st ? undefined : savedTeam(s); const t = s.teamId ? teamInfo(s.teamId, rec) : null;
      return h('li.sv-slot', { class: s.current && 'current', style: { '--tc': t ? t.color : '#555' }, dataset: { id: s.id } },
        s.teamId ? ui.teamBadge(s.teamId, { size: 'lg', record: rec }) : h('span'),
        h('div.sv-slot-main', h('b', s.name || s.manager || 'Career'), h('span', [s.manager, s.team].filter(Boolean).join(' · ')), h('span.muted', saveLine(s)),
          // each fact stays whole when the line wraps (a save code is never split at its hyphen)
          h('small.muted', [`Saved ${ago(s.updated)}`, s.cash != null ? fmtMoney(s.cash) : null].filter(Boolean).flatMap((x, i) => [i ? ' · ' : null, h('span', x)]))),
        h('div.sv-slot-actions',
          s.current ? ui.pill('In play', 'pos') : ui.btn('Load', { kind: 'secondary', size: 'sm', icon: 'play', onClick: () => guard(() => switchTo(() => saves.load(s.id), s.name || 'this career', true)) }),
          ui.btn('Previous save', { kind: 'ghost', size: 'sm', icon: 'refresh-cw', title: 'Load the version before the latest save of this career', onClick: () => guard(() => switchTo(() => saves.loadBackup(s.id), `the previous save of ${s.name || 'this career'}`)) }),
          s.current ? null : ui.btn('Delete', { kind: 'ghost', size: 'sm', icon: 'trash-2', onClick: () => guard(async () => {
            if (!(await ctx.ask({ title: `Delete ${s.name || 'this career'}`, text: 'The career is removed from this device for good. A downloaded file is not affected.', yes: 'Delete', no: 'Keep', danger: true }))) return;
            await saves.remove(s.id); ctx.toast('Career deleted.', 'info'); refreshList(); }) })));
    }
    function drawList() {
      const body = list === undefined ? h('p.muted', 'Looking for saved careers.')
        : list === null ? h('div.stack', ui.note(saves ? 'Saved careers cannot be read right now. Use a save file in the meantime.' : 'Saving is not available in this copy of the game. Use a save file.', 'warn'),
          saves ? h('div.row', ui.btn('Try again', { kind: 'secondary', icon: 'refresh-cw', onClick: refreshList })) : null)
          : list.length ? h('ol.sv-slots', list.map(slot))
            : ui.empty({ title: 'No career is saved in this browser', text: 'Careers are kept on the device they were played on. To bring one here, upload its save file below.', icon: 'save', action: st ? null : ui.btn('New career', { kind: 'secondary', onClick: () => ctx.nav('newgame') }) });
      mount(listBox, ui.card({ title: 'Saved careers', sub: Array.isArray(list) ? `${list.length} of 12 slots used on this device` : null }, body));
    }

    // ---------------- save file
    function drawLoad() {
      const file = h('input.sr', { type: 'file', accept: '.json,application/json', tabIndex: -1, 'aria-hidden': 'true' });
      file.addEventListener('change', () => { const f = file.files && file.files[0]; file.value = ''; if (!f) return;
        guard(() => switchTo(async () => { if (saves) return saves.upload(f); const text = await f.text(); return ctx.game.deserialize(text); }, f.name)); });
      mount(loadBox, ui.card({ title: 'Load a save file', sub: 'Brings a career over from another device' },
        h('div.sv-load',
          h('div.stack', h('span.field-label', 'Save file'), h('div.row', ui.btn('Upload a file', { kind: 'secondary', icon: 'upload', onClick: () => file.click() }), file), h('p.muted', 'A .json file made with Download file.')))));
    }

    root.append(ui.page({ title: 'Saves', sub: 'Careers save themselves on this device. A save file moves one to another device.', back: st ? null : { label: 'Title', onClick: () => ctx.nav('title') } },
      currentBox, listBox, loadBox));
    drawCurrent(); drawList(); drawLoad(); refreshList();
    if (ctx.params && ctx.params.find) setTimeout(() => { if (alive) { try { loadBox.scrollIntoView({ block: 'start' }); } catch (e) { /* older browsers */ } } }, 60);
    if (!st) ctx.showroom.show({ teamId: 'ferrari', view: 'car' });
    return () => { alive = false; };
  },
});
