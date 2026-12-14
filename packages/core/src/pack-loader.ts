import type { PetPackManifest } from './types.js';
import type { LoadedPoseAsset } from './renderer/canvas-stage.js';

export interface LoadedPetPack {
  manifest: PetPackManifest;
  baseUrl: string;
  poseAssets: Map<string, LoadedPoseAsset>;
  expressionUrls: Map<string, string>;
  audioUrls?: Map<string, string>;
  dispose(): void;
}

interface DecodedSpriteSource {
  source: ImageBitmap | HTMLImageElement;
  naturalWidth: number;
  naturalHeight: number;
  imageElement?: HTMLImageElement;
}

const DECODE_POOL_LIMIT = 8;

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load pet asset image: ${url}`));
    img.src = url;
  });
}

/**
 * Decode sprite asset via `createImageBitmap` (ported from dsh-pet `frames2d.ts`)
 * for zero-jank GPU uploads, falling back cleanly to `HTMLImageElement`.
 */
async function decodeSpriteAsset(url: string): Promise<DecodedSpriteSource> {
  if (typeof createImageBitmap === 'function' && typeof fetch === 'function') {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const blob = await res.blob();
        const bitmap = await createImageBitmap(blob);
        return {
          source: bitmap,
          naturalWidth: bitmap.width,
          naturalHeight: bitmap.height,
        };
      }
    } catch {
      // Fall back to standard Image decoding
    }
  }
  const img = await loadHtmlImage(url);
  return {
    source: img,
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
    imageElement: img,
  };
}

export async function loadPetPack(baseUrl: string): Promise<LoadedPetPack> {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const manifestRes = await fetch(`${normalizedBase}/pet.json`);
  if (!manifestRes.ok) {
    throw new Error(`Failed to load pet.json from ${normalizedBase} (${manifestRes.status})`);
  }
  const manifest = (await manifestRes.json()) as PetPackManifest;
  if ((manifest.schemaVersion !== 1 && manifest.schemaVersion !== 2) || manifest.species !== 'cat') {
    throw new Error(`Unsupported or invalid pet pack manifest: ${manifest.id}`);
  }

  // Deduplicate identical src paths across pose aliases (e.g. pet_happy / hum_sway / cuddle_lean)
  // so shared spritesheets are decoded only once in memory!
  const urlCache = new Map<string, Promise<DecodedSpriteSource>>();
  const queue: Array<() => void> = [];
  let active = 0;
  const runPooled = <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const start = () => {
        active += 1;
        fn()
          .then(resolve, reject)
          .finally(() => {
            active -= 1;
            const next = queue.shift();
            if (next) next();
          });
      };
      if (active < DECODE_POOL_LIMIT) start();
      else queue.push(start);
    });

  const getDecoded = (url: string): Promise<DecodedSpriteSource> => {
    const existing = urlCache.get(url);
    if (existing) return existing;
    const job = runPooled(() => decodeSpriteAsset(url));
    urlCache.set(url, job);
    return job;
  };

  const poseAssets = new Map<string, LoadedPoseAsset>();
  const decodedSources = new Set<ImageBitmap>();
  const entries = Object.entries(manifest.poses);
  await Promise.all(
    entries.map(async ([poseId, spec]) => {
      const url = `${normalizedBase}/${spec.src}`;
      try {
        const decoded = await getDecoded(url);
        if (typeof ImageBitmap !== 'undefined' && decoded.source instanceof ImageBitmap) {
          decodedSources.add(decoded.source);
        }
        poseAssets.set(poseId, {
          spec,
          source: decoded.source,
          naturalWidth: decoded.naturalWidth,
          naturalHeight: decoded.naturalHeight,
          url,
        });
      } catch (err) {
        if (spec.type === 'spritesheet' && spec.optional) {
          return;
        }
        throw err;
      }
    }),
  );

  const expressionUrls = new Map<string, string>();
  for (const [exprId, relPath] of Object.entries(manifest.expressions)) {
    expressionUrls.set(exprId, `${normalizedBase}/${relPath}`);
  }

  const audioUrls = new Map<string, string>();
  for (const [audioId, relPath] of Object.entries(manifest.audio ?? {})) {
    audioUrls.set(audioId, `${normalizedBase}/${relPath}`);
  }

  return {
    manifest,
    baseUrl: normalizedBase,
    poseAssets,
    expressionUrls,
    audioUrls,
    dispose() {
      for (const bmp of decodedSources) {
        try {
          bmp.close();
        } catch {
          // ignore already-closed bitmap
        }
      }
      decodedSources.clear();
    },
  };
}
