const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('stationForm', {
  scene: (selected) => ipcRenderer.invoke('study:scene', selected),
  openSample: () => ipcRenderer.invoke('study:sample'),
  openSource: () => ipcRenderer.invoke('study:source'),
  openDem: () => ipcRenderer.invoke('study:dem'),
  removeDem: () => ipcRenderer.invoke('study:remove-dem'),
  openSettings: () => ipcRenderer.invoke('study:settings'),
  openProject: () => ipcRenderer.invoke('project:open'),
  saveProject: (station, levels, selected, report, building, road, link, spaceProgram) =>
    ipcRenderer.invoke('project:save', station, levels, selected, report, building, road, link, spaceProgram),
  confirmDiscard: () => ipcRenderer.invoke('project:discard'),
  run: (station, levels, building, road, link, spaceProgram) => ipcRenderer.invoke('study:run', station, levels, building, road, link, spaceProgram),
  exportStudy: (kind, station, levels, selected, report, building, road, link, spaceProgram) =>
    ipcRenderer.invoke('study:export', kind, station, levels, selected, report, building, road, link, spaceProgram),
});
