import React, { useEffect, useMemo, useRef } from 'react';

interface EnergyOrbProps {
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
  activity?: 'idle' | 'listening' | 'processing' | 'generating' | 'action' | 'error';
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
  activity,
  className = '',
}) => {
  const cfg = SIZE_CONFIG[size];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activityRef = useRef(activity ?? (active ? 'processing' : 'idle'));
  const hoverRef = useRef(false);
  activityRef.current = activity ?? (active ? 'processing' : 'idle');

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
    let motionSpeed = 0.65;
    let energy = 1;
    let lastTs = performance.now();

    const projected: Array<{
      sx: number;
      sy: number;
      z: number;
      yNorm: number;
      crest: number;
    }> = new Array(lattice.length);

    const drawFrame = (t: number, energyLevel: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, px, px);

      const cx = px * 0.5;
      const cy = px * 0.5;
      const baseR = px * 0.345;

      // Subtle deep-space backdrop glow inside the obsidian orb
      const coreGlow = ctx.createRadialGradient(
        cx - px * 0.08,
        cy - px * 0.1,
        px * 0.04,
        cx,
        cy,
        px * 0.48
      );
      coreGlow.addColorStop(0, 'rgba(56, 189, 248, 0.20)');
      coreGlow.addColorStop(0.55, 'rgba(99, 102, 241, 0.12)');
      coreGlow.addColorStop(0.85, 'rgba(168, 85, 247, 0.08)');
      coreGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = coreGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, px * 0.49, 0, Math.PI * 2);
      ctx.fill();

      // Three gently coupled axes create a slow, dimensional orbital drift.
      const rotY = t * 0.31 + Math.sin(t * 0.19) * 0.16;
      const rotX = 0.38 + Math.sin(t * 0.29) * 0.15;
      const rotZ = Math.sin(t * 0.13) * 0.12;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);
      const cosZ = Math.cos(rotZ);
      const sinZ = Math.sin(rotZ);
      const ampBoost = energyLevel;

      for (let i = 0; i < lattice.length; i += 1) {
        const p = lattice[i];
        // Multi-harmonic spherical wave lobes matching the organic folded mesh
        const w1 = Math.sin(p.lat * 3.0 + t * 1.2) * Math.cos(p.lon * 2.0 - t * 0.82);
        const w2 = Math.sin(p.lon * 3.0 + t * 0.94) * Math.sin(p.lat * 2.0 + t * 0.58);
        const w3 = Math.cos((p.lat - p.lon) * 4.0 - t * 1.28);
        const w4 = Math.sin(p.lat * 5.0 - p.lon * 2.0 + t * 0.72) * Math.cos(p.lon + t * 0.3);
        const breathing = 0.025 * Math.sin(t * 0.72);
        const disp = (0.125 * w1 + 0.072 * w2 + 0.038 * w3 + 0.022 * w4) * ampBoost + breathing;
        const r = baseR * (1 + disp);

        const x0 = r * p.sinLat * p.cosLon;
        const y0 = r * p.cosLat;
        const z0 = r * p.sinLat * p.sinLon;

        // Rotate Y then X
        const x1 = x0 * cosY - z0 * sinY;
        const z1 = x0 * sinY + z0 * cosY;
        const y2 = y0 * cosX - z1 * sinX;
        const z2 = y0 * sinX + z1 * cosX;
        const x3 = x1 * cosZ - y2 * sinZ;
        const y3 = x1 * sinZ + y2 * cosZ;

        const perspective = 1 / (1 - z2 / (px * 2.1));
        const sx = cx + x3 * perspective;
        const sy = cy + y3 * perspective;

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

      for (let i = 0; i < projected.length; i += 1) {
        const pt = projected[i];
        const depth = Math.max(0, Math.min(1, (pt.z + 1.1) / 2.2));
        const alpha = 0.14 + depth * 0.84;
        const radius = (0.45 + depth * 0.85 + pt.crest * 0.18) * cfg.dotScale;

        // Smooth electric cyan (top/crests) -> sky/cobalt -> deep slate-blue (bottom/folds)
        const depthMix = Math.max(0, Math.min(1, pt.yNorm * 0.92 + (1 - pt.crest) * 0.28 - 0.15));
        const rCol = Math.round(56 + depthMix * (148 - 56) + pt.crest * (1 - depthMix) * 85);
        const gCol = Math.round(210 - depthMix * (210 - 163) + pt.crest * 28);
        const bCol = Math.round(252 - depthMix * 24);

        ctx.fillStyle = `rgba(${Math.min(255, rCol)}, ${Math.min(255, gCol)}, ${Math.min(255, bCol)}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      if (!document.hidden) {
        const stage = activityRef.current;
        const targetSpeed = stage === 'action' ? 2.65 : stage === 'generating' ? 2.2 : stage === 'processing' ? 1.65 : stage === 'listening' ? 1.05 : stage === 'error' ? 0.42 : hoverRef.current ? 1.0 : 0.65;
        const targetEnergy = stage === 'action' || stage === 'generating' ? 1.48 : stage === 'processing' ? 1.3 : stage === 'listening' ? 1.16 : stage === 'error' ? 1.04 : hoverRef.current ? 1.12 : 1.0;
        // Ease between activity states instead of snapping the animation.
        const blend = Math.min(1, dt * 3.4);
        motionSpeed += (targetSpeed - motionSpeed) * blend;
        energy += (targetEnergy - energy) * blend;
        phase += dt * motionSpeed;
        drawFrame(phase, energy);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    drawFrame(phase, energy);
    if (!reduceMotion) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [cfg.dotScale, cfg.px, lattice]);

  const openIota = (event: React.MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    window.dispatchEvent(new Event('maze:open-iota'));
  };

  const handleOrbKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      window.dispatchEvent(new Event('maze:open-iota'));
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Open Iota assistant"
      onClick={openIota}
      onKeyDown={handleOrbKeyDown}
      data-orb-activity={activity ?? (active ? 'processing' : 'idle')}
      onMouseEnter={() => {
        hoverRef.current = true;
      }}
      onMouseLeave={() => {
        hoverRef.current = false;
      }}
      className={`relative inline-flex items-center justify-center select-none rounded-full bg-black overflow-visible ${cfg.cls} ${className}`}
      style={{
        boxShadow:
          size === 'sm'
            ? '0 0 14px rgba(56, 189, 248, 0.36), inset 0 0 8px rgba(168, 85, 247, 0.24)'
            : '0 0 36px rgba(56, 189, 248, 0.28), 0 12px 32px rgba(124, 58, 237, 0.26), inset 0 0 18px rgba(56, 189, 248, 0.14)',
        border: 'none',
      }}
    >
      {/* Subtle outer cyan/sky atmospheric halo */}
      <div
        className="maze-orb-pulse pointer-events-none absolute -inset-2.5 rounded-full blur-xl opacity-70"
        style={{
          background:
            'radial-gradient(circle, rgba(56,189,248,0.34) 0%, rgba(99,102,241,0.22) 52%, rgba(168,85,247,0.14) 76%, rgba(0,0,0,0) 100%)',
        }}
      />
      <canvas
        ref={canvasRef}
        className="relative rounded-full block"
      />
    </div>
  );
};
