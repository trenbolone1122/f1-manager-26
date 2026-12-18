// Inbox (fm_shell_builder): messages from the board, the departments and the paddock. Decisions stop the calendar until they are read.
import { h, ui, registerScreen, mount, fmtDate, getScreen } from '../kit.js';

const CAT = { board: ['Board', 'landmark'], race: ['Race team', 'flag'], finance: ['Finance', 'wallet'], car: ['Technical', 'wrench'], people: ['People', 'users'], commercial: ['Partners', 'handshake'], news: ['Paddock', 'newspaper'] };
const catOf = (m) => CAT[m.cat] || [m.from || 'Team', 'mail'];
let filter = 'all';

registerScreen({
  id: 'inbox', title: 'Inbox', group: 'home', order: 2, icon: 'inbox',
  badge: (st) => (st.inbox || []).filter((m) => !m.read).length,
  render(root, ctx) {
    const { state: st, services: S, shell } = ctx; if (!st) return;
    const all = () => (st.inbox || []).slice().reverse();
    const FILTERS = [{ id: 'all', label: 'All', test: () => true }, { id: 'unread', label: 'Unread', test: (m) => !m.read }, { id: 'team', label: 'Team', test: (m) => m.cat !== 'news' }, { id: 'news', label: 'Paddock', test: (m) => m.cat === 'news' }];
    let openId = ctx.params.id || null;
    const mainEl = document.querySelector('.main'); const twoPane = (mainEl ? mainEl.clientWidth : window.innerWidth) >= 720 && !('short' in document.documentElement.dataset);
    if (!openId && twoPane) { const first = all().find((m) => m.decision && !m.read) || all().find((m) => !m.read && m.cat !== 'news') || all()[0]; openId = first ? first.id : null; }

    const listBox = h('div.inbox-list'); const detailBox = h('div.inbox-detail'); const bar = h('div.inbox-bar');
    const wrap = h('div.inbox', { class: openId && 'has-open' }, h('div.inbox-left', bar, listBox), detailBox);

    function read(m) {
      if (m.read) return;
      if (S && S.markRead) S.markRead(st, m.id); else m.read = true;
      ctx.changed();
    }
    function open(id) { openId = id; wrap.classList.toggle('has-open', !!id); draw(); if (id) detailBox.scrollTop = 0; }

    function drawBar() {
      const unread = all().filter((m) => !m.read).length;
      mount(bar,
        ui.tabs({ kind: 'pill', active: filter, tabs: FILTERS.map((f) => ({ id: f.id, label: f.label, badge: f.id === 'unread' ? unread : null })), onChange: (id) => { filter = id; draw(); } }),
        ui.btn('Mark all read', { kind: 'ghost', size: 'sm', icon: 'mail-open', disabled: !all().some((m) => !m.read && !m.decision), onClick: () => { for (const m of all()) if (!m.decision) m.read = true; ctx.changed(); draw(); } }));
    }
    function drawList() {
      const f = FILTERS.find((x) => x.id === filter) || FILTERS[0]; const list = all().filter(f.test);
      if (!list.length) { mount(listBox, ui.empty({ title: filter === 'unread' ? 'Nothing unread' : 'No messages', text: 'Messages arrive as the season goes on.', icon: 'inbox' })); return; }
      mount(listBox, list.map((m) => { const [, icon] = catOf(m);
        return h('button.msg', { type: 'button', class: [!m.read && 'unread', m.id === openId && 'on'], onClick: () => open(m.id), dataset: { id: m.id } },
          h('span.msg-ico', ui.icon(icon, { size: 16 })),
          h('span.msg-main', h('span.msg-top', h('span', m.from || catOf(m)[0]), h('time', fmtDate(m.date, { year: false }))), h('b', m.title),
            m.body ? h('span.msg-snip', String(m.body).split('\n')[0]) : null),
          m.decision && !m.read ? ui.pill('Needs you', 'warn') : !m.read ? h('i.msg-dot') : null); }));
    }
    function drawDetail() {
      const m = openId ? (st.inbox || []).find((x) => x.id === openId) : null;
      if (!m) { mount(detailBox, ui.empty({ title: 'Select a message', icon: 'mail' })); return; }
      const wasDecision = m.decision && !m.read;
      read(m);
      const link = m.link && m.link.screen && getScreen(m.link.screen) ? m.link : null;
      const def = link ? getScreen(link.screen) : null;
      const paras = String(m.body || '').split(/\n+/).filter(Boolean);
      mount(detailBox,
        h('button.page-back.inbox-back', { type: 'button', onClick: () => open(null) }, ui.icon('chevron-left', { size: 16 }), 'Inbox'),
        h('article.msg-open',
          h('header', h('div.msg-open-meta', ui.icon(catOf(m)[1], { size: 15 }), h('span', m.from || catOf(m)[0]), h('time', fmtDate(m.date)), wasDecision ? ui.pill('Needs you', 'warn') : null), h('h2', m.title)),
          paras.length ? h('div.msg-body', paras.map((p) => h('p', p))) : h('div.msg-body', h('p.muted', 'Paddock news. No action needed.')),
          h('footer.msg-actions',
            link ? ui.btn(def.action || `Open ${def.title}`, { kind: 'primary', iconRight: 'arrow-right', onClick: () => ctx.nav(link.screen, link.params || {}) }) : null,
            wasDecision || (st.weekend == null && shell && shell.continue) ? ui.btn(st.weekend ? 'Race weekend' : 'Continue', { kind: link ? 'secondary' : 'primary', icon: st.weekend ? 'flag' : 'fast-forward', onClick: () => (st.weekend ? ctx.nav('weekend') : shell.continue()) }) : null)));
    }
    function draw() { drawDetail(); drawBar(); drawList(); }
    root.append(ui.page({ title: 'Inbox', wide: true, cls: 'page-inbox' }, wrap));
    draw();
    if (openId) { const el = listBox.querySelector('.msg.on'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); }
  },
});
