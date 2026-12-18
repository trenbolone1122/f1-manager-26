/**
 * Independent visual audit capture for all 25 F1 Manager 26 circuits (JOB 1 baseline / JOB 3 after).
 *
 * For each circuit (1920x1080, quality=high):
 *   - Driven race on autopilot (drive.html): 16 evenly spaced lap positions (0/16..15/16) from chase cam
 *   - Watched race (dev/fm_race_engineer-session.html): 4 TV frames + 2 Heli frames
 *   - Real rAF rendering + settle frames after every teleport/cut; records FPS, frameMs, calls, programs, triangles
 *   - Composes one labelled contact sheet JPEG (< 1.5 MB) + JSON telemetry under out/look_engineer/maps/<tag>/
 *
 * Usage:
 *   node tools/map-audit.mjs --tag before --circuits albert-park,shanghai,suzuka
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

const DEFAULT_ORDER = [
  'albert-park', 'shanghai', 'suzuka', 'sakhir', 'jeddah', 'miami',
  'monaco', 'barcelona', 'montreal', 'red-bull-ring', 'silverstone', 'spa',
  'hungaroring', 'zandvoort', 'monza', 'madring', 'baku', 'sepang',
  'marina-bay', 'cota', 'mexico-city', 'interlagos', 'las-vegas', 'lusail', 'yas-marina',
];

const TAG = arg('tag', 'before');
const CIRCUITS = arg('circuits', DEFAULT_ORDER.join(',')).split(',').map(s => s.trim()).filter(Boolean);
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT_DIR = path.resolve(ROOT, arg('out', `out/look_engineer/maps/${TAG}`));
fs.mkdirSync(OUT_DIR, { recursive: true });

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

const PY_SHEET = `
import sys, json, os
from PIL import Image, ImageDraw, ImageFont

meta_path, out_jpg = sys.argv[1], sys.argv[2]
with open(meta_path, 'r') as f:
    meta = json.load(f)

COLS, ROWS = 4, 6
TW, TH = 640, 360
W, H = COLS * TW, ROWS * TH
canvas = Image.new('RGB', (W, H), (14, 16, 20))
draw = ImageDraw.Draw(canvas)

def load_font(sz):
    for fp in (
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
        '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
    ):
        if os.path.exists(fp):
            return ImageFont.truetype(fp, sz)
    return ImageFont.load_default()

f_bar = load_font(15)
f_title = load_font(28)
f_sub = load_font(18)
f_stat = load_font(16)

shots = meta['shots']
for idx, s in enumerate(shots[:22]):
    r, c = divmod(idx, COLS)
    x0, y0 = c * TW, r * TH
    im_path = s.get('file')
    if im_path and os.path.exists(im_path):
        im = Image.open(im_path).convert('RGB').resize((TW, TH), Image.Resampling.LANCZOS)
        canvas.paste(im, (x0, y0))
    else:
        draw.rectangle([x0, y0, x0 + TW - 1, y0 + TH - 1], fill=(40, 18, 18))
    # Subtle 1px tile border
    draw.rectangle([x0, y0, x0 + TW - 1, y0 + TH - 1], outline=(38, 44, 54), width=1)
    # Compact opaque dark header ribbon (24px)
    draw.rectangle([x0, y0, x0 + TW - 1, y0 + 24], fill=(10, 12, 16))
    lbl = s.get('label', f'#{idx+1}')
    fps_s = f"{s['fps']:.0f}fps" if s.get('fps') is not None else "--fps"
    dc_s = f"{s['calls']}dc" if s.get('calls') is not None else "--dc"
    tri_s = f"{s['triangles']/1000:.0f}k" if s.get('triangles') else ""
    left = lbl
    right = f"{fps_s}  {dc_s}  {tri_s}".strip()
    draw.text((x0 + 8, y0 + 4), left, fill=(245, 248, 252), font=f_bar)
    bbox = draw.textbbox((0, 0), right, font=f_bar)
    rw = bbox[2] - bbox[0]
    fps_col = (120, 235, 145) if (s.get('fps') or 0) >= 50 else ((250, 210, 95) if (s.get('fps') or 0) >= 35 else (255, 110, 110))
    draw.text((x0 + TW - rw - 8, y0 + 4), right, fill=fps_col, font=f_bar)

# Summary panel spanning row 5 cols 2..3 (1280x360)
sx0, sy0 = 2 * TW, 5 * TH
draw.rectangle([sx0, sy0, sx0 + 2 * TW - 1, sy0 + TH - 1], fill=(16, 19, 25), outline=(55, 65, 82), width=2)
draw.text((sx0 + 28, sy0 + 24), f"{meta['circuitName']}  ({meta['circuitId']})", fill=(255, 255, 255), font=f_title)
draw.text((sx0 + 28, sy0 + 62), f"Audit tag: {meta['tag'].upper()}  |  1920x1080 HIGH  |  Track length: {meta.get('trackLength', 0):.0f} m  |  Captured: {meta['capturedAt']}", fill=(175, 188, 205), font=f_sub)

sm = meta.get('summary', {})
lines = [
    f"DRIVEN CHASE (16 pos):  avg {sm.get('driveAvgFps', 0):.1f} fps (min {sm.get('driveMinFps', 0):.1f})  |  avg {sm.get('driveAvgCalls', 0):.0f} dc (max {sm.get('driveMaxCalls', 0)})  |  programs {sm.get('drivePrograms', 0)}",
    f"WATCHED TV+HELI (6):   avg {sm.get('watchAvgFps', 0):.1f} fps (min {sm.get('watchMinFps', 0):.1f})  |  avg {sm.get('watchAvgCalls', 0):.0f} dc (max {sm.get('watchMaxCalls', 0)})  |  programs {sm.get('watchPrograms', 0)}",
    f"OVERALL TRIANGLES:      driven max {sm.get('driveMaxTris', 0)/1000:.0f}k  |  watch max {sm.get('watchMaxTris', 0)/1000:.0f}k",
    f"BOOT / ERRORS:          drive boot {meta.get('driveBootMs', 0)/1000:.1f}s ({len(meta.get('driveErrors', []))} errs)  |  watch boot {meta.get('watchBootMs', 0)/1000:.1f}s ({len(meta.get('watchErrors', []))} errs)",
    "LAYOUT:  Rows 1-4 = Driven autopilot chase cam (P01..P16, 0%..94% lap)  |  Row 5 = Watched TV1..TV4  |  Row 6 cols 1-2 = Heli1..Heli2",
]
for li, text in enumerate(lines):
    draw.text((sx0 + 28, sy0 + 114 + li * 36), text, fill=(225, 232, 240) if li < 4 else (150, 168, 192), font=f_stat)

if meta.get('driveErrors') or meta.get('watchErrors'):
    err_txt = "ERRORS: " + " ; ".join((meta.get('driveErrors', []) + meta.get('watchErrors', []))[:2])[:140]
    draw.text((sx0 + 28, sy0 + 308), err_txt, fill=(255, 120, 120), font=f_stat)
else:
    draw.text((sx0 + 28, sy0 + 308), "CONSOLE / PAGE ERRORS: 0", fill=(120, 235, 145), font=f_stat)

# Save JPEG strictly < 1.48 MB (target <= 1.5 MB)
MAX_BYTES = 1480000
chosen_q = 86
for q in (86, 82, 78, 74, 70, 65, 60):
    canvas.save(out_jpg, 'JPEG', quality=q, optimize=True, subsampling=2)
    sz = os.path.getsize(out_jpg)
    chosen_q = q
    if sz <= MAX_BYTES:
        break
print(json.dumps({'jpg': out_jpg, 'bytes': os.path.getsize(out_jpg), 'quality': chosen_q}))
`;

async function auditCircuit(circuitId) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `map-audit-${circuitId}-`));
  const shots = [];
  const driveErrors = [];
  const watchErrors = [];
  let circuitName = circuitId;
  let trackLength = 0;
  let driveBootMs = 0;
  let watchBootMs = 0;

  try {
    // -----------------------------------------------------------------------
    // 1. DRIVEN AUTOPILOT: 16 evenly spaced chase-cam positions at 1920x1080
    // -----------------------------------------------------------------------
    {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      attachErrors(page, driveErrors);
      const t0 = Date.now();
      await page.goto(
        `http://127.0.0.1:${PORT}/drive.html?circuit=${encodeURIComponent(circuitId)}&mode=race&driver=leclerc&cam=chase&auto=1&rain=0&go=1&quality=high`,
        { waitUntil: 'domcontentloaded', timeout: 60000 },
      );
      for (let k = 0; k < 280; k++) {
        const st = await page.evaluate(() => ({
          running: !!(window.__drive && window.__drive.running),
          err: window.__drive && window.__drive.error,
        }));
        if (st.running) break;
        if (st.err) throw new Error(`drive.html (${circuitId}) start error: ${st.err}`);
        await page.waitForTimeout(250);
      }
      driveBootMs = Date.now() - t0;

      const meta0 = await page.evaluate(async () => {
        const d = window.__drive;
        const w = d.world;
        d.auto = true;
        // Advance cleanly past start lights so all 16 positions run live on autopilot without start-lights UI
        let guard = 0;
        while (w.phase !== 'racing' && guard++ < 600) {
          w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
        }
        w.drain();
        // Let initial race state settle cleanly (real rAF)
        await new Promise(res => {
          let n = 0;
          const tick = () => { if (++n >= 10) res(); else requestAnimationFrame(tick); };
          requestAnimationFrame(tick);
        });
        // Hide any transient start-lights or circuit-title toast still fading at top-center
        document.querySelectorAll('div').forEach(el => {
          const r = el.getBoundingClientRect();
          if (r.top >= 20 && r.top <= 260 && r.left > 450 && r.right < 1470 && r.height > 18 && r.height < 160) {
            if (!el.querySelector('canvas')) el.style.visibility = 'hidden';
          }
        });
        return {
          name: (w.track && w.track.circuit && w.track.circuit.name) || '',
          length: w.path ? w.path.length : 0,
        };
      });
      circuitName = meta0.name || circuitId;
      trackLength = meta0.length || 0;

      for (let i = 0; i < 16; i++) {
        const frac = i / 16;
        const tel = await page.evaluate(async ({ idx, f }) => {
          const d = window.__drive;
          const w = d.world;
          const L = w.path.length;
          const s0 = w.path.wrap(f * L);
          const halfW = w.path.widthAt ? w.path.widthAt(s0) * 0.5 : 6;
          let d0 = w.line ? w.line.at(s0, 'd') : 0;
          d0 = Math.max(-halfW * 0.55, Math.min(halfW * 0.55, d0 * 0.65));
          const profV = w.profile && w.profile.at ? w.profile.at(s0) : 45;
          const v0 = Math.max(22, Math.min(56, (profV || 45) * 0.72));

          // Ensure racing phase, clear any accidental damage, place cleanly on racing line
          w.body.damage = 0;
          w.body.damageFront = 0; w.body.damageRear = 0; w.body.damageFloor = 0; w.body.damageBody = 0;
          w.body.place(s0, d0, v0);
          w.body.vy = 0; w.body.airborne = false; w.body.offTrack = false; w.body.inPitLane = false;
          if (w.rapier) {
            w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
            if (w.rapier.startPlayerResetGhost) w.rapier.startPlayerResetGhost(0.6);
            if (w.rapier.onPlayerReset) w.rapier.onPlayerReset(w.cars, w.body);
          }
          d.view.setCamera('chase');

          // Settle 14 real rAF frames on autopilot so streaming/LOD/shadows/camera converge,
          // then measure 8 consecutive real rAF frame times right before screenshot.
          const dts = [];
          await new Promise(res => {
            let n = 0;
            let prev = performance.now();
            const tick = (now) => {
              const dt = now - prev;
              prev = now;
              n++;
              if (n > 14 && dt > 0 && dt < 500) dts.push(dt);
              if (n >= 22) res();
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });

          dts.sort((a, b) => a - b);
          const medDt = dts.length ? dts[Math.floor(dts.length / 2)] : 16.67;
          const fps = Math.min(144, 1000 / Math.max(1, medDt));
          const st = d.view.stats ? d.view.stats() : {};
          return {
            idx,
            s: Math.round(w.body.s),
            targetS: Math.round(s0),
            pct: Math.round(f * 100),
            kmh: Math.round((w.body.speed || 0) * 3.6),
            fps: +fps.toFixed(1),
            frameMs: +medDt.toFixed(2),
            calls: st.calls || 0,
            programs: st.programs || 0,
            triangles: st.triangles || 0,
          };
        }, { idx: i, f: frac });

        const imgFile = path.join(tmpDir, `drive_${String(i).padStart(2, '0')}.jpg`);
        await page.screenshot({ path: imgFile, type: 'jpeg', quality: 94 });
        shots.push({
          kind: 'drive',
          index: i + 1,
          label: `P${String(i + 1).padStart(2, '0')} ${String(tel.pct).padStart(2, '0')}% (${tel.targetS}m) CHASE ${tel.kmh}km/h`,
          file: imgFile,
          ...tel,
        });
      }
      await page.close();
    }

    // -----------------------------------------------------------------------
    // 2. WATCHED RACE: 4 TV frames + 2 Heli frames at 1920x1080 high tier
    // -----------------------------------------------------------------------
    {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      attachErrors(page, watchErrors);
      const t0 = Date.now();
      await page.goto(
        `http://127.0.0.1:${PORT}/dev/fm_race_engineer-session.html?type=race&circuit=${encodeURIComponent(circuitId)}&team=ferrari&weather=dry&q=high&laps=10`,
        { waitUntil: 'domcontentloaded', timeout: 60000 },
      );
      for (let k = 0; k < 320; k++) {
        const st = await page.evaluate(() => ({
          ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat),
          err: window.__sessionError || null,
        }));
        if (st.ready) break;
        if (st.err) throw new Error(`watch (${circuitId}) error: ${st.err}`);
        await page.waitForTimeout(250);
      }
      watchBootMs = Date.now() - t0;

      // Start session and let lights-out banner finish its natural 1.5s fade
      await page.evaluate(() => {
        const fm = window.__fm;
        fm.api.start();
        const snap = fm.snapshot();
        const target = (snap.cars || []).find(c => c.teamId === 'ferrari') || (snap.cars || [])[0];
        if (target) fm.api.focus(target.driverId);
      });
      await page.waitForTimeout(1800);

      const watchPlan = [
        { tag: 'TV1', cam: 'tv', advanceMs: 14000 },
        { tag: 'TV2', cam: 'tv', advanceMs: 22000 },
        { tag: 'TV3', cam: 'tv', advanceMs: 22000 },
        { tag: 'TV4', cam: 'tv', advanceMs: 22000 },
        { tag: 'HELI1', cam: 'heli', advanceMs: 18000 },
        { tag: 'HELI2', cam: 'heli', advanceMs: 24000 },
      ];

      let elapsedSimS = 0;
      for (let j = 0; j < watchPlan.length; j++) {
        const step = watchPlan[j];
        elapsedSimS += Math.round(step.advanceMs / 1000);
        const tel = await page.evaluate(async ({ cam, advMs }) => {
          const fm = window.__fm;
          fm.manual = false;
          window.__skipRender = false;
          const chunks = Math.max(1, Math.ceil(advMs / 4000));
          const dt = advMs / chunks;
          for (let c = 0; c < chunks; c++) window.advanceTime(dt);
          fm.api.camera(cam);
          window.advanceTime(250);

          // Settle 10 real rAF frames, then measure 8 real rAF frame intervals
          const dts = [];
          await new Promise(res => {
            let n = 0;
            let prev = performance.now();
            const tick = (now) => {
              const d = now - prev;
              prev = now;
              n++;
              if (n > 10 && d > 0 && d < 500) dts.push(d);
              if (n >= 18) res();
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });

          dts.sort((a, b) => a - b);
          const medDt = dts.length ? dts[Math.floor(dts.length / 2)] : 16.67;
          const fps = Math.min(144, 1000 / Math.max(1, medDt));
          const st = fm.view.stats ? fm.view.stats() : {};
          const progCount = st.programs || (fm.view.renderer && fm.view.renderer.info && fm.view.renderer.info.programs ? fm.view.renderer.info.programs.length : 0);
          const shot = fm.view.shot || {};
          const snap = fm.snapshot();
          const focusCar = (snap.cars || []).find(c => c.driverId === shot.subject) || (snap.cars || [])[0];
          const sPos = focusCar && focusCar.s != null ? Math.round(focusCar.s) : null;
          return {
            cam: fm.view.camera || cam,
            shotLabel: shot.label || cam.toUpperCase(),
            s: sPos,
            fps: +fps.toFixed(1),
            frameMs: +medDt.toFixed(2),
            calls: st.calls || 0,
            programs: progCount,
            triangles: st.triangles || 0,
          };
        }, { cam: step.cam, advMs: step.advanceMs });

        const imgFile = path.join(tmpDir, `${step.tag.toLowerCase()}.jpg`);
        await page.screenshot({ path: imgFile, type: 'jpeg', quality: 94 });
        shots.push({
          kind: step.cam === 'heli' ? 'heli' : 'tv',
          index: j + 1,
          label: `${step.tag} T+${elapsedSimS}s ${tel.shotLabel}${tel.s != null ? ` (${tel.s}m)` : ''}`,
          file: imgFile,
          ...tel,
        });
      }
      await page.close();
    }

    // -----------------------------------------------------------------------
    // 3. Summarize metrics & compose < 1.5 MB JPEG contact sheet
    // -----------------------------------------------------------------------
    const dShots = shots.filter(s => s.kind === 'drive');
    const wShots = shots.filter(s => s.kind !== 'drive');
    const avg = (arr, fn) => arr.length ? arr.reduce((a, x) => a + fn(x), 0) / arr.length : 0;
    const min = (arr, fn) => arr.length ? Math.min(...arr.map(fn)) : 0;
    const max = (arr, fn) => arr.length ? Math.max(...arr.map(fn)) : 0;

    const summary = {
      driveAvgFps: +avg(dShots, s => s.fps).toFixed(1),
      driveMinFps: +min(dShots, s => s.fps).toFixed(1),
      driveAvgCalls: Math.round(avg(dShots, s => s.calls)),
      driveMaxCalls: max(dShots, s => s.calls),
      drivePrograms: max(dShots, s => s.programs),
      driveMaxTris: max(dShots, s => s.triangles),
      watchAvgFps: +avg(wShots, s => s.fps).toFixed(1),
      watchMinFps: +min(wShots, s => s.fps).toFixed(1),
      watchAvgCalls: Math.round(avg(wShots, s => s.calls)),
      watchMaxCalls: max(wShots, s => s.calls),
      watchPrograms: max(wShots, s => s.programs),
      watchMaxTris: max(wShots, s => s.triangles),
    };

    const meta = {
      circuitId,
      circuitName,
      tag: TAG,
      trackLength: Math.round(trackLength),
      capturedAt: new Date().toISOString().slice(0, 19) + 'Z',
      driveBootMs,
      watchBootMs,
      driveErrors,
      watchErrors,
      summary,
      shots,
    };

    const tmpMetaPath = path.join(tmpDir, 'meta.json');
    fs.writeFileSync(tmpMetaPath, JSON.stringify(meta, null, 2));

    const outJpg = path.join(OUT_DIR, `${circuitId}.jpg`);
    const outJson = path.join(OUT_DIR, `${circuitId}.json`);
    const pyOut = execFileSync('python3', ['-c', PY_SHEET, tmpMetaPath, outJpg], { encoding: 'utf8' }).trim();
    const sheetInfo = JSON.parse(pyOut);

    // Strip temp PNG paths before saving final JSON
    const cleanMeta = {
      ...meta,
      sheetBytes: sheetInfo.bytes,
      sheetQuality: sheetInfo.quality,
      shots: shots.map(({ file, ...rest }) => rest),
    };
    fs.writeFileSync(outJson, JSON.stringify(cleanMeta, null, 2));
    console.log(
      `[OK] ${circuitId.padEnd(14)} | drive ${summary.driveAvgFps}fps (min ${summary.driveMinFps}) ${summary.driveAvgCalls}dc | watch ${summary.watchAvgFps}fps (min ${summary.watchMinFps}) ${summary.watchAvgCalls}dc | sheet ${(sheetInfo.bytes / 1024).toFixed(0)}KB q${sheetInfo.quality} | errs ${driveErrors.length}/${watchErrors.length}`,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

try {
  for (const cid of CIRCUITS) {
    await auditCircuit(cid);
  }
} finally {
  await browser.close();
  server.close();
}
