import { useEffect, useRef, type MutableRefObject } from 'react';
import type { AssistantMode } from '../types/jarvis';

interface JarvisOrbProps {
  mode: AssistantMode;
  levelRef: MutableRefObject<number>;
  onClick: () => void;
  size?: number;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function lerpRgb(curr: Rgb, target: Rgb, t: number): void {
  curr.r += (target.r - curr.r) * t;
  curr.g += (target.g - curr.g) * t;
  curr.b += (target.b - curr.b) * t;
}

function rgbStr(c: Rgb, alpha: number): string {
  return `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${alpha})`;
}

const PALETTE: Record<AssistantMode, Rgb> = {
  idle: { r: 56, g: 189, b: 248 }, // Ice cyan
  listening: { r: 34, g: 211, b: 238 }, // Crisp reactor cyan
  speaking: { r: 125, g: 211, b: 252 }, // Bright sky cyan
  thinking: { r: 245, g: 158, b: 11 }, // Stark Mark VII amber-gold
  error: { r: 248, g: 113, b: 113 }, // Alert crimson
  muted: { r: 100, g: 116, b: 139 }, // Standby slate
};

export function JarvisOrb({ mode, levelRef, onClick, size = 360 }: JarvisOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef<AssistantMode>(mode);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let smoothLevel = 0;
    let phase = 0;
    const color: Rgb = { ...PALETTE[modeRef.current] };

    // Persistent pseudo-random spectrum bar smoothness
    const BAR_COUNT = 64;
    const bars = new Float32Array(BAR_COUNT);

    const cx = size / 2;
    const cy = size / 2;
    const baseRadius = size * 0.255;

    const draw = () => {
      const activeMode = modeRef.current;
      lerpRgb(color, PALETTE[activeMode], 0.08);

      const targetLevel = activeMode === 'muted' ? 0 : Math.min(1, levelRef.current);
      smoothLevel += (targetLevel - smoothLevel) * 0.18;

      if (!prefersReduced) {
        const speed =
          activeMode === 'thinking'
            ? 0.042
            : activeMode === 'speaking'
            ? 0.032
            : activeMode === 'listening'
            ? 0.025
            : 0.009;
        phase += speed;
      }

      ctx.clearRect(0, 0, size, size);

      // 1) Deep volumetric ambient reactor glow
      const haloR = baseRadius * (1.88 + smoothLevel * 0.22);
      const halo = ctx.createRadialGradient(cx, cy, baseRadius * 0.12, cx, cy, haloR);
      const baseGlow =
        activeMode === 'muted'
          ? 0.05
          : activeMode === 'thinking'
          ? 0.24
          : activeMode === 'speaking'
          ? 0.26
          : 0.18;
      halo.addColorStop(0, rgbStr(color, baseGlow + smoothLevel * 0.18));
      halo.addColorStop(0.45, rgbStr(color, 0.07 + smoothLevel * 0.06));
      halo.addColorStop(1, 'rgba(5, 8, 13, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fill();

      // 2) Outer 72-tick precision calibration dial
      const dialR = baseRadius * 1.66;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase * 0.11);
      for (let i = 0; i < 72; i++) {
        const angle = (i / 72) * Math.PI * 2;
        const isMajor = i % 6 === 0;
        const isMid = i % 3 === 0;
        const inner = dialR - (isMajor ? 9 : isMid ? 5.5 : 3);
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
        ctx.lineTo(Math.cos(angle) * dialR, Math.sin(angle) * dialR);
        ctx.strokeStyle = rgbStr(
          color,
          activeMode === 'muted' ? 0.12 : isMajor ? 0.55 : isMid ? 0.28 : 0.14
        );
        ctx.lineWidth = isMajor ? 1.5 : 1;
        ctx.stroke();
      }
      ctx.restore();

      // 3) Bevelled counter-rotating orbital arc segments
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-phase * 0.28);
      const segR = baseRadius * 1.48;
      ctx.lineWidth = activeMode === 'thinking' ? 2.6 : 2;
      for (let i = 0; i < 4; i++) {
        const start = (i * Math.PI) / 2 + 0.18;
        const end = ((i + 1) * Math.PI) / 2 - 0.34;
        ctx.beginPath();
        ctx.arc(0, 0, segR, start, end);
        ctx.strokeStyle = rgbStr(color, activeMode === 'muted' ? 0.14 : activeMode === 'thinking' ? 0.72 : 0.38);
        ctx.stroke();
      }
      // Fine opposing accent ring
      ctx.rotate(phase * 0.56);
      ctx.setLineDash(activeMode === 'thinking' ? [22, 10, 4, 10] : [3, 10]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = rgbStr(color, activeMode === 'muted' ? 0.1 : 0.3);
      ctx.beginPath();
      ctx.arc(0, 0, baseRadius * 1.38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 4) Real-time 360° audio-reactive spectrum radial array
      const barBaseR = baseRadius * 1.16;
      for (let i = 0; i < BAR_COUNT; i++) {
        const theta = (i / BAR_COUNT) * Math.PI * 2 + phase * 0.18;
        const harmonic =
          Math.abs(Math.sin(theta * 5 + phase * 2.4)) * 0.55 +
          Math.abs(Math.cos(theta * 9 - phase * 1.7)) * 0.45;
        const targetBar =
          activeMode === 'muted'
            ? 0
            : activeMode === 'speaking' || activeMode === 'listening'
            ? 2 + harmonic * (4 + smoothLevel * 28)
            : activeMode === 'thinking'
            ? 4 + Math.abs(Math.sin(theta * 6 - phase * 4)) * 11
            : 1.5 + harmonic * 2.2;
        bars[i] += (targetBar - bars[i]) * 0.28;

        const r1 = barBaseR;
        const r2 = barBaseR + bars[i];
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(theta) * r1, cy + Math.sin(theta) * r1);
        ctx.lineTo(cx + Math.cos(theta) * r2, cy + Math.sin(theta) * r2);
        ctx.strokeStyle = rgbStr(
          color,
          activeMode === 'muted' ? 0.1 : Math.min(0.92, 0.28 + (bars[i] / 28) * 0.65)
        );
        ctx.lineWidth = 1.8;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      // 5) 3D-perspective tilted holographic gyroscopic ellipses
      if (activeMode !== 'muted') {
        const gyroConfigs = [
          { tilt: 0.42, rot: phase * 0.52, rx: baseRadius * 0.98, ry: baseRadius * 0.42, alpha: 0.34 },
          { tilt: -0.58, rot: -phase * 0.39, rx: baseRadius * 0.96, ry: baseRadius * 0.36, alpha: 0.26 },
          { tilt: 1.18, rot: phase * 0.24, rx: baseRadius * 1.02, ry: baseRadius * 0.28, alpha: 0.22 },
        ];
        for (const g of gyroConfigs) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(g.tilt + Math.sin(g.rot * 0.5) * 0.18);
          ctx.beginPath();
          ctx.ellipse(0, 0, g.rx, g.ry, 0, 0, Math.PI * 2);
          ctx.strokeStyle = rgbStr(color, g.alpha + smoothLevel * 0.2);
          ctx.lineWidth = 1.1;
          ctx.stroke();

          // Orbiting telemetry node on each gyro plane
          const nodeX = Math.cos(g.rot * 2.2) * g.rx;
          const nodeY = Math.sin(g.rot * 2.2) * g.ry;
          ctx.fillStyle = rgbStr(color, 0.92);
          ctx.beginPath();
          ctx.arc(nodeX, nodeY, 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // 6) Harmonic voice-reactive reactor ring
      const points = 128;
      const amp =
        activeMode === 'listening' || activeMode === 'speaking'
          ? 2.6 + smoothLevel * 18
          : activeMode === 'thinking'
          ? 4.2
          : activeMode === 'muted'
          ? 0
          : 1.5;

      ctx.beginPath();
      for (let i = 0; i <= points; i++) {
        const theta = (i / points) * Math.PI * 2;
        const wave =
          Math.sin(theta * 4 + phase * 2.4) * 0.6 +
          Math.cos(theta * 8 - phase * 1.6) * 0.4;
        const r = baseRadius * 0.98 + wave * amp;
        const x = cx + Math.cos(theta) * r;
        const y = cy + Math.sin(theta) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = rgbStr(color, activeMode === 'muted' ? 0.22 : 0.85 + smoothLevel * 0.15);
      ctx.lineWidth = 1.9;
      ctx.stroke();

      // 7) Deep obsidian Arc Reactor housing sphere
      const innerR = baseRadius * 0.7;
      const sphereGrad = ctx.createRadialGradient(
        cx - innerR * 0.25,
        cy - innerR * 0.28,
        innerR * 0.06,
        cx,
        cy,
        innerR
      );
      sphereGrad.addColorStop(0, rgbStr(color, activeMode === 'muted' ? 0.08 : 0.22));
      sphereGrad.addColorStop(0.45, '#09111b');
      sphereGrad.addColorStop(1, '#04070c');
      ctx.fillStyle = sphereGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = rgbStr(color, 0.36 + smoothLevel * 0.35);
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // 8) Signature Stark radial coil vanes inside core (10 precision ribs)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-phase * 0.15);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (innerR * 0.42), Math.sin(a) * (innerR * 0.42));
        ctx.lineTo(Math.cos(a) * (innerR * 0.9), Math.sin(a) * (innerR * 0.9));
        ctx.strokeStyle = rgbStr(color, activeMode === 'muted' ? 0.1 : 0.26 + smoothLevel * 0.24);
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
      ctx.restore();

      // Inner triangular Arc Reactor prism (iconic Stark silhouette)
      const triR = innerR * (0.44 + smoothLevel * 0.06);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        const x = Math.cos(a) * triR;
        const y = Math.sin(a) * triR;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = rgbStr(color, activeMode === 'muted' ? 0.22 : 0.85);
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.fillStyle = rgbStr(color, activeMode === 'muted' ? 0.04 : 0.14 + smoothLevel * 0.16);
      ctx.fill();
      ctx.restore();

      // Energy core iris
      const coreR = Math.max(5, 8 + smoothLevel * 10 + (activeMode === 'thinking' ? Math.sin(phase * 4) * 2 : 0));
      const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 2.5);
      coreGrad.addColorStop(0, activeMode === 'muted' ? 'rgba(148,163,184,0.45)' : 'rgba(255, 255, 255, 0.96)');
      coreGrad.addColorStop(0.28, rgbStr(color, activeMode === 'muted' ? 0.22 : 0.9));
      coreGrad.addColorStop(0.65, rgbStr(color, activeMode === 'muted' ? 0.05 : 0.24));
      coreGrad.addColorStop(1, 'rgba(5, 8, 13, 0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * 2.5, 0, Math.PI * 2);
      ctx.fill();

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [levelRef, size]);

  const ariaLabel =
    mode === 'listening'
      ? 'Остановить запись и отправить команду'
      : mode === 'speaking'
      ? 'Прервать речь JARVIS'
      : mode === 'muted'
      ? 'Микрофон заблокирован'
      : 'Активировать голосовой ввод JARVIS';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className="group relative flex items-center justify-center rounded-full transition-transform duration-200 hover:scale-[1.015] active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-[#38BDF8] cursor-pointer"
      style={{ width: size, height: size }}
    >
      <canvas
        ref={canvasRef}
        className="block rounded-full"
        style={{ width: size, height: size }}
      />
    </button>
  );
}
