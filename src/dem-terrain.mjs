import { openAsBlob } from 'node:fs';
import { basename, extname } from 'node:path';

const MAX_CELLS = 250_000;

function validSize(width, height) {
  return Number.isInteger(width) && Number.isInteger(height) && width >= 2 && height >= 2
    && width * height <= MAX_CELLS;
}

export function validateDemTerrain(terrain) {
  const { name, width, height, epsgCode, pts, faces } = terrain ?? {};
  if (typeof name !== 'string' || !name.trim() || !validSize(width, height)
    || (epsgCode != null && (!Number.isInteger(epsgCode) || epsgCode < 1))
    || !Array.isArray(pts) || pts.length !== width * height
    || !pts.every((point) => [point?.x, point?.y, point?.z].every(Number.isFinite))
    || !Array.isArray(faces) || faces.length !== (width - 1) * (height - 1) * 2
    || !faces.every((face) => Array.isArray(face) && face.length === 3
      && face.every((index) => Number.isInteger(index) && index >= 0 && index < pts.length))) {
    throw new Error('프로젝트의 DEM 지표면 데이터가 유효하지 않습니다.');
  }
  return { name, width, height, epsgCode: epsgCode ?? null, pts, faces };
}

export function assertDemCrs(terrain, coordinateSystem) {
  const sourceCode = coordinateSystem?.epsgCode;
  if (terrain.epsgCode && sourceCode && terrain.epsgCode !== sourceCode) {
    throw new Error(`LandXML(EPSG:${sourceCode})과 DEM(EPSG:${terrain.epsgCode})의 좌표계가 다릅니다.`);
  }
}

async function asFile(path) {
  return new File([await openAsBlob(path)], basename(path));
}

// CivilCraft's GeoTIFF reader uses the browser FileReader over local blobs.
// Electron's main process provides Blob, but not FileReader.
class BlobFileReader {
  aborted = false;

  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((buffer) => {
      if (this.aborted) return;
      this.result = buffer;
      this.onload?.();
    }, (error) => {
      if (!this.aborted) this.onerror?.(error);
    });
  }

  abort() {
    this.aborted = true;
    this.onabort?.(new DOMException('Aborted', 'AbortError'));
  }
}

export async function importDemTerrain(civil, path, coordinateSystem) {
  try {
    const file = await asFile(path);
    const files = [file];
    if (/\.asc$/i.test(path)) {
      const projectionPath = path.slice(0, -extname(path).length) + '.prj';
      try {
        files.push(await asFile(projectionPath));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    } else {
      globalThis.FileReader ??= BlobFileReader;
    }
    const src = await civil.openRaster(files);
    if (!validSize(src.width, src.height)) throw new Error('2×2 이상의 DEM을 250,000 격자점 이하로 준비하세요.');

    const keys = src.image?.getGeoKeys();
    if (src.kind === 'asc' && files.length > 1 && !src.crs) throw new Error('ASCII Grid의 .prj 좌표계 정보를 읽을 수 없습니다.');
    const units = [src.crs?.unit, src.zUnit].filter(Boolean);
    const geographic = keys?.GTModelTypeGeoKey === 2
      || (!keys?.ProjectedCSTypeGeoKey && keys?.GeographicTypeGeoKey && keys?.GTModelTypeGeoKey !== 1);
    if (geographic || units.some((unit) => unit !== 'm')
      || (keys?.ProjLinearUnitsGeoKey && keys.ProjLinearUnitsGeoKey !== 9001)
      || (keys?.VerticalUnitsGeoKey && keys.VerticalUnitsGeoKey !== 9001)) {
      throw new Error('DEM은 평면 좌표와 표고가 미터 단위여야 합니다.');
    }
    const wkt = src.kind === 'asc' ? src.crs?.proj4 : undefined;
    const authority = wkt?.match(/(?:AUTHORITY|ID)\["EPSG",\s*"?(\d+)"?\]\s*\]\s*$/i);
    const metadata = { name: file.name, width: src.width, height: src.height,
      epsgCode: src.code ?? (authority ? Number(authority[1]) : null) };
    assertDemCrs(metadata, coordinateSystem);
    const grid = await civil.readWindow(src);
    const { pts, faces, skipped } = civil.gridTin(grid, src, { fn: (x, y) => [x, y] });
    if (skipped) throw new Error('DEM에 NoData 격자점이 있습니다. 공백 없는 검토 범위를 사용하세요.');
    return validateDemTerrain({ ...metadata, pts, faces });
  } catch (error) {
    throw new Error(`DEM 불러오기 실패: ${error.message}`, { cause: error });
  }
}
