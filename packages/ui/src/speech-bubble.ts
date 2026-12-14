import type { PetBubbleEvent, Vec2 } from '@gemini-pet/core';

/**
 * Upgraded Speech & Whisper Bubble (ported from dsh-pet `pet.module.css` `.bubbleWhisper`):
 * - Uses `「」` whisper framing for dreamy cat remarks
 * - Auto-flips below pet when anchored near the top edge (e.g. top-edge peek)
 */
export class SpeechBubble {
  private readonly el: HTMLDivElement;
  private readonly img: HTMLImageElement;
  private readonly textEl: HTMLSpanElement;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    container: HTMLElement,
    private readonly expressionUrls: Map<string, string>,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'gp-bubble';
    this.el.setAttribute('role', 'status');
    this.el.setAttribute('aria-live', 'polite');

    this.img = document.createElement('img');
    this.img.className = 'gp-bubble-badge';
    this.img.alt = '';
    this.img.hidden = true;

    this.textEl = document.createElement('span');
    this.textEl.className = 'gp-bubble-text';

    this.el.append(this.img, this.textEl);
    container.appendChild(this.el);
  }

  show(bubble: PetBubbleEvent, anchor: Vec2): void {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }

    const exprUrl = bubble.expression ? this.expressionUrls.get(bubble.expression) : undefined;
    if (exprUrl) {
      this.img.src = exprUrl;
      this.img.hidden = false;
    } else {
      this.img.hidden = true;
    }

    this.textEl.textContent = bubble.text;
    this.el.dataset.whisper = bubble.expression === 'calm' || bubble.expression === 'curious' ? 'true' : 'false';

    const showBelow = anchor.y < 54;
    this.el.dataset.below = showBelow ? 'true' : 'false';

    const clampedX = Math.max(136, Math.min(window.innerWidth - 136, anchor.x));
    const clampedY = showBelow
      ? Math.min(window.innerHeight - 54, Math.max(24, anchor.y))
      : Math.max(54, Math.min(window.innerHeight - 24, anchor.y));

    this.el.style.left = `${Math.round(clampedX)}px`;
    this.el.style.top = `${Math.round(clampedY)}px`;
    this.el.dataset.visible = 'true';

    this.hideTimer = setTimeout(() => {
      this.hide();
    }, bubble.durationMs ?? 2400);
  }

  hide(): void {
    this.el.dataset.visible = 'false';
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  destroy(): void {
    this.hide();
    this.el.remove();
  }
}
