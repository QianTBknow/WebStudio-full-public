export const state = {
  info: null,
  projects: [],
  project: null,
  tree: [],
  openFiles: [],
  activePath: null,
  previewPath: null,
  content: '',
  lastSaved: '',
  dirty: false,
  designs: [],
  marks: [],
  byId: new Map(),
  selectedId: null,
  entryHtml: '',
  device: 'fit',
  designMode: true,
  theme: 'dark',
  consoleLines: [],
  previewHtml: '',
  booted: false
};

export function setProject(project) {
  state.project = project;
  state.entryHtml = '';
  state.selectedId = null;
  state.openFiles = [];
  state.activePath = null;
  state.previewPath = null;
  state.marks = [];
  state.byId = new Map();
  try {
    if (project) {
      localStorage.setItem('ws.lastProject', project.id);
    }
  } catch (e) {
    /* ignore */
  }
}

export function markDirty(dirty) {
  state.dirty = dirty;
}