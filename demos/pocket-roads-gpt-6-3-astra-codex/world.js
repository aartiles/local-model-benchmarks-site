import * as T from './vendor/three.module.min.js';
import { frame, heading, randomSequence, length, split, objects, width } from './route.js';
import { canvasMap } from './car.js';

export async function assets() {
  const loader = new T.TextureLoader();
  const maps = {};
  await Promise.all(
    [
      'costa.webp',
      'rock.webp',
      'gravel.webp',
      'pine.webp',
      'bush.webp',
      'cypress.webp',
      'strada.jpg',
      'water.png',
    ].map(async (name) => {
      const texture = await loader.loadAsync('./assets/' + name);
      texture.colorSpace = name === 'water.png' ? T.NoColorSpace : T.SRGBColorSpace;
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.anisotropy = name === 'strada.jpg' ? 8 : 4;
      if (name === 'costa.webp') texture.wrapS = texture.wrapT = T.ClampToEdgeWrapping;
      maps[name.split('.')[0]] = texture;
    }),
  );
  return maps;
}

export function bay(scene, tex) {
  // The distant capes are projected in angular coordinates, so the skyline turns with the bends.
  const background = new T.Mesh(
    new T.SphereGeometry(640, 36, 18),
    new T.ShaderMaterial({
      uniforms: { photo: { value: tex.costa } },
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 dir;
      void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 dir;
      uniform sampler2D photo;
      void main(){
        vec3 ray=normalize(dir);
        float u=0.56+atan(ray.x,-ray.z)/2.62;
        float v=.264+asin(ray.y)*1.12;
        vec3 color=texture2D(photo,vec2(1.-abs(mod(u,2.)-1.),clamp(v,.012,.994))).rgb;
        gl_FragColor=vec4(mix(color,vec3(.29,.50,.66),.48*exp(-abs(ray.y)*13.)),1.);
        #include <colorspace_fragment>
      }`,
    }),
  );
  background.renderOrder = -5;
  const timer = { value: 0 };
  const sea = new T.Mesh(
    new T.PlaneGeometry(1250, 1250),
    new T.ShaderMaterial({
      uniforms: { water: { value: tex.water }, time: timer },
      vertexShader: `varying vec3 wp;
      void main(){wp=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`,
      fragmentShader: `varying vec3 wp; uniform sampler2D water;uniform float time;
      void main(){
        vec3 v=normalize(cameraPosition-wp);
        vec2 st=wp.xz*vec2(.055,.122);
        float w=texture2D(water,st+time*vec2(.004,.012)).r;
        float b=texture2D(water,st*.35-time*.006).r;
        float t=texture2D(water,st*.038).r;
        vec3 col=mix(vec3(.002,.125,.23),vec3(.009,.56,.52),smoothstep(.2,.88,t+.44*v.y-.08));
        col*=.6+.7*w+.23*b;
        col+=vec3(.92,.9,.71)*smoothstep(.665,.82,w*.77+b*.23)*(.45+.6*v.x);
        col=mix(col,vec3(.29,.50,.66),pow(1.-v.y,4.));
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
    }),
  );
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -17;
  scene.add(background, sea);
  return (cam, time) => {
    background.position.copy(cam.position);
    sea.position.x = cam.position.x;
    sea.position.z = cam.position.z;
    timer.value = time;
  };
}

function plant(tex, x, y, w, h) {
  // Key the white studio backdrop once at load. Alpha testing allows branches to cast shadows.
  const map = canvasMap(w, h, (c) => {
    c.drawImage(tex.image, x, y, w, h, 0, 0, w, h);
    const pixels = c.getImageData(0, 0, w, h),
      a = pixels.data;
    for (let i = 0; i < a.length; i += 4) {
      const alpha = Math.min(1, Math.max(0, (240 - Math.min(a[i], a[i + 1], a[i + 2])) / 95));
      if (alpha > 0 && alpha < 1) for (let k = 0; k < 3; k++) a[i + k] = 255 + (a[i + k] - 255) / alpha;
      a[i + 3] = 255 * alpha;
    }
    c.putImageData(pixels, 0, 0);
  });
  return new T.MeshBasicMaterial({ map, alphaTest: 0.49, side: T.DoubleSide });
}

const plane = new T.PlaneGeometry(),
  cube = new T.BoxGeometry(),
  stone = new T.DodecahedronGeometry(1, 0);
const wallMat = new T.MeshLambertMaterial();
const tower = new T.CylinderGeometry(0.87, 1, 16, 24);
const sail = new T.BufferGeometry();
sail.setAttribute(
  'position',
  new T.Float32BufferAttribute([0, 5.4, 0, 0, -3.9, 0, 1.65, -3.9, 3.8, 0, 5.4, 0, 1.65, -3.9, 3.8, 0, -3.9, 0], 3),
);
sail.computeVertexNormals();
const point = new T.Object3D();
const rng = randomSequence(521);
function strip(group, start, end, step, profile, mat, repeat, cast = false) {
  const vertices = [],
    uv = [],
    colors = [],
    ix = [];
  const count = Math.ceil((end - start) / step);
  for (let i = 0; i <= count; i++) {
    const s = start + ((end - start) * i) / count,
      row = profile(s),
      n = row.length;
    row.forEach(([x, y, u, tint = 1], j) => {
      const p = frame(s, x, y),
        k = i * n + j;
      vertices.push(p.x, p.y, p.z);
      uv.push(u, s / repeat);
      colors.push(tint, tint, tint);
      if (i && j) ix.push(k - n - 1, k - n, k, k - n - 1, k, k - 1);
    });
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.setIndex(ix);
  geo.computeVertexNormals();
  const o = new T.Mesh(geo, mat);
  o.receiveShadow = true;
  o.castShadow = cast;
  group.add(o);
}

function arrow(sign) {
  return new T.MeshBasicMaterial({
    map: canvasMap(128, 144, (c, w, h) => {
      c.fillStyle = '#ffcb25';
      c.fillRect(0, 0, w, h);
      c.strokeStyle = '#171d21';
      c.lineWidth = 7;
      c.strokeRect(4, 4, w - 8, h - 8);
      c.translate(64, 72);
      c.scale(sign, 1);
      c.lineWidth = 31;
      c.beginPath();
      c.moveTo(-26, -49);
      c.lineTo(27, 0);
      c.lineTo(-26, 49);
      c.stroke();
    }),
  });
}
function tile(map, color = 0xffffff) {
  return new T.MeshLambertMaterial({ map, color, vertexColors: true, side: T.DoubleSide });
}

export function landscape(scene, tex) {
  const asphalt = tile(tex.strada, 0xe7e2e0),
    grit = tile(tex.gravel);
  const chalk = tile(tex.rock, 0xe5d6c1),
    rock = new T.MeshLambertMaterial({ map: tex.rock });
  const pine = plant(tex.pine, 0, 47, 1024, 909),
    pink = plant(tex.bush, 24, 51, 777, 638),
    sage = plant(tex.bush, 818, 171, 667, 516),
    cypress = plant(tex.cypress, 65, 58, 194, 928);
  const turn = [arrow(-1), arrow(1)];
  const chunks = [],
    crowns = [];
  const village = (s) => (s >= 860 && s <= 1159) || (s >= 1860 && s <= 2019);
  let compact = false;
  for (let start = -40; start < length + 282; start += 100) {
    const g = new T.Group(),
      end = start + 100;
    scene.add(g);
    chunks.push({ start, g });
    // A continuous ribbon for the road and shoulders. The scenery is batched in 100 m sections.
    strip(
      g,
      start,
      end,
      1,
      () => [
        [-width / 2, 0, 0],
        [width / 2, 0, 1],
      ],
      asphalt,
      14,
    );
    strip(
      g,
      start,
      end,
      1,
      (s) => [
        [-10, -2, -1, 0.58],
        [-6, 0.01, 0],
        [-5.28, -0.015, 0.15],
        [5.28, -0.015, 2],
        [6.5, 0.04, 2.22, 0.93],
        [12, 1, 3.3, 0.55],
        [26, 1, 6],
      ],
      grit,
      6,
    );
    strip(
      g,
      start,
      end,
      2,
      (s) => {
        const v = Math.sin(s * 0.43) * 0.45 + Math.cos(s * 0.84) * 0.34,
          a = (village(s) ? 17 : 7.6) + v + 1.55 * Math.cos(s / 27);
        const h = 7 + 4 * Math.sin(s / 49) + 2 * Math.cos(s / 21);
        return [
          [a, -0.25, 0, 0.47],
          [a + 0.6 + v, 1.6, 0.38, 0.77],
          [a + 2 - v, h * 0.72 + v, h * 0.15, 0.94],
          [a + 4 + v, h + v, h * 0.2, 1],
          [a + 10, h + 3 + v, h * 0.2 + 1.5, 0.9],
          [a + 24, 15, 7],
        ];
      },
      chalk,
      6,
      true,
    );
    strip(
      g,
      start,
      end,
      2,
      (s) => [
        [-15 + Math.cos(s * 0.4) * 2, -21, 0],
        [-8 + Math.sin(s * 0.7) * 0.4, -1, 3],
        [-5.8, 0, 3.6],
      ],
      chalk,
      6,
    );
    const batches = new Map();
    function add(geo, mat, col, s, x, y, w, h, d, yaw = 0, tilt = 0, roll = 0) {
      const p = frame(s, x, y);
      point.position.set(p.x, p.y, p.z);
      point.rotation.set(tilt, -p.h + yaw, roll, 'YXZ');
      point.scale.set(w, h, d);
      point.updateMatrix();
      const key = geo.id + '_' + mat.id;
      if (!batches.has(key)) batches.set(key, { geo, mat, list: [] });
      batches.get(key).list.push([point.matrix.clone(), new T.Color(col)]);
    }
    const box = (...args) => add(cube, wallMat, ...args);
    function tree(mat, s, x, ground, w, h, shade = 0xffffff, yaw = 0) {
      add(plane, mat, shade, s, x, ground + h / 2, w, h, 1, yaw);
    }
    const cream = 0xfff5dc,
      black = 0x323838;
    // Alternating masonry and steel guardrails.
    const wall = (start + 40) % 400 < 200 && start >= 60;
    if (wall) {
      strip(
        g,
        start,
        end,
        1,
        () => [
          [-5.96, 0.79, 0],
          [-5.51, 0.79, 0.18],
          [-5.51, -0.14, 0.55],
        ],
        chalk,
        2.7,
        true,
      );
    }
    for (let s = start + 2; s < end; s += 4) {
      const slope = frame(s).slope;
      if (!wall) {
        box(0xa6a59c, s, -5.85, 0.41, 0.145, 0.92, 0.19);
        box(0xb9c4c6, s, -5.7, 0.658, 0.13, 0.278, 4.114, 0, slope);
        box(0x68717b, s, -5.627, 0.645, 0.04, 0.057, 4.114, 0, slope);
        box(0xe9e6d9, s, -5.656, 0.795, 0.13, 0.032, 4.114, 0, slope);
      }
      if (s % 8 === 2) {
        for (let side of [-1, 1]) {
          const x = side * 5.45;
          box(cream, s, x, 0.51, 0.15, 1.08, 0.14);
          box(black, s, x, 0.91, 0.16, 0.212, 0.155);
          box(side === 1 ? 0xff330c : 0xffe6a8, s - 0.084, x, 0.91, 0.108, 0.122, 0.025);
        }
      }
      const bend = heading(s + 4) - heading(s - 4);
      if (Math.abs(bend) > 0.09 && (s + 2) % 8 === 0) {
        const x = -Math.sign(bend) * 5.82;
        box(black, s, x, 0.76, 0.083, 1.59, 0.083);
        add(plane, turn[bend > 0 ? 1 : 0], 0xffffff, s, x, 1.71, 1.05, 1.18, 1, Math.sign(bend) * 0.32);
      }
    }
    for (let s = start; s < end; s += 1.75) {
      const h = 0.42 + rng() * 1.5;
      const left = rng() < 0.24;
      const x = left ? -6.65 - rng() * 1.45 : 5.86 + rng() * (village(s) ? 0.46 : 1.48);
      tree(rng() < 0.19 ? pink : sage, s, x, left ? -0.66 : -0.11, h * 1.63, h, 0xfffcef, rng() * 0.92 - 0.45);
      if (rng() < 0.74)
        add(
          stone,
          rock,
          0xb7aa91,
          s,
          5.63 + rng() * 1.6,
          0.025,
          0.17 + rng() * 0.48,
          0.18 + rng() * 0.45,
          0.67,
          rng(),
          rng(),
        );
      if (village(s)) continue;
      if (rng() < 0.5) tree(sage, s, -7.7, -1.1, 3.8, 2.2, 0xd3dbbb);
      if (rng() < 0.42)
        add(stone, rock, 0xeee7d7, s, 9.9 + rng() * 3, 1.6, 2 + rng() * 2.18, 2.2 + rng() * 4, 3.4, rng());
      if (rng() < 0.27) tree(pine, s, 14, 4, 11, 11, 0xd4e1d3);
    }
    for (let s = start + 3; s < end; s += 9 + rng() * 10) {
      const h = 8 + rng() * 6;
      if (village(s)) continue;
      if (rng() < 0.78) tree(pine, s, 7.15 + rng() * 1.5, -0.4, h * 1.18, h, 0xfffee7, rng() * 0.65 - 0.32);
      if (rng() < 0.42) tree(pine, s + 2, -7.9, -2, h * 1.03, h, 0xfff8de, -0.25);
      if (rng() < 0.52)
        for (let i = 0; i < 3; i++) tree(cypress, s + i * 2.7, 6.72, 0.05, 2 + rng(), 6 + rng() * 4);
    }
    // Fishing villages with shaded shutters, awnings and flower boxes.
    for (let s = start + 6; s < end; s += 12.5) {
      if (!village(s)) continue;
      const paint = [0xf2a078, 0xffdb94, 0xfff2d3, 0xe68c59, 0xf2bf83][Math.floor(rng() * 5)];
      const h = rng() < 0.45 ? 7.2 : 10.4,
        x = 7.3 + rng() * 0.82;
      box(paint, s, x + 3.7, h / 2 - 0.49, 7.4, h + 1, 9.3);
      box(0xb56343, s, x + 3.7, h + 0.13, 8.05, 0.32, 9.95);
      box(cream, s, x + 3.7, h - 0.16, 7.75, 0.22, 9.71);
      box(paint, s, x + 4, h + 0.86, 0.81, 1.66, 0.86);
      box(0x9b4935, s, x + 4, h + 1.8, 1.07, 0.27, 1.18);
      for (let y = 1.44; y < h; y += 3.14) {
        for (let j = -1; j <= 1; j++) {
          box(0x39464b, s - 4.702, x + 3.7 + 2.2 * j, y, 1.04, 1.96, 0.14);
          box(cream, s - 4.82, x + 3.7 + 2.2 * j, y - 0.98, 1.34, 0.16, 0.34);
          box(0x203438, s + j * 3, x - 0.05, y, 0.15, 2.1, 1.07);
          for (const d of [-1, 1]) box(0x356454, s + j * 3 + 0.84 * d, x - 0.12, y, 0.12, 2.17, 0.48);
          box(cream, s + j * 3, x - 0.24, y - 1.08, 0.56, 0.14, 1.48);
          if (y > 4 && j !== 0) tree(pink, s + j * 3, x - 0.41, y - 1.12, 1.41, 0.63, 0xffffff, -1.15);
        }
      }
      for (let i = 0; i < 13; i++)
        box(i % 2 ? 0xef5536 : cream, s + (i - 6) * 0.65, x - 0.69, 2.88, 1.7, 0.095, 0.66, 0, 0, 0.32);
      box(0xdacbb0, s, 6.8, 0.04, 2.2, 0.27, 12.58, 0, frame(s).slope);
      tree(cypress, s + 5.73, 7.15, 0.1, 1.75, h * 0.98);
    }
    // Painted villas and shuttered windows above the cuttings.
    for (let s = start + 10; s < end; s += 23) {
      if (village(s) || Math.sin(s / 84) < 0.14) continue;
      const col = [0xf1ad71, 0xffdaa4, 0xe08d69, 0xfff5da][Math.floor(rng() * 4)];
      const y = 7 + Math.sin(s / 49) * 3;
      box(col, s, 14, y, 8, 11, 8);
      box(0x9d5034, s, 14, y + 5.6, 8.5, 0.4, 8.7);
      box(cream, s, 16, y + 6.35, 0.8, 1.6, 0.76);
      for (let j = 0; j < 3; j++)
        for (let k = -1; k <= 1; k++) {
          box(0x374b44, s - 4.02, 14 + k * 2.57, y + 4 - j * 2.98, 1.26, 1.92, 0.1);
          box(cream, s - 4.12, 14 + k * 2.57, y + 3 - j * 2.98, 1.49, 0.12, 0.27);
          box(0x27463c, s + k * 2.55, 9.97, y + 4 - j * 2.98, 0.11, 1.88, 1.25);
        }
    }
    for (let s = start + 9; s < end; s += 31) {
      const x = -35 - rng() * 54;
      const p = frame(s, x),
        y = -16.95 - p.y;
      add(stone, rock, 0xcac1b2, s, -18, y, 6, 3 + rng() * 7, 7, 0.2);
      if (rng() < 0.58) {
        box(cream, s, x, y, 2, 1.8, 7.8, 0.4);
        box(black, s, x, y + 5, 0.1, 11, 0.1);
        add(sail, wallMat, cream, s, x, y + 5, 1, 1, 1);
      }
    }
    // Lighthouses on rock outcrops.
    for (const s of [344, 777, 1507, 2139]) {
      if (s < start || s >= end) continue;
      const x = -31,
        y = -17 - frame(s).y;
      add(stone, rock, 0xa9a08c, s, x, y, 14, 9, 13, 0.4);
      add(stone, rock, 0x897d67, s - 6, x + 4, y, 8, 7, 9, 0.31);
      const band = (height, radius, h, c) => add(tower, wallMat, c, s, x, y + height, radius, h / 16, radius);
      band(11.5, 3.54, 10, cream);
      band(18, 3.08, 4, 0xbf3624);
      band(22, 2.76, 4, cream);
      band(24.26, 3.15, 0.53, black);
      band(25.44, 2.13, 2.06, 0xffc66b);
      band(26.65, 2.56, 0.55, 0xb9371e);
      band(27.29, 1.48, 0.84, 0xb9371e);
      box(cream, s - 5, x + 4, y + 9.36, 6, 5, 6);
      box(0xb24b28, s - 5, x + 4, y + 12.02, 6.77, 0.5, 6.77);
      for (let j = 0; j < 4; j++) box(black, s - 3.1 + j * 0.21, x, y + 10 + j * 3.43, 0.68, 1.5, 0.51);
    }
    for (const { geo, mat, list } of batches.values()) {
      const mesh = new T.InstancedMesh(geo, mat, list.length);
      list.forEach(([matrix, col], i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, col);
      });
      if (mat === pine) crowns.push({ mesh, list });
      mesh.castShadow = true;
      mesh.receiveShadow = geo !== plane;
      g.add(mesh);
    }
  }
  return (s, toy) => {
    for (const { start, g } of chunks) g.visible = start < s + 272 && start > s - 125;
    // Keep tree crowns off the sight line from a tablet above the road.
    if (compact === toy) return;
    compact = toy;
    for (const { mesh, list } of crowns) {
      list.forEach(([m], i) => {
        const alt = m.clone();
        if (toy) {
          alt.elements[13] -= alt.elements[5] * 0.17;
          alt.scale(new T.Vector3(0.43, 0.66, 1));
        }
        mesh.setMatrixAt(i, alt);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
}

export function props(scene) {
  function label(color, text, ink, checks = false) {
    return new T.MeshBasicMaterial({
      map: canvasMap(1024, 128, (c, w, h) => {
        c.fillStyle = color;
        c.fillRect(0, 0, w, h);
        c.fillStyle = ink;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = 'italic 77px Anton,sans-serif';
        c.fillText(text, 512, 69);
        if (checks)
          for (const dx of [0, 832])
            for (let i = 0; i < 6; i++)
              for (let j = 0; j < 4; j++) if ((i + j) % 2) c.fillRect(dx + i * 32, j * 32, 32, 32);
      }),
    });
  }
  const dark = new T.MeshLambertMaterial({ color: 0x172638 }),
    yellow = new T.MeshLambertMaterial({ color: 0xffba04 });
  const red = new T.MeshLambertMaterial({ color: 0xe8320d });
  const striped = new T.MeshBasicMaterial({
    map: canvasMap(384, 90, (c, w, h) => {
      c.fillStyle = '#fff5de';
      c.fillRect(0, 0, w, h);
      c.transform(1, 0, -0.55, 1, 0, 0);
      c.fillStyle = '#ef3312';
      for (let i = 0; i < 5; i++) c.fillRect(i * 96, 0, 48, 90);
    }),
  });
  const token = new T.MeshBasicMaterial({
    map: canvasMap(256, 256, (c, w, h) => {
      c.translate(128, 128);
      c.fillStyle = '#ffbb04';
      c.fillRect(-128, -128, w, h);
      c.strokeStyle = '#fff7c0';
      c.lineWidth = 11;
      c.beginPath();
      c.arc(0, 0, 119, 0, 7);
      c.stroke();
      c.strokeStyle = '#422b12';
      c.lineWidth = 15;
      c.beginPath();
      c.arc(0, 8, 77, 0, 7);
      c.stroke();
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(-16, -91);
      c.lineTo(16, -91);
      c.moveTo(0, -82);
      c.lineTo(0, -70);
      c.moveTo(0, -42);
      c.lineTo(0, 9);
      c.lineTo(33, 34);
      c.stroke();
    }),
  });
  const disk = new T.CircleGeometry(0.73, 36);
  const items = [];
  function part(group, mat, x, y, z, w, h, d, geo = cube) {
    const mesh = new T.Mesh(geo, mat);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = geo === cube;
    mesh.receiveShadow = mat === dark;
    group.add(mesh);
    return mesh;
  }
  for (const item of [...objects, ...[1, 2, 3, 4].map((n) => ({ s: split * n, x: 0, kind: 'gate', n }))]) {
    const { s, x, kind, n } = item,
      p = frame(s, x),
      g = new T.Group();
    g.position.set(p.x, p.y, p.z);
    g.rotation.set(p.slope, -p.h, 0, 'YXZ');
    scene.add(g);
    items.push({ item, g });
    if (kind === 'gate') {
      for (const side of [-1, 1]) {
        part(g, dark, 5.1 * side, 2.77, 0, 0.49, 5.54, 0.56);
        part(g, yellow, 5.1 * side, 1, 0.29, 0.49, 2, 0.05);
      }
      part(g, dark, 0, 5.43, 0, 10.7, 1.42, 0.65);
      part(
        g,
        label(
          n === 4 ? '#151d24' : '#ffbf04',
          n === 4 ? 'FINISH' : 'CHECKPOINT  0' + n,
          n === 4 ? '#fff' : '#102031',
          true,
        ),
        0,
        5.43,
        0.34,
        10.7,
        1.34,
        1,
        plane,
      );
      part(g, yellow, 0, 0.026, 0, 9.79, 0.019, 0.36);
    } else if (kind === 'barrier') {
      for (const side of [-1, 1]) {
        part(g, dark, side * 0.77, 0.52, 0, 0.128, 1.03, 0.15);
        part(g, dark, side * 0.77, 0.081, 0, 0.4, 0.16, 0.78);
        part(g, yellow, side * 0.77, 1.08, 0, 0.17, 0.155, 0.16);
      }
      part(g, red, 0, 0.66, 0, 2.23, 0.56, 0.154);
      part(g, striped, 0, 0.665, 0.08, 2.22, 0.522, 1, plane);
    } else {
      part(g, token, 0, 1.18, 0, 1, 1, 1, disk);
      part(g, yellow, 0, 0.041, 0, 1.2, 0.03, 0.19);
    }
  }
  return (r, t, lensScale) => {
    for (const { item, g } of items) {
      const dist = item.s - r.s;
      g.visible = dist < 205 && dist > (item.kind === 'gate' ? -1 : -3) && !r.passed.has(item);
      if (g.visible && item.kind === 'clock') {
        g.children[0].position.y = 1.19 + 0.105 * Math.sin(t * 3);
        g.children[0].scale.x = 1 / Math.sqrt(lensScale);
      }
    }
  };
}

// A single, reusable batch of barrier fragments, sparks or clock glints.
export function particles(scene) {
  const pool = new T.InstancedMesh(cube, new T.MeshBasicMaterial(), 24);
  pool.frustumCulled = false;
  scene.add(pool);
  const gold = new T.Color(0xffc709),
    white = new T.Color(0xfffce0),
    red = new T.Color(0xec371b);
  const seed = randomSequence(78);
  const bits = Array.from({ length: pool.count }, () => ({
    lateral: seed() * 12 - 6,
    up: 3 + seed() * 5,
    forward: seed() * 6 + 2,
    spin: seed() * 20 - 10,
    scale: 0.042 + seed() * 0.064,
  }));
  return (r) => {
    const hit = r.effect;
    pool.visible = !!hit && r.elapsed - hit.at < 0.61;
    if (!pool.visible) return;
    const t = r.elapsed - hit.at,
      coin = hit.kind === 'clock',
      edge = hit.kind === 'edge';
    bits.forEach((v, i) => {
      const x = hit.x + v.lateral * t * (edge ? 0.38 : 1);
      const h = hit.y + v.up * t - (coin ? 7 : 13) * t * t;
      const p = frame(hit.s + (hit.v + v.forward) * t, x, h);
      const k = v.scale * (1 - t / 0.61) * (edge ? 0.52 : 1);
      point.position.set(p.x, p.y, p.z);
      point.rotation.set(t * v.spin, v.spin * t * 3, i * 2 + t * 9);
      point.scale.set(k * (coin ? 1.26 : 2.6), k, k * 0.48);
      point.updateMatrix();
      pool.setMatrixAt(i, point.matrix);
      pool.setColorAt(i, i % 3 === 0 ? white : edge || coin ? gold : red);
    });
    pool.instanceMatrix.needsUpdate = pool.instanceColor.needsUpdate = true;
  };
}
