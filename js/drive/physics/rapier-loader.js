// Singleton loader for vendored @dimforge/rapier3d-compat (embedded WASM, no CDN, no bundler).
// Loads once before the session starts. If WASM fails to initialize for any reason, logs one
// warning and returns null so the session falls back cleanly to the pure-math model.

import { retryImport } from '../../retry-import.js';
const RAPIER_URL = new URL('../../vendor/rapier/rapier.mjs', import.meta.url).href;

let cachedModule = null;
let initPromise = null;
let warnedFailure = false;
let initFailed = false;

/**
 * Initialize Rapier WASM once and return the RAPIER namespace, or null on failure.
 */
export async function initRapier(opts = {}) {
  if (opts.disable) return null;
  if (cachedModule) return cachedModule;
  if (initFailed) return null;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const mod = await retryImport(RAPIER_URL, import.meta.url);
      const RAPIER = mod.default || mod;
      if (typeof RAPIER.init === 'function') {
        await RAPIER.init();
      }
      if (!RAPIER || typeof RAPIER.World !== 'function') {
        throw new Error('Rapier module loaded without World constructor');
      }
      cachedModule = RAPIER;
      return cachedModule;
    } catch (err) {
      initFailed = true;
      if (!warnedFailure) {
        warnedFailure = true;
        console.warn('[physics] Rapier WASM unavailable; falling back to analytic rigid-body model.', err);
      }
      return null;
    }
  })();

  return initPromise;
}

/**
 * Synchronous accessor once initRapier() has resolved (null if not loaded or failed).
 */
export function getRapier() {
  return cachedModule;
}

export function isRapierReady() {
  return cachedModule !== null;
}
