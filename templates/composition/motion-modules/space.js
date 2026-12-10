// space: a 2.5D Three.js world drawn by the film timeline. This comment owns the space contract.
//
// Coordinates. Everything is in plate units on the 1920 x 1080 plate: x runs right, y runs down the plate
// and z rises off it toward a top-down viewer. One plate unit is one frame pixel when the camera is
// { x: 960, y: 540, width: 1920, tilt: 0, yaw: 0 }. Three.js world coordinates are (x, -y, z), so the
// world is right-handed with z up; place meshes through S.place so scene code never flips y itself.
//
// Camera. One verb: S.cam(at, { x, y, width, tilt, yaw }, { dur, ease }). (x, y) is the plate point at the
// frame centre. width is the horizontal span visible through that point, in plate units. tilt is the pitch
// away from straight down, from 0 (plan view) to 80 degrees, so the camera never reaches the horizon or flips.
// yaw is the azimuth in degrees; positive yaw orbits the camera toward +x. Width interpolates geometrically,
// so zooms feel even. The view passed to create() is the camera at time 0. Moves on one channel must be
// added in chronological order without overlapping; dur defaults to 0, and ease is a style token name
// (default --ease-standard) or a function of progress.
//
// Objects. S.place(object, x, y, z = 0) sets an object's rest position; S.move(object, at, [x, y, z], { dur = 0, ease })
// moves it later. Camera and object moves are timeline channels, so any seek order yields the same frame. Toggle
// visibility or material values with tl.set, which GSAP replays exactly.
//
// Labels. S.label(id, text, [x, y, z], { dx, dy, hide }) adds an HTML label in an overlay above the canvas.
// Every render projects its anchor to frame pixels and centres the label there, offset by (dx, dy) pixels,
// so text stays crisp, never sits under a mesh, and scripts/film/audit_frames.mjs audits it. A label whose
// anchor is outside the near..far clip range gets display: none. hide: true adds class beat for film.reveal.
//
// Readiness. S.track(promise) and S.loadTexture(url) register async work. Register the timeline only after
// `await S.ready()`, because seek-browser.mjs waits for window.__timelines, not for textures. ready() force-renders
// the whole film timeline at time 0, so frame 0 includes time-0 sets, and checks label projection against Three.js.
//
// Determinism. The WebGL renderer uses preserveDrawingBuffer: true so a screenshot after a seek captures
// that seek's frame. The timeline's onUpdate renders synchronously after GSAP has set every child, so space
// owns that callback. Nothing here touches the page until startFilm(); the pure math below exports to Node.
(() => {
  const PLATE_W = 1920, PLATE_H = 1080, TILT_MAX = 80, FOV = 30, NEAR = 10, FAR = 40000;
  const rad = (degrees) => (degrees * Math.PI) / 180;
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

  const finite = (value, name) => {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`space: ${name} must be a finite number, got ${value}`);
    return value;
  };
  const checkPoint = (point, name = "point") => {
    if (!Array.isArray(point) || point.length < 2 || point.length > 3) throw new Error(`space: ${name} must be [x, y] or [x, y, z]`);
    const [x, y, z = 0] = point;
    return [finite(x, `${name} x`), finite(y, `${name} y`), finite(z, `${name} z`)];
  };
  const checkView = (view) => {
    if (!view || typeof view !== "object") throw new Error("space: a camera view needs { x, y, width, tilt, yaw }");
    const { x, y, width, tilt = 0, yaw = 0 } = view;
    for (const [name, value] of Object.entries({ x, y, width, tilt, yaw })) finite(value, `camera ${name}`);
    if (width <= 0) throw new Error(`space: camera width must be positive, got ${width}`);
    if (tilt < 0 || tilt > TILT_MAX) throw new Error(`space: camera tilt must be within 0..${TILT_MAX} degrees, got ${tilt}`);
    return { x, y, width, tilt, yaw };
  };
  const toWorld = (point) => { const [x, y, z] = checkPoint(point); return [x, -y, z]; };

  const cameraPose = (view, { aspect = PLATE_W / PLATE_H, fov = FOV } = {}) => {
    const v = checkView(view), tilt = rad(v.tilt), yaw = rad(v.yaw);
    const target = toWorld([v.x, v.y, 0]);
    const right = [Math.cos(yaw), Math.sin(yaw), 0];
    const back = [Math.sin(tilt) * Math.sin(yaw), -Math.sin(tilt) * Math.cos(yaw), Math.cos(tilt)];
    const distance = v.width / (2 * aspect * Math.tan(rad(fov) / 2));
    return { eye: add(target, scale(back, distance)), target, up: cross(back, right), right, back, distance, aspect, fov };
  };

  const projectPoint = (pose, point, { width = PLATE_W, height = PLATE_H, near = NEAR, far = FAR } = {}) => {
    const offset = sub(toWorld(point), pose.eye), depth = -dot(offset, pose.back);
    if (depth < near || depth > far) return { visible: false, depth };
    const focal = 1 / Math.tan(rad(pose.fov) / 2);
    const ndcX = (dot(offset, pose.right) * focal) / (pose.aspect * depth), ndcY = (dot(offset, pose.up) * focal) / depth;
    return { visible: true, depth, x: ((ndcX + 1) / 2) * width, y: ((1 - ndcY) / 2) * height };
  };

  const lerp = (a, b, p) => a + (b - a) * p;
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const lerpView = (a, b, p) => ({
    x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p), width: a.width * (b.width / a.width) ** p,
    tilt: clamp(lerp(a.tilt, b.tilt, p), 0, TILT_MAX), yaw: lerp(a.yaw, b.yaw, p),
  });
  const lerpPoint = (a, b, p) => [lerp(a[0], b[0], p), lerp(a[1], b[1], p), lerp(a[2], b[2], p)];

  // A channel is a time-ordered list of { at, dur, to, ease } moves that never overlap.
  const addKey = (keys, { at, dur, to, ease }) => {
    finite(at, "move start");
    finite(dur, "move duration");
    if (at < 0 || dur < 0) throw new Error(`space: a move needs at >= 0 and dur >= 0, got at ${at}, dur ${dur}`);
    if (typeof ease !== "function") throw new Error("space: a move needs an ease function");
    const last = keys[keys.length - 1];
    if (last && at < last.at + last.dur - 1e-9) {
      throw new Error(`space: a move at ${at} s starts before the previous move on its channel ends at ${last.at + last.dur} s`);
    }
    keys.push({ at, dur, to, ease });
    return at + dur;
  };
  const sampleKeys = (initial, keys, time, mix) => {
    let state = initial;
    for (const key of keys) {
      if (time >= key.at + key.dur) { state = key.to; continue; }
      if (time > key.at) return mix(state, key.to, key.ease((time - key.at) / key.dur));
      break;
    }
    return state;
  };

  const math = { PLATE_W, PLATE_H, TILT_MAX, FOV, NEAR, FAR, checkView, checkPoint, toWorld, cameraPose, projectPoint,
    lerpView, lerpPoint, addKey, sampleKeys };
  if (typeof module !== "undefined" && module.exports) module.exports = math;
  if (typeof window === "undefined") return;

  window.FilmMotion = window.FilmMotion || {};
  window.FilmMotion.space = (film) => {
    const easeOf = (ease = "--ease-standard") => (typeof ease === "function" ? ease : film.ease(ease));
    film.space = {
      math,
      create(THREE, { scene: sceneId, camera: view }) {
        if (!THREE || !THREE.WebGLRenderer) throw new Error("space: pass the Three.js module: film.space.create(THREE, { scene, camera })");
        if (film.space.S) throw new Error("space: create() runs once per film");
        const host = document.getElementById(sceneId);
        if (!host || !host.classList.contains("scene")) throw new Error(`space: no section.scene #${sceneId}`);
        const canvas = document.createElement("canvas");
        canvas.className = "space-canvas";
        host.prepend(canvas);
        const overlay = host.appendChild(document.createElement("div"));
        overlay.className = "space-labels";

        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
        renderer.setPixelRatio(1);
        renderer.setSize(PLATE_W, PLATE_H, false);
        renderer.setClearColor(film.token("--bg"));
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(FOV, PLATE_W / PLATE_H, NEAR, FAR);

        const camKeys = [], start = checkView(view), objects = new Map(), labels = [], pending = [];
        let pose = cameraPose(start);
        const S = {
          THREE, scene, camera, renderer, canvas, overlay, time: 0,
          cam(at, target, { dur = 0, ease } = {}) {
            return addKey(camKeys, { at, dur, to: checkView(target), ease: easeOf(ease) });
          },
          place(object, x, y, z = 0) {
            const rest = checkPoint([x, y, z], "place");
            object.position.set(...toWorld(rest));
            objects.set(object, { rest, keys: [] });
            return object;
          },
          move(object, at, point, { dur = 0, ease } = {}) {
            const channel = objects.get(object);
            if (!channel) throw new Error("space: call S.place on an object before S.move");
            return addKey(channel.keys, { at, dur, to: checkPoint(point, "move"), ease: easeOf(ease) });
          },
          label(id, text, anchor, { dx = 0, dy = 0, hide = false } = {}) {
            if (document.getElementById(id)) throw new Error(`space: duplicate label id #${id}`);
            const element = overlay.appendChild(document.createElement("div"));
            element.id = id;
            element.className = hide ? "space-label beat" : "space-label";
            element.textContent = text;
            labels.push({ element, anchor: checkPoint(anchor, `label #${id}`), dx: finite(dx, "label dx"), dy: finite(dy, "label dy") });
            return element;
          },
          track(promise) { pending.push(Promise.resolve(promise)); return promise; },
          loadTexture(url) {
            return S.track(new THREE.TextureLoader().loadAsync(url).then((texture) => {
              texture.colorSpace = THREE.SRGBColorSpace;
              return texture;
            }));
          },
          async ready() {
            await Promise.all(pending);
            await document.fonts.ready;
            // A fresh timeline sits at 0, so a seek to 0 would not apply its time-0 sets without this forced render.
            film.tl.render(0, true, true);
            S.render(0);
            const depth = clamp(pose.distance, NEAR * 2, FAR / 2);
            const worldProbe = add(pose.eye, add(scale(pose.back, -depth), add(scale(pose.right, depth * 0.1), scale(pose.up, depth * 0.08))));
            const probe = [worldProbe[0], -worldProbe[1], worldProbe[2]];
            const mine = projectPoint(pose, probe);
            const theirs = new THREE.Vector3(...toWorld(probe)).project(camera);
            const error = Math.hypot(mine.x - ((theirs.x + 1) / 2) * PLATE_W, mine.y - ((1 - theirs.y) / 2) * PLATE_H);
            if (!(error < 0.5)) throw new Error(`space: label projection is ${error.toFixed(2)} px from Three.js`);
          },
          render(time) {
            S.time = time;
            pose = cameraPose(sampleKeys(start, camKeys, time, lerpView));
            camera.position.set(...pose.eye);
            camera.up.set(...pose.up);
            camera.lookAt(...pose.target);
            camera.updateMatrixWorld();
            for (const [object, { rest, keys }] of objects) object.position.set(...toWorld(sampleKeys(rest, keys, time, lerpPoint)));
            renderer.render(scene, camera);
            for (const { element, anchor, dx, dy } of labels) {
              const at = projectPoint(pose, anchor);
              element.style.display = at.visible ? "" : "none";
              if (at.visible) element.style.transform = `translate(${Math.round(at.x + dx)}px, ${Math.round(at.y + dy)}px) translate(-50%, -50%)`;
            }
          },
        };
        if (film.tl.eventCallback("onUpdate")) throw new Error("space: the film timeline already has an onUpdate callback");
        const clock = { t: 0 }, length = film.FILM.duration;
        film.tl.fromTo(clock, { t: 0 }, { t: length, duration: length, ease: "none", immediateRender: false }, 0);
        film.tl.eventCallback("onUpdate", () => S.render(film.tl.time()));
        film.space.S = S;
        return S;
      },
    };
  };
})();
