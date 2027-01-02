import React, { useEffect, useMemo, useRef } from 'react';

interface EnergyOrbProps {
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
  className?: string;
}

const SIZE_CONFIG: Record<
  NonNullable<EnergyOrbProps['size']>,
  { cls: string; px: number; bands: number; perBand: number; dotScale: number }
> = {
  sm: { cls: 'w-11 h-11', px: 44, bands: 18, perBand: 22, dotScale: 0.9 },
  md: { cls: 'w-20 h-20', px: 80, bands: 28, perBand: 34, dotScale: 1.05 },
  lg: { cls: 'w-36 h-36', px: 144, bands: 38, perBand: 48, dotScale: 1.25 },
};

interface LatticePoint {
  lat: number;
  lon: number;
  sinLat: number;
  cosLat: number;
  sinLon: number;
  cosLon: number;
}

/**
 * Live dotted 3D wave energy orb inspired by a luminous cyan-to-slate
 * particle sphere morphing continuously over a deep obsidian backdrop.
 */
export const EnergyOrb: React.FC<EnergyOrbProps> = ({
  size = 'lg',
  active = false,
  className = '',
}) => {
  const cfg = SIZE_CONFIG[size];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef(active);
  const hoverRef = useRef(false);
  activeRef.current = active;

  const lattice = useMemo<LatticePoint[]>(() => {
    const pts: LatticePoint[] = [];
    for (let i = 1; i < cfg.bands; i += 1) {
      const v = i / cfg.bands;
      const lat = v * Math.PI; // 0..PI
      const sinLat = Math.sin(lat);
      const cosLat = Math.cos(lat);
      const countInRing = Math.max(6, Math.round(cfg.perBand * Math.max(0.28, sinLat)));
      for (let j = 0; j < countInRing; j += 1) {
        const lon = (j / countInRing) * Math.PI * 2 + (i % 2) * (Math.PI / countInRing);
        pts.push({
          lat,
          lon,
          sinLat,
          cosLat,
          sinLon: Math.sin(lon),
          cosLon: Math.cos(lon),
        });
      }
    }
    return pts;
  }, [cfg.bands, cfg.perBand]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = cfg.px;
    canvas.width = Math.round(px * dpr);
    canvas.height = Math.round(px * dpr);
    canvas.style.width = `${px}px`;
    canvas.style.height = `${px}px`;

    let reduceMotion = false;
    try {
      reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      // Restricted webviews can expose matchMedia but throw for media queries.
    }

    let rafId = 0;
    let phase = 0.6;
    let lastTs = performance.now();

    const projected: Array<{
      sx: number;
      sy: number;
      z: number;
      yNorm: number;
      crest: number;
    }> = new Array(lattice.length);

    const drawFrame = (t: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, px, px);

      const cx = px * 0.5;
      const cy = px * 0.5;
      const baseR = px * 0.345;

      // Vibrant layered core glow inside the obsidian orb
      const boost = activeRef.current || hoverRef.current ? 1.25 : 1.0;
      const coreGlow = ctx.createRadialGradient(
        cx - px * 0.06,
        cy - px * 0.08,
        px * 0.02,
        cx,
        cy,
        px * 0.49
      );
      coreGlow.addColorStop(0, `rgba(125, 211, 252, ${(0.34 * Math.min(boost, 1.2)).toFixed(3)})`);
      coreGlow.addColorStop(0.38, `rgba(56, 189, 248, ${(0.24 * Math.min(boost, 1.2)).toFixed(3)})`);
      coreGlow.addColorStop(0.7, `rgba(99, 102, 241, ${(0.16 * Math.min(boost, 1.2)).toFixed(3)})`);
      coreGlow.addColorStop(0.92, `rgba(168, 85, 247, ${(0.10 * Math.min(boost, 1.2)).toFixed(3)})`);
      coreGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = coreGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, px * 0.49, 0, Math.PI * 2);
      ctx.fill();

      const rotY = t * 0.38;
      const rotX = 0.35 + Math.sin(t * 0.27) * 0.18;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);

      const ampBoost = activeRef.current || hoverRef.current ? 1.28 : 1.0;

      for (let i = 0; i < lattice.length; i += 1) {
        const p = lattice[i];
        // Multi-harmonic spherical wave lobes matching the organic folded mesh
        const w1 = Math.sin(p.lat * 3.0 + t * 1.35) * Math.cos(p.lon * 2.0 - t * 0.95);
        const w2 = Math.sin(p.lon * 3.0 + t * 1.1) * Math.sin(p.lat * 2.0 + t * 0.65);
        const w3 = Math.cos((p.lat - p.lon) * 4.0 - t * 1.5);
        const disp = (0.145 * w1 + 0.085 * w2 + 0.045 * w3) * ampBoost;
        const r = baseR * (1 + disp);

        const x0 = r * p.sinLat * p.cosLon;
        const y0 = r * p.cosLat;
        const z0 = r * p.sinLat * p.sinLon;

        // Rotate Y then X
        const x1 = x0 * cosY - z0 * sinY;
        const z1 = x0 * sinY + z0 * cosY;
        const y2 = y0 * cosX - z1 * sinX;
        const z2 = y0 * sinX + z1 * cosX;

        const perspective = 1 / (1 - z2 / (px * 2.1));
        const sx = cx + x1 * perspective;
        const sy = cy + y2 * perspective;

        projected[i] = {
          sx,
          sy,
          z: z2 / baseR, // roughly -1.25 .. +1.25
          yNorm: Math.max(0, Math.min(1, (y2 / (baseR * 1.25) + 1) * 0.5)), // 0 top .. 1 bottom
          crest: Math.max(0, Math.min(1, (disp / 0.25 + 0.5))),
        };
      }

      // Painter's sort back-to-front for clean 3D depth layering
      projected.sort((a, b) => a.z - b.z);

      // Subtle luminous dot glow bloom on front-facing particles
      const isLive = activeRef.current || hoverRef.current;
      ctx.save();
      ctx.shadowBlur = isLive ? (size === 'sm' ? 8 : 14) : size === 'sm' ? 5 : 9;
      ctx.shadowColor = 'rgba(56, 189, 248, 0.78)';

      for (let i = 0; i < projected.length; i += 1) {
        const pt = projected[i];
        const depth = Math.max(0, Math.min(1, (pt.z + 1.1) / 2.2));
        const alpha = 0.2 + depth * 0.8;
        const radius = (0.48 + depth * 0.88 + pt.crest * 0.2) * cfg.dotScale;

        // Smooth luminous cyan (top/crests) -> sky/cobalt -> indigo-slate (bottom/folds)
        const depthMix = Math.max(0, Math.min(1, pt.yNorm * 0.88 + (1 - pt.crest) * 0.26 - 0.14));
        const rCol = Math.round(72 + depthMix * (158 - 72) + pt.crest * (1 - depthMix) * 95);
        const gCol = Math.round(220 - depthMix * (220 - 172) + pt.crest * 32);
        const bCol = Math.round(255 - depthMix * 16);

        ctx.fillStyle = `rgba(${Math.min(255, rCol)}, ${Math.min(255, gCol)}, ${Math.min(255, bCol)}, ${Math.min(1, alpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      if (!document.hidden) {
        const speed = activeRef.current || hoverRef.current ? 1.55 : 0.85;
        phase += dt * speed;
        drawFrame(phase);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    drawFrame(phase);
    if (!reduceMotion) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [cfg.dotScale, cfg.px, lattice]);

  return (
    <div
      aria-hidden="true"
      onMouseEnter={() => {
        hoverRef.current = true;
      }}
      onMouseLeave={() => {
        hoverRef.current = false;
      }}
      className={`relative inline-flex items-center justify-center select-none rounded-full bg-black overflow-visible ${cfg.cls} ${className}`}
      style={{
        boxShadow: active
          ? size === 'sm'
            ? '0 0 20px rgba(56, 189, 248, 0.72), 0 0 38px rgba(99, 102, 241, 0.48), inset 0 0 12px rgba(125, 211, 252, 0.45)'
            : '0 0 46px rgba(56, 189, 248, 0.62), 0 0 82px rgba(99, 102, 241, 0.42), 0 12px 36px rgba(168, 85, 247, 0.34), inset 0 0 26px rgba(125, 211, 252, 0.34)'
          : size === 'sm'
            ? '0 0 16px rgba(56, 189, 248, 0.52), 0 0 28px rgba(99, 102, 241, 0.3), inset 0 0 10px rgba(125, 211, 252, 0.3)'
            : '0 0 38px rgba(56, 189, 248, 0.46), 0 0 68px rgba(99, 102, 241, 0.32), 0 12px 34px rgba(168, 85, 247, 0.28), inset 0 0 22px rgba(56, 189, 248, 0.24)',
        border: active
          ? '1px solid rgba(186, 230, 253, 0.65)'
          : '1px solid rgba(125, 211, 252, 0.44)',
      }}
    >
      {/* Multi-layer luminous atmospheric aura */}
      <div
        className={`${active ? 'maze-orb-glow-active' : 'maze-orb-glow'} pointer-events-none rounded-full absolute ${
          size === 'sm' ? '-inset-2' : '-inset-4'
        }`}
        style={{
          background: active
            ? 'radial-gradient(circle, rgba(125,211,252,0.58) 0%, rgba(56,189,248,0.42) 34%, rgba(99,102,241,0.32) 62%, rgba(168,85,247,0.2) 82%, rgba(0,0,0,0) 100%)'
            : 'radial-gradient(circle, rgba(56,189,248,0.46) 0%, rgba(99,102,241,0.3) 48%, rgba(168,85,247,0.18) 74%, rgba(0,0,0,0) 100%)',
        }}
      />
      <div
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{
          background:
            'radial-gradient(circle at 30% 25%, rgba(255,255,255,0.22) 0%, rgba(125,211,252,0.08) 28%, rgba(0,0,0,0) 60%)',
        }}
      />
      <canvas
        ref={canvasRef}
        className="relative rounded-full block"
      />
    </div>
  );
};
