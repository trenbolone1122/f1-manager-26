// Dev tool: reports the WebGL renderer Chrome gives Playwright and when (if ever) the drive page loses its context.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
let chromium;
try { ({ chromium } = await import('playwright-core')); } catch (e) { ({ chromium } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright-core')); }
const FLAGS = process.env.CHROME_FLAGS ? process.env.CHROME_FLAGS.split(' ') : ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--use-angle=vulkan', '--use-vulkan', '--disable-vulkan-surface', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--mute-audio'];
const extra = process.argv.slice(3);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS.concat(extra) });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('console', m => { const t = m.text(); if (/DIAG|lost|Lost|crash/.test(t)) console.log('  page:', t.slice(0, 300)); });
await page.addInitScript(() => {
  const t0 = performance.now(), orig = HTMLCanvasElement.prototype.getContext; let n = 0;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) {
    const ctx = orig.call(this, type, ...a);
    if (/webgl/.test(type) && !this.__diag) { this.__diag = ++n; const id = n, w = this.width, h = this.height;
      console.log(`DIAG ctx#${id} ${type} ${w}x${h} at ${(performance.now() - t0 | 0)}ms lost=${ctx ? ctx.isContextLost() : 'null'}`);
      this.addEventListener('webglcontextlost', () => console.log(`DIAG ctx#${id} LOST at ${(performance.now() - t0 | 0)}ms`)); }
    return ctx;
  };
});
await page.goto(process.argv[2]);
const info = await page.evaluate(() => { const c = document.createElement('canvas'), gl = c.getContext('webgl2'); if (!gl) return 'no webgl2'; const e = gl.getExtension('WEBGL_debug_renderer_info'); return (e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'hidden') + ' | maxSamples ' + gl.getParameter(gl.MAX_SAMPLES) + ' | hf ' + !!gl.getExtension('EXT_color_buffer_half_float') + ' f ' + !!gl.getExtension('EXT_color_buffer_float'); });
console.log('renderer:', info);
await page.waitForTimeout(+(process.env.WAIT || 14000));
const st = await page.evaluate(() => window.__drive ? { running: window.__drive.running, error: window.__drive.error, lost: window.__drive.view ? window.__drive.view.renderer.getContext().isContextLost() : null } : null);
console.log('state:', JSON.stringify(st));
await browser.close();
