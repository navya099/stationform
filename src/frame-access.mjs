// Station frame and platform flights share the tangent axes. Distances are metres.
const epsilon = 1e-7;
export const headroom = 2.1;

function intersection(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.right, b.right);
  const top = Math.min(a.top, b.top);
  if (right - x > epsilon && top - y > epsilon) return { x, y, right, top };
}

// Preserve a single selectable member even when a cut reaches a slab edge.
function subtract(rect, opening) {
  const cut = intersection(rect, opening);
  if (!cut) return [rect];
  return [
    { ...rect, right: cut.x }, { ...rect, x: cut.right },
    { ...cut, y: rect.y, top: cut.y }, { ...cut, y: cut.top, top: rect.top },
  ].filter(r => r.right - r.x > epsilon && r.top - r.y > epsilon);
}

// Fraction of the flight whose walking surface or headroom enters this height band.
function interval({ type, startLevel, endLevel, steps }, { z0, z1 }) {
  if (type === 'lift') {
    if (Math.min(startLevel, endLevel) < z1 - epsilon && Math.max(startLevel, endLevel) > z0 + epsilon) return [0, 1];
    return;
  }
  const rise = endLevel - startLevel;
  const a = (z0 - headroom + epsilon - startLevel) / rise;
  const b = (z1 - epsilon - startLevel) / rise;
  const low = Math.min(a, b);
  const high = Math.max(a, b);
  // Each tread occupies [(i-1)/n, i/n] at the elevation of step i.
  const from = Math.max(0, steps ? (Math.ceil(low * steps) - 1) / steps : low);
  const to = Math.min(1, steps ? Math.floor(high * steps) / steps : high);
  if (to > from) return [from, to];
}

export function reviewFrameAccess(members, facilities) {
  if (!members || !facilities.length) return;
  const floor = members.find(member => member.tag === 'floor');
  const [origin, across, , along] = floor.body.pts;
  const ux = (along.x - origin.x) / floor.length;
  const uy = (along.y - origin.y) / floor.length;
  const vx = (across.x - origin.x) / floor.width;
  const vy = (across.y - origin.y) / floor.width;
  const point = (x, y) => ({ x: origin.x + x * ux + y * vx, y: origin.y + x * uy + y * vy });
  const ring = ({ x, y, right, top }) => [point(x, y), point(x, top), point(right, top), point(right, y)];
  const project = ({ x, y }) => ({
    x: (x - origin.x) * ux + (y - origin.y) * uy,
    y: (x - origin.x) * vx + (y - origin.y) * vy,
  });
  const bounds = (a, b) => ({
    x: Math.min(a.x, b.x), right: Math.max(a.x, b.x), y: Math.min(a.y, b.y), top: Math.max(a.y, b.y),
  });
  const flights = facilities.map(item => {
    const [a, , b] = item.footprint.map(project);
    return { item, at: t => a.x + (b.x - a.x) * t, a, b };
  });
  for (const member of members) {
    const slab = member.tag === 'floor' || member.tag === 'roof';
    if (!slab && !['IfcColumn', 'IfcBeam'].includes(member.cls)) continue;
    const { body } = member;
    const rect = bounds(project(body.pts[0]), project(body.pts[2]));
    let pieces = [rect];
    for (const { item, at, a, b } of flights) {
      const range = interval(item, body);
      if (!range) continue;
      const cut = intersection(rect, bounds({ x: at(range[0]), y: a.y }, { x: at(range[1]), y: b.y }));
      if (!cut) continue;
      if (slab) {
        (member.openings ??= []).push({ name: item.name, side: item.side, pts: ring(cut) });
        pieces = pieces.flatMap(piece => subtract(piece, cut));
      } else {
        (member.conflicts ??= []).push(item.name);
        (item.frameConflicts ??= []).push(member.name);
      }
    }
    if (member.openings) member.parts = pieces.map(ring);
  }
}

export function frameReviewSummary(members) {
  const count = tag => members.find(member => member.tag === tag)?.openings?.length ?? 0;
  const conflicts = members.filter(member => member.conflicts).length;
  return `바닥 개구부 ${count('floor')}개 · 지붕 개구부 ${count('roof')}개 · 기둥·보 간섭 ${conflicts}개 (여유 높이 ${headroom} m)`;
}
