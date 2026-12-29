import { canopyRow } from './platform-families.mjs';

export const accessTypes = new Map([
  ['none', '미배치'], ['stairs', '계단'], ['escalator', '에스컬레이터'],
  ['lift', '엘리베이터'], ['ramp', '경사로'],
]);

function dimensions(type, rise) {
  switch (type) {
    case 'stairs': {
      const steps = Math.ceil(rise / 0.17);
      if (steps > 2000) throw new RangeError('계단 단수가 2,000단을 초과합니다. 접속 표고를 확인하세요.');
      return { cls: 'IfcStairFlight', width: 1.5, run: steps * 0.3, steps };
    }
    case 'escalator':
      return { cls: 'IfcTransportElement', predefined: 'ESCALATOR', width: 1.5, run: rise / Math.tan(Math.PI / 6) };
    case 'lift':
      return { cls: 'IfcTransportElement', predefined: 'ELEVATOR', width: 2, run: 2 };
    case 'ramp':
      return { cls: 'IfcRampFlight', width: 1.5, run: rise * 12 };
    default:
      throw new RangeError('수직 이동시설 형식을 확인하세요.');
  }
}

// The near edge coincides with the deck end. Extend normal to that edge into the receiving area.
export function verticalAccess(civil, link, levels, plaza, building) {
  const facilities = [];
  for (const side of ['plaza', 'station']) {
    const type = link[side + 'Access'];
    const difference = levels[side + 'LevelDifference'];
    if (type === 'none' || Math.abs(difference) < 1e-8) continue;
    const station = side === 'station';
    const startLevel = station ? levels.endLevel : levels.startLevel;
    const endLevel = startLevel - difference;
    const center = link.centerline[station ? 1 : 0];
    const edge = link.footprint[station ? 2 : 0];
    const half = Math.hypot(edge.x - center.x, edge.y - center.y);
    const ux = (edge.x - center.x) / half;
    const uy = (edge.y - center.y) / half;
    const { run, width, ...spec } = dimensions(type, Math.abs(difference));
    const point = (offset, distance) => ({
      x: center.x + ux * offset - uy * distance,
      y: center.y + uy * offset + ux * distance,
    });
    const footprint = [point(-width / 2, 0), point(width / 2, 0), point(width / 2, run), point(-width / 2, run)];
    const boundary = station ? building.footprint : plaza;
    const sides = [[footprint[0], footprint[3]], [footprint[1], footprint[2]], [footprint[2], footprint[3]]];
    const outside = footprint.slice(2).some(({ x, y }) => !civil.pointInPoly(x, y, boundary))
      || boundary.some((p, i) => {
        const segment = [p, boundary[(i + 1) % boundary.length]];
        return sides.some((path) => (civil.crossing(path, segment)?.da ?? 0) > 1e-6);
      });
    const name = (station ? '역사' : '광장') + ' 측 ' + accessTypes.get(type);
    facilities.push({ side, type, name, run, width, startLevel, endLevel, footprint, ...spec,
      outside, narrow: width > link.width + 1e-8 || (station && !!link.entrance && width > 1.2) });
  }
  return facilities;
}

export function accessElement(facility) {
  const { side, name, type, cls, predefined, startLevel, endLevel, footprint, steps } = facility;
  const positions = [];
  const indices = [];
  function section(fraction, level) {
    const base = positions.length / 3;
    for (const index of [0, 1]) {
      const a = footprint[index];
      const b = footprint[3 - index];
      positions.push(a.x + fraction * (b.x - a.x), a.y + fraction * (b.y - a.y), level);
    }
    if (base) indices.push(base - 2, base - 1, base, base, base - 1, base + 1);
  }
  section(0, startLevel);
  if (type === 'stairs') {
    for (let i = 1; i <= steps; i++) {
      const level = startLevel + (endLevel - startLevel) * i / steps;
      section((i - 1) / steps, level);
      section(i / steps, level);
    }
  } else if (type === 'lift') {
    section(1, startLevel);
    section(1, endLevel);
    section(0, endLevel);
    indices.push(6, 7, 0, 0, 7, 1, 0, 2, 4, 0, 4, 6, 1, 5, 3, 1, 7, 5);
    if (endLevel > startLevel) indices.reverse();
  } else {
    section(1, endLevel);
  }
  return { tag: 'vertical-' + side, name, cls, predefined, body: { kind: 'mesh', positions, indices } };
}

export function accessSummary(item) {
  const warnings = [item.outside && '경계 초과', item.narrow && '접속 폭 검토', item.columnConflict && '캐노피 기둥 간섭 검토',
    item.frameConflicts && '골조 간섭 ' + item.frameConflicts.join(', ')].filter(Boolean);
  return [item.name, `높이 차 ${Math.abs(item.endLevel - item.startLevel).toFixed(2)} m`, `폭 ${item.width.toFixed(2)} m × 수평 길이 ${item.run.toFixed(2)} m`,
    ...(item.steps ? [`${item.steps}단`] : []), ...warnings].join(' · ');
}

export const platformAccessTypes = ['stairs', 'escalator', 'lift'];

// Straight concept flights follow the station tangent. The hall is the fixed end.
export function platformAccess(civil, platform, layout, platforms, building, spaces, reference, station, profile) {
  const types = platformAccessTypes.filter(type => {
    if (platform[type] !== undefined && typeof platform[type] !== 'boolean') {
      throw new RangeError(`승강장 ${accessTypes.get(type)} 생성 여부는 true 또는 false로 입력하세요.`);
    }
    return platform[type];
  });
  if (!types.length || !building) return [];
  const hall = spaces?.spaces.find(space => space.name === '대합실');
  const cos = Math.cos(reference.dir);
  const sin = Math.sin(reference.dir);
  const center = hall ? (hall.center.x - reference.x) * cos + (hall.center.y - reference.y) * sin : 0;
  const half = (hall ? hall.area / building.width : building.length) / 2;
  const startLevel = building.floorLevel + (building.frame ? building.floorThickness : 0);
  const z = along => profile.elevationAt(Math.max(platform.start, Math.min(platform.end, station + along)))
    + platform.heightAboveRail;
  const point = (along, offset) => ({
    x: reference.x + cos * along + sin * offset, y: reference.y + sin * along - cos * offset,
  });
  const both = platform.stairs && platform.escalator;
  const gap = platform.lift ? 1.5 : both ? 0.5 : 0;
  const longer = platform.end - station - center >= station + center - platform.start ? 1 : -1;
  const result = [];
  for (const [index, deck] of layout.decks.entries()) {
    for (const type of types) {
      const lift = type === 'lift';
      const dir = lift ? 1 : both && type === 'escalator' ? -longer : longer;
      const from = center + (lift ? -1 : dir * gap);
      const levelAt = run => z(lift ? center : from + dir * run);
      if (Math.abs(startLevel - levelAt(0)) < 1e-8) continue;
      // Account for longitudinal grade at the moving platform landing.
      let spec = dimensions(type, Math.abs(startLevel - levelAt(0)));
      for (let i = 0; i < 30 && !lift; i++) {
        const next = dimensions(type, Math.abs(startLevel - levelAt(spec.run)));
        if (Math.abs(next.run - spec.run) < 1e-7 || (type === 'stairs' && next.steps <= spec.steps)) break;
        if (i === 29) throw new RangeError('승강장 연결 길이를 산정할 수 없습니다. 종단 경사를 확인하세요.');
        spec = next;
      }
      const { width, run } = spec;
      const endLevel = levelAt(run);
      // Prefer the track-side aisle between the safety line and the canopy column row.
      const edge = Math.abs(deck.edgeOffset);
      const row = canopyRow(platform.width, deck.island);
      const preferred = platform.canopy ? row - 0.3 - width / 2 : platform.width / 2;
      const available = building.width / 2 - edge - width / 2 - 0.1;
      const inset = Math.min(platform.width / 2, Math.max(0.9 + width / 2, Math.min(preferred, available)));
      const offset = Math.sign(deck.edgeOffset) * (edge + inset);
      const corners = distance => [-1, 1].map(sign => point(from + dir * distance, offset + dir * sign * width / 2));
      const footprint = [...corners(0), ...corners(run).reverse()];
      const outside = Math.abs(offset) + width / 2 > building.width / 2
        || (lift ? 1 : gap) > half
        || footprint.some(({ x, y }) => !civil.pointInPoly(x, y, platforms[index]));
      result.push({ ...spec, side: `platform-${index + 1}-${type}`, type, startLevel, endLevel, footprint,
        name: `${index + 1}번 승강장 ${accessTypes.get(type)}`, outside,
        columnConflict: Boolean(platform.canopy && Math.abs(inset - row) < width / 2 + 0.2),
        narrow: inset - width / 2 < 1 });
    }
  }
  return result;
}
