#!/usr/bin/env python3
"""Build assets/audio/pack-drive.js and pack-menu.js from the CC0 recordings in assets-src/audio/raw/.

Every sound in these packs is a cut of a real recording released under CC0 (see assets/audio/CREDITS.md and
assets-src/audio/sources.json). Nothing is synthesised: the script only trims, filters, levels, loops and encodes.
The music entries and the recordings that were already real (wheel guns, carbon crunches, crowd reactions) are
carried over from the existing packs byte for byte.

  python3 tools/audio-pack-build.py            # rebuild both packs in place
  python3 tools/audio-pack-build.py --check    # build to a temp dir and print the table only

Needs ffmpeg (libmp3lame), numpy and scipy. Pack format: see the loader in js/audio.js.
"""
import base64, json, os, re, subprocess, sys, tempfile
import numpy as np
from scipy import signal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'assets-src', 'audio', 'raw')
OUT = os.path.join(ROOT, 'assets', 'audio')
SR, PAD = 44100, 3072

# One engine speed in the game is this many times the speed of the recorded engine. The recorded engine is a
# four-cylinder that tops out near 6,200 rpm under load; 1.7 puts that loop at 12,500 rpm in the game.
PITCH_TOP, GAME_TOP = 1.7, 12500.0


def load(name, sr=SR):
    path = os.path.join(RAW, name)
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', str(sr), '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def seg(x, a, b):
    return x[int(a * SR):int(b * SR)].copy()


def filt(x, kind, fc, order=2):
    sos = signal.butter(order, fc, kind, fs=SR, output='sos')
    return signal.sosfiltfilt(sos, x)


def fade(x, a=0.003, b=0.03):
    x = x.copy(); na, nb = min(len(x) // 2, int(a * SR)), min(len(x) // 2, int(b * SR))
    if na: x[:na] *= np.linspace(0, 1, na) ** 2
    if nb: x[-nb:] *= np.linspace(1, 0, nb) ** 2
    return x


def rms(x):
    a = np.abs(x); pk = a.max() + 1e-12; act = x[a > pk * 0.02]
    return float(np.sqrt(np.mean(act ** 2))) if len(act) else 0.0


def level(x, target_rms=None, peak=0.85, ceiling=0.93):
    """Peak-normalise; if an RMS target is given, reach it and round off whatever would pass the ceiling."""
    x = x - np.mean(x)
    x = x * (peak / (np.abs(x).max() + 1e-12))
    if target_rms:
        x = x * (target_rms / (rms(x) + 1e-12))
        knee = 0.7 * ceiling
        over = np.abs(x) > knee
        if over.any():
            x[over] = np.sign(x[over]) * (knee + (ceiling - knee) * np.tanh((np.abs(x[over]) - knee) / (ceiling - knee)))
    return x


def flatten(x, win=0.25):
    """Remove the slow level change of a pass-by so a cut of it can loop."""
    n = max(1, int(win * SR)); env = np.sqrt(signal.fftconvolve(x ** 2, np.ones(n) / n, mode='same')) + 1e-6
    return x / (env / np.median(env))


def loop_noise(x, xf=0.25):
    """Seamless loop of a noise-like texture: equal-power crossfade of the tail into the head."""
    X = int(xf * SR); N = len(x) - X; a = np.sin(np.linspace(0, np.pi / 2, X))
    out = x[:N].copy(); out[:X] = x[:X] * a + x[N:N + X] * np.sqrt(1 - a ** 2)
    return out


def loop_periodic(x, xf=0.04, search=0.12):
    """Seamless loop of a steady engine note: end the loop where the wave lines up with its start."""
    X, W = int(xf * SR), 4096; best, bn = -2, None
    lo = len(x) - X - int(search * SR)
    head = x[:W] - x[:W].mean(); hn = np.linalg.norm(head) + 1e-12
    for n in range(max(W, lo), len(x) - max(X, W)):
        t = x[n:n + W] - x[n:n + W].mean(); c = float(head @ t) / (hn * (np.linalg.norm(t) + 1e-12))
        if c > best: best, bn = c, n
    # the less the two ends agree, the closer the crossfade goes to equal power, so the level holds across the seam
    pw = 0.5 + 0.5 * max(0.0, best); a = np.linspace(0, 1, X)
    out = x[:bn].copy(); out[:X] = x[:X] * a ** pw + x[bn:bn + X] * (1 - a) ** pw
    return out, best


def events(x, thr=0.12, gap=0.12):
    w = int(0.01 * SR); n = len(x) // w
    e = np.sqrt(np.mean(x[:n * w].reshape(n, w) ** 2, axis=1)); e /= e.max() + 1e-9
    on = e > thr; ev = []; i = 0; g = int(gap / 0.01)
    while i < n:
        if on[i]:
            j = i
            while j < n and (on[j] or on[j:j + g].any()): j += 1
            ev.append((i * 0.01, j * 0.01)); i = j
        else: i += 1
    return ev


def mp3(x, kbps):
    with tempfile.NamedTemporaryFile(suffix='.mp3') as f:
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-',
                        '-c:a', 'libmp3lame', '-b:a', f'{kbps}k', '-ar', str(SR), f.name],
                       input=x.astype(np.float32).tobytes(), check=True)
        return open(f.name, 'rb').read()


class Pack:
    def __init__(self): self.items, self.meta, self.rows = {}, {}, []

    def shot(self, key, x, kbps=96, target_rms=None, src=''):
        a = np.abs(x); on = np.where(a > a.max() * 0.012)[0]                      # drop silence around the sound
        x = x[max(0, on[0] - 64):min(len(x), on[-1] + int(0.03 * SR))]
        x = level(fade(x), target_rms)
        self.items[key] = mp3(np.concatenate([x, np.zeros(1200)]), kbps); self.meta[key] = {}
        self.rows.append((key, 'shot', len(x) / SR, rms(x), np.abs(x).max(), len(self.items[key]), src))

    def loop(self, key, x, kbps=96, target_rms=None, extra=None, src=''):
        x = level(x, target_rms)
        body = np.concatenate([x[-PAD:], x, x[:PAD]])
        self.items[key] = mp3(body, kbps); self.meta[key] = dict({'loop': 1, 'pad': PAD, 'len': len(x)}, **(extra or {}))
        self.rows.append((key, 'loop', len(x) / SR, rms(x), np.abs(x).max(), len(self.items[key]), src))

    def carry(self, key, old, src='carried over'):
        self.items[key] = base64.b64decode(old[key]); self.meta[key] = old['_meta']['items'].get(key, {})
        self.rows.append((key, 'kept', 0, 0, 0, len(self.items[key]), src))

    def write(self, path, name, top=None):
        meta = dict({'sr': SR, 'items': self.meta}, **(top or {}))
        lines = [f"// F1 26 audio pack '{name}': base64 MP3 (see CREDITS.md in this folder). Generated by tools/audio-pack-build.py, do not edit.",
                 'export default {', '  _meta: ' + json.dumps(meta, separators=(',', ':')) + ',']
        for k in sorted(self.items): lines.append(f"  {k}: '{base64.b64encode(self.items[k]).decode()}',")
        lines.append('};'); open(path, 'w').write('\n'.join(lines) + '\n')


def read_pack(path):
    """Read an existing pack module without a JS engine: keys are simple identifiers, values quoted base64."""
    t = open(path).read(); d = {}
    d['_meta'] = json.loads(re.search(r'_meta:\s*(\{.*\}),\s*\n', t).group(1))
    for m in re.finditer(r"^\s*([A-Za-z0-9_]+):\s*'([A-Za-z0-9+/=]+)',?\s*$", t, re.M): d[m.group(1)] = m.group(2)
    return d


def engine_mix(d6, bay, far=None):
    """Onboard balance of the three microphones of one take: exhaust, engine bay and a little of the far one."""
    n = min(len(d6), len(bay), len(far) if far is not None else 1 << 60)
    x = 0.62 * d6[:n] / (rms(d6) + 1e-12) + 0.46 * bay[:n] / (rms(bay) + 1e-12)
    if far is not None: x += 0.18 * far[:n] / (rms(far) + 1e-12)
    return filt(filt(x, 'highpass', 32), 'lowpass', 10000, 4)


def firing_hz(x, lo, hi):
    """Firing frequency of a steady four-cylinder note: strongest comb of harmonics between lo and hi."""
    n = 1 << 16; S = np.abs(np.fft.rfft(x[:n] * np.hanning(min(n, len(x))), n)); f = np.fft.rfftfreq(n, 1 / SR)
    best, bf = -1, lo
    for c in np.arange(lo, hi, 0.05):
        s = sum(S[int(round(c * h / f[1]))] / h ** 0.5 for h in range(1, 9))
        if s > best: best, bf = s, c
    return bf


def build_drive(old):
    p = Pack(); scale = None; eng = {'on': [], 'off': []}
    # ---- power unit: steady dyno loops of one engine, full load and no load, three microphones each
    takes = [('eon_0', 'on', '19_2500', 60, 110), ('eon_1', 'on', '20_6500', 170, 250),
             ('eoff_0', 'off', '21_2500', 60, 110), ('eoff_1', 'off', '21_6500', 170, 250)]
    info = {}
    for key, kind, take, lo, hi in takes:
        d6, bay, far = (load(f'dyno190e_{take}_{m}.ogg') for m in ('D6', '4062', 'Distant'))
        x = engine_mix(d6, bay, far); f0 = firing_hz(x, lo, hi); info[key] = (x, f0, far)
    top = info['eon_1'][1] * 30          # rpm of the recorded engine in the top full-load loop
    scale = top * PITCH_TOP / GAME_TOP   # recorded rpm = game rpm * scale
    for key, kind, take, lo, hi in takes:
        x, f0, far = info[key]; lp, corr = loop_periodic(x)
        rpm = round(f0 * 30 / scale, 1)
        p.loop(key, lp, 112, 0.30 if kind == 'on' else 0.27, {'rpm': rpm}, f'{take} mix, {f0 * 30:.0f} rpm recorded, seam corr {corr:.3f}')
        eng[kind].append({'key': key, 'rpm': rpm})
    # other cars: the far microphone of the same full-load takes
    for key, take, src_key in (('opp_lo', '19_2500', 'eon_0'), ('opp_hi', '20_6500', 'eon_1')):
        far = filt(filt(info[src_key][2], 'highpass', 40), 'lowpass', 10000, 4); lp, corr = loop_periodic(far)
        rpm = next(a['rpm'] for a in eng['on'] if a['key'] == src_key)
        p.loop(key, lp, 96, 0.26, {'rpm': rpm}, f'{take} far microphone, seam corr {corr:.3f}')
    eng['traffic'] = ['eon_0', 'eon_1']
    eng['opp'] = [{'key': 'opp_lo', 'rpm': eng['on'][0]['rpm']}, {'key': 'opp_hi', 'rpm': eng['on'][1]['rpm']}]

    # ---- gearbox
    g = load('gear_shift_lever.ogg')
    for key, t in (('shift_up_a', 3.03), ('shift_up_b', 12.12), ('shift_dn_a', 13.63), ('shift_dn_b', 15.60)):
        p.shot(key, filt(seg(g, t - 0.006, t + 0.15), 'highpass', 120), 96, 0.16, 'gear lever clunk')

    # ---- tyres
    sq = load('tire_squeal_circle.ogg'); p.loop('squeal', loop_noise(filt(seg(sq, 5.0, 10.4), 'highpass', 480, 4), 0.4), 112, 0.30, src='car circling the microphone')
    sc = load('tire_squeals_assorted.ogg'); p.loop('scrub', loop_noise(filt(flatten(seg(sc, 7.15, 10.45)), 'highpass', 220, 4), 0.3), 112, 0.19, src='long low squeal')

    # ---- surfaces
    rs = load('rumble_strip_pass.ogg'); p.loop('kerb', loop_noise(filt(flatten(seg(rs, 8.25, 10.75), 0.4), 'highpass', 45), 0.3), 96, 0.26, src='car on rumble strips')
    th = load('tire_thump.ogg')
    p.shot('kerb_hit', seg(th, 0.17, 0.50), 96, 0.19, 'tyre thump 1')
    for key, a, b in (('thud_a', 0.17, 0.62), ('thud_b', 2.12, 2.50), ('thud_c', 4.36, 4.92)): p.shot(key, seg(th, a, b), 96, 0.2, 'tyre thump')
    cb = load('car_cobblestone.ogg'); p.loop('grass', loop_noise(filt(seg(cb, 5.0, 11.4), 'lowpass', 1400, 4), 0.4), 80, 0.18, src='car rolling on cobblestone')
    gv = load('tires_gravel.ogg'); p.loop('gravel', loop_noise(filt(seg(gv, 2.0, 8.4), 'highpass', 60), 0.4), 112, 0.085, src='tyres on a gravel path')
    ms = load('scraping_metal.ogg')
    p.shot('bottom', filt(seg(ms, 7.50, 7.86), 'highpass', 300), 112, 0.15, 'metal scrape burst')
    for key, a, b in (('scrape_hit_a', 0.43, 0.97), ('scrape_hit_b', 9.12, 9.79), ('scrape_hit_c', 16.95, 17.49)): p.shot(key, filt(seg(ms, a, b), 'highpass', 200), 112, 0.15, 'metal scrape burst')
    ch = load('chair_scrape_concrete.ogg'); p.loop('scrape', loop_noise(filt(seg(ch, 3.0, 8.4), 'highpass', 150), 0.4), 112, 0.2, src='chair dragged over concrete')

    # ---- air
    wd = load('car_strong_wind.ogg'); p.loop('wind', loop_noise(filt(seg(wd, 30.0, 38.5), 'highpass', 110), 0.5), 96, 0.2, src='wind through a car window at speed')
    rd = load('car_highway_interior.ogg'); p.loop('road', loop_noise(filt(seg(rd, 60.0, 66.5), 'lowpass', 1800, 4), 0.5), 80, 0.2, src='car on a highway, interior')

    # ---- weather
    rn = load('heavy_rain.ogg'); p.loop('rain', loop_noise(filt(seg(rn, 10.0, 18.6), 'highpass', 180), 0.6), 128, 0.2, src='heavy rain outside a window')
    wr = load('wet_road_pass.ogg'); p.loop('spray', loop_noise(filt(flatten(seg(wr, 1.3, 4.0), 0.5), 'highpass', 300), 0.5), 112, 0.2, src='car passing on a wet road')
    for key, name, a, b in (('thunder_a', 'thunder_clap_ky.ogg', 13.3, 23.5), ('thunder_b', 'thunder_clap.ogg', 0.3, 9.6), ('thunder_c', 'thunder_distant.ogg', 0.2, 8.4)):
        t = seg(load(name), a, b); t = fade(t, 0.004, 3.0); p.shot(key, filt(t, 'highpass', 25), 72, None, name)
    sp = load('water_splashes.ogg')
    for key, a, b in (('splash_a', 1.74, 2.22), ('splash_b', 7.21, 7.72), ('splash_c', 12.01, 12.62)): p.shot(key, seg(sp, a, b), 112, 0.15, 'splash')

    # ---- impacts, pit lane
    cr = load('crash_metal.ogg')
    p.shot('thump_a', seg(cr, 0.40, 1.25), 112, 0.2, 'crash metal, first hit'); p.shot('thump_b', seg(cr, 2.06, 2.62), 112, 0.2, 'crash metal, second hit')
    p.shot('air', seg(load('air_release.ogg'), 0.30, 1.55), 112, 0.2, 'air pressure release')
    for k in ('wheelgun_a', 'wheelgun_b', 'crunch_a', 'crunch_b', 'crowd_big_a', 'crowd_big_b', 'crowd_small_a', 'crowd_small_b'): p.carry(k, old)
    cw = load('stadium_crowd.ogg'); p.loop('crowd_bed', loop_noise(seg(cw, 4.05, 8.1), 0.5), 96, 0.14, src='stadium crowd, section without the whistle')

    # ---- cues: start lights, aero flaps, messages
    bp = load('timer_beep.ogg'); bp = seg(bp, 0.03, 0.125)
    lo = signal.resample_poly(np.tile(bp, 6), 5, 2)          # 2.5 times lower and longer
    p.shot('light', fade(lo[:int(0.20 * SR)], 0.004, 0.05), 96, 0.45, 'timer beep, lowered')
    hi = signal.resample_poly(np.tile(bp, 6), 5, 3)
    p.shot('lights_out', fade(hi[:int(0.34 * SR)], 0.004, 0.12), 96, 0.33, 'timer beep, lowered less')
    sv = load('servo_motor.ogg'); sv = filt(sv, 'highpass', 500)
    p.shot('aero_open', fade(seg(sv, 0.17, 0.52), 0.004, 0.08), 112, 0.2, 'servo sweep 1'); p.shot('aero_close', fade(seg(sv, 4.66, 5.02), 0.004, 0.08), 112, 0.2, 'servo sweep 4')
    ui = lambda n: load(os.path.join('kenney_interface', n + '.ogg'))
    for key, n, r in (('fastest_lap', 'confirmation_002', 0.19), ('chequered', 'confirmation_004', 0.19), ('penalty', 'error_006', 0.2),
                      ('radio', 'select_005', 0.3), ('overtake_on', 'maximize_002', 0.3), ('pit_limiter', 'toggle_001', 0.3),
                      ('radio_req', 'question_003', 0.3), ('radio_no', 'back_002', 0.25), ('radio_ok', 'confirmation_003', 0.2)):
        p.shot(key, ui(n), 112, r, f'Kenney interface {n}')
    return p, {'engine': eng}


def build_menu(old):
    p = Pack(); p.carry('mus_menu', old, 'music, carried over')
    p.shot('ui_click', load(os.path.join('kenney_ui51', 'switch10.wav')), 128, 0.22, 'Kenney UI set switch10')
    p.shot('ui_move', load(os.path.join('kenney_ui51', 'rollover2.wav')), 128, 0.2, 'Kenney UI set rollover2')
    p.shot('ui_confirm', load(os.path.join('kenney_interface', 'confirmation_001.ogg')), 128, 0.24, 'Kenney interface confirmation_001')
    return p, {}


def main():
    check = '--check' in sys.argv
    out = tempfile.mkdtemp() if check else OUT
    total = 0
    for name, fn in (('drive', build_drive), ('menu', build_menu)):
        old = read_pack(os.path.join(OUT, f'pack-{name}.js')); p, top = fn(old)
        path = os.path.join(out, f'pack-{name}.js'); p.write(path, name, top)
        print(f'== pack-{name}.js  {os.path.getsize(path) / 1024:.0f} kB' + (f"  engine {json.dumps(top['engine'])}" if top else ''))
        for key, kind, dur, r, pk, size, src in sorted(p.rows):
            print(f'  {key:14} {kind:4} {dur:6.2f}s rms {r:.3f} peak {pk:.2f} {size / 1024:6.1f} kB  {src}')
        total += os.path.getsize(path)
    print(f'total {total / 1024:.0f} kB')


if __name__ == '__main__':
    main()
