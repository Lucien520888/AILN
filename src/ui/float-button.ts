/** Floating entry button — visible only when the event lock allows it (§8.2). */
import { CSS_PREFIX } from '../core/constants.js';

export class FloatButton {
  private btn: HTMLButtonElement | null = null;
  private onClick: (() => void) | null = null;

  mount(onClick: () => void): void {
    if (this.btn) return;
    this.onClick = onClick;

    const btn = document.createElement('button');
    btn.className = `${CSS_PREFIX}float`;
    btn.title = 'AI 恋爱 NPC';
    btn.setAttribute('aria-label', 'AI 恋爱 NPC');
    btn.textContent = '♡';
    btn.addEventListener('click', () => this.onClick?.());
    document.body.appendChild(btn);
    this.btn = btn;
  }

  setVisible(visible: boolean): void {
    if (!this.btn) return;
    this.btn.style.display = visible ? 'flex' : 'none';
  }

  isVisible(): boolean {
    return !!this.btn && this.btn.style.display !== 'none';
  }

  unmount(): void {
    this.btn?.remove();
    this.btn = null;
  }
}
