import { useEffect, useRef, type MutableRefObject } from 'react';
import type { AssistantMode } from '../types/jarvis';

interface JarvisOrbProps {
  mode: AssistantMode;
  levelRef: MutableRefObject<number>;
  onClick: () => void;
  size?: number;
}

export function JarvisOrb({ mode, levelRef, onClick, size = 320 }: JarvisOrbProps) {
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

    const cx = size / 2;
    const cy = size / 2;
    const baseRadius = size * 0.27;

    const draw = () => {
      const activeMode = modeRef.current;
      const targetLevel = activeMode === 'muted' ? 0 : levelRef.current;
      smoothLevel += (targetLevel - smoothLevel) * 0.16;

      if (!prefersReduced) {
        const speed =
          activeMode === 'thinking'
            ? 0.045
            : activeMode === 'speaking'
            ? 0.036
            : activeMode === 'listening'
            ? 0.028
            : 0.011;
        phase += speed;
      }

      ctx.clearRect(0, 0, size, size);

      // Palette tuned for deep obsidian + subtle icy cyan restraint
      let strokeRgb = '56, 189, 248';
      let coreAlpha = 0.16;
      if (activeMode === 'muted') {
        strokeRgb = '100, 116, 139';
        coreAlpha = 0.06;
      } else if (activeMode === 'error') {
        strokeRgb = '248, 113, 113';
        coreAlpha = 0.14;
      } else if (activeMode === 'speaking') {
        strokeRgb = '125, 211, 252';
        coreAlpha = 0.24;
      } else if (activeMode === 'listening') {
        strokeRgb = '56, 189, 248';
        coreAlpha = 0.22;
      } else if (activeMode === 'thinking') {
        strokeRgb = '14, 165, 233';
        coreAlpha = 0.2;
      }

      // Soft ambient halo
      const haloRadius = baseRadius * (1.7 + smoothLevel * 0.35);
      const halo = ctx.createRadialGradient(cx, cy, baseRadius * 0.2, cx, cy, haloRadius);
      halo.addColorStop(0, `rgba(${strokeRgb}, ${coreAlpha + smoothLevel * 0.18})`);
      halo.addColorStop(0.55, `rgba(14, 52, 92, ${0.14 + smoothLevel * 0.08})`);
      halo.addColorStop(1, 'rgba(7, 9, 13, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2);
      ctx.fill();

      // Precision outer calibration ring (segmented arcs)
      const outerR = baseRadius * 1.48;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase * 0.22);
      ctx.strokeStyle = `rgba(${strokeRgb}, ${activeMode === 'muted' ? 0.14 : 0.24})`;
      ctx.lineWidth = 1;
      for (let i = 0; i < 6; i++) {
        const start = (i * Math.PI) / 3 + 0.16;
        const end = ((i + 1) * Math.PI) / 3 - 0.16;
        ctx.beginPath();
        ctx.arc(0, 0, outerR, start, end);
        ctx.stroke();
      }
      ctx.restore();

      // Secondary counter-rotating ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-phase * 0.35);
      ctx.strokeStyle = `rgba(${strokeRgb}, ${activeMode === 'thinking' ? 0.55 : 0.2})`;
      ctx.lineWidth = activeMode === 'thinking' ? 1.8 : 1;
      ctx.setLineDash(activeMode === 'thinking' ? [18, 12] : [4, 14]);
      ctx.beginPath();
      ctx.arc(0, 0, baseRadius * 1.28, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Harmonic voice-reactive ring (main visual anchor)
      const points = 120;
      const amp =
        activeMode === 'listening' || activeMode === 'speaking'
          ? 4 + smoothLevel * 28
          : activeMode === 'thinking'
          ? 5
          : activeMode === 'muted'
          ? 0
          : 2.2;

      for (let ring = 0; ring < 2; ring++) {
        ctx.beginPath();
        const rBase = baseRadius * (ring === 0 ? 1.0 : 1.08);
        const freqA = ring === 0 ? 3 : 5;
        const freqB = ring === 0 ? 7 : 4;
        for (let i = 0; i <= points; i++) {
          const theta = (i / points) * Math.PI * 2;
          const wave =
            Math.sin(theta * freqA + phase * (ring === 0 ? 2.1 : -1.7)) * 0.6 +
            Math.cos(theta * freqB - phase * 1.3) * 0.4;
          const r = rBase + wave * amp * (ring === 0 ? 1 : 0.65);
          const x = cx + Math.cos(theta) * r;
          const y = cy + Math.sin(theta) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle =
          ring === 0
            ? `rgba(${strokeRgb}, ${0.72 + smoothLevel * 0.25})`
            : `rgba(${strokeRgb}, ${0.28 + smoothLevel * 0.25})`;
        ctx.lineWidth = ring === 0 ? 1.9 : 1.1;
        ctx.stroke();
      }

      // Dark obsidian inner sphere
      const innerR = baseRadius * 0.72;
      const sphereGrad = ctx.createRadialGradient(
        cx - innerR * 0.28,
        cy - innerR * 0.28,
        innerR * 0.08,
        cx,
        cy,
        innerR
      );
      sphereGrad.addColorStop(0, `rgba(22, 42, 66, ${activeMode === 'muted' ? 0.65 : 0.92})`);
      sphereGrad.addColorStop(0.65, '#0b1018');
      sphereGrad.addColorStop(1, '#06080c');
      ctx.fillStyle = sphereGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(${strokeRgb}, ${0.25 + smoothLevel * 0.35})`;
      ctx.lineWidth = 1;
      ctx.stroke();

      // Subtle center core dot responding to real audio energy
      const coreR = Math.max(4, 6 + smoothLevel * 10 + (activeMode === 'thinking' ? Math.sin(phase * 3) * 1.5 : 0));
      const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 2.4);
      coreGrad.addColorStop(0, `rgba(${strokeRgb}, ${activeMode === 'muted' ? 0.35 : 0.95})`);
      coreGrad.addColorStop(0.5, `rgba(${strokeRgb}, ${activeMode === 'muted' ? 0.08 : 0.28})`);
      coreGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * 2.4, 0, Math.PI * 2);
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
