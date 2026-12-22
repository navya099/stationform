export function stationSpaceProgram(program) {
  if (program == null) return [];
  if (!Array.isArray(program) || !program.every((space) =>
    typeof space?.name === 'string' && space.name.trim()
      && Number.isFinite(space.area) && space.area > 0)) {
    throw new Error('공간 목록에 이름과 양수 면적(m²)을 입력하세요.');
  }
  return program.map(({ name, area }) => ({ name: name.trim(), area }));
}

export function layOutStationSpaces(building, program) {
  if (!building) return undefined;
  program = stationSpaceProgram(program);
  if (!program.length) return undefined;

  const allocatedArea = program.reduce((sum, space) => sum + space.area, 0);
  if (allocatedArea > building.footprintArea + 1e-8) {
    throw new Error('공간 면적 합계가 역사 본체의 바닥 면적을 초과합니다.');
  }

  const [leftStart, rightStart, rightEnd, leftEnd] = building.footprint;
  const interpolate = (start, end, fraction) => ({
    x: start.x + (end.x - start.x) * fraction,
    y: start.y + (end.y - start.y) * fraction,
  });
  let coveredArea = 0;
  const spaces = program.map(({ name, area }) => {
    const from = coveredArea / building.footprintArea;
    coveredArea += area;
    const to = Math.min(1, coveredArea / building.footprintArea);
    return {
      name, area,
      footprint: [
        interpolate(leftStart, leftEnd, from), interpolate(rightStart, rightEnd, from),
        interpolate(rightStart, rightEnd, to), interpolate(leftStart, leftEnd, to),
      ],
      center: interpolate(
        interpolate(leftStart, leftEnd, (from + to) / 2),
        interpolate(rightStart, rightEnd, (from + to) / 2), 0.5,
      ),
    };
  });
  return { spaces, allocatedArea, remainingArea: Math.max(0, building.footprintArea - allocatedArea) };
}
