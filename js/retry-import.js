// Dynamic import that survives a dropped or failed download.
// One flaky response must never leave a screen, a car part or the driver missing, so every lazy module load in the game goes through here.
// No dependencies: safe to use from the boot path and from Node tests.
// A module with its own imports can need several goes: each attempt gets one layer further down a chain of failed files.

const BACKOFF_MS = [300, 800, 1500, 2500];
const FETCH_FAILURE = /dynamically imported module|Importing a module script failed|Failed to fetch|Load failed|NetworkError/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const importRetryStats = { retries: 0, recovered: 0, failed: 0 };

async function worthRetrying(url, err) {
  if (!/^https?:/i.test(url)) return false;                       // local files: nothing transient to wait for
  if (err instanceof SyntaxError) return false;                   // a broken file stays broken
  if (!FETCH_FAILURE.test(String((err && err.message) || ''))) return false;   // the module ran and threw: running it again repeats the error
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    if (r.status === 404 || r.status === 403 || r.status === 410) return false;   // the file is not there
  } catch (e) { /* offline or a server hiccup: worth another go */ }
  return true;
}

// 12 goes: a deep module graph on a bad connection can lose a different file on several layers in a row.
export async function retryImport(specifier, base, { attempts = 12 } = {}) {
  const url = base ? new URL(specifier, base).href : String(specifier);
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    // The first retry asks for the same address so the page keeps a single copy of the module.
    // Later retries add a query, for browsers that remember a failed module download.
    const target = i < 2 ? url : url + (url.includes('?') ? '&' : '?') + '_r=' + i + '_' + Date.now();
    try {
      const mod = await import(target);
      if (i > 0) importRetryStats.recovered++;
      return mod;
    } catch (err) {
      lastErr = err;
      if (i + 1 >= attempts || !(await worthRetrying(url, err))) break;
      importRetryStats.retries++;
      const wait = BACKOFF_MS[Math.min(i, BACKOFF_MS.length - 1)];
      await sleep(wait * (0.8 + Math.random() * 0.4));
    }
  }
  importRetryStats.failed++;
  throw lastErr;
}
