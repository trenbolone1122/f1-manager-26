// F1 Manager 26: graphics tier classification for both the manager shell and drive mode.
// Small on purpose: the shell can import it without loading the 3D views.
//   rendererName(gl?)           -> unmasked WebGL renderer string ('' when hidden)
//   classifyGpuName(name, env?) -> { tier: 'low'|'med'|'high'|'ultra', family, confidence, reason }
//   resolveQuality(q, gl?)      -> 'low' | 'med' | 'high'  (manager-safe 3-tier mapping; 'ultra' maps to 'high')

export function rendererName(gl) {
  let made = null, name = '';
  try {
    if (!gl && typeof document !== 'undefined') {
      made = document.createElement('canvas');
      gl = made.getContext('webgl2') || made.getContext('webgl');
    }
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    name = String((ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl && gl.getParameter(gl.RENDERER)) || '');
    if (made && gl) {
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    }
  } catch (e) { /* renderer info unavailable */ }
  return name;
}

export function classifyGpuName(name = '', env = null) {
  const s = String(name || '');
  const nav = env && env.nav ? env.nav : (typeof navigator !== 'undefined' ? navigator : {});
  const ua = String(nav.userAgent || '');
  const coarse = env && env.coarse != null
    ? !!env.coarse
    : (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  const minDim = env && env.minDim != null
    ? env.minDim
    : (typeof innerWidth === 'number' && typeof innerHeight === 'number' ? Math.min(innerWidth, innerHeight) : 1080);

  if (/swiftshader|llvmpipe|software|basic render|mesa offscreen|lavapipe|warp/i.test(s)) {
    return { tier: 'low', family: 'software', confidence: 'high', reason: 'software-renderer' };
  }

  // Mobile / tablet / small touch devices
  const mobileGpu = /adreno|mali-|immortalis|xclipse|powervr|videocore|vivante|tegra/i.test(s);
  if (mobileGpu || coarse || minDim < 560) {
    if (/apple m\d/i.test(s)) return { tier: 'med', family: 'apple', confidence: 'medium', reason: 'apple-silicon-tablet' };
    if (/immortalis-g7[12]\d|xclipse\s*9[45]\d/i.test(s)) return { tier: 'med', family: 'mobile', confidence: 'medium', reason: 'flagship-mobile' };
    let m = /adreno[^0-9]*(\d{3,4})/i.exec(s);
    if (m) {
      const n = +m[1];
      return { tier: n >= 730 ? 'med' : 'low', family: 'adreno', confidence: 'high', reason: 'adreno-' + n };
    }
    m = /mali-g(\d+)/i.exec(s);
    if (m) {
      const n = +m[1];
      return { tier: n >= 715 ? 'med' : 'low', family: 'mali', confidence: 'high', reason: 'mali-g' + n };
    }
    if (/apple/i.test(s) || /iphone|ipad/i.test(ua)) {
      return { tier: minDim >= 740 ? 'med' : 'low', family: 'apple-mobile', confidence: 'low', reason: 'apple-mobile' };
    }
    if (mobileGpu) return { tier: 'low', family: 'mobile', confidence: 'high', reason: 'entry-mobile' };
    const mem = nav.deviceMemory || 0, cores = nav.hardwareConcurrency || 0;
    return { tier: (mem >= 6 && cores >= 8) ? 'med' : 'low', family: 'mobile-unknown', confidence: 'low', reason: 'mobile-fallback' };
  }

  // NVIDIA desktop and laptop GPUs
  if (/nvidia|geforce|quadro|tesla|rtx|gtx/i.test(s)) {
    const laptop = /laptop|max-q|mobile/i.test(s);
    // Workstation / datacenter RTX Ada / Ampere / Hopper
    let m = /rtx\s*(?:pro\s*)?(a?[456]000|a4500|l40)/i.exec(s);
    if (m) {
      const k = m[1].toLowerCase();
      if (/^(a5000|a6000|a4500|5000|6000|l40)/.test(k) && !laptop) {
        return { tier: 'ultra', family: 'nvidia', confidence: 'high', reason: 'nvidia-' + k };
      }
      return { tier: 'high', family: 'nvidia', confidence: 'high', reason: 'nvidia-' + k };
    }
    // Consumer RTX 20/30/40/50 series
    m = /rtx\s*(\d{4})(\s*ti|\s*super)?/i.exec(s);
    if (m) {
      const num = +m[1], suffix = (m[2] || '').toLowerCase();
      const series = Math.floor(num / 100), sku = num % 100;
      if (series >= 50) {
        if (sku >= 70 && !laptop) return { tier: 'ultra', family: 'nvidia', confidence: 'high', reason: 'rtx-' + num };
        return { tier: 'high', family: 'nvidia', confidence: 'high', reason: 'rtx-' + num };
      }
      if (series >= 40) {
        if (sku >= 70 && !laptop) return { tier: 'ultra', family: 'nvidia', confidence: 'high', reason: 'rtx-' + num };
        if (sku >= 60) return { tier: 'high', family: 'nvidia', confidence: 'high', reason: 'rtx-' + num };
        return { tier: 'med', family: 'nvidia', confidence: 'high', reason: 'rtx-' + num };
      }
      if (series >= 30) {
        if ((sku >= 80 || (sku >= 70 && suffix.includes('ti'))) && !laptop) return { tier: 'ultra', family: 'nvidia', confidence: 'high', reason: 'rtx-' + num };
        if (sku >= 60) return { tier: 'high', family: 'nvidia', confidence: 'high', reason: 'rtx-' + num };
        return { tier: 'med', family: 'nvidia', confidence: 'high', reason: 'rtx-' + num };
      }
      // RTX 20 series
      if (sku >= 70 || (sku === 60 && suffix.includes('super'))) return { tier: laptop ? 'med' : 'high', family: 'nvidia', confidence: 'high', reason: 'rtx-' + num };
      return { tier: 'med', family: 'nvidia', confidence: 'high', reason: 'rtx-' + num };
    }
    // Consumer GTX series: GTX 1650 / 1630 / 1050 / 960 / 950 stay on 'low'
    m = /gtx\s*(\d{3,4})(\s*ti|\s*super)?/i.exec(s);
    if (m) {
      const num = +m[1], suffix = (m[2] || '').toLowerCase();
      if (num >= 1660) return { tier: 'med', family: 'nvidia', confidence: 'high', reason: 'gtx-' + num };
      if (num >= 1600) return { tier: 'low', family: 'nvidia', confidence: 'high', reason: 'gtx-' + num }; // GTX 1650 / 1630
      if (num >= 1080 && suffix.includes('ti')) return { tier: 'high', family: 'nvidia', confidence: 'high', reason: 'gtx-1080ti' };
      if (num >= 1060) return { tier: 'med', family: 'nvidia', confidence: 'high', reason: 'gtx-' + num };
      if (num >= 1000) return { tier: 'low', family: 'nvidia', confidence: 'high', reason: 'gtx-' + num }; // GTX 1050 / 1030
      if (num >= 970 && num < 1000) return { tier: 'med', family: 'nvidia', confidence: 'high', reason: 'gtx-' + num };
      return { tier: 'low', family: 'nvidia', confidence: 'high', reason: 'gtx-' + num };
    }
    if (/\b(mx\d{3}|gt\s*\d{3,4}|quadro\s*[pkmt]\d{3})\b/i.test(s)) {
      return { tier: 'low', family: 'nvidia', confidence: 'high', reason: 'nvidia-entry' };
    }
    if (/rtx/i.test(s)) return { tier: 'high', family: 'nvidia', confidence: 'medium', reason: 'nvidia-rtx-generic' };
    return { tier: 'low', family: 'nvidia', confidence: 'low', reason: 'nvidia-generic' };
  }

  // AMD Radeon desktop, laptop and integrated GPUs
  if (/amd|radeon|ati/i.test(s)) {
    let m = /rx\s*(\d{4})/i.exec(s);
    if (m) {
      const num = +m[1], series = Math.floor(num / 1000), sku = num % 1000;
      if (series >= 9 || (series === 7 && sku >= 700) || (series === 6 && sku >= 800)) {
        return { tier: 'ultra', family: 'amd', confidence: 'high', reason: 'rx-' + num };
      }
      if ((series === 7 && sku >= 600) || (series === 6 && sku >= 600) || (series === 5 && sku >= 700)) {
        return { tier: 'high', family: 'amd', confidence: 'high', reason: 'rx-' + num };
      }
      return { tier: 'med', family: 'amd', confidence: 'high', reason: 'rx-' + num };
    }
    m = /rx\s*(\d{3})\b/i.exec(s);
    if (m) {
      const num = +m[1];
      return { tier: num >= 570 ? 'med' : 'low', family: 'amd', confidence: 'high', reason: 'rx-' + num };
    }
    if (/radeon\s*(?:pro\s*)?w[67][89]00/i.test(s)) return { tier: 'ultra', family: 'amd', confidence: 'high', reason: 'radeon-pro-hi' };
    if (/radeon\s*pro/i.test(s)) return { tier: 'high', family: 'amd', confidence: 'medium', reason: 'radeon-pro' };
    if (/radeon\s*(?:780m|880m|890m)|vega\s*(56|64)/i.test(s)) return { tier: 'med', family: 'amd', confidence: 'high', reason: 'amd-mid' };
    return { tier: 'low', family: 'amd', confidence: 'medium', reason: 'amd-integrated-or-old' };
  }

  // Apple Silicon (macOS)
  if (/apple/i.test(s)) {
    const m = /apple\s*m(\d+)\s*(max|ultra|pro)?/i.exec(s);
    if (m) {
      const gen = +m[1], kind = (m[2] || '').toLowerCase();
      if ((kind === 'max' || kind === 'ultra') && gen >= 2) return { tier: 'ultra', family: 'apple', confidence: 'high', reason: 'apple-m' + gen + '-' + kind };
      if (kind === 'pro' || kind === 'max' || kind === 'ultra') return { tier: 'high', family: 'apple', confidence: 'high', reason: 'apple-m' + gen + '-' + kind };
      return { tier: gen >= 4 ? 'high' : 'med', family: 'apple', confidence: 'medium', reason: 'apple-m' + gen };
    }
    // Safari often reports simply "Apple GPU" on macOS: let the micro-benchmark decide cleanly
    return { tier: 'med', family: 'apple', confidence: 'low', reason: 'apple-masked' };
  }

  // Intel Arc and integrated graphics
  if (/intel/i.test(s)) {
    if (/arc(?:\s*\(tm\))?\s*(?:a7[57]0|b5[78]0)/i.test(s)) return { tier: 'high', family: 'intel', confidence: 'high', reason: 'intel-arc-hi' };
    if (/arc\b/i.test(s)) return { tier: 'med', family: 'intel', confidence: 'medium', reason: 'intel-arc' };
    return { tier: 'low', family: 'intel', confidence: 'high', reason: 'intel-integrated' };
  }

  return { tier: 'med', family: 'unknown', confidence: 'low', reason: 'unknown-desktop' };
}

let cached = null;

// Manager-safe 3-tier quality resolver ('low' | 'med' | 'high').
export function resolveQuality(q, gl) {
  if (q === 'low' || q === 'med' || q === 'high') return q;
  if (q === 'ultra') return 'high';
  if (q === 'phone') return 'low';
  if (cached) return cached;
  const t = classifyGpuName(rendererName(gl)).tier;
  return (cached = t === 'ultra' ? 'high' : t);
}
