// src/render/sprites.ts

export type SpriteKey =
  | 'PLAYER_CYAN'
  | 'PLAYER_AMBER'
  | 'DRIFTER'
  | 'MINI_DRIFTER'
  | 'AEGIS_SHIELDED'
  | 'AEGIS_EXPOSED'
  | 'SNIPER'
  | 'SPLITTER'
  | 'ANCHOR'
  | 'GLOW_CYAN'
  | 'GLOW_AMBER'
  | 'GLOW_CRIMSON'
  | 'GLOW_PURPLE'
  | 'GLOW_WHITE';

export interface CachedSprite {
  canvas: HTMLCanvasElement;
  logicalSize: number;
}

export class GlowSpriteCache {
  private readonly sprites = new Map<SpriteKey, CachedSprite>();

  constructor() {
    this.buildAll();
  }

  public drawCentered(
    ctx: CanvasRenderingContext2D,
    key: SpriteKey,
    x: number,
    y: number,
    angle = 0,
    scaleX = 1,
    scaleY = 1,
    alpha = 1
  ): void {
    const sprite = this.sprites.get(key);
    if (!sprite) return;

    ctx.save();
    if (alpha < 1) ctx.globalAlpha = Math.max(0, alpha);
    ctx.translate(x, y);
    if (angle !== 0) ctx.rotate(angle);
    if (scaleX !== 1 || scaleY !== 1) ctx.scale(scaleX, scaleY);

    const half = sprite.logicalSize / 2;
    ctx.drawImage(
      sprite.canvas,
      -half,
      -half,
      sprite.logicalSize,
      sprite.logicalSize
    );
    ctx.restore();
  }

  private buildAll(): void {
    this.sprites.set(
      'PLAYER_CYAN',
      this.bakeShape(88, (ctx) => this.drawPlayerShape(ctx, 16, '#00F0FF'))
    );
    this.sprites.set(
      'PLAYER_AMBER',
      this.bakeShape(88, (ctx) => this.drawPlayerShape(ctx, 16, '#FFB800'))
    );

    this.sprites.set(
      'DRIFTER',
      this.bakeShape(84, (ctx) => this.drawDrifterShape(ctx, 18))
    );
    this.sprites.set(
      'MINI_DRIFTER',
      this.bakeShape(64, (ctx) => this.drawDrifterShape(ctx, 12))
    );

    this.sprites.set(
      'AEGIS_SHIELDED',
      this.bakeShape(98, (ctx) => this.drawAegisShape(ctx, 22, true))
    );
    this.sprites.set(
      'AEGIS_EXPOSED',
      this.bakeShape(94, (ctx) => this.drawAegisShape(ctx, 22, false))
    );

    this.sprites.set(
      'SNIPER',
      this.bakeShape(90, (ctx) => this.drawSniperShape(ctx, 19))
    );
    this.sprites.set(
      'SPLITTER',
      this.bakeShape(98, (ctx) => this.drawSplitterShape(ctx, 24))
    );
    this.sprites.set(
      'ANCHOR',
      this.bakeShape(92, (ctx) => this.drawAnchorShape(ctx, 21))
    );

    this.sprites.set('GLOW_CYAN', this.bakeGlowOrb(64, '0, 240, 255'));
    this.sprites.set('GLOW_AMBER', this.bakeGlowOrb(64, '255, 184, 0'));
    this.sprites.set('GLOW_CRIMSON', this.bakeGlowOrb(64, '255, 42, 84'));
    this.sprites.set('GLOW_PURPLE', this.bakeGlowOrb(64, '168, 85, 247'));
    this.sprites.set('GLOW_WHITE', this.bakeGlowOrb(64, '248, 250, 252'));
  }

  private bakeShape(
    logicalSize: number,
    drawFn: (ctx: CanvasRenderingContext2D) => void
  ): CachedSprite {
    const dpr = 2;
    const canvas = document.createElement('canvas');
    canvas.width = logicalSize * dpr;
    canvas.height = logicalSize * dpr;

    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.translate(logicalSize / 2, logicalSize / 2);
    drawFn(ctx);

    return { canvas, logicalSize };
  }

  private bakeGlowOrb(logicalSize: number, rgb: string): CachedSprite {
    return this.bakeShape(logicalSize, (ctx) => {
      const r = logicalSize * 0.48;
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      grad.addColorStop(0, `rgba(${rgb}, 0.95)`);
      grad.addColorStop(0.32, `rgba(${rgb}, 0.45)`);
      grad.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  private drawPlayerShape(
    ctx: CanvasRenderingContext2D,
    r: number,
    color: string
  ): void {
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(r + 4, 0);
    ctx.lineTo(-r, -r * 0.8);
    ctx.lineTo(-r * 0.55, 0);
    ctx.lineTo(-r, r * 0.8);
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(r * 0.65, 0);
    ctx.lineTo(-r * 0.35, -r * 0.25);
    ctx.lineTo(-r * 0.2, 0);
    ctx.lineTo(-r * 0.35, r * 0.25);
    ctx.closePath();
    ctx.fill();
  }

  private drawDrifterShape(ctx: CanvasRenderingContext2D, r: number): void {
    ctx.shadowColor = '#FF2A54';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#FF2A54';
    ctx.beginPath();
    ctx.moveTo(r + 2, 0);
    ctx.lineTo(-r * 0.85, -r * 0.85);
    ctx.lineTo(-r * 0.85, r * 0.85);
    ctx.closePath();
    ctx.fill();
  }

  private drawAegisShape(
    ctx: CanvasRenderingContext2D,
    r: number,
    shielded: boolean
  ): void {
    ctx.shadowColor = shielded ? '#B91C1C' : '#FF2A54';
    ctx.shadowBlur = 12;
    ctx.fillStyle = shielded ? '#B91C1C' : '#FF2A54';
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI * 2 * k) / 6;
      const px = Math.cos(a) * (r - 3);
      const py = Math.sin(a) * (r - 3);
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    if (shielded) {
      ctx.shadowColor = '#FFB800';
      ctx.shadowBlur = 14;
      ctx.strokeStyle = '#FFB800';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(0, 0, r + 2, -1.35, 1.35);
      ctx.stroke();
    } else {
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#FFB800';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, r - 8, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawSniperShape(ctx: CanvasRenderingContext2D, r: number): void {
    ctx.shadowColor = '#A855F7';
    ctx.shadowBlur = 13;
    ctx.fillStyle = '#A855F7';
    ctx.beginPath();
    ctx.moveTo(r + 4, 0);
    ctx.lineTo(0, -r * 0.78);
    ctx.lineTo(-r, 0);
    ctx.lineTo(0, r * 0.78);
    ctx.closePath();
    ctx.fill();
  }

  private drawSplitterShape(ctx: CanvasRenderingContext2D, r: number): void {
    ctx.shadowColor = '#00F0FF';
    ctx.shadowBlur = 13;
    ctx.fillStyle = '#FF2A54';
    ctx.strokeStyle = '#00F0FF';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (Math.PI * 2 * k) / 8;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  private drawAnchorShape(ctx: CanvasRenderingContext2D, r: number): void {
    const half = r * 0.85;
    ctx.shadowColor = '#F8FAFC';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(-half, -half, half * 2, half * 2);

    ctx.shadowBlur = 0;
    ctx.fillStyle = '#0B0E14';
    ctx.fillRect(-half * 0.4, -half * 0.4, half * 0.8, half * 0.8);
  }
}