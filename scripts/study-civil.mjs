import { basename } from 'node:path';
import { readFile } from 'node:fs/promises';
import { loadCivilCraft } from '../src/civilcraft.mjs';
import { importDemTerrain } from '../src/dem-terrain.mjs';
import { studySite } from '../src/site-study.mjs';

const [checkout, landXmlPath, optionsPath, terrainPath] = process.argv.slice(2);

try {
  if (!checkout || !landXmlPath || !optionsPath) {
    throw new Error('사용법: npm run study:civil -- <CivilCraft 경로> <LandXML 파일> <설계 조건 JSON> [DEM 또는 지표면 LandXML]');
  }
  const [civil, xml, options] = await Promise.all([
    loadCivilCraft(checkout),
    readFile(landXmlPath, 'utf8'),
    readFile(optionsPath, 'utf8'),
  ]);
  const surfaceFile = terrainPath && /\.(?:xml|landxml)$/i.test(terrainPath)
    ? { name: basename(terrainPath), content: await readFile(terrainPath, 'utf8') }
    : undefined;
  const dem = terrainPath && !surfaceFile ? await importDemTerrain(civil, terrainPath, civil.readLandXml(xml).coordinateSystem) : undefined;
  console.log(JSON.stringify(studySite(civil, xml, JSON.parse(options), dem, surfaceFile), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
