import { frameReviewSummary } from '../src/frame-access.mjs';
import { layouts } from '../src/platform-layout.mjs';
import { familyLabels } from '../src/platform-families.mjs';
import { accessTypes, accessSummary, platformAccessTypes } from '../src/vertical-access.mjs';
import { frameFields, frameGrid } from '../src/station-frame.mjs';
import { updateScene } from './scene.mjs';
import { drawBuildingPlan, drawPlan, drawSection } from './drawings.mjs';

const ui = Object.fromEntries([
  'open-project', 'save-project', 'project-name',
  'open-source', 'open-dem', 'remove-dem', 'dem-name', 'open-settings', 'sample', 'study-form', 'station', 'alternative',
  'plaza-level', 'source-name', 'settings-name', 'calculate', 'status', 'track-name',
  'clearance-results', 'section-name', 'plan', 'section', 'volumes', 'rail-level', 'platform-level',
  'report-intent', 'report-rationale',
  'walls', 'walls-row', 'frame-editor', 'frame-summary', 'frame-dimensions', 'frame', 'building-enabled', 'building-fields', 'building-length', 'building-width', 'building-height',
  'building-type', 'building-clearance', 'building-offset-label', 'building-summary', 'building-levels', 'building-area',
  'building-plan-sheet', 'building-plan', 'building-plan-dimensions', 'building-plan-spaces', 'building-plan-rows',
  'space-rows', 'add-space', 'space-summary',
  'road-enabled', 'road-fields', 'road-x', 'road-y', 'road-width', 'road-edge', 'road-limit',
  'road-results', 'road-overview', 'road-grades', 'volume-scope',
  'access-results', 'access-selectors', 'plaza-access', 'station-access', 'link-enabled', 'link-fields', 'link-type', 'link-width', 'link-edge', 'link-offset', 'link-offset-row',
  'link-offset-label', 'link-results', 'link-overview', 'link-levels', 'link-plaza-heading', 'link-station-heading',
].map((id) => [id, document.getElementById(id)]));
const files = { source: null, settings: null, dem: null };
const exportButtons = [...document.querySelectorAll('[data-export]')];
const buildingLegends = document.querySelectorAll('[data-building-legend]');
const roadLegend = document.querySelector('[data-road-legend]');
const linkLegend = document.querySelector('[data-link-legend]');
const roadFields = {
  x: ui['road-x'], y: ui['road-y'], width: ui['road-width'],
  plazaEdge: ui['road-edge'], maxGradePercent: ui['road-limit'],
};
const frameControls = {};
for (const [key, [title, initial]] of Object.entries(frameFields)) {
  const label = document.createElement('label');
  label.textContent = title;
  const field = document.createElement('input');
  Object.assign(field, { type: 'number', name: key, step: 'any', required: true, defaultValue: initial });
  label.append(field);
  ui['frame-dimensions'].append(label);
  frameControls[key] = field;
}

function updateFrameControls() {
  ui['walls-row'].hidden = !ui.frame.checked;
  ui['frame-editor'].hidden = !ui.frame.checked;
  for (const field of Object.values(frameControls)) {
    field.disabled = !ui.frame.checked;
    if (field.disabled && !(field.valueAsNumber > 0)) field.value = field.defaultValue;
  }
}

const buildingFields = {
  ...frameControls,
  length: ui['building-length'],
  width: ui['building-width'],
  height: ui['building-height'],
};
const format = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let study;
let calculatedSpaces;
let platformOverride;
let alternatives = [];
let selected = 0;
let projectName;
let dirty = false;
let settingsEdited = false;

function updateProjectStatus() {
  ui['project-name'].textContent = (projectName ?? '저장 전') + (dirty ? ' · 변경됨' : '');
}

function studyInput() {
  return [ui.station.valueAsNumber, alternatives.map(({ plazaLevel }) => plazaLevel)];
}

function readRoad() {
  if (!ui['road-enabled'].checked) return null;
  return Object.fromEntries(Object.entries(roadFields).map(([key, field]) => [key, field.valueAsNumber]));
}

function updateRoadFields() {
  ui['road-enabled'].disabled = !files.settings;
  ui['road-fields'].hidden = !ui['road-enabled'].checked;
  ui['road-fields'].disabled = !files.settings || !ui['road-enabled'].checked;
}

for (const field of [ui['plaza-access'], ui['station-access']]) {
  for (const [value, label] of accessTypes) field.add(new Option(label, value));
  field.addEventListener('change', studyChanged);
}

function readLink() {
  if (!ui['link-enabled'].checked) return null;
  const type = ui['link-type'].value;
  return {
    plazaAccess: ui['plaza-access'].value, stationAccess: ui['station-access'].value,
    type, width: ui['link-width'].valueAsNumber, plazaEdge: ui['link-edge'].valueAsNumber,
    offset: type === 'ground' ? 0 : ui['link-offset'].valueAsNumber,
  };
}

function updateLinkFields() {
  const allowed = Boolean(files.settings) && ui['building-enabled'].checked;
  const enabled = allowed && ui['link-enabled'].checked;
  const type = ui['link-type'].value;
  ui['link-enabled'].disabled = !allowed;
  ui['link-fields'].hidden = ui['link-fields'].disabled = !enabled;
  ui['access-selectors'].hidden = type === 'ground';
  ui['link-offset-row'].hidden = ui['link-offset'].disabled = type === 'ground';
  ui['link-offset-label'].textContent = type === 'underpass' ? '낮은 접속부·지표면 아래 깊이 (m)' : '높은 접속부 위 추가 높이 (m)';
}

function readBuilding() {
  if (!ui['building-enabled'].checked) return null;
  const option = ui['building-type'].selectedOptions[0];
  return {
    type: option.value, frame: ui.frame.checked, walls: ui.walls.checked,
    ...Object.fromEntries(Object.entries(buildingFields).map(([key, field]) => [key, field.valueAsNumber])),
    [option.dataset.key]: ui['building-clearance'].valueAsNumber,
  };
}

function showBuilding(building) {
  ui.walls.checked = Boolean(building?.walls);
  ui.frame.checked = Boolean(building?.frame);
  updateFrameControls();
  ui['building-enabled'].checked = Boolean(building);
  ui['building-fields'].hidden = !building;
  for (const [key, field] of Object.entries(buildingFields)) field.value = building?.[key] ?? field.defaultValue;
  ui['building-type'].value = building?.type ?? 'over-track';
  showBuildingOffset(building);
}

function showBuildingOffset(building) {
  const { dataset } = ui['building-type'].selectedOptions[0];
  ui['building-offset-label'].textContent = dataset.label;
  ui['building-clearance'].value = building?.[dataset.key] ?? dataset.default;
}

function readSpaces() {
  return Array.from(ui['space-rows'].children, (row) => {
    const [name, area] = row.querySelectorAll('input');
    return { name: name.value.trim(), area: area.valueAsNumber };
  });
}

function appendSpace({ name = '', area = '' } = {}) {
  const row = document.createElement('div');
  row.className = 'space-row';
  const nameField = document.createElement('input');
  nameField.value = name;
  nameField.placeholder = '공간 이름';
  nameField.setAttribute('aria-label', '공간 이름');
  const areaField = document.createElement('input');
  areaField.type = 'number';
  areaField.step = 'any';
  areaField.value = area;
  areaField.placeholder = 'm²';
  areaField.setAttribute('aria-label', '공간 면적 (m²)');
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '삭제';
  remove.addEventListener('click', () => {
    const next = row.nextElementSibling ?? row.previousElementSibling;
    row.remove();
    (next?.querySelector('input') ?? ui['add-space']).focus();
    studyChanged();
  });
  row.append(nameField, areaField, remove);
  ui['space-rows'].append(row);
  return nameField;
}

function readReportNotes() {
  return { intent: ui['report-intent'].value, rationale: ui['report-rationale'].value };
}

function showReportNotes(notes) {
  ui['report-intent'].value = notes?.intent ?? '';
  ui['report-rationale'].value = notes?.rationale ?? '';
}

function updateExportButtons() {
  const building = readBuilding();
  const sameBuilding = building
    ? Object.entries(building).every(([key, value]) => value === study?.stationBuilding?.[key])
    : !study?.stationBuilding;
  const road = readRoad();
  const sameRoad = road
    ? Object.entries(road).every(([key, value]) => value === study?.accessRoad?.[key])
    : !study?.accessRoad;
  const link = readLink();
  const sameLink = link
    ? Object.entries(link).every(([key, value]) => value === study?.pedestrianLink?.[key])
    : !study?.pedestrianLink;
  const current = study && ui.station.valueAsNumber === study.station.value
    && sameBuilding && sameRoad && sameLink && calculatedSpaces === JSON.stringify(readSpaces())
    && alternatives.every(({ plazaLevel }, index) => plazaLevel === study.alternatives[index].plazaLevel);
  ui['building-plan-sheet'].hidden = !current || !study.stationBuilding;
  ui['frame-summary'].textContent = '';
  if (current && building?.frame) {
    const { nx, ny, dx, dy } = frameGrid(building);
    ui['frame-summary'].textContent = `실제 간격 ${format.format(dx)} × ${format.format(dy)} m · 기둥 ${(nx + 1) * (ny + 1)}개`;
  }
  const review = document.getElementById('frame-review');
  review.hidden = !current || !study.members || !study.platform.facilities.length;
  if (!review.hidden) {
    review.textContent = frameReviewSummary(study.members);
    if (study.members.some(member => member.conflicts)) review.textContent += ' · 빨간 부재를 선택해 간섭 동선을 확인하세요.';
  }
  updateScene(current ? study : null, selected);
  const results = ui['clearance-results'];
  results.hidden = !current || !study.clearances;
  results.replaceChildren();
  if (!results.hidden) {
    for (const { kind, label, gap, status, worst } of study.clearances) {
      const item = document.createElement('span');
      item.className = kind + '-key';
      item.textContent = status ? `${label} · 역사 매스 ${status} ${format.format(Math.abs(gap))} m` : label;
      item.toggleAttribute('data-warning', status === '간섭' || status === '접촉');
      results.append(item);
      if (worst) {
        const summary = document.createElement('span');
        summary.className = kind + '-key';
        summary.textContent = `${label} 구간 최소 여유 · 측점 ${format.format(worst.station)} m · ${worst.status} ${format.format(Math.abs(worst.gap))} m`;
        summary.toggleAttribute('data-warning', worst.status !== '이격');
        results.append(summary);
      }
    }
  }
  const spaces = current ? study.spaceLayout : undefined;
  ui['space-summary'].textContent = spaces
    ? `배정 ${format.format(spaces.allocatedArea)} m² · 미배정 ${format.format(spaces.remainingArea)} m²`
    : '';
  for (const button of exportButtons) {
    button.disabled = !current || (button.hasAttribute('data-requires-building') && !study.stationBuilding);
  }
}

function message(text, error = false) {
  ui.status.textContent = text;
  ui.status.toggleAttribute('data-error', error);
}

function presentLink() {
  const link = study?.pedestrianLink;
  ui['link-results'].hidden = linkLegend.hidden = !link;
  ui['link-levels'].replaceChildren();
  if (!link) return;
  const ground = link.type === 'ground';
  const selectedLink = study.alternatives[selected].pedestrianLink;
  const measure = `${link.label} · ${format.format(link.length)} m × ${format.format(link.width)} m`;
  ui['link-overview'].textContent = ground ? `${measure} · 선택 대안 경사 ${format.format(selectedLink.gradePercent)} %` : measure;
  if (link.entrance) {
    ui['link-overview'].textContent += ` · 출입문 ${link.entrance.id} (문턱 ${format.format(link.entrance.level)} m)`
      + ` · 통로 실길이 ${format.format(selectedLink.walkingSurfaceLength)} m`
      + ` · 양단 수직 이동 합계 ${format.format(selectedLink.verticalTransfer)} m`;
  }
  ui['access-results'].replaceChildren();
  for (const item of study.alternatives[selected].facilities ?? []) {
    const row = document.createElement('p');
    row.textContent = accessSummary(item);
    row.toggleAttribute('data-warning', item.outside || item.narrow);
    ui['access-results'].append(row);
  }
  ui['link-plaza-heading'].textContent = ground ? '광장 표고 (m)' : '광장 표고차 (m)';
  ui['link-station-heading'].textContent = ground ? '역사 표고 (m)' : '역사 표고차 (m)';
  for (const [index, { name, pedestrianLink }] of study.alternatives.entries()) {
    const row = ui['link-levels'].insertRow();
    if (index === selected) row.setAttribute('aria-current', 'true');
    row.insertCell().textContent = name;
    row.insertCell().textContent = format.format(ground ? pedestrianLink.startLevel : pedestrianLink.plazaLevelDifference);
    row.insertCell().textContent = format.format(ground ? pedestrianLink.endLevel : pedestrianLink.stationLevelDifference);
  }
}

function presentBuildingPlan() {
  const building = study?.stationBuilding;
  ui['building-plan-rows'].replaceChildren();
  if (!building) {
    ui['building-plan'].replaceChildren();
    return;
  }

  const layout = study.spaceLayout;
  drawBuildingPlan(ui['building-plan'], building, layout);
  ui['building-plan-dimensions'].textContent = `선로 방향 ${format.format(building.length)} m · 폭 ${format.format(building.width)} m`;
  ui['building-plan-spaces'].hidden = !layout;
  if (!layout) return;
  for (const [index, { name, area }] of layout.spaces.entries()) {
    const row = ui['building-plan-rows'].insertRow();
    row.insertCell().textContent = index + 1;
    row.insertCell().textContent = name;
    row.insertCell().textContent = format.format(area);
  }
  if (layout.remainingArea > 0) {
    const row = ui['building-plan-rows'].insertRow();
    row.insertCell().textContent = '—';
    row.insertCell().textContent = '미배정';
    row.insertCell().textContent = format.format(layout.remainingArea);
  }
}

function present() {
  const alternative = study?.alternatives[selected];
  ui.plan.replaceChildren();
  ui.section.replaceChildren();
  ui.volumes.replaceChildren();
  ui['road-grades'].replaceChildren();
  showProperties();
  presentLink();
  presentBuildingPlan();
  const road = study?.accessRoad;
  ui['road-results'].hidden = roadLegend.hidden = !road;
  ui['volume-scope'].hidden = !study;
  ui['volume-scope'].textContent = road ? '광장·진입로 통합 정지' : '광장 부지정지';
  ui['track-name'].textContent = study ? `${study.track.name} · ${study.platform.label}` : '';
  ui['section-name'].textContent = alternative ? `A–A · ${study.station.value} m · 대안 ${alternative.name}` : '';
  ui['rail-level'].textContent = study ? `${format.format(study.station.railLevel)} m` : '—';
  ui['platform-level'].textContent = study ? `${format.format(study.platform.section.level)} m` : '—';
  const building = study?.stationBuilding;
  ui['building-summary'].hidden = !building;
  for (const legend of buildingLegends) legend.hidden = !building;
  if (building) {
    ui['building-levels'].textContent = `${format.format(building.floorLevel)} · ${format.format(building.roofLevel)} m`;
    ui['building-area'].textContent = `${format.format(building.footprintArea)} m²`;
  }
  if (!alternative) return;

  drawPlan(ui.plan, study, alternative);
  drawSection(ui.section, study, alternative);
  study.alternatives.forEach(({ name, earthwork }, index) => {
    const row = ui.volumes.insertRow();
    if (index === selected) row.setAttribute('aria-current', 'true');
    row.insertCell().textContent = name;
    row.insertCell().textContent = format.format(earthwork.cut);
    row.insertCell().textContent = format.format(earthwork.fill);
  });
  if (road) {
    ui['road-overview'].textContent = `길이 ${format.format(road.length)} m · 폭 ${format.format(road.width)} m · 기준 ${format.format(road.maxGradePercent)} %`;
    study.alternatives.forEach(({ name, accessRoad }, index) => {
      const row = ui['road-grades'].insertRow();
      if (index === selected) row.setAttribute('aria-current', 'true');
      row.insertCell().textContent = name;
      row.insertCell().textContent = format.format(accessRoad.gradePercent);
      const check = row.insertCell();
      check.textContent = accessRoad.exceedsLimit ? '초과' : '범위 내';
      check.toggleAttribute('data-exceeds', accessRoad.exceedsLimit);
    });
  }
}

function showSettings(result) {
  platformOverride = undefined;
  selector.value = '';
  files.settings = result.settings;
  ui['settings-name'].textContent = files.settings;
  ui.station.value = result.station ?? '';
  alternatives = result.alternatives;
  ui.alternative.replaceChildren(...alternatives.map(({ name }, index) => new Option(name, index)));
  selected = result.selected ?? 0;
  ui.alternative.value = selected;
  ui['plaza-level'].value = alternatives[selected].plazaLevel ?? '';
  showBuilding(result.stationBuilding);
  ui['space-rows'].replaceChildren();
  for (const space of result.spaceProgram) appendSpace(space);
  ui['road-enabled'].checked = Boolean(result.accessRoad);
  ui['road-fields'].hidden = !result.accessRoad;
  for (const [key, field] of Object.entries(roadFields)) field.value = result.accessRoad?.[key] ?? field.defaultValue;
  const link = result.pedestrianLink;
  ui['link-enabled'].checked = Boolean(link);
  ui['link-type'].value = link?.type ?? 'bridge';
  ui['plaza-access'].value = link?.plazaAccess ?? 'none';
  ui['station-access'].value = link?.stationAccess ?? 'none';
  ui['link-width'].value = link?.width ?? ui['link-width'].defaultValue;
  ui['link-edge'].value = link?.plazaEdge ?? ui['link-edge'].defaultValue;
  ui['link-offset'].value = link?.offset ?? ui['link-offset'].defaultValue;
  settingsEdited = false;
}

function showSource(name) {
  files.source = name;
  ui['source-name'].textContent = name;
}

function showDem(name) {
  files.dem = name ?? null;
  ui['dem-name'].textContent = files.dem ?? 'LandXML TIN';
  ui['remove-dem'].hidden = !files.dem;
}

const selector = document.getElementById('scene-object');
const properties = document.getElementById('object-properties');
const propertyFields = document.getElementById('property-fields');
const propertyStatus = document.getElementById('property-status');

function showProperties() {
  const previous = selector.value;
  selector.querySelector('optgroup')?.remove();
  if (study?.members) {
    const group = document.createElement('optgroup');
    group.label = '자동 생성 부재';
    for (const member of study.members) group.append(new Option((member.conflicts ? '[간섭] ' : '') + member.name, member.tag));
    selector.append(group);
    selector.value = previous;
  }
  selector.options[1].disabled = !study?.stationBuilding;
  if (!study || (selector.value === 'building' && !study.stationBuilding)) selector.value = '';
  properties.hidden = !selector.value;
  propertyFields.replaceChildren();
  propertyStatus.textContent = '';
  if (properties.hidden) return;
  const member = study.members?.find(({ tag }) => tag === selector.value);
  properties.querySelector('button').hidden = Boolean(member);
  if (member) {
    const { z0, z1 } = member.body;
    propertyFields.textContent = `${member.name} · 종방향 ${format.format(member.length)} m · 횡방향 ${format.format(member.width)} m · 높이 ${format.format(z1 - z0)} m · 하단/상단 표고 ${format.format(z0)} / ${format.format(z1)} m`;
    if (member.conflicts) propertyFields.textContent += ' · 간섭 동선 ' + member.conflicts.join(', ');
    if (member.openings) propertyFields.textContent += ' · 개구부 ' + member.openings.map(item => item.name).join(', ');
    return;
  }
  const building = selector.value === 'building';
  const object = building ? study.stationBuilding : study.platform;
  const offset = ui['building-type'].selectedOptions[0].dataset;
  const labels = building
    ? { length: '길이 (m)', width: '폭 (m)', height: '높이 (m)', [offset.key]: offset.label }
    : { start: '시점 (m)', end: '종점 (m)', width: '폭 (m)', edgeOffset: '연단 오프셋 (m)', heightAboveRail: '레일면 대비 높이 (m)' };
  const legend = document.createElement('legend');
  legend.textContent = building
    ? `${object.label} · 바닥 ${format.format(object.floorLevel)} m · 지붕 ${format.format(object.roofLevel)} m`
    : `승강장 · 기준 측점 표고 ${format.format(object.section.level)} m`;
  propertyFields.append(legend);
  for (const [name, text] of Object.entries(labels)) {
    const label = document.createElement('label');
    label.textContent = text;
    const input = document.createElement('input');
    Object.assign(input, { type: 'number', name, step: 'any', required: true, value: object[name] });
    label.append(input);
    propertyFields.append(label);
  }
  if (!building) {
    const layoutLabel = document.createElement('label');
    layoutLabel.textContent = '선로·승강장 배치';
    const layout = document.createElement('select');
    layout.name = 'layout';
    for (const [key, title] of layouts) layout.add(new Option(title, key));
    layout.value = object.layout;
    layoutLabel.append(layout);
    const spacingLabel = document.createElement('label');
    spacingLabel.textContent = '선로 중심 간격 (m)';
    const spacing = document.createElement('input');
    Object.assign(spacing, { name: 'trackSpacing', type: 'number', step: 'any', required: true, value: object.trackSpacing ?? 4.5 });
    spacingLabel.append(spacing);
    propertyFields.append(layoutLabel, spacingLabel);
    const updateSpacing = () => {
      spacingLabel.hidden = spacing.disabled = layout.value !== 'side';
    };
    layout.onchange = updateSpacing;
    updateSpacing();
    const accessLabels = platformAccessTypes.map(type => [type, '역사 연결 ' + accessTypes.get(type)]);
    for (const [name, title] of [...Object.entries(familyLabels), ...accessLabels]) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      Object.assign(input, { type: 'checkbox', name, checked: object[name] === true });
      label.append(input, title);
      propertyFields.append(label);
    }
    const note = document.createElement('small');
    const count = (layer) => object.outlines.filter((item) => item.layer === layer).length;
    note.textContent = `기둥 ${count('CANOPY_COLUMN')}개 (최대 8 m 간격) · 스크린도어 ${count('PSD_DOOR')}개 (약 5 m 균등 배치)`;
    if (object.trackOffsets.length === 2) {
      note.textContent += ` · 적용 선로 간격 ${format.format(Math.abs(object.trackOffsets[1]))} m`;
    }
    propertyFields.append(note);
    for (const item of object.facilities) {
      const row = document.createElement('small');
      row.textContent = accessSummary(item);
      row.toggleAttribute('data-warning', item.outside || item.narrow || item.columnConflict || item.frameConflicts);
      propertyFields.append(row);
    }
    if (platformAccessTypes.some(type => object[type]) && !object.facilities.length) {
      note.textContent += study.stationBuilding ? ' · 접속 표고차 없음' : ' · 연결할 역사 본체가 없습니다.';
    }
  }
}

selector.addEventListener('change', showProperties);
properties.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!propertyFields.elements.length) return;
  const values = {};
  for (const field of propertyFields.elements) {
    if (field.disabled) continue;
    if (field.type === 'checkbox') values[field.name] = field.checked;
    else if (field.type === 'number') values[field.name] = field.valueAsNumber;
    else values[field.name] = field.value;
  }
  const building = readBuilding();
  const platform = selector.value === 'building' ? platformOverride : values;
  if (selector.value === 'building') Object.assign(building, values);
  void task(async () => {
    try {
      study = await window.stationForm.run(...studyInput(), building, readRoad(), readLink(), readSpaces(), platform);
    } catch (error) {
      propertyStatus.textContent = error.message.split('Error: ').at(-1);
      throw error;
    }
    platformOverride = platform;
    showBuilding(building);
    dirty = settingsEdited = true;
    present();
    message('객체 속성을 반영했습니다.');
  });
});

async function run() {
  study = undefined;
  present();
  message('계산 중');
  const spaces = readSpaces();
  study = await window.stationForm.run(...studyInput(), readBuilding(), readRoad(), readLink(), spaces, platformOverride);
  calculatedSpaces = JSON.stringify(spaces);
  present();
  message('계산 완료');
}

async function task(action) {
  const controls = [selector, propertyFields, properties.querySelector('button'), ui['open-project'], ui['save-project'], ui['open-source'], ui['open-dem'], ui['remove-dem'],
    ui['open-settings'], ui.sample, ui.station,
    ui.alternative, ui['plaza-level'], ui.calculate, ui['report-intent'], ui['report-rationale'],
    ui['building-enabled'], ui['building-fields'], ui['road-enabled'], ui['road-fields'],
    ui['link-enabled'], ui['link-fields'], ...exportButtons];
  for (const control of controls) control.disabled = true;
  try {
    await action();
  } catch (error) {
    message(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''), true);
  } finally {
    updateProjectStatus();
    for (const control of controls) control.disabled = false;
    for (const control of [ui.station, ui.alternative, ui['plaza-level']]) control.disabled = !files.settings;
    ui['building-enabled'].disabled = !files.settings;
    ui['building-fields'].disabled = !files.settings || !ui['building-enabled'].checked;
    updateRoadFields();
    updateLinkFields();
    ui.calculate.disabled = !files.source || !files.settings;
    ui['save-project'].disabled = ui.calculate.disabled;
    ui['remove-dem'].disabled = !files.dem;
    updateExportButtons();
  }
}

ui['open-source'].addEventListener('click', () => task(async () => {
  const source = await window.stationForm.openSource();
  if (!source) return;
  showSource(source);
  dirty = true;
  study = undefined;
  present();
  message('이 LandXML에 맞는 설계 조건을 선택하거나 확인한 뒤 계산하세요.');
}));
ui['open-dem'].addEventListener('click', () => task(async () => {
  const name = await window.stationForm.openDem();
  if (!name) return;
  showDem(name);
  dirty = true;
  study = undefined;
  present();
  message('별도 지표면을 불러왔습니다. LandXML과 같은 좌표·표고 기준을 사용하는지 확인한 뒤 계산을 적용하세요.');
}));
ui['remove-dem'].addEventListener('click', () => task(async () => {
  await window.stationForm.removeDem();
  showDem();
  dirty = true;
  study = undefined;
  present();
  message('선형 파일에 포함된 지표면을 선택했습니다. 계산을 적용하세요.');
}));
ui['open-settings'].addEventListener('click', () => task(async () => {
  if (settingsEdited && !await window.stationForm.confirmDiscard()) return;
  const result = await window.stationForm.openSettings();
  if (!result) return;
  showSettings(result);
  dirty = true;
  study = undefined;
  present();
  message(files.source ? '설계 조건을 읽었습니다. 계산을 적용하세요.' : 'LandXML을 선택하세요.');
}));
ui.alternative.addEventListener('change', () => {
  selected = Number(ui.alternative.value);
  updateExportButtons();
  ui['plaza-level'].value = Number.isFinite(alternatives[selected].plazaLevel) ? alternatives[selected].plazaLevel : '';
  present();
  dirty = true;
  updateProjectStatus();
});
function studyChanged() {
  dirty = settingsEdited = true;
  updateProjectStatus();
  updateExportButtons();
  if (study) message('입력 변경 사항을 반영하려면 계산을 적용하세요.');
}

ui['plaza-level'].addEventListener('input', () => {
  alternatives[selected].plazaLevel = ui['plaza-level'].valueAsNumber;
  studyChanged();
});
ui.walls.addEventListener('change', studyChanged);
ui.frame.addEventListener('change', () => {
  updateFrameControls();
  studyChanged();
});
ui.station.addEventListener('input', studyChanged);
ui['space-rows'].addEventListener('input', studyChanged);
ui['add-space'].addEventListener('click', () => {
  appendSpace().focus();
  studyChanged();
});
ui['building-enabled'].addEventListener('change', () => {
  ui['building-fields'].hidden = ui['building-fields'].disabled = !ui['building-enabled'].checked;
  if (!ui['building-enabled'].checked) ui['link-enabled'].checked = false;
  updateLinkFields();
  studyChanged();
});
ui['building-type'].addEventListener('change', () => {
  showBuildingOffset();
  studyChanged();
});
for (const field of [...Object.values(buildingFields), ui['building-clearance']]) {
  field.addEventListener('input', studyChanged);
}
ui['road-enabled'].addEventListener('change', () => {
  updateRoadFields();
  studyChanged();
});
for (const field of Object.values(roadFields)) field.addEventListener('input', studyChanged);
ui['link-enabled'].addEventListener('change', () => {
  updateLinkFields();
  studyChanged();
});
ui['link-type'].addEventListener('change', () => {
  if (ui['link-type'].value !== 'ground') ui['link-offset'].value = ui['link-type'].value === 'underpass' ? 1 : 0;
  updateLinkFields();
  studyChanged();
});
for (const field of [ui['link-width'], ui['link-edge'], ui['link-offset']]) field.addEventListener('input', studyChanged);
ui['study-form'].addEventListener('submit', (event) => {
  event.preventDefault();
  if (files.source && files.settings) void task(run);
});
const loadSample = () => task(async () => {
  if (dirty && !await window.stationForm.confirmDiscard()) return;
  const result = await window.stationForm.openSample();
  showSource(result.source);
  showDem();
  showSettings(result);
  projectName = undefined;
  showReportNotes();
  dirty = false;
  await run();
});
ui['open-project'].addEventListener('click', () => task(async () => {
  if (dirty && !await window.stationForm.confirmDiscard()) return;
  const result = await window.stationForm.openProject();
  if (!result) return;
  showSource(result.source);
  showDem(result.demName);
  showSettings(result);
  projectName = result.projectName;
  showReportNotes(result.report);
  dirty = false;
  await run();
}));
ui['save-project'].addEventListener('click', () => task(async () => {
  const name = await window.stationForm.saveProject(...studyInput(), selected, readReportNotes(), readBuilding(), readRoad(), readLink(), readSpaces(), platformOverride);
  if (!name) return;
  projectName = name;
  dirty = settingsEdited = false;
  message('프로젝트를 저장했습니다.');
}));
window.addEventListener('beforeunload', (event) => {
  if (dirty) event.preventDefault();
});
for (const field of [ui['report-intent'], ui['report-rationale']]) {
  field.addEventListener('input', () => {
    dirty = true;
    updateProjectStatus();
  });
}
for (const button of exportButtons) {
  button.addEventListener('click', () => task(async () => {
    const name = await window.stationForm.exportStudy(
      button.dataset.export, ...studyInput(), selected, readReportNotes(), readBuilding(), readRoad(), readLink(), readSpaces(), platformOverride,
    );
    if (name) message(`${name} 파일을 저장했습니다.`);
  }));
}
ui.sample.addEventListener('click', loadSample);
void loadSample();
