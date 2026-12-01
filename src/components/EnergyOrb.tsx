import React, { useId } from 'react';

interface EnergyOrbProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<EnergyOrbProps['size']>, string> = {
  sm: 'w-11 h-11',
  md: 'w-20 h-20',
  lg: 'w-32 h-32',
};

/**
 * Glowing translucent 3D energy sphere with subtle, smooth flowing ribbons
 * of electric blue, cyan, and soft violet swirling inside a glossy glass shell.
 */
export const EnergyOrb: React.FC<EnergyOrbProps> = ({ size = 'lg', className = '' }) => {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const clipId = `maze-orb-clip-${uid}`;
  const shellGradId = `maze-orb-shell-${uid}`;
  const rimGradId = `maze-orb-rim-${uid}`;
  const ribbonBlueId = `maze-orb-blue-${uid}`;
  const ribbonCyanId = `maze-orb-cyan-${uid}`;
  const ribbonVioletId = `maze-orb-violet-${uid}`;

  return (
    <div
      aria-hidden="true"
      className={`relative inline-flex items-center justify-center select-none ${SIZE_CLASSES[size]} ${className}`}
    >
      {/* Subtle outer luminescent aura directly over current background */}
      <div
        className="maze-orb-pulse pointer-events-none absolute -inset-3 rounded-full blur-xl opacity-75"
        style={{
          background:
            'radial-gradient(circle, rgba(34,211,238,0.42) 0%, rgba(59,130,246,0.28) 48%, rgba(167,139,250,0.12) 72%, rgba(0,0,0,0) 100%)',
        }}
      />

      <svg
        viewBox="0 0 160 160"
        className="relative w-full h-full overflow-visible drop-shadow-[0_10px_28px_rgba(34,211,238,0.34)]"
      >
        <defs>
          <clipPath id={clipId}>
            <circle cx="80" cy="80" r="68" />
          </clipPath>

          {/* Translucent glass core */}
          <radialGradient id={shellGradId} cx="36%" cy="30%" r="72%">
            <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.46" />
            <stop offset="28%" stopColor="#38bdf8" stopOpacity="0.18" />
            <stop offset="68%" stopColor="#1e3a8a" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0.44" />
          </radialGradient>

          {/* Bright luminescent rim */}
          <linearGradient id={rimGradId} x1="15%" y1="10%" x2="85%" y2="90%">
            <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.95" />
            <stop offset="38%" stopColor="#22d3ee" stopOpacity="0.65" />
            <stop offset="72%" stopColor="#60a5fa" stopOpacity="0.52" />
            <stop offset="100%" stopColor="#c4b5fd" stopOpacity="0.88" />
          </linearGradient>

          <linearGradient id={ribbonBlueId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#2563eb" stopOpacity="0.05" />
            <stop offset="45%" stopColor="#3b82f6" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#60a5fa" stopOpacity="0.12" />
          </linearGradient>

          <linearGradient id={ribbonCyanId} x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#67e8f9" stopOpacity="0.12" />
            <stop offset="50%" stopColor="#22d3ee" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#a5f3fc" stopOpacity="0.1" />
          </linearGradient>

          <linearGradient id={ribbonVioletId} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.08" />
            <stop offset="50%" stopColor="#a78bfa" stopOpacity="0.82" />
            <stop offset="100%" stopColor="#ddd6fe" stopOpacity="0.12" />
          </linearGradient>
        </defs>

        {/* Glass sphere translucent body */}
        <circle cx="80" cy="80" r="68" fill={`url(#${shellGradId})`} />

        {/* Subtle flowing internal light ribbons */}
        <g clipPath={`url(#${clipId})`}>
          {/* Soft internal diffuse core */}
          <ellipse
            cx="84"
            cy="84"
            rx="42"
            ry="34"
            fill="#3b82f6"
            opacity="0.16"
          />

          {/* Ribbon 1: Electric Blue gentle wave */}
          <g className="maze-orb-spin" style={{ transformOrigin: '80px 80px' }}>
            <path
              d="M 14 92 C 42 46, 114 114, 146 66"
              fill="none"
              stroke={`url(#${ribbonBlueId})`}
              strokeWidth="12"
              strokeLinecap="round"
              opacity="0.45"
            />
            <path
              d="M 14 92 C 42 46, 114 114, 146 66"
              fill="none"
              stroke="#60a5fa"
              strokeWidth="3.5"
              strokeLinecap="round"
              opacity="0.88"
            />
          </g>

          {/* Ribbon 2: Cyan luminous swirl (counter-rotating gently) */}
          <g className="maze-orb-counter" style={{ transformOrigin: '80px 80px' }}>
            <path
              d="M 24 54 C 66 28, 96 128, 138 98"
              fill="none"
              stroke={`url(#${ribbonCyanId})`}
              strokeWidth="10"
              strokeLinecap="round"
              opacity="0.42"
            />
            <path
              d="M 24 54 C 66 28, 96 128, 138 98"
              fill="none"
              stroke="#67e8f9"
              strokeWidth="3"
              strokeLinecap="round"
              opacity="0.92"
            />
          </g>

          {/* Ribbon 3: Soft Violet undertone wave */}
          <g className="maze-orb-drift" style={{ transformOrigin: '80px 80px' }}>
            <path
              d="M 32 118 C 58 84, 102 68, 128 38"
              fill="none"
              stroke={`url(#${ribbonVioletId})`}
              strokeWidth="8.5"
              strokeLinecap="round"
              opacity="0.44"
            />
            <path
              d="M 32 118 C 58 84, 102 68, 128 38"
              fill="none"
              stroke="#c4b5fd"
              strokeWidth="2.4"
              strokeLinecap="round"
              opacity="0.82"
            />
          </g>

          {/* Top-left glossy spherical glass reflection */}
          <path
            d="M 32 58 A 52 52 0 0 1 88 20"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3.5"
            strokeLinecap="round"
            opacity="0.58"
          />
          <ellipse
            cx="54"
            cy="42"
            rx="14"
            ry="7"
            transform="rotate(-28 54 42)"
            fill="#ffffff"
            opacity="0.34"
          />
          {/* Subtle bottom Fresnel bounce */}
          <path
            d="M 52 134 A 56 56 0 0 0 124 114"
            fill="none"
            stroke="#67e8f9"
            strokeWidth="2.4"
            strokeLinecap="round"
            opacity="0.48"
          />
        </g>

        {/* Glossy outer glass shell rim */}
        <circle
          cx="80"
          cy="80"
          r="68"
          fill="none"
          stroke={`url(#${rimGradId})`}
          strokeWidth="1.8"
        />
      </svg>
    </div>
  );
};
