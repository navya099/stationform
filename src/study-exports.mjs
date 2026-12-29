import { accessSummary } from './vertical-access.mjs';
const layers = {
  TRACK_CENTER: 7,
  PEDESTRIAN_AXIS: 2,
  VERTICAL_ACCESS: 2,
  SLAB_OPENING: 1, ROOF_OPENING: 1, FRAME_CONFLICT: 1,
  PLATFORM: 4,
  CANOPY: 5, CANOPY_COLUMN: 7, SAFETY_LINE: 2, PSD_PANEL: 4, PSD_DOOR: 3,
  PLAZA: 3,
  ACCESS_ROAD: 30,
  ROAD_CENTER: 32,
  PEDESTRIAN_LINK: 4,
  PEDESTRIAN_UNDERPASS: 4,
  STATION_BUILDING: 6,
  STATION_SPACE: 4,
  STATION_COLUMN: 6,
  STATION_WALL: 7,
  STATION_DOOR: 2,
  STATION_WINDOW: 4,
  GRADING_LIMIT: 94,
  SECTION_CUT: 2,
  EXISTING_GROUND: 8,
  PROPOSED_GROUND: 3,
  RAIL_LEVEL: 1,
  VEHICLE_LIMIT: 4,
  STRUCTURE_LIMIT: 2,
  ANNOTATIONS: 7,
};

function cell(value) {
  if (typeof value === 'number') return String(value);
  // Quoting is required independently of neutralizing formulas in spreadsheet apps.
  const text = /^[\s\uFEFF]*[=+\-@]/.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function writeEarthworkCsv(study, revision) {
  const headers = ['계산 ID', '선로', '종단', '측점 (m)', '대안', '광장 계획고 (m)', '절토 (m³)',
    '성토 (m³)', '순성토 (m³)', '격자 크기 (m)', '계산 면적 (m²)',
    '진입로 길이 (m)', '진입로 종단경사 (%)', '검토 경사 (%)', '경사 초과', '토공량 범위',
    '보행 연결 형식', '보행 길이 (m)', '보행 시작 표고 (m)', '보행 끝 표고 (m)', '보행 종단경사 (%)',
    '광장 접속 표고차 (m)', '역사 접속 표고차 (m)', '출입문', '문턱 표고 (m)', '통로 실길이 (m)', '양단 수직 이동 합계 (m)', '광장 측 수직 이동', '역사 측 수직 이동'];
  const rows = study.alternatives.map(({ name, plazaLevel, earthwork, accessRoad, pedestrianLink, facilities = [] }) => [
    revision, study.track.name, study.track.profile, study.station.value, name, plazaLevel,
    earthwork.cut, earthwork.fill, earthwork.net, earthwork.cell, earthwork.area,
    study.accessRoad?.length ?? '', accessRoad?.gradePercent ?? '', study.accessRoad?.maxGradePercent ?? '',
    accessRoad ? (accessRoad.exceedsLimit ? '예' : '아니오') : '',
    study.accessRoad ? '광장·진입로' : '광장',
    study.pedestrianLink?.label ?? '', study.pedestrianLink?.length ?? '', pedestrianLink?.startLevel ?? '',
    pedestrianLink?.endLevel ?? '', pedestrianLink?.gradePercent ?? '', pedestrianLink?.plazaLevelDifference ?? '',
    pedestrianLink?.stationLevelDifference ?? '', study.pedestrianLink?.entrance?.id ?? '',
    study.pedestrianLink?.entrance?.level ?? '', pedestrianLink?.walkingSurfaceLength ?? '',
    pedestrianLink?.verticalTransfer ?? '',
    ...['plaza', 'station'].map((side) => {
      const item = facilities.find((entry) => entry.side === side);
      return item ? accessSummary(item) : '';
    }),
  ]);
  if (study.platform.facilities.length) {
    headers.push('승강장 수직 이동');
    for (const row of rows) row.push(study.platform.facilities.map(accessSummary).join(' / '));
  }
  return csvTable(headers, rows);
}

export function writeSpaceCsv(study, revision) {
  const building = study.stationBuilding;
  if (!building) throw new Error('역사 본체를 먼저 배치하세요.');
  const layout = study.spaceLayout;
  const headers = ['계산 ID', '선로', '측점 (m)', '역사 형식', '바닥 표고 (m)', '구획', '공간', '면적 (m²)', '집계 면적 (m²)'];
  const common = [revision, study.track.name, study.station.value, building.label, building.floorLevel];
  const rows = (layout?.spaces ?? []).map(({ name, area }, index) => [...common, index + 1, name, area, '']);
  rows.push(
    [...common, '', '배정 합계', '', layout?.allocatedArea ?? 0],
    [...common, '', '미배정', '', layout?.remainingArea ?? building.footprintArea],
    [...common, '', '바닥 면적', '', building.footprintArea],
  );
  return csvTable(headers, rows);
}

function csvTable(headers, rows) {
  return '\uFEFF' + [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

function polyline(layer, pts, closed = false) {
  return { type: 'poly', layer, pts, closed };
}

function label(x, y, text, h = 0.8) {
  return { type: 'text', layer: 'ANNOTATIONS', x, y, text, h };
}

function planEntities(study, alternative) {
  const { tracks, platforms, plaza } = study.plan;
  const { line } = study.section;
  return [
    ...tracks.map((track) => polyline('TRACK_CENTER', track)),
    ...platforms.map((platform) => polyline('PLATFORM', platform, true)),
    ...(study.platform.outlines ?? []).map(({ layer, footprint }) => polyline(layer, footprint, true)),
    polyline('PLAZA', plaza, true),
    ...(study.accessRoad ? [
      polyline('ACCESS_ROAD', study.accessRoad.footprint, true),
      polyline('ROAD_CENTER', study.accessRoad.centerline),
    ] : []),
    ...(study.stationBuilding ? [polyline('STATION_BUILDING', study.stationBuilding.footprint, true)] : []),
    ...(study.pedestrianLink ? [polyline(
      study.pedestrianLink.type === 'underpass' ? 'PEDESTRIAN_UNDERPASS' : 'PEDESTRIAN_LINK',
      study.pedestrianLink.footprint, true,
    )] : []),
    ...(study.pedestrianLink?.entrance ? [
      polyline('PEDESTRIAN_AXIS', study.pedestrianLink.centerline),
      label(study.pedestrianLink.entrance.point.x, study.pedestrianLink.entrance.point.y,
        '출입문 ' + study.pedestrianLink.entrance.id),
    ] : []),
    ...[...study.platform.facilities, ...(alternative.facilities ?? [])].flatMap((item) => [
      polyline('VERTICAL_ACCESS', item.footprint, true),
      label(item.footprint[2].x, item.footprint[2].y, item.name),
    ]),
    polyline('GRADING_LIMIT', alternative.gradingBoundary, true),
    polyline('SECTION_CUT', line),
    ...[line[0], line.at(-1)].map(({ x, y }) => label(x, y, 'A')),
  ];
}

function sectionEntities(study, alternative) {
  const { edgeOffset, level } = study.platform.section;
  const { railLevel } = study.station;
  const profile = (runs, layer) => runs.map((run) => polyline(layer, run.map(({ o, z }) => ({ x: o, y: z }))));
  return [
    ...profile(study.section.ground, 'EXISTING_GROUND'),
    ...profile(alternative.plannedSection, 'PROPOSED_GROUND'),
    ...study.platform.decks.map((deck) => polyline('PLATFORM', [
      { x: deck.edgeOffset, y: level }, { x: deck.outerOffset, y: level },
    ])),
    ...(study.platform.outlines ?? []).filter((item) => item.section).map(({ layer, section }) =>
      polyline(layer, section.map(({ o, z }) => ({ x: o, y: z })), true)),
    ...(study.stationBuilding ? [polyline('STATION_BUILDING',
      study.stationBuilding.section.map(({ o, z }) => ({ x: o, y: z })), true)] : []),
    ...(study.clearances ?? []).map(({ kind, section }) => polyline(
      kind === 'vehicle' ? 'VEHICLE_LIMIT' : 'STRUCTURE_LIMIT',
      section.map(({ o, z }) => ({ x: o, y: z })), true,
    )),
    ...study.platform.trackOffsets.map((x) => ({ type: 'point', layer: 'RAIL_LEVEL', x, y: railLevel })),
    label(0, railLevel, `레일면 ${railLevel.toFixed(2)} m`),
    label(edgeOffset, level, `승강장 ${level.toFixed(2)} m`),
  ];
}

function buildingDrawing(building, view, layout, members, facilities) {
  if (!building) throw new Error('역사 본체를 배치한 뒤 건축 도면을 저장하세요.');
  const { footprint, length, width, height, floorLevel, roofLevel } = building;
  const metres = (value) => value.toFixed(2) + ' m';
  if (view === 'building-plan') {
    const cut = building.floorLevel + building.floorThickness + 1.2;
    const wallLayers = { IfcColumn: 'STATION_COLUMN', IfcWall: 'STATION_WALL', IfcDoor: 'STATION_DOOR', IfcWindow: 'STATION_WINDOW' };
    const walls = (members ?? []).filter(({ cls, body }) =>
      wallLayers[cls] && body.z0 <= cut && body.z1 > cut);
    const minX = Math.min(...footprint.map(({ x }) => x));
    const maxY = Math.max(...footprint.map(({ y }) => y));
    return {
      title: '역사 본체 개념 평면',
      anchor: { x: minX, y: maxY + 4 },
      entities: [
        polyline('STATION_BUILDING', footprint, true),
        ...(members ?? []).flatMap(member => member.conflicts
          ? [polyline('FRAME_CONFLICT', member.body.pts, true)]
          : (member.openings ?? []).map(({ pts }) => polyline(member.tag === 'floor' ? 'SLAB_OPENING' : 'ROOF_OPENING', pts, true))),
        ...facilities.flatMap(item => [
          polyline('VERTICAL_ACCESS', item.footprint, true),
          label(item.footprint[0].x, item.footprint[0].y, item.name),
        ]),
        ...walls.map(({ cls, body }) => polyline(wallLayers[cls], body.pts, true)),
        ...(layout?.spaces ?? []).flatMap(({ name, area, footprint: outline, center }) => [
          polyline('STATION_SPACE', outline, true),
          label(center.x, center.y, `${name} ${area.toFixed(2)} m²`, 0.55),
        ]),
        label(minX, maxY + 2, `길이 ${metres(length)} / 폭 ${metres(width)}`),
        label(minX, maxY + 0.5, `바닥 표고 ${metres(floorLevel)}`),
      ],
    };
  }

  const entities = [];
  const projections = [
    { offset: 0, span: length, name: '선로 방향 입면' },
    { offset: length + 18, span: width, name: '선로 직각 방향 입면' },
  ];
  for (const { offset, span, name } of projections) {
    entities.push(
      polyline('STATION_BUILDING', [
        { x: offset, y: floorLevel }, { x: offset + span, y: floorLevel },
        { x: offset + span, y: roofLevel }, { x: offset, y: roofLevel },
      ], true),
      label(offset, roofLevel + 2.5, name),
      label(offset, roofLevel + 1, `지붕 표고 ${metres(roofLevel)}`),
      label(offset, floorLevel - 1.5, `바닥 표고 ${metres(floorLevel)}`),
      label(offset, floorLevel - 3, `폭 ${metres(span)} / 높이 ${metres(height)}`),
    );
  }
  return { title: '역사 본체 개념 입면', anchor: { x: 0, y: roofLevel + 2 }, entities };
}

export function writeStudyDxf(writeDxf, study, revision, view, selected) {
  const alternative = Number.isInteger(selected) ? study.alternatives[selected] : undefined;
  if (!alternative) throw new Error('내보낼 대안을 선택하세요.');
  let drawing;
  switch (view) {
    case 'plan':
      drawing = { title: '배치 평면', anchor: study.section.line[0], entities: planEntities(study, alternative) };
      break;
    case 'section':
      drawing = {
        title: 'A–A 횡단면', anchor: { x: 0, y: study.station.railLevel },
        entities: sectionEntities(study, alternative),
      };
      break;
    case 'building-plan':
    case 'building-elevations':
      drawing = buildingDrawing(study.stationBuilding, view, study.spaceLayout, study.members, study.platform.facilities);
      break;
    default:
      throw new Error('지원하지 않는 DXF 도면입니다.');
  }
  const { title, anchor, entities } = drawing;
  const buildingType = study.stationBuilding ? ` / ${study.stationBuilding.label}` : '';
  entities.push(label(anchor.x, anchor.y + 3,
    `${title}${buildingType} / ${study.station.value} m / 대안 ${alternative.name} / ID ${revision}`));
  const names = [...new Set(entities.map(({ layer }) => layer))];
  return writeDxf({ units: 'm', entities, layers: names.map((name) => ({ name, color: layers[name] })) }).text;
}
