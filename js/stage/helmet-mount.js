import * as THREE from 'three';

// The two standing stages share a shoulder datum. The compact body ends
// slightly lower and further forward. Keep the chin clear of the suit on both.
export function mountStandingHelmet(holder, suitMaterial, compact = false) {
  const helmetMount = new THREE.Group();
  helmetMount.name = compact ? 'phone-standing-helmet-mount' : 'standing-helmet-mount';
  helmetMount.position.set(compact ? 0 : -0.005, compact ? 1.596 : 1.602, compact ? 0.014 : -0.003);
  helmetMount.rotation.set(0.036, -0.03, 0);
  helmetMount.scale.setScalar(compact ? 0.92 : 0.90);
  holder.add(helmetMount);

  const neckHans = new THREE.Group();
  neckHans.name = 'standing-neck-hans';
  neckHans.position.set(helmetMount.position.x, compact ? -0.008 : 0, compact ? 0.002 : -0.012);
  const owned = new Set();
  const restraint = new THREE.Group();
  restraint.name = 'standing-head-restraint';
  neckHans.add(restraint);
  function add(name, geometry, material, parent = neckHans) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    owned.add(geometry);
    if (material !== suitMaterial) owned.add(material);
    return mesh;
  }
  const turn = points => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 40);

  // The posed shoulders are higher at the sides and further back at the
  // nape. Flare the bottom over the opening, turn a hem and roll the top
  // towards the balaclava. Dimensions in mm: half width, front/side/back
  // heights, front/back reach and ambient shading at the two seams.
  const profile = [
    [ 90, 1407, 1400, 1404,  52, 148, 0.98],
    [ 93, 1419, 1415, 1413,  58, 155, 0.98],
    [ 96, 1426, 1433, 1419,  63, 156, 0.96],
    [ 97, 1432, 1445, 1420,  77, 155, 0.93],
    [ 97, 1436, 1449, 1421,  88, 154, 0.88],
    [ 96, 1437, 1450, 1422,  90, 154, 0.75],
    [ 96, 1439, 1451, 1424,  92, 154, 0.94],
    [ 95, 1441, 1452, 1426,  92, 154, 0.84],
    [ 94, 1443, 1453, 1428,  92, 153, 0.98],
    [ 91, 1456, 1461, 1443,  89, 149, 1.00],
    [ 87, 1471, 1472, 1461,  86, 139, 0.98],
    [ 85, 1476, 1477, 1473,  85, 124, 0.83],
    [ 84, 1478, 1479, 1476,  84, 121, 0.70],
    [ 83, 1480, 1481, 1479,  85, 118, 0.94],
    [ 81, 1481, 1482, 1482,  83, 114, 0.79],
    [ 78, 1481, 1482, 1482,  80, 106, 0.48],
    [ 75, 1477, 1478, 1478,  77,  94, 0.28],
  ];
  const collar = turn(profile), colors = [];
  const { position: cloth, uv } = collar.attributes;
  for (let i = 0; i < cloth.count; i++) {
    const angle = uv.getX(i) * Math.PI * 2, u = Math.sin(angle), v = Math.cos(angle);
    const [radius, front, side, back, chest, nape, shade] = profile[i % profile.length];
    const x = radius * u * (1 + 0.16 * v * v);
    const y = side + ((v > 0 ? front : back) - side) * v * v;
    const reach = compact ? Math.max(chest, 76) : chest;
    const z = v * (1 + (v > 0 ? 0.48 : 0.28) * u * u) * (v > 0 ? reach : nape * (compact ? 0.79 : 1));
    cloth.setXYZ(i, x / 1000, y / 1000, z / 1000);
    // Hold the printed marks straight across the centre of the shaped
    // collar. Its top and bottom seams follow the shoulder contour.
    const printY = v > 0 ? Math.max(1425, front) : back;
    uv.setXY(i, THREE.MathUtils.clamp(x, -99, 99) / 1000, printY / 1000);
    colors.push(shade, shade, shade);
  }
  collar.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  collar.computeVertexNormals();
  // The inner turn is stitched into the existing folded chest panel.
  // Follow its lighting at the join instead of shading it as an overhang.
  const normal = collar.attributes.normal;
  const n = new THREE.Vector3();
  for (let i = 0; i < normal.count; i++) {
    n.fromBufferAttribute(normal, i);
    if (n.z > 0 && i % profile.length < 6) {
      n.y = Math.max(n.y, 0.12 * n.z);
      n.normalize();
      normal.setXYZ(i, n.x, n.y, n.z);
    }
  }
  const clothMat = new THREE.MeshPhysicalMaterial({
    roughness: 0.91, sheen: 0.22, sheenRoughness: 0.86, sheenColor: 0xc8ceda,
    envMapIntensity: 0.58, vertexColors: true,
  });
  clothMat.customProgramCacheKey = () => 'standing-suit-collar';
  clothMat.onBeforeCompile = (shader, renderer) => {
    suitMaterial.onBeforeCompile(shader, renderer);
    shader.vertexShader = shader.vertexShader.replace('vSuitBindPos = position;', 'vSuitBindPos = vec3(uv, 0.0);');
  };
  add('standing-suit-collar', collar, clothMat).castShadow = false;
  const knit = new THREE.MeshPhysicalMaterial({
    color: 0x2c313b, roughness: 0.93, sheen: 0.25, sheenRoughness: 0.88,
    sheenColor: 0x5a626f, vertexColors: true,
  });
  const neck = turn([
    [0.086, 1.458], [0.079, 1.476], [0.077, 1.482], [0.073, 1.484],
    [0.074, 1.487], [0.071, 1.492], [0.070, 1.504], [0.071, 1.508],
    [0.070, 1.519], [0.073, 1.535], [0.076, 1.552], [0.073, 1.575],
  ]);
  const p = neck.attributes.position, shade = [];
  for (let i = 0; i < p.count; ++i) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = THREE.MathUtils.smoothstep(y, 1.487, 1.553);
    p.setXYZ(i, x, y + x * (1 - t) * 0.04, z * 1.02 + 0.012 * t);
    const occlusion = 0.2 + 0.8 * (1 - THREE.MathUtils.smoothstep(y, 1.482, 1.501));
    shade.push(occlusion, occlusion, occlusion);
  }
  neck.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  neck.computeVertexNormals();
  add('standing-balaclava', neck, knit);

  // Wrap the restraint behind the neck and tuck the two legs into the
  // shoulders. Nothing bridges the throat or hides the collar artwork.
  const carbon = new THREE.MeshPhysicalMaterial({
    color: 0x171b22, roughness: 0.36, metalness: 0.18, clearcoat: 0.58, clearcoatRoughness: 0.28,
  });
  const yoke = new THREE.CatmullRomCurve3([
    [-0.086, 1.426, -0.020], [-0.090, 1.441, -0.029], [-0.093, 1.463, -0.054],
    [-0.073, 1.478, -0.092], [0, 1.486, -0.119], [0.073, 1.478, -0.092],
    [0.093, 1.463, -0.054], [0.090, 1.441, -0.029], [0.086, 1.426, -0.020],
  ].map(pt => new THREE.Vector3(...pt)));
  add('standing-yoke', new THREE.TubeGeometry(yoke, 40, 0.009, 10, false), carbon, restraint);
  const lip = new THREE.CylinderGeometry(0.093, 0.109, 0.028, 24, 1, true, Math.PI * 0.63, Math.PI * 0.74);
  lip.translate(0, 1.473, -0.035);
  add('standing-yoke-back', lip, carbon, restraint);
  const stud = new THREE.CylinderGeometry(0.005, 0.005, 0.01, 12).rotateZ(Math.PI / 2);
  const metal = new THREE.MeshStandardMaterial({ color: 0x9099a8, roughness: 0.3, metalness: 0.85 });
  for (const sign of [-1, 1]) {
    add('standing-yoke-fastener', stud, metal, restraint).position.set(sign * 0.099, 1.463, -0.054);
  }
  neckHans.userData.dispose = () => { for (const resource of owned) resource.dispose(); owned.clear(); };
  holder.add(neckHans);
  return { helmetMount, neckHans };
}
