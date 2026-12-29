// Split the infill around each opening so IFC and the viewer use the same solids.
export function addStationWalls(building, layout, grid, add) {
  const { length, width, columnX, columnY } = building;
  const { nx, ny, dx, dy } = grid;
  const base = building.floorLevel + building.floorThickness;
  const top = building.roofLevel - building.roofThickness - building.beamDepth;
  const thickness = Math.min(0.2, columnX, columnY);
  const middle = Math.floor(ny / 2);
  if (top - base < 2.2 || dy - columnY < 1.4) {
    throw new RangeError('출입문 배치에는 보 아래 높이 2.2 m와 횡방향 기둥 사이 폭 1.4 m 이상이 필요합니다.');
  }

  const partitions = [];
  let boundary = 0;
  for (const space of layout?.spaces ?? []) {
    boundary += space.area / width;
    if (length - boundary < 1e-8) break;
    if (boundary < thickness * 1.5 || length - boundary < thickness * 1.5
        || boundary - (partitions.at(-1) ?? 0) < thickness) {
      throw new RangeError('벽체를 배치할 수 있도록 공간 구획 사이의 간격을 늘리세요.');
    }
    partitions.push(boundary);
  }

  function panel(id, along, offset, start, end, opening, interior = false) {
    const label = interior ? '내벽' : '외벽';
    function piece(part, cls, name, a, b, low, high) {
      const rect = along ? [a, offset, b - a, thickness] : [offset, a, thickness, b - a];
      add(`${part}-${id}`, cls, `${name} ${id}`, ...rect, low, high);
    }
    const span = end - start;
    if (!opening || (opening === 'window' && span < 1.2)) {
      piece('wall', 'IfcWall', label, start, end, base, top);
      return;
    }
    const door = opening === 'door';
    const size = door ? (interior ? 0.9 : 1.2) : Math.min(2.4, span * 0.6);
    const center = door ? (middle + 0.5) * dy + columnY / 2 : (start + end) / 2;
    const left = center - size / 2;
    const right = left + size;
    const sill = base + (door ? 0 : 0.9);
    const head = base + 2.1;
    piece('left', 'IfcWall', label + ' 좌측', start, left, base, top);
    piece('right', 'IfcWall', label + ' 우측', right, end, base, top);
    piece('head', 'IfcWall', label + ' 상부', left, right, head, top);
    if (!door) piece('sill', 'IfcWall', label + ' 하부', left, right, base, sill);
    piece(opening, door ? 'IfcDoor' : 'IfcWindow', door ? '출입문' : '창문', left, right, sill, head);
  }

  for (let i = 0; i < nx; i++) {
    const start = i * dx + columnX;
    const end = (i + 1) * dx;
    const cuts = [start, ...partitions.filter((x) => x > start && x < end), end];
    for (let k = 1; k < cuts.length; k++) {
      for (const [side, offset] of [0, width - thickness].entries()) {
        panel(`X${side + 1}-${i + 1}-${k}`, true, offset, cuts[k - 1], cuts[k], 'window');
      }
    }
  }
  for (let j = 0; j < ny; j++) {
    const start = j * dy + columnY;
    const end = (j + 1) * dy;
    panel(`Y1-${j + 1}`, false, 0, start, end, j === middle ? 'door' : 'window');
    panel(`Y2-${j + 1}`, false, length - thickness, start, end, 'window');
  }

  for (const [index, x] of partitions.entries()) {
    const offset = x - thickness / 2;
    const columnLine = Math.round((x - columnX / 2) / dx) * dx;
    const crossesColumns = offset < columnLine + columnX && offset + thickness > columnLine;
    for (let j = 0; j < ny; j++) {
      const start = crossesColumns ? j * dy + columnY : j === 0 ? thickness : j * dy;
      const end = crossesColumns ? (j + 1) * dy : j === ny - 1 ? width - thickness : (j + 1) * dy;
      panel(`P${index + 1}-${j + 1}`, false, offset, start, end, j === middle ? 'door' : null, true);
    }
  }
}
