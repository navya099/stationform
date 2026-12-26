import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const civilCraftModules = {
  'landxml.js': ['readLandXml'],
  'alignment.js': ['buildAlignment'],
  'profile.js': ['buildProfile'],
  'tin.js': ['buildSurface', 'surfaceFromFaces', 'pointInPoly'],
  'grading.js': ['gradedSurface', 'gridVolume'],
  'terrain-section.js': ['cutSection', 'crossing'],
  'dxf.js': ['writeDxf'],
  'ifc-civil.js': ['writeCivilIfc'],
  'landscape/ifc-landscape.js': ['guid'],
  'ifc/step.js': ['formatString', 'formatReal'],
  'raster.js': ['openRaster', 'readWindow'],
  'terrain.js': ['gridTin'],
};

export const civilCraftDependencies = ['delaunator', 'robust-predicates', 'geotiff', 'proj4'];

export async function loadCivilCraft(checkout) {
  const app = resolve(checkout, 'app');
  const appUrl = pathToFileURL(app + '/').href;
  const dependencies = new Map(
    civilCraftDependencies.map((name) => [name, import.meta.resolve(name)]),
  );
  async function withResolution(run) {
    const hook = registerHooks({
      resolve(specifier, context, nextResolve) {
        const url = dependencies.get(specifier);
        if (url && context.parentURL?.startsWith(appUrl)) return { url, shortCircuit: true };
        const result = nextResolve(specifier, context);
        if (result.url.startsWith(appUrl) && result.url.endsWith('.js')) return { ...result, format: 'module' };
        return result;
      },
    });
    try {
      return await run();
    } finally {
      hook.deregister();
    }
  }
  return withResolution(async () => {
    const engine = {};
    for (const [file, names] of Object.entries(civilCraftModules)) {
      const module = await import(new URL(file, appUrl).href);
      for (const name of names) engine[name] = module[name];
    }
    const openRaster = engine.openRaster;
    engine.openRaster = (...args) => withResolution(() => openRaster(...args));
    return engine;
  });
}
