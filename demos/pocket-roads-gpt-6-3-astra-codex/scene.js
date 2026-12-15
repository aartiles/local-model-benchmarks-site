import * as T from './vendor/three.module.min.js';
import { assets, landscape, bay, props, particles } from './world.js';
import { coupe, canvasMap } from './car.js';
import { frame, clamp } from './route.js';

export async function makeView(canvas) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(54, 1, 0.16, 900);
  const tex = await assets();
  scene.fog = new T.FogExp2(0x99b7c8, 0.00555);
  const sky = bay(scene, tex),
    scenery = landscape(scene, tex),
    trackside = props(scene),
    burst = particles(scene);
  const car = coupe(tex.costa);
  scene.add(car);
  const light = new T.DirectionalLight(0xffedd3, 2.52);
  light.castShadow = true;
  const mobile = navigator.maxTouchPoints > 0;
  light.shadow.mapSize.setScalar(mobile ? 1536 : 2048);
  Object.assign(light.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 130 });
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.normalBias = 0.021;
  light.shadow.bias = -0.00019;
  scene.add(light, light.target, new T.HemisphereLight(0xe4f1ff, 0xe2c3b0, 1.67));
  const contact = new T.Mesh(
    new T.PlaneGeometry(3.35, 5.64),
    new T.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      map: canvasMap(128, 256, (c, w, h) => {
        c.filter = 'blur(8px)';
        c.fillStyle = 'rgba(12,9,10,.88)';
        c.fillRect(22, 32, 84, 192);
      }),
    }),
  );
  contact.geometry.rotateX(-Math.PI / 2);
  scene.add(contact);
  const pivot = new T.Vector3(),
    v = new T.Vector3();
  let ratio;
  function resize() {
    camera.aspect = innerWidth / innerHeight;
    ratio = Math.min(
      devicePixelRatio,
      mobile ? 1.55 : 2,
      Math.sqrt((mobile ? 1750000 : 2850000) / (innerWidth * innerHeight)),
    );
    renderer.setPixelRatio(ratio);
    renderer.setSize(innerWidth, innerHeight, false);
  }
  resize();
  addEventListener('resize', resize);
  function draw(r, time, mode, anchor) {
    const menu = mode === 'menu',
      toy = mode === 'toy',
      s = menu ? 143 : r.s;
    const p = frame(s, menu ? 0 : r.x);
    pivot.set(p.x, p.y, p.z);
    const yaw = p.h + (menu ? 0 : clamp(r.dx / (r.speed + 4), -0.22, 0.22));
    car.position.copy(pivot);
    car.rotation.set(p.slope, -yaw, menu ? 0 : -r.steer * 0.028, 'YXZ');
    car.visible = !toy;
    car.brake(r.braking);
    contact.position.copy(pivot);
    contact.position.y += 0.035;
    contact.rotation.set(p.slope, -yaw, 0, 'YXZ');
    contact.material.opacity = toy ? 0.38 : 1;
    let fov = menu ? 40 : toy ? 53 : 54 + (4 * r.speed) / 38;
    let pitch = menu ? 0.17 : toy ? 0.827 : 0.43;
    let dist = menu ? 7.46 : 9.55;
    let lensScale = 1;
    let sx = menu ? 0.694 : 0.5,
      sy = menu ? 0.744 : 0.781;
    const angle = menu ? p.h - 0.58 : toy ? yaw : p.h + (yaw - p.h) * 0.65;
    if (menu) {
      dist *= Math.max(1, 1.56 / camera.aspect);
    }
    if (toy) {
      // Project the midpoints of the two bumpers exactly onto the ends of the guide.
      pitch = Math.atan(anchor.y * 1.0) + clamp(0.035 / anchor.size, 0.084, 0.205);
      const f = 0.5 / Math.tan((fov * Math.PI) / 360),
        half = 2.1,
        b = half * Math.cos(pitch);
      const q = (f * half * Math.sin(pitch)) / anchor.size;
      dist = q + Math.sqrt(q * q + b * b);
      lensScale = (anchor.size * 0.47 * dist) / (f * 1.94);
      sx = anchor.x;
      sy = anchor.y - (anchor.size * b) / (2 * dist);
    }
    const a = angle,
      l = pitch - p.slope;
    v.set(-Math.sin(a) * Math.cos(l), Math.sin(l), Math.cos(a) * Math.cos(l)).multiplyScalar(dist);
    camera.position.copy(pivot).add(v);
    camera.rotation.set(-l, -a, 0, 'YXZ');
    camera.fov = fov;
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[0] *= lensScale;
    camera.projectionMatrix.elements[8] = 1 - 2 * sx;
    camera.projectionMatrix.elements[9] = 2 * sy - 1;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    const ahead = frame(s + 10);
    light.target.position.set((Math.round(ahead.x * 0.75) * 4) / 3, 0, (Math.round(ahead.z * 0.75) * 4) / 3);
    light.position.copy(light.target.position).add(v.set(-41, 46, -12));
    sky(camera, time);
    scenery(s, toy);
    trackside(r, time, lensScale);
    burst(r);
    renderer.render(scene, camera);
  }
  return { draw, renderer };
}
