import fs from 'node:fs';
import path from 'node:path';
import type { PetPackManifest, PoseSpec } from '../packages/core/src/types.js';

const REQUIRED_POSES = ['idle_sit', 'doze', 'hum_sway', 'jump_excited', 'cuddle_lean', 'peek_edge'] as const;
const REQUIRED_EXPRESSIONS = ['calm', 'happy', 'sleepy', 'shocked', 'curious'] as const;
const FORBIDDEN_SPECIES_WORDS = ['dragon', 'wyvern', 'wing', 'bat_wing', 'demon'];

export interface PackValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  checkedFiles: number;
}

function isNormalizedRect(rect: unknown): boolean {
  if (!rect || typeof rect !== 'object') return false;
  const r = rect as Record<string, unknown>;
  return (
    typeof r.x === 'number' &&
    typeof r.y === 'number' &&
    typeof r.w === 'number' &&
    typeof r.h === 'number' &&
    r.x >= 0 &&
    r.y >= 0 &&
    r.w > 0 &&
    r.h > 0 &&
    r.x + r.w <= 1.01 &&
    r.y + r.h <= 1.01
  );
}

function isValidImageHeader(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  // WebP: RIFF....WEBP
  const isWebp = buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  // PNG: 89 50 4E 47
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  return isWebp || isPng;
}

function isValidAudioHeader(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  // ISO BMFF / M4A / MP4: ....ftyp
  const isMp4 = buf.subarray(4, 8).toString('ascii') === 'ftyp';
  // WAV: RIFF....WAVE
  const isWav = buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE';
  // OGG: OggS
  const isOgg = buf.subarray(0, 4).toString('ascii') === 'OggS';
  // MP3: ID3 or frame sync
  const isMp3 = buf.subarray(0, 3).toString('ascii') === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
  return isMp4 || isWav || isOgg || isMp3;
}

export function validatePetPack(packDir: string): PackValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let checkedFiles = 0;

  const absDir = path.resolve(packDir);
  const manifestPath = path.join(absDir, 'pet.json');
  if (!fs.existsSync(manifestPath)) {
    return { valid: false, errors: [`Missing manifest: ${manifestPath}`], warnings, checkedFiles };
  }

  let manifest: PetPackManifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as PetPackManifest;
  } catch (err) {
    return {
      valid: false,
      errors: [`Invalid JSON in pet.json: ${(err as Error).message}`],
      warnings,
      checkedFiles,
    };
  }

  if (manifest.schemaVersion !== 1 && manifest.schemaVersion !== 2) {
    errors.push(`schemaVersion must be 1 or 2, got ${String(manifest.schemaVersion)}`);
  }
  if (!manifest.id || !/^[a-z0-9-]+$/.test(manifest.id)) {
    errors.push(`id must be kebab-case alphanumeric, got "${String(manifest.id)}"`);
  }
  if (!manifest.name) {
    errors.push('name is required');
  }

  // Anti-Wing Gate metadata check
  if (manifest.species !== 'cat') {
    errors.push(`Anti-Wing Gate violation: species must be "cat", got "${String(manifest.species)}"`);
  }
  const metaBlob = JSON.stringify({
    species: manifest.species,
    personality: manifest.meta?.personality ?? [],
    dialogues: manifest.dialogues ?? {},
  }).toLowerCase();
  for (const banned of FORBIDDEN_SPECIES_WORDS) {
    if (metaBlob.includes(banned)) {
      errors.push(`Anti-Wing Gate violation: forbidden term "${banned}" found in pet.json metadata/dialogues`);
    }
  }

  if (!manifest.meta || manifest.meta.baseWidth <= 0 || manifest.meta.baseHeight <= 0) {
    errors.push('meta.baseWidth and meta.baseHeight must be positive numbers');
  }

  // Hitboxes
  for (const area of ['head', 'body', 'tail'] as const) {
    if (!manifest.hitboxes || !isNormalizedRect(manifest.hitboxes[area])) {
      errors.push(`hitboxes.${area} must be a normalized rect within [0..1]`);
    }
  }

  // Required poses + file verification
  if (!manifest.poses || typeof manifest.poses !== 'object') {
    errors.push('poses map is required');
  } else {
    for (const reqPose of REQUIRED_POSES) {
      if (!manifest.poses[reqPose]) {
        errors.push(`Missing required pose: "${reqPose}"`);
      }
    }

    for (const [poseId, spec] of Object.entries(manifest.poses) as Array<[string, PoseSpec]>) {
      if (spec.type !== 'single' && spec.type !== 'spritesheet') {
        errors.push(`poses.${poseId}.type must be "single" or "spritesheet"`);
        continue;
      }
      if (!Array.isArray(spec.pivot) || spec.pivot.length !== 2) {
        errors.push(`poses.${poseId}.pivot must be [x, y]`);
      }
      if (spec.type === 'spritesheet' && (spec.cols < 1 || spec.rows < 1 || spec.fps <= 0)) {
        errors.push(`poses.${poseId} spritesheet requires positive cols, rows, fps`);
      }

      const filePath = path.join(absDir, spec.src);
      if (!fs.existsSync(filePath)) {
        if (spec.type === 'spritesheet' && spec.optional) {
          warnings.push(`Optional spritesheet not present yet: ${spec.src}`);
        } else {
          errors.push(`Pose "${poseId}" file not found: ${spec.src}`);
        }
      } else {
        const buf = fs.readFileSync(filePath);
        if (!isValidImageHeader(buf)) {
          errors.push(`Pose "${poseId}" is not a valid WebP or PNG image: ${spec.src}`);
        } else {
          checkedFiles += 1;
        }
      }

      if (spec.qa?.antiWingStatus === 'review') {
        warnings.push(`Pose "${poseId}" flagged for manual visual review: ${spec.qa.note}`);
      }
    }
  }

  // Required expressions + file verification
  if (!manifest.expressions || typeof manifest.expressions !== 'object') {
    errors.push('expressions map is required');
  } else {
    for (const reqExpr of REQUIRED_EXPRESSIONS) {
      if (!manifest.expressions[reqExpr]) {
        errors.push(`Missing required expression: "${reqExpr}"`);
      }
    }
    for (const [exprId, relSrc] of Object.entries(manifest.expressions)) {
      const filePath = path.join(absDir, relSrc);
      if (!fs.existsSync(filePath)) {
        errors.push(`Expression "${exprId}" file not found: ${relSrc}`);
      } else {
        const buf = fs.readFileSync(filePath);
        if (!isValidImageHeader(buf)) {
          errors.push(`Expression "${exprId}" is not a valid WebP or PNG image: ${relSrc}`);
        } else {
          checkedFiles += 1;
        }
      }
    }
  }

  // Optional audio clips verification (M4A / WAV / OGG / MP3)
  if (manifest.audio && typeof manifest.audio === 'object') {
    for (const [audioId, relSrc] of Object.entries(manifest.audio)) {
      const filePath = path.join(absDir, relSrc);
      if (!fs.existsSync(filePath)) {
        errors.push(`Audio "${audioId}" file not found: ${relSrc}`);
      } else {
        const buf = fs.readFileSync(filePath);
        if (!isValidAudioHeader(buf)) {
          errors.push(`Audio "${audioId}" is not a valid M4A/WAV/OGG/MP3 file: ${relSrc}`);
        } else {
          checkedFiles += 1;
        }
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings, checkedFiles };
}

// CLI entry
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const target = process.argv[2] ?? 'packs/gemini-cat';
  const result = validatePetPack(target);
  console.log(`\n[validate-pack] Target: ${target}`);
  console.log(`[validate-pack] Verified image assets: ${result.checkedFiles}`);
  if (result.warnings.length > 0) {
    console.log('\nWarnings:');
    for (const w of result.warnings) console.log(`  - ${w}`);
  }
  if (result.errors.length > 0) {
    console.error('\nErrors:');
    for (const e of result.errors) console.error(`  x ${e}`);
    process.exit(1);
  }
  console.log('\n[validate-pack] PASS: pet.json schema, files, and Anti-Wing Gate checks succeeded.\n');
}
