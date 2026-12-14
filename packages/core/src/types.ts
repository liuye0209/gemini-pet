export type HitArea = 'head' | 'body' | 'tail';

export type ParticleKind = 'starlight' | 'heart' | 'music' | 'zzz' | 'dust' | 'spark' | 'purr';

export type PetPriorityLayer = 'auto' | 'interact' | 'preempt';

export type BehaviorMode = 'roam' | 'follow' | 'quiet';

export type PhysicsMode = 'free' | 'gravity';

export type VoiceLang = 'zh' | 'ja' | 'en';

export type VoiceLangMode = 'random' | VoiceLang;

export type VoiceActionId =
  | 'laser'
  | 'yarn'
  | 'zoomies'
  | 'hum_dance'
  | 'tail_chase'
  | 'hide_and_seek'
  | 'pounce'
  | 'angry'
  | 'pet_happy'
  | 'doze'
  | 'dizzy'
  | 'stretch'
  | 'jump_excited'
  | 'idle_sit'
  | 'drag';

export type EdgeSide = 'top' | 'bottom' | 'left' | 'right';

export type PetState =
  | 'idle_sit'
  | 'roam'
  | 'follow'
  | 'doze'
  | 'hum_sway'
  | 'hum_dance'
  | 'stretch_yawn'
  | 'tail_chase'
  | 'zoomies'
  | 'peek_edge'
  | 'tap_head'
  | 'tap_body'
  | 'tap_tail'
  | 'rub_purr'
  | 'jump_excited'
  | 'cuddle_lean'
  | 'tsundere_puff'
  | 'runaway'
  | 'dizzy'
  | 'cursor_stalk'
  | 'cursor_pounce'
  | 'eat_snack'
  | 'laser_chase'
  | 'yarn_play'
  | 'drag'
  | 'drop';

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ProceduralMotionConfig {
  breatheAmp?: number;
  breatheFreq?: number;
  swayDeg?: number;
  swayFreq?: number;
  hopHeight?: number;
  squash?: number;
}

export interface PoseQaMeta {
  antiWingStatus: 'pass' | 'review';
  sourceRegion: string;
  note: string;
}

export interface SinglePoseSpec {
  type: 'single';
  src: string;
  pivot: [number, number];
  edgeAnchor?: 'top' | 'bottom' | 'left' | 'right';
  motion?: ProceduralMotionConfig;
  particles?: ParticleKind;
  qa?: PoseQaMeta;
}

export type SpritePlaybackMode = 'loop' | 'once' | 'pingpong';

export type SpriteNaturalFacing = 'front' | 'right' | 'left';

export interface SpritesheetPoseSpec {
  type: 'spritesheet';
  src: string;
  pivot: [number, number];
  cols: number;
  rows: number;
  fps: number;
  frames?: number;
  /** Optional per-frame durations in ms (ported from dsh-pet PetTrackDef). */
  durations?: number[];
  /** Playback behavior: loop (default), once, or pingpong. */
  playback?: SpritePlaybackMode;
  /** Natural horizontal orientation of the sprite sheet artwork. */
  naturalFacing?: SpriteNaturalFacing;
  edgeAnchor?: EdgeSide;
  motion?: ProceduralMotionConfig;
  particles?: ParticleKind;
  optional?: boolean;
  qa?: PoseQaMeta;
}

export type PoseSpec = SinglePoseSpec | SpritesheetPoseSpec;

export interface PetPackManifest {
  $schema?: string;
  schemaVersion: 1 | 2;
  id: string;
  name: string;
  author: string;
  license: string;
  species: 'cat';
  meta: {
    baseWidth: number;
    baseHeight: number;
    defaultScale: number;
    themeAccent: string;
    personality: string[];
  };
  hitboxes: Record<HitArea, NormalizedRect>;
  poses: Record<string, PoseSpec>;
  expressions: Record<string, string>;
  audio?: Record<string, string>;
  dialogues: Record<string, string[]>;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface PetBubbleEvent {
  text: string;
  expression?: string;
  durationMs?: number;
}

export interface PetStateChangeEvent {
  from: PetState;
  to: PetState;
  layer: PetPriorityLayer;
  poseId: string;
}

export interface PetInteractionEvent {
  type:
    | 'tap'
    | 'double_tap'
    | 'rub'
    | 'combo_cuddle'
    | 'combo_tsundere'
    | 'combo_runaway'
    | 'dizzy'
    | 'cursor_pounce'
    | 'drag_start'
    | 'drag_end'
    | 'feed'
    | 'laser'
    | 'yarn'
    | 'show'
    | 'context_menu';
  area?: HitArea;
  comboCount?: number;
}

export interface PetEngineConfig {
  petName: string;
  scale: number;
  opacity: number;
  effectsEnabled: boolean;
  debugHitboxes: boolean;
  behaviorMode: BehaviorMode;
  physicsMode: PhysicsMode;
  dnd: boolean;
  volume: number;
  voiceLang: VoiceLangMode;
  alwaysOnTop: boolean;
  edgeSnapEnabled: boolean;
  sensingEnabled: boolean;
  hoverPanelEnabled: boolean;
}

export interface HitRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HitRegionsPayload {
  rects: HitRect[];
  interactionLocked: boolean;
  petRect?: HitRect;
  overlayRects?: HitRect[];
  hudOpen?: boolean;
}

export interface HostBridge {
  setIgnoreCursorEvents?(ignore: boolean): void | Promise<void>;
  updateHitRegions?(payload: HitRegionsPayload): void | Promise<void>;
  setAlwaysOnTop?(alwaysOnTop: boolean): void | Promise<void>;
  focusWindow?(): void | Promise<void>;
  getViewportSize?(): ViewportSize;
}

export interface PetDebugSnapshot {
  petName: string;
  state: PetState;
  layer: PetPriorityLayer;
  poseId: string;
  position: Vec2;
  velocity: Vec2;
  tiltDeg: number;
  scale: number;
  opacity: number;
  behaviorMode: BehaviorMode;
  physicsMode: PhysicsMode;
  peekEdge: EdgeSide | null;
  dnd: boolean;
  volume: number;
  voiceLang: VoiceLangMode;
  alwaysOnTop: boolean;
  hoverPanelEnabled: boolean;
  laserActive: boolean;
  yarnActive: boolean;
  isDragging: boolean;
  isRubbing: boolean;
  isHudOpen: boolean;
  isPaused: boolean;
}
