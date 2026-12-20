import React from 'react';

export type ThinkingPhase = 'loading' | 'revealing' | 'done';

/** Pure phase machine: reveal as soon as the first content arrives; never wait for the stream to end. */
export function nextThinkingPhase(current: ThinkingPhase, input: { busy: boolean; hasContent: boolean }): ThinkingPhase {
  if (current === 'done') return input.busy && !input.hasContent ? 'loading' : 'done';
  if (current === 'loading') return input.hasContent ? 'revealing' : input.busy ? 'loading' : 'done';
  return 'done';
}

const DOTS = 10;

/** Dots on three nested rings turning around different axes. Pure CSS 3D; static pulsing dot under reduced motion. */
export const ThinkingOrbit: React.FC<{ phase?: ThinkingPhase; size?: number; className?: string }> = ({
  phase = 'loading',
  size = 48,
  className = '',
}) => {
  if (phase === 'done') return null;
  const rings: Array<{ axis: string; dur: string }> = [
    { axis: 'rotateX', dur: '3.2s' },
    { axis: 'rotateY', dur: '4.4s' },
    { axis: 'rotate3d(1,1,0,', dur: '5.6s' },
  ];
  return (
    <span
      role="status"
      data-thinking-phase={phase}
      className={`relative inline-block shrink-0 transition-opacity duration-300 motion-reduce:transition-none ${phase === 'revealing' ? 'opacity-0' : 'opacity-100'} ${className}`}
      style={{ width: size, height: size, perspective: size * 4 }}
    >
      <span className="sr-only" aria-live="polite">Assistant is thinking</span>
      <style>{`
        @keyframes maze-orbit-x{to{transform:rotateX(360deg)}}
        @keyframes maze-orbit-y{to{transform:rotateY(360deg)}}
        @keyframes maze-orbit-d{to{transform:rotate3d(1,1,0,360deg)}}
        @keyframes maze-orbit-pulse{50%{transform:scale(1.35);opacity:.6}}
        .maze-orbit-ring{position:absolute;inset:0;transform-style:preserve-3d}
        .maze-orbit-still{display:none}
        @media (prefers-reduced-motion: reduce){.maze-orbit-ring{display:none}.maze-orbit-still{display:block}}
      `}</style>
      {rings.map((r, ri) => (
        <span
          key={ri}
          aria-hidden="true"
          className="maze-orbit-ring"
          style={{ animation: `${ri === 0 ? 'maze-orbit-x' : ri === 1 ? 'maze-orbit-y' : 'maze-orbit-d'} ${r.dur} linear infinite` }}
        >
          {Array.from({ length: DOTS }, (_, i) => {
            const a = (i / DOTS) * Math.PI * 2;
            const R = size / 2 - 3;
            return (
              <span
                key={i}
                className="absolute h-1.5 w-1.5 rounded-full bg-[var(--maze-text)]"
                style={{ left: size / 2 - 3 + Math.cos(a) * R, top: size / 2 - 3 + Math.sin(a) * R, opacity: 0.35 + 0.65 * ((i % 5) / 4) }}
              />
            );
          })}
        </span>
      ))}
      <span
        aria-hidden="true"
        className="maze-orbit-still absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--maze-text)]"
        style={{ animation: 'maze-orbit-pulse 1.4s ease-in-out infinite' }}
      />
    </span>
  );
};
