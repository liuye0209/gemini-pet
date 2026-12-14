import { describe, expect, it, vi } from 'vitest';
import {
  HUD_HIT_PAD,
  HUD_OPEN_GUARD_MS,
  HUD_SAFE_MARGIN,
  HUD_TOGGLE_DEBOUNCE_MS,
  clampHudPosition,
  computeHudMaxHeight,
  computeHudPlacement,
  createHudToggleController,
  isPointInPaddedRect,
} from '../src/gameplay-hud.js';

describe('GameplayHudCard v2.1 safe-area clamping & click-through padding', () => {
  const card = { width: 292, height: 420 };
  const vp = { width: 1440, height: 900 };

  it('places HUD cleanly inside viewport safe area from all 4 extreme screen corners', () => {
    const corners = [
      { name: 'top-left', pet: { x: 0, y: 0, width: 148, height: 148 } },
      { name: 'top-right', pet: { x: 1292, y: 0, width: 148, height: 148 } },
      { name: 'bottom-left (Dock)', pet: { x: 0, y: 752, width: 148, height: 148 } },
      { name: 'bottom-right (Dock)', pet: { x: 1292, y: 752, width: 148, height: 148 } },
      { name: 'off-screen negative edge peek', pet: { x: -12, y: -10, width: 148, height: 148 } },
    ];

    for (const c of corners) {
      const placed = computeHudPlacement(c.pet, card, vp, HUD_SAFE_MARGIN);
      expect(placed.left, `${c.name} left`).toBeGreaterThanOrEqual(HUD_SAFE_MARGIN);
      expect(placed.left + card.width, `${c.name} right`).toBeLessThanOrEqual(vp.width - HUD_SAFE_MARGIN);
      expect(placed.top, `${c.name} top`).toBeGreaterThanOrEqual(HUD_SAFE_MARGIN);
      expect(placed.top + card.height, `${c.name} bottom`).toBeLessThanOrEqual(vp.height - HUD_SAFE_MARGIN);
    }

    // Pet on far left prefers right side; pet on far right flips to left side
    expect(computeHudPlacement({ x: 20, y: 300, width: 148, height: 148 }, card, vp).side).toBe('right');
    expect(computeHudPlacement({ x: 1260, y: 300, width: 148, height: 148 }, card, vp).side).toBe('left');
  });

  it('clamps tab-height expansion cleanly inside viewport without horizontal jumps', () => {
    const clamped = clampHudPosition({ left: 820, top: 610 }, { width: 292, height: 460 }, vp, HUD_SAFE_MARGIN);
    expect(clamped.left).toBe(820);
    expect(clamped.top).toBe(vp.height - 460 - HUD_SAFE_MARGIN);
  });

  it('enforces exact 12px click-through whitelist safety margin around visible HUD DOM rect', () => {
    const rect = { left: 400, top: 200, right: 692, bottom: 620, width: 292, height: 420 };
    expect(HUD_HIT_PAD).toBe(12);

    // Inside box & right on 12px expanded safety boundary
    expect(isPointInPaddedRect(500, 400, rect, HUD_HIT_PAD)).toBe(true);
    expect(isPointInPaddedRect(388, 200, rect, HUD_HIT_PAD)).toBe(true);
    expect(isPointInPaddedRect(704, 632, rect, HUD_HIT_PAD)).toBe(true);

    // Outside 12px safety margin -> allows click-through to underlying windows
    expect(isPointInPaddedRect(387, 200, rect, HUD_HIT_PAD)).toBe(false);
    expect(isPointInPaddedRect(705, 400, rect, HUD_HIT_PAD)).toBe(false);
    expect(isPointInPaddedRect(500, 187, rect, HUD_HIT_PAD)).toBe(false);

    // Hidden / zero-size rect never blocks clicks
    expect(isPointInPaddedRect(400, 200, { left: 400, top: 200, right: 400, bottom: 200, width: 0, height: 0 })).toBe(
      false,
    );
  });

  it('caps HUD max-height to viewport safe bounds so short screens scroll inside .gp-hud-body without bottom clipping', () => {
    expect(computeHudMaxHeight(900, HUD_SAFE_MARGIN)).toBe(872);
    expect(computeHudMaxHeight(520, HUD_SAFE_MARGIN)).toBe(492);
    expect(computeHudMaxHeight(200, HUD_SAFE_MARGIN)).toBe(240);

    const shortVp = { width: 1280, height: 520 };
    const cappedCard = { width: 292, height: computeHudMaxHeight(shortVp.height, HUD_SAFE_MARGIN) };
    const placed = computeHudPlacement({ x: 400, y: 400, width: 148, height: 148 }, cappedCard, shortVp);
    expect(placed.top).toBe(HUD_SAFE_MARGIN);
    expect(placed.top + cappedCard.height).toBeLessThanOrEqual(shortVp.height - HUD_SAFE_MARGIN);
  });
});

describe('GameplayHudCard v2.1 persistent right-click toggle & IME state lifecycle', () => {
  it('stays open on actions, closes on second right-click or Escape, and respects IME composition', async () => {
    // Minimal DOM/EventTarget harness for Node Vitest environment
    type Listener = (ev: Record<string, unknown>) => void;
    const winListeners = new Map<string, Set<Listener>>();

    class MiniElement {
      tagName: string;
      className = '';
      hidden = false;
      textContent = '';
      value = '';
      type = '';
      title = '';
      placeholder = '';
      maxLength = 0;
      min = '';
      max = '';
      step = '';
      scrollTop = 0;
      offsetWidth = 292;
      offsetHeight = 420;
      clientLeft = 0;
      clientTop = 0;
      dataset: Record<string, string> = {};
      style: { left?: string; top?: string; transform?: string; setProperty: (k: string, v: string) => void; [k: string]: unknown } = {
        setProperty(k: string, v: string) {
          this[k] = v;
        },
      };
      attributes = new Map<string, string>();
      children: MiniElement[] = [];
      parent: MiniElement | null = null;
      listeners = new Map<string, Set<Listener>>();
      private _innerHTML = '';
      classList = {
        add: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          this.className = Array.from(set).join(' ');
        },
        contains: (name: string) => this.className.split(/\s+/).includes(name),
      };

      constructor(tag: string) {
        this.tagName = tag.toUpperCase();
      }
      get innerHTML(): string {
        return this._innerHTML;
      }
      set innerHTML(v: string) {
        this._innerHTML = v;
        if (v === '') this.children = [];
      }
      setAttribute(k: string, v: string): void {
        this.attributes.set(k, v);
      }
      removeAttribute(k: string): void {
        this.attributes.delete(k);
      }
      appendChild(child: MiniElement): MiniElement {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: MiniElement[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (this.parent) {
          this.parent.children = this.parent.children.filter((c) => c !== this);
        }
      }
      contains(target: unknown): boolean {
        if (target === this) return true;
        return this.children.some((c) => c.contains(target));
      }
      addEventListener(type: string, fn: Listener): void {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(fn);
      }
      removeEventListener(type: string, fn: Listener): void {
        this.listeners.get(type)?.delete(fn);
      }
      dispatch(type: string, ev: Record<string, unknown> = {}): void {
        const event = {
          target: this,
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
          ...ev,
        };
        for (const fn of this.listeners.get(type) ?? []) fn(event);
      }
      querySelectorAll(selector: string): MiniElement[] {
        const cls = selector.startsWith('.') ? selector.slice(1) : null;
        const out: MiniElement[] = [];
        const walk = (n: MiniElement) => {
          for (const c of n.children) {
            if (cls && c.className.split(/\s+/).includes(cls)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      }
      querySelector(selector: string): MiniElement | null {
        return this.querySelectorAll(selector)[0] ?? null;
      }
      getBoundingClientRect() {
        const left = Number.parseFloat(this.style.left || '0') || 0;
        const top = Number.parseFloat(this.style.top || '0') || 0;
        return {
          left,
          top,
          right: left + this.offsetWidth,
          bottom: top + this.offsetHeight,
          width: this.offsetWidth,
          height: this.offsetHeight,
        };
      }
      focus(): void {}
      select(): void {}
    }

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevRaf = globalThis.requestAnimationFrame;

    const dispatchWin = (type: string, ev: Record<string, unknown>) => {
      const event = { preventDefault: vi.fn(), stopPropagation: vi.fn(), ...ev };
      for (const fn of winListeners.get(type) ?? []) fn(event);
    };

    (globalThis as Record<string, unknown>).document = {
      createElement: (tag: string) => new MiniElement(tag),
    };
    (globalThis as Record<string, unknown>).window = {
      innerWidth: 1440,
      innerHeight: 900,
      addEventListener: (type: string, fn: Listener) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: Listener) => {
        winListeners.get(type)?.delete(fn);
      },
    };
    (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    };

    try {
      const { GameplayHudCard } = await import('../src/gameplay-hud.js');
      const container = new MiniElement('div');
      let petName = 'Gemini';
      const openChanges: boolean[] = [];
      const onFeed = vi.fn();
      const onRequestFocus = vi.fn();
      const onSelectVolume = vi.fn();
      const onSelectVoiceLang = vi.fn();
      const onTestAudio = vi.fn();
      let voiceLang: 'random' | 'zh' | 'ja' | 'en' = 'random';
      const onRename = vi.fn((next: string) => {
        petName = next;
      });
      const petBounds = { x: 600, y: 360, width: 148, height: 148 };

      const hud = new GameplayHudCard(container as unknown as HTMLElement, {
        getPetName: () => petName,
        getStats: () => ({
          mood: 80,
          energy: 85,
          fullness: 75,
          affinity: 40,
          updatedAt: Date.now(),
          affinityLevel: 1,
          nextLevelAt: 60,
        }),
        getScale: () => 1,
        getOpacity: () => 1,
        getBehaviorMode: () => 'roam',
        getPhysicsMode: () => 'free',
        getEffectsEnabled: () => true,
        getEdgeSnapEnabled: () => true,
        getSensingEnabled: () => true,
        getDnd: () => false,
        getVolume: () => 0.75,
        getVoiceLang: () => voiceLang,
        getAlwaysOnTop: () => true,
        getHoverPanelEnabled: () => false,
        getLaserActive: () => false,
        getYarnActive: () => false,
        onRename,
        onFeed,
        onToggleLaser: vi.fn(),
        onToggleYarn: vi.fn(),
        onPlayShow: vi.fn(),
        onTriggerPose: vi.fn(),
        onSelectBehaviorMode: vi.fn(),
        onSelectPhysicsMode: vi.fn(),
        onSelectScale: vi.fn(),
        onSelectOpacity: vi.fn(),
        onToggleEffects: vi.fn(),
        onToggleEdgeSnap: vi.fn(),
        onToggleSensing: vi.fn(),
        onToggleDnd: vi.fn(),
        onSelectVolume,
        onSelectVoiceLang: (lang) => {
          voiceLang = lang;
          onSelectVoiceLang(lang);
        },
        onTestAudio,
        onToggleAlwaysOnTop: vi.fn(),
        onToggleHoverPanel: vi.fn(),
        onResetPosition: vi.fn(),
        onQuitApp: vi.fn(),
        onRequestFocus,
        onOpenChange: (open) => openChanges.push(open),
        isPointOnPet: (x, y) => x >= 600 && x <= 748 && y >= 360 && y <= 508,
      });

      // 1. Right-click opens HUD and requests window focus
      expect(hud.toggle(petBounds)).toBe(true);
      expect(hud.openState).toBe(true);
      expect(onRequestFocus).toHaveBeenCalled();

      // 2. Clicking quick Feed button keeps HUD persistently open!
      const hudEl = container.children[0]!;
      expect(hudEl.style.maxHeight).toBe(`${900 - HUD_SAFE_MARGIN * 2}px`);
      const bodyBefore = hudEl.querySelector('.gp-hud-body')!;
      expect(bodyBefore).toBeTruthy();

      // Wheel events stop propagation without preventing native scrolling inside .gp-hud-body
      const wheelPrevent = vi.fn();
      const wheelStop = vi.fn();
      hudEl.dispatch('wheel', { preventDefault: wheelPrevent, stopPropagation: wheelStop });
      expect(wheelStop).toHaveBeenCalled();
      expect(wheelPrevent).not.toHaveBeenCalled();

      // Refresh preserves .gp-hud-body scrollTop instead of resetting user scroll position
      bodyBefore.scrollTop = 96;
      hud.refresh();
      expect(hudEl.querySelector('.gp-hud-body')!.scrollTop).toBe(96);

      // Switching to Move tab renders audio volume slider + test button (试听) and no pierce toggle
      const tabBtns = hudEl.querySelectorAll('.gp-seg-btn');
      tabBtns[1]!.dispatch('click');
      const testBtn = hudEl.querySelector('.gp-range-test-btn')!;
      expect(testBtn).toBeTruthy();
      testBtn.dispatch('click');
      expect(onTestAudio).toHaveBeenCalledTimes(1);
      expect(hudEl.querySelectorAll('.gp-toggle-row').some((el) => el.innerHTML.includes('穿透'))).toBe(false);

      // Switching to Style tab enforces >= 30% opacity lower bound and exposes compact 4-way voice language selector
      hudEl.querySelectorAll('.gp-seg-btn')[2]!.dispatch('click');
      const sliders = hudEl.querySelectorAll('.gp-range-slider');
      const opacitySlider = sliders[1]!;
      expect(Number(opacitySlider.min)).toBeGreaterThanOrEqual(30);

      const voiceGroup = hudEl.querySelector('.gp-seg-compact')!;
      expect(voiceGroup).toBeTruthy();
      const voiceBtns = voiceGroup.querySelectorAll('.gp-seg-btn');
      expect(voiceBtns.map((b) => b.textContent)).toEqual(['三语随机', '中文', '日语', '英语']);
      expect(voiceBtns[0]!.dataset.active).toBe('true');
      voiceBtns[2]!.dispatch('click');
      expect(onSelectVoiceLang).toHaveBeenCalledWith('ja');

      // Moving the pet while HUD is open must NOT reposition the HUD card
      const leftBeforeRun = hudEl.style.left;
      const topBeforeRun = hudEl.style.top;
      hud.updateBounds({ x: 120, y: 360, width: 148, height: 148 }, false);
      expect(hudEl.style.left).toBe(leftBeforeRun);
      expect(hudEl.style.top).toBe(topBeforeRun);

      // Switch back to Play tab
      hudEl.querySelectorAll('.gp-seg-btn')[0]!.dispatch('click');

      const quickBtns = hudEl.querySelectorAll('.gp-quick-btn');
      expect(quickBtns.length).toBe(3);
      expect(quickBtns.some((b) => b.innerHTML.includes('穿透'))).toBe(false);
      quickBtns[0]!.dispatch('click');
      expect(onFeed).toHaveBeenCalledWith('fish');
      expect(hud.openState).toBe(true);

      // 3. Right-click pointerdown on pet does NOT prematurely close before contextmenu toggle
      dispatchWin('pointerdown', { button: 2, clientX: 650, clientY: 420, target: container });
      expect(hud.openState).toBe(true);
      // Then contextmenu toggles it closed cleanly
      expect(hud.toggle(petBounds)).toBe(false);
      expect(hud.openState).toBe(false);

      // 4. Re-open -> enter inline rename -> Chinese IME composition Enter/Esc must NOT commit or close!
      hud.open(petBounds);
      const editBtn = hudEl.querySelector('.gp-icon-btn-sm')!;
      editBtn.dispatch('click');
      expect(hud.isRenaming).toBe(true);
      const input = hudEl.querySelector('.gp-input')!;
      input.value = '星喵';
      input.dispatch('compositionstart');
      input.dispatch('keydown', { key: 'Enter', isComposing: true });
      dispatchWin('keydown', { key: 'Escape', isComposing: true });
      expect(hud.isRenaming).toBe(true);
      expect(hud.openState).toBe(true);
      expect(onRename).not.toHaveBeenCalled();

      // Finish composition and press Escape -> exits rename ONLY, HUD stays open
      input.dispatch('compositionend');
      dispatchWin('keydown', { key: 'Escape', isComposing: false });
      expect(hud.isRenaming).toBe(false);
      expect(hud.openState).toBe(true);

      // Second Escape closes HUD
      dispatchWin('keydown', { key: 'Escape', isComposing: false });
      expect(hud.openState).toBe(false);

      // 5. Clicking outside both HUD and pet closes HUD
      hud.open(petBounds);
      dispatchWin('pointerdown', { button: 0, clientX: 20, clientY: 20, target: container });
      expect(hud.openState).toBe(false);
      expect(openChanges).toEqual([true, false, true, false, true, false]);

      hud.destroy();
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
      (globalThis as Record<string, unknown>).window = prevWin;
      (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    }
  });

  it('debounces dual native+pointer right-click triggers and guards against same-cycle instant close', async () => {
    type Listener = (ev: Record<string, unknown>) => void;
    const winListeners = new Map<string, Set<Listener>>();

    class MiniEl {
      tagName: string;
      className = '';
      hidden = false;
      textContent = '';
      value = '';
      type = '';
      title = '';
      placeholder = '';
      maxLength = 0;
      min = '';
      max = '';
      step = '';
      scrollTop = 0;
      offsetWidth = 292;
      offsetHeight = 420;
      dataset: Record<string, string> = {};
      style: { left?: string; top?: string; setProperty: (k: string, v: string) => void; [k: string]: unknown } = {
        setProperty(k: string, v: string) {
          this[k] = v;
        },
      };
      children: MiniEl[] = [];
      listeners = new Map<string, Set<Listener>>();
      innerHTML = '';
      classList = {
        add: (...names: string[]) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          for (const n of names) set.add(n);
          this.className = Array.from(set).join(' ');
        },
        contains: (name: string) => this.className.split(/\s+/).includes(name),
      };
      constructor(tag: string) {
        this.tagName = tag.toUpperCase();
      }
      setAttribute(): void {}
      removeAttribute(): void {}
      appendChild(c: MiniEl): MiniEl {
        this.children.push(c);
        return c;
      }
      append(...nodes: MiniEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {}
      contains(target: unknown): boolean {
        if (target === this) return true;
        return this.children.some((c) => c.contains(target));
      }
      addEventListener(type: string, fn: Listener): void {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(fn);
      }
      removeEventListener(type: string, fn: Listener): void {
        this.listeners.get(type)?.delete(fn);
      }
      querySelectorAll(): MiniEl[] {
        return [];
      }
      querySelector(): MiniEl | null {
        return null;
      }
      getBoundingClientRect() {
        const left = Number.parseFloat(this.style.left || '0') || 0;
        const top = Number.parseFloat(this.style.top || '0') || 0;
        return {
          left,
          top,
          right: left + this.offsetWidth,
          bottom: top + this.offsetHeight,
          width: this.offsetWidth,
          height: this.offsetHeight,
        };
      }
    }

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevRaf = globalThis.requestAnimationFrame;
    const dispatchWin = (type: string, ev: Record<string, unknown>) => {
      const event = { preventDefault: vi.fn(), stopPropagation: vi.fn(), ...ev };
      for (const fn of winListeners.get(type) ?? []) fn(event);
    };

    (globalThis as Record<string, unknown>).document = {
      createElement: (tag: string) => new MiniEl(tag),
    };
    (globalThis as Record<string, unknown>).window = {
      innerWidth: 1440,
      innerHeight: 900,
      addEventListener: (type: string, fn: Listener) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: Listener) => {
        winListeners.get(type)?.delete(fn);
      },
    };
    (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    };

    try {
      const { GameplayHudCard } = await import('../src/gameplay-hud.js');
      let clockMs = 1000;
      const now = () => clockMs;
      const container = new MiniEl('div');
      const petBounds = { x: 600, y: 360, width: 148, height: 148 };
      const onBeforeToggle = vi.fn();

      const hud = new GameplayHudCard(container as unknown as HTMLElement, {
        getPetName: () => 'Gemini',
        getStats: () => ({
          mood: 80,
          energy: 85,
          fullness: 75,
          affinity: 40,
          updatedAt: clockMs,
          affinityLevel: 1,
          nextLevelAt: 60,
        }),
        getScale: () => 1,
        getOpacity: () => 1,
        getBehaviorMode: () => 'roam',
        getPhysicsMode: () => 'free',
        getEffectsEnabled: () => true,
        getEdgeSnapEnabled: () => true,
        getSensingEnabled: () => true,
        getDnd: () => false,
        getVolume: () => 0.75,
        getVoiceLang: () => 'ja',
        getAlwaysOnTop: () => true,
        getHoverPanelEnabled: () => false,
        getLaserActive: () => false,
        getYarnActive: () => false,
        onRename: vi.fn(),
        onFeed: vi.fn(),
        onToggleLaser: vi.fn(),
        onToggleYarn: vi.fn(),
        onPlayShow: vi.fn(),
        onTriggerPose: vi.fn(),
        onSelectBehaviorMode: vi.fn(),
        onSelectPhysicsMode: vi.fn(),
        onSelectScale: vi.fn(),
        onSelectOpacity: vi.fn(),
        onToggleEffects: vi.fn(),
        onToggleEdgeSnap: vi.fn(),
        onToggleSensing: vi.fn(),
        onToggleDnd: vi.fn(),
        onSelectVolume: vi.fn(),
        onSelectVoiceLang: vi.fn(),
        onTestAudio: vi.fn(),
        onToggleAlwaysOnTop: vi.fn(),
        onToggleHoverPanel: vi.fn(),
        onResetPosition: vi.fn(),
        onQuitApp: vi.fn(),
        isPointOnPet: (x, y) => x >= 600 && x <= 748 && y >= 360 && y <= 508,
        now,
      });

      const controller = createHudToggleController({
        debounceMs: HUD_TOGGLE_DEBOUNCE_MS,
        outsideGuardMs: HUD_OPEN_GUARD_MS,
        now,
        onBeforeToggle,
        onToggle: (outsideGuardMs) => hud.toggle(petBounds, { outsideGuardMs }),
      });

      // 1. Native right-click opens HUD; trailing DOM pointerdown 15ms later is debounced (no double-toggle)
      expect(controller.toggle('native')).toBe(true);
      expect(hud.openState).toBe(true);
      clockMs += 15;
      expect(controller.toggle('pointer')).toBeNull();
      expect(hud.openState).toBe(true);
      expect(onBeforeToggle).toHaveBeenCalledTimes(1);

      // 2. Same-cycle outside pointerdown (right-click, Ctrl+click, or stray button=0) within 150ms MUST NOT close HUD
      clockMs += 20; // t = 1035 (< 1150)
      dispatchWin('pointerdown', { button: 2, clientX: 10, clientY: 10, target: container });
      dispatchWin('pointerdown', { button: 0, ctrlKey: true, clientX: 10, clientY: 10, target: container });
      dispatchWin('pointerdown', { button: 0, clientX: 10, clientY: 10, target: container });
      expect(hud.openState).toBe(true);

      // 3. After 250ms debounce, deliberate second right-click closes HUD cleanly (and reverse order pointer->native also dedupes)
      clockMs = 1000 + HUD_TOGGLE_DEBOUNCE_MS + 10;
      expect(controller.toggle('pointer')).toBe(false);
      expect(hud.openState).toBe(false);
      clockMs += 10;
      expect(controller.toggle('native')).toBeNull();
      expect(hud.openState).toBe(false);

      // 4. Re-open after debounce, wait past 150ms guard, then clicking outside closes HUD normally
      clockMs += HUD_TOGGLE_DEBOUNCE_MS + 10;
      expect(controller.toggle('native')).toBe(true);
      expect(hud.openState).toBe(true);
      clockMs += HUD_OPEN_GUARD_MS + 5;
      dispatchWin('pointerdown', { button: 0, clientX: 10, clientY: 10, target: container });
      expect(hud.openState).toBe(false);

      hud.destroy();
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
      (globalThis as Record<string, unknown>).window = prevWin;
      (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    }
  });
});
