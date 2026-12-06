import { useEffect, useRef } from "react";

export interface RunFieldRow {
  readonly use: string;
  readonly outcome: string;
  readonly tone: "accepted" | "lost" | "retry" | "refused";
  readonly done: boolean;
}

const RAMP = " .:-=+*#%@";
const CELL_W = 8;
const CELL_H = 16;
const FRAME_MS = 1000 / 30;

/** Row centres as fractions of the figure height; the CSS places the labels on the same lines. */
export const RUN_FIELD_ROWS = [0.24, 0.38, 0.52, 0.66, 0.8] as const;

function hash(x: number, y: number): number {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function noise(x: number, y: number): number {
  const ix = Math.floor(x);
  const fx = x - ix;
  const smooth = fx * fx * (3 - 2 * fx);
  return hash(ix, y) * (1 - smooth) + hash(ix + 1, y) * smooth;
}

function palette(element: HTMLElement): string[] {
  const style = getComputedStyle(element);
  return [
    "--color-glyph-1",
    "--color-glyph-2",
    "--color-glyph-3",
    "--color-glyph-4",
    "--color-accent-deep",
  ].map((name) => style.getPropertyValue(name).trim());
}

/**
 * The guided run drawn as traffic: each presentation leaves the holder wallet on the left as opaque
 * glyphs and resolves at the verifier line. Completed steps run dense; pending ones stay faint.
 */
interface FieldStyle {
  readonly colours: readonly string[];
  readonly font: string;
  /** Where the verifier line sits, as a fraction of the width; the stylesheet owns it. */
  readonly axis: number;
}

function fieldStyle(canvas: HTMLCanvasElement): FieldStyle {
  const style = getComputedStyle(canvas);
  const axis = Number.parseFloat(style.getPropertyValue("--axis"));
  return {
    colours: palette(canvas),
    font: `12px ${style.getPropertyValue("--font-outlier")}`,
    axis: Number.isFinite(axis) ? axis : 0.44,
  };
}

function drawField(
  canvas: HTMLCanvasElement,
  rows: readonly RunFieldRow[],
  { colours, font, axis }: FieldStyle,
  time: number,
  pointer: { x: number; y: number } | null
): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  context.font = font;
  context.textBaseline = "middle";
  const columns = Math.floor(width / CELL_W);
  const lines = Math.floor(height / CELL_H);
  const axisColumn = Math.floor(columns * axis);
  const top = colours.length - 1;
  for (let column = 0; column < axisColumn; column++) {
    const reach = column / axisColumn;
    // Streams arrive loose and faint from the wallet and tighten into one line at the verifier.
    const spread = 0.008 + (1 - reach) ** 1.5 * 0.075;
    const weight = 0.22 + 0.78 * reach ** 0.8;
    for (let line = 0; line < lines; line++) {
      const y = (line + 0.5) / lines;
      // Keep the labels along the top and the foot clear of glyphs.
      if (y < 0.12 || y > 0.95) continue;
      let level = 0;
      let ceiling = top;
      rows.forEach((row, index) => {
        const target = RUN_FIELD_ROWS[index] ?? 0.5;
        const wave = Math.sin(reach * 4 + index * 1.7 + time * 0.5) * 0.03 * (1 - reach) ** 2;
        const centre = target + (target - 0.52) * 0.3 * (1 - reach) ** 2 + wave;
        const distance = y - centre;
        const band = Math.exp(-(distance * distance) / (2 * spread * spread));
        if (band < 0.05) return;
        // A packet travels each completed stream: the presentation on its way to the verifier.
        const packet = (time * 0.12 + index * 0.23) % 1;
        const pulse = row.done ? Math.exp(-((reach - packet) ** 2) / 0.0018) * 0.4 : 0;
        const value = (band * (row.done ? 1 : 0.7) + pulse * band) * weight;
        if (value > level) {
          level = value;
          ceiling = row.done ? top : 2;
        }
      });
      const grain = noise(column * 0.4 - time * 3, line * 1.3);
      level *= 0.5 + grain * 0.6 + reach * reach * 0.25;
      if (pointer) {
        const dx = (column * CELL_W - pointer.x) / 80;
        const dy = (line * CELL_H - pointer.y) / 80;
        level += Math.max(0, 0.3 - (dx * dx + dy * dy) * 0.3);
      }
      if (level < 0.12) continue;
      const step = Math.min(RAMP.length - 1, Math.floor(level * RAMP.length));
      const glyph = RAMP[step] ?? " ";
      const tint = colours[Math.min(ceiling, Math.floor(level * colours.length))];
      if (!tint || glyph === " ") continue;
      context.fillStyle = tint;
      context.fillText(glyph, column * CELL_W, line * CELL_H + CELL_H / 2);
    }
  }
}

export function RunField({ rows }: { readonly rows: readonly RunFieldRow[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rowsRef = useRef(rows);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let style = fieldStyle(canvas);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let last = 0;
    let visible = true;
    let pointer: { x: number; y: number } | null = null;
    const draw = (time: number) => drawField(canvas, rowsRef.current, style, time / 1000, pointer);
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (!visible || document.hidden || now - last < FRAME_MS) return;
      last = now;
      draw(now);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      if (still.matches) draw(0);
      else frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
    });
    observer.observe(canvas);
    const move = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      pointer = { x: event.clientX - box.left, y: event.clientY - box.top };
      if (still.matches) draw(0);
    };
    const leave = () => {
      pointer = null;
      if (still.matches) draw(0);
    };
    const resize = () => {
      style = fieldStyle(canvas);
      draw(still.matches ? 0 : performance.now());
    };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerleave", leave);
    window.addEventListener("resize", resize);
    still.addEventListener("change", start);
    start();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
      window.removeEventListener("resize", resize);
      still.removeEventListener("change", start);
    };
  }, []);

  useEffect(() => {
    rowsRef.current = rows;
    const canvas = canvasRef.current;
    if (canvas && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      drawField(canvas, rows, fieldStyle(canvas), 0, null);
  }, [rows]);

  return (
    <figure className="run-field" aria-labelledby="run-field-caption">
      <div className="run-field__stage">
        <canvas className="run-field__canvas" ref={canvasRef} aria-hidden="true" />
        <p className="run-field__end run-field__end--wallet">Holder wallet</p>
        <p className="run-field__end run-field__end--verifier">Verifier</p>
        <p className="run-field__end run-field__end--ledger">Action service</p>
        <ol className="run-field__rows" aria-label="The guided run">
          {rows.map((row, index) => (
            <li
              key={row.use}
              className="run-field__row"
              data-tone={row.tone}
              data-done={row.done}
              style={{ top: `${(RUN_FIELD_ROWS[index] ?? 0.5) * 100}%` }}
            >
              <span className="run-field__use">{row.use}</span>
              <span className="run-field__outcome">{row.outcome}</span>
            </li>
          ))}
        </ol>
      </div>
      <figcaption id="run-field-caption">
        Scope: three uses per issued anonymous pass. Each use spends one blind-signed token, and the
        verifier stores no holder identity.
      </figcaption>
    </figure>
  );
}
