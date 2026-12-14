import type { PetBounds, PetStatsView } from '@gemini-pet/core';
import { affinityRankTitle, UI_ICONS } from './icons.js';

export interface HoverQuickPanelActions {
  getPetName(): string;
  getStats(): PetStatsView;
  onFeed(): void;
  onOpenHud(): void;
  onOpenMenu(anchor: { x: number; y: number }): void;
  onRename(nextName: string): void;
  onInteractiveChange?(active: boolean): void;
}

/**
 * Ported & adapted from dsh-pet `PetSprite.tsx` hover panel (`.panel`):
 * - Appears cleanly below Gemini on hover, auto-flips above near bottom edge
 * - Invisible hover bridge + 320ms leave debounce prevents flicker while moving mouse to panel
 * - Inline IME-safe pet renaming, affinity rank badge, 3-metric compact readout, 1-click actions
 */
export class HoverQuickPanel {
  private readonly el: HTMLDivElement;
  private petHovered = false;
  private panelHovered = false;
  private renaming = false;
  private suppressed = false;
  private composing = false;
  private visible = false;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private lastBounds: PetBounds = { x: 400, y: 300, width: 148, height: 148 };

  constructor(
    container: HTMLElement,
    private readonly actions: HoverQuickPanelActions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'gp-hover-panel';
    this.el.setAttribute('role', 'region');
    this.el.setAttribute('aria-label', '快捷状态卡片');
    this.el.hidden = true;
    container.appendChild(this.el);

    this.el.addEventListener('pointerenter', () => {
      this.panelHovered = true;
      this.clearHideTimer();
      this.actions.onInteractiveChange?.(true);
    });
    this.el.addEventListener('pointerleave', () => {
      this.panelHovered = false;
      if (!this.renaming) {
        this.scheduleHide();
      }
    });
  }

  get isVisible(): boolean {
    return this.visible;
  }

  setSuppressed(suppressed: boolean): void {
    this.suppressed = suppressed;
    if (suppressed) {
      this.hideNow();
    }
  }

  setPetHovered(hovering: boolean, bounds: PetBounds): void {
    this.lastBounds = bounds;
    this.petHovered = hovering;
    if (this.suppressed) {
      this.hideNow();
      return;
    }
    if (hovering) {
      this.clearHideTimer();
      if (!this.visible) {
        this.show();
      } else {
        this.reposition(bounds);
      }
    } else if (!this.panelHovered && !this.renaming) {
      this.scheduleHide();
    }
  }

  updateBounds(bounds: PetBounds): void {
    this.lastBounds = bounds;
    if (this.visible) {
      this.reposition(bounds);
    }
  }

  refreshStats(): void {
    if (this.visible && !this.renaming) {
      this.render();
      this.reposition(this.lastBounds);
    }
  }

  hideNow(): void {
    this.clearHideTimer();
    this.petHovered = false;
    this.panelHovered = false;
    this.renaming = false;
    if (!this.visible) return;
    this.visible = false;
    this.el.dataset.open = 'false';
    this.el.hidden = true;
    this.actions.onInteractiveChange?.(false);
  }

  destroy(): void {
    this.clearHideTimer();
    this.el.remove();
  }

  private show(): void {
    this.render();
    this.el.hidden = false;
    this.el.dataset.open = 'false';
    this.visible = true;
    this.reposition(this.lastBounds);
    requestAnimationFrame(() => {
      if (this.visible) this.el.dataset.open = 'true';
    });
  }

  private scheduleHide(): void {
    this.clearHideTimer();
    this.hideTimer = setTimeout(() => {
      if (!this.petHovered && !this.panelHovered && !this.renaming) {
        this.hideNow();
      }
    }, 320);
  }

  private clearHideTimer(): void {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private reposition(b: PetBounds): void {
    const rect = this.el.getBoundingClientRect();
    const panelW = rect.width || 208;
    const panelH = rect.height || 104;
    const availBelow = window.innerHeight - (b.y + b.height);
    const above = availBelow < panelH + 14;
    this.el.dataset.placement = above ? 'above' : 'below';

    const cx = b.x + b.width * 0.5;
    const left = Math.max(10, Math.min(window.innerWidth - panelW - 10, cx - panelW * 0.5));
    const top = above
      ? Math.max(10, b.y - panelH - 10)
      : Math.min(window.innerHeight - panelH - 10, b.y + b.height + 10);

    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
  }

  private render(): void {
    this.el.innerHTML = '';
    const st = this.actions.getStats();
    const petName = this.actions.getPetName();

    if (this.renaming) {
      const row = document.createElement('div');
      row.className = 'gp-rename-row';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'gp-input';
      input.value = petName;
      input.maxLength = 20;
      input.placeholder = '给小猫起个名字';

      const commit = () => {
        const clean = input.value.trim();
        this.renaming = false;
        if (clean) this.actions.onRename(clean);
        this.render();
        this.reposition(this.lastBounds);
      };

      input.addEventListener('compositionstart', () => {
        this.composing = true;
      });
      input.addEventListener('compositionend', () => {
        this.composing = false;
      });
      input.addEventListener('keydown', (e) => {
        if (this.composing || e.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.renaming = false;
          this.render();
        }
      });

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'gp-btn-primary gp-btn-xs';
      okBtn.textContent = '确定';
      okBtn.addEventListener('click', commit);

      row.append(input, okBtn);
      this.el.appendChild(row);
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
      return;
    }

    // Top row: Name + inline rename trigger + Affinity Rank badge
    const head = document.createElement('div');
    head.className = 'gp-hp-head';

    const nameGroup = document.createElement('div');
    nameGroup.className = 'gp-hp-name-wrap';

    const nameEl = document.createElement('span');
    nameEl.className = 'gp-hp-name';
    nameEl.textContent = petName;

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'gp-icon-btn';
    editBtn.title = '重命名小猫';
    editBtn.setAttribute('aria-label', '重命名小猫');
    editBtn.innerHTML = UI_ICONS.edit;
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.clearHideTimer();
      this.renaming = true;
      this.actions.onInteractiveChange?.(true);
      this.render();
      this.reposition(this.lastBounds);
    });

    nameGroup.append(nameEl, editBtn);

    const rankEl = document.createElement('span');
    rankEl.className = 'gp-hp-rank';
    rankEl.textContent = `Lv.${st.affinityLevel} ${affinityRankTitle(st.affinityLevel)}`;

    head.append(nameGroup, rankEl);
    this.el.appendChild(head);

    // Compact live stat readout row (tabular-nums)
    const meta = document.createElement('div');
    meta.className = 'gp-hp-metrics';
    meta.innerHTML = `
      <span class="gp-hp-metric"><em>心情</em><b>${st.mood}</b></span>
      <span class="gp-hp-metric"><em>精力</em><b>${st.energy}</b></span>
      <span class="gp-hp-metric"><em>饱食</em><b>${st.fullness}</b></span>
    `;
    this.el.appendChild(meta);

    // Quick action bar
    const actions = document.createElement('div');
    actions.className = 'gp-hp-actions';

    const mkBtn = (label: string, icon: string, primary: boolean, onClick: () => void) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = primary ? 'gp-btn-primary gp-btn-xs' : 'gp-btn-subtle gp-btn-xs';
      btn.innerHTML = `${icon}<span>${label}</span>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
      return btn;
    };

    actions.append(
      mkBtn('投喂', UI_ICONS.fish, true, () => {
        this.actions.onFeed();
        this.refreshStats();
      }),
      mkBtn('面板', UI_ICONS.panel, false, () => {
        this.hideNow();
        this.actions.onOpenHud();
      }),
      mkBtn('菜单', UI_ICONS.menu, false, () => {
        const b = this.lastBounds;
        this.hideNow();
        this.actions.onOpenMenu({ x: b.x + b.width * 0.5, y: b.y + b.height * 0.5 });
      }),
    );
    this.el.appendChild(actions);
  }
}
