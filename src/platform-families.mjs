import { rectangularSweep } from './rectangular-sweep.mjs';

export const familyLabels = {
  canopy: '캐노피·기둥',
  safetyLine: '안전선',
  screenDoors: '스크린도어',
};

export function canopyRow(width, island) {
  return island ? width / 2 : width * 0.65;
}

export function platformFamilies(platform, alignment, profile, station, offsetPoint, reverse = false) {
  const { start, end, edgeOffset, width, heightAboveRail } = platform;
  const length = end - start;
  const side = Math.sign(edgeOffset) * (reverse ? -1 : 1);
  const elements = [];
  const outlines = [];
  const counts = new Map();
  for (const key of Object.keys(familyLabels)) {
    if (platform[key] !== undefined && typeof platform[key] !== 'boolean') {
      throw new RangeError(`${familyLabels[key]} 생성 여부는 true 또는 false로 입력하세요.`);
    }
  }
  if (!Object.keys(familyLabels).some((key) => platform[key] === true)) return { elements, outlines };
  if (length > 5000) throw new RangeError('승강장 부재 생성 구간은 5,000 m 이내로 설정하세요.');
  if (platform.canopy && (width < 2 || length < 1)) throw new RangeError('캐노피는 승강장 폭 2 m, 길이 1 m 이상이 필요합니다.');
  if (platform.safetyLine && width < 0.85) throw new RangeError('안전선은 승강장 폭 0.85 m 이상이 필요합니다.');
  if (platform.screenDoors && (width < 0.25 || length < 2)) throw new RangeError('스크린도어는 승강장 폭 0.25 m, 길이 2 m 이상이 필요합니다.');

  function add(layer, cls, name, from, to, inner, outer, base, height) {
    const sweep = rectangularSweep();
    const first = [];
    const second = [];
    const offsets = [edgeOffset + side * inner, edgeOffset + side * outer];
    if (side < 0) offsets.reverse();
    const count = Math.max(1, Math.ceil(to - from));
    for (let i = 0; i <= count; i++) {
      const distance = i === count ? to : from + (to - from) * i / count;
      const center = alignment.pointAt(distance);
      const bottom = profile.elevationAt(distance) + heightAboveRail + base;
      const left = offsetPoint(center, offsets[0]);
      const right = offsetPoint(center, offsets[1]);
      first.push(left);
      second.push(right);
      sweep.append(left, right, bottom, bottom + height);
    }
    const sequence = (counts.get(layer) ?? 0) + 1;
    counts.set(layer, sequence);
    const tag = `platform-${layer}-${sequence}`;
    elements.push({ tag, layer, cls, name, body: sweep.finish() });
    const outline = { layer, footprint: [...first, ...second.reverse()] };
    if (station >= from && station <= to) {
      const z = profile.elevationAt(station) + heightAboveRail + base;
      outline.section = [
        { o: offsets[0], z }, { o: offsets[1], z },
        { o: offsets[1], z: z + height }, { o: offsets[0], z: z + height },
      ];
    }
    outlines.push(outline);
  }

  if (platform.canopy) {
    add('CANOPY', 'IfcRoof', '승강장 지붕', start, end, 0.3, width - 0.3, 3.5, 0.2);
    const bays = Math.ceil(length / 8);
    const row = canopyRow(width, platform.island);
    for (let i = 0; i < bays; i++) {
      const center = start + length * (i + 0.5) / bays;
      add('CANOPY_COLUMN', 'IfcColumn', `캐노피 기둥 ${i + 1}`, center - 0.2, center + 0.2,
        row - 0.2, row + 0.2, 0, 3.5);
    }
  }
  if (platform.safetyLine) {
    add('SAFETY_LINE', 'IfcCovering', '승강장 안전선', start, end, 0.7, 0.85, 0, 0.01);
  }
  if (platform.screenDoors) {
    const count = Math.max(1, Math.round(length / 5));
    for (let i = 0; i < count; i++) {
      const a = start + i * length / count;
      const b = start + (i + 1) * length / count;
      const center = (a + b) / 2;
      add('PSD_PANEL', 'IfcPlate', `고정 패널 ${i + 1}A`, a, center - 0.8, 0.1, 0.2, 0, 2.2);
      add('PSD_DOOR', 'IfcDoor', `스크린도어 ${i + 1}`, center - 0.8, center + 0.8, 0.1, 0.2, 0, 2.2);
      add('PSD_PANEL', 'IfcPlate', `고정 패널 ${i + 1}B`, center + 0.8, b, 0.1, 0.2, 0, 2.2);
    }
  }
  return { elements, outlines };
}
