import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewFrameAccess } from '../src/frame-access.mjs';

// Rotate the local frame and translate to survey coordinates.
const point = (x, y) => ({ x: 300000 + 0.8 * x + 0.6 * y, y: 500000 + 0.6 * x - 0.8 * y });
const ring = (x, y, length, width) =>
  [point(x, y), point(x, y + width), point(x + length, y + width), point(x + length, y)];
function member(tag, cls, z0, z1, x = 0, y = 0, length = 12, width = 8) {
  return { tag, cls, name: tag, length, width, body: { z0, z1, pts: ring(x, y, length, width) } };
}
function area([a, b, , d]) {
  return Math.abs((b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x));
}

test('descending stairs cut whole treads, clipping to the rotated floor boundary', () => {
  const floor = member('floor', 'IfcSlab', 9.7, 10);
  const stairs = { type: 'stairs', name: '계단', steps: 30, startLevel: 10, endLevel: 5.5, footprint: ring(9, 3, 9, 1.5) };
  reviewFrameAccess([floor], [stairs]);
  assert.ok(Math.abs(area(floor.openings[0].pts) - 4.5) < 1e-7);
  assert.ok(Math.abs(floor.parts.reduce((sum, pts) => sum + area(pts), 0) - 91.5) < 1e-7);
});

test('ascending flight cuts roof and flags only beams and columns inside walking clearance', () => {
  const floor = member('floor', 'IfcSlab', -0.3, 0);
  const roof = member('roof', 'IfcRoof', 5.8, 6);
  const near = member('low', 'IfcBeam', 5, 5.8, 1, 0, 0.4);
  const beam = member('cross', 'IfcBeam', 5, 5.8, 7, 0, 0.4);
  const column = member('post', 'IfcColumn', 0, 5.8, 4, 3, 0.5, 0.5);
  const tangent = member('edge', 'IfcColumn', 0, 5.8, 4, 4.5, 0.5, 0.5);
  const flight = { type: 'escalator', name: '에스컬레이터', startLevel: 0, endLevel: 6, footprint: ring(0, 3, 12, 1.5) };
  reviewFrameAccess([floor, roof, near, beam, column, tangent], [flight]);
  assert.equal(floor.openings, undefined);
  assert.ok(Math.abs(area(roof.openings[0].pts) - 6.9) < 1e-5);
  assert.deepEqual(flight.frameConflicts, ['cross', 'post']);
  assert.deepEqual(beam.conflicts, [flight.name]);
  assert.equal(tangent.conflicts, undefined);
});
