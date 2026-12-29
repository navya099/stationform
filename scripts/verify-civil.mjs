import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeArrayBuffer } from 'geotiff';
import { loadCivilCraft } from '../src/civilcraft.mjs';
import { importDemTerrain } from '../src/dem-terrain.mjs';
import { calculateSiteStudy, studySite } from '../src/site-study.mjs';
import { writeEarthworkCsv, writeSpaceCsv, writeStudyDxf } from '../src/study-exports.mjs';
import { writeStudyIfc } from '../src/study-ifc.mjs';

const checkout = process.argv[2];
if (!checkout) {
  console.error('사용법: npm run verify:civil -- <CivilCraft 체크아웃 경로>');
  process.exit(1);
}

const [civil, xml, settings] = await Promise.all([
  loadCivilCraft(checkout),
  readFile(new URL('../fixtures/concept-station.xml', import.meta.url), 'utf8'),
  readFile(new URL('../fixtures/concept-study.json', import.meta.url), 'utf8'),
]);
const options = JSON.parse(settings);
const calculation = calculateSiteStudy(civil, xml, options);
const { study } = calculation;
const demPath = fileURLToPath(new URL('../fixtures/concept-terrain.asc', import.meta.url));
const dem = await importDemTerrain(civil, demPath);
assert.equal(dem.pts.length, 25);
assert.equal(dem.faces.length, 32);
assert.deepEqual(dem.pts[0], { x: 0, y: 100, z: 11 });
const alignmentOnly = xml.replace(/<Surfaces>[\s\S]+?<\/Surfaces>/, '');
const demStudy = calculateSiteStudy(civil, alignmentOnly, options, dem);
assert.equal(demStudy.study.terrain.kind, 'dem');
const surfaceOnly = { name: 'terrain.xml', content: xml.replace(/<Alignments>[\s\S]+?<\/Alignments>/, '')
  .replace(/(<P id="\d+">[^<]+ )10(<\/P>)/g, (match, start, end) => start + '11' + end) };
const external = calculateSiteStudy(civil, alignmentOnly, options, undefined, surfaceOnly);
assert.match(external.study.terrain.name, /^terrain\.xml/);
const withEpsg = (content, epsg) => content.replace('</LandXML>', `<CoordinateSystem epsgCode="${epsg}"/></LandXML>`);
assert.throws(() => calculateSiteStudy(civil, withEpsg(alignmentOnly, 5186), options, undefined, {
  ...surfaceOnly, content: withEpsg(surfaceOnly.content, 5179),
}), /EPSG 좌표계가 다릅니다/);
assert.equal(external.study.accessRoad.connectionLevel, 11);
assert.ok(Math.abs(external.study.alternatives[1].earthwork.fill - demStudy.study.alternatives[1].earthwork.fill) < 0.1);
assert.throws(() => calculateSiteStudy(civil, alignmentOnly, options, undefined, {
  name: 'invalid.xml', content: alignmentOnly,
}), /별도 LandXML 지표면/);

assert.equal(demStudy.study.accessRoad.connectionLevel, 11);
assert.ok(Math.abs(demStudy.study.alternatives[0].earthwork.fill) < 1e-6);
assert.ok(demStudy.study.alternatives[1].earthwork.fill < study.alternatives[1].earthwork.fill);
const temporary = await mkdtemp(join(tmpdir(), 'stationform-dem-test-'));
try {
  const tiffPath = join(temporary, 'terrain.tif');
  const bytes = writeArrayBuffer(new Uint16Array(25).fill(11), {
    width: 5, height: 5, BitsPerSample: [16], SampleFormat: [1],
    ModelPixelScale: [25, 25, 0], ModelTiepoint: [0, 0, 0, -12.5, 112.5, 0],
    GeographicTypeGeoKey: 4326, ProjectedCSTypeGeoKey: 5186, GTModelTypeGeoKey: 1,
    ProjLinearUnitsGeoKey: 9001, VerticalUnitsGeoKey: 9001,
  });
  await writeFile(tiffPath, new Uint8Array(bytes));
  const tiff = await importDemTerrain(civil, tiffPath, { epsgCode: 5186 });
  assert.deepEqual(tiff.pts, dem.pts);
  assert.deepEqual(tiff.faces, dem.faces);
  assert.equal(tiff.epsgCode, 5186);
  await assert.rejects(importDemTerrain(civil, tiffPath, { epsgCode: 5179 }), /좌표계가 다릅니다/);
  const missingPath = join(temporary, 'nodata.asc');
  await writeFile(missingPath, (await readFile(demPath, 'utf8')).replace('11 11 11 11 11', '11 11 -9999 11 11'));
  await assert.rejects(importDemTerrain(civil, missingPath), /NoData/);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
assert.deepEqual(study.station, { value: 1050, x: 50, y: 50, railLevel: 13 });
assert.deepEqual(study.platform.section, { edgeOffset: 2, outerOffset: 8, level: 14.1 });
assert.deepEqual(study.section.line, [{ x: 50, y: 90 }, { x: 50, y: 50 }, { x: 50, y: 10 }]);
assert.deepEqual(study.plan.track.at(0), { x: 20, y: 50 });
assert.deepEqual(study.plan.platform.at(0), { x: 20, y: 48 });
assert.deepEqual(study.plan.platform.at(-1), { x: 20, y: 42 });
assert.deepEqual(study.stationBuilding.footprint, [
  { x: 38, y: 60 }, { x: 38, y: 40 }, { x: 62, y: 40 }, { x: 62, y: 60 },
]);
assert.deepEqual(study.stationBuilding.section, [
  { o: -10, z: 21 }, { o: 10, z: 21 }, { o: 10, z: 27 }, { o: -10, z: 27 },
]);
assert.equal(study.stationBuilding.footprintArea, 480);
assert.equal(study.stationBuilding.type, 'over-track');
assert.equal(study.pedestrianLink.length, 4);
assert.deepEqual(study.pedestrianLink.footprint, [
  { x: 48.5, y: 36 }, { x: 51.5, y: 36 }, { x: 51.5, y: 40 }, { x: 48.5, y: 40 },
]);
assert.deepEqual(study.alternatives.map(({ pedestrianLink }) => pedestrianLink.plazaLevelDifference), [10, 9]);
assert.equal(study.alternatives[1].pedestrianLink.startLevel, 21);
assert.equal(study.alternatives[1].pedestrianLink.stationLevelDifference, 0);
const underpassOptions = { ...options, pedestrianLink: { ...options.pedestrianLink, type: 'underpass', offset: 1 } };
const underpass = calculateSiteStudy(civil, xml, underpassOptions);
assert.deepEqual(underpass.study.alternatives[1].pedestrianLink, {
  startLevel: 9, endLevel: 9, gradePercent: 0, plazaLevelDifference: -3, stationLevelDifference: -12,
});
const groundLink = studySite(civil, xml, { ...options, pedestrianLink: { ...options.pedestrianLink, type: 'ground' } });
assert.equal(groundLink.alternatives[1].pedestrianLink.gradePercent, 225);
assert.throws(() => studySite(civil, xml, {
  ...options, pedestrianLink: { ...options.pedestrianLink, plazaEdge: 1 },
}), /광장을 가로지릅니다/);
assert.throws(() => studySite(civil, xml, {
  ...options, stationBuilding: undefined,
}), /역사 본체를 배치한 뒤/);
assert.equal(study.accessRoad.length, 15);
assert.equal(study.accessRoad.connectionLevel, 10);
assert.deepEqual(study.accessRoad.footprint, [
  { x: 47, y: 5 }, { x: 53, y: 5 }, { x: 53, y: 20 }, { x: 47, y: 20 },
]);
assert.deepEqual(study.alternatives.map(({ accessRoad }) => Math.round(accessRoad.gradePercent * 100)), [667, 1333]);
assert.deepEqual(study.alternatives.map(({ accessRoad }) => accessRoad.exceedsLimit), [false, true]);
const plazaOnly = studySite(civil, xml, { ...options, accessRoad: undefined });
assert.equal(plazaOnly.accessRoad, undefined);
for (const [index, surface] of calculation.proposedSurfaces.entries()) {
  const alternative = study.alternatives[index];
  const match = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6);
  match(surface.elevationAt(50, 5), 10);
  match(surface.elevationAt(50, 12.5), (10 + alternative.plazaLevel) / 2);
  match(surface.elevationAt(50, 20), alternative.plazaLevel);
  match(surface.elevationAt(50, 28), alternative.plazaLevel);
  assert.ok(alternative.earthwork.fill > plazaOnly.alternatives[index].earthwork.fill);
}
const reverse = calculateSiteStudy(civil, xml, {
  ...options, plaza: { ...options.plaza, boundary: options.plaza.boundary.slice().reverse() },
  accessRoad: { ...options.accessRoad, x: 45, plazaEdge: 3 },
  pedestrianLink: { ...options.pedestrianLink, plazaEdge: 1 },
});
assert.ok(Math.abs(reverse.proposedSurfaces[1].elevationAt(47.5, 12.5) - 11) < 1e-6);
const cut = calculateSiteStudy(civil, xml, {
  ...options, alternatives: [{ name: '절토', plazaLevel: 9 }],
});
assert.ok(Math.abs(cut.proposedSurfaces[0].elevationAt(50, 12.5) - 9.5) < 1e-6);
assert.ok(cut.study.alternatives[0].earthwork.cut > 0);
assert.throws(() => studySite(civil, xml, {
  ...options,
  accessRoad: { ...options.accessRoad, plazaEdge: 3 },
}), /지정한 광장 경계부터/);
assert.throws(() => studySite(civil, xml, {
  ...options,
  accessRoad: { ...options.accessRoad, x: 50, y: -5 },
}), /현황 지표면 표고/);

const dimensions = { length: 24, width: 20, height: 6 };
const underTrack = studySite(civil, xml, {
  ...options,
  stationBuilding: { ...dimensions, type: 'under-track', roofBelowRail: 1 },
});
assert.equal(underTrack.stationBuilding.label, '선하역사');
assert.equal(underTrack.stationBuilding.floorLevel, 6);
assert.equal(underTrack.stationBuilding.roofLevel, 12);
assert.deepEqual(underTrack.stationBuilding.footprint, study.stationBuilding.footprint);

const elevatedOptions = {
  ...options,
  stationBuilding: { ...dimensions, type: 'elevated', floorAboveGround: 0.5 },
};
const highTrackXml = xml.replace('1000 12</PVI>', '1000 22</PVI>').replace('1100 14</PVI>', '1100 24</PVI>');
const elevated = studySite(civil, highTrackXml, elevatedOptions);
assert.equal(elevated.stationBuilding.label, '고가역사 하부');
assert.equal(elevated.stationBuilding.floorLevel, 10.5);
assert.equal(elevated.stationBuilding.roofLevel, 16.5);
assert.throws(() => studySite(civil, xml, elevatedOptions), /지붕 표고는 기준 레일면보다 낮아야/);
assert.throws(() => studySite(civil, xml, {
  ...options, stationBuilding: { ...dimensions, type: 'unknown' },
}), /지원하지 않는 역사 형식/);
assert.equal(studySite(civil, xml, {
  ...options, stationBuilding: undefined, pedestrianLink: undefined,
}).stationBuilding, undefined);
assert.throws(() => studySite(civil, xml, {
  ...options,
  stationBuilding: { ...options.stationBuilding, width: -1 },
}), /선상역사 폭/);
assert.throws(() => studySite(civil, xml, {
  ...options,
  stationBuilding: { ...options.stationBuilding, length: 110 },
}), /역사 본체가 선형과 계획 종단의 공통 측점 범위/);

function levelAt(runs, offset) {
  for (const run of runs) {
    for (let index = 1; index < run.length; index++) {
      const [a, b] = [run[index - 1], run[index]];
      if (offset >= a.o && offset <= b.o) return a.z + (b.z - a.z) * (offset - a.o) / (b.o - a.o);
    }
  }
  throw new Error(`횡단면 오프셋 ${offset}의 표고가 없습니다.`);
}

assert.equal(levelAt(study.section.ground, 22), 10);
for (const alternative of study.alternatives) {
  assert.ok(Math.abs(levelAt(alternative.plannedSection, 22) - alternative.plazaLevel) < 1e-8);
  // Grid integration can accumulate a small residual near the slope toes.
  assert.ok(alternative.earthwork.cut < 0.01);
  assert.ok(alternative.earthwork.fill > 0);
}
assert.ok(study.alternatives[1].earthwork.fill > study.alternatives[0].earthwork.fill);

const revision = '1234567890abcdef';
const planDxf = writeStudyDxf(civil.writeDxf, study, revision, 'plan', 1);
const buildingPlan = writeStudyDxf((drawing) => ({ text: drawing }), study, revision, 'building-plan', 1);
const buildingElevations = writeStudyDxf((drawing) => ({ text: drawing }), study, revision, 'building-elevations', 1);
assert.equal(buildingPlan.units, 'm');
assert.deepEqual(buildingPlan.entities[0].pts, study.stationBuilding.footprint);
assert.ok(buildingPlan.entities[0].closed);
assert.deepEqual(study.spaceLayout.spaces.map(({ name, area }) => [name, area]),
  [['대합실', 160], ['운영실', 60], ['지원 공간', 40]]);
assert.equal(study.spaceLayout.remainingArea, 220);
const outlines = buildingPlan.entities.filter(({ layer }) => layer === 'STATION_SPACE');
assert.equal(outlines.length, 3);
assert.deepEqual(outlines[0].pts, [{ x: 38, y: 60 }, { x: 38, y: 40 }, { x: 46, y: 40 }, { x: 46, y: 60 }]);
assert.throws(() => calculateSiteStudy(civil, xml, { ...options, spaceProgram: [{ name: '대합실', area: 481 }] }),
  /바닥 면적을 초과/);
assert.equal(calculateSiteStudy(civil, xml, { ...options, spaceProgram: undefined }).study.spaceLayout, undefined);
const elevationOutlines = buildingElevations.entities.filter(({ type }) => type === 'poly');
assert.deepEqual(elevationOutlines.map(({ pts }) => [pts[1].x - pts[0].x, pts[0].y, pts[2].y]),
  [[24, 21, 27], [20, 21, 27]]);
for (const view of ['building-plan', 'building-elevations']) {
  const drawing = writeStudyDxf(civil.writeDxf, study, revision, view, 1);
  assert.match(drawing, /STATION_BUILDING/);
  assert.ok(drawing.includes(revision));
  assert.throws(() => writeStudyDxf(civil.writeDxf, { ...study, stationBuilding: undefined }, revision, view, 1),
    /역사 본체를 배치/);
}
const sectionDxf = writeStudyDxf(civil.writeDxf, study, revision, 'section', 1);
const csv = writeEarthworkCsv(study, revision);
const spaceRows = writeSpaceCsv(study, revision).trimEnd().split('\r\n');
assert.equal(spaceRows.length, 7);
assert.ok(spaceRows[1].includes(revision));
assert.ok(spaceRows[1].endsWith(',1,"대합실",160,""'));
assert.ok(spaceRows[4].endsWith('"배정 합계","",260'));
assert.ok(spaceRows[5].endsWith('"미배정","",220'));
assert.ok(spaceRows[6].endsWith('"바닥 면적","",480'));
assert.ok(writeSpaceCsv({ ...study, spaceLayout: undefined }, revision).includes('"미배정","",480'));
assert.throws(() => writeSpaceCsv({ ...study, stationBuilding: undefined }, revision), /역사 본체/);
const ifc = writeStudyIfc(civil, calculation, 1, { name: 'StationForm', revision });
assert.match(ifc, /FILE_SCHEMA\(\('IFC4X3_ADD2'\)\)/);
assert.match(ifc, /IFCBUILDINGELEMENTPROXY\(/);
const { IfcFile } = await import(pathToFileURL(resolve(checkout, 'app/ifc/model.js')).href);
const readIfc = (text) => IfcFile.open(new TextEncoder().encode(text));
const exportedIfc = readIfc(ifc);
const equippedPlatform = { ...options.platform, canopy: true, screenDoors: true, safetyLine: true };
for (const [layout, offset, edges, doors] of [
  ['side', -5, [2, -7], 24],
  ['island', 10, [2], 24],
  ['mixed', 10, [2, -2], 36],
]) {
  const platform = { ...equippedPlatform, layout, trackSpacing: 5 };
  const multi = calculateSiteStudy(civil, xml, { ...options, platform });
  const result = multi.study;
  assert.deepEqual(result.platform.trackOffsets, [0, offset]);
  assert.deepEqual(result.platform.decks.map(deck => deck.edgeOffset), edges);
  assert.equal(result.plan.tracks[1][0].y, 50 - offset);
  assert.equal(result.clearances.length, 4);
  assert.equal(multi.clearanceMeshes.length, 4);
  assert.equal(new Set(multi.platformElements.map(part => part.tag)).size, multi.platformElements.length);
  if (layout === 'mixed') {
    const columns = result.platform.outlines.filter(item => item.layer === 'CANOPY_COLUMN');
    const centerY = column => (column.footprint[0].y + column.footprint.at(-1).y) / 2;
    assert.equal(centerY(columns[0]), 45);
    assert.ok(Math.abs(centerY(columns.at(-1)) - 55.9) < 1e-8);
  }
  assert.equal(result.platform.outlines.filter(item => item.layer === 'PSD_DOOR').length, doors);
  const mirrored = studySite(civil, xml, { ...options, platform: { ...platform, edgeOffset: -2 } });
  assert.deepEqual(mirrored.platform.trackOffsets, [0, -offset]);
  assert.deepEqual(mirrored.platform.decks.map(deck => deck.edgeOffset), edges.map(edge => -edge));
  const model = readIfc(writeStudyIfc(civil, multi, 0, { name: layout, revision }));
  assert.equal(model.ofType('IFCSLAB').filter(id => model.attr(id, 'Name').includes('승강장')).length, edges.length);
  assert.equal(model.ofType('IFCDOOR').length, doors);
  assert.equal(model.ofType('IFCCOVERING').length, doors / 12);
  for (const [view, layer] of [['plan', 'TRACK_CENTER'], ['section', 'RAIL_LEVEL']]) {
    const { entities } = writeStudyDxf(drawing => ({ text: drawing }), result, revision, view, 0);
    assert.equal(entities.filter(item => item.layer === layer).length, 2);
    assert.equal(entities.filter(item => item.layer === 'PLATFORM').length, edges.length);
  }
}
assert.throws(() => studySite(civil, xml, {
  ...options, platform: { ...equippedPlatform, layout: 'side', trackSpacing: 0 },
}), /선로 중심 간격/);
assert.throws(() => studySite(civil, xml, {
  ...options, platform: { ...equippedPlatform, layout: 'island', width: 1.6 },
}), /양측 안전선/);
const equipped = calculateSiteStudy(civil, xml, { ...options, platform: equippedPlatform });
const platformIfc = readIfc(writeStudyIfc(civil, equipped, 0, { name: 'Platform', revision }));
assert.equal(platformIfc.ofType('IFCDOOR').length, 12);
assert.equal(platformIfc.ofType('IFCPLATE').length, 24);
assert.equal(platformIfc.ofType('IFCCOVERING').length, 1);
assert.equal(platformIfc.ofType('IFCCOLUMN').length - exportedIfc.ofType('IFCCOLUMN').length, 8);
assert.equal(platformIfc.ofType('IFCROOF').length - exportedIfc.ofType('IFCROOF').length, 1);
const canopy = equipped.platformElements.find(({ layer }) => layer === 'CANOPY');
assert.ok(Math.abs(canopy.body.positions[2] - 17) < 1e-8);
assert.ok(Math.abs(canopy.body.positions.at(-1) - 18.4) < 1e-8);
const opposite = studySite(civil, xml, { ...options, platform: { ...equippedPlatform, edgeOffset: -2 } });
const oppositeLine = opposite.platform.outlines.find(({ layer }) => layer === 'SAFETY_LINE');
assert.ok(oppositeLine.section.every(({ o }) => o < -2));
assert.ok(oppositeLine.footprint.every(({ y }) => y > 52));
assert.throws(() => studySite(civil, xml, { ...options, platform: { ...equippedPlatform, width: 1 } }), /캐노피/);
assert.match(writeStudyDxf(civil.writeDxf, equipped.study, revision, 'plan', 0), /PSD_DOOR/);
assert.match(writeStudyDxf(civil.writeDxf, equipped.study, revision, 'section', 0), /SAFETY_LINE/);
const accessStudy = (plazaAccess, stationAccess, link = underpassOptions.pedestrianLink) =>
  calculateSiteStudy(civil, xml, { ...options, pedestrianLink: { ...link, plazaAccess, stationAccess } });
const transfers = { ...options.platform, layout: 'mixed', stairs: true, escalator: true, lift: true };
for (const [source, building] of [
  [xml, options.stationBuilding],
  [xml, { ...dimensions, type: 'under-track', roofBelowRail: 1 }],
  [highTrackXml, elevatedOptions.stationBuilding],
]) {
  const connection = calculateSiteStudy(civil, source, {
    ...options, stationBuilding: { ...building, frame: true }, pedestrianLink: undefined, platform: transfers,
  });
  const { platform, stationBuilding } = connection.study;
  const { facilities } = platform;
  assert.equal(facilities.length, 6);
  assert.equal(new Set(facilities.map(item => item.side)).size, 6);
  for (const item of facilities) {
    assert.equal(item.startLevel, stationBuilding.floorLevel + (stationBuilding.frame ? stationBuilding.floorThickness : 0));
    assert.equal(item.endLevel > item.startLevel, stationBuilding.type !== 'over-track');
    const x = item.type === 'lift' ? 42 : item.footprint[2].x;
    const landing = Math.max(20, Math.min(80, x));
    assert.ok(Math.abs(item.endLevel - (platform.section.level + (landing - 50) * 0.02)) < 1e-6);
    assert.ok(item.footprint[0].x >= 38 && item.footprint[0].x <= 46);
    if (item.type === 'stairs') assert.ok(Math.abs(item.endLevel - item.startLevel) / item.steps <= 0.170001);
    if (item.type === 'escalator') assert.ok(Math.abs(item.run - Math.abs(item.endLevel - item.startLevel) * Math.sqrt(3)) < 1e-6);
    if (stationBuilding.type !== 'elevated') assert.equal(item.outside, false);
  }
  const file = readIfc(writeStudyIfc(civil, connection, 0, { name: 'Platform transfers', revision }));
  const host = stationBuilding.type === 'over-track' ? 'floor' : 'roof';
  const slab = connection.study.members.find(member => member.tag === host);
  assert.ok(slab.openings.some(item => item.side === 'platform-1-lift'));
  assert.equal(file.ofType('IFCOPENINGELEMENT').length, slab.openings.length);
  for (const rel of file.ofType('IFCRELVOIDSELEMENT')) {
    const ref = file.attr(rel, 'RelatingBuildingElement').ref;
    assert.equal(file.attr(ref, 'Tag'), 'ls|' + host);
  }
  assert.equal(file.ofType('IFCRELVOIDSELEMENT').length, slab.openings.length);
  assert.equal(file.ofType('IFCSTAIRFLIGHT').length, 2);
  assert.equal(file.ofType('IFCTRANSPORTELEMENT').length, 4);
  for (const view of ['plan', 'building-plan']) {
    const drawing = writeStudyDxf(input => ({ text: input }), connection.study, revision, view, 0);
    assert.equal(drawing.entities.filter(item => item.layer === 'VERTICAL_ACCESS').length, 6);
    if (view === 'building-plan') {
      const layer = host === 'floor' ? 'SLAB_OPENING' : 'ROOF_OPENING';
      assert.equal(drawing.entities.filter(item => item.layer === layer).length, slab.openings.length);
    }
  }
  assert.match(writeEarthworkCsv(connection.study, revision), /2번 승강장 엘리베이터/);
}
assert.equal(study.platform.facilities.length, 0);
assert.throws(() => studySite(civil, xml, { ...options, platform: { ...transfers, lift: 1 } }), /엘리베이터/);
const shortDeck = studySite(civil, xml, {
  ...options, spaceProgram: [], platform: { ...transfers, layout: 'island', start: 1046, end: 1054 },
});
assert.deepEqual(shortDeck.platform.facilities.map(item => item.outside), [true, true, false]);
const stairsAndLift = accessStudy('stairs', 'lift');
const [stairs, lift] = stairsAndLift.study.alternatives[1].facilities;
assert.equal(stairs.steps, 18);
assert.equal(stairs.startLevel, 9);
assert.equal(stairs.endLevel, 12);
assert.equal(stairs.outside, false);
assert.equal(lift.endLevel, 21);
assert.equal(lift.outside, false);
assert.equal(stairsAndLift.study.alternatives[0].facilities[0].steps, 12);
const slopes = accessStudy('ramp', 'escalator');
const [ramp, escalator] = slopes.study.alternatives[1].facilities;
assert.equal(ramp.run, 36);
assert.equal(ramp.outside, true);
assert.ok(Math.abs(escalator.run - 12 * Math.sqrt(3)) < 1e-8);
assert.equal(accessStudy('lift', 'stairs', options.pedestrianLink).study.alternatives[0].facilities.length, 1);
assert.equal(accessStudy('lift', 'stairs', { ...options.pedestrianLink, type: 'ground' }).study.alternatives[0].facilities, undefined);
assert.throws(() => accessStudy('unknown', 'stairs'), /수직 이동시설/);
assert.match(writeEarthworkCsv(slopes.study, revision), /경계 초과/);
assert.match(writeStudyDxf(civil.writeDxf, slopes.study, revision, 'plan', 1), /VERTICAL_ACCESS/);
for (const model of [stairsAndLift, slopes]) {
  const file = readIfc(writeStudyIfc(civil, model, 1, { name: 'Access', revision }));
  for (const item of model.study.alternatives[1].facilities) {
    const [id] = file.ofType(item.cls.toUpperCase());
    assert.equal(file.attr(id, 'Name'), item.name);
    assert.ok(file.attr(id, 'Representation')?.ref);
    if (item.predefined) assert.equal(file.attr(id, 'PredefinedType').enum, item.predefined);
  }
}
assert.equal(study.members.length, 42);
const customFrame = (changes) => calculateSiteStudy(civil, xml, {
  ...options, stationBuilding: { ...options.stationBuilding, ...changes },
});
const enclosed = customFrame({ walls: true });
const enclosedIfc = readIfc(writeStudyIfc(civil, enclosed, 0, { name: 'Walls', revision }));
const { entrance, centerline } = enclosed.study.pedestrianLink;
const entryDoor = enclosed.study.members.find(({ tag }) => tag === 'door-' + entrance.id);
assert.deepEqual(centerline[1], entrance.point);
assert.equal(entryDoor.body.z0, entrance.level);
assert.equal(entrance.level, 21.3);
const outside = entryDoor.body.pts.filter(({ y }) => Math.abs(y - 40) < 1e-8);
assert.equal(outside.length, 2);
assert.ok(Math.abs((outside[0].x + outside[1].x) / 2 - centerline[1].x) < 1e-8);
assert.equal(enclosed.study.alternatives[1].pedestrianLink.verticalTransfer, 9.3);
assert.equal(enclosed.study.alternatives[0].pedestrianLink.stationLevelDifference, 0);
assert.ok(writeEarthworkCsv(enclosed.study, revision).includes(entrance.id));
assert.match(writeStudyDxf(civil.writeDxf, enclosed.study, revision, 'plan', 0), /PEDESTRIAN_AXIS/);
for (const type of ['ground', 'underpass']) {
  const connected = studySite(civil, xml, {
    ...options, stationBuilding: { ...options.stationBuilding, walls: true },
    pedestrianLink: { ...options.pedestrianLink, type, offset: 1 },
  });
  const route = connected.alternatives[1].pedestrianLink;
  assert.deepEqual(connected.pedestrianLink.entrance, entrance);
  if (type === 'ground') {
    assert.equal(route.endLevel, entrance.level);
    assert.equal(route.verticalTransfer, 0);
    assert.ok(route.walkingSurfaceLength > connected.pedestrianLink.length);
  } else {
    assert.equal(route.stationLevelDifference, route.endLevel - entrance.level);
    assert.ok(route.verticalTransfer > 9.3);
  }
}
const enclosedPlan = writeStudyDxf((drawing) => ({ text: drawing }), enclosed.study, revision, 'building-plan', 0);
for (const cls of ['IfcWall', 'IfcWindow', 'IfcDoor']) {
  const parts = enclosed.study.members.filter((part) => part.cls === cls);
  const ids = enclosedIfc.ofType(cls.toUpperCase());
  assert.ok(parts.length > 0);
  assert.equal(ids.length, parts.length);
  assert.ok(ids.every((id) => enclosedIfc.attr(id, 'Representation')?.ref));
  assert.ok(parts.every(({ length, width, body }) => length > 0 && width > 0 && body.z1 > body.z0));
}
assert.equal(enclosedIfc.ofType('IFCDOOR').length, 4);
assert.equal(enclosedPlan.entities.filter((item) => item.layer === 'STATION_DOOR').length, 4);
assert.equal(enclosedPlan.entities.filter((item) => item.layer === 'STATION_WINDOW').length,
  enclosedIfc.ofType('IFCWINDOW').length);
assert.equal(exportedIfc.ofType('IFCWALL').length, 0);
assert.throws(() => customFrame({ walls: true, height: 3 }), /출입문 배치/);
const custom = customFrame({
  spanX: 6, spanY: 5, columnX: 0.6, columnY: 0.4,
  beamWidth: 0.3, beamDepth: 0.8, floorThickness: 0.4, roofThickness: 0.25,
});
const member = (tag) => custom.study.members.find((item) => item.tag === tag);
assert.equal(member('column-1-1').length, 0.6);
assert.equal(member('column-1-1').width, 0.4);
assert.equal(member('beam-x-1-1').width, 0.3);
assert.equal(member('beam-y-1-1').length, 0.3);
assert.equal(member('beam-y-1-1').body.z0, 25.95);
assert.equal(member('floor').body.z1, 21.4);
assert.equal(member('roof').body.z0, 26.75);
const customIfc = readIfc(writeStudyIfc(civil, custom, 0, { name: 'Grid', revision }));
assert.equal(customIfc.ofType('IFCCOLUMN').length, 25);
assert.equal(customIfc.ofType('IFCBEAM').length, 40);
assert.throws(() => customFrame({ spanX: 0.4 }), /기둥이 겹칩니다/);
assert.throws(() => customFrame({ beamWidth: 0.7 }), /보 폭/);
assert.throws(() => customFrame({ beamDepth: 6 }), /역사 높이/);
assert.throws(() => customFrame({ spanY: 0 }), /양수/);
assert.equal(new Set(study.members.map(({ tag }) => tag)).size, 42);
assert.equal(exportedIfc.ofType('IFCCOLUMN').length, 16);
assert.equal(exportedIfc.ofType('IFCBEAM').length, 24);
assert.equal(exportedIfc.ofType('IFCROOF').length, 1);
assert.ok(exportedIfc.ofType('IFCSLAB').some((id) => exportedIfc.attr(id, 'Name') === '바닥 슬래브'));
const envelopes = exportedIfc.ofType('IFCVIRTUALELEMENT');
assert.equal(envelopes.length, 2);
for (const id of envelopes) {
  const representation = exportedIfc.attr(id, 'Representation').ref;
  const [shape] = exportedIfc.attr(representation, 'Representations');
  const [mesh] = exportedIfc.attr(shape.ref, 'Items');
  assert.equal(exportedIfc.attr(mesh.ref, 'CoordIndex').length, 196);
  const points = exportedIfc.attr(mesh.ref, 'Coordinates').ref;
  assert.equal(exportedIfc.attr(points, 'CoordList').length, 100);
}
assert.equal(study.clearances[1].worst.station, 1062);
assert.ok(Math.abs(study.clearances[1].worst.gap - 1.26) < 1e-8);
const spaceIds = exportedIfc.ofType('IFCSPACE');
const [storey] = exportedIfc.ofType('IFCBUILDINGSTOREY');
const storeyPlacement = exportedIfc.attr(storey, 'ObjectPlacement');
assert.deepEqual(spaceIds.map((id) => exportedIfc.attr(id, 'Name')), options.spaceProgram.map(({ name }) => name));
assert.ok(exportedIfc.ofType('IFCRELAGGREGATES').some((id) =>
  exportedIfc.attr(id, 'RelatingObject').ref === storey
  && JSON.stringify(exportedIfc.attr(id, 'RelatedObjects')) === JSON.stringify(spaceIds.map((ref) => ({ ref })))));

for (const [index, spaceId] of spaceIds.entries()) {
  const attr = (id, name) => exportedIfc.attr(id, name);
  const placement = attr(spaceId, 'ObjectPlacement').ref;
  assert.deepEqual(attr(placement, 'PlacementRelTo'), storeyPlacement);
  const relative = attr(placement, 'RelativePlacement').ref;
  const { x, y } = study.spaceLayout.spaces[index].footprint[0];
  assert.deepEqual(attr(attr(relative, 'Location').ref, 'Coordinates'), [x, y, 0]);
  const representation = attr(spaceId, 'Representation').ref;
  const [shape] = attr(representation, 'Representations');
  const [solid] = attr(shape.ref, 'Items');
  assert.equal(attr(solid.ref, 'Depth'), study.stationBuilding.height);
}
assert.deepEqual(exportedIfc.ofType('IFCQUANTITYAREA')
  .filter((id) => exportedIfc.attr(id, 'Name') === 'NetFloorArea')
  .map((id) => exportedIfc.attr(id, 'AreaValue')), options.spaceProgram.map(({ area }) => area));
const withoutSpaces = calculateSiteStudy(civil, xml, { ...options, spaceProgram: undefined });
assert.equal(readIfc(writeStudyIfc(civil, withoutSpaces, 1, { name: 'StationForm', revision })).ofType('IFCSPACE').length, 0);

assert.match(ifc, /IFCSLAB\(/);
assert.match(ifc, /IFCPAVEMENT\(/);
assert.match(ifc, /'PedestrianLinkStartLevel',\$,IFCLENGTHMEASURE\(21\.\)/);
assert.match(ifc, /'PedestrianLinkPlazaLevelDifference',\$,IFCLENGTHMEASURE\(9\.\)/);
assert.match(ifc, /'EarthworkScope',\$,IFCLABEL\('Plaza and access road'\)/);
assert.match(ifc, /'AccessRoadGradeExceedsLimit',\$,IFCBOOLEAN\(\.T\.\)/);
assert.match(ifc, /IFCTRIANGULATEDIRREGULARNETWORK\(/);
assert.match(ifc, /'CalculationId',\$,IFCLABEL\('1234567890abcdef'\)/);
assert.match(ifc, /'Alternative',\$,IFCLABEL\('B'\)/);
assert.match(ifc, /'PlazaLevel',\$,IFCLENGTHMEASURE\(12\.\)/);
assert.throws(() => writeStudyIfc(civil, calculation, 2, { name: 'StationForm', revision }), /대안을 선택하세요/);
assert.match(planDxf, /AC1009[\s\S]*GRADING_LIMIT[\s\S]*1234567890abcdef/);
assert.match(sectionDxf, /AC1009[\s\S]*PROPOSED_GROUND[\s\S]*1234567890abcdef/);
assert.match(planDxf, /STATION_BUILDING/);
assert.match(planDxf, /ACCESS_ROAD/);
assert.match(planDxf, /PEDESTRIAN_LINK/);
assert.match(writeStudyDxf(civil.writeDxf, underpass.study, revision, 'plan', 1), /PEDESTRIAN_UNDERPASS/);
assert.match(sectionDxf, /STATION_BUILDING/);
assert.match(sectionDxf, /VEHICLE_LIMIT/);
assert.match(sectionDxf, /STRUCTURE_LIMIT/);
assert.deepEqual(study.clearances.map(({ status, gap }) => [status, gap]), [['이격', 3.5], ['이격', 1.5]]);
const checkMass = (changes) => calculateSiteStudy(civil, xml, {
  ...options, pedestrianLink: undefined, stationBuilding: { ...options.stationBuilding, ...changes },
}).study.clearances;
assert.deepEqual(checkMass({ floorAboveRail: 4.5 }).map(({ status }) => status), ['접촉', '간섭']);
const marginal = checkMass({ floorAboveRail: 6.6 })[1];
assert.equal(marginal.status, '이격');
assert.equal(marginal.worst.status, '간섭');
const below = checkMass({ type: 'under-track', roofBelowRail: 0.25 });
assert.equal(below[1].gap, -0.25);
assert.equal(below[1].status, '간섭');
assert.equal(calculateSiteStudy(civil, xml, { ...options, clearances: undefined }).study.clearances, undefined);
assert.throws(() => calculateSiteStudy(civil, xml, {
  ...options, clearances: { ...options.clearances, structure: { width: 2, height: 6 } },
}), /건축한계가 차량한계를 포함/);
assert.equal(csv.codePointAt(0), 0xfeff);
assert.equal(csv.trim().split('\r\n').length, 3);
assert.equal(csv.match(/1234567890abcdef/g).length, 2);
assert.match(csv, /"토공량 범위"/);
assert.match(csv, /"광장 접속 표고차 \(m\)"/);
assert.equal(csv.match(/"광장·진입로"/g).length, 2);
assert.throws(() => writeStudyDxf(civil.writeDxf, study, revision, 'section', 2), /대안을 선택하세요/);

const leftPlatform = studySite(civil, xml, { ...options, platform: { ...options.platform, edgeOffset: -2 } });
assert.equal(leftPlatform.platform.section.outerOffset, -8);
assert.throws(() => studySite(civil, xml, {
  ...options,
  platform: { ...options.platform, end: 1101 },
}), /공통 측점 범위/);
assert.throws(() => studySite(civil, xml, {
  ...options,
  alternatives: [{ name: '범위 밖 사면', plazaLevel: 200 }],
}), /현황 지표면/);

console.log(JSON.stringify({
  station: study.station,
  platformSection: study.platform.section,
  alternatives: study.alternatives.map(({ name, plazaLevel, earthwork }) => ({ name, plazaLevel, earthwork })),
}, null, 2));
