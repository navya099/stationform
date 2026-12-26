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
    const status = Math.abs(gap) < 1e-8 ? '접촉' : gap < 0 ? '간섭' : '이격';
    return { ...limit, gap, status };
  });
  const [vehicle, structure] = limits;
  if (['width', 'height', 'belowRail'].some((key) => vehicle[key] > structure[key])) {
    throw new Error('건축한계가 차량한계를 포함하도록 전폭·높이·깊이를 확인하세요.');
  }
  return limits;
}
