#!/usr/bin/env python3
"""Offline audio verification & acoustic analyzer for F1 Drive audio renders.

Computes per WAV:
  - ITU-R BS.1770-4 integrated LUFS, max 3s short-term LUFS, max 400ms momentary LUFS
  - Sample peak (dBFS), 4x oversampled True Peak (dBTP), sample clip count
  - High-frequency click / discontinuity detection at start, stop, pause/resume & transitions
  - Fundamental (3rd crank order) and harmonic (1.5x, 6x, 9x, 12x) frequency tracking vs RPM
  - Spectral centroid & high-frequency tilt (chase vs cockpit comparison)
  - High-resolution spectrogram + telemetry PNGs saved beside each WAV.
"""

import argparse
import glob
import json
import math
import os
import sys
import numpy as np
from scipy.io import wavfile
from scipy import signal
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt


def k_weighting_filter(sr):
    """Exact ITU-R BS.1770-4 stage-1 high-shelf + stage-2 RLB high-pass biquads."""
    # Stage 1: pre-filter high-shelf (+4 dB above ~1681 Hz) via bilinear transform
    f0 = 1681.974450955533
    G = 3.999843853973347
    Q = 0.7071752369554196
    K = math.tan(math.pi * f0 / sr)
    Vh = 10.0 ** (G / 20.0)
    Vb = Vh ** 0.4996667741545416
    a0 = 1.0 + K / Q + K * K
    b1 = np.array([(Vh + Vb * K / Q + K * K) / a0,
                   2.0 * (K * K - Vh) / a0,
                   (Vh - Vb * K / Q + K * K) / a0])
    a1 = np.array([1.0,
                   2.0 * (K * K - 1.0) / a0,
                   (1.0 - K / Q + K * K) / a0])

    # Stage 2: RLB 2nd-order high-pass (~38.13 Hz)
    f0_2 = 38.13547087602444
    Q_2 = 0.5003270373238773
    K2 = math.tan(math.pi * f0_2 / sr)
    a0_2 = 1.0 + K2 / Q_2 + K2 * K2
    b2 = np.array([1.0 / a0_2, -2.0 / a0_2, 1.0 / a0_2])
    a2 = np.array([1.0,
                   2.0 * (K2 * K2 - 1.0) / a0_2,
                   (1.0 - K2 / Q_2 + K2 * K2) / a0_2])
    return (b1, a1), (b2, a2)


def measure_lufs(stereo, sr):
    """ITU-R BS.1770-4 stereo integrated, max short-term (3s), and max momentary (400ms) LUFS."""
    (b1, a1), (b2, a2) = k_weighting_filter(sr)
    y = signal.lfilter(b1, a1, stereo, axis=0)
    y = signal.lfilter(b2, a2, y, axis=0)
    # Power sum across stereo channels (channel weights G_L = G_R = 1.0)
    p = y[:, 0] ** 2 + y[:, 1] ** 2

    # 400 ms gating blocks with 75% overlap (100 ms hop)
    blk = int(round(0.400 * sr))
    hop = int(round(0.100 * sr))
    n_blks = max(1, (len(p) - blk) // hop + 1)
    z = np.empty(n_blks, dtype=np.float64)
    for i in range(n_blks):
        s = i * hop
        seg = p[s:s + blk]
        z[i] = float(np.mean(seg)) if len(seg) > 0 else 1e-12

    l_mom = -0.691 + 10.0 * np.log10(np.maximum(z, 1e-12))
    # Absolute gate at -70 LUFS
    g1 = z[l_mom > -70.0]
    if len(g1) == 0:
        return -70.0, -70.0, -70.0, l_mom
    rel_thresh = -0.691 + 10.0 * math.log10(max(float(np.mean(g1)), 1e-12)) - 10.0
    g2 = z[l_mom > rel_thresh]
    integrated = -0.691 + 10.0 * math.log10(max(float(np.mean(g2)), 1e-12)) if len(g2) > 0 else -70.0

    # Short-term (3 s window = 30 hops)
    st_blk = int(round(3.0 * sr))
    if len(p) >= st_blk:
        st_n = (len(p) - st_blk) // hop + 1
        st_vals = np.array([-0.691 + 10.0 * math.log10(max(float(np.mean(p[i * hop:i * hop + st_blk])), 1e-12))
                            for i in range(st_n)])
        max_st = float(np.max(st_vals))
    else:
        max_st = integrated
    return float(integrated), float(max_st), float(np.max(l_mom)), l_mom


def measure_true_peak(stereo):
    """4x oversampled true peak (dBTP) via polyphase resampling."""
    sample_peak = float(np.max(np.abs(stereo)))
    clipped = int(np.sum(np.abs(stereo) >= 0.9999))
    up_l = signal.resample_poly(stereo[:, 0], 4, 1)
    up_r = signal.resample_poly(stereo[:, 1], 4, 1)
    tp = float(max(np.max(np.abs(up_l)), np.max(np.abs(up_r))))
    sp_db = 20.0 * math.log10(max(sample_peak, 1e-9))
    tp_db = 20.0 * math.log10(max(tp, 1e-9))
    return sp_db, tp_db, clipped


def detect_clicks(stereo, sr, events):
    """Detect sudden step/click discontinuities via 2nd-difference spike ratio & edge checks."""
    mono = 0.5 * (stereo[:, 0] + stereo[:, 1])
    # 1. Start and end boundary steps (should ramp smoothly from/to 0)
    start_step = float(np.max(np.abs(stereo[:16])))
    end_step = float(np.max(np.abs(stereo[-16:])))

    # 2. High-pass > 6 kHz to isolate unnatural digital clicks / discontinuities
    b, a = signal.butter(4, 6000.0 / (0.5 * sr), btype='high')
    hp = signal.filtfilt(b, a, mono)
    d2 = np.abs(np.diff(hp, n=2))
    # Local RMS over 20 ms window
    win = int(0.020 * sr)
    kernel = np.ones(win) / win
    local_rms = np.sqrt(np.convolve(hp ** 2, kernel, mode='same') + 1e-10)
    ratio = d2 / (local_rms[1:-1] + 0.008)
    # Exclude first/last 5 ms filter ring
    pad = int(0.005 * sr)
    inner = ratio[pad:-pad]
    max_ratio = float(np.max(inner)) if len(inner) else 0.0
    max_t = float((np.argmax(inner) + pad) / sr) if len(inner) else 0.0
    # Count isolated spikes > 18x local high-frequency RMS (genuine digital discontinuity)
    spike_idx = np.where(inner > 18.0)[0]
    clicks = []
    if len(spike_idx) > 0:
        last_i = -999999
        for idx in spike_idx:
            if idx - last_i > int(0.015 * sr):
                clicks.append((round(float((idx + pad) / sr), 4), round(float(inner[idx]), 1)))
                last_i = idx

    # Check specifically around camera / pause / resume transitions if present
    trans_checks = []
    for ev in events:
        if ev.get('type') in ('camera', 'pause', 'resume'):
            t0 = ev['t']
            i0 = max(pad, int((t0 - 0.02) * sr))
            i1 = min(len(ratio) - pad, int((t0 + 0.08) * sr))
            if i1 > i0:
                pk = float(np.max(ratio[i0:i1]))
                trans_checks.append({'type': ev['type'], 't': t0, 'maxRatio': round(pk, 2)})

    return {
        'startEdgePeak': round(start_step, 5),
        'endEdgePeak': round(end_step, 5),
        'maxSpikeRatio': round(max_ratio, 2),
        'maxSpikeAtSec': round(max_t, 3),
        'clickCount': len(clicks),
        'clicks': clicks[:8],
        'transitions': trans_checks,
    }


def track_harmonics(stereo, sr, meta):
    """Verify V6 firing order (3x) and harmonic orders (1.5x, 6x, 9x, 12x) against ground-truth RPM."""
    mono = 0.5 * (stereo[:, 0] + stereo[:, 1])
    nperseg = 4096
    noverlap = 3072
    freqs, times, Sxx = signal.spectrogram(
        mono, fs=sr, window='hann', nperseg=nperseg, noverlap=noverlap, mode='magnitude'
    )
    Sdb = 20.0 * np.log10(np.maximum(Sxx, 1e-8))

    samples = meta.get('samples', [])
    if not samples:
        return freqs, times, Sdb, {}

    t_tel = np.array([s[0] for s in samples], dtype=np.float64)
    rpm_tel = np.array([s[1] for s in samples], dtype=np.float64)
    thr_tel = np.array([s[4] for s in samples], dtype=np.float64)
    rpm_at_t = np.interp(times, t_tel, rpm_tel)
    thr_at_t = np.interp(times, t_tel, thr_tel)

    orders = [1.5, 3.0, 6.0, 9.0, 12.0]
    order_stats = {}
    df = freqs[1] - freqs[0]

    for ord_k in orders:
        err_pcts = []
        snrs = []
        for ti, t in enumerate(times):
            if t < 0.25 or t > meta['duration'] - 0.25:
                continue
            rpm = rpm_at_t[ti]
            if rpm < 3800:
                continue
            f_pred = ord_k * rpm / 60.0
            if f_pred < 60 or f_pred > 9000:
                continue
            bw = max(df * 2.5, f_pred * 0.055)
            mask = (freqs >= f_pred - bw) & (freqs <= f_pred + bw)
            if not np.any(mask):
                continue
            band = Sdb[mask, ti]
            band_f = freqs[mask]
            idx_pk = int(np.argmax(band))
            pk_db = float(band[idx_pk])
            f_meas = float(band_f[idx_pk])
            # Local noise floor outside ±6%..±18% around predicted order
            nf_mask = ((freqs >= f_pred * 0.80) & (freqs <= f_pred * 0.93)) | \
                      ((freqs >= f_pred * 1.07) & (freqs <= f_pred * 1.22))
            nf_db = float(np.median(Sdb[nf_mask, ti])) if np.any(nf_mask) else pk_db - 10.0
            snr = pk_db - nf_db
            snrs.append(snr)
            if snr > 3.0:
                err_pcts.append(abs(f_meas - f_pred) / f_pred * 100.0)

        order_stats[f'{ord_k:g}x'] = {
            'meanErrPct': round(float(np.mean(err_pcts)), 2) if err_pcts else None,
            'medianErrPct': round(float(np.median(err_pcts)), 2) if err_pcts else None,
            'meanSnrDb': round(float(np.mean(snrs)), 1) if snrs else None,
            'trackedFrames': len(err_pcts),
        }

    # Spectral centroid & >3 kHz energy share (great objective metric for chase vs cockpit & on vs off throttle)
    power = Sxx ** 2
    band_all = (freqs >= 60) & (freqs <= 14000)
    band_hi = (freqs >= 3000) & (freqs <= 14000)
    tot_p = np.sum(power[band_all, :], axis=0) + 1e-12
    centroid = np.sum(freqs[band_all, None] * power[band_all, :], axis=0) / tot_p
    hi_ratio_db = 10.0 * np.log10(np.maximum(np.sum(power[band_hi, :], axis=0) / tot_p, 1e-9))

    on_mask = thr_at_t > 0.6
    off_mask = (thr_at_t < 0.1) & (rpm_at_t > 5500)
    summary = {
        'orders': order_stats,
        'meanCentroidHz': round(float(np.mean(centroid)), 1),
        'highBand3kPlusDb': round(float(np.mean(hi_ratio_db)), 1),
        'onThrottleCentroidHz': round(float(np.mean(centroid[on_mask])), 1) if np.any(on_mask) else None,
        'offThrottleCentroidHz': round(float(np.mean(centroid[off_mask])), 1) if np.any(off_mask) else None,
    }
    return freqs, times, Sdb, summary


def plot_analysis(out_png, name, stereo, sr, freqs, times, Sdb, meta, metrics):
    """Save a crisp 3-panel pixel-aligned spectrogram + waveform + RPM/telemetry PNG."""
    fig = plt.figure(figsize=(13.5, 9.4), facecolor='#0d1016')
    gs = fig.add_gridspec(3, 2, width_ratios=[46, 1.3], height_ratios=[3.0, 1.1, 1.35], hspace=0.14, wspace=0.04)
    ax0 = fig.add_subplot(gs[0, 0])
    ax1 = fig.add_subplot(gs[1, 0], sharex=ax0)
    ax2 = fig.add_subplot(gs[2, 0], sharex=ax0)
    cax = fig.add_subplot(gs[0, 1])
    axes = [ax0, ax1, ax2]
    for ax in axes:
        ax.set_facecolor('#111621')
        ax.tick_params(colors='#d2d8e4', labelsize=9)
        for sp in ax.spines.values():
            sp.set_color('#2c3547')
    plt.setp(ax0.get_xticklabels(), visible=False)
    plt.setp(ax1.get_xticklabels(), visible=False)

    # Panel 1: Spectrogram (50 Hz .. 10.5 kHz, log-spaced y axis)
    f_mask = (freqs >= 45) & (freqs <= 11000)
    vmax = float(np.percentile(Sdb[f_mask, :], 99.6))
    vmin = vmax - 78.0
    im = ax0.pcolormesh(times, freqs[f_mask], Sdb[f_mask, :], shading='gouraud', cmap='inferno', vmin=vmin, vmax=vmax)
    ax0.set_yscale('log')
    ax0.set_ylim(55, 10500)
    ax0.set_xlim(0, meta['duration'])
    ax0.set_yticks([60, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 8000])
    ax0.get_yaxis().set_major_formatter(matplotlib.ticker.ScalarFormatter())
    ax0.set_ylabel('Frequency (Hz)', color='#e6ebf4', fontsize=10)

    samples = meta.get('samples', [])
    if samples:
        t_tel = np.array([s[0] for s in samples])
        rpm_tel = np.array([s[1] for s in samples])
        spd_tel = np.array([s[2] for s in samples])
        gear_tel = np.array([s[3] for s in samples])
        thr_tel = np.array([s[4] for s in samples])
        brk_tel = np.array([s[5] for s in samples])

        ax0.plot(t_tel, 3.0 * rpm_tel / 60.0, color='#38e8ff', lw=1.0, ls='--', alpha=0.72, label='3x Firing (pred)')
        ax0.plot(t_tel, 6.0 * rpm_tel / 60.0, color='#7cff7a', lw=0.85, ls=':', alpha=0.60, label='6x Harmonic (pred)')
        ax0.plot(t_tel, 1.5 * rpm_tel / 60.0, color='#ffd166', lw=0.85, ls=':', alpha=0.52, label='1.5x Bank (pred)')
        ax0.legend(loc='upper right', fontsize=8, facecolor='#111621', edgecolor='#2c3547', labelcolor='#e6ebf4')

    ord3 = metrics['spectral'].get('orders', {}).get('3x', {})
    title_str = (
        f"{name} | Int {metrics['lufsIntegrated']:.1f} LUFS | TP {metrics['truePeakDbtp']:.1f} dBTP | "
        f"Clicks {metrics['clicks']['clickCount']} | 3x err {ord3.get('meanErrPct')}% (SNR {ord3.get('meanSnrDb')} dB) | "
        f"Cent {metrics['spectral'].get('meanCentroidHz')} Hz"
    )
    ax0.set_title(title_str, color='#ffffff', fontsize=9.8, pad=8, fontweight='bold', loc='left')
    cb = fig.colorbar(im, cax=cax)
    cb.set_label('Magnitude (dB)', color='#d2d8e4', fontsize=8.5)
    cb.ax.tick_params(colors='#d2d8e4', labelsize=8)

    # Panel 2: Stereo Waveform Envelope + Transition Markers
    t_wav = np.arange(len(stereo)) / sr
    step = max(1, len(stereo) // 4000)
    ax1.plot(t_wav[::step], stereo[::step, 0], color='#56b4ff', lw=0.6, alpha=0.85, label='L')
    ax1.plot(t_wav[::step], stereo[::step, 1], color='#ff7a59', lw=0.6, alpha=0.65, label='R')
    ax1.axhline(0.88, color='#ff4d6d', lw=0.7, ls='--', alpha=0.5)
    ax1.axhline(-0.88, color='#ff4d6d', lw=0.7, ls='--', alpha=0.5)
    ax1.set_ylim(-1.05, 1.05)
    ax1.set_ylabel('Amplitude', color='#e6ebf4', fontsize=9.5)
    ax1.legend(loc='upper right', fontsize=8, facecolor='#111621', edgecolor='#2c3547', labelcolor='#e6ebf4')

    for ev in meta.get('events', []):
        et = ev.get('type')
        if et == 'shift':
            col = '#ffd166' if (ev.get('dir', 1) > 0) else '#ff595e'
            ax1.axvline(ev['t'], color=col, lw=0.65, alpha=0.45)
        elif et in ('camera', 'pause', 'resume', 'pitLimiter', 'go', 'radio', 'thunderClose', 'thunderFar', 'passbyApex', 'kerbStart', 'bottomStart', 'grass', 'gravel', 'pitLane', 'contact', 'breakaway', 'cover', 'splash', 'segment', 'pitMark', 'pit'):
            ax1.axvline(ev['t'], color='#c77dff', lw=0.9, ls='--', alpha=0.72)
            lbl = ev.get('label') or ev.get('mode') or ev.get('state') or (f"{ev.get('kind')}" if et in ('contact', 'breakaway') else et)
            ax1.text(ev['t'] + 0.04, 0.78, lbl, color='#e0aaff', fontsize=6.8, rotation=0)

    # Panel 3: Telemetry (RPM, Speed, Throttle, Brake, Gear)
    if samples:
        ax2.plot(t_tel, rpm_tel / 1000.0, color='#ffd166', lw=1.5, label='RPM (k)')
        ax2.plot(t_tel, thr_tel * 10.0, color='#52e58e', lw=1.1, alpha=0.85, label='Throttle x10')
        ax2.plot(t_tel, brk_tel * 10.0, color='#ff595e', lw=1.1, alpha=0.85, label='Brake x10')
        ax2.plot(t_tel, gear_tel, color='#38e8ff', lw=1.0, ls=':', alpha=0.85, label='Gear')
        ax2.set_ylim(0, 16)
        ax2.set_ylabel('RPM(k) / Pedals', color='#e6ebf4', fontsize=9.5)
        ax2.legend(loc='upper left', ncol=4, fontsize=8, facecolor='#111621', edgecolor='#2c3547', labelcolor='#e6ebf4')
        ax2r = ax2.twinx()
        ax2r.plot(t_tel, spd_tel, color='#c0c8d8', lw=1.0, alpha=0.65, label='km/h')
        ax2r.set_ylabel('Speed (km/h)', color='#c0c8d8', fontsize=9)
        ax2r.set_ylim(0, 380)
        ax2r.tick_params(colors='#c0c8d8', labelsize=8.5)

    ax2.set_xlabel('Time (s)', color='#e6ebf4', fontsize=10)
    fig.subplots_adjust(left=0.065, right=0.935, top=0.945, bottom=0.065)
    plt.savefig(out_png, dpi=135, facecolor=fig.get_facecolor())
    plt.close(fig)


def band_filter(x, sr, f_lo, f_hi):
    nyq = 0.5 * sr
    lo = max(10.0, f_lo) / nyq
    hi = min(nyq * 0.96, f_hi) / nyq
    if lo >= hi:
        return x
    sos = signal.butter(2, [lo, hi], btype='bandpass', output='sos')
    return signal.sosfiltfilt(sos, x) if len(x) > 32 else signal.sosfilt(sos, x)


def band_rms_db(x, sr, f_lo, f_hi):
    if len(x) < 16:
        return -120.0
    y = band_filter(x, sr, f_lo, f_hi)
    rms = float(np.sqrt(np.mean(y * y)))
    return float(20.0 * math.log10(max(rms, 1e-12)))


def measure_event_onsets(stereo, sr, events):
    """Measure exact acoustic onset latency (ms) relative to physics event timestamps."""
    mono = 0.5 * (stereo[:, 0] + stereo[:, 1])
    out = []
    for ev in events:
        et = ev.get('type')
        check = bool(ev.get('onsetCheck')) or (et == 'pit' and ev.get('state') in ('requested', 'confirmed'))
        if not check:
            continue
        t0 = float(ev['t'])
        lbl = ev.get('label') or ev.get('state') or et
        # Pick focused frequency band matching the physical sound source for cleanest onset edge
        if lbl in ('requested', 'confirmed') or 'gun' in lbl or 'latch' in lbl or 'sign' in lbl:
            f_lo, f_hi = 1100.0, 6500.0
        elif 'thunk' in lbl or 'drop' in lbl or 'tyre_' in lbl:
            f_lo, f_hi = 45.0, 900.0
        elif 'lift' in lbl or 'launch' in lbl:
            f_lo, f_hi = 120.0, 4200.0
        else:
            f_lo, f_hi = 80.0, 5500.0

        s0 = max(0, int((t0 - 0.060) * sr))
        s1 = min(len(mono), int((t0 + 0.080) * sr))
        if s1 - s0 < int(0.05 * sr):
            continue
        seg = band_filter(mono[s0:s1], sr, f_lo, f_hi)
        # 2 ms RMS envelope at 0.5 ms step
        win = max(8, int(0.002 * sr))
        hop = max(4, int(0.0005 * sr))
        n_frames = (len(seg) - win) // hop + 1
        if n_frames < 10:
            continue
        env = np.empty(n_frames)
        ts = np.empty(n_frames)
        for i in range(n_frames):
            a = i * hop
            env[i] = math.sqrt(float(np.mean(seg[a:a + win] ** 2)))
            ts[i] = (s0 + a) / sr - t0

        pre = env[(ts >= -0.045) & (ts <= -0.004)]
        post_mask = (ts >= -0.002) & (ts <= 0.055)
        post = env[post_mask]
        post_ts = ts[post_mask]
        if len(pre) == 0 or len(post) == 0:
            continue
        base_med = float(np.median(pre))
        base_p90 = float(np.percentile(pre, 90))
        peak = float(np.max(post))
        rise_db = 20.0 * math.log10(max(peak, 1e-12) / max(base_med, 1e-12))
        thr = max(base_p90 * 1.35, base_med + 0.25 * (peak - base_med))
        hits = np.where(post >= thr)[0]
        if len(hits) > 0:
            lat_ms = float(post_ts[hits[0]] * 1000.0)
        else:
            lat_ms = float(post_ts[int(np.argmax(post))] * 1000.0)
        out.append({
            'label': lbl,
            'tPhysicsSec': round(t0, 4),
            'latencyMs': round(lat_ms, 2),
            'riseDb': round(rise_db, 2),
            'within30ms': abs(lat_ms) <= 30.0,
        })
    return out


def plot_pit_box_zoom(out_png, stereo, sr, meta):
    """High-resolution zoomed spectrogram + waveform of the 2.40 s pit box choreography."""
    stop_ev = next((e for e in meta.get('events', []) if e.get('type') == 'pit' and e.get('state') == 'stop'), None)
    if not stop_ev:
        return
    t_stop = float(stop_ev['t'])
    t_a = max(0.0, t_stop - 0.60)
    t_b = min(len(stereo) / sr, t_stop + 3.40)
    s_a, s_b = int(t_a * sr), int(t_b * sr)
    seg = stereo[s_a:s_b]
    mono = 0.5 * (seg[:, 0] + seg[:, 1])

    freqs, times, Sxx = signal.spectrogram(
        mono, fs=sr, window='hann', nperseg=1024, noverlap=896, scaling='spectrum', mode='magnitude'
    )
    times = times + t_a
    Sdb = 20.0 * np.log10(np.maximum(Sxx, 1e-9))

    fig, (ax0, ax1) = plt.subplots(2, 1, figsize=(15, 7.6), sharex=True, gridspec_kw={'height_ratios': [2.2, 1.3]})
    fig.patch.set_facecolor('#0d1017')
    for ax in (ax0, ax1):
        ax.set_facecolor('#111621')
        ax.tick_params(colors='#d2d8e4', labelsize=8.5)
        for sp in ax.spines.values():
            sp.set_color('#2c3547')

    ax0.pcolormesh(times, freqs, Sdb, shading='gouraud', cmap='magma', vmin=-85, vmax=-15)
    ax0.set_yscale('symlog', linthresh=120.0)
    ax0.set_ylim(30, 12000)
    ax0.set_ylabel('Frequency (Hz)', color='#e6ebf4', fontsize=9.5)
    ax0.set_title(f'm3_pit_stop_full — 2.40 s Stationary Box Zoom (t = {t_a:.2f}..{t_b:.2f} s)', color='#ffffff', fontsize=10.5, fontweight='bold', loc='left')

    t_w = np.arange(len(seg)) / sr + t_a
    step = max(1, len(seg) // 5000)
    ax1.plot(t_w[::step], seg[::step, 0], color='#56b4ff', lw=0.65, alpha=0.88, label='L')
    ax1.plot(t_w[::step], seg[::step, 1], color='#ff7a59', lw=0.65, alpha=0.72, label='R')
    ax1.set_ylim(-1.02, 1.02)
    ax1.set_ylabel('Amplitude', color='#e6ebf4', fontsize=9.5)
    ax1.set_xlabel('Time (s)', color='#e6ebf4', fontsize=10)
    ax1.legend(loc='upper right', fontsize=8, facecolor='#111621', edgecolor='#2c3547', labelcolor='#e6ebf4')

    y_pos = [0.82, 0.62, 0.42, -0.78, -0.58]
    idx = 0
    for ev in meta.get('events', []):
        if ev.get('type') == 'pitMark' and t_a <= ev['t'] <= t_b:
            col = '#52e58e' if 'gun' in ev.get('label', '') else ('#ffd166' if 'thunk' in ev.get('label', '') else '#ff595e')
            ax0.axvline(ev['t'], color=col, lw=1.1, ls='--', alpha=0.82)
            ax1.axvline(ev['t'], color=col, lw=1.1, ls='--', alpha=0.82)
            ax1.text(ev['t'] + 0.015, y_pos[idx % len(y_pos)], ev['label'], color=col, fontsize=8.0, fontweight='bold')
            idx += 1

    fig.subplots_adjust(left=0.065, right=0.975, top=0.93, bottom=0.08)
    plt.savefig(out_png, dpi=135, facecolor=fig.get_facecolor())
    plt.close(fig)


def analyze_m3_checks(name, stereo, sr, meta, base_path):
    """Scenario-specific acoustic & timing verification for Milestone 3 scenarios."""
    mono = 0.5 * (stereo[:, 0] + stereo[:, 1])
    events = meta.get('events', [])
    res = {}

    onsets = measure_event_onsets(stereo, sr, events)
    if onsets:
        lats = [abs(o['latencyMs']) for o in onsets]
        res['eventOnsets'] = onsets
        res['maxAbsLatencyMs'] = round(max(lats), 2)
        res['allWithin30ms'] = all(o['within30ms'] for o in onsets)

    if name == 'm3_pit_stop_full':
        plot_pit_box_zoom(base_path + '_box_zoom.png', stereo, sr, meta)
        # Measure pit-limiter stutter modulation rate around 15.2 Hz during limiter run (11.5..17.5 s)
        s_a, s_b = int(11.5 * sr), min(len(mono), int(17.5 * sr))
        if s_b - s_a > sr:
            eng = band_filter(mono[s_a:s_b], sr, 100.0, 2200.0)
            env = np.abs(eng)
            ds = 100  # 480 Hz envelope sample rate
            env_ds = signal.decimate(env, ds, zero_phase=True)
            env_ds = env_ds - np.mean(env_ds)
            fs_e = sr / ds
            spec = np.abs(np.fft.rfft(env_ds * np.hanning(len(env_ds))))
            f_e = np.fft.rfftfreq(len(env_ds), 1.0 / fs_e)
            band = (f_e >= 10.0) & (f_e <= 22.0)
            pk_i = int(np.argmax(spec[band]))
            pk_hz = float(f_e[band][pk_i])
            pk_val = float(spec[band][pk_i])
            med_val = float(np.median(spec[band]))
            res['limiterStutterHz'] = round(pk_hz, 2)
            res['limiterStutterSnrDb'] = round(20.0 * math.log10(max(pk_val, 1e-12) / max(med_val, 1e-12)), 2)

    elif name == 'm3_crash_energy_matrix':
        hits = []
        for ev in events:
            if ev.get('type') not in ('contact', 'breakaway'):
                continue
            t0 = float(ev['t'])
            s0 = max(0, int(t0 * sr))
            s1 = min(len(mono), int((t0 + 0.35) * sr))
            seg = mono[s0:s1]
            if len(seg) < 64:
                continue
            hits.append({
                'label': ev.get('label') or ev.get('kind'),
                'kind': ev.get('kind'),
                'energyJ': ev.get('energy'),
                'peakDbfs': round(float(20.0 * math.log10(max(float(np.max(np.abs(seg))), 1e-12))), 2),
                'rmsDbfs': round(float(20.0 * math.log10(max(float(np.sqrt(np.mean(seg * seg))), 1e-12))), 2),
                'subThump30_140Db': round(band_rms_db(seg, sr, 30.0, 140.0), 2),
                'midClang500_3500Db': round(band_rms_db(seg, sr, 500.0, 3500.0), 2),
                'hiClatter2k_8kDb': round(band_rms_db(seg, sr, 2000.0, 8000.0), 2),
            })
        res['crashMatrix'] = hits

    elif name == 'm3_dry_vs_storm_speeds':
        segs = [e for e in events if e.get('type') == 'segment']
        rows = []
        for idx, ev in enumerate(segs):
            t0 = float(ev['t']) + 0.40
            t1 = (float(segs[idx + 1]['t']) if idx + 1 < len(segs) else len(mono) / sr) - 0.15
            seg = mono[int(t0 * sr):int(t1 * sr)]
            if len(seg) < 64:
                continue
            visor_band = band_filter(seg, sr, 2200.0, 5800.0)
            v_rms = float(np.sqrt(np.mean(visor_band ** 2))) + 1e-12
            v_crest_db = float(20.0 * math.log10((float(np.percentile(np.abs(visor_band), 99.9)) + 1e-12) / v_rms))
            rows.append({
                'label': ev.get('label'),
                'kmh': ev.get('kmh'),
                'wet': ev.get('wet'),
                'cam': ev.get('cam'),
                'totalRmsDb': round(float(20.0 * math.log10(max(float(np.sqrt(np.mean(seg * seg))), 1e-12))), 2),
                'dryRoar280_650Db': round(band_rms_db(seg, sr, 280.0, 650.0), 2),
                'sprayMid1k2_4kDb': round(band_rms_db(seg, sr, 1200.0, 4000.0), 2),
                'sprayHi3k5_9kDb': round(band_rms_db(seg, sr, 3500.0, 9000.0), 2),
                'visorBandCrestDb': round(v_crest_db, 2),
            })
        res['dryVsStorm'] = rows

    elif name == 'm3_flatspot_and_wear':
        segs = [e for e in events if e.get('type') == 'segment']
        rows = []
        for idx, ev in enumerate(segs):
            t0 = float(ev['t']) + 0.30
            t1 = (float(segs[idx + 1]['t']) if idx + 1 < len(segs) else len(mono) / sr) - 0.10
            seg = mono[int(t0 * sr):int(t1 * sr)]
            if len(seg) < 64:
                continue
            lbl = ev.get('label', '')
            kmh = float(ev.get('kmh', 200))
            row = {
                'label': lbl,
                'kmh': kmh,
                'flat': ev.get('flat'),
                'wear': ev.get('wear'),
                'thump40_220Db': round(band_rms_db(seg, sr, 40.0, 220.0), 2),
                'squeal700_2400Db': round(band_rms_db(seg, sr, 700.0, 2400.0), 2),
            }
            if lbl.startswith('flat_') or lbl.startswith('fresh_'):
                expected_hz = (kmh / 3.6) / 2.262
                thump = band_filter(seg, sr, 40.0, 260.0)
                env = np.abs(thump)
                ds = 100  # 480 Hz
                env_ds = signal.decimate(env, ds, zero_phase=True)
                env_ds = env_ds - np.mean(env_ds)
                fs_e = sr / ds
                nfft = max(2048, 1 << (len(env_ds) - 1).bit_length())
                spec = np.abs(np.fft.rfft(env_ds * np.hanning(len(env_ds)), n=nfft))
                f_e = np.fft.rfftfreq(nfft, 1.0 / fs_e)
                band = (f_e >= max(5.0, expected_hz - 4.0)) & (f_e <= expected_hz + 4.0)
                bg = (f_e >= 6.0) & (f_e <= 60.0)
                pk_i = int(np.argmax(spec[band]))
                pk_hz = float(f_e[band][pk_i])
                pk_val = float(spec[band][pk_i])
                med_val = float(np.median(spec[bg]))
                row['expectedRevHz'] = round(expected_hz, 2)
                row['measuredModHz'] = round(pk_hz, 2)
                row['modErrPct'] = round(abs(pk_hz - expected_hz) / expected_hz * 100.0, 2)
                row['modSnrDb'] = round(20.0 * math.log10(max(pk_val, 1e-12) / max(med_val, 1e-12)), 2)
            rows.append(row)
        res['flatspotAndWear'] = rows

    return res


def analyze_file(wav_path):
    sr, data = wavfile.read(wav_path)
    if data.dtype == np.int16:
        stereo = data.astype(np.float64) / 32768.0
    elif data.dtype == np.int32:
        stereo = data.astype(np.float64) / 2147483648.0
    else:
        stereo = data.astype(np.float64)
    if stereo.ndim == 1:
        stereo = np.stack([stereo, stereo], axis=1)

    base = os.path.splitext(wav_path)[0]
    json_path = base + '.json'
    meta = json.load(open(json_path)) if os.path.exists(json_path) else {'duration': len(stereo) / sr, 'samples': [], 'events': []}

    lufs_int, lufs_st, lufs_mom, _ = measure_lufs(stereo, sr)
    sp_db, tp_db, clipped = measure_true_peak(stereo)
    clicks = detect_clicks(stereo, sr, meta.get('events', []))
    freqs, times, Sdb, spectral = track_harmonics(stereo, sr, meta)

    metrics = {
        'name': os.path.basename(base),
        'backend': meta.get('renderMode') or meta.get('backend', 'unknown'),
        'sampleRate': sr,
        'durationSec': round(len(stereo) / sr, 3),
        'lufsIntegrated': round(lufs_int, 2),
        'lufsMaxShortTerm3s': round(lufs_st, 2),
        'lufsMaxMomentary400ms': round(lufs_mom, 2),
        'samplePeakDbfs': round(sp_db, 2),
        'truePeakDbtp': round(tp_db, 2),
        'clippedSamples': clipped,
        'clicks': clicks,
        'spectral': spectral,
        'cpuUsPerQuantum': meta.get('cpuUsPerQuantum'),
        'cpuPctOfBudget': meta.get('cpuPctOfBudget'),
        'wallUsPerQuantum': meta.get('wallUsPerQuantum'),
    }
    m3 = analyze_m3_checks(metrics['name'], stereo, sr, meta, base)
    if m3:
        metrics['m3'] = m3

    png_path = base + '_spec.png'
    plot_analysis(png_path, metrics['name'], stereo, sr, freqs, times, Sdb, meta, metrics)
    return metrics, png_path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('paths', nargs='*', help='WAV files or directory (default: out/audio)')
    args = ap.parse_args()
    targets = []
    for p in (args.paths or ['out/audio']):
        if os.path.isdir(p):
            targets.extend(sorted(glob.glob(os.path.join(p, '*.wav'))))
        else:
            targets.append(p)
    if not targets:
        print('No WAV files found.', file=sys.stderr)
        sys.exit(1)

    report = []
    for wp in targets:
        m, png = analyze_file(wp)
        report.append(m)
        o3 = m['spectral'].get('orders', {}).get('3x', {})
        o6 = m['spectral'].get('orders', {}).get('6x', {})
        o15 = m['spectral'].get('orders', {}).get('1.5x', {})
        print(
            f"{m['name']:28s} | {m['backend']:25s} | "
            f"LUFS {m['lufsIntegrated']:6.2f} (ST {m['lufsMaxShortTerm3s']:6.2f}) | "
            f"PK {m['samplePeakDbfs']:5.2f} / TP {m['truePeakDbtp']:5.2f} dBTP (clip={m['clippedSamples']}) | "
            f"clicks={m['clicks']['clickCount']} (maxR={m['clicks']['maxSpikeRatio']:4.1f}) | "
            f"3x err={str(o3.get('meanErrPct')):>4s}% snr={str(o3.get('meanSnrDb')):>4s}dB | "
            f"6x err={str(o6.get('meanErrPct')):>4s}% | 1.5x snr={str(o15.get('meanSnrDb')):>4s}dB | "
            f"cent={m['spectral'].get('meanCentroidHz'):6.1f}Hz (>3k {m['spectral'].get('highBand3kPlusDb'):5.1f}dB)"
        )
        if 'm3' in m:
            m3 = m['m3']
            if 'eventOnsets' in m3:
                print(f"  [onset] maxAbsLatency={m3['maxAbsLatencyMs']} ms | all<=30ms={m3['allWithin30ms']}")
                for o in m3['eventOnsets']:
                    print(f"    - {o['label']:16s} t={o['tPhysicsSec']:7.4f}s | lat={o['latencyMs']:+6.2f} ms | rise={o['riseDb']:+5.1f} dB | ok={o['within30ms']}")
            if 'limiterStutterHz' in m3:
                print(f"  [pit-limiter] mod={m3['limiterStutterHz']} Hz (SNR {m3['limiterStutterSnrDb']} dB)")
            if 'crashMatrix' in m3:
                for h in m3['crashMatrix']:
                    print(f"  [crash] {h['label']:10s} E={str(h['energyJ']):>7s}J | pk={h['peakDbfs']:6.2f} rms={h['rmsDbfs']:6.2f} | sub30-140={h['subThump30_140Db']:6.2f} mid500-3k5={h['midClang500_3500Db']:6.2f} hi2k-8k={h['hiClatter2k_8kDb']:6.2f} dBFS")
            if 'dryVsStorm' in m3:
                for r in m3['dryVsStorm']:
                    print(f"  [wet]   {r['label']:15s} | rms={r['totalRmsDb']:6.2f} | dryRoar280-650={r['dryRoar280_650Db']:6.2f} | sprayMid={r['sprayMid1k2_4kDb']:6.2f} sprayHi={r['sprayHi3k5_9kDb']:6.2f} | visorCrest={r['visorBandCrestDb']:5.2f} dB")
            if 'flatspotAndWear' in m3:
                for r in m3['flatspotAndWear']:
                    extra = f" | exp={r['expectedRevHz']:5.2f}Hz meas={r['measuredModHz']:5.2f}Hz err={r['modErrPct']:4.2f}% snr={r['modSnrDb']:5.1f}dB" if 'expectedRevHz' in r else ''
                    print(f"  [tyre]  {r['label']:13s} | thump40-220={r['thump40_220Db']:6.2f} | squeal700-2k4={r['squeal700_2400Db']:6.2f}{extra}")

    out_dir = os.path.dirname(targets[0]) or '.'
    summary_path = os.path.join(out_dir, 'analysis_summary.json')
    with open(summary_path, 'w') as f:
        json.dump(report, f, indent=2)
    print(f"\nSaved summary -> {summary_path}")


if __name__ == '__main__':
    main()
