import { addStationWalls } from './station-walls.mjs';

export const frameFields = {
  spanX: ['종방향 최대 간격', 8],
  spanY: ['횡방향 최대 간격', 8],
  columnX: ['기둥 종방향 치수', 0.5],
  columnY: ['기둥 횡방향 치수', 0.5],
  beamWidth: ['보 폭', 0.35],
  beamDepth: ['보 높이', 0.6],
  floorThickness: ['바닥 슬래브 두께', 0.3],
  roofThickness: ['지붕 두께', 0.2],
};

export function frameInput(building) {
  const values = {};
  for (const [key, [label, fallback]] of Object.entries(frameFields)) {
    const value = building[key] === undefined ? fallback : building[key];
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${label}에 양수를 입력하세요.`);
    values[key] = value;
  }
  return values;
}

export function frameGrid(building) {
  const { length, width, height, columnX, columnY, beamWidth, beamDepth, floorThickness, roofThickness } = building;
  if (beamWidth > Math.min(columnX, columnY)) throw new RangeError('보 폭이 기둥 단면을 초과합니다.');
  if (height <= floorThickness + roofThickness + beamDepth) {
    throw new RangeError('역사 높이가 바닥·지붕 두께와 보 높이의 합보다 커야 합니다.');
  }
  const nx = Math.ceil((length - columnX) / building.spanX);
  const ny = Math.ceil((width - columnY) / building.spanY);
  const dx = (length - columnX) / nx;
  const dy = (width - columnY) / ny;
  if (nx < 1 || ny < 1 || dx <= columnX || dy <= columnY) {
    throw new RangeError('기둥이 겹칩니다. 기둥 간격을 늘리거나 단면을 줄이세요.');
  }
  if ((nx + 1) * (ny + 1) > 2500) throw new RangeError('개념 기둥 수가 2,500개를 초과합니다.');
  return { nx, ny, dx, dy };
}

// Concept dimensions in metres. The local axes follow the mass footprint.
export function buildStationFrame(building, layout, entrance) {
  const { length, width, floorLevel, roofLevel, footprint, columnX, columnY, beamWidth } = building;
  const { nx, ny, dx, dy } = frameGrid(building);
  const floorTop = floorLevel + building.floorThickness;
  const roofBase = roofLevel - building.roofThickness;
  const beamBase = roofBase - building.beamDepth;
  const [origin, across, , along] = footprint;
  const point = (u, v) => ({
    x: origin.x + (along.x - origin.x) * u / length + (across.x - origin.x) * v / width,
    y: origin.y + (along.y - origin.y) * u / length + (across.y - origin.y) * v / width,
  });
  const members = [];
  function add(tag, cls, name, u, v, du, dv, z0, z1) {
    const pts = [point(u, v), point(u, v + dv), point(u + du, v + dv), point(u + du, v)];
    members.push({ tag, cls, name, length: du, width: dv, body: { kind: 'prism', pts, z0, z1 } });
  }
  add('floor', 'IfcSlab', '바닥 슬래브', 0, 0, length, width, floorLevel, floorTop);
  add('roof', 'IfcRoof', '평지붕', 0, 0, length, width, roofBase, roofLevel);
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      const u = i * dx;
      const v = j * dy;
      const grid = `${i + 1}-${j + 1}`;
      add('column-' + grid, 'IfcColumn', '기둥 ' + grid, u, v, columnX, columnY, floorTop, roofBase);
      if (i < nx) add('beam-x-' + grid, 'IfcBeam', '종보 ' + grid,
        u + columnX, v + (columnY - beamWidth) / 2, dx - columnX, beamWidth, beamBase, roofBase);
      if (j < ny) add('beam-y-' + grid, 'IfcBeam', '횡보 ' + grid,
        u + (columnX - beamWidth) / 2, v + columnY, beamWidth, dy - columnY, beamBase, roofBase);
    }
  }
  if (building.walls) addStationWalls(building, layout, { nx, ny, dx, dy }, add, entrance);
  return members;
}
