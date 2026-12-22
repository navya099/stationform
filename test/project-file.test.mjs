import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readProjectFile, writeProjectFile } from '../src/project-file.mjs';

async function projectFixture(context) {
  const directory = await mkdtemp(join(tmpdir(), 'stationform-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const [content, settings] = await Promise.all([
    readFile(new URL('../fixtures/concept-station.xml', import.meta.url), 'utf8'),
    readFile(new URL('../fixtures/concept-study.json', import.meta.url), 'utf8'),
  ]);
  const options = JSON.parse(settings);
  options.station = 1055;
  options.alternatives[1].plazaLevel = 13;
  const project = {
    source: { name: '현황.xml', content },
    settings: { name: '설계 조건.json', options },
    selected: 1,
  };
  return { directory, project, path: join(directory, '역사.stationform') };
}

test('a moved project restores its embedded input and all edits', async (context) => {
  const { directory, project, path } = await projectFixture(context);
  await writeProjectFile(path, project);
  const moved = join(directory, '이동.stationform');
  await rename(path, moved);
  assert.deepEqual(await readProjectFile(moved), project);
  assert.deepEqual(await readdir(directory), ['이동.stationform']);
});

test('invalid updates preserve the saved snapshot and valid updates replace it', async (context) => {
  const { project, path } = await projectFixture(context);
  await writeProjectFile(path, project);
  await assert.rejects(writeProjectFile(path, { ...project, selected: 99 }), /유효하지 않습니다/);
  assert.deepEqual(await readProjectFile(path), project);
  project.settings.options.station = 1060;
  await writeProjectFile(path, project);
  assert.deepEqual(await readProjectFile(path), project);
});

test('unknown versions, foreign files and corrupt JSON are rejected', async (context) => {
  const { project, path } = await projectFixture(context);
  await writeFile(path, JSON.stringify({ format: 'stationform', version: 99, ...project }));
  await assert.rejects(readProjectFile(path), /지원하지 않습니다/);
  await writeFile(path, JSON.stringify({ format: 'other', ...project }));
  await assert.rejects(readProjectFile(path), /StationForm 프로젝트 파일이 아닙니다/);
  await writeFile(path, '{');
  await assert.rejects(readProjectFile(path), SyntaxError);
});

test('report notes are optional and survive a save and reopen', async (context) => {
  const { project, path } = await projectFixture(context);
  await writeProjectFile(path, project);
  assert.equal((await readProjectFile(path)).report, undefined);
  const report = { intent: '역전광장을 조성한다.\n승강장 접근을 고려한다.', rationale: '대안 B를 선택하였다.' };
  await writeProjectFile(path, { ...project, report });
  assert.deepEqual((await readProjectFile(path)).report, report);
  await assert.rejects(writeProjectFile(path, { ...project, report: { intent: 1 } }), /텍스트여야 합니다/);
});

test('a project embeds the DEM TIN without a source file path', async (context) => {
  const { project, path } = await projectFixture(context);
  const dem = {
    name: '검토지형.tif', width: 2, height: 2, epsgCode: 5186,
    pts: [{ x: 0, y: 1, z: 10 }, { x: 1, y: 1, z: 10 }, { x: 0, y: 0, z: 10 }, { x: 1, y: 0, z: 10 }],
    faces: [[2, 3, 1], [2, 1, 0]],
  };
  await writeProjectFile(path, { ...project, dem });
  assert.deepEqual((await readProjectFile(path)).dem, dem);
  await assert.rejects(writeProjectFile(path, { ...project, dem: { ...dem, faces: [[2, 3, 8], [2, 1, 0]] } }),
    /DEM 지표면 데이터가 유효하지 않습니다/);
  assert.deepEqual((await readProjectFile(path)).dem, dem);
});

test('external LandXML terrain is kept in the project', async (context) => {
  const { project, path } = await projectFixture(context);
  const surfaceFile = { name: 'terrain.xml', content: '<LandXML><Surfaces/></LandXML>' };
  await writeProjectFile(path, { ...project, surfaceFile });
  assert.deepEqual((await readProjectFile(path)).surfaceFile, surfaceFile);
});
