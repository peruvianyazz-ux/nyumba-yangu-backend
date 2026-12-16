import React, { useEffect, useMemo, useRef } from 'react';

interface EnergyOrbProps {
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
  className?: string;
  tone?: 'neutral' | 'business';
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
 * Live dotted 3D particle orb with a graphite-to-ivory consumer palette and restrained business green
 * particle sphere morphing continuously over a deep obsidian backdrop.
 */
export const EnergyOrb: React.FC<EnergyOrbProps> = ({
  size = 'lg',
  active = false,
  className = '',
  tone = 'neutral',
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

    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

      // Subtle deep-space backdrop glow inside the obsidian orb
      const coreGlow = ctx.createRadialGradient(
        cx - px * 0.08,
        cy - px * 0.1,
        px * 0.04,
        cx,
        cy,
        px * 0.48
      );
      coreGlow.addColorStop(0, tone === 'business' ? 'rgba(110, 190, 145, 0.18)' : 'rgba(226, 232, 238, 0.18)');
      coreGlow.addColorStop(0.55, tone === 'business' ? 'rgba(56, 132, 94, 0.10)' : 'rgba(148, 163, 174, 0.10)');
      coreGlow.addColorStop(0.85, tone === 'business' ? 'rgba(24, 82, 58, 0.07)' : 'rgba(90, 101, 112, 0.07)');
      coreGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = coreGlow;
      ctx.beginPath();
      ctx.arc(cx, cy, px * 0.49, 0, Math.PI * 2);
      ctx.fill();

      const rotY = t * (activeRef.current ? 0.92 : 0.34);
      const rotX = 0.35 + Math.sin(t * (activeRef.current ? 0.72 : 0.27)) * (activeRef.current ? 0.34 : 0.18);
      const rotZ = activeRef.current ? Math.sin(t * 0.58) * 0.24 : Math.sin(t * 0.18) * 0.06;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);
      const cosZ = Math.cos(rotZ);
      const sinZ = Math.sin(rotZ);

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
        const x3 = x1 * cosZ - y2 * sinZ;
        const y3 = x1 * sinZ + y2 * cosZ;

        const perspective = 1 / (1 - z2 / (px * 2.1));
        const sx = cx + x3 * perspective;
        const sy = cy + y3 * perspective;

        projected[i] = {
          sx,
          sy,
          z: z2 / baseR, // roughly -1.25 .. +1.25
          yNorm: Math.max(0, Math.min(1, (y3 / (baseR * 1.25) + 1) * 0.5)), // 0 top .. 1 bottom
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

        // Graphite-to-ivory consumer palette; restrained forest-mint for business chat.
        const shade = Math.max(0, Math.min(1, pt.yNorm * 0.72 + (1 - pt.crest) * 0.24));
        const rCol = tone === 'business' ? Math.round(42 + shade * 142) : Math.round(82 + shade * 150);
        const gCol = tone === 'business' ? Math.round(104 + shade * 126) : Math.round(91 + shade * 154);
        const bCol = tone === 'business' ? Math.round(75 + shade * 112) : Math.round(102 + shade * 152);

        ctx.fillStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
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
  }, [cfg.dotScale, cfg.px, lattice, tone]);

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
        boxShadow:
          size === 'sm'
            ? tone === 'business'
              ? '0 0 14px rgba(110, 190, 145, 0.22), inset 0 0 8px rgba(110, 190, 145, 0.12)'
              : '0 0 14px rgba(210, 220, 228, 0.20), inset 0 0 8px rgba(148, 163, 174, 0.10)'
            : tone === 'business'
              ? '0 0 30px rgba(110, 190, 145, 0.20), inset 0 0 18px rgba(110, 190, 145, 0.10)'
              : '0 0 30px rgba(210, 220, 228, 0.18), inset 0 0 18px rgba(148, 163, 174, 0.09)',
        border: tone === 'business' ? '1px solid rgba(110, 190, 145, 0.24)' : '1px solid rgba(210, 220, 228, 0.22)',
      }}
    >
      {/* Soft monochrome or forest halo, matched to the active messenger surface. */}
      <div
        className="maze-orb-pulse pointer-events-none absolute -inset-2.5 rounded-full blur-xl opacity-65"
        style={{
          background: tone === 'business'
            ? 'radial-gradient(circle, rgba(110,190,145,0.24) 0%, rgba(56,132,94,0.12) 55%, rgba(0,0,0,0) 100%)'
            : 'radial-gradient(circle, rgba(210,220,228,0.22) 0%, rgba(110,123,136,0.12) 55%, rgba(0,0,0,0) 100%)',
        }}
      />
      <canvas
        ref={canvasRef}
        className="relative rounded-full block"
      />
    </div>
  );
};
