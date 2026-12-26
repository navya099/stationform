function clearanceStatus(gap) {
  return Math.abs(gap) < 1e-8 ? '접촉' : gap < 0 ? '간섭' : '이격';
}

// Both envelopes and the station mass are centred on the reference track.
export function railClearances(input, railLevel, building) {
  if (input == null) return undefined;
  const limits = [
    ['vehicle', '차량한계'],
    ['structure', '건축한계'],
  ].map(([kind, label]) => {
    const { width, height, belowRail = 0 } = input[kind] ?? {};
    const bottom = railLevel - belowRail;
    const top = railLevel + height;
    if (![width, height, belowRail, bottom, top].every(Number.isFinite)
        || width <= 0 || height <= 0 || belowRail < 0) {
      throw new Error(`${label}의 전폭·높이는 양수, 레일면 아래 깊이는 0 이상이어야 합니다.`);
    }
    const section = [
      { o: -width / 2, z: bottom }, { o: width / 2, z: bottom },
      { o: width / 2, z: top }, { o: -width / 2, z: top },
    ];
    const limit = { kind, label, width, height, belowRail, section };
    if (!building) return limit;
    const gap = Math.max(building.floorLevel - top, bottom - building.roofLevel);
    const status = clearanceStatus(gap);
    return { ...limit, gap, status };
  });
  const [vehicle, structure] = limits;
  if (['width', 'height', 'belowRail'].some((key) => vehicle[key] > structure[key])) {
    throw new Error('건축한계가 차량한계를 포함하도록 전폭·높이·깊이를 확인하세요.');
  }
  return limits;
}

// Clip the transverse envelope segment against the mass in its local plan axes.
function intersectsPlan(left, right, building, reference) {
  const cos = Math.cos(reference.dir);
  const sin = Math.sin(reference.dir);
  let start = 0;
  let end = 1;
  for (const [x, y, size] of [[cos, sin, building.length], [sin, -cos, building.width]]) {
    const origin = (left.x - reference.x) * x + (left.y - reference.y) * y;
    const delta = (right.x - left.x) * x + (right.y - left.y) * y;
    const half = size / 2 + 1e-8;
    if (Math.abs(delta) < 1e-10) {
      if (Math.abs(origin) > half) return false;
      continue;
    }
    const a = (-half - origin) / delta;
    const b = (half - origin) / delta;
    start = Math.max(start, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
    if (start > end) return false;
  }
  return true;
}

export function sweepLimits(limits, building, alignment, profile, station, offsetPoint) {
  if (!limits || !building) return [];
  const reference = alignment.pointAt(station);
  const { start, end } = building;
  const stations = new Set([start, station, end]);
  const count = Math.ceil(building.length);
  if (count > 100000) throw new RangeError('한계 검토 구간이 너무 깁니다. 역사 길이를 확인하세요.');
  for (let i = 1; i < count; i++) stations.add(start + building.length * i / count);
  for (const { sta } of profile.pvis) if (sta > start && sta < end) stations.add(sta);
  for (const { bvc, evc, g1, g2, L } of profile.curves) {
    const peak = bvc - g1 * L / (g2 - g1);
    for (const value of [bvc, evc, peak]) {
      if (value > start && value < end && value >= bvc && value <= evc) stations.add(value);
    }
  }
  const samples = [...stations].sort((a, b) => a - b).map((sta) => ({
    sta, point: alignment.pointAt(sta), level: profile.elevationAt(sta),
  }));
  return limits.map((limit) => {
    const positions = [];
    const indices = [0, 1, 2, 0, 2, 3];
    let worst;
    for (const { sta, point, level } of samples) {
      const left = offsetPoint(point, -limit.width / 2);
      const right = offsetPoint(point, limit.width / 2);
      const bottom = level - limit.belowRail;
      const top = level + limit.height;
      const base = positions.length / 3;
      positions.push(left.x, left.y, bottom, right.x, right.y, bottom,
        right.x, right.y, top, left.x, left.y, top);
      if (base) {
        for (let i = 0; i < 4; i++) {
          const a = base + i;
          const b = base + (i + 1) % 4;
          indices.push(a - 4, a, b, a - 4, b, b - 4);
        }
      }
      if (!intersectsPlan(left, right, building, reference)) continue;
      const gap = Math.max(building.floorLevel - top, bottom - building.roofLevel);
      if (!worst || gap < worst.gap) worst = { station: sta, gap };
    }
    const last = positions.length / 3 - 4;
    indices.push(last, last + 2, last + 1, last, last + 3, last + 2);
    limit.worst = { ...worst, status: clearanceStatus(worst.gap) };
    return { tag: limit.kind + '-limit', cls: 'IfcVirtualElement', predefined: 'CLEARANCE',
      name: limit.label, body: { kind: 'mesh', positions, indices } };
  });
}
