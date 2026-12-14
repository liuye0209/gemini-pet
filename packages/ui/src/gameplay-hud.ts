import type {
  BehaviorMode,
  MiniShowKind,
  PetBounds,
  PetStatsView,
  PhysicsMode,
  SnackKind,
  VoiceLangMode,
} from '@gemini-pet/core';
import { affinityRankTitle, UI_ICONS } from './icons.js';

export type HudTab = 'play' | 'move' | 'style';

export interface HudRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface HudPlacement {
  left: number;
  top: number;
  side: 'left' | 'right';
}

export const HUD_SAFE_MARGIN = 14;
export const HUD_PET_GAP = 12;
export const HUD_HIT_PAD = 12;
export const HUD_OPEN_GUARD_MS = 150;
export const HUD_TOGGLE_DEBOUNCE_MS = 250;

export interface HudOpenOptions {
  outsideGuardMs?: number;
}

export interface HudToggleControllerOptions {
  debounceMs?: number;
  outsideGuardMs?: number;
  now?: () => number;
  onBeforeToggle?: () => void;
  onToggle: (outsideGuardMs: number) => boolean;
  onAfterToggle?: (isOpen: boolean) => void;
}

export interface HudToggleController {
  toggle(source?: string): boolean | null;
  reset(): void;
}

/**
 * Single debounced toggle entry point for desktop HUD triggers (native right-click / Ctrl+click
 * and fallback DOM pointerdown), preventing dual-source open-then-close races.
 */
export function createHudToggleController(opts: HudToggleControllerOptions): HudToggleController {
  const debounceMs = opts.debounceMs ?? HUD_TOGGLE_DEBOUNCE_MS;
  const outsideGuardMs = opts.outsideGuardMs ?? HUD_OPEN_GUARD_MS;
  const now = opts.now ?? (() => Date.now());
  let lastToggleAt = -Infinity;

  return {
    toggle(_source?: string): boolean | null {
      const t = now();
      if (t - lastToggleAt < debounceMs) {
        return null;
      }
      lastToggleAt = t;
      opts.onBeforeToggle?.();
      const nextOpen = opts.onToggle(outsideGuardMs);
      opts.onAfterToggle?.(nextOpen);
      return nextOpen;
    },
    reset(): void {
      lastToggleAt = -Infinity;
    },
  };
}

/** Compute maximum card height that always fits inside viewport with top & bottom safe margins. */
export function computeHudMaxHeight(viewportHeight: number, safeMargin = HUD_SAFE_MARGIN): number {
  return Math.max(240, Math.floor(viewportHeight - safeMargin * 2));
}

/**
 * Compute side-docked HUD coordinates strictly clamped inside the visible viewport safe area.
 * Works accurately even when the pet sits at extreme corners (top-left, Menu Bar, Dock, or right edge).
 */
export function computeHudPlacement(
  petBounds: PetBounds,
  cardSize: { width: number; height: number },
  viewport: { width: number; height: number },
  safeMargin = HUD_SAFE_MARGIN,
  gap = HUD_PET_GAP,
): HudPlacement {
  const cardW = Math.max(1, cardSize.width);
  const cardH = Math.max(1, cardSize.height);
  const vpW = Math.max(cardW + safeMargin * 2, viewport.width);
  const vpH = Math.max(cardH + safeMargin * 2, viewport.height);

  const roomRight = viewport.width - (petBounds.x + petBounds.width);
  const roomLeft = petBounds.x;
  const fitsRight = roomRight >= cardW + gap + safeMargin;
  const fitsLeft = roomLeft >= cardW + gap + safeMargin;
  const placeRight = fitsRight || (!fitsLeft && roomRight >= roomLeft);

  const rawX = placeRight ? petBounds.x + petBounds.width + gap : petBounds.x - cardW - gap;
  const maxLeft = Math.max(safeMargin, vpW - cardW - safeMargin);
  const left = Math.max(safeMargin, Math.min(maxLeft, rawX));

  const centerY = petBounds.y + petBounds.height * 0.5 - cardH * 0.5;
  const maxTop = Math.max(safeMargin, vpH - cardH - safeMargin);
  const top = Math.max(safeMargin, Math.min(maxTop, centerY));

  return {
    left: Math.round(left),
    top: Math.round(top),
    side: placeRight ? 'right' : 'left',
  };
}

/** Keep an open HUD inside viewport safe bounds without jumping horizontally across sides. */
export function clampHudPosition(
  current: { left: number; top: number },
  cardSize: { width: number; height: number },
  viewport: { width: number; height: number },
  safeMargin = HUD_SAFE_MARGIN,
): { left: number; top: number } {
  const maxLeft = Math.max(safeMargin, viewport.width - cardSize.width - safeMargin);
  const maxTop = Math.max(safeMargin, viewport.height - cardSize.height - safeMargin);
  return {
    left: Math.round(Math.max(safeMargin, Math.min(maxLeft, current.left))),
    top: Math.round(Math.max(safeMargin, Math.min(maxTop, current.top))),
  };
}

/** Check if a viewport point lies inside a DOM rect expanded by `pad` px on all sides. */
export function isPointInPaddedRect(x: number, y: number, rect: HudRectLike, pad = HUD_HIT_PAD): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  return x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad;
}

export interface GameplayHudActions {
  getPetName(): string;
  getStats(): PetStatsView;
  getScale(): number;
  getOpacity(): number;
  getBehaviorMode(): BehaviorMode;
  getPhysicsMode(): PhysicsMode;
  getEffectsEnabled(): boolean;
  getEdgeSnapEnabled(): boolean;
  getSensingEnabled(): boolean;
  getDnd(): boolean;
  getVolume?(): number;
  getVoiceLang?(): VoiceLangMode;
  getAlwaysOnTop(): boolean;
  getHoverPanelEnabled?(): boolean;
  getLaserActive(): boolean;
  getYarnActive(): boolean;
  onRename?(nextName: string): void;
  onFeed(kind: SnackKind): void;
  onToggleLaser(): void;
  onToggleYarn(): void;
  onPlayShow(show: MiniShowKind): void;
  onTriggerPose(poseId: string): void;
  onSelectBehaviorMode(mode: BehaviorMode): void;
  onSelectPhysicsMode(mode: PhysicsMode): void;
  onSelectScale(scale: number): void;
  onSelectOpacity(opacity: number): void;
  onToggleEffects(): void;
  onToggleEdgeSnap(): void;
  onToggleSensing(): void;
  onToggleDnd(): void;
  onSelectVolume?(volume: number): void;
  onSelectVoiceLang?(lang: VoiceLangMode): void;
  onTestAudio?(): void;
  onToggleAlwaysOnTop(): void;
  onToggleHoverPanel?(): void;
  onResetPosition(): void;
  onHidePet?(): void;
  onQuitApp?(): void;
  onRequestFocus?(): void;
  onOpenChange?(open: boolean): void;
  onInteractionChange?(interacting: boolean): void;
  isPointOnPet?(clientX: number, clientY: number): boolean;
  now?(): number;
}

const SHOW_ITEMS: Array<{ id: MiniShowKind; label: string }> = [
  { id: 'zoomies', label: '猫猫跑酷' },
  { id: 'stretch_yawn', label: '伸大懒腰' },
  { id: 'tail_chase', label: '转圈追尾' },
  { id: 'hum_dance', label: '哼歌跳舞' },
  { id: 'hide_and_seek', label: '贴边躲猫猫' },
];

const DIRECT_POSES: Array<{ id: string; label: string }> = [
  { id: 'pet_happy', label: '眯眼撒娇' },
  { id: 'pounce', label: '潜行猛扑' },
  { id: 'angry', label: '炸毛抗议' },
  { id: 'dizzy', label: '头晕转圈' },
  { id: 'doze', label: '趴地打盹' },
  { id: 'idle_sit', label: '恢复待机' },
];

interface StatBarRefs {
  moodFill: HTMLElement;
  moodVal: HTMLElement;
  energyFill: HTMLElement;
  energyVal: HTMLElement;
  fullnessFill: HTMLElement;
  fullnessVal: HTMLElement;
  affinityFill: HTMLElement;
  affinityVal: HTMLElement;
  rankEl: HTMLElement | null;
}

/**
 * Persistent Right-Click Gameplay HUD Card (v2.1):
 * - Opens/toggles directly on pet right-click and stays pinned until explicitly dismissed
 *   (close button `×`, second right-click on pet, `Esc`, outside click, or tray action).
 * - Consolidates inline IME-safe pet renaming, 3 quick actions (Feed / Center / Quit),
 *   live 4-stat progress bars (in-place updates never interrupt typing or slider drags),
 *   and all 3 feature tabs (`互动表演`, `行动空间`, `外观偏好`).
 * - Strictly clamped inside the visible viewport safe area on open, tab change, and resize.
 */
export class GameplayHudCard {
  private readonly el: HTMLDivElement;
  private isOpen = false;
  private activeTab: HudTab = 'play';
  private renaming = false;
  private composing = false;
  private compositionEndedAt = 0;
  private pointerDownInHud = false;
  private secondaryClickGuardUntil = 0;
  private outsideGuardUntil = 0;
  private placedLeft = HUD_SAFE_MARGIN;
  private placedTop = HUD_SAFE_MARGIN;
  private statRefs: StatBarRefs | null = null;
  private bodyEl: HTMLDivElement | null = null;

  private readonly onHudPointerDown: () => void;
  private readonly onHudWheel: (e: Event) => void;
  private readonly onDocPointerDown: (e: PointerEvent) => void;
  private readonly onDocPointerUp: () => void;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onResize: () => void;

  constructor(
    container: HTMLElement,
    private readonly actions: GameplayHudActions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'gp-hud';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Gemini 星夜控制面板');
    this.el.hidden = true;
    container.appendChild(this.el);

    this.onHudPointerDown = () => {
      if (!this.isOpen) return;
      this.pointerDownInHud = true;
      this.actions.onInteractionChange?.(true);
    };

    this.onHudWheel = (e) => {
      // Keep wheel scrolling strictly inside the HUD scrollport without leaking to canvas/window
      e.stopPropagation();
    };

    this.onDocPointerDown = (e) => {
      if (!this.isOpen) return;
      if (this.el.contains(e.target as Node)) return;

      const now = this.now();
      // Guard against instant same-click-cycle dismissal right after opening HUD
      if (now < this.outsideGuardUntil) {
        return;
      }
      const isSecondaryClick = e.button === 2 || (e.button === 0 && Boolean(e.ctrlKey));
      if (isSecondaryClick && now < this.secondaryClickGuardUntil) {
        return;
      }

      // Clicking on the pet itself never prematurely closes the HUD:
      // - Right-click on pet will be cleanly toggled by the single HUD toggle coordinator
      // - Left-click on pet lets the user pet/drag without accidentally closing the panel
      if (this.actions.isPointOnPet?.(e.clientX, e.clientY)) {
        return;
      }

      // Clicking outside both HUD and pet closes the HUD
      this.close();
    };

    this.onDocPointerUp = () => {
      if (!this.pointerDownInHud) return;
      this.pointerDownInHud = false;
      this.actions.onInteractionChange?.(this.isInteracting);
    };

    this.onKeyDown = (e) => {
      if (!this.isOpen || e.key !== 'Escape') return;
      // Never dismiss during IME composition
      if (this.composing || e.isComposing || e.keyCode === 229) return;
      if (this.renaming) {
        e.preventDefault();
        this.cancelRename();
        return;
      }
      e.preventDefault();
      this.close();
    };

    this.onResize = () => {
      if (this.isOpen) {
        this.clampCurrentPosition();
      }
    };

    this.el.addEventListener('pointerdown', this.onHudPointerDown);
    this.el.addEventListener('wheel', this.onHudWheel, { passive: true });
    this.el.addEventListener('contextmenu', (e) => {
      // Allow native context menu inside text input; block stray canvas menu inside HUD
      if (!(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
      }
    });
    window.addEventListener('pointerdown', this.onDocPointerDown);
    window.addEventListener('pointerup', this.onDocPointerUp);
    window.addEventListener('pointercancel', this.onDocPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onResize);
  }

  get openState(): boolean {
    return this.isOpen;
  }

  get isRenaming(): boolean {
    return this.renaming;
  }

  /** True while user is holding a pointer inside the HUD (e.g. dragging slider) or renaming. */
  get isInteracting(): boolean {
    return this.isOpen && (this.pointerDownInHud || this.renaming);
  }

  getBoundingRect(): HudRectLike | null {
    if (!this.isOpen || this.el.hidden) return null;
    return this.el.getBoundingClientRect();
  }

  containsPoint(clientX: number, clientY: number, pad = HUD_HIT_PAD): boolean {
    const rect = this.getBoundingRect();
    if (!rect) return false;
    return isPointInPaddedRect(clientX, clientY, rect, pad);
  }

  private now(): number {
    return this.actions.now ? this.actions.now() : Date.now();
  }

  open(bounds: PetBounds, tab?: HudTab, opts?: HudOpenOptions): void {
    if (tab) this.activeTab = tab;
    const now = this.now();
    this.secondaryClickGuardUntil = now + HUD_OPEN_GUARD_MS;
    this.outsideGuardUntil =
      opts?.outsideGuardMs && opts.outsideGuardMs > 0 ? now + opts.outsideGuardMs : 0;
    this.renaming = false;
    this.composing = false;
    this.pointerDownInHud = false;
    this.isOpen = true;
    this.syncMaxHeight();
    this.render();
    this.el.hidden = false;
    this.el.dataset.open = 'false';
    this.placeBesidePet(bounds);
    this.actions.onOpenChange?.(true);
    this.actions.onRequestFocus?.();
    requestAnimationFrame(() => {
      if (this.isOpen) {
        this.el.dataset.open = 'true';
        this.clampCurrentPosition();
        this.syncSegmentPills();
      }
    });
  }

  toggle(bounds: PetBounds, opts?: HudOpenOptions): boolean {
    if (this.isOpen) {
      this.close();
      return false;
    }
    this.open(bounds, undefined, opts);
    return true;
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.renaming = false;
    this.composing = false;
    this.pointerDownInHud = false;
    this.secondaryClickGuardUntil = 0;
    this.outsideGuardUntil = 0;
    this.statRefs = null;
    this.bodyEl = null;
    this.el.dataset.open = 'false';
    this.el.hidden = true;
    this.actions.onInteractionChange?.(false);
    this.actions.onOpenChange?.(false);
  }

  updateBounds(bounds: PetBounds, reposition = false): void {
    if (this.isOpen && reposition) {
      this.placeBesidePet(bounds);
    }
  }

  /** Lightweight in-place stat bar update; never destroys inputs, sliders, or scroll state. */
  refreshStats(): void {
    if (!this.isOpen || !this.statRefs) return;
    const st = this.actions.getStats();
    const affPct = Math.min(100, Math.round((st.affinity / Math.max(1, st.nextLevelAt)) * 100));

    this.statRefs.moodFill.style.transform = `scaleX(${Math.max(0.03, st.mood / 100)})`;
    this.statRefs.moodVal.textContent = `${st.mood}`;
    this.statRefs.energyFill.style.transform = `scaleX(${Math.max(0.03, st.energy / 100)})`;
    this.statRefs.energyVal.textContent = `${st.energy}`;
    this.statRefs.fullnessFill.style.transform = `scaleX(${Math.max(0.03, st.fullness / 100)})`;
    this.statRefs.fullnessVal.textContent = `${st.fullness}`;
    this.statRefs.affinityFill.style.transform = `scaleX(${Math.max(0.03, affPct / 100)})`;
    this.statRefs.affinityVal.textContent = `${st.affinity}/${st.nextLevelAt}`;
    if (this.statRefs.rankEl) {
      this.statRefs.rankEl.textContent = `Lv.${st.affinityLevel} ${affinityRankTitle(st.affinityLevel)}`;
    }
  }

  refresh(): void {
    if (!this.isOpen) return;
    if (this.renaming || this.pointerDownInHud) {
      this.refreshStats();
      return;
    }
    const prevScroll = this.bodyEl?.scrollTop ?? 0;
    this.syncMaxHeight();
    this.render();
    if (this.bodyEl) {
      this.bodyEl.scrollTop = prevScroll;
    }
    this.clampCurrentPosition();
    requestAnimationFrame(() => this.syncSegmentPills());
  }

  destroy(): void {
    this.el.removeEventListener('pointerdown', this.onHudPointerDown);
    this.el.removeEventListener('wheel', this.onHudWheel);
    window.removeEventListener('pointerdown', this.onDocPointerDown);
    window.removeEventListener('pointerup', this.onDocPointerUp);
    window.removeEventListener('pointercancel', this.onDocPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onResize);
    this.el.remove();
  }

  private getViewport(): { width: number; height: number } {
    return {
      width: typeof window !== 'undefined' ? window.innerWidth : 1280,
      height: typeof window !== 'undefined' ? window.innerHeight : 800,
    };
  }

  private syncMaxHeight(): number {
    const maxH = computeHudMaxHeight(this.getViewport().height, HUD_SAFE_MARGIN);
    this.el.style.maxHeight = `${maxH}px`;
    return maxH;
  }

  private getCardLayoutSize(): { width: number; height: number } {
    const maxH = this.syncMaxHeight();
    // Use unscaled layout box (`offsetWidth`/`offsetHeight`) capped by viewport max-height
    return {
      width: this.el.offsetWidth || 292,
      height: Math.min(this.el.offsetHeight || 420, maxH),
    };
  }

  private placeBesidePet(b: PetBounds): void {
    const placed = computeHudPlacement(b, this.getCardLayoutSize(), this.getViewport(), HUD_SAFE_MARGIN, HUD_PET_GAP);
    this.placedLeft = placed.left;
    this.placedTop = placed.top;
    this.el.dataset.side = placed.side;
    this.el.style.left = `${placed.left}px`;
    this.el.style.top = `${placed.top}px`;
  }

  private clampCurrentPosition(): void {
    const clamped = clampHudPosition(
      { left: this.placedLeft, top: this.placedTop },
      this.getCardLayoutSize(),
      this.getViewport(),
      HUD_SAFE_MARGIN,
    );
    this.placedLeft = clamped.left;
    this.placedTop = clamped.top;
    this.el.style.left = `${clamped.left}px`;
    this.el.style.top = `${clamped.top}px`;
  }

  private startRename(): void {
    if (!this.actions.onRename) return;
    this.renaming = true;
    this.composing = false;
    this.actions.onInteractionChange?.(true);
    this.actions.onRequestFocus?.();
    this.render();
    this.clampCurrentPosition();
  }

  private cancelRename(): void {
    this.renaming = false;
    this.composing = false;
    this.actions.onInteractionChange?.(this.isInteracting);
    this.render();
    this.clampCurrentPosition();
    requestAnimationFrame(() => this.syncSegmentPills());
  }

  /** Sliding-pill active indicator geometry. */
  private syncSegmentPills(): void {
    const groups = this.el.querySelectorAll<HTMLElement>('.gp-seg-group');
    for (const group of groups) {
      const active = group.querySelector<HTMLElement>('[data-active="true"]');
      const gBox = group.getBoundingClientRect();
      if (!active || gBox.width === 0) {
        group.removeAttribute('data-pill');
        continue;
      }
      const aBox = active.getBoundingClientRect();
      group.style.setProperty('--seg-x', `${Math.round((aBox.left - gBox.left - group.clientLeft) * 10) / 10}px`);
      group.style.setProperty('--seg-y', `${Math.round((aBox.top - gBox.top - group.clientTop) * 10) / 10}px`);
      group.style.setProperty('--seg-w', `${Math.round(aBox.width * 10) / 10}px`);
      group.style.setProperty('--seg-h', `${Math.round(aBox.height * 10) / 10}px`);
      group.setAttribute('data-pill', 'true');
    }
  }

  private buildSegmentGroup<T extends string>(
    options: Array<{ value: T; label: string }>,
    current: T,
    onSelect: (val: T) => void,
  ): HTMLDivElement {
    const group = document.createElement('div');
    group.className = 'gp-seg-group';
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gp-seg-btn';
      btn.textContent = opt.label;
      if (opt.value === current) {
        btn.dataset.active = 'true';
        btn.setAttribute('aria-pressed', 'true');
      } else {
        btn.setAttribute('aria-pressed', 'false');
      }
      btn.addEventListener('click', () => {
        onSelect(opt.value);
        this.render();
        this.clampCurrentPosition();
        requestAnimationFrame(() => this.syncSegmentPills());
      });
      group.appendChild(btn);
    }
    return group;
  }

  private render(): void {
    this.el.innerHTML = '';
    const st = this.actions.getStats();
    const petName = this.actions.getPetName();

    // 1. Header: Inline IME-safe rename OR Name + Pencil + Affinity Rank + Close `×`
    const head = document.createElement('div');
    head.className = 'gp-hud-head';
    let rankEl: HTMLElement | null = null;

    if (this.renaming && this.actions.onRename) {
      const renameRow = document.createElement('div');
      renameRow.className = 'gp-rename-row gp-hud-rename-row';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'gp-input';
      input.value = petName;
      input.maxLength = 20;
      input.placeholder = '给小猫起个名字';
      input.setAttribute('aria-label', '宠物名称');

      const commit = () => {
        const clean = input.value.trim().slice(0, 20);
        this.renaming = false;
        this.composing = false;
        if (clean && clean !== petName) {
          this.actions.onRename?.(clean);
        }
        this.actions.onInteractionChange?.(this.isInteracting);
        this.render();
        this.clampCurrentPosition();
        requestAnimationFrame(() => this.syncSegmentPills());
      };

      input.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.actions.onRequestFocus?.();
      });
      input.addEventListener('focus', () => {
        this.actions.onRequestFocus?.();
      });
      input.addEventListener('compositionstart', () => {
        this.composing = true;
      });
      input.addEventListener('compositionend', () => {
        this.composing = false;
        this.compositionEndedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      });
      input.addEventListener('keydown', (e) => {
        if (this.composing || e.isComposing || e.keyCode === 229) {
          e.stopPropagation();
          return;
        }
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        // macOS WKWebView guard: Enter fired right after compositionend confirms IME candidate
        if (e.key === 'Enter' && now - this.compositionEndedAt < 60) {
          e.stopPropagation();
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.cancelRename();
        }
      });

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'gp-btn-primary gp-btn-xs gp-rename-confirm';
      okBtn.title = '保存名称 (Enter)';
      okBtn.setAttribute('aria-label', '保存名称');
      okBtn.innerHTML = `${UI_ICONS.check}<span>确定</span>`;
      okBtn.addEventListener('click', commit);

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'gp-icon-btn';
      cancelBtn.title = '取消重命名 (Esc)';
      cancelBtn.setAttribute('aria-label', '取消重命名');
      cancelBtn.innerHTML = UI_ICONS.close;
      cancelBtn.addEventListener('click', () => this.cancelRename());

      renameRow.append(input, okBtn, cancelBtn);
      head.appendChild(renameRow);

      requestAnimationFrame(() => {
        this.actions.onRequestFocus?.();
        input.focus();
        input.select();
      });
    } else {
      const titleWrap = document.createElement('div');
      titleWrap.className = 'gp-hud-title-wrap';

      const nameRow = document.createElement('div');
      nameRow.className = 'gp-hud-name-row';

      const title = document.createElement('strong');
      title.className = 'gp-hud-title';
      title.textContent = petName;
      title.title = petName;
      if (this.actions.onRename) {
        title.addEventListener('dblclick', () => this.startRename());
      }
      nameRow.appendChild(title);

      if (this.actions.onRename) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'gp-icon-btn gp-icon-btn-sm';
        editBtn.title = '重命名小猫';
        editBtn.setAttribute('aria-label', '重命名小猫');
        editBtn.innerHTML = UI_ICONS.edit;
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.startRename();
        });
        nameRow.appendChild(editBtn);
      }

      const rank = document.createElement('span');
      rank.className = 'gp-hud-rank';
      rank.textContent = `Lv.${st.affinityLevel} ${affinityRankTitle(st.affinityLevel)}`;
      rankEl = rank;
      titleWrap.append(nameRow, rank);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'gp-icon-btn gp-hud-close';
      closeBtn.title = '关闭面板 (Esc)';
      closeBtn.setAttribute('aria-label', '关闭面板');
      closeBtn.innerHTML = UI_ICONS.close;
      closeBtn.addEventListener('click', () => this.close());
      head.append(titleWrap, closeBtn);
    }
    this.el.appendChild(head);

    // 2. 4-Stat Progress Bars (cached refs for smooth in-place refreshStats)
    const bars = document.createElement('div');
    bars.className = 'gp-hud-bars';
    const affPct = Math.min(100, Math.round((st.affinity / Math.max(1, st.nextLevelAt)) * 100));
    const createBarRow = (label: string, value: string, pct: number, tone: string) => {
      const row = document.createElement('div');
      row.className = 'gp-bar-row';
      const lbl = document.createElement('span');
      lbl.className = 'gp-bar-label';
      lbl.textContent = label;
      const track = document.createElement('span');
      track.className = 'gp-bar-track';
      const fill = document.createElement('span');
      fill.className = 'gp-bar-fill';
      fill.dataset.tone = tone;
      fill.style.transform = `scaleX(${Math.max(0.03, pct / 100)})`;
      track.appendChild(fill);
      const val = document.createElement('span');
      val.className = 'gp-bar-val';
      val.textContent = value;
      row.append(lbl, track, val);
      bars.appendChild(row);
      return { fill, val };
    };

    const moodRow = createBarRow('心情', `${st.mood}`, st.mood, 'mood');
    const energyRow = createBarRow('精力', `${st.energy}`, st.energy, 'energy');
    const fullnessRow = createBarRow('饱食', `${st.fullness}`, st.fullness, 'fullness');
    const affinityRow = createBarRow('亲密', `${st.affinity}/${st.nextLevelAt}`, affPct, 'affinity');
    this.statRefs = {
      moodFill: moodRow.fill,
      moodVal: moodRow.val,
      energyFill: energyRow.fill,
      energyVal: energyRow.val,
      fullnessFill: fullnessRow.fill,
      fullnessVal: fullnessRow.val,
      affinityFill: affinityRow.fill,
      affinityVal: affinityRow.val,
      rankEl,
    };
    this.el.appendChild(bars);

    // 3. Quick Action Bar (always visible: Feed, Center Reset, Quit)
    const quick = document.createElement('div');
    quick.className = 'gp-hud-quick';

    const makeQuickBtn = (
      label: string,
      icon: string,
      variant: 'primary' | 'subtle' | 'danger',
      title: string,
      onClick: () => void,
    ) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        variant === 'primary'
          ? 'gp-btn-primary gp-quick-btn'
          : variant === 'danger'
            ? 'gp-btn-subtle gp-quick-btn gp-btn-danger'
            : 'gp-btn-subtle gp-quick-btn';
      btn.title = title;
      btn.innerHTML = `${icon}<span>${label}</span>`;
      btn.addEventListener('click', onClick);
      return btn;
    };

    quick.append(
      makeQuickBtn('投喂', UI_ICONS.fish, 'primary', '一键抛赛博小鱼干', () => {
        this.actions.onFeed('fish');
        this.refreshStats();
      }),
      makeQuickBtn('居中', UI_ICONS.center, 'subtle', '重置小猫到屏幕中央', () => {
        this.actions.onResetPosition();
      }),
    );

    if (this.actions.onQuitApp) {
      quick.append(
        makeQuickBtn('退出', UI_ICONS.power, 'danger', '退出 Gemini Pet', () => {
          this.actions.onQuitApp?.();
        }),
      );
    }
    this.el.appendChild(quick);

    // 4. Top-level 3-Tab Switcher
    const tabGroup = this.buildSegmentGroup<HudTab>(
      [
        { value: 'play', label: '互动表演' },
        { value: 'move', label: '行动空间' },
        { value: 'style', label: '外观偏好' },
      ],
      this.activeTab,
      (next) => {
        this.activeTab = next;
      },
    );
    tabGroup.classList.add('gp-seg-full');
    this.el.appendChild(tabGroup);

    // 5. Tab Body (dedicated scrollable region so header/stats/tabs stay pinned and bottom buttons never clip)
    const body = document.createElement('div');
    body.className = 'gp-hud-body';
    this.bodyEl = body;
    if (this.activeTab === 'play') {
      this.renderPlayTab(body);
    } else if (this.activeTab === 'move') {
      this.renderMoveTab(body);
    } else {
      this.renderStyleTab(body);
    }
    this.el.appendChild(body);
  }

  private renderPlayTab(body: HTMLElement): void {
    body.appendChild(this.makeSubhead('投喂与逗猫玩具'));

    const toyGrid = document.createElement('div');
    toyGrid.className = 'gp-grid-2';
    toyGrid.append(
      this.makeActionChip('抛小鱼干', UI_ICONS.fish, false, () => {
        this.actions.onFeed('fish');
        this.refreshStats();
      }),
      this.makeActionChip('星光曲奇', UI_ICONS.cookie, false, () => {
        this.actions.onFeed('cookie');
        this.refreshStats();
      }),
      this.makeActionChip(
        this.actions.getLaserActive() ? '收激光笔' : '全屏激光笔',
        UI_ICONS.laser,
        this.actions.getLaserActive(),
        () => {
          this.actions.onToggleLaser();
          this.render();
          this.clampCurrentPosition();
          requestAnimationFrame(() => this.syncSegmentPills());
        },
      ),
      this.makeActionChip(
        this.actions.getYarnActive() ? '收毛线球' : '全屏毛线球',
        UI_ICONS.yarn,
        this.actions.getYarnActive(),
        () => {
          this.actions.onToggleYarn();
          this.render();
          this.clampCurrentPosition();
          requestAnimationFrame(() => this.syncSegmentPills());
        },
      ),
    );
    body.appendChild(toyGrid);

    body.appendChild(this.makeSubhead('自主小剧场'));
    const showGrid = document.createElement('div');
    showGrid.className = 'gp-grid-2';
    for (const s of SHOW_ITEMS) {
      showGrid.appendChild(
        this.makeActionChip(s.label, '', false, () => {
          this.actions.onPlayShow(s.id);
        }),
      );
    }
    showGrid.appendChild(
      this.makeActionChip('小跑奔跑', '', false, () => {
        this.actions.onTriggerPose('walk');
      }),
    );
    body.appendChild(showGrid);

    body.appendChild(this.makeSubhead('序列动作点播'));
    const poseGrid = document.createElement('div');
    poseGrid.className = 'gp-grid-3';
    for (const p of DIRECT_POSES) {
      poseGrid.appendChild(
        this.makeActionChip(p.label, '', false, () => {
          this.actions.onTriggerPose(p.id);
        }),
      );
    }
    body.appendChild(poseGrid);
  }

  private renderMoveTab(body: HTMLElement): void {
    body.appendChild(this.makeSubhead('移动空间（默认全屏自由停靠）'));
    const physSeg = this.buildSegmentGroup<PhysicsMode>(
      [
        { value: 'free', label: '全屏自由停靠' },
        { value: 'gravity', label: '底部重力模式' },
      ],
      this.actions.getPhysicsMode(),
      (mode) => this.actions.onSelectPhysicsMode(mode),
    );
    physSeg.classList.add('gp-seg-full');
    body.appendChild(physSeg);

    body.appendChild(this.makeSubhead('自主行为模式'));
    const modeSeg = this.buildSegmentGroup<BehaviorMode>(
      [
        { value: 'roam', label: '自由漫步' },
        { value: 'follow', label: '跟随指针' },
        { value: 'quiet', label: '安静陪读' },
      ],
      this.actions.getBehaviorMode(),
      (mode) => this.actions.onSelectBehaviorMode(mode),
    );
    modeSeg.classList.add('gp-seg-full');
    body.appendChild(modeSeg);

    body.appendChild(this.makeSubhead('交互与陪伴感知'));
    body.append(
      this.makeToggleRow('四边屏幕吸附探头', this.actions.getEdgeSnapEnabled(), () => {
        this.actions.onToggleEdgeSnap();
        this.render();
        this.clampCurrentPosition();
        requestAnimationFrame(() => this.syncSegmentPills());
      }),
      this.makeToggleRow('作息与键鼠陪伴感知', this.actions.getSensingEnabled(), () => {
        this.actions.onToggleSensing();
        this.render();
        this.clampCurrentPosition();
        requestAnimationFrame(() => this.syncSegmentPills());
      }),
      this.makeToggleRow('静音 / 勿扰模式', this.actions.getDnd(), () => {
        this.actions.onToggleDnd();
        this.render();
        this.clampCurrentPosition();
        requestAnimationFrame(() => this.syncSegmentPills());
      }),
    );

    if (this.actions.getVolume && this.actions.onSelectVolume) {
      const volPct = Math.round(this.actions.getVolume() * 100);
      body.appendChild(
        this.makeRangeRow(
          this.actions.getDnd() ? '动画音效音量（已静音）' : '动画音效音量',
          0,
          100,
          5,
          volPct,
          '%',
          (val) => {
            this.actions.onSelectVolume?.(val / 100);
          },
          this.actions.onTestAudio
            ? { label: '试听', onClick: () => this.actions.onTestAudio?.() }
            : undefined,
        ),
      );
    }
  }

  private renderStyleTab(body: HTMLElement): void {
    const scalePct = Math.round(this.actions.getScale() * 100);
    body.appendChild(
      this.makeRangeRow('小猫显示尺寸', 60, 180, 5, scalePct, '%', (val) => {
        this.actions.onSelectScale(val / 100);
      }),
    );

    const opacityPct = Math.max(35, Math.min(100, Math.round(this.actions.getOpacity() * 100)));
    body.appendChild(
      this.makeRangeRow('窗口透明度', 35, 100, 5, opacityPct, '%', (val) => {
        this.actions.onSelectOpacity(Math.max(0.35, Math.min(1, val / 100)));
      }),
    );

    if (this.actions.getVoiceLang && this.actions.onSelectVoiceLang) {
      body.appendChild(this.makeSubhead('语音语言'));
      const voiceSeg = this.buildSegmentGroup<VoiceLangMode>(
        [
          { value: 'random', label: '三语随机' },
          { value: 'zh', label: '中文' },
          { value: 'ja', label: '日语' },
          { value: 'en', label: '英语' },
        ],
        this.actions.getVoiceLang(),
        (lang) => this.actions.onSelectVoiceLang?.(lang),
      );
      voiceSeg.classList.add('gp-seg-full', 'gp-seg-compact');
      body.appendChild(voiceSeg);
    }

    body.appendChild(this.makeSubhead('视觉与窗口控制'));
    body.append(
      this.makeToggleRow('星光与气泡特效', this.actions.getEffectsEnabled(), () => {
        this.actions.onToggleEffects();
        this.render();
        this.clampCurrentPosition();
        requestAnimationFrame(() => this.syncSegmentPills());
      }),
      this.makeToggleRow('窗口始终置顶', this.actions.getAlwaysOnTop(), () => {
        this.actions.onToggleAlwaysOnTop();
        this.render();
        this.clampCurrentPosition();
        requestAnimationFrame(() => this.syncSegmentPills());
      }),
    );

    if (this.actions.getHoverPanelEnabled && this.actions.onToggleHoverPanel) {
      body.appendChild(
        this.makeToggleRow('悬停快捷浮卡（默认关）', this.actions.getHoverPanelEnabled(), () => {
          this.actions.onToggleHoverPanel?.();
          this.render();
          this.clampCurrentPosition();
          requestAnimationFrame(() => this.syncSegmentPills());
        }),
      );
    }

    if (this.actions.onHidePet) {
      const hideBtn = document.createElement('button');
      hideBtn.type = 'button';
      hideBtn.className = 'gp-btn-subtle gp-btn-full';
      hideBtn.innerHTML = `${UI_ICONS.hide}<span>暂时隐藏桌宠（顶部托盘找回）</span>`;
      hideBtn.addEventListener('click', () => {
        this.close();
        this.actions.onHidePet?.();
      });
      body.appendChild(hideBtn);
    }
  }

  private makeSubhead(text: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'gp-hud-subhead';
    el.textContent = text;
    return el;
  }

  private makeActionChip(label: string, icon: string, active: boolean, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gp-chip-btn';
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.innerHTML = icon ? `${icon}<span>${label}</span>` : `<span>${label}</span>`;
    btn.addEventListener('click', onClick);
    return btn;
  }

  private makeToggleRow(label: string, checked: boolean, onToggle: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gp-toggle-row';
    btn.setAttribute('aria-pressed', checked ? 'true' : 'false');
    btn.innerHTML = `
      <span>${label}</span>
      <span class="gp-switch" data-checked="${checked ? 'true' : 'false'}"><span class="gp-switch-thumb"></span></span>
    `;
    btn.addEventListener('click', onToggle);
    return btn;
  }

  private makeRangeRow(
    label: string,
    min: number,
    max: number,
    step: number,
    value: number,
    unit: string,
    onInput: (val: number) => void,
    actionBtn?: { label: string; onClick: () => void },
  ): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'gp-range-row';
    const head = document.createElement('div');
    head.className = 'gp-range-head';
    const labelEl = document.createElement('span');
    labelEl.textContent = label;
    const valEl = document.createElement('span');
    valEl.className = 'gp-range-val';
    valEl.textContent = `${value}${unit}`;
    if (actionBtn) {
      const right = document.createElement('span');
      right.className = 'gp-range-actions';
      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'gp-range-test-btn';
      testBtn.textContent = actionBtn.label;
      testBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        actionBtn.onClick();
      });
      right.append(testBtn, valEl);
      head.append(labelEl, right);
    } else {
      head.append(labelEl, valEl);
    }

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'gp-range-slider';
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(step);
    slider.value = String(value);
    const setFill = (v: number) => {
      const pct = ((v - min) / Math.max(1, max - min)) * 100;
      slider.style.setProperty('--range-fill', `${pct}%`);
    };
    setFill(value);
    slider.addEventListener('input', () => {
      const num = Number(slider.value);
      valEl.textContent = `${num}${unit}`;
      setFill(num);
      onInput(num);
    });

    wrap.append(head, slider);
    return wrap;
  }
}
