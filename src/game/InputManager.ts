export interface InputSnapshot {
  moveX: number; // -1 (left) to +1 (right)
  moveY: number; // -1 (reverse/back) to +1 (throttle/forward)
  lookX: number; // -1 to +1 (camera yaw rate)
  lookY: number; // -1 to +1 (camera pitch rate)
  brake: boolean;
}

export interface InputActionCallbacks {
  onPrimaryAction?: () => void;
  onEnterExitTruck?: () => void;
  onTogglePhone?: () => void;
}

/**
 * Unified touch-first + desktop-fallback input manager.
 * Combines dual virtual thumbsticks with WASD/Arrow keys without per-frame allocations.
 */
export class InputManager {
  private readonly keys = new Set<string>();
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchLookX = 0;
  private touchLookY = 0;
  private touchBrake = false;
  private enabled = false;
  private callbacks: InputActionCallbacks;

  private readonly snapshot: InputSnapshot = {
    moveX: 0,
    moveY: 0,
    lookX: 0,
    lookY: 0,
    brake: false,
  };

  constructor(callbacks: InputActionCallbacks = {}) {
    this.callbacks = callbacks;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.reset();
    }
  }

  public setTouchMove(x: number, y: number): void {
    this.touchMoveX = x;
    this.touchMoveY = y;
  }

  public setTouchLook(x: number, y: number): void {
    this.touchLookX = x;
    this.touchLookY = y;
  }

  public setTouchBrake(active: boolean): void {
    this.touchBrake = active;
  }

  public reset(): void {
    this.keys.clear();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchLookX = 0;
    this.touchLookY = 0;
    this.touchBrake = false;
  }

  public sample(): InputSnapshot {
    if (!this.enabled) {
      this.snapshot.moveX = 0;
      this.snapshot.moveY = 0;
      this.snapshot.lookX = 0;
      this.snapshot.lookY = 0;
      this.snapshot.brake = false;
      return this.snapshot;
    }

    let keyX = 0;
    let keyY = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) keyX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) keyX += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) keyY += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) keyY -= 1;

    const combinedX = Math.abs(this.touchMoveX) > 0.01 ? this.touchMoveX : keyX;
    const combinedY = Math.abs(this.touchMoveY) > 0.01 ? this.touchMoveY : keyY;

    this.snapshot.moveX = Math.max(-1, Math.min(1, combinedX));
    this.snapshot.moveY = Math.max(-1, Math.min(1, combinedY));
    this.snapshot.lookX = Math.max(-1, Math.min(1, this.touchLookX));
    this.snapshot.lookY = Math.max(-1, Math.min(1, this.touchLookY));
    this.snapshot.brake = this.touchBrake || this.keys.has('Space');
    return this.snapshot;
  }

  private readonly handleKeyDown = (e: KeyboardEvent) => {
    if (!this.enabled) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Space'
    ) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (e.code === 'KeyE') {
        this.callbacks.onPrimaryAction?.();
      } else if (e.code === 'KeyF') {
        this.callbacks.onEnterExitTruck?.();
      } else if (e.code === 'KeyP') {
        this.callbacks.onTogglePhone?.();
      }
    }

    this.keys.add(e.code);
  };

  private readonly handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly handleBlur = () => {
    this.reset();
  };

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }
}
