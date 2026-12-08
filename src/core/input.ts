// src/core/input.ts
import type { Vec2 } from '../physics/collision';

export type AimMode = 'DIRECT' | 'TETHER';

export interface PointerSnapshot {
  isDown: boolean;
  mode: AimMode;
  anchorPos: Vec2;
  currentPos: Vec2;
  rawTetherDir: Vec2 | null;
  tetherDistance: number;
}

export interface InputCallbacks {
  onPointerDown: (snap: PointerSnapshot) => void;
  onPointerMove: (snap: PointerSnapshot) => void;
  onPointerUp: (snap: PointerSnapshot) => void;
  onAimCancel: () => void;
  onModeToggle: (newMode: AimMode) => void;
  onResetKey: () => void;
}

export class PointerInputController {
  private activePointerId: number | null = null;
  private isDown = false;
  private mode: AimMode = 'DIRECT';
  private modeManuallySet = false;

  private anchorPos: Vec2 = { x: 450, y: 450 };
  private currentPos: Vec2 = { x: 450, y: 450 };
  private rawTetherDir: Vec2 | null = null;
  private tetherDistance = 0;

  private readonly canvas: HTMLCanvasElement;
  private readonly logicalSize: number;
  private readonly deadzonePx: number;
  private readonly callbacks: InputCallbacks;

  constructor(
    canvas: HTMLCanvasElement,
    logicalSize: number,
    deadzonePx: number,
    callbacks: InputCallbacks
  ) {
    this.canvas = canvas;
    this.logicalSize = logicalSize;
    this.deadzonePx = deadzonePx;
    this.callbacks = callbacks;
    this.bindEvents();
  }

  public getSnapshot(): PointerSnapshot {
    return {
      isDown: this.isDown,
      mode: this.mode,
      anchorPos: { ...this.anchorPos },
      currentPos: { ...this.currentPos },
      rawTetherDir: this.rawTetherDir ? { ...this.rawTetherDir } : null,
      tetherDistance: this.tetherDistance,
    };
  }

  private toLogical(clientX: number, clientY: number): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * this.logicalSize,
      y: ((clientY - rect.top) / rect.height) * this.logicalSize,
    };
  }

  private updateTetherVector(): void {
    const dx = this.currentPos.x - this.anchorPos.x;
    const dy = this.currentPos.y - this.anchorPos.y;
    const dist = Math.hypot(dx, dy);
    this.tetherDistance = dist;

    if (dist < this.deadzonePx) {
      this.rawTetherDir = null;
    } else {
      this.rawTetherDir = { x: dx / dist, y: dy / dist };
    }
  }

  private bindEvents(): void {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 2 && this.activePointerId !== null) {
        this.cancelAim();
        return;
      }
      if (e.button !== 0 || this.activePointerId !== null) return;

      // Auto-select Tether for touchscreens and Direct for mouse unless user locked a mode
      if (!this.modeManuallySet) {
        const autoMode: AimMode = e.pointerType === 'touch' ? 'TETHER' : 'DIRECT';
        if (autoMode !== this.mode) {
          this.mode = autoMode;
          this.callbacks.onModeToggle(this.mode);
        }
      }

      const pos = this.toLogical(e.clientX, e.clientY);
      this.activePointerId = e.pointerId;
      this.isDown = true;
      this.anchorPos = pos;
      this.currentPos = pos;
      this.rawTetherDir = null;
      this.tetherDistance = 0;

      this.canvas.setPointerCapture(e.pointerId);
      this.callbacks.onPointerDown(this.getSnapshot());
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const pos = this.toLogical(e.clientX, e.clientY);
      this.currentPos = pos;

      if (e.pointerId !== this.activePointerId) return;
      this.updateTetherVector();
      this.callbacks.onPointerMove(this.getSnapshot());
    });

    const finishPointer = (e: PointerEvent, cancelled: boolean) => {
      if (e.pointerId !== this.activePointerId) return;

      this.currentPos = this.toLogical(e.clientX, e.clientY);
      this.updateTetherVector();

      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }

      const snap = this.getSnapshot();
      this.activePointerId = null;
      this.isDown = false;
      this.rawTetherDir = null;
      this.tetherDistance = 0;

      if (cancelled) {
        this.callbacks.onAimCancel();
      } else {
        this.callbacks.onPointerUp(snap);
      }
    };

    this.canvas.addEventListener('pointerup', (e) => finishPointer(e, false));
    this.canvas.addEventListener('pointercancel', (e) => finishPointer(e, true));

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.activePointerId !== null) {
        this.cancelAim();
      } else if (e.key === 'm' || e.key === 'M') {
        this.modeManuallySet = true;
        this.mode = this.mode === 'DIRECT' ? 'TETHER' : 'DIRECT';
        this.callbacks.onModeToggle(this.mode);
      } else if (e.key === 'r' || e.key === 'R') {
        this.callbacks.onResetKey();
      }
    });
  }

  public forceClear(): void {
    if (
      this.activePointerId !== null &&
      this.canvas.hasPointerCapture(this.activePointerId)
    ) {
      this.canvas.releasePointerCapture(this.activePointerId);
    }
    this.activePointerId = null;
    this.isDown = false;
    this.rawTetherDir = null;
    this.tetherDistance = 0;
  }

  private cancelAim(): void {
    this.forceClear();
    this.callbacks.onAimCancel();
  }
}