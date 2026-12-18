#!/usr/bin/env python3
"""Offline 52.000 s soundtrack renderer for the F1 Manager 26 demo video.

Assembles a stereo 48 kHz WAV directly from the game's own sound packs
(assets/audio/pack-menu.js, pack-drive.js, pack-results.js) using the same
rpm-band equal-power crossfade, playback-rate, load/spool/whine, opponent
Doppler/distance, environment, and broadcast mix architecture as js/audio.js,
plus a filtered-noise rain/spray bed (no rain recording ships in the packs).

All cues, speed/gear/RPM curves, camera changes, lights-out timing, and impact
events are authored directly against extracted frames of demo_cut_silent.mp4.
"""

from __future__ import annotations

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import json
import math
from pathlib import Path
import re
import subprocess
import sys

import numpy as np
from scipy import signal
from scipy.io import wavfile

ROOT = Path(__file__).resolve().parent.parent
PACK_DIR = ROOT / "assets" / "audio"
DEFAULT_OUT = ROOT / "out" / "qa" / "demo" / "cut" / "demo_audio.wav"

SR_SRC = 44100
SR = 48000
DURATION_S = 52.000
N_SAMPLES = int(round(DURATION_S * SR))  # 2,496,000 exact stereo frames

RPM_IDLE = 4000.0
RPM_SPAN = 8500.0

# Mirror of LEVEL constants in js/audio.js
LEVEL = {
    "engineOn": 0.60,
    "engineOff": 0.50,
    "whineK": 0.04,
    "whineG": 0.026,
    "turbo": 0.05,
    "shift": 0.50,
    "pop": 0.16,
    "flutter": 0.22,
    "sputter": 0.20,
    "traffic": 0.80,
    "wind": 0.32,
    "scrub": 0.21,
    "squeal": 0.11,
    "kerb": 0.42,
    "grass": 0.36,
    "gravel": 0.70,
    "bottom": 0.25,
    "light": 0.28,
    "lights_out": 0.30,
    "pit_limiter": 0.26,
    "wheelgun": 0.36,
    "radio": 0.24,
    "overtake_on": 0.26,
    "aero_open": 0.20,
    "aero_close": 0.20,
    "chequered": 0.34,
    "fastest_lap": 0.30,
    "penalty": 0.30,
    "kerb_hit": 0.40,
    "thump": 0.60,
    "crunch": 0.42,
    "ui_click": 0.22,
    "ui_move": 0.16,
    "ui_confirm": 0.24,
    "crowd": 0.50,
    "mus_menu": 0.50,
    "mus_results": 0.46,
    "mus_podium": 0.50,
}

# ---------------------------------------------------------------------------
# Pack loading (exact cutLoop & trimShot from js/audio.js)
# ---------------------------------------------------------------------------

def _decode_mp3(b64: str, stereo: bool) -> np.ndarray:
    raw = base64.b64decode(b64)
    ch = 2 if stereo else 1
    p = subprocess.run(
        [
            "ffmpeg", "-v", "error", "-f", "mp3", "-i", "pipe:0",
            "-f", "f32le", "-acodec", "pcm_f32le", "-ar", str(SR_SRC),
            "-ac", str(ch), "pipe:1",
        ],
        input=raw,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    )
    arr = np.frombuffer(p.stdout, dtype=np.float32)
    return arr.reshape(-1, 2).copy() if stereo else arr.copy()


def _cut_loop(buf: np.ndarray, meta: dict) -> np.ndarray:
    """Exact port of cutLoop() in js/audio.js:151-162."""
    loop_len = int(meta["len"])
    pad = int(meta["pad"])
    xf = min(384, pad - 8)
    n_in = buf.shape[0]
    if n_in < loop_len + xf + 8:
        return buf
    start = min(pad, max(xf, n_in - loop_len - 8))
    out = buf[start:start + loop_len].copy()
    a = (np.arange(xf, dtype=np.float32) + 1.0) / float(xf + 1)
    if out.ndim == 2:
        a = a[:, None]
    k0 = loop_len - xf
    out[k0:loop_len] = (
        buf[start + k0:start + loop_len] * (1.0 - a)
        + buf[start + k0 - loop_len:start] * a
    )
    return out


def _trim_shot(buf: np.ndarray) -> np.ndarray:
    """Exact port of trimShot() in js/audio.js:164-173."""
    d = buf[:, 0] if buf.ndim == 2 else buf
    lim = min(len(d), 4000)
    nz = np.flatnonzero(np.abs(d[:lim]) >= 0.0015)
    i = int(nz[0]) if len(nz) else lim
    i = max(0, i - 24)
    if i < 64:
        return buf
    return buf[i:].copy()


def load_packs() -> tuple[dict[str, np.ndarray], dict]:
    """Read pack-menu.js, pack-drive.js, pack-results.js and decode all buffers."""
    raw_items: list[tuple[str, str, dict, bool]] = []
    engine_meta = None
    for pname in ("menu", "drive", "results"):
        txt = (PACK_DIR / f"pack-{pname}.js").read_text("utf-8")
        m = re.search(r"_meta:\s*(\{.*?\}),\n", txt, re.S)
        if not m:
            raise RuntimeError(f"Could not parse _meta in pack-{pname}.js")
        meta = json.loads(m.group(1))
        if "engine" in meta:
            engine_meta = meta["engine"]
        item_meta = meta.get("items", {})
        for km in re.finditer(r"^\s*([a-zA-Z0-9_]+)\s*:\s*'([A-Za-z0-9+/=]+)'", txt, re.M):
            key = km.group(1)
            b64 = km.group(2)
            stereo = key.startswith("mus_")
            raw_items.append((key, b64, item_meta.get(key, {}), stereo))

    def _work(entry):
        key, b64, im, stereo = entry
        buf = _decode_mp3(b64, stereo=stereo)
        buf = _cut_loop(buf, im) if im.get("loop") else _trim_shot(buf)
        return key, buf

    buffers: dict[str, np.ndarray] = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        for key, buf in pool.map(_work, raw_items):
            buffers[key] = buf
    return buffers, engine_meta


# ---------------------------------------------------------------------------
# DSP helpers (biquads, smoothing, variable-rate loop, panning, shots)
# ---------------------------------------------------------------------------

def biquad_lp(fc: float, q: float = 0.5, sr: float = SR) -> tuple[np.ndarray, np.ndarray]:
    fc = max(20.0, min(0.45 * sr, fc))
    w0 = 2.0 * math.pi * fc / sr
    cw = math.cos(w0)
    alpha = math.sin(w0) / (2.0 * max(q, 1e-3))
    b = np.array([(1.0 - cw) * 0.5, 1.0 - cw, (1.0 - cw) * 0.5], dtype=np.float64)
    a = np.array([1.0 + alpha, -2.0 * cw, 1.0 - alpha], dtype=np.float64)
    return b / a[0], a / a[0]


def biquad_hp(fc: float, q: float = 0.5, sr: float = SR) -> tuple[np.ndarray, np.ndarray]:
    fc = max(15.0, min(0.45 * sr, fc))
    w0 = 2.0 * math.pi * fc / sr
    cw = math.cos(w0)
    alpha = math.sin(w0) / (2.0 * max(q, 1e-3))
    b = np.array([(1.0 + cw) * 0.5, -(1.0 + cw), (1.0 + cw) * 0.5], dtype=np.float64)
    a = np.array([1.0 + alpha, -2.0 * cw, 1.0 - alpha], dtype=np.float64)
    return b / a[0], a / a[0]


def biquad_bp(fc: float, q: float = 0.5, sr: float = SR) -> tuple[np.ndarray, np.ndarray]:
    fc = max(20.0, min(0.45 * sr, fc))
    w0 = 2.0 * math.pi * fc / sr
    cw = math.cos(w0)
    alpha = math.sin(w0) / (2.0 * max(q, 1e-3))
    b = np.array([alpha, 0.0, -alpha], dtype=np.float64)
    a = np.array([1.0 + alpha, -2.0 * cw, 1.0 - alpha], dtype=np.float64)
    return b / a[0], a / a[0]


def biquad_peak(fc: float, q: float, gain_db: float, sr: float = SR) -> tuple[np.ndarray, np.ndarray]:
    w0 = 2.0 * math.pi * fc / sr
    cw = math.cos(w0)
    A = 10.0 ** (gain_db / 40.0)
    alpha = math.sin(w0) / (2.0 * max(q, 1e-3))
    b = np.array([1.0 + alpha * A, -2.0 * cw, 1.0 - alpha * A], dtype=np.float64)
    a = np.array([1.0 + alpha / A, -2.0 * cw, 1.0 - alpha / A], dtype=np.float64)
    return b / a[0], a / a[0]


def biquad_hs(fc: float, q: float, gain_db: float, sr: float = SR) -> tuple[np.ndarray, np.ndarray]:
    w0 = 2.0 * math.pi * fc / sr
    cw = math.cos(w0)
    sw = math.sin(w0)
    A = 10.0 ** (gain_db / 40.0)
    alpha = sw / (2.0 * max(q, 1e-3))
    sq = 2.0 * math.sqrt(A) * alpha
    b0 = A * ((A + 1) + (A - 1) * cw + sq)
    b1 = -2 * A * ((A - 1) + (A + 1) * cw)
    b2 = A * ((A + 1) + (A - 1) * cw - sq)
    a0 = (A + 1) - (A - 1) * cw + sq
    a1 = 2 * ((A - 1) - (A + 1) * cw)
    a2 = (A + 1) - (A - 1) * cw - sq
    return np.array([b0, b1, b2], dtype=np.float64) / a0, np.array([a0, a1, a2], dtype=np.float64) / a0


def apply_biquad(x: np.ndarray, b: np.ndarray, a: np.ndarray) -> np.ndarray:
    return signal.lfilter(b, a, x, axis=0).astype(np.float32)


def smooth_1pole(x: np.ndarray, tc_s: float, sr: float = SR) -> np.ndarray:
    if tc_s <= 0.0:
        return x.astype(np.float32, copy=True)
    alpha = 1.0 - math.exp(-1.0 / (tc_s * sr))
    y = signal.lfilter([alpha], [1.0, -(1.0 - alpha)], x.astype(np.float64), zi=[float(x[0]) * (1.0 - alpha)])[0]
    return y.astype(np.float32)


def smooth_ar(x: np.ndarray, tc_up: float, tc_dn: float, sr: float = SR) -> np.ndarray:
    """Asymmetric 1-pole smoother evaluated at 200 Hz control rate then linearly upsampled."""
    ctrl_sr = 200
    step = sr // ctrl_sr  # 240
    xc = x[::step].astype(np.float64)
    au = 1.0 - math.exp(-1.0 / (tc_up * ctrl_sr))
    ad = 1.0 - math.exp(-1.0 / (tc_dn * ctrl_sr))
    yc = np.empty_like(xc)
    cur = float(xc[0])
    for i in range(len(xc)):
        v = float(xc[i])
        cur += (v - cur) * (au if v > cur else ad)
        yc[i] = cur
    t_ctrl = np.arange(len(yc), dtype=np.float64) * step
    t_full = np.arange(len(x), dtype=np.float64)
    return np.interp(t_full, t_ctrl, yc).astype(np.float32)


def curve_from_points(points: list[tuple[float, float]], n: int = N_SAMPLES, sr: float = SR, smooth_tc: float = 0.0) -> np.ndarray:
    """Linearly interpolate (time_s, value) keyframes to sample array."""
    pts = sorted(points, key=lambda p: p[0])
    ts = np.array([p[0] * sr for p in pts], dtype=np.float64)
    vs = np.array([p[1] for p in pts], dtype=np.float64)
    y = np.interp(np.arange(n, dtype=np.float64), ts, vs).astype(np.float32)
    return smooth_1pole(y, smooth_tc, sr) if smooth_tc > 0 else y


def raised_cos_env(t_arr: np.ndarray, t0: float, t1: float, fade_in: float = 0.05, fade_out: float = 0.05) -> np.ndarray:
    env = np.zeros_like(t_arr, dtype=np.float32)
    m = (t_arr >= t0) & (t_arr <= t1)
    env[m] = 1.0
    if fade_in > 0:
        mi = (t_arr >= t0) & (t_arr < t0 + fade_in)
        u = (t_arr[mi] - t0) / fade_in
        env[mi] = 0.5 - 0.5 * np.cos(np.pi * np.clip(u, 0.0, 1.0))
    if fade_out > 0:
        mo = (t_arr > t1 - fade_out) & (t_arr <= t1)
        u = (t1 - t_arr[mo]) / fade_out
        env[mo] = np.minimum(env[mo], 0.5 - 0.5 * np.cos(np.pi * np.clip(u, 0.0, 1.0)))
    return env


def pan_gains(pan: np.ndarray | float) -> tuple[np.ndarray | float, np.ndarray | float]:
    """Equal-power stereo panning matching Web Audio StereoPannerNode."""
    x = (np.clip(pan, -1.0, 1.0) + 1.0) * (0.25 * math.pi)
    return np.cos(x), np.sin(x)


def render_loop_var(buf_mono: np.ndarray, rate_curve: np.ndarray, active_mask: np.ndarray | None = None, phase0: float = 0.0) -> np.ndarray:
    """Variable-rate seamless loop playback with 4-point Catmull-Rom interpolation."""
    L = len(buf_mono)
    out = np.zeros(len(rate_curve), dtype=np.float32)
    if active_mask is not None:
        idx_nz = np.flatnonzero(active_mask)
        if len(idx_nz) == 0:
            return out
        s0, s1 = int(idx_nz[0]), int(idx_nz[-1]) + 1
    else:
        s0, s1 = 0, len(rate_curve)

    rates = rate_curve[s0:s1].astype(np.float64) * (SR_SRC / SR)
    ph = (phase0 + np.cumsum(rates)) % L
    i0 = np.floor(ph).astype(np.int64)
    f = (ph - i0).astype(np.float32)
    im1 = (i0 - 1) % L
    i1 = (i0 + 1) % L
    i2 = (i0 + 2) % L
    p0 = buf_mono[im1]
    p1 = buf_mono[i0]
    p2 = buf_mono[i1]
    p3 = buf_mono[i2]
    f2 = f * f
    f3 = f2 * f
    val = 0.5 * (
        (2.0 * p1)
        + (-p0 + p2) * f
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * f2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * f3
    )
    out[s0:s1] = val.astype(np.float32)
    return out


def resample_44k_to_48k(buf: np.ndarray) -> np.ndarray:
    return signal.resample_poly(buf, 160, 147, axis=0).astype(np.float32)


def loop_stereo_bed(buf_48k: np.ndarray, n_samples: int, start_s: float = 0.0, xf_ms: float = 35.0) -> np.ndarray:
    """Seamlessly tile a stereo loop (mus_menu / mus_results) to arbitrary length with click-free overlap crossfade."""
    L = len(buf_48k)
    xf = min(int(round(xf_ms * 1e-3 * SR)), L // 8)
    period = L - xf
    out = np.zeros((n_samples, 2), dtype=np.float32)
    i0 = int(round(start_s * SR)) % period
    # Overlap-add copies separated by `period` with raised-cosine crossfade across `xf`
    fade_in = (0.5 - 0.5 * np.cos(np.pi * np.linspace(0.0, 1.0, xf, dtype=np.float32)))[:, None]
    fade_out = 1.0 - fade_in
    pos = -i0
    first = True
    while pos < n_samples:
        blk = buf_48k.copy()
        if not first and xf > 0:
            blk[:xf] *= fade_in
        if pos + L < n_samples + xf and xf > 0:
            blk[-xf:] *= fade_out
        s0 = max(0, pos)
        s1 = min(n_samples, pos + L)
        if s1 > s0:
            out[s0:s1] += blk[s0 - pos:s1 - pos]
        pos += period
        first = False
    return out


def add_shot(bus: np.ndarray, buf_mono: np.ndarray, t_sec: float, gain: float = 1.0, rate: float = 1.0, pan: float = 0.0, lp_hz: float | None = None) -> None:
    """Render a mono one-shot into stereo bus at exact sample timestamp."""
    dur_s = len(bus) / SR
    if gain <= 1e-6 or t_sec >= dur_s or t_sec < -5.0:
        return
    step = float(np.clip(rate, 0.25, 4.0)) * (SR_SRC / SR)
    n_out = int(math.floor((len(buf_mono) - 1) / step))
    if n_out <= 4:
        return
    pos = np.arange(n_out, dtype=np.float64) * step
    i0 = np.floor(pos).astype(np.int64)
    frac = (pos - i0).astype(np.float32)
    sig = buf_mono[i0] * (1.0 - frac) + buf_mono[np.minimum(i0 + 1, len(buf_mono) - 1)] * frac
    # Tiny 2 ms fade-out at tail to avoid truncation ticks
    tail = min(96, len(sig))
    sig[-tail:] *= np.linspace(1.0, 0.0, tail, dtype=np.float32)
    if lp_hz is not None and lp_hz < 18000.0:
        b, a = biquad_lp(lp_hz, q=0.5, sr=SR)
        sig = apply_biquad(sig, b, a)
    sig = (sig * gain).astype(np.float32)
    idx0 = int(round(t_sec * SR))
    src0 = 0
    if idx0 < 0:
        src0 = -idx0
        idx0 = 0
    end = min(len(bus), idx0 + (len(sig) - src0))
    if end <= idx0:
        return
    chunk = sig[src0:src0 + (end - idx0)]
    gL, gR = pan_gains(pan)
    bus[idx0:end, 0] += chunk * float(gL)
    bus[idx0:end, 1] += chunk * float(gR)


def add_wheelgun_burst(
    bus: np.ndarray,
    buffers: dict[str, np.ndarray],
    t0: float,
    rng: np.random.Generator,
    gain: float = 1.0,
    pan_center: float = 0.0,
    count: int = 3,
) -> None:
    """Port of js/audio.js:779 pit-stop staggered wheel-gun cluster (guns off / guns on)."""
    keys = ["wheelgun_a", "wheelgun_b"]
    t_cur = t0
    for k in range(count):
        key = keys[int(rng.integers(0, 2))]
        g = LEVEL["wheelgun"] * gain * float(rng.uniform(0.75, 1.02))
        rt = float(rng.uniform(0.95, 1.06))
        pn = float(np.clip(pan_center + rng.uniform(-0.35, 0.35), -0.9, 0.9))
        add_shot(bus, buffers[key], t_cur, gain=g, rate=rt, pan=pn)
        t_cur += float(rng.uniform(0.055, 0.115))


def tv_lowpass_block(x: np.ndarray, fc_curve: np.ndarray, q: float = 0.4, block: int = 512) -> np.ndarray:
    """Time-varying 2nd-order lowpass processed in smooth 512-sample blocks."""
    out = np.zeros_like(x, dtype=np.float32)
    zi = np.zeros(2, dtype=np.float64)
    n = len(x)
    for i in range(0, n, block):
        j = min(n, i + block)
        seg = x[i:j]
        if float(np.max(np.abs(seg))) < 1e-7 and float(np.max(np.abs(zi))) < 1e-7:
            continue
        fc = float(fc_curve[(i + j) // 2])
        b, a = biquad_lp(fc, q=q, sr=SR)
        y, zi = signal.lfilter(b, a, seg.astype(np.float64), zi=zi)
        out[i:j] = y.astype(np.float32)
    return out


def tv_bandpass_block(x: np.ndarray, fc_curve: np.ndarray, q: float = 0.45, block: int = 512) -> np.ndarray:
    out = np.zeros_like(x, dtype=np.float32)
    zi = np.zeros(2, dtype=np.float64)
    n = len(x)
    for i in range(0, n, block):
        j = min(n, i + block)
        seg = x[i:j]
        if float(np.max(np.abs(seg))) < 1e-7 and float(np.max(np.abs(zi))) < 1e-7:
            continue
        fc = float(fc_curve[(i + j) // 2])
        b, a = biquad_bp(fc, q=q, sr=SR)
        y, zi = signal.lfilter(b, a, seg.astype(np.float64), zi=zi)
        out[i:j] = y.astype(np.float32)
    return out


# ---------------------------------------------------------------------------
# Engine model matching js/audio.js playerEngine & traffic
# ---------------------------------------------------------------------------

def anchor_weights(anchors: list[dict], rpm_arr: np.ndarray) -> list[np.ndarray]:
    """Exact vectorized port of weights(anchors, rpm) in js/audio.js:261-268."""
    n = len(anchors)
    rpms = np.array([a["rpm"] for a in anchors], dtype=np.float64)
    ws = [np.zeros(len(rpm_arr), dtype=np.float32) for _ in range(n)]
    r = rpm_arr.astype(np.float64)
    ws[0][r <= rpms[0]] = 1.0
    ws[-1][r >= rpms[-1]] = 1.0
    for i in range(n - 1):
        m = (r > rpms[i]) & (r <= rpms[i + 1])
        if np.any(m):
            u = np.log(r[m] / rpms[i]) / math.log(rpms[i + 1] / rpms[i])
            ws[i][m] = np.cos(u * (0.5 * math.pi)).astype(np.float32)
            ws[i + 1][m] = np.sin(u * (0.5 * math.pi)).astype(np.float32)
    return ws


def render_player_engine(
    buffers: dict[str, np.ndarray],
    engine_meta: dict,
    rn: np.ndarray,
    thr: np.ndarray,
    speed_ms: np.ndarray,
    level: np.ndarray,
    shifts: list[tuple[float, int]],
    flutters: list[tuple[float, float]],
    pops: list[tuple[float, float]],
    rng: np.random.Generator,
    cockpit_mix: np.ndarray | None = None,
    pan_curve: np.ndarray | None = None,
    limiter_env: np.ndarray | None = None,
) -> np.ndarray:
    """Exact port of js/audio.js playerEngine (lines 273-392)."""
    n = len(rn)
    dur_s = n / SR
    active = level > 1e-4

    # Slow organic +-0.6% RPM wobble (js/audio.js:344-345)
    wob_ctrl = rng.uniform(-1.0, 1.0, size=int(math.ceil(dur_s * 12)) + 2)
    t_w = np.linspace(0.0, dur_s, len(wob_ctrl))
    wob = smooth_1pole(np.interp(np.arange(n) / SR, t_w, wob_ctrl).astype(np.float32), 0.12)
    rpm = (RPM_IDLE + RPM_SPAN * rn) * (1.0 + 0.006 * wob)

    # Smoothed throttle load (tc_up=35ms, tc_dn=55ms)
    target = np.power(np.clip(thr, 0.0, 1.0), 0.55)
    load = smooth_ar(target, 0.035, 0.055, SR)

    g_on = LEVEL["engineOn"] * np.sqrt(np.clip(load, 0.0, 1.0)) * (0.40 + 0.60 * np.power(np.clip(rn, 0.0, 1.0), 0.8))
    g_off = LEVEL["engineOff"] * np.sqrt(np.clip(1.0 - load, 0.0, 1.0)) * (0.30 + 0.50 * np.clip(rn, 0.0, 1.0))

    w_on = anchor_weights(engine_meta["on"], rpm)
    w_off = anchor_weights(engine_meta["off"], rpm)

    core = np.zeros(n, dtype=np.float32)
    for idx, anc in enumerate(engine_meta["on"]):
        w = smooth_1pole(w_on[idx] * g_on, 0.018)
        m = active & (w > 1e-4)
        if np.any(m):
            rate = np.clip(rpm / anc["rpm"], 0.5, 2.0)
            core += render_loop_var(buffers[anc["key"]], rate, m, phase0=float(rng.uniform(0, 50000))) * w

    for idx, anc in enumerate(engine_meta["off"]):
        w = smooth_1pole(w_off[idx] * g_off, 0.018)
        m = active & (w > 1e-4)
        if np.any(m):
            rate = np.clip(rpm / anc["rpm"], 0.5, 2.0)
            core += render_loop_var(buffers[anc["key"]], rate, m, phase0=float(rng.uniform(0, 50000))) * w

    # Seamless upshift ignition cut envelope (js/audio.js:328)
    cut_env = np.ones(n, dtype=np.float32)
    for t_sh, direction in shifts:
        if direction > 0:
            i0 = int(round(t_sh * SR))
            # 1 -> 0.14 in 7ms, hold to 36ms, back to 1 at 56ms
            n1 = int(round(0.007 * SR))
            n2 = int(round(0.036 * SR))
            n3 = int(round(0.056 * SR))
            if 0 <= i0 and i0 + n3 < n:
                cut_env[i0:i0 + n1] *= np.linspace(1.0, 0.14, n1, dtype=np.float32)
                cut_env[i0 + n1:i0 + n2] *= 0.14
                cut_env[i0 + n2:i0 + n3] *= np.linspace(0.14, 1.0, n3 - n2, dtype=np.float32)
    core *= cut_env

    # Pit / rev limiter rhythmic combustion chop + sputter loop (js/audio.js:362-365)
    sput_sig = np.zeros(n, dtype=np.float32)
    if limiter_env is not None and float(np.max(limiter_env)) > 1e-4:
        lim = smooth_1pole(np.clip(limiter_env, 0.0, 1.0), 0.025)
        f_lfo = np.where(speed_ms < 30.0, 15.0, 23.0).astype(np.float64)
        ph = np.cumsum(2.0 * math.pi * f_lfo / SR)
        d = 0.45 * lim
        chop = (1.0 - d) + d * np.sin(ph).astype(np.float32)
        core *= chop
        sput_g = LEVEL["sputter"] * (0.5 + 0.5 * np.clip(rn, 0.0, 1.0)) * lim
        sput_m = active & (sput_g > 1e-4)
        if np.any(sput_m):
            sput_sig = render_loop_var(
                buffers["limiter"],
                np.where(speed_ms < 30.0, 0.88, 1.05).astype(np.float32),
                sput_m,
                phase0=float(rng.uniform(0, 20000)),
            ) * sput_g

    # MGU-K and gearbox straight-cut whines through 2400 Hz LP (js/audio.js:280, 386-391)
    harvest = (1.0 - load) * np.clip((speed_ms - 12.0) / 22.0, 0.0, 1.0) * np.sqrt(np.clip(rn, 0.0, 1.0))
    whk_g = smooth_1pole(LEVEL["whineK"] * (harvest + load * 0.22 * rn), 0.06)
    whg_g = smooth_1pole(LEVEL["whineG"] * np.power(np.clip(speed_ms / 70.0, 0.0, 1.0), 1.3) * (0.55 + 0.45 * load), 0.08)
    whk_sig = render_loop_var(buffers["whine_k"], np.clip(rpm / 12000.0, 0.2, 1.3), active, phase0=float(rng.uniform(0, 50000))) * whk_g
    whg_sig = render_loop_var(buffers["whine_g"], np.clip(0.25 + speed_ms / 80.0, 0.25, 1.6), active, phase0=float(rng.uniform(0, 50000))) * whg_g
    b_wh, a_wh = biquad_lp(2400.0, q=0.5, sr=SR)
    whines = apply_biquad(whk_sig + whg_sig, b_wh, a_wh)

    # Turbo spool lag (tc_up=0.28s, tc_dn=0.10s)
    st = thr * (0.3 + 0.7 * rn)
    spool = smooth_ar(st, 0.28, 0.10, SR)
    turbo_g = smooth_1pole(LEVEL["turbo"] * spool * spool, 0.05)
    turbo_sig = render_loop_var(buffers["turbo"], 0.62 + 0.5 * spool + 0.08 * rn, active, phase0=float(rng.uniform(0, 50000))) * turbo_g

    mono = (core + sput_sig + whines + turbo_sig) * smooth_1pole(level, 0.04)

    # Low-mid body peaking EQ: 260 Hz, Q=0.7, +3 dB (js/audio.js:278)
    b_pk, a_pk = biquad_peak(260.0, q=0.7, gain_db=3.0, sr=SR)
    mono = apply_biquad(mono, b_pk, a_pk)

    # Subtle cockpit warmth when inside the helmet/cockpit
    if cockpit_mix is not None and float(np.max(cockpit_mix)) > 1e-4:
        b_ck, a_ck = biquad_lp(3600.0, q=0.55, sr=SR)
        b_ck_b, a_ck_b = biquad_peak(175.0, q=0.8, gain_db=2.2, sr=SR)
        ck = apply_biquad(apply_biquad(mono, b_ck, a_ck), b_ck_b, a_ck_b)
        cm = smooth_1pole(np.clip(cockpit_mix, 0.0, 1.0), 0.05)
        mono = mono * (1.0 - cm) + ck * cm

    stereo = np.zeros((n, 2), dtype=np.float32)
    if pan_curve is not None:
        gL, gR = pan_gains(pan_curve)
        stereo[:, 0] = mono * gL
        stereo[:, 1] = mono * gR
    else:
        # Subtle stereo width via 0.45 ms Haas decorrelation on high harmonics
        stereo[:, 0] = mono
        stereo[:, 1] = mono

    # One-shots on engine bus: shifts, flutter, overrun pops
    su_keys = ["shift_up_a", "shift_up_b"]
    sd_keys = ["shift_dn_a", "shift_dn_b"]
    fl_keys = ["flutter_a", "flutter_b"]
    pp_keys = ["pop_a", "pop_b", "pop_c"]
    for idx, (t_sh, direction) in enumerate(shifts):
        i = min(n - 1, max(0, int(round(t_sh * SR))))
        r_v = float(rn[i])
        l_v = float(load[i])
        lv = float(level[i])
        if direction > 0:
            k = su_keys[idx % 2]
            add_shot(stereo, buffers[k], t_sh + 0.012, gain=LEVEL["shift"] * (0.45 + 0.55 * r_v) * (0.4 + 0.6 * l_v) * lv, rate=float(rng.uniform(0.95, 1.06)))
        else:
            k = sd_keys[idx % 2]
            add_shot(stereo, buffers[k], t_sh, gain=LEVEL["shift"] * 0.8 * (0.5 + 0.5 * r_v) * lv, rate=float(rng.uniform(0.93, 1.06)) * (0.85 + 0.3 * r_v))

    for idx, (t_fl, sp_v) in enumerate(flutters):
        i = min(n - 1, max(0, int(round(t_fl * SR))))
        add_shot(stereo, buffers[fl_keys[idx % 2]], t_fl, gain=LEVEL["flutter"] * float(np.clip(sp_v * 1.2, 0.2, 1.0)) * float(level[i]), rate=float(rng.uniform(0.94, 1.08)))

    for idx, (t_pp, amp) in enumerate(pops):
        i = min(n - 1, max(0, int(round(t_pp * SR))))
        add_shot(stereo, buffers[pp_keys[idx % 3]], t_pp, gain=LEVEL["pop"] * amp * float(level[i]), rate=float(rng.uniform(0.84, 1.24)))

    return stereo


def render_traffic_voice(
    buffers: dict[str, np.ndarray],
    engine_meta: dict,
    dist: np.ndarray,
    pan: np.ndarray,
    rn: np.ndarray,
    closing: np.ndarray,
    gate: np.ndarray,
    rng: np.random.Generator,
) -> np.ndarray:
    """Exact port of js/audio.js traffic() opponent voice (lines 410-448)."""
    n = len(dist)
    t_keys = engine_meta.get("traffic", ["eon_2", "eon_5"])
    anc_map = {a["key"]: a for a in engine_meta["on"]}
    a0, a1 = anc_map[t_keys[0]], anc_map[t_keys[1]]

    near = 9.0 / (9.0 + np.maximum(0.0, dist))
    fade = np.clip((170.0 - dist) / 60.0, 0.0, 1.0)
    g = smooth_1pole(LEVEL["traffic"] * np.power(near, 0.85) * fade * (0.5 + 0.5 * rn) * gate, 0.06)
    active = g > 0.0015
    if not np.any(active):
        return np.zeros((n, 2), dtype=np.float32)

    rpm = (RPM_IDLE + RPM_SPAN * rn) * (1.0 + np.clip(closing, -90.0, 90.0) / 343.0)
    u = np.clip(np.log(np.maximum(rpm, 500.0) / a0["rpm"]) / math.log(a1["rpm"] / a0["rpm"]), 0.0, 1.0)
    gA = np.cos(u * (0.5 * math.pi)).astype(np.float32)
    gB = np.sin(u * (0.5 * math.pi)).astype(np.float32)

    sigA = render_loop_var(buffers[a0["key"]], np.clip(rpm / a0["rpm"], 0.4, 2.2), active, phase0=float(rng.uniform(0, 50000)))
    sigB = render_loop_var(buffers[a1["key"]], np.clip(rpm / a1["rpm"], 0.4, 2.2), active, phase0=float(rng.uniform(0, 50000)))
    mono = sigA * gA + sigB * gB

    lp_fc = 900.0 + 7500.0 * np.power(near, 0.7)
    mono = tv_lowpass_block(mono, lp_fc, q=0.4) * g

    gL, gR = pan_gains(np.clip(pan * 0.85, -1.0, 1.0))
    out = np.zeros((n, 2), dtype=np.float32)
    out[:, 0] = mono * gL
    out[:, 1] = mono * gR
    return out


# ---------------------------------------------------------------------------
# Environment (wind, tyres, kerbs) + Synthesised rain/spray bed
# ---------------------------------------------------------------------------

def make_pink_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    """Paul Kellet pink-noise approximation matching js/audio.js:459 & 664."""
    w = rng.uniform(-1.0, 1.0, size=n).astype(np.float64)
    b0 = signal.lfilter([0.099046], [1.0, -0.99765], w)
    b1 = signal.lfilter([0.2965164], [1.0, -0.963], w)
    b2 = signal.lfilter([1.0526913], [1.0, -0.57], w)
    y = b0 + b1 + b2 + w * 0.1848
    pk = float(np.max(np.abs(y)))
    return (y / max(pk, 1e-6)).astype(np.float32)


def render_wind(speed_ms: np.ndarray, wind_mult: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Port of makeWind() + wind filter chain in js/audio.js:455-507."""
    n = len(speed_ms)
    pink = make_pink_noise(n, rng)
    t = np.arange(n, dtype=np.float64) / SR
    gust = (1.0 + 0.16 * np.sin(2 * math.pi * 0.6 * t + 0.4)
            + 0.12 * np.sin(2 * math.pi * 1.4 * t + 1.9)
            + 0.08 * np.sin(2 * math.pi * 3.2 * t + 4.1)).astype(np.float32)
    b_hp, a_hp = biquad_hp(140.0, q=0.5, sr=SR)
    src = apply_biquad(pink * gust, b_hp, a_hp)
    fc = 260.0 + speed_ms * 9.0
    filt = tv_bandpass_block(src, fc, q=0.45)
    q = speed_ms / 90.0
    g = smooth_1pole(LEVEL["wind"] * wind_mult * np.minimum(1.25, q * q), 0.10)
    mono = filt * g
    # Gentle stereo decorrelation using a second pink-noise channel mixed 25%
    pink2 = apply_biquad(make_pink_noise(n, rng) * gust, b_hp, a_hp)
    filt2 = tv_bandpass_block(pink2, fc * 1.04, q=0.45) * g
    out = np.empty((n, 2), dtype=np.float32)
    out[:, 0] = 0.85 * mono + 0.15 * filt2
    out[:, 1] = 0.85 * mono - 0.15 * filt2
    return out


def render_rain_and_spray(
    rain_level: np.ndarray,
    spray_level: np.ndarray,
    spray_fc: np.ndarray,
    onboard_rain: np.ndarray,
    rng: np.random.Generator,
) -> np.ndarray:
    """Stereo rain & tyre-spray bed matching js/audio.js:660-684 + visor drops."""
    n = len(rain_level)
    active = (rain_level > 1e-4) | (spray_level > 1e-4) | (onboard_rain > 1e-4)
    if not np.any(active):
        return np.zeros((n, 2), dtype=np.float32)

    out = np.zeros((n, 2), dtype=np.float32)
    b_rhp, a_rhp = biquad_hp(900.0, q=0.4, sr=SR)
    b_rlp, a_rlp = biquad_lp(5200.0, q=0.4, sr=SR)
    b_sh, a_sh = biquad_hp(2400.0, q=0.6, sr=SR)

    r_g = smooth_1pole(rain_level, 0.12)
    s_g = smooth_1pole(spray_level, 0.08)

    for ch in range(2):
        pk = make_pink_noise(n, rng)
        rain_sig = apply_biquad(apply_biquad(pk, b_rhp, a_rhp), b_rlp, a_rlp)
        spray_sig = tv_bandpass_block(pk, spray_fc, q=0.38)
        shimmer = apply_biquad(pk, b_sh, a_sh) * 0.35
        out[:, ch] = rain_sig * r_g + (spray_sig + shimmer) * s_g

    # Discrete visor/halo raindrops during onboard wet shot
    idx_ob = np.flatnonzero(onboard_rain > 0.05)
    if len(idx_ob) > 0:
        t0 = float(idx_ob[0]) / SR
        t1 = float(idx_ob[-1]) / SR
        t_cur = t0
        while t_cur < t1:
            t_cur += float(rng.exponential(1.0 / 68.0))
            if t_cur >= t1:
                break
            i = int(round(t_cur * SR))
            amp = float(onboard_rain[min(i, n - 1)]) * float(rng.uniform(0.014, 0.048))
            fc = float(rng.uniform(2200.0, 5200.0)) if rng.random() > 0.25 else float(rng.uniform(1150.0, 1950.0))
            d_len = int(round(0.011 * SR))
            if i + d_len >= n:
                continue
            tt = np.arange(d_len, dtype=np.float32) / SR
            tap = np.sin(2.0 * math.pi * fc * tt) * np.exp(-tt * float(rng.uniform(320.0, 620.0)))
            tap *= (1.0 - np.exp(-tt * 2800.0)) * amp
            gL, gR = pan_gains(float(rng.uniform(-0.85, 0.85)))
            out[i:i + d_len, 0] += tap * float(gL)
            out[i:i + d_len, 1] += tap * float(gR)

    return out


def render_distant_thunder(
    n_samples: int,
    strikes: list[tuple[float, float, float]],
    rng: np.random.Generator,
) -> np.ndarray:
    """Synthesise distant rolling storm thunder from filtered noise (strikes: (t_sec, gain, pan))."""
    out = np.zeros((n_samples, 2), dtype=np.float32)
    if not strikes:
        return out
    b_sub_lp, a_sub_lp = biquad_lp(135.0, q=0.65, sr=SR)
    b_sub_hp, a_sub_hp = biquad_hp(32.0, q=0.5, sr=SR)
    b_mid_lp, a_mid_lp = biquad_lp(460.0, q=0.55, sr=SR)
    b_mid_hp, a_mid_hp = biquad_hp(110.0, q=0.5, sr=SR)

    for t_s, gain, pan in strikes:
        dur = 3.2
        m = int(round(dur * SR))
        i0 = int(round(t_s * SR))
        if i0 >= n_samples or i0 + m <= 0:
            continue
        tt = np.arange(m, dtype=np.float32) / SR
        # Multi-lobe distant crack + rolling echo envelope
        env_sub = (
            (1.0 - np.exp(-tt * 14.0)) * np.exp(-tt * 1.15)
            + 0.55 * np.exp(-((tt - 0.55) / 0.28) ** 2)
            + 0.35 * np.exp(-((tt - 1.25) / 0.42) ** 2)
        ).astype(np.float32)
        env_mid = (
            (1.0 - np.exp(-tt * 32.0)) * np.exp(-tt * 2.4)
            + 0.32 * np.exp(-((tt - 0.48) / 0.22) ** 2)
        ).astype(np.float32)
        # Fade out tail cleanly
        tail = min(int(0.35 * SR), m)
        env_sub[-tail:] *= np.linspace(1.0, 0.0, tail, dtype=np.float32)
        env_mid[-tail:] *= np.linspace(1.0, 0.0, tail, dtype=np.float32)

        gL, gR = pan_gains(pan)
        for ch, g_ch in ((0, float(gL)), (1, float(gR))):
            pk = make_pink_noise(m, rng)
            sub = apply_biquad(apply_biquad(pk, b_sub_lp, a_sub_lp), b_sub_hp, a_sub_hp)
            mid = apply_biquad(apply_biquad(pk, b_mid_lp, a_mid_lp), b_mid_hp, a_mid_hp)
            sig = (sub * env_sub * 1.7 + mid * env_mid * 0.65) * (gain * g_ch)
            s0 = max(0, i0)
            s1 = min(n_samples, i0 + m)
            if s1 > s0:
                out[s0:s1, ch] += sig[s0 - i0:s1 - i0]
    return out


# ---------------------------------------------------------------------------
# Mastering & Verification Metrics (ITU-R BS.1770-4 LUFS, True Peak, Gaps)
# ---------------------------------------------------------------------------

def bus_compressor(stereo: np.ndarray, thresh_db: float = -11.0, ratio: float = 3.0, att_s: float = 0.005, rel_s: float = 0.18) -> np.ndarray:
    """Gentle stereo-linked bus compressor matching js/audio.js:84-86."""
    ctrl_sr = 400
    step = SR // ctrl_sr
    n = len(stereo)
    # Block peak envelope
    n_blk = (n + step - 1) // step
    pad = n_blk * step - n
    x = np.pad(stereo, ((0, pad), (0, 0))) if pad else stereo
    blk_pk = np.max(np.abs(x.reshape(n_blk, step, 2)), axis=(1, 2)).astype(np.float64)

    aa = 1.0 - math.exp(-1.0 / (att_s * ctrl_sr))
    ar = 1.0 - math.exp(-1.0 / (rel_s * ctrl_sr))
    env = np.empty(n_blk, dtype=np.float64)
    cur = 0.0
    for i in range(n_blk):
        v = float(blk_pk[i])
        cur += (v - cur) * (aa if v > cur else ar)
        env[i] = cur

    env_db = 20.0 * np.log10(np.maximum(env, 1e-7))
    over = np.maximum(0.0, env_db - thresh_db)
    # Soft 6 dB knee
    knee = 6.0
    in_knee = (env_db > thresh_db - knee / 2.0) & (env_db < thresh_db + knee / 2.0)
    gr_db = np.where(
        in_knee,
        (1.0 / ratio - 1.0) * ((env_db - thresh_db + knee / 2.0) ** 2) / (2.0 * knee),
        (1.0 / ratio - 1.0) * over,
    )
    gr = np.power(10.0, gr_db / 20.0)
    t_blk = (np.arange(n_blk, dtype=np.float64) + 0.5) * step
    gr_full = np.interp(np.arange(n, dtype=np.float64), t_blk, gr).astype(np.float32)
    return (stereo * gr_full[:, None]).astype(np.float32)


def soft_limit(stereo: np.ndarray, ceil_db: float = -1.2) -> np.ndarray:
    """Transparent look-ahead peak limiter + soft safety knee guaranteeing peak <= ceil_db."""
    ceil = 10.0 ** (ceil_db / 20.0)
    # 1) Smooth look-ahead gain reduction on 1 ms hops
    hop = 48
    n = len(stereo)
    n_h = (n + hop - 1) // hop
    pad = n_h * hop - n
    xp = np.pad(stereo, ((0, pad), (0, 0))) if pad else stereo
    pk = np.max(np.abs(xp.reshape(n_h, hop, 2)), axis=(1, 2)).astype(np.float64)
    # Look ahead 5 ms (5 hops)
    from scipy.ndimage import maximum_filter1d
    la_pk = maximum_filter1d(pk, size=9, mode="nearest")
    target_g = np.minimum(1.0, (ceil * 0.96) / np.maximum(la_pk, 1e-9))
    # Smooth release 90 ms, fast attack 2 ms
    aa = 1.0 - math.exp(-1.0 / (0.002 * (SR / hop)))
    ar = 1.0 - math.exp(-1.0 / (0.090 * (SR / hop)))
    g_h = np.empty_like(target_g)
    cur = 1.0
    for i in range(len(target_g)):
        v = float(target_g[i])
        cur += (v - cur) * (aa if v < cur else ar)
        g_h[i] = cur
    g_full = np.interp(np.arange(n, dtype=np.float64), (np.arange(n_h) + 0.5) * hop, g_h).astype(np.float32)
    y = stereo * g_full[:, None]
    # 2) Final soft-knee safety ceiling at ceil
    knee = ceil * 0.92
    a = np.abs(y)
    span = ceil - knee
    y = np.where(a < knee, y, np.sign(y) * (knee + span * np.tanh((a - knee) / max(span, 1e-6))))
    return np.clip(y, -ceil, ceil).astype(np.float32)


def k_weighting_filter(sr: int):
    f0, G, Q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    K = math.tan(math.pi * f0 / sr)
    Vh = 10.0 ** (G / 20.0)
    Vb = Vh ** 0.4996667741545416
    a0 = 1.0 + K / Q + K * K
    b1 = np.array([(Vh + Vb * K / Q + K * K) / a0, 2.0 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0])
    a1 = np.array([1.0, 2.0 * (K * K - 1.0) / a0, (1.0 - K / Q + K * K) / a0])
    f0_2, Q_2 = 38.13547087602444, 0.5003270373238773
    K2 = math.tan(math.pi * f0_2 / sr)
    a0_2 = 1.0 + K2 / Q_2 + K2 * K2
    b2 = np.array([1.0 / a0_2, -2.0 / a0_2, 1.0 / a0_2])
    a2 = np.array([1.0, 2.0 * (K2 * K2 - 1.0) / a0_2, (1.0 - K2 / Q_2 + K2 * K2) / a0_2])
    return (b1, a1), (b2, a2)


def measure_lufs(stereo: np.ndarray, sr: int = SR) -> tuple[float, float, float]:
    (b1, a1), (b2, a2) = k_weighting_filter(sr)
    y = signal.lfilter(b1, a1, stereo.astype(np.float64), axis=0)
    y = signal.lfilter(b2, a2, y, axis=0)
    p = y[:, 0] ** 2 + y[:, 1] ** 2
    blk = int(round(0.400 * sr))
    hop = int(round(0.100 * sr))
    n_blks = max(1, (len(p) - blk) // hop + 1)
    z = np.array([float(np.mean(p[i * hop:i * hop + blk])) for i in range(n_blks)], dtype=np.float64)
    l_mom = -0.691 + 10.0 * np.log10(np.maximum(z, 1e-12))
    g1 = z[l_mom > -70.0]
    if len(g1) == 0:
        return -70.0, -70.0, -70.0
    rel = -0.691 + 10.0 * math.log10(max(float(np.mean(g1)), 1e-12)) - 10.0
    g2 = z[l_mom > rel]
    integ = -0.691 + 10.0 * math.log10(max(float(np.mean(g2)), 1e-12)) if len(g2) else -70.0
    st_blk = int(round(3.0 * sr))
    st_n = max(1, (len(p) - st_blk) // hop + 1)
    st_vals = np.array([-0.691 + 10.0 * math.log10(max(float(np.mean(p[i * hop:i * hop + st_blk])), 1e-12)) for i in range(st_n)])
    return float(integ), float(np.max(st_vals)), float(np.max(l_mom))


def analyze_mix(
    stereo: np.ndarray,
    sr: int = SR,
    section_cuts: list[float] | None = None,
    sections: dict[str, tuple[float, float]] | None = None,
    music_bus: np.ndarray | None = None,
    fx_bus: np.ndarray | None = None,
    cue_windows: dict[str, tuple[float, float]] | None = None,
) -> dict:
    integ, max_st, max_mom = measure_lufs(stereo, sr)
    sp = float(np.max(np.abs(stereo)))
    clipped = int(np.sum(np.abs(stereo) >= 0.9999))
    up_l = signal.resample_poly(stereo[:, 0], 4, 1)
    up_r = signal.resample_poly(stereo[:, 1], 4, 1)
    tp = float(max(np.max(np.abs(up_l)), np.max(np.abs(up_r))))

    # Silence gap detector: 20 ms RMS below -55 dBFS lasting > 300 ms
    win = int(round(0.020 * sr))
    n_w = len(stereo) // win
    rms_w = np.sqrt(np.mean(stereo[:n_w * win].reshape(n_w, win, 2) ** 2, axis=(1, 2)))
    rms_db = 20.0 * np.log10(np.maximum(rms_w, 1e-9))
    silent = rms_db < -55.0
    gaps = []
    start = None
    for i, s in enumerate(silent):
        if s and start is None:
            start = i
        elif not s and start is not None:
            dur = (i - start) * 0.020
            if dur > 0.300:
                gaps.append((round(start * 0.020, 3), round(i * 0.020, 3), round(dur, 3)))
            start = None
    if start is not None:
        dur = (n_w - start) * 0.020
        if dur > 0.300:
            gaps.append((round(start * 0.020, 3), round(n_w * 0.020, 3), round(dur, 3)))

    # Transition click check around section boundaries
    b_hp, a_hp = signal.butter(4, 6000.0 / (0.5 * sr), btype="high")
    mono = 0.5 * (stereo[:, 0] + stereo[:, 1])
    hp = signal.filtfilt(b_hp, a_hp, mono)
    d2 = np.abs(np.diff(hp, n=2))
    k = np.ones(int(0.020 * sr)) / int(0.020 * sr)
    loc = np.sqrt(np.convolve(hp ** 2, k, mode="same") + 1e-10)
    ratio = d2 / (loc[1:-1] + 0.008)
    dur_s = len(stereo) / sr
    if section_cuts is None:
        section_cuts = [21.00, 22.10, 24.40, 24.90, 26.50, 27.50, 30.83, 34.50, 36.90, 39.57, 41.07, 42.17, 46.50, 50.20]
    cut_max_ratio = {}
    for tc in section_cuts:
        if 0.0 < tc < dur_s:
            c0 = max(0, int((tc - 0.06) * sr))
            c1 = min(len(ratio), int((tc + 0.06) * sr))
            if c1 > c0:
                cut_max_ratio[f"{tc:.2f}s"] = round(float(np.max(ratio[c0:c1])), 2)

    if sections is None:
        sections = {
            "menus_0_21": (0.0, 21.0),
            "silverstone_21_27.5": (21.0, 27.5),
            "rain_sc_27.5_34.5": (27.5, 34.5),
            "driven_34.5_42.8": (34.5, 42.8),
            "crash_hold_42.8_46.5": (42.8, 46.5),
            "results_46.5_52.0": (46.5, min(52.0, dur_s)),
        }
    sec_lufs = {}
    for name, (t0, t1) in sections.items():
        i0 = max(0, min(len(stereo), int(round(t0 * sr))))
        i1 = max(i0, min(len(stereo), int(round(t1 * sr))))
        if i1 - i0 >= int(0.5 * sr):
            sl, _, _ = measure_lufs(stereo[i0:i1], sr)
            sec_lufs[name] = round(sl, 2)

    cue_balance = {}
    if music_bus is not None and fx_bus is not None and cue_windows:
        for name, (t0, t1) in cue_windows.items():
            i0 = max(0, min(len(stereo), int(round(t0 * sr))))
            i1 = max(i0, min(len(stereo), int(round(t1 * sr))))
            if i1 > i0:
                m_rms = float(np.sqrt(np.mean(music_bus[i0:i1] ** 2)))
                f_rms = float(np.sqrt(np.mean(fx_bus[i0:i1] ** 2)))
                m_db = 20.0 * math.log10(max(m_rms, 1e-7))
                f_db = 20.0 * math.log10(max(f_rms, 1e-7))
                cue_balance[name] = {
                    "music_dbfs": round(m_db, 2),
                    "fx_dbfs": round(f_db, 2),
                    "fx_minus_music_db": round(f_db - m_db, 2),
                }

    out = {
        "duration_s": round(len(stereo) / sr, 6),
        "frames": int(len(stereo)),
        "sample_rate": sr,
        "integrated_lufs": round(integ, 2),
        "max_short_term_lufs": round(max_st, 2),
        "max_momentary_lufs": round(max_mom, 2),
        "sample_peak_dbfs": round(20.0 * math.log10(max(sp, 1e-9)), 2),
        "true_peak_dbtp": round(20.0 * math.log10(max(tp, 1e-9)), 2),
        "clipped_samples": clipped,
        "global_clicks_over_18": int(np.sum(ratio > 18.0)),
        "max_click_ratio": round(float(np.max(ratio)), 2),
        "start_edge_max": round(float(np.max(np.abs(stereo[:16]))), 6),
        "end_edge_max": round(float(np.max(np.abs(stereo[-16:]))), 6),
        "silence_gaps_over_300ms": gaps,
        "cut_click_ratios": cut_max_ratio,
        "section_lufs": sec_lufs,
    }
    if cue_balance:
        out["cue_fx_vs_music"] = cue_balance
    return out


def probe_media(path: Path) -> dict:
    """Return parsed ffprobe JSON for a media file."""
    p = subprocess.run(
        [
            "ffprobe", "-v", "error", "-print_format", "json",
            "-show_format", "-show_streams", str(path),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        check=True,
    )
    return json.loads(p.stdout)


def measure_ffmpeg_ebur128(path: Path) -> dict:
    """Measure ITU-R BS.1770 / EBU R128 integrated LUFS, LRA, and True Peak via ffmpeg."""
    p = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-nostats", "-i", str(path),
            "-map", "0:a:0", "-af", "ebur128=peak=true", "-f", "null", "-",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        check=True,
    )
    txt = p.stderr
    m_i = re.search(r"Integrated loudness:\s*\n\s*I:\s*([-\d.]+)\s*LUFS", txt)
    m_lra = re.search(r"Loudness range:\s*\n\s*LRA:\s*([-\d.]+)\s*LU", txt)
    m_tp = re.search(r"True peak:\s*\n\s*Peak:\s*([-\d.]+)\s*dBFS", txt)
    return {
        "integrated_lufs": float(m_i.group(1)) if m_i else None,
        "lra_lu": float(m_lra.group(1)) if m_lra else None,
        "true_peak_dbtp": float(m_tp.group(1)) if m_tp else None,
    }


def mux_and_verify(wav_path: Path, silent_mp4: Path, out_mp4: Path) -> dict:
    """Mux WAV as AAC 192k into silent MP4 without re-encoding video, then verify with ffprobe + ebur128."""
    src_probe = probe_media(silent_mp4)
    src_v = next((s for s in src_probe.get("streams", []) if s.get("codec_type") == "video"), None)
    if src_v is None:
        raise RuntimeError(f"No video stream found in {silent_mp4}")

    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-i", str(silent_mp4),
            "-i", str(wav_path),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "copy",
            "-c:a", "aac", "-b:a", "192k", "-ar", str(SR), "-ac", "2",
            "-movflags", "+faststart",
            "-shortest",
            str(out_mp4),
        ],
        check=True,
    )
    out_probe = probe_media(out_mp4)
    out_v = next((s for s in out_probe.get("streams", []) if s.get("codec_type") == "video"), None)
    out_a = next((s for s in out_probe.get("streams", []) if s.get("codec_type") == "audio"), None)
    ebur = measure_ffmpeg_ebur128(out_mp4)

    video_copied = (
        out_v is not None
        and out_v.get("codec_name") == src_v.get("codec_name")
        and out_v.get("width") == src_v.get("width")
        and out_v.get("height") == src_v.get("height")
        and out_v.get("nb_frames") == src_v.get("nb_frames")
        and out_v.get("bit_rate") == src_v.get("bit_rate")
    )
    return {
        "out_mp4": str(out_mp4),
        "size_bytes": out_mp4.stat().st_size,
        "format_duration_s": round(float(out_probe["format"]["duration"]), 6),
        "video_copied_no_reencode": video_copied,
        "video": {
            "codec": out_v.get("codec_name") if out_v else None,
            "width": out_v.get("width") if out_v else None,
            "height": out_v.get("height") if out_v else None,
            "r_frame_rate": out_v.get("r_frame_rate") if out_v else None,
            "nb_frames": out_v.get("nb_frames") if out_v else None,
            "duration": out_v.get("duration") if out_v else None,
        },
        "audio": {
            "codec": out_a.get("codec_name") if out_a else None,
            "sample_rate": out_a.get("sample_rate") if out_a else None,
            "channels": out_a.get("channels") if out_a else None,
            "bit_rate": out_a.get("bit_rate") if out_a else None,
            "duration": out_a.get("duration") if out_a else None,
        },
        "ebur128_post_aac": ebur,
    }


def save_qa_plot(stereo: np.ndarray, metrics: dict, plot_path: Path, markers: list[tuple[float, str]]) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    t = np.arange(len(stereo)) / SR
    mono = 0.5 * (stereo[:, 0] + stereo[:, 1])

    fig, axes = plt.subplots(3, 1, figsize=(18, 10), sharex=True, gridspec_kw={"height_ratios": [1.0, 2.2, 0.9]})
    # Waveform (downsampled min/max per 20 ms)
    hop = int(0.010 * SR)
    nb = len(stereo) // hop
    tw = (np.arange(nb) + 0.5) * 0.010
    pL = np.max(np.abs(stereo[:nb * hop, 0].reshape(nb, hop)), axis=1)
    pR = np.max(np.abs(stereo[:nb * hop, 1].reshape(nb, hop)), axis=1)
    axes[0].fill_between(tw, 0, pL, color="#2563eb", alpha=0.65, label="L")
    axes[0].fill_between(tw, -pR, 0, color="#dc2626", alpha=0.65, label="R")
    axes[0].set_ylim(-1.05, 1.05)
    axes[0].set_ylabel("Amp")
    axes[0].set_title(
        f"Demo Soundtrack {metrics['duration_s']:.3f} s | LUFS={metrics['integrated_lufs']} (ST={metrics['max_short_term_lufs']}) | "
        f"PK={metrics['sample_peak_dbfs']} dBFS | TP={metrics['true_peak_dbtp']} dBTP | Clips={metrics['clipped_samples']}"
    )
    axes[0].grid(alpha=0.25)

    # Spectrogram
    f, ts, Sxx = signal.spectrogram(mono, fs=SR, nperseg=2048, noverlap=1536, window="hann")
    Sdb = 10.0 * np.log10(np.maximum(Sxx, 1e-12))
    axes[1].pcolormesh(ts, f, Sdb, shading="auto", vmin=-92, vmax=-24, cmap="inferno")
    axes[1].set_ylim(20, 14000)
    axes[1].set_yscale("symlog", linthresh=300)
    axes[1].set_ylabel("Freq (Hz)")

    # Short-term 400 ms RMS envelope in dBFS
    win = int(0.200 * SR)
    nw = len(stereo) // win
    tr = (np.arange(nw) + 0.5) * 0.200
    rms_db = 20.0 * np.log10(np.maximum(np.sqrt(np.mean(stereo[:nw * win].reshape(nw, win, 2) ** 2, axis=(1, 2))), 1e-6))
    axes[2].plot(tr, rms_db, color="#0f766e", lw=1.4)
    axes[2].axhline(-16.0, color="#94a3b8", ls="--", lw=0.8)
    axes[2].axhline(-55.0, color="#ef4444", ls=":", lw=0.8)
    axes[2].set_ylim(-60, 0)
    axes[2].set_ylabel("RMS dBFS")
    axes[2].set_xlabel("Time (s)")
    axes[2].grid(alpha=0.25)

    for tm, lbl in markers:
        for ax in axes:
            ax.axvline(tm, color="#22c55e", alpha=0.55, lw=0.9, ls="--")
        axes[0].text(tm + 0.08, 0.88, lbl, fontsize=7, rotation=90, va="top", color="#111827",
                     bbox=dict(boxstyle="round,pad=0.12", fc="white", ec="none", alpha=0.72))

    axes[0].set_xlim(0, len(stereo) / SR)
    fig.tight_layout()
    plot_path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(plot_path, dpi=130)
    plt.close(fig)


# ---------------------------------------------------------------------------
# Timeline & Cue Sheet (POPULATED FROM demo_cut_silent.mp4 FRAME INSPECTION)
# ---------------------------------------------------------------------------

def render_soundtrack(buffers: dict[str, np.ndarray], engine_meta: dict) -> tuple[np.ndarray, list[tuple[float, str]]]:
    """Assemble the complete 52.000 s soundtrack synced to demo_cut_silent.mp4 frames."""
    rng = np.random.default_rng(2026044)
    t = np.arange(N_SAMPLES, dtype=np.float64) / SR

    # Separate stereo buses (matching js/audio.js mix architecture)
    bus_music = np.zeros((N_SAMPLES, 2), dtype=np.float32)
    bus_ui = np.zeros((N_SAMPLES, 2), dtype=np.float32)
    bus_engine = np.zeros((N_SAMPLES, 2), dtype=np.float32)
    bus_traffic = np.zeros((N_SAMPLES, 2), dtype=np.float32)
    bus_env = np.zeros((N_SAMPLES, 2), dtype=np.float32)
    bus_sfx = np.zeros((N_SAMPLES, 2), dtype=np.float32)
    bus_crowd = np.zeros((N_SAMPLES, 2), dtype=np.float32)

    # ------------------------------------------------------------------
    # 1. MUSIC: mus_menu (0..46.8, ducked under race, never stopped dead)
    #           -> crossfade into mus_results (46.3..52.0, clean fade-out)
    # ------------------------------------------------------------------
    mus_menu_48 = resample_44k_to_48k(buffers["mus_menu"])
    mus_res_48 = resample_44k_to_48k(buffers["mus_results"])

    # Menu theme gain envelope: comfortable full level 0..21.8s, smooth duck
    # timed to the grid entry at 22.10s (never cut dead), subtle rise on
    # post-crash hold, clean crossfade into results theme at 46.5s.
    menu_gain = curve_from_points([
        (0.000, 0.00),
        (0.180, 0.96),
        (21.650, 0.96),
        (22.050, 0.82),
        (22.650, 0.17),   # duck smoothly right as Silverstone grid rolls in
        (27.500, 0.13),   # low cohesive bed under heavy rain
        (34.500, 0.11),   # subtle pulse under driven race
        (42.800, 0.10),
        (43.200, 0.09),   # step back for crash & crowd reaction
        (44.250, 0.22),   # warm subtle rise during static wreck hold
        (46.200, 0.22),
        (46.850, 0.00),   # clean crossfade out into mus_results
        (52.000, 0.00),
    ], smooth_tc=0.04)

    n_m = min(N_SAMPLES, len(mus_menu_48))
    bus_music[:n_m] += mus_menu_48[:n_m] * (LEVEL["mus_menu"] * menu_gain[:n_m, None])

    # Results music for the last 5.5 s (46.50..52.00) with smooth entry and clean fade-out
    res_start = int(round(46.25 * SR))
    res_len = N_SAMPLES - res_start
    res_env = curve_from_points([
        (0.000, 0.00),
        (46.250, 0.00),
        (46.850, 1.00),
        (50.800, 1.00),
        (51.970, 0.00),
        (52.000, 0.00),
    ], smooth_tc=0.025)
    # Raised-cosine fade-out over final 1.15 s for ultra-smooth musical ending
    tail_mask = (t >= 50.82) & (t <= 51.97)
    u_tail = (51.97 - t[tail_mask]) / (51.97 - 50.82)
    res_env[tail_mask] = (0.5 - 0.5 * np.cos(np.pi * np.clip(u_tail, 0.0, 1.0))).astype(np.float32)
    res_env[t > 51.97] = 0.0

    res_chunk = mus_res_48[:res_len]
    bus_music[res_start:res_start + len(res_chunk)] += res_chunk * (LEVEL["mus_results"] * 1.16 * res_env[res_start:res_start + len(res_chunk), None])

    # ------------------------------------------------------------------
    # 2. UI SOUNDS ON VERIFIED MENU / PANEL CLICK FRAMES
    # ------------------------------------------------------------------
    ui_events = [
        # (time_s, key, gain_mult, rate)
        (4.400, "ui_confirm", 1.10, 1.00),   # Click New career -> Chief executive
        (5.000, "ui_click",   1.00, 1.00),   # Click Choose a team -> Ferrari
        (6.533, "ui_confirm", 1.10, 1.00),   # Click Start career -> Hub
        (7.100, "ui_click",   1.00, 1.02),   # Open Perplexity partner terms
        (7.933, "ui_click",   1.00, 0.98),   # Terms agreed modal
        (8.360, "ui_confirm", 1.15, 1.00),   # Sign Perplexity deal confirm
        (8.500, "ui_move",    0.75, 1.00),   # Enter Livery helmet view
        (11.400, "ui_click",  1.00, 1.00),   # Switch to standing Driver view
        (14.400, "ui_click",  1.00, 1.00),   # Switch to Car CAD view
        (14.967, "ui_click",  0.95, 1.04),   # Side view / slot pick
        (15.433, "ui_confirm", 1.12, 1.00),  # Place Perplexity logo on sidepod
        (17.700, "ui_move",   0.85, 0.98),   # Camera angle change
        (19.850, "ui_move",   0.85, 1.02),   # Top car view
        (21.000, "ui_click",  1.05, 1.00),   # Open British GP weekend screen
        (21.650, "ui_confirm", 1.05, 1.00),  # Click Watch
        # Driven race Pit Wall Tab open/close
        (39.567, "ui_click",  0.80, 1.04),   # Tab: Pit Wall opens
        (41.067, "ui_click",  0.75, 0.96),   # Tab: Pit Wall closes
        # Results -> Standings Continue button
        (50.200, "ui_confirm", 1.05, 1.00),  # Click Continue -> Standings
    ]
    for t_ev, key, gm, rt in ui_events:
        add_shot(bus_ui, buffers[key], t_ev, gain=LEVEL[key] * gm, rate=rt, pan=0.0)

    # Subtle pit-wall radio blip when Pit Wall opens at 39.567 s
    add_shot(bus_sfx, buffers["radio"], 39.585, gain=LEVEL["radio"] * 0.55, rate=1.0, pan=0.0)

    # ------------------------------------------------------------------
    # 3. PLAYER POWER UNIT (js/audio.js playerEngine model)
    #    Completely silent in menus (0..22.05) and after wreck stall (43.4..52.0)
    # ------------------------------------------------------------------
    # Engine presence/level envelope (crossfades cleanly at section cuts)
    eng_level = curve_from_points([
        (0.000, 0.00),
        (22.050, 0.00),
        (22.280, 0.52),   # Close 3/4 grid dolly (idle on pole)
        (24.360, 0.52),
        (24.440, 0.36),   # Wide grid view (further mic)
        (24.860, 0.36),
        (24.940, 0.34),   # Overhead gantry view
        (26.460, 0.40),
        (26.540, 0.78),   # Chase behind Hamilton #44 (building launch revs!)
        (27.460, 0.84),
        (27.540, 0.72),   # Low rear-3/4 wet mirror tracking shot
        (30.790, 0.72),
        (30.870, 0.86),   # Onboard wet cockpit (Hamilton #44)
        (34.460, 0.86),
        (34.540, 0.96),   # Driven race: T-cam full throttle
        (36.860, 0.96),
        (36.940, 0.92),   # Driven race: Cockpit
        (42.130, 0.92),
        (42.210, 0.90),   # Driven race: Chase run to barrier
        (42.930, 0.90),
        (42.965, 0.55),   # Instant impact shock drop
        (43.220, 0.16),   # Engine sputtering / stalling
        (43.420, 0.00),   # Engine OFF — car at rest on grass
        (52.000, 0.00),
    ], smooth_tc=0.015)

    # Cockpit perspective filter blend (onboard wet 30.83..34.50 & driven cockpit 36.90..42.17)
    cockpit_mix = (
        raised_cos_env(t, 30.82, 34.51, fade_in=0.04, fade_out=0.04)
        + raised_cos_env(t, 36.89, 42.18, fade_in=0.04, fade_out=0.04)
    ).clip(0.0, 1.0)

    # Authored RPM (0..1 -> 4000..12500 RPM), throttle (0..1), and speed (m/s)
    # directly matching on-screen HUD & wheel LCD telemetry:
    #   22.1..24.9: grid idle + gentle throttle warm-up blips
    #   24.9..27.5: 4 lights building launch revs (5,200 -> 10,200 RPM)
    #   27.5..30.8: wet rear-3/4 cruise ~250 km/h (69 m/s) in 6th gear
    #   30.8..34.5: onboard wet LCD: 268->277 km/h G6 -> brake & 6->5 (33.75) -> 5->4 (34.22) -> 198 km/h
    #   34.5..36.9: T-cam dry: 141 km/h G3 -> 3->4 (34.62) -> 4->5 (35.38) -> 5->6 (36.12) -> 262 km/h
    #   36.9..42.2: Cockpit dry: 265 km/h G6 -> brake & 6->5 (38.12), 5->4 (38.40), 4->3 (38.68), 3->2 (39.42)
    #               -> apex 93-90 km/h (Pit Wall open 39.57..41.07) -> exit accel 90->118 km/h G2
    #   42.2..42.93: Chase dry: 172 km/h G5 straight at barrier -> brief lift -> impact 42.933 s!
    rn_pts = [
        (0.00, 0.08),
        # Silverstone grid idle + subtle driver warm-up blips
        (22.10, 0.09), (22.75, 0.11), (23.05, 0.24), (23.40, 0.10),
        (24.15, 0.12), (24.40, 0.14), (24.90, 0.18),
        # Red lights building launch revs
        (25.10, 0.30), (25.95, 0.38), (26.15, 0.50), (26.50, 0.58),
        (26.95, 0.68), (27.15, 0.76), (27.48, 0.78),
        # Wet rear-3/4 tracking shot (steady part-throttle ~250 km/h in 6th)
        (27.52, 0.64), (28.50, 0.67), (29.20, 0.63), (29.80, 0.68), (30.80, 0.71),
        # Onboard wet (wheel LCD: 268 -> 277 km/h G6, then braking downshifts)
        (30.86, 0.72), (31.45, 0.74), (32.00, 0.76), (32.60, 0.78), (33.30, 0.80),
        (33.48, 0.76), (33.74, 0.64),
        (33.76, 0.81), (34.00, 0.72), (34.21, 0.61),   # 6 -> 5 at 33.75 s
        (34.23, 0.79), (34.48, 0.66),                 # 5 -> 4 at 34.22 s
        # Driven T-cam (HUD: 141 G3 -> 154..184 G4 -> 197..224 G5 -> 234..262 G6)
        (34.51, 0.82), (34.61, 0.94),
        (34.64, 0.58), (35.00, 0.74), (35.37, 0.94),  # 3 -> 4 at 34.62 s
        (35.40, 0.64), (35.75, 0.79), (36.11, 0.94),  # 4 -> 5 at 35.38 s
        (36.14, 0.67), (36.50, 0.78), (36.89, 0.90),  # 5 -> 6 at 36.12 s
        # Driven Cockpit (HUD: 265 G6 -> heavy braking down to 90 km/h G2 -> exit 118 km/h G2)
        (37.02, 0.91), (37.25, 0.81), (37.50, 0.71), (37.75, 0.62), (38.11, 0.50),
        (38.13, 0.76), (38.39, 0.60),                 # 6 -> 5 at 38.12 s
        (38.41, 0.79), (38.67, 0.62),                 # 5 -> 4 at 38.40 s
        (38.69, 0.80), (39.00, 0.66), (39.25, 0.56), (39.41, 0.48),  # 4 -> 3 at 38.68 s
        (39.43, 0.74), (39.75, 0.64), (40.00, 0.58),  # 3 -> 2 at 39.42 s
        (40.50, 0.55), (41.00, 0.51),                 # Corner apex during Pit Wall open
        (41.25, 0.60), (41.50, 0.69), (41.75, 0.78), (42.15, 0.83),  # Exit accel in G2
        # Driven Chase (HUD: 172 -> 171 km/h G5 straight into barrier)
        (42.18, 0.67), (42.84, 0.66), (42.92, 0.56),
        (42.95, 0.14), (43.30, 0.02), (52.00, 0.02),
    ]
    thr_pts = [
        (0.00, 0.05),
        # Grid idle + subtle blip + launch rev hold
        (22.10, 0.06), (22.90, 0.08), (23.02, 0.36), (23.22, 0.07),
        (24.85, 0.10), (25.10, 0.32), (26.05, 0.48), (26.55, 0.65), (27.46, 0.75),
        # Heavy rain steady part-throttle behind Safety Car
        (27.54, 0.56), (28.90, 0.58), (29.25, 0.40), (29.65, 0.60),
        (30.85, 0.64), (33.32, 0.66),
        # Braking into wet corner
        (33.42, 0.04), (34.48, 0.04),
        # Dry T-cam full-throttle blast
        (34.52, 0.98), (36.98, 0.96),
        # Cockpit heavy braking into corner
        (37.06, 0.02), (39.40, 0.03),
        # Corner apex modulation during Pit Wall open
        (39.65, 0.24), (40.30, 0.28), (40.95, 0.32),
        # Corner exit throttle back ON
        (41.12, 0.86), (42.15, 0.94),
        # Chase run to barrier -> brief lift right before impact
        (42.18, 0.82), (42.82, 0.78), (42.86, 0.06), (42.94, 0.00), (52.00, 0.00),
    ]
    speed_pts = [
        (0.00, 0.0), (27.49, 0.0),
        # Wet Silverstone behind Safety Car (m/s)
        (27.51, 68.0), (30.80, 73.0), (30.85, 74.4), (32.00, 75.8), (33.30, 76.9),
        (34.00, 65.3), (34.48, 55.0),
        # Dry Zandvoort driven HUD (exact km/h / 3.6)
        (34.51, 39.2), (34.75, 42.8), (35.00, 46.9), (35.25, 51.1), (35.50, 54.7),
        (35.75, 58.6), (36.00, 62.2), (36.25, 65.0), (36.50, 68.1), (36.75, 71.1),
        (37.00, 73.6), (37.25, 68.9), (37.50, 63.9), (37.75, 58.9), (38.00, 53.9),
        (38.25, 47.2), (38.50, 41.1), (38.75, 36.7), (39.00, 33.3), (39.25, 30.6),
        (39.50, 28.6), (39.75, 27.2), (40.00, 26.4), (40.50, 25.8), (41.00, 25.0),
        (41.25, 26.9), (41.50, 29.2), (41.75, 31.7), (42.00, 32.8), (42.15, 33.6),
        (42.18, 47.8), (42.92, 47.5),
        # Impact slowdown across grass to rest
        (42.96, 10.6), (43.25, 8.9), (43.65, 1.5), (43.85, 0.0), (52.00, 0.0),
    ]

    rn = curve_from_points(rn_pts, smooth_tc=0.012)
    thr = curve_from_points(thr_pts, smooth_tc=0.010)
    speed_ms = curve_from_points(speed_pts, smooth_tc=0.015)

    # Exact gearshifts verified against wheel LCD & bottom-right HUD
    shifts = [
        # Wet onboard braking downshifts
        (33.75, -1),  # 6 -> 5
        (34.22, -1),  # 5 -> 4
        # Driven T-cam full-throttle upshifts
        (34.62, +1),  # 3 -> 4
        (35.38, +1),  # 4 -> 5
        (36.12, +1),  # 5 -> 6
        # Driven Cockpit heavy braking downshifts
        (38.12, -1),  # 6 -> 5
        (38.40, -1),  # 5 -> 4
        (38.68, -1),  # 4 -> 3
        (39.42, -1),  # 3 -> 2
    ]
    # Lift-off wastegate flutters & overrun pops (matching js/audio.js:374-384)
    flutters = [
        (33.42, 0.62),  # Lift into wet corner
        (37.06, 0.88),  # Big lift at 265 km/h into braking zone
    ]
    pops = [
        (33.58, 0.55), (33.88, 0.45),
        (37.24, 0.72), (37.48, 0.65), (37.82, 0.52), (38.24, 0.48),
        (42.975, 0.95),  # Exhaust backfire flame visible on frames 2577-2580!
    ]

    bus_engine += render_player_engine(
        buffers, engine_meta, rn, thr, speed_ms, eng_level,
        shifts=shifts, flutters=flutters, pops=pops, rng=rng,
        cockpit_mix=cockpit_mix,
    )

    # ------------------------------------------------------------------
    # 4. TRAFFIC / GRID PACK (js/audio.js traffic() model)
    #    3 nearby grid cars idling & revving on Silverstone grid (22.1..27.5)
    #    + subtle Safety Car / pack cars ahead in heavy rain (27.5..34.5)
    # ------------------------------------------------------------------
    grid_gate = raised_cos_env(t, 22.08, 27.52, fade_in=0.22, fade_out=0.06)
    rain_pack_gate = raised_cos_env(t, 27.48, 34.52, fade_in=0.06, fade_out=0.06) * 0.42
    pack_specs = [
        # (pan, grid_dist, grid_rn_offset, rain_dist, rain_pan)
        (-0.42, 13.0, -0.02, 26.0, -0.18),
        (+0.38, 19.0, +0.03, 38.0, +0.22),
        (-0.15, 29.0, -0.04, 52.0, -0.05),
    ]
    for p_grid, d_grid, r_off, d_rain, p_rain in pack_specs:
        v_gate = np.maximum(grid_gate * 0.62, rain_pack_gate)
        v_dist = np.where(t < 27.50, d_grid, d_rain).astype(np.float32)
        # Slightly closer in wide front-grid overview (24.4..26.5)
        wide_m = (t >= 24.40) & (t < 26.50)
        v_dist[wide_m] = d_grid * 0.85
        v_pan = np.where(t < 27.50, p_grid, p_rain).astype(np.float32)
        v_rn = np.clip(rn + r_off, 0.04, 0.92).astype(np.float32)
        v_close = np.zeros(N_SAMPLES, dtype=np.float32)
        bus_traffic += render_traffic_voice(buffers, engine_meta, v_dist, v_pan, v_rn, v_close, v_gate, rng)

    # ------------------------------------------------------------------
    # 5. ENVIRONMENT (wind, tyres, grass/gravel slide) + RAIN & SPRAY BED
    # ------------------------------------------------------------------
    # Wind rush during moving race shots (27.5..43.2)
    wind_mult = curve_from_points([
        (0.00, 0.0), (27.46, 0.0), (27.55, 0.85),
        (30.80, 0.85), (30.88, 0.65),   # slightly sheltered in cockpit
        (34.46, 0.65), (34.54, 1.05),   # open T-cam wind rush
        (36.86, 1.05), (36.94, 0.72),   # cockpit wind
        (42.13, 0.72), (42.21, 0.95),   # chase run
        (42.94, 0.95), (43.30, 0.00), (52.00, 0.00),
    ], smooth_tc=0.03)
    bus_env += render_wind(speed_ms, wind_mult, rng)

    # Tyre scrub & squeal during heavy braking/apex & pre-crash slide
    scrub_env = curve_from_points([
        (0.00, 0.0), (33.50, 0.0), (33.90, 0.22), (34.45, 0.25), (34.55, 0.0),
        (37.40, 0.0), (38.20, 0.26), (39.30, 0.42), (40.50, 0.36), (41.30, 0.30), (42.10, 0.05),
        (42.76, 0.08), (42.88, 0.72), (42.96, 0.85), (43.25, 0.0), (52.00, 0.0),
    ], smooth_tc=0.025)
    scrub_rate = (0.82 + 0.25 * scrub_env + 0.12 * np.clip(speed_ms / 80.0, 0.0, 1.0)).astype(np.float32)
    scrub_mono = render_loop_var(buffers["scrub"], scrub_rate, scrub_env > 1e-3, phase0=1200.0) * (LEVEL["scrub"] * scrub_env)
    bus_env[:, 0] += scrub_mono
    bus_env[:, 1] += scrub_mono

    squeal_env = curve_from_points([
        (0.00, 0.0), (42.78, 0.0), (42.87, 0.55), (42.94, 0.78), (43.08, 0.0), (52.00, 0.0),
    ], smooth_tc=0.015)
    sq_mono = render_loop_var(buffers["squeal"], np.full(N_SAMPLES, 1.02, dtype=np.float32), squeal_env > 1e-3, phase0=500.0) * (LEVEL["squeal"] * 1.45 * squeal_env)
    bus_env[:, 0] += sq_mono
    bus_env[:, 1] += sq_mono

    # Grass & gravel slide right after barrier impact (42.93..43.75 s)
    grass_env = curve_from_points([
        (0.00, 0.0), (42.92, 0.0), (42.96, 0.92), (43.35, 0.55), (43.75, 0.0), (52.00, 0.0),
    ], smooth_tc=0.02)
    gr_mono = render_loop_var(buffers["grass"], np.full(N_SAMPLES, 0.92, dtype=np.float32), grass_env > 1e-3, phase0=800.0) * (LEVEL["grass"] * 1.15 * grass_env)
    gv_mono = render_loop_var(buffers["gravel"], np.full(N_SAMPLES, 0.88, dtype=np.float32), grass_env > 1e-3, phase0=3200.0) * (LEVEL["gravel"] * 0.45 * grass_env)
    bus_env[:, 0] += gr_mono * 0.9 + gv_mono * 1.1
    bus_env[:, 1] += gr_mono * 1.1 + gv_mono * 0.9

    # Synthesised heavy rain + tyre spray wash + visor droplets (27.50..34.50 s)
    rain_bed = curve_from_points([
        (0.00, 0.00), (27.46, 0.00), (27.56, 0.24),
        (30.79, 0.24), (30.88, 0.19),   # slightly damped inside onboard helmet
        (34.45, 0.19), (34.53, 0.00), (52.00, 0.00),
    ], smooth_tc=0.03)
    spray_bed = curve_from_points([
        (0.00, 0.00), (27.46, 0.00), (27.56, 0.44),   # huge rooster-tail spray behind rear tyres!
        (30.79, 0.46), (30.88, 0.28),                 # onboard: spray slightly further back
        (33.40, 0.29), (34.44, 0.21),                 # slows slightly under braking
        (34.53, 0.00), (52.00, 0.00),
    ], smooth_tc=0.03)
    spray_fc = curve_from_points([
        (0.00, 1400.0), (27.50, 1850.0), (30.80, 1950.0), (30.90, 1550.0), (33.30, 1650.0), (34.50, 1300.0), (52.00, 1300.0),
    ], smooth_tc=0.04)
    onboard_rain = raised_cos_env(t, 30.83, 34.50, fade_in=0.06, fade_out=0.05)
    bus_env += render_rain_and_spray(rain_bed, spray_bed, spray_fc, onboard_rain, rng)

    # ------------------------------------------------------------------
    # 6. RACE & CRASH SFX (exact verified frames)
    # ------------------------------------------------------------------
    # Silverstone start lights (exact lamp illumination frames from pixel audit:
    # f=1497=24.950s Light 2, f=1563=26.050s Light 3, f=1622=27.033s Light 4;
    # Light 1 is already lit on the gantry entry cut at 24.900s).
    add_shot(bus_sfx, buffers["light"], 24.950, gain=LEVEL["light"] * 1.15, rate=1.00)
    add_shot(bus_sfx, buffers["light"], 26.050, gain=LEVEL["light"] * 1.18, rate=1.00)
    add_shot(bus_sfx, buffers["light"], 27.033, gain=LEVEL["light"] * 1.22, rate=1.00)

    # Direct barrier impact at f=2576 (42.933 s): heavy thump + dual crunch + floor strike + tumbling debris
    t_imp = 42.933
    add_shot(bus_sfx, buffers["thump_a"],  t_imp,         gain=LEVEL["thump"] * 1.75,  rate=0.84, pan=0.00)
    add_shot(bus_sfx, buffers["crunch_a"], t_imp + 0.008, gain=LEVEL["crunch"] * 2.10, rate=0.95, pan=-0.16)
    add_shot(bus_sfx, buffers["bottom"],   t_imp + 0.016, gain=LEVEL["bottom"] * 1.40, rate=0.86, pan=0.05)
    add_shot(bus_sfx, buffers["thump_b"],  t_imp + 0.032, gain=LEVEL["thump"] * 0.95,  rate=0.78, pan=0.14)
    add_shot(bus_sfx, buffers["crunch_b"], t_imp + 0.048, gain=LEVEL["crunch"] * 1.65, rate=1.06, pan=0.22)
    add_shot(bus_sfx, buffers["kerb_hit"], t_imp + 0.180, gain=LEVEL["kerb_hit"] * 0.75, rate=0.82, pan=-0.30)
    add_shot(bus_sfx, buffers["crunch_a"], t_imp + 0.340, gain=LEVEL["crunch"] * 0.65, rate=1.18, pan=-0.38, lp_hz=4500.0)

    # Chequered flag / classification arrival sting at 46.500 s
    add_shot(bus_sfx, buffers["chequered"], 46.500, gain=LEVEL["chequered"] * 1.15, rate=1.00, pan=0.0)

    # ------------------------------------------------------------------
    # 7. GRANDSTAND CROWD BEDS & REACTIONS (where grandstands are in shot)
    # ------------------------------------------------------------------
    # Silverstone grid grandstands (22.10..27.50 s)
    add_shot(bus_crowd, buffers["crowd_small_a"], 22.12, gain=LEVEL["crowd"] * 0.68, rate=0.98, pan=-0.22)
    add_shot(bus_crowd, buffers["crowd_small_b"], 24.42, gain=LEVEL["crowd"] * 0.72, rate=1.01, pan=+0.22)
    add_shot(bus_crowd, buffers["crowd_big_a"],   24.90, gain=LEVEL["crowd"] * 0.52, rate=0.99, pan=0.00, lp_hz=4200.0)
    # Damp Silverstone grid crowd cleanly at the 27.50 s cut to heavy rain
    grid_crowd_fade = curve_from_points([(0.0, 1.0), (27.45, 1.0), (27.58, 0.20), (28.00, 0.0), (34.50, 0.0), (34.55, 1.0), (52.0, 1.0)])
    bus_crowd *= grid_crowd_fade[:, None]

    # Zandvoort grandstands visible in cockpit braking (38.0..41.5 s) -> faint distant atmosphere
    add_shot(bus_crowd, buffers["crowd_small_a"], 37.80, gain=LEVEL["crowd"] * 0.32, rate=1.00, pan=-0.35, lp_hz=2800.0)

    # Big crowd gasp / reaction right after the Turn 1 barrier crash (43.12..46.50 s)
    add_shot(bus_crowd, buffers["crowd_big_b"],   43.12, gain=LEVEL["crowd"] * 1.10, rate=0.97, pan=-0.12)
    add_shot(bus_crowd, buffers["crowd_small_b"], 43.35, gain=LEVEL["crowd"] * 0.65, rate=1.02, pan=+0.25)

    # Celebratory grandstand cheer on Results arrival (46.52..51.8 s)
    add_shot(bus_crowd, buffers["crowd_big_a"],   46.52, gain=LEVEL["crowd"] * 0.62, rate=1.01, pan=0.00, lp_hz=5500.0)

    # Apply final clean fade-out to all non-music tails at 50.85..51.97 s
    end_fade = curve_from_points([(0.0, 1.0), (50.85, 1.0), (51.95, 0.0), (52.0, 0.0)], smooth_tc=0.02)
    bus_crowd *= end_fade[:, None]

    # ------------------------------------------------------------------
    # 8. BUS MIXING, COMPRESSION, -16 LUFS CALIBRATION & TRUE-PEAK CEILING
    # ------------------------------------------------------------------
    # Volumes tuned so menus (~-18 LUFS), grid (~-16 LUFS), rain/driven (~-14.5 LUFS),
    # impact/hold (~-16 LUFS), and results (~-16.5 LUFS) sit in one cohesive broadcast dynamic range.
    mix = (
        bus_music * 1.38
        + bus_ui * 1.18
        + bus_engine * 0.64
        + bus_traffic * 0.52
        + bus_env * 0.72
        + bus_sfx * 1.05
        + bus_crowd * 0.64
    )

    # Gentle bus compressor (js/audio.js:84-86)
    mix = bus_compressor(mix, thresh_db=-11.0, ratio=3.0, att_s=0.005, rel_s=0.18)

    # Calibrate integrated loudness to -16.0 LUFS, then enforce <= -1.2 dBTP true-peak ceiling
    cur_lufs, _, _ = measure_lufs(mix, SR)
    gain_db = -16.0 - cur_lufs
    mix = (mix * (10.0 ** (gain_db / 20.0))).astype(np.float32)
    mix = soft_limit(mix, ceil_db=-1.2)

    # Second micro-pass loudness check if limiting pulled LUFS slightly below target
    cur_lufs2, _, _ = measure_lufs(mix, SR)
    if abs(cur_lufs2 - (-16.0)) > 0.25:
        corr = float(np.clip(-16.0 - cur_lufs2, -2.0, 2.0))
        mix = soft_limit((mix * (10.0 ** (corr / 20.0))).astype(np.float32), ceil_db=-1.2)

    # Exact zero-click boundary fade-in (12 ms) and fade-out (25 ms)
    n_fi = int(round(0.012 * SR))
    n_fo = int(round(0.025 * SR))
    mix[:n_fi] *= np.linspace(0.0, 1.0, n_fi, dtype=np.float32)[:, None]
    mix[-n_fo:] *= np.linspace(1.0, 0.0, n_fo, dtype=np.float32)[:, None]

    markers = [
        (4.40, "NewCareer"),
        (8.36, "SignPPLX"),
        (15.43, "SidepodLogo"),
        (21.00, "Weekend"),
        (22.10, "GridDolly"),
        (24.95, "Lights"),
        (27.50, "HeavyRain"),
        (30.83, "WetOnboard"),
        (34.50, "DrivenTCam"),
        (36.90, "Cockpit"),
        (39.57, "PitWall"),
        (42.17, "Chase"),
        (42.93, "IMPACT"),
        (46.50, "Results"),
        (50.20, "Standings"),
    ]
    return mix, markers


def add_doppler_passby(
    bus: np.ndarray,
    buffers: dict[str, np.ndarray],
    engine_meta: dict,
    t: np.ndarray,
    t_apex: float,
    t_start: float,
    t_end: float,
    v_ms: float,
    d_min: float,
    rn_val: float,
    dir_sign: float,
    gain_mult: float,
    rng: np.random.Generator,
) -> None:
    """Render a physically accurate trackside TV Doppler pass-by via js/audio.js traffic()."""
    gate = raised_cos_env(t, t_start, t_end, fade_in=0.10, fade_out=0.12) * gain_mult
    s = v_ms * (t - t_apex)
    dist = np.sqrt(s * s + d_min * d_min).astype(np.float32)
    closing = (-v_ms * s / np.maximum(dist, 0.5)).astype(np.float32)
    pan = np.clip(dir_sign * (s / (dist + 4.0)), -0.95, 0.95).astype(np.float32)
    rn = np.full(len(t), rn_val, dtype=np.float32)
    bus += render_traffic_voice(buffers, engine_meta, dist, pan, rn, closing, gate, rng)


# ---------------------------------------------------------------------------
# Final 66.00 s 11-Beat Demo Soundtrack (Candidate 23, 3,960 frames @ 60 fps)
# All cues cleanly grouped in FINAL_CUES for rapid frame-accurate lock-in.
# ---------------------------------------------------------------------------

FINAL_CUES = {
    "duration_s": 66.000,
    # Beat 1 (0.00-4.00): Title showroom -> click New career (f232 = 3.867s)
    "b1_new_career": 3.867,
    # Beat 2 (4.00-8.00): Career setup -> Ferrari (f328) -> Hub (f382) -> Perplexity terms (f410) -> Sign (f472)
    "b2_choose_team": 4.450,
    "b2_pick_ferrari": 5.467,
    "b2_career_settings": 5.950,
    "b2_start_career": 6.367,
    "b2_open_terms": 6.833,
    "b2_accept_terms": 7.350,
    "b2_sign_deal": 7.867,
    # Beat 3 (8.00-13.50): Helmet crown -> Driver drag (f648 = 10.80s) -> Car
    "b3_click_driver": 10.350,
    "b3_drag_start": 10.800,
    "b3_click_car": 13.350,
    # Beat 4 (13.50-19.50): Sidepod Perplexity (f858 = 14.30s) -> Front 3/4 -> Side -> Top
    "b4_pick_sidepod": 13.800,
    "b4_place_pplx": 14.300,
    "b4_side_angle": 16.030,
    "b4_top_angle": 18.030,
    # Beat 5 (19.50-25.50): Silverstone Weekend -> Grid Dolly -> Start -> 5 Red Lights -> LIGHTS OUT (f1386 = 23.100s) -> Chase T1
    "b5_weekend": 19.520,
    "b5_click_watch": 20.120,
    "b5_grid_start": 20.250,
    "b5_click_start": 22.000,
    "b5_lights_start": 22.500,
    "b5_red_lights": [22.520],           # all 5 red lights burning on gantry cut at 22.50s
    "b5_lights_out": 23.100,             # exact f1386 LIGHTS OUT from capture-report.json
    "b5_chase_t1": 24.500,
    # Beat 6 (25.50-33.00): Push + Box call -> 3/4 Pit box limiter -> Wheel guns -> Release
    "b6_start": 25.500,
    "b6_click_push": 25.850,
    "b6_click_box": 26.350,
    "b6_click_tyre": 26.900,
    "b6_confirm_box": 27.380,
    "b6_pit_cut": 27.670,
    "b6_pit_stop": 29.350,
    "b6_guns_off": 29.550,
    "b6_guns_on": 30.850,
    "b6_pit_release": 31.850,
    "b6_limiter_off": 32.650,
    # Beat 7 (33.00-39.50): Silverstone Heavy Rain (SC wet pace G2->G1) -> Thunder -> Onboard Cockpit
    "b7_rain_start": 33.000,
    "b7_lightning_thunder": 34.250,
    "b7_onboard_cut": 36.000,
    # Beat 8 (39.50-44.50): Marina Bay Singapore Night -> TV pass-by (apex 41.50s) -> Helicopter
    "b8_sg_tv": 39.500,
    "b8_sg_heli": 42.000,
    # Beat 9 (44.50-49.50): Spa-Francorchamps -> Chase Eau Rouge/Raidillon -> TV Raidillon pack (apex 47.80s)
    "b9_spa_chase": 44.500,
    "b9_eau_rouge_comp": 45.350,
    "b9_spa_tv": 47.000,
    # Beat 10 (49.50-60.50): Live Drive Zandvoort -> T-cam -> Cockpit + Pit Wall -> Chase Tarzan Crash (f3425 = 57.083s)
    "b10_tcam": 49.500,
    "b10_cockpit": 51.700,
    "b10_pitwall_open": 54.450,
    "b10_pitwall_close": 55.700,
    "b10_chase": 56.300,
    "b10_impact": 57.083,                # exact f3425 Tarzan barrier impact (171 km/h)
    # Beat 11 (60.50-66.00): Chequered Flag Chase (crossing 61.45s) -> Race Results -> Standings Finale
    "b11_chequered_cut": 60.500,
    "b11_chequered_cross": 61.450,       # exact gantry crossing frame
    "b11_results_modal": 61.800,
    "b11_click_continue": 64.250,        # exact Results -> Standings click
    "b11_standings": 64.300,
}


def render_final_66s(
    buffers: dict[str, np.ndarray],
    engine_meta: dict,
    duration_s: float = 66.000,
    ceil_db: float = -1.75,
    cues: dict | None = None,
) -> tuple[np.ndarray, list[tuple[float, str]], dict]:
    """Assemble the complete 66.00 s 11-beat soundtrack from the game's audio packs (post-assembled)."""
    C = dict(FINAL_CUES)
    if cues:
        C.update(cues)
    n_samples = int(round(duration_s * SR))
    rng = np.random.default_rng(2026066)
    t = np.arange(n_samples, dtype=np.float64) / SR

    bus_music = np.zeros((n_samples, 2), dtype=np.float32)
    bus_ui = np.zeros((n_samples, 2), dtype=np.float32)
    bus_engine = np.zeros((n_samples, 2), dtype=np.float32)
    bus_traffic = np.zeros((n_samples, 2), dtype=np.float32)
    bus_env = np.zeros((n_samples, 2), dtype=np.float32)
    bus_sfx = np.zeros((n_samples, 2), dtype=np.float32)
    bus_crowd = np.zeros((n_samples, 2), dtype=np.float32)

    t_grid = C["b5_grid_start"]
    t_lo = C["b5_lights_out"]
    t_pit = C["b6_pit_cut"]
    t_pit_stop = C["b6_pit_stop"]
    t_pit_rel = C["b6_pit_release"]
    t_rain = C["b7_rain_start"]
    t_rain_ob = C["b7_onboard_cut"]
    t_sg_tv = C["b8_sg_tv"]
    t_sg_heli = C["b8_sg_heli"]
    t_spa_ch = C["b9_spa_chase"]
    t_spa_tv = C["b9_spa_tv"]
    t_z_tc = C["b10_tcam"]
    t_z_ck = C["b10_cockpit"]
    t_pw_in = C["b10_pitwall_open"]
    t_pw_out = C["b10_pitwall_close"]
    t_z_ch = C["b10_chase"]
    t_imp = C["b10_impact"]
    t_cheq = C["b11_chequered_cut"]
    t_res = C["b11_results_modal"]
    t_std = C["b11_standings"]

    # ------------------------------------------------------------------
    # 1. MUSIC BED: Kevin MacLeod CC BY 4.0 per assets/audio/CREDITS.md
    #    - "Black Vortex" (mus_menu): subtle opener & showroom bed, ducks well
    #      under all on-track action (never stops dead, never louder than effects)
    #    - "Inspired" (mus_results): smooth crossfade at Results modal, clean fade-out
    # ------------------------------------------------------------------
    mus_menu_48 = loop_stereo_bed(resample_44k_to_48k(buffers["mus_menu"]), n_samples)
    mus_res_48 = resample_44k_to_48k(buffers["mus_results"])

    menu_gain = curve_from_points([
        (0.000, 0.00),
        (0.550, 0.72),               # clean subtle studio opener (~-20.5 LUFS, never louder than UI clicks)
        (13.500, 0.72),
        (18.000, 0.80),              # gentle build across Car CAD top angle
        (19.500, 0.84),              # into Silverstone Race Weekend
        (20.150, 0.70),
        (20.750, 0.13),              # smooth duck well under Silverstone grid & race
        (t_lo - 0.10, 0.09),         # stay subtle under lights out & launch
        (t_pit, 0.08),               # subtle under pit stop wheel guns
        (t_rain, 0.09),              # subtle under heavy rain & thunder
        (t_sg_tv, 0.15),             # subtle night pulse under Singapore
        (t_spa_ch, 0.10),            # subtle under Spa Eau Rouge
        (t_z_tc, 0.08),              # subtle under driven race
        (t_imp - 0.10, 0.07),
        (t_imp + 0.15, 0.05),        # step cleanly out of the way of Tarzan impact
        (t_imp + 1.40, 0.17),        # restrained tension breath on post-crash settle
        (t_cheq - 0.15, 0.15),
        (t_cheq + 0.15, 0.07),       # step back for Chequered Flag crossing
        (t_res - 0.25, 0.08),
        (t_res + 0.45, 0.00),        # crossfade smoothly into mus_results
        (duration_s, 0.00),
    ], n=n_samples, smooth_tc=0.04)
    # Raised-cosine intro fade over first 0.55 s
    m_in = t <= 0.55
    menu_gain[m_in] = (0.72 * (0.5 - 0.5 * np.cos(np.pi * t[m_in] / 0.55))).astype(np.float32)
    bus_music += mus_menu_48 * (LEVEL["mus_menu"] * menu_gain[:, None])

    # Results music ("Inspired") crossfading in at Race Results modal -> clean resolve & fade-out
    res_start_s = max(0.0, t_res - 0.20)
    res_start_i = int(round(res_start_s * SR))
    res_len = n_samples - res_start_i
    res_bed = loop_stereo_bed(mus_res_48, res_len)
    res_env = curve_from_points([
        (0.000, 0.00),
        (res_start_s, 0.00),
        (t_res + 0.45, 0.86),        # tasteful resolving level (below Continue click)
        (duration_s - 1.35, 0.86),
        (duration_s - 0.03, 0.00),
        (duration_s, 0.00),
    ], n=n_samples, smooth_tc=0.025)
    t_fo0 = duration_s - 1.35
    t_fo1 = duration_s - 0.03
    m_out = (t >= t_fo0) & (t <= t_fo1)
    u_out = (t_fo1 - t[m_out]) / (t_fo1 - t_fo0)
    res_env[m_out] = (0.86 * (0.5 - 0.5 * np.cos(np.pi * np.clip(u_out, 0.0, 1.0)))).astype(np.float32)
    res_env[t > t_fo1] = 0.0
    bus_music[res_start_i:] += res_bed * (LEVEL["mus_results"] * res_env[res_start_i:, None])

    # ------------------------------------------------------------------
    # 2. CRISP UI CLICKS ON MENU, STRATEGY & RESULTS INTERACTIONS
    # ------------------------------------------------------------------
    ui_events = [
        # Beat 1
        (C["b1_new_career"],     "ui_confirm", 1.42, 1.00),
        # Beat 2
        (C["b2_choose_team"],    "ui_click",   1.28, 1.00),
        (C["b2_pick_ferrari"],   "ui_click",   1.30, 1.02),
        (C["b2_career_settings"],"ui_click",   1.24, 0.99),
        (C["b2_start_career"],   "ui_confirm", 1.38, 1.00),
        (C["b2_open_terms"],     "ui_click",   1.28, 1.03),
        (C["b2_accept_terms"],   "ui_click",   1.28, 0.98),
        (C["b2_sign_deal"],      "ui_confirm", 1.54, 1.00),  # Deal-signed beat!
        # Beat 3
        (C["b3_click_driver"],   "ui_click",   1.30, 1.00),
        (C["b3_drag_start"],     "ui_move",    0.95, 0.98),
        (C["b3_click_car"],      "ui_click",   1.30, 1.02),
        # Beat 4
        (C["b4_pick_sidepod"],   "ui_click",   1.28, 1.04),
        (C["b4_place_pplx"],     "ui_confirm", 1.48, 1.00),  # Perplexity placed on sidepod!
        (C["b4_side_angle"],     "ui_move",    1.08, 0.98),
        (C["b4_top_angle"],      "ui_move",    1.08, 1.03),
        # Beat 5
        (C["b5_weekend"],        "ui_click",   1.30, 1.00),
        (C["b5_click_watch"],    "ui_confirm", 1.35, 1.00),
        (C["b5_click_start"],    "ui_confirm", 1.25, 1.00),
        # Beat 6: Push + Box + Tyre + Confirm
        (C["b6_click_push"],     "ui_click",   1.08, 1.02),
        (C["b6_click_box"],      "ui_click",   1.12, 1.00),
        (C["b6_click_tyre"],     "ui_click",   1.08, 1.04),
        (C["b6_confirm_box"],    "ui_confirm", 1.22, 1.00),
        # Beat 10: Pit Wall Tab open/close
        (t_pw_in,                "ui_click",   0.95, 1.04),
        (t_pw_out,               "ui_click",   0.90, 0.96),
        # Beat 11: Results -> Standings Continue
        (C["b11_click_continue"],"ui_confirm", 1.42, 1.00),
    ]
    for t_ev, key, gm, rt in ui_events:
        add_shot(bus_ui, buffers[key], t_ev, gain=LEVEL[key] * gm, rate=rt, pan=0.0)

    # Team radio confirmations on Box call and Pit Wall toggle
    add_shot(bus_sfx, buffers["radio"], C["b6_confirm_box"] + 0.04, gain=LEVEL["radio"] * 0.95, rate=1.00, pan=0.0)
    add_shot(bus_sfx, buffers["radio"], t_pw_in + 0.02, gain=LEVEL["radio"] * 0.65, rate=1.02, pan=0.0)

    # ------------------------------------------------------------------
    # 3. PLAYER POWER UNIT (js/audio.js playerEngine model)
    #    Active on focused car shots (Beats 5, 6, 7, 9a, 10); silent in menus,
    #    trackside TV/heli shots (Beats 8, 9b, 11a handled by traffic pass-bys),
    #    and after Tarzan crash stall.
    # ------------------------------------------------------------------
    eng_level = curve_from_points([
        (0.000, 0.00),
        (t_grid - 0.04, 0.00),
        (t_grid + 0.16, 0.62),            # Beat 5: close #44 grid dolly
        (22.46, 0.65),
        (22.54, 0.78),                    # Red lights rev build
        (t_lo, 0.94),                     # LIGHTS OUT explosive launch!
        (24.46, 0.94),
        (24.54, 0.92),                    # Chase into Turn 1
        (25.46, 0.92),
        (25.54, 0.76),                    # Beat 6: On-track Push/Box call
        (t_pit - 0.04, 0.76),
        (t_pit + 0.05, 0.78),             # 3/4 Pit box entry on pit limiter
        (t_pit_stop - 0.05, 0.62),        # Braking into box -> idle during tyre swap
        (t_pit_rel - 0.12, 0.56),
        (t_pit_rel + 0.06, 0.88),         # Pit release launch!
        (t_rain - 0.05, 0.86),
        (t_rain + 0.05, 0.66),            # Beat 7: Wet mirror chase (room for heavy spray + thunder)
        (t_rain_ob - 0.05, 0.66),
        (t_rain_ob + 0.05, 0.76),         # Beat 7b: Wet onboard cockpit
        (t_sg_tv - 0.05, 0.76),
        (t_sg_tv + 0.05, 0.00),           # Beat 8: Singapore TV + Heli (traffic voices!)
        (t_spa_ch - 0.05, 0.00),
        (t_spa_ch + 0.05, 0.95),          # Beat 9a: Spa Chase Eau Rouge / Raidillon
        (t_spa_tv - 0.05, 0.95),
        (t_spa_tv + 0.05, 0.00),          # Beat 9b: Spa TV Raidillon pack (traffic voices!)
        (t_z_tc - 0.05, 0.00),
        (t_z_tc + 0.05, 0.96),            # Beat 10a: Zandvoort Drive T-cam
        (t_z_ck - 0.05, 0.96),
        (t_z_ck + 0.05, 0.92),            # Beat 10b: Zandvoort Drive Cockpit
        (t_z_ch - 0.05, 0.92),
        (t_z_ch + 0.05, 0.90),            # Beat 10c: Zandvoort Chase approach
        (t_imp, 0.90),
        (t_imp + 0.04, 0.54),             # Instant impact shock drop
        (t_imp + 0.28, 0.16),             # Sputter / stall
        (t_imp + 0.48, 0.00),             # Engine OFF
        (t_cheq - 0.04, 0.00),
        (t_cheq + 0.06, 0.86),            # Beat 11a: Chase cam behind winner blasting under finish gantry!
        (t_res - 0.05, 0.86),
        (t_res + 0.08, 0.00),             # Clean fade out on Race Results modal
        (duration_s, 0.00),
    ], n=n_samples, smooth_tc=0.014)

    # Cockpit perspective warmth blend (Beat 7b wet onboard & Beat 10b Zandvoort cockpit)
    cockpit_mix = (
        raised_cos_env(t, t_rain_ob - 0.02, t_sg_tv + 0.02, fade_in=0.04, fade_out=0.04)
        + raised_cos_env(t, t_z_ck - 0.02, t_z_ch + 0.02, fade_in=0.04, fade_out=0.04)
    ).clip(0.0, 1.0)

    # Pit-lane speed limiter envelope (15 Hz chop on entry 27.67..29.15 & release 32.10..32.65)
    limiter_env = (
        raised_cos_env(t, t_pit + 0.02, t_pit_stop - 0.20, fade_in=0.05, fade_out=0.08)
        + raised_cos_env(t, t_pit_rel + 0.22, C["b6_limiter_off"], fade_in=0.04, fade_out=0.04)
    ).clip(0.0, 1.0)

    rn_pts = [
        (0.00, 0.08),
        # Beat 5: Silverstone grid idle + warm-up blip -> 5 lights launch rev build -> EXACT LIGHTS OUT (23.10s) launch!
        (t_grid, 0.10), (20.90, 0.12), (21.15, 0.28), (21.48, 0.11), (22.25, 0.18),
        (22.52, 0.44), (22.84, 0.66), (t_lo - 0.03, 0.80),
        (t_lo + 0.05, 0.52), (t_lo + 0.42, 0.94),                 # 1st gear launch
        (t_lo + 0.45, 0.62), (t_lo + 0.88, 0.95),                 # 1->2
        (t_lo + 0.91, 0.66), (24.48, 0.95),                       # 2->3
        (24.51, 0.68), (25.02, 0.95),                             # 3->4 (Chase T1)
        (25.05, 0.70), (25.49, 0.82),                             # 4->5
        # Beat 6a: Strategy call on-track chase
        (25.52, 0.76), (26.50, 0.82), (27.20, 0.78), (t_pit - 0.02, 0.74),
        # Beat 6b: Pit box entry on pit limiter -> braking to box idle -> wheel guns -> release!
        (t_pit + 0.02, 0.46), (28.70, 0.44), (29.12, 0.20), (t_pit_stop, 0.09),
        (30.40, 0.09), (31.55, 0.10), (31.72, 0.36), (t_pit_rel, 0.56),
        (t_pit_rel + 0.22, 0.48), (C["b6_limiter_off"] - 0.02, 0.48),
        (C["b6_limiter_off"] + 0.05, 0.74), (32.98, 0.90),        # pit exit accel
        # Beat 7: Silverstone Heavy Rain behind Safety Car (wet crawl: G2 -> G1 on wheel LCD!)
        (t_rain + 0.02, 0.46), (34.40, 0.50), (35.20, 0.44), (t_rain_ob - 0.02, 0.47),
        (t_rain_ob + 0.02, 0.46), (36.55, 0.42),
        (36.70, 0.34), (36.73, 0.52),                             # G2 -> G1 safety-car wet downshift
        (37.60, 0.46), (38.50, 0.42), (39.48, 0.44),              # steady G1 wet modulation
        # Beat 8 (silent player engine; traffic voices active)
        (t_sg_tv + 0.05, 0.10), (t_spa_ch - 0.05, 0.10),
        # Beat 9a: Spa Chase plunging into Eau Rouge & climbing Raidillon!
        (t_spa_ch + 0.02, 0.80), (45.20, 0.88), (45.74, 0.95),
        (45.77, 0.72), (46.54, 0.96),                             # 6->7 cresting Raidillon
        (46.57, 0.75), (46.98, 0.88),                             # 7->8 onto Kemmel
        # Beat 9b (silent player engine; traffic voices active)
        (t_spa_tv + 0.05, 0.10), (t_z_tc - 0.05, 0.10),
        # Beat 10a: Zandvoort Drive T-cam (137 -> 262 km/h, 3->4->5->6)
        (t_z_tc + 0.02, 0.80), (49.68, 0.94),
        (49.71, 0.58), (50.36, 0.94),                             # 3->4
        (50.39, 0.64), (51.05, 0.94),                             # 4->5
        (51.08, 0.67), (t_z_ck - 0.02, 0.91),                     # 5->6
        # Beat 10b: Zandvoort Drive Cockpit (G6 -> G4 -> G2 braking + Pit Wall open 54.45..55.70 + exit accel)
        (t_z_ck + 0.02, 0.91), (52.00, 0.84), (52.50, 0.66), (52.78, 0.52),
        (52.80, 0.76), (53.08, 0.60),                             # 6->5
        (53.10, 0.78), (53.80, 0.62),                             # 5->4 (visible G4 at 53.45..53.75!)
        (53.95, 0.50), (53.98, 0.74), (54.22, 0.54),              # 4->3
        (54.25, 0.72), (55.05, 0.52), (t_pw_out, 0.56),           # 3->2 (G2 during Pit Wall 54.45..55.70!)
        (55.90, 0.74), (t_z_ch - 0.02, 0.84),                     # Exit accel in G2
        # Beat 10c: Zandvoort Chase straight into Tarzan barrier -> IMPACT (57.083s) -> stall!
        (t_z_ch + 0.02, 0.68), (t_imp - 0.09, 0.67), (t_imp - 0.02, 0.56),
        (t_imp + 0.03, 0.14), (t_imp + 0.40, 0.02), (t_cheq - 0.04, 0.02),
        # Beat 11a: Zandvoort Chequered Flag Chase blasting across finish gantry at 61.45s!
        (t_cheq + 0.02, 0.82), (61.08, 0.95),
        (61.11, 0.74), (t_res - 0.02, 0.92),                      # 6->7 across finish line!
        (t_res + 0.10, 0.02), (duration_s, 0.02),
    ]

    thr_pts = [
        (0.00, 0.05),
        # Beat 5: Grid -> Launch
        (t_grid, 0.06), (21.02, 0.08), (21.14, 0.40), (21.32, 0.08), (22.30, 0.16),
        (22.52, 0.50), (22.84, 0.68), (t_lo - 0.04, 0.80), (t_lo + 0.02, 0.98), (25.49, 0.96),
        # Beat 6: Chase -> Pit box limiter -> Idle -> Release
        (25.52, 0.82), (t_pit - 0.03, 0.78),
        (t_pit + 0.02, 0.42), (28.75, 0.36), (29.05, 0.04), (t_pit_stop, 0.05),
        (31.55, 0.05), (31.72, 0.52), (t_pit_rel, 0.86), (t_pit_rel + 0.24, 0.55),
        (C["b6_limiter_off"] + 0.02, 0.95), (32.98, 0.94),
        # Beat 7: Heavy rain Safety Car wet modulation
        (t_rain + 0.02, 0.34), (35.50, 0.38), (36.50, 0.24),
        (36.75, 0.28), (38.30, 0.32), (39.48, 0.30),
        # Beat 8 (silent)
        (t_sg_tv + 0.05, 0.05), (t_spa_ch - 0.05, 0.05),
        # Beat 9a: Spa Eau Rouge flat out!
        (t_spa_ch + 0.02, 0.98), (t_spa_tv - 0.02, 0.98),
        # Beat 9b (silent)
        (t_spa_tv + 0.05, 0.05), (t_z_tc - 0.05, 0.05),
        # Beat 10a: Zandvoort T-cam full throttle
        (t_z_tc + 0.02, 0.98), (t_z_ck + 0.14, 0.96),
        # Beat 10b: Heavy braking -> apex modulation during Pit Wall -> exit blast
        (t_z_ck + 0.22, 0.02), (54.20, 0.03),
        (54.45, 0.24), (t_pw_out - 0.05, 0.36),
        (t_pw_out + 0.08, 0.88), (t_z_ch - 0.02, 0.94),
        # Beat 10c: Chase -> brief lift before Tarzan impact -> OFF
        (t_z_ch + 0.02, 0.82), (t_imp - 0.12, 0.78), (t_imp - 0.06, 0.06), (t_imp + 0.02, 0.00), (t_cheq - 0.04, 0.00),
        # Beat 11a: Chequered Flag full-throttle finish blast -> OFF
        (t_cheq + 0.02, 0.98), (t_res - 0.02, 0.98), (t_res + 0.08, 0.00), (duration_s, 0.00),
    ]

    speed_pts = [
        (0.00, 0.0), (t_lo, 0.0),
        # Beat 5: Launch 0 -> 260 km/h into T1 (hamV=85 m/s in capture-report!)
        (t_lo + 0.50, 28.0), (t_lo + 1.00, 50.0), (24.50, 68.0), (25.49, 82.0),
        # Beat 6: Chase -> Pit lane 80 km/h (22 m/s) -> Stop -> Pit exit 22 -> 42 m/s
        (25.52, 72.0), (t_pit - 0.03, 70.0),
        (t_pit + 0.02, 22.0), (28.75, 18.0), (t_pit_stop, 0.0),
        (t_pit_rel, 0.0), (t_pit_rel + 0.35, 22.0), (C["b6_limiter_off"], 22.0), (32.98, 42.0),
        # Beat 7: Silverstone heavy rain behind Safety Car (~32..26 m/s wet pace)
        (t_rain + 0.02, 34.0), (36.00, 30.0), (37.00, 26.0), (39.48, 28.0),
        # Beat 8 (TV / Heli)
        (t_sg_tv + 0.02, 0.0), (t_spa_ch - 0.02, 0.0),
        # Beat 9a: Spa Eau Rouge ~295-312 km/h (82-87 m/s)
        (t_spa_ch + 0.02, 81.0), (45.50, 84.0), (46.98, 87.0),
        # Beat 9b (TV)
        (t_spa_tv + 0.02, 0.0), (t_z_tc - 0.02, 0.0),
        # Beat 10: Zandvoort Drive T-cam -> Cockpit braking -> Chase 171 km/h -> Impact!
        (t_z_tc + 0.02, 38.0), (50.40, 54.0), (51.20, 66.0), (t_z_ck, 73.5),
        (52.80, 52.0), (53.40, 38.0), (54.10, 29.0), (55.10, 25.5), (t_z_ch - 0.02, 34.0),
        (t_z_ch + 0.02, 47.6), (t_imp - 0.02, 47.5),
        (t_imp + 0.04, 10.6), (t_imp + 0.38, 6.0), (t_imp + 0.90, 0.0), (t_cheq - 0.02, 0.0),
        # Beat 11a: Zandvoort Chequered Flag finish straight ~285 km/h (79 m/s)
        (t_cheq + 0.02, 74.0), (t_res - 0.02, 81.0), (t_res + 0.06, 0.0), (duration_s, 0.0),
    ]

    rn = curve_from_points(rn_pts, n=n_samples, smooth_tc=0.012)
    thr = curve_from_points(thr_pts, n=n_samples, smooth_tc=0.010)
    speed_ms = curve_from_points(speed_pts, n=n_samples, smooth_tc=0.015)

    shifts = [
        # Beat 5: Grid launch upshifts into Turn 1
        (t_lo + 0.43, +1), (t_lo + 0.89, +1), (24.49, +1), (25.03, +1),
        # Beat 7b: Wet safety-car G2->G1 downshift
        (36.71, -1),
        # Beat 9a: Spa Raidillon upshifts
        (45.75, +1), (46.55, +1),
        # Beat 10a: Zandvoort T-cam upshifts
        (49.69, +1), (50.37, +1), (51.06, +1),
        # Beat 10b: Zandvoort Cockpit heavy braking downshifts
        (52.79, -1), (53.09, -1), (53.96, -1), (54.23, -1),
        # Beat 11a: Chequered flag finish straight upshift
        (61.09, +1),
    ]
    flutters = [
        (36.50, 0.42),         # Lift behind safety car in rain
        (t_z_ck + 0.22, 0.88), # Big lift at 265 km/h into Zandvoort braking zone
    ]
    pops = [
        (36.68, 0.32),
        (t_z_ck + 0.40, 0.72), (t_z_ck + 0.68, 0.62), (t_z_ck + 1.02, 0.50),
        (t_imp + 0.042, 0.95),  # Exhaust backfire flame on Tarzan barrier impact
    ]

    bus_engine += render_player_engine(
        buffers, engine_meta, rn, thr, speed_ms, eng_level,
        shifts=shifts, flutters=flutters, pops=pops, rng=rng,
        cockpit_mix=cockpit_mix, limiter_env=limiter_env,
    )

    # ------------------------------------------------------------------
    # 4. TRAFFIC / PACK VOICES & TRACKSIDE TV DOPPLER PASS-BYS
    #    - Beat 5: Silverstone 22-car grid idling & explosive launch
    #    - Beat 7: Wet pack cars ahead in Silverstone rain
    #    - Beat 8a: Marina Bay Singapore floodlit TV Doppler pass-bys
    #    - Beat 8b: Singapore helicopter overhead lit street-circuit pack
    #    - Beat 9a/b: Spa Eau Rouge trailing pack + Raidillon TV sweeping pack
    #    - Beat 11a: Zandvoort Chequered Flag winner TV pass-by!
    # ------------------------------------------------------------------
    grid_gate = raised_cos_env(t, t_grid - 0.02, 25.52, fade_in=0.18, fade_out=0.08)
    rain_pack_gate = raised_cos_env(t, t_rain - 0.02, t_sg_tv + 0.02, fade_in=0.06, fade_out=0.06) * 0.40
    spa_chase_gate = raised_cos_env(t, t_spa_ch - 0.02, t_spa_tv + 0.02, fade_in=0.06, fade_out=0.06) * 0.46
    for p_grid, d_grid, r_off, d_rain, p_rain in [
        (-0.44, 12.0, -0.02, 28.0, -0.18),
        (+0.40, 17.5, +0.03, 40.0, +0.22),
        (-0.14, 26.0, -0.04, 54.0, -0.06),
    ]:
        v_gate = np.maximum(np.maximum(grid_gate * 0.72, rain_pack_gate), spa_chase_gate)
        v_dist = np.where(t < 25.55, d_grid, np.where(t < t_sg_tv, d_rain, d_grid * 1.65)).astype(np.float32)
        # Surge closer during 22-car grid launch (t_lo..25.50)
        launch_m = (t >= t_lo) & (t < 25.55)
        v_dist[launch_m] = d_grid * 0.85
        v_pan = np.where(t < 25.55, p_grid, p_rain).astype(np.float32)
        v_rn = np.clip(rn + r_off, 0.05, 0.94).astype(np.float32)
        v_close = np.zeros(n_samples, dtype=np.float32)
        bus_traffic += render_traffic_voice(buffers, engine_meta, v_dist, v_pan, v_rn, v_close, v_gate, rng)

    # Beat 8a: Marina Bay Singapore floodlit night TV trackside Doppler pass-bys (39.50..42.00)
    # Frames show cars approaching down the floodlit straight (39.5..41.2) -> Ferrari right under camera at 41.50s!
    add_doppler_passby(bus_traffic, buffers, engine_meta, t, t_apex=40.35, t_start=t_sg_tv - 0.02, t_end=41.65, v_ms=68.0, d_min=16.0, rn_val=0.84, dir_sign=+1.0, gain_mult=1.05, rng=rng)
    add_doppler_passby(bus_traffic, buffers, engine_meta, t, t_apex=41.50, t_start=39.65, t_end=t_sg_heli + 0.06, v_ms=72.0, d_min=6.8, rn_val=0.90, dir_sign=+1.0, gain_mult=1.42, rng=rng)
    add_doppler_passby(bus_traffic, buffers, engine_meta, t, t_apex=41.88, t_start=40.40, t_end=t_sg_heli + 0.08, v_ms=70.0, d_min=9.5, rn_val=0.85, dir_sign=+1.0, gain_mult=1.18, rng=rng)

    # Beat 8b: Marina Bay Singapore helicopter overhead pack (42.00..44.50)
    heli_gate = raised_cos_env(t, t_sg_heli - 0.03, t_spa_ch + 0.03, fade_in=0.08, fade_out=0.08)
    for idx_h, (p0, p1, d_h, rn_h) in enumerate([(-0.55, +0.45, 22.0, 0.84), (-0.15, +0.70, 29.0, 0.80), (-0.75, +0.10, 36.0, 0.77)]):
        u_h = np.clip((t - t_sg_heli) / max(t_spa_ch - t_sg_heli, 0.1), 0.0, 1.0).astype(np.float32)
        h_pan = (p0 + (p1 - p0) * u_h).astype(np.float32)
        h_dist = (d_h + 6.0 * np.sin(math.pi * u_h + idx_h)).astype(np.float32)
        h_rn = np.clip(rn_h + 0.06 * np.sin(2.5 * u_h + idx_h), 0.55, 0.92).astype(np.float32)
        h_close = (12.0 * np.cos(math.pi * u_h)).astype(np.float32)
        bus_traffic += render_traffic_voice(buffers, engine_meta, h_dist, h_pan, h_rn, h_close, heli_gate * 1.28, rng)

    # Beat 9b: Spa-Francorchamps Raidillon trackside TV sweeping full pack up the hill (47.00..49.50)
    # Frames show Ferrari hitting the kerb camera apex at 47.80s, followed by trailing pack climbing Raidillon!
    add_doppler_passby(bus_traffic, buffers, engine_meta, t, t_apex=47.80, t_start=t_spa_tv - 0.02, t_end=49.20, v_ms=80.0, d_min=8.2, rn_val=0.92, dir_sign=-1.0, gain_mult=1.28, rng=rng)
    add_doppler_passby(bus_traffic, buffers, engine_meta, t, t_apex=48.38, t_start=47.20, t_end=t_z_tc, v_ms=78.0, d_min=10.5, rn_val=0.88, dir_sign=-1.0, gain_mult=1.10, rng=rng)
    add_doppler_passby(bus_traffic, buffers, engine_meta, t, t_apex=48.95, t_start=47.80, t_end=t_z_tc + 0.05, v_ms=76.0, d_min=12.5, rn_val=0.86, dir_sign=-1.0, gain_mult=1.00, rng=rng)

    # Beat 11a: Zandvoort Chequered Flag Chase — subtle trailing rival car in pack (winner handled by bus_engine)
    add_doppler_passby(bus_traffic, buffers, engine_meta, t, t_apex=C["b11_chequered_cross"] + 0.15, t_start=t_cheq - 0.02, t_end=t_res + 0.08, v_ms=76.0, d_min=16.0, rn_val=0.86, dir_sign=+1.0, gain_mult=0.58, rng=rng)

    # ------------------------------------------------------------------
    # 5. ENVIRONMENT (wind, tyres, grass/gravel, heavy rain + spray + thunder)
    # ------------------------------------------------------------------
    wind_mult = curve_from_points([
        (0.00, 0.00), (t_lo + 0.25, 0.00), (24.50, 0.85), (27.60, 0.72),
        (t_pit + 0.05, 0.12), (t_rain - 0.05, 0.18),
        (t_rain + 0.06, 0.55), (t_rain_ob - 0.04, 0.55), (t_rain_ob + 0.06, 0.42),
        (t_sg_tv - 0.04, 0.42), (t_sg_tv + 0.05, 0.18),
        (t_sg_heli, 0.34), (t_spa_ch - 0.04, 0.34),   # light aerial wind under helicopter
        (t_spa_ch + 0.06, 1.05), (t_spa_tv - 0.04, 1.05), (t_spa_tv + 0.06, 0.20),
        (t_z_tc - 0.04, 0.20), (t_z_tc + 0.06, 1.02),
        (t_z_ck - 0.04, 1.02), (t_z_ck + 0.06, 0.72),
        (t_z_ch - 0.04, 0.72), (t_z_ch + 0.06, 0.94),
        (t_imp, 0.94), (t_imp + 0.35, 0.00),
        (t_cheq - 0.04, 0.00), (t_cheq + 0.06, 0.92), (t_res - 0.04, 0.92), (t_res + 0.08, 0.00),
        (duration_s, 0.00),
    ], n=n_samples, smooth_tc=0.03)
    # Provide aerial wind speed proxy during helicopter shot (42.0..44.5)
    wind_spd = np.where((t >= t_sg_heli) & (t < t_spa_ch), 46.0, speed_ms).astype(np.float32)
    bus_env += render_wind(wind_spd, wind_mult, rng)

    # Tyre scrub (launch chirp, pit release chirp, wet/dry braking, pre-crash slide)
    scrub_env = curve_from_points([
        (0.00, 0.0),
        (t_lo - 0.02, 0.0), (t_lo + 0.08, 0.42), (t_lo + 0.34, 0.0),         # Grid launch wheelspin
        (t_pit_rel - 0.02, 0.0), (t_pit_rel + 0.08, 0.38), (t_pit_rel + 0.28, 0.0),  # Pit box release chirp
        (38.45, 0.0), (38.90, 0.22), (39.45, 0.25), (39.55, 0.0),            # Wet braking
        (52.20, 0.0), (52.90, 0.28), (54.00, 0.42), (55.00, 0.34), (56.20, 0.05),  # Zandvoort braking/apex
        (t_imp - 0.22, 0.08), (t_imp - 0.06, 0.76), (t_imp + 0.04, 0.88), (t_imp + 0.32, 0.0),
        (duration_s, 0.0),
    ], n=n_samples, smooth_tc=0.022)
    scrub_rate = (0.82 + 0.25 * scrub_env + 0.12 * np.clip(speed_ms / 80.0, 0.0, 1.0)).astype(np.float32)
    scrub_mono = render_loop_var(buffers["scrub"], scrub_rate, scrub_env > 1e-3, phase0=1200.0) * (LEVEL["scrub"] * scrub_env)
    bus_env[:, 0] += scrub_mono
    bus_env[:, 1] += scrub_mono

    # Tyre lock-up squeal right before Tarzan impact
    squeal_env = curve_from_points([
        (0.00, 0.0), (t_imp - 0.18, 0.0), (t_imp - 0.07, 0.58), (t_imp + 0.01, 0.80), (t_imp + 0.16, 0.0), (duration_s, 0.0),
    ], n=n_samples, smooth_tc=0.015)
    sq_mono = render_loop_var(buffers["squeal"], np.full(n_samples, 1.02, dtype=np.float32), squeal_env > 1e-3, phase0=500.0) * (LEVEL["squeal"] * 1.48 * squeal_env)
    bus_env[:, 0] += sq_mono
    bus_env[:, 1] += sq_mono

    # Grass & gravel slide right after Tarzan barrier impact
    grass_env = curve_from_points([
        (0.00, 0.0), (t_imp - 0.01, 0.0), (t_imp + 0.03, 0.95), (t_imp + 0.45, 0.58), (t_imp + 0.92, 0.0), (duration_s, 0.0),
    ], n=n_samples, smooth_tc=0.02)
    gr_mono = render_loop_var(buffers["grass"], np.full(n_samples, 0.92, dtype=np.float32), grass_env > 1e-3, phase0=800.0) * (LEVEL["grass"] * 1.18 * grass_env)
    gv_mono = render_loop_var(buffers["gravel"], np.full(n_samples, 0.88, dtype=np.float32), grass_env > 1e-3, phase0=3200.0) * (LEVEL["gravel"] * 0.48 * grass_env)
    bus_env[:, 0] += gr_mono * 0.9 + gv_mono * 1.1
    bus_env[:, 1] += gr_mono * 1.1 + gv_mono * 0.9

    # Beat 7: Synthesised heavy rain + rooster-tail spray + visor drops + distant thunder (33.00..39.50)
    rain_bed = curve_from_points([
        (0.00, 0.00), (t_rain - 0.04, 0.00), (t_rain + 0.06, 0.19),
        (t_rain_ob - 0.04, 0.19), (t_rain_ob + 0.06, 0.15),
        (t_sg_tv - 0.05, 0.15), (t_sg_tv + 0.04, 0.00), (duration_s, 0.00),
    ], n=n_samples, smooth_tc=0.03)
    spray_bed = curve_from_points([
        (0.00, 0.00), (t_rain - 0.04, 0.00), (t_rain + 0.06, 0.32),
        (t_rain_ob - 0.04, 0.34), (t_rain_ob + 0.06, 0.21),
        (38.30, 0.22), (t_sg_tv - 0.05, 0.16), (t_sg_tv + 0.04, 0.00), (duration_s, 0.00),
    ], n=n_samples, smooth_tc=0.03)
    spray_fc = curve_from_points([
        (0.00, 1400.0), (t_rain, 1850.0), (t_rain_ob - 0.05, 1950.0), (t_rain_ob + 0.05, 1520.0), (38.30, 1600.0), (t_sg_tv, 1300.0), (duration_s, 1300.0),
    ], n=n_samples, smooth_tc=0.04)
    onboard_rain = raised_cos_env(t, t_rain_ob, t_sg_tv, fade_in=0.06, fade_out=0.05)
    bus_env += render_rain_and_spray(rain_bed, spray_bed, spray_fc, onboard_rain, rng)
    # Distant storm thunder rumble timed right after Beat 7 lightning flash
    thunder_sig = render_distant_thunder(n_samples, [(C["b7_lightning_thunder"], 0.44, -0.25)], rng)
    thunder_gate = raised_cos_env(t, t_rain, t_sg_tv, fade_in=0.04, fade_out=0.10)
    bus_env += thunder_sig * thunder_gate[:, None]

    # ------------------------------------------------------------------
    # 6. RACE, PIT STOP, EAU ROUGE, CRASH & CHEQUERED SFX
    # ------------------------------------------------------------------
    # Beat 5: Silverstone red lights -> LIGHTS OUT!
    for idx_l, t_rl in enumerate(C["b5_red_lights"]):
        add_shot(bus_sfx, buffers["light"], t_rl, gain=LEVEL["light"] * (1.18 + 0.03 * idx_l), rate=1.00)
    add_shot(bus_sfx, buffers["lights_out"], t_lo, gain=LEVEL["lights_out"] * 1.42, rate=1.00)

    # Beat 6: Pit lane limiter chime + staggered stereo wheel guns (guns off & guns on) + exit chime
    add_shot(bus_sfx, buffers["pit_limiter"], t_pit + 0.03, gain=LEVEL["pit_limiter"] * 1.15, rate=1.00)
    add_wheelgun_burst(bus_sfx, buffers, C["b6_guns_off"], rng, gain=1.28, pan_center=-0.08, count=3)
    add_wheelgun_burst(bus_sfx, buffers, C["b6_guns_on"],  rng, gain=1.32, pan_center=+0.08, count=3)
    add_shot(bus_sfx, buffers["pit_limiter"], C["b6_limiter_off"], gain=LEVEL["pit_limiter"] * 1.05, rate=1.06)

    # Beat 9a: Brief authentic floor bottoming scrape at Eau Rouge compression!
    add_shot(bus_sfx, buffers["bottom"], C["b9_eau_rouge_comp"], gain=LEVEL["bottom"] * 0.85, rate=1.08, pan=0.0)

    # Beat 10c: Direct Tarzan barrier impact at t_imp (dual thump + dual crunch + floor + debris tail)
    add_shot(bus_sfx, buffers["thump_a"],  t_imp,         gain=LEVEL["thump"] * 1.85,  rate=0.84, pan=0.00)
    add_shot(bus_sfx, buffers["crunch_a"], t_imp + 0.008, gain=LEVEL["crunch"] * 2.15, rate=0.95, pan=-0.16)
    add_shot(bus_sfx, buffers["bottom"],   t_imp + 0.016, gain=LEVEL["bottom"] * 1.45, rate=0.86, pan=0.05)
    add_shot(bus_sfx, buffers["thump_b"],  t_imp + 0.032, gain=LEVEL["thump"] * 0.98,  rate=0.78, pan=0.14)
    add_shot(bus_sfx, buffers["crunch_b"], t_imp + 0.048, gain=LEVEL["crunch"] * 1.70, rate=1.06, pan=0.22)
    add_shot(bus_sfx, buffers["kerb_hit"], t_imp + 0.180, gain=LEVEL["kerb_hit"] * 0.78, rate=0.82, pan=-0.30)
    add_shot(bus_sfx, buffers["crunch_a"], t_imp + 0.340, gain=LEVEL["crunch"] * 0.68, rate=1.18, pan=-0.38, lp_hz=4500.0)

    # Beat 11a: Chequered flag finish chime
    add_shot(bus_sfx, buffers["chequered"], C["b11_chequered_cross"], gain=LEVEL["chequered"] * 1.32, rate=1.00, pan=0.0)

    # ------------------------------------------------------------------
    # 7. GRANDSTAND CROWD BEDS & REACTIONS (timed to venue shots)
    # ------------------------------------------------------------------
    # Beat 5: Silverstone grid & launch roar
    add_shot(bus_crowd, buffers["crowd_small_a"], t_grid + 0.05, gain=LEVEL["crowd"] * 0.65, rate=0.98, pan=-0.22)
    add_shot(bus_crowd, buffers["crowd_big_a"],   t_lo - 0.05,   gain=LEVEL["crowd"] * 0.85, rate=1.01, pan=+0.10, lp_hz=4800.0)
    # Beat 6: Pit lane crowd murmur during Ferrari pit stop (gated cleanly at rain cut)
    add_shot(bus_crowd, buffers["crowd_small_b"], t_pit + 0.10,  gain=LEVEL["crowd"] * 0.58, rate=1.00, pan=+0.20, lp_hz=3600.0)
    # Beat 8: Marina Bay Singapore floodlit grandstands (gated to Beat 8)
    add_shot(bus_crowd, buffers["crowd_small_a"], t_sg_tv + 0.02, gain=LEVEL["crowd"] * 0.85, rate=1.02, pan=-0.18, lp_hz=4400.0)
    add_shot(bus_crowd, buffers["crowd_small_b"], t_sg_heli + 0.02, gain=LEVEL["crowd"] * 0.72, rate=0.98, pan=+0.20, lp_hz=3600.0)
    # Beat 9b: Spa Raidillon grandstands (gated to Beat 9b)
    add_shot(bus_crowd, buffers["crowd_big_a"],   t_spa_tv + 0.05, gain=LEVEL["crowd"] * 0.56, rate=0.99, pan=+0.18, lp_hz=3800.0)
    # Beat 10b/c: Zandvoort grandstands + big gasp/reaction on Tarzan crash
    add_shot(bus_crowd, buffers["crowd_small_a"], t_z_ck + 0.60, gain=LEVEL["crowd"] * 0.30, rate=1.00, pan=-0.32, lp_hz=2800.0)
    add_shot(bus_crowd, buffers["crowd_big_b"],   t_imp + 0.18,  gain=LEVEL["crowd"] * 1.12, rate=0.97, pan=-0.12)
    add_shot(bus_crowd, buffers["crowd_small_b"], t_imp + 0.42,  gain=LEVEL["crowd"] * 0.68, rate=1.02, pan=+0.24)
    # Beat 11: Chequered flag triumphant roar -> gentle settle across Results
    add_shot(bus_crowd, buffers["crowd_big_a"],   t_cheq + 0.05, gain=LEVEL["crowd"] * 0.86, rate=1.01, pan=0.00, lp_hz=5400.0)

    # Gate crowd cleanly at venue cuts so previous venues never bleed into rain or dry switches
    crowd_gate = curve_from_points([
        (0.00, 0.0), (t_grid - 0.02, 0.0), (t_grid + 0.12, 1.0),
        (t_rain - 0.06, 1.0), (t_rain + 0.06, 0.0),        # clean cut into Silverstone rain
        (t_sg_tv - 0.04, 0.0), (t_sg_tv + 0.08, 1.0),      # Singapore night grandstands
        (t_spa_ch - 0.05, 1.0), (t_spa_ch + 0.06, 0.25),   # focus on Spa chase engine
        (t_spa_tv - 0.05, 0.25), (t_spa_tv + 0.08, 1.0),   # Spa Raidillon TV grandstands
        (t_z_tc - 0.05, 1.0), (t_z_tc + 0.06, 0.35),
        (t_z_ck, 0.55), (t_imp, 0.40), (t_imp + 0.15, 1.0),
        (t_res + 0.20, 0.55), (duration_s - 1.35, 0.30), (duration_s - 0.05, 0.0), (duration_s, 0.0),
    ], n=n_samples, smooth_tc=0.02)
    bus_crowd *= crowd_gate[:, None]

    # ------------------------------------------------------------------
    # 8. BUS MIX, COMPRESSION, -16.0 LUFS CALIBRATION & TRUE-PEAK CEILING
    #    (ceil_db defaults to -1.75 dB so post-AAC 192k stays safely < -1.0 dBTP!)
    # ------------------------------------------------------------------
    music_scaled = bus_music * 1.18
    fx_scaled = (
        bus_ui * 1.32
        + bus_engine * 0.68
        + bus_traffic * 0.66
        + bus_env * 0.72
        + bus_sfx * 1.18
        + bus_crowd * 0.66
    )
    mix = music_scaled + fx_scaled

    # Gentle stereo-linked bus compressor (js/audio.js:84-86)
    mix = bus_compressor(mix, thresh_db=-11.5, ratio=3.0, att_s=0.005, rel_s=0.18)

    # Calibrate integrated loudness to -16.0 LUFS, then enforce <= ceil_db true peak
    cur_lufs, _, _ = measure_lufs(mix, SR)
    gain_db = -16.0 - cur_lufs
    g_lin = float(10.0 ** (gain_db / 20.0))
    mix = (mix * g_lin).astype(np.float32)
    mix = soft_limit(mix, ceil_db=ceil_db)

    cur_lufs2, _, _ = measure_lufs(mix, SR)
    if abs(cur_lufs2 - (-16.0)) > 0.20:
        corr = float(np.clip(-16.0 - cur_lufs2, -2.0, 2.0))
        g_lin *= float(10.0 ** (corr / 20.0))
        mix = soft_limit((mix * (10.0 ** (corr / 20.0))).astype(np.float32), ceil_db=ceil_db)

    # Exact zero-click boundary fade-in (15 ms) and fade-out (30 ms)
    n_fi = int(round(0.015 * SR))
    n_fo = int(round(0.030 * SR))
    mix[:n_fi] *= np.linspace(0.0, 1.0, n_fi, dtype=np.float32)[:, None]
    mix[-n_fo:] *= np.linspace(1.0, 0.0, n_fo, dtype=np.float32)[:, None]

    markers = [
        (4.00, "B2 Career"),
        (8.00, "B3 Helmet"),
        (13.50, "B4 Livery"),
        (19.50, "B5 Grid"),
        (t_lo, "LightsOut"),
        (25.50, "B6 Strat"),
        (t_pit, "PitBox"),
        (t_rain, "B7 Rain"),
        (t_rain_ob, "RainOB"),
        (t_sg_tv, "B8 SG TV"),
        (t_sg_heli, "SG Heli"),
        (t_spa_ch, "B9 Spa"),
        (t_spa_tv, "Spa TV"),
        (t_z_tc, "B10 Drive"),
        (t_z_ck, "Cockpit"),
        (t_imp, "IMPACT"),
        (t_cheq, "B11 Cheq"),
        (t_res, "Results"),
        (t_std, "Standings"),
    ]
    qa_info = {
        "section_cuts": [
            4.00, 8.00, 13.50, 19.50, t_grid, 22.50, 24.50, 25.50, t_pit,
            t_rain, t_rain_ob, t_sg_tv, t_sg_heli, t_spa_ch, t_spa_tv,
            t_z_tc, t_z_ck, t_z_ch, t_cheq, t_res, t_std,
        ],
        "sections": {
            "b1_4_menus_0_19.5": (0.0, 19.5),
            "b5_silverstone_19.5_25.5": (19.5, 25.5),
            "b6_pitstop_25.5_33.0": (25.5, 33.0),
            "b7_heavy_rain_33.0_39.5": (33.0, 39.5),
            "b8_singapore_39.5_44.5": (39.5, 44.5),
            "b9_spa_44.5_49.5": (44.5, 49.5),
            "b10_drive_49.5_56.9": (49.5, 56.9),
            "b10_crash_56.9_60.5": (56.9, 60.5),
            "b11_finale_60.5_66.0": (60.5, duration_s),
        },
        "music_bus": (music_scaled * g_lin).astype(np.float32),
        "fx_bus": (fx_scaled * g_lin).astype(np.float32),
        "cue_windows": {
            "sign_perplexity_click": (C["b2_sign_deal"], C["b2_sign_deal"] + 0.22),
            "sidepod_logo_click": (C["b4_place_pplx"], C["b4_place_pplx"] + 0.22),
            "lights_out_launch": (t_lo, t_lo + 1.20),
            "pit_wheelguns_off": (C["b6_guns_off"], C["b6_guns_off"] + 0.85),
            "pit_wheelguns_on": (C["b6_guns_on"], C["b6_guns_on"] + 0.85),
            "rain_thunder_chase": (t_rain + 0.30, t_rain_ob - 0.20),
            "singapore_tv_passby": (t_sg_tv + 0.20, t_sg_heli - 0.15),
            "spa_eau_rouge": (t_spa_ch + 0.20, t_spa_tv - 0.15),
            "zandvoort_tcam": (t_z_tc + 0.10, t_z_ck - 0.10),
            "tarzan_impact": (t_imp, t_imp + 0.65),
            "chequered_crossing": (t_cheq + 0.15, t_res - 0.10),
        },
    }
    return mix, markers, qa_info


def main() -> None:
    ap = argparse.ArgumentParser(description="Render stereo 48 kHz soundtrack for the F1 Manager 26 demo video")
    ap.add_argument("--profile", choices=("final", "v1_52s"), default="final", help="Timeline profile (default: final 66s)")
    ap.add_argument("--duration", type=float, default=None, help="Override duration in seconds (default: auto from --mux-video or profile)")
    ap.add_argument("--ceil-db", type=float, default=-1.75, help="WAV true-peak limiter ceiling in dBFS (default: -1.75 for AAC headroom)")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Output WAV path")
    ap.add_argument("--qa-dir", type=Path, default=None, help="Optional directory for metrics JSON and spectrogram PNG")
    ap.add_argument("--mux-video", type=Path, default=None, help="Optional silent MP4 to mux audio into (no video re-encode)")
    ap.add_argument("--mux-out", type=Path, default=None, help="Output muxed MP4 path (AAC 192k + stream-copied video)")
    args = ap.parse_args()

    buffers, engine_meta = load_packs()
    if args.profile == "v1_52s":
        mix, markers = render_soundtrack(buffers, engine_meta)
        metrics = analyze_mix(mix, SR)
    else:
        dur_s = args.duration
        if dur_s is None and args.mux_video is not None and args.mux_video.exists():
            vp = probe_media(args.mux_video)
            v_st = next((s for s in vp.get("streams", []) if s.get("codec_type") == "video"), None)
            dur_s = float(v_st["duration"]) if (v_st and v_st.get("duration")) else float(vp["format"]["duration"])
        if dur_s is None:
            dur_s = FINAL_CUES["duration_s"]
        mix, markers, qa_info = render_final_66s(buffers, engine_meta, duration_s=dur_s, ceil_db=args.ceil_db)
        metrics = analyze_mix(
            mix,
            SR,
            section_cuts=qa_info["section_cuts"],
            sections=qa_info["sections"],
            music_bus=qa_info["music_bus"],
            fx_bus=qa_info["fx_bus"],
            cue_windows=qa_info["cue_windows"],
        )

    args.out.parent.mkdir(parents=True, exist_ok=True)
    pcm16 = np.round(np.clip(mix, -1.0, 1.0) * 32767.0).astype(np.int16)
    wavfile.write(str(args.out), SR, pcm16)

    if args.mux_video is not None and args.mux_out is not None:
        metrics["mux"] = mux_and_verify(args.out, args.mux_video, args.mux_out)

    print(json.dumps(metrics, indent=2))

    if args.qa_dir is not None:
        args.qa_dir.mkdir(parents=True, exist_ok=True)
        (args.qa_dir / "metrics.json").write_text(json.dumps(metrics, indent=2) + "\n")
        save_qa_plot(mix, metrics, args.qa_dir / "demo_audio_spec.png", markers)


if __name__ == "__main__":
    main()
