// Free camera stills for checking geometry: node dev/fm_graphics_engineer-free.js "query" "name|s,d,h|s,d,h|fov" ...
// Camera and target are given in track coordinates (s along the lap, d across, h above the road); s may be "box+3" style
// offsets from the focus car ("w3" for d: three metres from the pit wall towards the boxes): prefix "c" (c+4 = four metres ahead of the focus car's s; d and h stay absolute, "c-2" for d is relative to the car's d).
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [query, ...shots] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: +(process.env.W || 1280), height: +(process.env.H || 800) } });
    // never write to the real save server from a test page
    await page.route(/:8003\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: r.request().method() === 'GET' ? '[]' : '{}' }));
    page.on('pageerror', e => console.log('pageerror', e.message));
    await page.goto('http://localhost:8801/dev/fm_graphics_engineer-view.html?hud=0&still=1&survey=0&' + query);
    await page.waitForFunction('window.__ready === true || (window.__errors && window.__errors.length > 0)', null, { timeout: 170000 });
    for (const sh of shots) {
      const [name, from, to, fov] = sh.split('|');
      const url = await page.evaluate(([from, to, fov]) => {
        const v = window.__view, p = v.path, cam = v.camera3d, f = v.cars.find(c => c.id === v.focusId) || v.cars[0];
        const near = (x, z) => { let b = 0, bd = 1e9; for (let s = 0; s < p.length; s += 1) { const a = p.at(s, {}); const d = (a.x - x) ** 2 + (a.z - z) ** 2; if (d < bd) { bd = d; b = s; } } const a = p.at(b, {}); return { s: b, d: (x - a.x) * a.nx + (z - a.z) * a.nz }; };
        const fc = near(f.x, f.z);
        const pt = str => { const [s, d, h] = str.split(','); const S = s[0] === 'c' ? fc.s + +(s.slice(1) || 0) : +s, D = d[0] === 'c' ? fc.d + +(d.slice(1) || 0) : d[0] === 'w' ? (() => { const pw = p.edge(p.wrap(S), {}).pitWallD, sgn = Math.sign(fc.d - pw) || 1; return pw + sgn * +(d.slice(1) || 0); })() : +d; const a = p.at(p.wrap(S), {}); return [a.x + a.nx * D, a.y + +h, a.z + a.nz * D]; };
        const A = pt(from), B = pt(to);
        cam.position.set(A[0], A[1], A[2]); cam.up.set(0, 1, 0); cam.lookAt(B[0], B[1], B[2]); cam.fov = +fov || 40; cam.near = 0.2; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
        v.render();
        return v.renderer.domElement.toDataURL('image/png');
      }, [from, to, fov]);
      const out = `dev/shots/fm_graphics_engineer-x-${name}.png`;
      fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
      console.log(out);
    }
  } finally { await browser.close().catch(() => {}); }
})();
