const ns = 'http://www.w3.org/2000/svg';

function draw(svg, tag, attributes, label) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (label !== undefined) node.textContent = label;
  svg.append(node);
  return node;
}

function polyline(svg, points, project, className, closed = false) {
  return draw(svg, closed ? 'polygon' : 'polyline', {
    points: points.map(project).map(([x, y]) => `${x},${y}`).join(' '),
    class: `line ${className}`,
  });
}

export function drawPlan(svg, study, alternative) {
  svg.replaceChildren();
  const { tracks, platforms, plaza } = study.plan;
  const { line } = study.section;
  const footprint = study.stationBuilding?.footprint ?? [];
  const road = study.accessRoad;
  const link = study.pedestrianLink;
  let minX = line[0].x;
  let maxX = minX;
  let minY = line[0].y;
  let maxY = minY;
  const accessPaths = study.alternatives.flatMap((option) => (option.facilities ?? []).map((item) => item.footprint));
  const boundaries = study.alternatives.map(({ gradingBoundary }) => gradingBoundary);
  for (const path of [...tracks, ...platforms, plaza, line, footprint, road?.footprint ?? [], link?.footprint ?? [], ...accessPaths, ...study.platform.facilities.map(item => item.footprint), ...boundaries]) {
    for (const { x, y } of path) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  const width = maxX - minX;
  const height = maxY - minY;
  const scale = Math.min(628 / Math.max(width, 1), 215 / Math.max(height, 1));
  const project = ({ x, y }) => [
    340 + (x - minX - width / 2) * scale,
    135 - (y - minY - height / 2) * scale,
  ];
  polyline(svg, plaza, project, 'plaza', true);
  if (road) {
    polyline(svg, road.footprint, project, 'access-road', true);
    polyline(svg, road.centerline, project, 'road-centerline');
  }
  polyline(svg, alternative.gradingBoundary, project, 'grading', true);
  for (const platform of platforms) polyline(svg, platform, project, 'platform', true);
  for (const item of study.platform.outlines ?? []) {
    polyline(svg, item.footprint, project, 'platform-part ' + item.layer, true);
  }
  if (footprint.length) polyline(svg, footprint, project, 'station-building', true);
  if (link) {
    polyline(svg, link.footprint, project, link.type === 'underpass' ? 'pedestrian-link pedestrian-underpass' : 'pedestrian-link', true);
  }
  for (const item of [...study.platform.facilities, ...(alternative.facilities ?? [])]) {
    polyline(svg, item.footprint, project, 'cut', true);
    const [x, y] = project(item.footprint[2]);
    draw(svg, 'text', { x, y: y - 4 }, item.name);
  }
  if (link?.entrance) {
    polyline(svg, link.centerline, project, 'cut');
    const [cx, cy] = project(link.entrance.point);
    draw(svg, 'circle', { cx, cy, r: 3, class: 'mark' });
    draw(svg, 'text', { x: cx + 6, y: cy - 5 }, '출입문');
  }
  for (const track of tracks) polyline(svg, track, project, 'track');
  polyline(svg, line, project, 'cut');
  for (const end of [line[0], line.at(-1)]) {
    const [x, y] = project(end);
    draw(svg, 'text', { x: x + 7, y: y - 5 }, 'A');
  }
  const [cx, cy] = project(study.station);
  draw(svg, 'circle', { cx, cy, r: 4, class: 'mark' });
}

export function drawBuildingPlan(svg, building, layout) {
  svg.replaceChildren();
  const [leftStart, rightStart, , leftEnd] = building.footprint;
  const alongX = (leftEnd.x - leftStart.x) / building.length;
  const alongY = (leftEnd.y - leftStart.y) / building.length;
  const acrossX = (rightStart.x - leftStart.x) / building.width;
  const acrossY = (rightStart.y - leftStart.y) / building.width;
  const scale = Math.min(620 / building.length, 170 / building.width);
  const project = ({ x, y }) => {
    const dx = x - leftStart.x;
    const dy = y - leftStart.y;
    return [
      340 + (dx * alongX + dy * alongY - building.length / 2) * scale,
      105 + (dx * acrossX + dy * acrossY - building.width / 2) * scale,
    ];
  };
  polyline(svg, building.footprint, project, 'building-outline', true);
  for (const [index, space] of (layout?.spaces ?? []).entries()) {
    const number = String(index + 1);
    const group = draw(svg, 'g', {});
    draw(group, 'title', {}, space.name);
    polyline(group, space.footprint, project, 'building-space', true);
    const labelWidth = space.area / building.width * scale;
    if (labelWidth >= number.length * 8 + 6 && building.width * scale >= 18) {
      const [x, y] = project(space.center);
      draw(group, 'text', { x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, number);
    }
  }
}

export function drawSection(svg, study, alternative) {
  svg.replaceChildren();
  const ground = study.section.ground;
  const planned = alternative.plannedSection;
  const platform = study.platform.section;
  const building = study.stationBuilding?.section ?? [];
  const railLevel = study.station.railLevel;
  const platformEnds = study.platform.decks.map(({ edgeOffset, outerOffset }) => [
    { o: edgeOffset, z: platform.level }, { o: outerOffset, z: platform.level },
  ]);
  const centers = study.platform.trackOffsets.map((o) => ({ o, z: railLevel }));
  let minO = 0;
  let maxO = 0;
  let minZ = railLevel;
  let maxZ = railLevel;
  const parts = (study.platform.outlines ?? []).filter((item) => item.section);
  const limits = study.clearances ?? [];
  const allPlanned = study.alternatives.flatMap(({ plannedSection }) => plannedSection);
  for (const run of [...ground, ...allPlanned, ...platformEnds, centers, building, ...limits.map((limit) => limit.section), ...parts.map((item) => item.section)]) {
    for (const { o, z } of run) {
      minO = Math.min(minO, o);
      maxO = Math.max(maxO, o);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  }
  const verticalPad = Math.max((maxZ - minZ) * .13, .3);
  minZ -= verticalPad;
  maxZ += verticalPad;
  const project = ({ o, z }) => [
    70 + (o - minO) / Math.max(maxO - minO, 1) * 580,
    205 - (z - minZ) / (maxZ - minZ) * 175,
  ];
  for (let i = 0; i <= 4; i++) {
    const z = minZ + i / 4 * (maxZ - minZ);
    const [, y] = project({ o: 0, z });
    draw(svg, 'line', { x1: 70, x2: 650, y1: y, y2: y, class: 'grid' });
    draw(svg, 'text', { x: 62, y: y + 4, 'text-anchor': 'end' }, z.toFixed(1));
  }
  for (const run of ground) polyline(svg, run, project, 'surface');
  for (const run of planned) polyline(svg, run, project, 'planned');
  if (building.length) polyline(svg, building, project, 'station-building', true);
  for (const limit of limits) polyline(svg, limit.section, project, limit.kind + '-limit', true);
  for (const ends of platformEnds) polyline(svg, ends, project, 'platform-line');
  for (const item of parts) polyline(svg, item.section, project, 'platform-part ' + item.layer, true);
  for (const [index, center] of centers.entries()) {
    const [cx, cy] = project(center);
    draw(svg, 'circle', { cx, cy, r: 4, class: 'mark' });
    draw(svg, 'text', { x: cx, y: 224, 'text-anchor': 'middle' }, centers.length === 1 ? '선로 중심' : String(index + 1));
  }
  draw(svg, 'text', { x: 70, y: 224 }, `${minO.toFixed(1)} m`);
  draw(svg, 'text', { x: 650, y: 224, 'text-anchor': 'end' }, `+${maxO.toFixed(1)} m`);
}
