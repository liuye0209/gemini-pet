import '@gemini-pet/ui/tokens.css';

import {
  GeminiPetEngine,
  PET_HIT_PAD,
  loadPetPack,
  type HitRect,
  type HitRegionsPayload,
  type HostBridge,
  type InputActivitySample,
} from '@gemini-pet/core';
import {
  GameplayHudCard,
  HUD_HIT_PAD,
  HUD_OPEN_GUARD_MS,
  HUD_TOGGLE_DEBOUNCE_MS,
  HoverQuickPanel,
  SpeechBubble,
  createHudToggleController,
  isPointInPaddedRect,
} from '@gemini-pet/ui';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

interface LocalCursorPayload {
  localX: number;
  localY: number;
}

interface PetToggleHudPayload {
  localX: number;
  localY: number;
  trigger: string;
}

/** Must match `PET_RIGHT_CLICK_PAD` in `input_hook.rs`. */
const NATIVE_PET_RIGHT_CLICK_PAD = 12;

function collectExactOverlayRects(root: HTMLElement): HitRect[] {
  const rects: HitRect[] = [];
  const overlays = root.querySelectorAll<HTMLElement>('.gp-hud, .gp-hover-panel, .gp-menu');
  for (const el of overlays) {
    if (el.hidden) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    rects.push({
      x: r.left,
      y: r.top,
      width: r.width,
      height: r.height,
    });
  }
  return rects;
}

function collectVisibleOverlayRects(root: HTMLElement): HitRect[] {
  const rects: HitRect[] = [];
  const overlays = root.querySelectorAll<HTMLElement>('.gp-hud, .gp-hover-panel, .gp-menu');
  for (const el of overlays) {
    if (el.hidden) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const pad = el.classList.contains('gp-hud')
      ? HUD_HIT_PAD
      : el.classList.contains('gp-hover-panel')
        ? 14
        : 8;
    rects.push({
      x: r.left - pad,
      y: r.top - pad,
      width: r.width + pad * 2,
      height: r.height + pad * 2,
    });
  }
  return rects;
}

function isPointInsideVisibleOverlay(root: HTMLElement, x: number, y: number): boolean {
  const overlays = root.querySelectorAll<HTMLElement>('.gp-hud, .gp-hover-panel, .gp-menu');
  for (const el of overlays) {
    if (el.hidden) continue;
    const r = el.getBoundingClientRect();
    const pad = el.classList.contains('gp-hud')
      ? HUD_HIT_PAD
      : el.classList.contains('gp-hover-panel')
        ? 14
        : 8;
    if (isPointInPaddedRect(x, y, r, pad)) {
      return true;
    }
  }
  return false;
}

async function bootstrapDesktop(): Promise<void> {
  const root = document.getElementById('pet-root') as HTMLElement;
  const canvas = document.getElementById('pet-canvas') as HTMLCanvasElement;
  const appWindow = getCurrentWindow();

  const pack = await loadPetPack('/packs/gemini-cat');
  const bubble = new SpeechBubble(root, pack.expressionUrls);

  const hostBridge: HostBridge = {
    async setIgnoreCursorEvents(ignore: boolean) {
      await invoke('set_click_through', { ignore });
    },
    async updateHitRegions(payload: HitRegionsPayload) {
      await invoke('update_hit_regions', {
        rects: payload.rects,
        interactionLocked: payload.interactionLocked,
        petRect: payload.petRect ?? null,
        overlayRects: payload.overlayRects ?? [],
        hudOpen: payload.hudOpen ?? false,
      });
    },
    async setAlwaysOnTop(enabled: boolean) {
      await invoke('set_always_on_top', { enabled });
    },
    async focusWindow() {
      await invoke('focus_window');
    },
    getViewportSize() {
      return { width: window.innerWidth, height: window.innerHeight };
    },
  };

  let engine: GeminiPetEngine;
  let hud: GameplayHudCard;
  let hoverPanel: HoverQuickPanel | null = null;
  let lastCursor = { x: -9999, y: -9999 };
  let lastHitRegionsSig = '';
  let lastExactHitRegionsSig = '';
  let hitSettleTimer: number | null = null;

  const ensureHoverPanel = (): HoverQuickPanel => {
    if (hoverPanel) return hoverPanel;
    hoverPanel = new HoverQuickPanel(root, {
      getPetName: () => engine.currentConfig.petName,
      getStats: () => engine.stats.view,
      onFeed: () => engine.feed('fish'),
      onOpenHud: () => {
        hud.open(engine.getPetBounds(), undefined, { outsideGuardMs: HUD_OPEN_GUARD_MS });
        syncUiState();
      },
      onOpenMenu: () => {
        hud.open(engine.getPetBounds(), undefined, { outsideGuardMs: HUD_OPEN_GUARD_MS });
        syncUiState();
      },
      onRename: (next) => {
        engine.setPetName(next);
        hud.refresh();
      },
      onInteractiveChange: () => syncHitTestAt(lastCursor.x, lastCursor.y),
    });
    return hoverPanel;
  };

  const pushNativeHitRegions = (force = false) => {
    const canvasRect = canvas.getBoundingClientRect();
    const ox = canvasRect.left;
    const oy = canvasRect.top;
    const interactiveRects = engine.getInteractiveRects().map((r) => ({
      x: r.x + ox,
      y: r.y + oy,
      width: r.width,
      height: r.height,
    }));
    const petRect = interactiveRects[0];
    const overlayHitRects = collectVisibleOverlayRects(root);
    const overlayExactRects = collectExactOverlayRects(root);
    const rects: HitRect[] = [...interactiveRects, ...overlayHitRects];
    const interactionLocked = engine.isInteractionLocked || hud.isInteracting;
    const hudOpen = hud.openState;

    const exactSig = `${interactionLocked ? 1 : 0}|${hudOpen ? 1 : 0}|${rects
      .map((r) => `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`)
      .join(';')}`;
    // Quantize to 4px grid during smooth motion, then flush exact coordinates on settle
    const sig = `${interactionLocked ? 1 : 0}|${hudOpen ? 1 : 0}|${rects
      .map(
        (r) =>
          `${Math.round(r.x / 4)},${Math.round(r.y / 4)},${Math.round(r.width / 4)},${Math.round(r.height / 4)}`,
      )
      .join(';')}`;

    if (!force && sig === lastHitRegionsSig) {
      if (exactSig !== lastExactHitRegionsSig && hitSettleTimer === null) {
        hitSettleTimer = window.setTimeout(() => {
          hitSettleTimer = null;
          pushNativeHitRegions(true);
        }, 80);
      }
      return;
    }

    if (hitSettleTimer !== null) {
      window.clearTimeout(hitSettleTimer);
      hitSettleTimer = null;
    }
    lastHitRegionsSig = sig;
    lastExactHitRegionsSig = exactSig;
    void hostBridge.updateHitRegions?.({
      rects,
      interactionLocked,
      petRect,
      overlayRects: overlayExactRects,
      hudOpen,
    });
  };

  const syncHitTestAt = (x: number, y: number) => {
    lastCursor = { x, y };
    const overUi = isPointInsideVisibleOverlay(root, x, y);
    engine.setUiInteractiveZone(overUi || hud.isInteracting);
    engine.evaluateGlobalCursorHit(x, y);
  };

  const syncUiState = () => {
    const hoverActive = engine.currentConfig.hoverPanelEnabled && !hud.openState;
    if (hoverActive) {
      ensureHoverPanel().setSuppressed(false);
    } else if (hoverPanel) {
      hoverPanel.hideNow();
      hoverPanel.setSuppressed(true);
    }
    pushNativeHitRegions(true);
    syncHitTestAt(lastCursor.x, lastCursor.y);
  };

  hud = new GameplayHudCard(root, {
    getPetName: () => engine.currentConfig.petName,
    getStats: () => engine.stats.view,
    getScale: () => engine.currentConfig.scale,
    getOpacity: () => engine.currentConfig.opacity,
    getBehaviorMode: () => engine.currentConfig.behaviorMode,
    getPhysicsMode: () => engine.currentConfig.physicsMode,
    getEffectsEnabled: () => engine.currentConfig.effectsEnabled,
    getEdgeSnapEnabled: () => engine.currentConfig.edgeSnapEnabled,
    getSensingEnabled: () => engine.currentConfig.sensingEnabled,
    getDnd: () => engine.currentConfig.dnd,
    getVolume: () => engine.currentConfig.volume,
    getVoiceLang: () => engine.currentConfig.voiceLang,
    getAlwaysOnTop: () => engine.currentConfig.alwaysOnTop,
    getHoverPanelEnabled: () => engine.currentConfig.hoverPanelEnabled,
    getLaserActive: () => engine.toys.laser.active,
    getYarnActive: () => engine.toys.yarn.active,
    onRename: (next) => {
      engine.setPetName(next);
      if (hoverPanel && engine.currentConfig.hoverPanelEnabled) {
        hoverPanel.refreshStats();
      }
    },
    onFeed: (kind) => engine.feed(kind),
    onToggleLaser: () => {
      engine.toggleLaser();
    },
    onToggleYarn: () => {
      engine.toggleYarnBall();
    },
    onPlayShow: (show) => engine.playShow(show),
    onTriggerPose: (poseId) => {
      if (poseId === 'peek_edge') engine.enterEdgePeek();
      else if (poseId === 'walk') engine.triggerPose('walk', 'roam');
      else if (poseId === 'doze') engine.triggerPose('doze', 'doze');
      else if (poseId === 'angry') engine.triggerPose('angry', 'tsundere_puff', 2200);
      else if (poseId === 'dizzy') engine.triggerPose('dizzy', 'dizzy', 2500);
      else if (poseId === 'pounce') engine.triggerPose('pounce', 'cursor_pounce', 2200);
      else if (poseId === 'pet_happy') engine.triggerPose('pet_happy', 'cuddle_lean', 2600);
      else engine.triggerPose(poseId, 'idle_sit');
    },
    onSelectBehaviorMode: (mode) => engine.setBehaviorMode(mode),
    onSelectPhysicsMode: (mode) => engine.setPhysicsMode(mode),
    onSelectScale: (scale) => {
      engine.setScale(scale);
      pushNativeHitRegions(true);
      syncHitTestAt(lastCursor.x, lastCursor.y);
    },
    onSelectOpacity: (opacity) => engine.setOpacity(opacity),
    onToggleEffects: () => engine.setEffectsEnabled(!engine.currentConfig.effectsEnabled),
    onToggleEdgeSnap: () => engine.setEdgeSnapEnabled(!engine.currentConfig.edgeSnapEnabled),
    onToggleSensing: () => engine.setSensingEnabled(!engine.currentConfig.sensingEnabled),
    onToggleDnd: () => {
      engine.unlockAudio();
      engine.setDnd(!engine.currentConfig.dnd);
    },
    onSelectVolume: (volume) => {
      engine.unlockAudio();
      engine.setVolume(volume);
    },
    onSelectVoiceLang: (lang) => {
      engine.unlockAudio();
      engine.setVoiceLang(lang);
    },
    onTestAudio: () => {
      void engine.testAudio().then(() => hud.refresh());
    },
    onToggleAlwaysOnTop: () => engine.setAlwaysOnTop(!engine.currentConfig.alwaysOnTop),
    onToggleHoverPanel: () => {
      engine.setHoverPanelEnabled(!engine.currentConfig.hoverPanelEnabled);
      syncUiState();
    },
    onResetPosition: () => {
      engine.resetPosition('center');
      hud.updateBounds(engine.getPetBounds(), true);
      pushNativeHitRegions(true);
      syncHitTestAt(lastCursor.x, lastCursor.y);
    },
    onHidePet: () => {
      hoverPanel?.hideNow();
      hud.close();
      engine.pause();
      void appWindow.hide();
    },
    onQuitApp: () => {
      void invoke('quit_app');
    },
    onRequestFocus: () => {
      void invoke('focus_window');
    },
    onOpenChange: (open) => {
      engine.setHudOpen(open);
      syncUiState();
      if (open) {
        requestAnimationFrame(() => pushNativeHitRegions(true));
      }
    },
    onInteractionChange: () => {
      pushNativeHitRegions(true);
      syncHitTestAt(lastCursor.x, lastCursor.y);
    },
    isPointOnPet: (x, y) => engine.hitTestPoint(x, y, PET_HIT_PAD + NATIVE_PET_RIGHT_CLICK_PAD),
  });

  // Single debounced toggle entry point shared by native Rust `pet-toggle-hud` and fallback DOM pointerdown
  const hudToggle = createHudToggleController({
    debounceMs: HUD_TOGGLE_DEBOUNCE_MS,
    outsideGuardMs: HUD_OPEN_GUARD_MS,
    onBeforeToggle: () => {
      engine.abortActiveGestures();
      hoverPanel?.hideNow();
    },
    onToggle: (outsideGuardMs) => hud.toggle(engine.getPetBounds(), { outsideGuardMs }),
    onAfterToggle: () => {
      syncUiState();
    },
  });

  engine = new GeminiPetEngine({
    canvas,
    pack,
    host: hostBridge,
    onBubble: (b) => bubble.show(b, engine.getAnchorForBubble()),
    onContextMenu: () => {
      hudToggle.toggle('pointer');
    },
    onHoverChange: (hovering, bounds) => {
      if (!engine.currentConfig.hoverPanelEnabled || hud.openState) {
        hoverPanel?.hideNow();
        return;
      }
      ensureHoverPanel().setPetHovered(hovering, bounds);
      syncHitTestAt(lastCursor.x, lastCursor.y);
    },
    onPositionChange: (bounds) => {
      if (hoverPanel && engine.currentConfig.hoverPanelEnabled && !hud.openState) {
        hoverPanel.updateBounds(bounds);
      }
      // Do not slide an open HUD around under the cursor while user is interacting
      hud.updateBounds(bounds, false);
      pushNativeHitRegions(false);
    },
    onInteractionLockChange: () => {
      pushNativeHitRegions(true);
    },
    onStatsChange: () => {
      if (hoverPanel && engine.currentConfig.hoverPanelEnabled) {
        hoverPanel.refreshStats();
      }
      hud.refreshStats();
    },
  });

  if (engine.currentConfig.hoverPanelEnabled) {
    ensureHoverPanel().setSuppressed(false);
  }
  engine.start();
  pushNativeHitRegions(true);

  // Unlock WKWebView Web Audio on the very first user gesture anywhere in the window
  const unlockOnGesture = () => engine.unlockAudio();
  window.addEventListener('pointerdown', unlockOnGesture, { capture: true });
  window.addEventListener('keydown', unlockOnGesture, { capture: true });
  window.addEventListener('contextmenu', (e) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  });
  window.addEventListener('resize', () => {
    requestAnimationFrame(() => pushNativeHitRegions(true));
  });

  // Keep hit-testing synchronized on in-window pointer activity as well as global tracker ticks
  window.addEventListener('pointermove', (e) => {
    lastCursor = { x: e.clientX, y: e.clientY };
    if (hud.openState || hoverPanel?.isVisible) {
      const overUi = isPointInsideVisibleOverlay(root, e.clientX, e.clientY);
      engine.setUiInteractiveZone(overUi || hud.isInteracting);
    }
  });
  window.addEventListener('pointerup', (e) => {
    lastCursor = { x: e.clientX, y: e.clientY };
    pushNativeHitRegions(true);
    if (hud.openState) {
      syncHitTestAt(e.clientX, e.clientY);
    }
  });

  await listen<LocalCursorPayload>('local-cursor-move', (event) => {
    const { localX, localY } = event.payload;
    syncHitTestAt(localX, localY);
  });

  await listen<PetToggleHudPayload>('pet-toggle-hud', () => {
    engine.unlockAudio();
    hudToggle.toggle('native');
  });

  await listen<InputActivitySample>('system-input-activity', (event) => {
    engine.updateInputActivity(event.payload);
  });

  const showPetWindow = async () => {
    await appWindow.show();
    engine.resume();
  };
  const restorePetOverlay = async () => {
    await invoke('restore_overlay');
    engine.resume();
  };

  await listen<string>('tray-action', async (event) => {
    switch (event.payload) {
      case 'toggle': {
        const visible = await appWindow.isVisible();
        if (visible) {
          hud.close();
          hoverPanel?.hideNow();
          engine.pause();
          await appWindow.hide();
        } else {
          await restorePetOverlay();
        }
        break;
      }
      case 'open_hud': {
        const visible = await appWindow.isVisible();
        if (!visible) {
          await restorePetOverlay();
        } else {
          engine.resume();
        }
        if (visible && hud.openState) {
          hud.close();
        } else {
          hud.open(engine.getPetBounds(), undefined, { outsideGuardMs: HUD_OPEN_GUARD_MS });
        }
        hudToggle.reset();
        syncUiState();
        break;
      }
      case 'feed_fish':
        await showPetWindow();
        engine.feed('fish');
        break;
      case 'feed_cookie':
        await showPetWindow();
        engine.feed('cookie');
        break;
      case 'toggle_laser':
        await showPetWindow();
        engine.toggleLaser();
        hud.refresh();
        break;
      case 'toggle_yarn':
        await showPetWindow();
        engine.toggleYarnBall();
        hud.refresh();
        break;
      case 'show_zoomies':
        await showPetWindow();
        engine.playShow('zoomies');
        break;
      case 'show_stretch':
        await showPetWindow();
        engine.playShow('stretch_yawn');
        break;
      case 'show_tail_chase':
        await showPetWindow();
        engine.playShow('tail_chase');
        break;
      case 'show_hum_dance':
        await showPetWindow();
        engine.playShow('hum_dance');
        break;
      case 'pose_peek':
        await showPetWindow();
        engine.playShow('hide_and_seek');
        break;
      case 'pose_idle':
        await showPetWindow();
        engine.triggerPose('idle_sit', 'idle_sit');
        break;
      case 'pose_doze':
        await showPetWindow();
        engine.triggerPose('doze', 'doze');
        break;
      case 'toggle_physics':
        engine.setPhysicsMode(engine.currentConfig.physicsMode === 'free' ? 'gravity' : 'free');
        hud.refresh();
        break;
      case 'toggle_dnd':
        engine.setDnd(!engine.currentConfig.dnd);
        hud.refresh();
        break;
      case 'toggle_top':
        engine.setAlwaysOnTop(!engine.currentConfig.alwaysOnTop);
        hud.refresh();
        break;
      case 'reset':
        await restorePetOverlay();
        engine.resetPosition('center');
        hud.updateBounds(engine.getPetBounds(), true);
        syncUiState();
        break;
    }
  });
}

bootstrapDesktop().catch((err) => {
  console.error('[gemini-pet/desktop] bootstrap failed:', err);
});
