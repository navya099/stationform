import * as T from '../node_modules/three/build/three.module.js';

const colors = {
  CANOPY: 0x93b1d4, CANOPY_COLUMN: 0xc7dcf3, SAFETY_LINE: 0xffdc32,
  PSD_DOOR: 0x32a7cb, PSD_PANEL: 0x9ad9dd,
  'station-platform': 0x79b9ff,
  'access-road': 0xdbbd87,
  'pedestrian-link': 0x8ed9ea,
  'vehicle-limit': 0x46e4df,
  'structure-limit': 0xffb754,
};

export function createViewer() {
  const canvas = document.getElementById('scene-view');
  const terrainToggle = document.getElementById('terrain-visible');
  const limitsToggle = document.getElementById('limits-visible');
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x111e29);
  const scene = new T.Scene();
  const model = new T.Group();
  const camera = new T.OrthographicCamera();
  camera.up.set(0, 0, 1);
  const sun = new T.DirectionalLight(0xfff4db, 2);
  sun.position.set(-3, -4, 6);
  scene.add(model, sun, new T.HemisphereLight(0xe4f4ff, 0x968ba8, 1.65));
  let yaw = -1.05;
  let pitch = 0.63;
  let zoom = 1;
  let radius = 1;
  let previousStudy;

  function render() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const aspect = width / height;
    const half = radius / (zoom * Math.min(1, aspect));
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    camera.far = radius * 100;
    const horizontal = Math.cos(pitch);
    camera.position.set(horizontal * Math.cos(yaw), horizontal * Math.sin(yaw), Math.sin(pitch));
    camera.position.multiplyScalar(radius * 40);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    for (const object of model.children) {
      if (object.name === 'terrain') object.visible = terrainToggle.checked;
      if (object.name.endsWith('-limit')) object.visible = limitsToggle.checked;
    }
    renderer.render(scene, camera);
  }

  function reset() {
    yaw = -1.05;
    pitch = 0.63;
    zoom = 1;
    render();
  }
  new ResizeObserver(() => {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    render();
  }).observe(canvas);
  document.getElementById('scene-reset').onclick = reset;
  terrainToggle.onchange = limitsToggle.onchange = render;
  const selector = document.getElementById('scene-object');
  const ray = new T.Raycaster();
  const selectable = () => model.children.filter((item) =>
    item.userData.member || item.name === 'building' || item.name === 'station-platform');
  function highlight() {
    const members = selectable();
    const hasFrame = members.some((part) => part.userData.member);
    const selectedMember = members.some((item) => item.userData.member && item.name === selector.value);
    for (const item of members) {
      if (item.name === 'building' && hasFrame) {
        item.material.opacity = selector.value === 'building' ? 0.4 : 0.04;
      }
      if (item.name === 'roof') item.material.opacity = selectedMember && selector.value !== 'roof' ? 0.07 : 0.26;
      item.material.emissive.setHex(item.name === selector.value ? 0x36674a : 0);
    }
    render();
  }
  selector.addEventListener('change', highlight);
  let press;
  canvas.onpointerdown = (event) => {
    if (event.button !== 0) return;
    press = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointerup = (event) => {
    if (!press || !canvas.hasPointerCapture(event.pointerId) || selector.disabled) return;
    press = null;
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera({
      x: 2 * (event.clientX - rect.left) / rect.width - 1,
      y: 1 - 2 * (event.clientY - rect.top) / rect.height,
    }, camera);
    const hits = ray.intersectObjects(selectable(), false);
    const interior = hits.find(({ object }) => object.userData.member && object.name !== 'roof');
    selector.value = (interior ?? hits.find(({ object }) => object.userData.member) ?? hits[0])?.object.name ?? '';
    selector.dispatchEvent(new Event('change'));
  };
  canvas.onpointermove = (event) => {
    if (!canvas.hasPointerCapture(event.pointerId)) return;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 4) return;
    press = null;
    yaw -= event.movementX * 0.008;
    pitch = T.MathUtils.clamp(pitch + event.movementY * 0.008, -1.55, 1.55);
    render();
  };
  canvas.onwheel = (event) => {
    event.preventDefault();
    zoom = T.MathUtils.clamp(zoom * Math.exp(-event.deltaY * 0.0015), 0.05, 25);
    render();
  };

  function show({ terrain, elements, tracks }, study, selected) {
    model.traverse((item) => {
      item.geometry?.dispose();
      item.material?.dispose();
    });
    model.clear();
    model.position.set(0, 0, 0);
    const { x, y, railLevel } = study.station;
    const local = (p) => new T.Vector3(p.x - x, p.y - y, p.z - railLevel);
    const bounds = new T.Box3();
    function add(geometry, color, name, opacity = 1, member = false) {
      geometry.computeVertexNormals();
      const material = new T.MeshLambertMaterial({
        color, side: T.DoubleSide, flatShading: true, transparent: opacity < 1,
        opacity, depthWrite: opacity === 1, polygonOffset: true, polygonOffsetFactor: name === 'terrain' ? 2 : -1,
        polygonOffsetUnits: name === 'terrain' ? 2 : -1,
      });
      const mesh = new T.Mesh(geometry, material);
      mesh.name = name;
      model.add(mesh);
      mesh.userData.member = member;
      if (name !== 'terrain') bounds.expandByObject(mesh);
      if (opacity < 1) {
        mesh.add(new T.LineSegments(new T.EdgesGeometry(geometry, 15), new T.LineBasicMaterial({ color })));
      }
    }
    function mesh({ positions, indices }, color, name, opacity) {
      const coords = new Float32Array(positions.length);
      for (let i = 0; i < coords.length; i += 3) {
        coords[i] = positions[i] - x;
        coords[i + 1] = positions[i + 1] - y;
        coords[i + 2] = positions[i + 2] - railLevel;
      }
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.BufferAttribute(coords, 3));
      geometry.setIndex(new T.BufferAttribute(new Uint32Array(indices), 1));
      add(geometry, color, name, opacity);
    }
    mesh(terrain, 0x59796e, 'terrain');
    for (const { tag, body, layer } of elements) {
      const opacity = layer === 'CANOPY' || layer === 'PSD_PANEL' ? 0.48 : 1;
      const name = tag === 'station-platform-2' ? 'station-platform' : tag;
      mesh(body, name.startsWith('vertical-') ? 0xffb754 : colors[layer ?? name.replace(/^second-/, '')], name, tag.endsWith('-limit') ? 0.24 : opacity);
    }
    limitsToggle.disabled = !elements.some(({ tag }) => tag.endsWith('-limit'));
    const shape = (points) => new T.Shape(points.map((p) => new T.Vector2(p.x - x, p.y - y)));
    const plaza = new T.ShapeGeometry(shape(study.plan.plaza));
    plaza.translate(0, 0, study.alternatives[selected].plazaLevel - railLevel);
    add(plaza, 0x6ad6b4, 'plaza');
    const building = study.stationBuilding;
    if (building) {
      const mass = new T.ExtrudeGeometry(shape(building.footprint), { depth: building.height, bevelEnabled: false });
      mass.translate(0, 0, building.floorLevel - railLevel);
      add(mass, 0xe4b0ef, 'building', 0.75);
    }
    const memberColors = {
      IfcWall: 0xd8cebc, IfcDoor: 0xbd8151, IfcWindow: 0x70c9ee,
      IfcColumn: 0xc7dcf3, IfcBeam: 0xffcd92, IfcSlab: 0x879eaf, IfcRoof: 0x9ed6dd };
    for (const { tag, cls, body, parts, conflicts } of study.members ?? []) {
      const geometry = new T.ExtrudeGeometry((parts ?? [body.pts]).map(shape), { depth: body.z1 - body.z0, bevelEnabled: false });
      geometry.translate(0, 0, body.z0 - railLevel);
      add(geometry, conflicts ? 0xff3333 : memberColors[cls], tag, tag === 'roof' ? 0.26 : cls === 'IfcWindow' ? 0.45 : 1, true);
    }
    for (const track of tracks) {
      const line = new T.Line(new T.BufferGeometry().setFromPoints(track.map(local)),
        new T.LineBasicMaterial({ color: 0xffffff }));
      model.add(line);
      bounds.expandByObject(line);
    }
    bounds.getCenter(model.position).negate();
    radius = Math.max(1, bounds.getSize(new T.Vector3()).length() * 0.55);
    if (study !== previousStudy) reset();
    highlight();
    previousStudy = study;
  }
  return { show };
}
