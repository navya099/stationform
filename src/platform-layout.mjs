export const layouts = new Map([
  ['single', '단선 단측식'],
  ['side', '복선 상대식'],
  ['island', '복선 섬식'],
  ['mixed', '복선 혼합식'],
]);

// Signed offsets follow the LandXML reference alignment, positive to the right.
export function platformLayout(platform) {
  const { layout = 'single', edgeOffset, width } = platform;
  if (!layouts.has(layout)) throw new RangeError('지원하지 않는 승강장 배치입니다.');
  const sign = Math.sign(edgeOffset);
  const island = layout === 'island' || layout === 'mixed';
  const trackOffsets = [0];
  const decks = [{ edgeOffset, outerOffset: edgeOffset + sign * width, island }];
  if (layout === 'side') {
    const spacing = platform.trackSpacing ?? 4.5;
    if (!Number.isFinite(spacing) || spacing <= 0) throw new RangeError('선로 중심 간격은 양수여야 합니다.');
    trackOffsets.push(-sign * spacing);
    decks.push({ edgeOffset: trackOffsets[1] - edgeOffset, outerOffset: trackOffsets[1] - edgeOffset - sign * width });
  }
  if (island) {
    trackOffsets.push(2 * edgeOffset + sign * width);
    if (platform.safetyLine && width <= 1.7) throw new RangeError('섬식 양측 안전선에는 폭 1.7 m 초과가 필요합니다.');
    if (platform.screenDoors && width <= 0.4) throw new RangeError('섬식 양측 스크린도어에는 폭 0.4 m 초과가 필요합니다.');
  }
  if (layout === 'mixed') decks.push({ edgeOffset: -edgeOffset, outerOffset: -edgeOffset - sign * width });
  return { layout, label: layouts.get(layout), trackOffsets, decks };
}
