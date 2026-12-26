// Concept dimensions in metres. The local axes follow the mass footprint.
export function buildStationFrame(building) {
  const { length, width, floorLevel, roofLevel, footprint } = building;
  const column = 0.5;
  const beamWidth = 0.35;
  const floorTop = floorLevel + 0.3;
  const roofBase = roofLevel - 0.2;
  const beamBase = roofBase - 0.6;
  if (length <= 2 * column || width <= 2 * column || beamBase <= floorTop) {
    throw new RangeError('개념 부재 생성에는 길이·폭 1 m 초과, 높이 1.1 m 초과가 필요합니다.');
  }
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
  const nx = Math.ceil((length - column) / 8);
  const ny = Math.ceil((width - column) / 8);
  if ((nx + 1) * (ny + 1) > 2500) throw new RangeError('개념 기둥 수가 2,500개를 초과합니다.');
  const dx = (length - column) / nx;
  const dy = (width - column) / ny;
  const inset = (column - beamWidth) / 2;
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      const u = i * dx;
      const v = j * dy;
      const grid = `${i + 1}-${j + 1}`;
      add('column-' + grid, 'IfcColumn', '기둥 ' + grid, u, v, column, column, floorTop, roofBase);
      if (i < nx) add('beam-x-' + grid, 'IfcBeam', '종보 ' + grid,
        u + column, v + inset, dx - column, beamWidth, beamBase, roofBase);
      if (j < ny) add('beam-y-' + grid, 'IfcBeam', '횡보 ' + grid,
        u + inset, v + column, beamWidth, dy - column, beamBase, roofBase);
    }
  }
  return members;
}
