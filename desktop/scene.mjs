const panel = document.getElementById('scene');
const status = document.getElementById('scene-status');
let study;
let selected;
let viewer;
let request = 0;

export function updateScene(next, index) {
  panel.hidden = !next;
  if (study === next && selected === index) return;
  study = next;
  selected = index;
  refresh();
}

async function refresh() {
  const pending = ++request;
  if (!study || !panel.open) return;
  status.textContent = '3D 모델 준비 중';
  try {
    const [{ createViewer }, data] = await Promise.all([
      import('./viewer.mjs'), window.stationForm.scene(selected),
    ]);
    if (pending !== request) return;
    viewer ??= createViewer();
    status.textContent = '';
    viewer.show(data, study, selected);
  } catch (error) {
    if (pending === request) status.textContent = '3D 표시 오류 · ' + error.message;
  }
}

panel.addEventListener('toggle', refresh);
