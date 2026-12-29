// Each transverse section runs from left to right in increasing station order.
export function rectangularSweep() {
  const positions = [];
  const indices = [0, 1, 2, 0, 2, 3];
  function append(left, right, bottom, top) {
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
  }
  function finish() {
    const last = positions.length / 3 - 4;
    indices.push(last, last + 2, last + 1, last, last + 3, last + 2);
    return { kind: 'mesh', positions, indices };
  }
  return { append, finish };
}
