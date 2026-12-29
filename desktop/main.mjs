import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron/main';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { accessRoadInput } from '../src/access-road.mjs';
import { pedestrianLinkInput } from '../src/pedestrian-link.mjs';
import { loadCivilCraft } from '../src/civilcraft.mjs';
import { assertDemCrs, importDemTerrain } from '../src/dem-terrain.mjs';
import { writeLocalFile } from '../src/local-files.mjs';
import { readProjectFile, reportNotes, writeProjectFile } from '../src/project-file.mjs';
import { calculateSiteStudy, readLandXmlSurface } from '../src/site-study.mjs';
import { stationBuildingInput } from '../src/station-mass.mjs';
import { stationSpaceProgram } from '../src/station-spaces.mjs';
import { writeEarthworkCsv, writeSpaceCsv, writeStudyDxf } from '../src/study-exports.mjs';
import { sceneElements, writeStudyIfc } from '../src/study-ifc.mjs';
import { createStudyPdf } from './report-pdf.mjs';

const checkout = process.env.STATIONFORM_CIVILCRAFT || process.argv[2];
const sampleXml = new URL('../fixtures/concept-station.xml', import.meta.url);
const sampleOptions = new URL('../fixtures/concept-study.json', import.meta.url);
const projectFilters = [{ name: 'StationForm 프로젝트', extensions: ['stationform'] }];
const exportFormats = new Map([
  ['plan', { label: '배치 평면', extension: 'dxf' }],
  ['building-plan', { label: '역사 개념 평면', extension: 'dxf', requiresBuilding: true }],
  ['building-elevations', { label: '역사 개념 입면', extension: 'dxf', requiresBuilding: true }],
  ['section', { label: '횡단면', extension: 'dxf' }],
  ['earthwork', { label: '토공량 비교표', extension: 'csv', shared: true }],
  ['spaces', { label: '역사 공간 면적표', extension: 'csv', shared: true, requiresBuilding: true }],
  ['model', { label: '개념 모델', extension: 'ifc' }],
  ['report', { label: '건축설계설명서', extension: 'pdf' }],
]);

app.commandLine.appendSwitch('disable-background-networking');
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  if (app.isPackaged) {
    openWindow(await import('../vendor/civilcraft.mjs'));
  } else {
    if (!checkout) throw new Error('npm run desktop -- <CivilCraft 체크아웃 경로>');
    openWindow(await loadCivilCraft(checkout));
  }
}).catch((error) => {
  dialog.showErrorBox('StationForm을 시작할 수 없습니다', error.message);
  app.exit(1);
});

function openWindow(engine) {
  const window = new BrowserWindow({
    width: 1280,
    height: 880,
    minWidth: 760,
    minHeight: 580,
    backgroundColor: '#111a24',
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      sandbox: true,
      contextIsolation: true,
    },
  });

  let source;
  let dem;
  let surfaceFile;
  let settings;
  let projectPath;
  let lastStudy;
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());

  const handle = (channel, run) => ipcMain.handle(channel, async (event, ...args) => {
    if (event.senderFrame !== window.webContents.mainFrame) throw new Error('잘못된 요청입니다.');
    return run(...args);
  });
  const choosePath = async (filters) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      properties: ['openFile'],
      filters,
    });
    return canceled ? null : filePaths[0];
  };
  const readDocument = async (path, name = basename(path)) => ({ name, content: await readFile(path, 'utf8') });
  const savePath = async (name, extension, filters) => {
    const choice = await dialog.showSaveDialog(window, { defaultPath: `${name}.${extension}`, filters });
    let path = choice.filePath;
    if (choice.canceled || !path) return null;
    if (!path.toLowerCase().endsWith(`.${extension}`)) {
      path += `.${extension}`;
      const exists = await lstat(path).then(() => true, (error) => {
        if (error.code !== 'ENOENT') throw error;
        return false;
      });
      if (exists) throw new Error(`같은 이름의 파일이 있습니다. 저장할 파일 이름에 .${extension}을(를) 포함하세요.`);
    }
    return path;
  };
  const fields = ({ name, options }) => {
    if (!Array.isArray(options?.alternatives) || !options.alternatives.length) {
      throw new Error('설계 조건 JSON에 대안 목록이 필요합니다.');
    }
    return {
      settings: name,
      station: options.station,
      stationBuilding: options.stationBuilding == null ? undefined : stationBuildingInput(options.stationBuilding),
      accessRoad: options.accessRoad == null ? undefined : accessRoadInput(options.accessRoad),
      pedestrianLink: options.pedestrianLink == null ? undefined : pedestrianLinkInput(options.pedestrianLink),
      spaceProgram: stationSpaceProgram(options.spaceProgram),
      alternatives: options.alternatives.map(({ name, plazaLevel }) => ({ name, plazaLevel })),
    };
  };
  const updatedOptions = (station, levels, building, road, link, spaceProgram, platform) => {
    if (!source || !settings) throw new Error('LandXML과 설계 조건을 먼저 여세요.');
    const { options } = settings;
    if (!Number.isFinite(station) || !Array.isArray(levels) || levels.length !== options.alternatives.length
      || !levels.every(Number.isFinite)) {
      throw new Error('측점과 모든 대안의 광장 계획고를 입력하세요.');
    }
    const updated = {
      ...options,
      station,
      alternatives: options.alternatives.map((alternative, index) => ({ ...alternative, plazaLevel: levels[index] })),
    };
    if (building === null) delete updated.stationBuilding;
    else if (building !== undefined) updated.stationBuilding = stationBuildingInput(building);
    if (road === null) delete updated.accessRoad;
    else if (road !== undefined) updated.accessRoad = accessRoadInput(road);
    if (link === null) delete updated.pedestrianLink;
    else if (link !== undefined) updated.pedestrianLink = pedestrianLinkInput(link);
    if (spaceProgram !== undefined) {
      const spaces = stationSpaceProgram(spaceProgram);
      if (spaces.length) updated.spaceProgram = spaces;
      else delete updated.spaceProgram;
    }
    if (platform) {
      const { start, end, width, edgeOffset, heightAboveRail } = platform;
      updated.platform = { ...options.platform, start, end, width, edgeOffset, heightAboveRail };
      if (platform.layout !== undefined) updated.platform.layout = platform.layout;
      if (platform.trackSpacing !== undefined) updated.platform.trackSpacing = platform.trackSpacing;
      for (const key of ['canopy', 'safetyLine', 'screenDoors', 'stairs', 'escalator', 'lift']) {
        if (typeof platform[key] === 'boolean') updated.platform[key] = platform[key];
      }
    }
    return updated;
  };
  const confirmDiscard = () => dialog.showMessageBoxSync(window, {
    type: 'warning',
    message: '저장하지 않은 프로젝트 변경 사항이 있습니다.',
    buttons: ['계속 편집', '변경 사항 버리기'],
    defaultId: 0,
    cancelId: 0,
  }) === 1;
  window.webContents.on('will-prevent-unload', (event) => {
    if (confirmDiscard()) event.preventDefault();
  });
  handle('project:discard', confirmDiscard);

  handle('study:sample', async () => {
    const [xml, json] = await Promise.all([readFile(sampleXml, 'utf8'), readFile(sampleOptions, 'utf8')]);
    const nextSettings = { name: 'concept-study.json', options: JSON.parse(json) };
    const result = fields(nextSettings);
    source = { name: 'concept-station.xml', content: xml };
    dem = undefined;
    surfaceFile = undefined;
    settings = nextSettings;
    projectPath = undefined;
    lastStudy = undefined;
    return { source: source.name, ...result };
  });
  handle('study:source', async () => {
    const path = await choosePath([{ name: 'LandXML', extensions: ['xml', 'landxml'] }]);
    if (!path) return null;
    const nextSource = await readDocument(path);
    if (dem) assertDemCrs(dem, engine.readLandXml(nextSource.content).coordinateSystem);
    if (surfaceFile) readLandXmlSurface(engine, surfaceFile, engine.readLandXml(nextSource.content).coordinateSystem, settings?.options.surfaceIndex);
    source = nextSource;
    lastStudy = undefined;
    return source.name;
  });
  handle('study:dem', async () => {
    const path = await choosePath([{ name: '지표면 (DEM, LandXML)', extensions: ['tif', 'tiff', 'asc', 'xml', 'landxml'] }]);
    if (!path) return null;
    const sourceCrs = source ? engine.readLandXml(source.content).coordinateSystem : null;
    if (/\.(?:xml|landxml)$/i.test(path)) {
      const file = await readDocument(path);
      readLandXmlSurface(engine, file, sourceCrs, settings?.options.surfaceIndex);
      surfaceFile = file;
      dem = undefined;
    } else {
      dem = await importDemTerrain(engine, path, sourceCrs);
      surfaceFile = undefined;
    }
    lastStudy = undefined;
    return surfaceFile?.name ?? dem.name;
  });
  handle('study:remove-dem', () => {
    dem = undefined;
    surfaceFile = undefined;
    lastStudy = undefined;
  });
  handle('study:settings', async () => {
    const path = await choosePath([{ name: '설계 조건', extensions: ['json'] }]);
    if (!path) return null;
    const file = await readDocument(path);
    const nextSettings = { name: file.name, options: JSON.parse(file.content) };
    const result = fields(nextSettings);
    settings = nextSettings;
    lastStudy = undefined;
    return result;
  });
  handle('study:run', (station, levels, building, road, link, spaceProgram, platform) => {
    const options = updatedOptions(station, levels, building, road, link, spaceProgram, platform);
    const calculation = calculateSiteStudy(engine, source.content, options, dem, surfaceFile);
    const input = JSON.stringify(options);
    const hash = createHash('sha256').update(source.content).update('\0').update(input);
    if (options.accessRoad) hash.update('\0access-road-grading-v1');
    if (dem) hash.update('\0dem-terrain\0').update(JSON.stringify(dem));
    if (surfaceFile) hash.update('\0landxml-surface\0').update(JSON.stringify(surfaceFile));
    const revision = hash.digest('hex').slice(0, 16);
    lastStudy = { calculation, input, revision };
    return calculation.study;
  });
  handle('study:scene', (selected) => {
    const calculation = lastStudy?.calculation;
    if (!Number.isInteger(selected) || !calculation?.study.alternatives[selected]) {
      throw new Error('계산을 적용한 뒤 대안을 선택하세요.');
    }
    const { tracks, proposedSurfaces } = calculation;
    const { pts, faces } = proposedSurfaces[selected].toFaces();
    const positions = new Float64Array(pts.length * 3);
    const indices = new Uint32Array(faces.length * 3);
    pts.forEach(({ x, y, z }, i) => positions.set([x, y, z], i * 3));
    faces.forEach((face, i) => indices.set(face, i * 3));
    return {
      terrain: { positions, indices },
      elements: sceneElements(calculation, selected),
      tracks,
    };
  });
  handle('study:export', async (kind, station, levels, selected, report, building, road, link, spaceProgram, platform) => {
    const format = exportFormats.get(kind);
    if (!format) throw new Error('지원하지 않는 내보내기 형식입니다.');
    const input = JSON.stringify(updatedOptions(station, levels, building, road, link, spaceProgram, platform));
    if (!lastStudy || lastStudy.input !== input) throw new Error('계산을 적용한 뒤 내보내세요.');
    const { calculation, revision } = lastStudy;
    const result = calculation.study;
    if (!format.shared && (!Number.isInteger(selected) || !result.alternatives[selected])) {
      throw new Error('내보낼 대안을 선택하세요.');
    }
    if (format.requiresBuilding && !result.stationBuilding) throw new Error('역사 본체를 먼저 배치하세요.');
    const altNumber = format.shared ? '' : `-alt-${selected + 1}`;
    const ext = format.extension;
    const notes = kind === 'report' ? reportNotes(report) : undefined;
    const stem = projectPath ? basename(projectPath, '.stationform') : basename(source.name).replace(/\.(?:landxml|xml)$/i, '');
    const path = await savePath(`${stem}-${kind}${altNumber}`, ext, [{ name: format.label, extensions: [ext] }]);
    if (!path) return null;
    let data;
    if (kind === 'report') {
      data = await createStudyPdf({ study: result, revision, selected, notes, project: stem, source: source.name });
    } else if (kind === 'earthwork') {
      data = writeEarthworkCsv(result, revision);
    } else if (kind === 'spaces') {
      data = writeSpaceCsv(result, revision);
    } else if (kind === 'model') {
      data = writeStudyIfc(engine, calculation, selected, { name: basename(path, `.${ext}`), revision });
    } else {
      data = writeStudyDxf(engine.writeDxf, result, revision, kind, selected);
    }
    await writeLocalFile(path, data);
    return basename(path);
  });
  handle('project:open', async () => {
    const path = await choosePath(projectFilters);
    if (!path) return null;
    const project = await readProjectFile(path);
    const result = {
      projectName: basename(path),
      source: project.source.name,
      demName: project.surfaceFile?.name ?? project.dem?.name,
      selected: project.selected,
      report: project.report,
      ...fields(project.settings),
    };
    ({ source, settings, dem, surfaceFile } = project);
    projectPath = path;
    lastStudy = undefined;
    return result;
  });
  handle('project:save', async (station, levels, selected, report, building, road, link, spaceProgram, platform) => {
    const options = updatedOptions(station, levels, building, road, link, spaceProgram, platform);
    let path = projectPath;
    if (!path) {
      const base = basename(source.name).replace(/\.(?:landxml|xml)$/i, '');
      path = await savePath(base, 'stationform', projectFilters);
      if (!path) return null;
    }
    const savedSettings = { ...settings, options };
    await writeProjectFile(path, { source, settings: savedSettings, selected, report, dem, surfaceFile });
    settings = savedSettings;
    projectPath = path;
    return basename(path);
  });

  window.loadFile(fileURLToPath(new URL('./index.html', import.meta.url)));
}

app.on('window-all-closed', () => app.quit());
