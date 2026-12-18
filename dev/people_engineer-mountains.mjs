/**
 * 1:1 native-resolution mountain & distant-terrain audit capture + before/after sheet builder.
 * Captures 1920x1080 high-tier driven/TV/heli frames and crops 800x360 regions at 1:1 native pixels
 * (no downscaling), plus measures high-tier (1080p) and low-tier (phone) FPS, draw calls, triangles,
 * hillsTris, and post-ready shader link deltas (must be 0).
 *
 * Usage:
 *   node dev/people_engineer-mountains.mjs --tag before --suite core
 *   node dev/people_engineer-mountains.mjs --tag before --suite regional
 *   node dev/people_engineer-mountains.mjs --tag after --suite core --compare
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync, execFileSync } from 'node:child_process';

const arg = (k, d) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
};
const hasFlag = k => process.argv.includes('--' + k);

const TAG = arg('tag', 'before');
const SUITE = arg('suite', 'core');
const COMPARE = hasFlag('compare');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT_BASE = path.join(ROOT, 'out', 'people_engineer');
const TAG_DIR = path.join(OUT_BASE, `mountains_${TAG}`);
fs.mkdirSync(TAG_DIR, { recursive: true });

// 1:1 native crop specs (from 1920x1080): [x, y, w, h] targeting the distant mountain/horizon band
const SUITES = {
  core: {
    sheetName: 'core',
    circuits: [
      {
        id: 'red-bull-ring',
        drive: [
          { key: 'rbr_p06', frac: 5 / 16, label: 'Red Bull Ring P06 (31% Chase)', crop: [520, 120, 880, 380] },
          { key: 'rbr_p02', frac: 1 / 16, label: 'Red Bull Ring P02 (06% Chase)', crop: [520, 110, 880, 380] },
        ],
        watch: [
          { key: 'rbr_tv2', cam: 'tv', advanceMs: 36000, label: 'Red Bull Ring TV2 (Trackside)', crop: [520, 60, 880, 380] },
          { key: 'rbr_heli1', cam: 'heli', advanceMs: 62000, label: 'Red Bull Ring HELI1 (Aerial)', crop: [520, 80, 880, 380] },
        ],
        lowBench: true,
      },
      {
        id: 'barcelona',
        drive: [
          { key: 'barc_p08', frac: 7 / 16, label: 'Barcelona P08 (44% Chase)', crop: [520, 130, 880, 380] },
          { key: 'barc_p12', frac: 11 / 16, label: 'Barcelona P12 (69% Chase)', crop: [520, 130, 880, 380] },
        ],
        watch: [
          { key: 'barc_tv3', cam: 'tv', advanceMs: 58000, label: 'Barcelona TV3 (Trackside)', crop: [520, 70, 880, 380] },
        ],
      },
      {
        id: 'mexico-city',
        drive: [
          { key: 'mex_p05', frac: 4 / 16, label: 'Mexico City P05 (25% Chase)', crop: [520, 120, 880, 380] },
          { key: 'mex_p06', frac: 5 / 16, label: 'Mexico City P06 (31% Chase)', crop: [520, 120, 880, 380] },
        ],
        watch: [
          { key: 'mex_tv3', cam: 'tv', advanceMs: 58000, label: 'Mexico City TV3 (Trackside)', crop: [520, 70, 880, 380] },
        ],
      },
      {
        id: 'monaco',
        drive: [
          { key: 'mon_p15', frac: 14 / 16, label: 'Monaco P15 (88% Chase)', crop: [520, 80, 880, 380] },
          { key: 'mon_p01', frac: 0 / 16, label: 'Monaco P01 (00% Chase)', crop: [160, 80, 880, 380] },
        ],
        watch: [
          { key: 'mon_tv3', cam: 'tv', advanceMs: 58000, label: 'Monaco TV3 (Trackside)', crop: [520, 60, 880, 380] },
        ],
        lowBench: true,
      },
    ],
  },
  regional: {
    sheetName: 'regional',
    circuits: [
      {
        id: 'suzuka',
        drive: [
          { key: 'suz_p10', frac: 9 / 16, label: 'Suzuka P10 (56% Chase)', crop: [520, 140, 880, 380] },
          { key: 'suz_p16', frac: 15 / 16, label: 'Suzuka P16 (94% Chase)', crop: [520, 120, 880, 380] },
        ],
      },
      {
        id: 'spa',
        drive: [
          { key: 'spa_p08', frac: 7 / 16, label: 'Spa P08 (44% Chase)', crop: [520, 130, 880, 380] },
          { key: 'spa_p12', frac: 11 / 16, label: 'Spa P12 (69% Chase)', crop: [520, 130, 880, 380] },
        ],
      },
      {
        id: 'las-vegas',
        drive: [
          { key: 'lv_p04', frac: 3 / 16, label: 'Las Vegas P04 (19% Night)', crop: [520, 110, 880, 380] },
          { key: 'lv_p12', frac: 11 / 16, label: 'Las Vegas P12 (69% Night)', crop: [520, 110, 880, 380] },
        ],
      },
      {
        id: 'hungaroring',
        drive: [
          { key: 'hun_p14', frac: 13 / 16, label: 'Hungaroring P14 (81% Chase)', crop: [520, 140, 880, 380] },
        ],
      },
      {
        id: 'sakhir',
        drive: [
          { key: 'sak_p06', frac: 5 / 16, label: 'Sakhir P06 (31% Night Desert)', crop: [520, 150, 880, 380] },
        ],
      },
      {
        id: 'jeddah',
        drive: [
          { key: 'jed_p08', frac: 7 / 16, label: 'Jeddah P08 (44% Night Coast)', crop: [520, 130, 880, 380] },
        ],
      },
      {
        id: 'cota',
        drive: [
          { key: 'cota_p04', frac: 3 / 16, label: 'COTA P04 (19% Chase)', crop: [520, 140, 880, 380] },
        ],
      },
      {
        id: 'interlagos',
        drive: [
          { key: 'int_p14', frac: 13 / 16, label: 'Interlagos P14 (81% Chase)', crop: [520, 130, 880, 380] },
        ],
      },
      {
        id: 'lusail',
        drive: [
          { key: 'lus_p08', frac: 7 / 16, label: 'Lusail P08 (44% Night Desert)', crop: [520, 150, 880, 380] },
        ],
      },
      {
        id: 'sepang',
        drive: [
          { key: 'sep_p10', frac: 9 / 16, label: 'Sepang P10 (56% Chase)', crop: [520, 140, 880, 380] },
        ],
      },
    ],
  },
  showcase: {
    sheetName: 'showcase',
    circuits: [
      {
        id: 'monaco',
        drive: [
          { key: 'mon_p10', frac: 9 / 16, label: 'Monaco P10 (56% Harbor/Cliff)', crop: [520, 100, 880, 380] },
          { key: 'mon_p12', frac: 11 / 16, label: 'Monaco P12 (69% Tabac/Tete de Chien)', crop: [520, 100, 880, 380] },
          { key: 'mon_p16', frac: 15 / 16, label: 'Monaco P16 (94% Ste Devote/Mont Agel)', crop: [520, 100, 880, 380] },
        ],
        watch: [
          { key: 'mon_heli2', cam: 'heli', advanceMs: 122000, label: 'Monaco HELI2 (Aerial Cliffs)', crop: [520, 60, 880, 380] },
        ],
      },
      {
        id: 'red-bull-ring',
        drive: [
          { key: 'rbr_p08', frac: 7 / 16, label: 'Red Bull Ring P08 (44% Foothill Edge)', crop: [520, 130, 880, 380] },
        ],
        watch: [
          { key: 'rbr_tv4', cam: 'tv', advanceMs: 74000, label: 'Red Bull Ring TV4 (Broadcast Alps)', crop: [520, 60, 880, 380] },
        ],
      },
      {
        id: 'jeddah',
        drive: [
          { key: 'jed_p12', frac: 11 / 16, label: 'Jeddah P12 (69% South Hairpin Clear)', crop: [520, 150, 880, 380] },
        ],
      },
    ],
  },
  flat: {
    sheetName: 'flat',
    circuits: [
      {
        id: 'silverstone',
        drive: [
          { key: 'sil_p05', frac: 4 / 16, label: 'Silverstone P05 (25% NW Open)', crop: [520, 145, 880, 380] },
          { key: 'sil_p08', frac: 7 / 16, label: 'Silverstone P08 (44% E Open)', crop: [520, 145, 880, 380] },
          { key: 'sil_p14', frac: 13 / 16, label: 'Silverstone P14 (81% SW Open)', crop: [520, 145, 880, 380] },
        ],
        lowBench: true,
      },
      {
        id: 'monza',
        drive: [
          { key: 'mnz_p04', frac: 3 / 16, label: 'Monza P04 (19% N Prealps)', crop: [520, 145, 880, 380] },
          { key: 'mnz_p14', frac: 13 / 16, label: 'Monza P14 (81% S Lombardy)', crop: [520, 145, 880, 380] },
        ],
      },
      {
        id: 'zandvoort',
        drive: [
          { key: 'zan_p07', frac: 6 / 16, label: 'Zandvoort P07 (38% E Inland Dunes)', crop: [520, 145, 880, 380] },
          { key: 'zan_p10', frac: 9 / 16, label: 'Zandvoort P10 (56% E Inland Polder)', crop: [520, 145, 880, 380] },
          { key: 'zan_p12', frac: 11 / 16, label: 'Zandvoort P12 (69% W North Sea)', crop: [520, 145, 880, 380] },
        ],
        lowBench: true,
      },
      {
        id: 'shanghai',
        drive: [
          { key: 'sha_p08', frac: 7 / 16, label: 'Shanghai P08 (44% E Plain)', crop: [520, 145, 880, 380] },
          { key: 'sha_p13', frac: 12 / 16, label: 'Shanghai P13 (75% SE Plain)', crop: [520, 145, 880, 380] },
        ],
      },
      {
        id: 'albert-park',
        drive: [
          { key: 'alb_p07', frac: 6 / 16, label: 'Albert Park P07 (38% E Dandenongs)', crop: [520, 145, 880, 380] },
          { key: 'alb_p13', frac: 12 / 16, label: 'Albert Park P13 (75% S Open)', crop: [520, 145, 880, 380] },
        ],
      },
      {
        id: 'miami',
        drive: [
          { key: 'mia_p07', frac: 6 / 16, label: 'Miami P07 (38% E Coastal)', crop: [520, 145, 880, 380] },
          { key: 'mia_p10', frac: 9 / 16, label: 'Miami P10 (56% NE Horizon)', crop: [520, 145, 880, 380] },
        ],
      },
    ],
  },
};

const spec = SUITES[SUITE];
if (!spec) throw new Error(`Unknown suite: ${SUITE}`);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.bin': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent((req.url || '/').split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

function attachErrors(page, bucket) {
  page.on('console', m => { if (m.type() === 'error') bucket.push(`[error] ${m.text()}`.slice(0, 320)); });
  page.on('pageerror', e => bucket.push('[pageerror] ' + String(e && e.stack || e).slice(0, 320)));
}

const PY_COMPOSE = `
import sys, json, os
from PIL import Image, ImageDraw, ImageFont

mode = sys.argv[1]
meta_path = sys.argv[2]
out_jpg = sys.argv[3]

def load_font(sz):
    for fp in (
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    ):
        if os.path.exists(fp):
            return ImageFont.truetype(fp, sz)
    return ImageFont.load_default()

f_bar = load_font(16)
f_title = load_font(22)
f_stat = load_font(15)

if mode == 'crop':
    src, dst, x, y, w, h = sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]), int(sys.argv[6]), int(sys.argv[7])
    im = Image.open(src).convert('RGB')
    W, H = im.size
    x = max(0, min(W - w, x))
    y = max(0, min(H - h, y))
    cr = im.crop((x, y, x + w, y + h))
    cr.save(dst, 'JPEG', quality=92, optimize=True, subsampling=0)
    sys.exit(0)

if mode == 'sheet':
    with open(meta_path, 'r') as f:
        meta = json.load(f)
    shots = meta['shots']
    cols = 2
    rows = (len(shots) + cols - 1) // cols
    tw, th = 880, 380
    bar_h = 28
    hdr_h = 64
    canvas = Image.new('RGB', (cols * tw, hdr_h + rows * (th + bar_h)), (14, 16, 20))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, cols * tw, hdr_h], fill=(18, 22, 29))
    draw.text((16, 10), f"Distant Terrain 1:1 Native Crops ({meta['tag'].upper()} / {meta['suite']}) — 1920x1080 HIGH (no scaling)", fill=(245, 248, 255), font=f_title)
    sm = meta['summary']
    draw.text((16, 38), f"Avg FPS: {sm['avgFps']} (min {sm['minFps']}) | Max shader link delta: {sm['maxProgDelta']} | Errors: {sm['totalErrors']} | Low bench: {sm['lowSummary']}", fill=(165, 215, 185), font=f_stat)
    for i, s in enumerate(shots):
        c, r = i % cols, i // cols
        x0, y0 = c * tw, hdr_h + r * (th + bar_h)
        draw.rectangle([x0, y0, x0 + tw - 1, y0 + bar_h - 1], fill=(22, 26, 34))
        im = Image.open(s['cropFile']).convert('RGB')
        canvas.paste(im, (x0, y0 + bar_h))
        left = s['label']
        right = f"{s['fps']}fps {s['calls']}dc {round(s['triangles']/1000)}k hills:{round(s['hillsTris']/1000,1)}k +p:{s['progDelta']}"
        draw.text((x0 + 8, y0 + 5), left, fill=(240, 245, 252), font=f_bar)
        bb = draw.textbbox((0, 0), right, font=f_bar)
        col = (120, 235, 145) if s['fps'] >= 58 and s['progDelta'] == 0 else (255, 165, 95)
        draw.text((x0 + tw - (bb[2] - bb[0]) - 8, y0 + 5), right, fill=col, font=f_bar)
    for q in (88, 84, 80, 75, 70):
        canvas.save(out_jpg, 'JPEG', quality=q, optimize=True, subsampling=1)
        if os.path.getsize(out_jpg) <= 2200000:
            break
    print(json.dumps({'jpg': out_jpg, 'bytes': os.path.getsize(out_jpg)}))
    sys.exit(0)

if mode == 'compare':
    before_json, after_json = sys.argv[2], sys.argv[3]
    out_jpg = sys.argv[4]
    with open(before_json, 'r') as f: bm = json.load(f)
    with open(after_json, 'r') as f: am = json.load(f)
    bmap = {s['key']: s for s in bm['shots']}
    pairs = [(bmap[s['key']], s) for s in am['shots'] if s['key'] in bmap]
    tw, th = 880, 380
    bar_h = 28
    hdr_h = 64
    canvas = Image.new('RGB', (2 * tw + 8, hdr_h + len(pairs) * (th + bar_h)), (14, 16, 20))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, 2 * tw + 8, hdr_h], fill=(18, 22, 29))
    draw.text((16, 10), f"BEFORE (left) vs AFTER (right) — 1:1 Native 1080p Crops ({am['suite']})", fill=(245, 248, 255), font=f_title)
    bsm, asm = bm['summary'], am['summary']
    draw.text((16, 38), f"HIGH FPS: {bsm['avgFps']}->{asm['avgFps']} (min {asm['minFps']}) | Post-ready shader links: {asm['maxProgDelta']} | Errors: {asm['totalErrors']} | Low: {asm['lowSummary']}", fill=(165, 215, 185), font=f_stat)
    for i, (b, a) in enumerate(pairs):
        y0 = hdr_h + i * (th + bar_h)
        for side, s, x0, tag in ((0, b, 0, 'BEFORE'), (1, a, tw + 8, 'AFTER')):
            draw.rectangle([x0, y0, x0 + tw - 1, y0 + bar_h - 1], fill=(24, 28, 36))
            im = Image.open(s['cropFile']).convert('RGB')
            canvas.paste(im, (x0, y0 + bar_h))
            draw.text((x0 + 8, y0 + 5), f"[{tag}] {s['label']}", fill=(245, 248, 252) if side else (210, 215, 225), font=f_bar)
            right = f"{s['fps']}fps {s['calls']}dc hills:{round(s['hillsTris']/1000,1)}k +p:{s['progDelta']}"
            bb = draw.textbbox((0, 0), right, font=f_bar)
            col = (120, 235, 145) if s['fps'] >= 58 and s['progDelta'] == 0 else (255, 165, 95)
            draw.text((x0 + tw - (bb[2] - bb[0]) - 8, y0 + 5), right, fill=col, font=f_bar)
    for q in (88, 84, 80, 75, 70):
        canvas.save(out_jpg, 'JPEG', quality=q, optimize=True, subsampling=1)
        if os.path.getsize(out_jpg) <= 2800000:
            break
    print(json.dumps({'jpg': out_jpg, 'bytes': os.path.getsize(out_jpg)}))
`;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `mtn-${TAG}-${SUITE}-`));
const pyScript = path.join(tmpDir, 'compose.py');
fs.writeFileSync(pyScript, PY_COMPOSE);

const allShots = [];
const allErrors = [];
const lowBenches = [];

try {
  for (const c of spec.circuits) {
    console.log(`[mountains:${TAG}/${SUITE}] circuit=${c.id}`);

    // 1. Driven Chase (1920x1080 HIGH)
    if (c.drive && c.drive.length) {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      const errs = [];
      attachErrors(page, errs);
      await page.goto(
        `http://127.0.0.1:${PORT}/drive.html?circuit=${encodeURIComponent(c.id)}&mode=race&driver=leclerc&cam=chase&auto=1&rain=0&go=1&quality=high`,
        { waitUntil: 'domcontentloaded', timeout: 60000 },
      );
      for (let k = 0; k < 280; k++) {
        const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
        if (st.running) break;
        if (st.err) throw new Error(`drive (${c.id}): ${st.err}`);
        await page.waitForTimeout(200);
      }

      const initInfo = await page.evaluate(async () => {
        const d = window.__drive, w = d.world;
        d.auto = true;
        let guard = 0;
        while (w.phase !== 'racing' && guard++ < 600) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
        w.drain();
        await new Promise(res => { let n = 0; const tick = () => { if (++n >= 10) res(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
        document.querySelectorAll('div').forEach(el => {
          const r = el.getBoundingClientRect();
          if (r.top >= 20 && r.top <= 260 && r.left > 450 && r.right < 1470 && r.height > 18 && r.height < 160 && !el.querySelector('canvas')) el.style.visibility = 'hidden';
        });
        const st = d.view.stats ? d.view.stats() : {};
        const hillsMesh = d.view.scene && d.view.scene.getObjectByName ? d.view.scene.getObjectByName('hills') : null;
        const hillsTris = (hillsMesh && hillsMesh.geometry && hillsMesh.geometry.index)
          ? Math.round(hillsMesh.geometry.index.count / 3)
          : ((w.track && w.track.stats && w.track.stats.backdrop && w.track.stats.backdrop.hillsTris) || 0);
        return { readyPrograms: st.programs || 0, hillsTris };
      });

      for (const shot of c.drive) {
        const tel = await page.evaluate(async ({ f, readyPrograms }) => {
          const d = window.__drive, w = d.world, L = w.path.length;
          const s0 = w.path.wrap(f * L);
          const halfW = w.path.widthAt ? w.path.widthAt(s0) * 0.5 : 6;
          let d0 = w.line ? w.line.at(s0, 'd') : 0;
          d0 = Math.max(-halfW * 0.55, Math.min(halfW * 0.55, d0 * 0.65));
          const profV = w.profile && w.profile.at ? w.profile.at(s0) : 45;
          const v0 = Math.max(22, Math.min(56, (profV || 45) * 0.72));
          w.body.damage = 0; w.body.damageFront = 0; w.body.damageRear = 0; w.body.damageFloor = 0; w.body.damageBody = 0;
          w.body.place(s0, d0, v0);
          w.body.vy = 0; w.body.airborne = false; w.body.offTrack = false; w.body.inPitLane = false;
          if (w.rapier) {
            w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
            if (w.rapier.startPlayerResetGhost) w.rapier.startPlayerResetGhost(0.6);
            if (w.rapier.onPlayerReset) w.rapier.onPlayerReset(w.cars, w.body);
          }
          d.view.setCamera('chase');
          const dts = [];
          await new Promise(res => {
            let n = 0, prev = performance.now();
            const tick = now => {
              const dt = now - prev; prev = now; n++;
              if (n > 14 && dt > 0 && dt < 500) dts.push(dt);
              if (n >= 26) res(); else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });
          dts.sort((a, b) => a - b);
          const medDt = dts.length ? dts[Math.floor(dts.length / 2)] : 16.67;
          const st = d.view.stats ? d.view.stats() : {};
          return {
            fps: +Math.min(144, 1000 / Math.max(1, medDt)).toFixed(1),
            frameMs: +medDt.toFixed(2),
            calls: st.calls || 0,
            triangles: st.triangles || 0,
            programs: st.programs || 0,
            progDelta: Math.max(0, (st.programs || 0) - readyPrograms),
          };
        }, { f: shot.frac, readyPrograms: initInfo.readyPrograms });

        const fullPng = path.join(tmpDir, `${shot.key}.jpg`);
        const cropFile = path.join(TAG_DIR, `${shot.key}.jpg`);
        await page.screenshot({ path: fullPng, type: 'jpeg', quality: 96 });
        execFileSync('python3', [pyScript, 'crop', fullPng, cropFile, ...shot.crop.map(String)]);
        allShots.push({ circuit: c.id, key: shot.key, label: shot.label, kind: 'drive', cropFile, hillsTris: initInfo.hillsTris, ...tel });
      }
      if (errs.length) allErrors.push(...errs.map(e => `${c.id}/drive: ${e}`));
      await page.close();
    }

    // 2. Watched Race (TV + Heli, 1920x1080 HIGH)
    if (c.watch && c.watch.length) {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      const errs = [];
      attachErrors(page, errs);
      await page.goto(
        `http://127.0.0.1:${PORT}/dev/fm_race_engineer-session.html?type=race&circuit=${encodeURIComponent(c.id)}&team=ferrari&weather=dry&q=high&laps=10`,
        { waitUntil: 'domcontentloaded', timeout: 60000 },
      );
      for (let k = 0; k < 320; k++) {
        const st = await page.evaluate(() => ({
          ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat),
          err: window.__sessionError || null,
        }));
        if (st.ready) break;
        if (st.err) throw new Error(`watch (${c.id}): ${st.err}`);
        await page.waitForTimeout(200);
      }
      const watchInit = await page.evaluate(async () => {
        const fm = window.__fm;
        fm.api.start();
        const snap = fm.snapshot();
        const target = (snap.cars || []).find(x => x.teamId === 'ferrari') || (snap.cars || [])[0];
        if (target) fm.api.focus(target.driverId);
        await new Promise(res => { let n = 0; const tick = () => { if (++n >= 8) res(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
        // Hide the start-lights HUD overlay so TV/Heli broadcast horizon crops are unobstructed
        document.querySelectorAll('div').forEach(el => {
          const idc = ((el.id || '') + ' ' + (el.className || '')).toLowerCase();
          const r = el.getBoundingClientRect();
          if (!el.querySelector('canvas') && (idc.includes('light') || (r.left > 550 && r.right < 1370 && r.top > 120 && r.top < 420 && r.width > 180 && r.width < 520 && r.height > 40 && r.height < 160))) {
            el.style.visibility = 'hidden';
          }
        });
        const st = fm.view.stats ? fm.view.stats() : {};
        const hillsTris = (fm.view.track && fm.view.track.stats && fm.view.track.stats.backdrop && fm.view.track.stats.backdrop.hillsTris) || 0;
        return { readyPrograms: st.programs || 0, hillsTris };
      });
      await page.waitForTimeout(1600);

      for (const shot of c.watch) {
        const tel = await page.evaluate(async ({ cam, advMs, readyPrograms }) => {
          const fm = window.__fm;
          fm.manual = false; window.__skipRender = false;
          const chunks = Math.max(1, Math.ceil(advMs / 4000));
          const dt = advMs / chunks;
          for (let q = 0; q < chunks; q++) window.advanceTime(dt);
          fm.api.camera(cam);
          window.advanceTime(250);
          const dts = [];
          await new Promise(res => {
            let n = 0, prev = performance.now();
            const tick = now => {
              const d = now - prev; prev = now; n++;
              if (n > 10 && d > 0 && d < 500) dts.push(d);
              if (n >= 22) res(); else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });
          dts.sort((a, b) => a - b);
          const medDt = dts.length ? dts[Math.floor(dts.length / 2)] : 16.67;
          const st = fm.view.stats ? fm.view.stats() : {};
          return {
            fps: +Math.min(144, 1000 / Math.max(1, medDt)).toFixed(1),
            frameMs: +medDt.toFixed(2),
            calls: st.calls || 0,
            triangles: st.triangles || 0,
            programs: st.programs || 0,
            progDelta: Math.max(0, (st.programs || 0) - readyPrograms),
          };
        }, { cam: shot.cam, advMs: shot.advanceMs, readyPrograms: watchInit.readyPrograms });

        const fullPng = path.join(tmpDir, `${shot.key}.jpg`);
        const cropFile = path.join(TAG_DIR, `${shot.key}.jpg`);
        await page.screenshot({ path: fullPng, type: 'jpeg', quality: 96 });
        execFileSync('python3', [pyScript, 'crop', fullPng, cropFile, ...shot.crop.map(String)]);
        allShots.push({ circuit: c.id, key: shot.key, label: shot.label, kind: shot.cam, cropFile, hillsTris: watchInit.hillsTris, ...tel });
      }
      if (errs.length) allErrors.push(...errs.map(e => `${c.id}/watch: ${e}`));
      await page.close();
    }

    // 3. Low / Phone Tier Perf Check (844x390 quality=low)
    if (c.lowBench) {
      const page = await browser.newPage({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1 });
      const errs = [];
      attachErrors(page, errs);
      await page.goto(
        `http://127.0.0.1:${PORT}/drive.html?circuit=${encodeURIComponent(c.id)}&mode=race&driver=leclerc&cam=chase&auto=1&rain=0&go=1&quality=low`,
        { waitUntil: 'domcontentloaded', timeout: 60000 },
      );
      for (let k = 0; k < 240; k++) {
        const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
        if (st.running) break;
        if (st.err) throw new Error(`low (${c.id}): ${st.err}`);
        await page.waitForTimeout(200);
      }
      const res = await page.evaluate(async () => {
        const d = window.__drive, w = d.world;
        d.auto = true;
        let guard = 0;
        while (w.phase !== 'racing' && guard++ < 600) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
        w.drain();
        await new Promise(r => { let n = 0; const tick = () => { if (++n >= 10) r(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
        const readyPrograms = (d.view.stats ? d.view.stats().programs : 0) || 0;
        const hillsMesh = d.view.scene && d.view.scene.getObjectByName ? d.view.scene.getObjectByName('hills') : null;
        const hillsTris = (hillsMesh && hillsMesh.geometry && hillsMesh.geometry.index)
          ? Math.round(hillsMesh.geometry.index.count / 3)
          : ((w.track && w.track.stats && w.track.stats.backdrop && w.track.stats.backdrop.hillsTris) || 0);
        w.body.place(w.path.wrap(0.3125 * w.path.length), 0, 35);
        d.view.setCamera('chase');
        const dts = [];
        await new Promise(r => {
          let n = 0, prev = performance.now();
          const tick = now => {
            const dt = now - prev; prev = now; n++;
            if (n > 14 && dt > 0 && dt < 500) dts.push(dt);
            if (n >= 34) r(); else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        dts.sort((a, b) => a - b);
        const medDt = dts.length ? dts[Math.floor(dts.length / 2)] : 16.67;
        const st = d.view.stats ? d.view.stats() : {};
        return {
          fps: +Math.min(144, 1000 / Math.max(1, medDt)).toFixed(1),
          frameMs: +medDt.toFixed(2),
          calls: st.calls || 0,
          triangles: st.triangles || 0,
          hillsTris,
          programs: st.programs || 0,
          progDelta: Math.max(0, (st.programs || 0) - readyPrograms),
        };
      });
      lowBenches.push({ circuit: c.id, ...res });
      if (errs.length) allErrors.push(...errs.map(e => `${c.id}/low: ${e}`));
      await page.close();
    }
  }

  const avgFps = +(allShots.reduce((a, s) => a + s.fps, 0) / Math.max(1, allShots.length)).toFixed(1);
  const minFps = Math.min(...allShots.map(s => s.fps));
  const maxProgDelta = Math.max(0, ...allShots.map(s => s.progDelta), ...lowBenches.map(b => b.progDelta));
  const lowSummary = lowBenches.length
    ? lowBenches.map(b => `${b.circuit}:${b.fps}fps/${b.hillsTris}t/${b.calls}dc`).join(', ')
    : 'n/a';

  const meta = {
    tag: TAG,
    suite: SUITE,
    capturedAt: new Date().toISOString().slice(0, 19) + 'Z',
    summary: { avgFps, minFps, maxProgDelta, totalErrors: allErrors.length, lowSummary },
    lowBenches,
    errors: allErrors,
    shots: allShots,
  };

  const jsonPath = path.join(OUT_BASE, `mountains_${TAG}_${SUITE}.json`);
  const sheetPath = path.join(OUT_BASE, `mountains_${TAG}_${SUITE}.jpg`);
  fs.writeFileSync(jsonPath, JSON.stringify(meta, null, 2));
  const sheetRes = execFileSync('python3', [pyScript, 'sheet', jsonPath, sheetPath]).toString().trim();
  console.log('SHEET:', sheetRes);
  console.log('SUMMARY:', JSON.stringify(meta.summary));
  if (allErrors.length) console.log('ERRORS:', allErrors);

  if (COMPARE) {
    const beforeJson = path.join(OUT_BASE, `mountains_before_${SUITE}.json`);
    if (fs.existsSync(beforeJson)) {
      const cmpPath = path.join(OUT_BASE, `mountains_compare_${SUITE}.jpg`);
      const cmpRes = execFileSync('python3', [pyScript, 'compare', beforeJson, jsonPath, cmpPath]).toString().trim();
      console.log('COMPARE:', cmpRes);
    }
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  await browser.close();
  server.close();
}
