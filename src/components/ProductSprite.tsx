import React from 'react';

/**
 * Single crisp Fluent-3D / Twemoji-style SVG symbol sprite mounted once at app root.
 * Zero network fetches, strictly < 65 KB, hardware-accelerated <use href="#..." /> rendering.
 */
export const ProductSprite: React.FC = () => (
  <svg aria-hidden="true" className="hidden" width="0" height="0">
    <defs>
      <linearGradient id="mz-amber" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#FCD34D" />
        <stop offset="100%" stopColor="#D97706" />
      </linearGradient>
      <linearGradient id="mz-blue" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#60A5FA" />
        <stop offset="100%" stopColor="#1D4ED8" />
      </linearGradient>
      <linearGradient id="mz-green" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#4ADE80" />
        <stop offset="100%" stopColor="#15803D" />
      </linearGradient>
      <linearGradient id="mz-red" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#FB7185" />
        <stop offset="100%" stopColor="#DC2626" />
      </linearGradient>
      <linearGradient id="mz-purple" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#E879F9" />
        <stop offset="100%" stopColor="#7E22CE" />
      </linearGradient>
      <linearGradient id="mz-slate" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#94A3B8" />
        <stop offset="100%" stopColor="#334155" />
      </linearGradient>
      <linearGradient id="mz-orange" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#FB923C" />
        <stop offset="100%" stopColor="#C2410C" />
      </linearGradient>
      <linearGradient id="mz-cream" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#FEF3C7" />
        <stop offset="100%" stopColor="#F59E0B" />
      </linearGradient>
    </defs>

    {/* HARDWARE */}
    <symbol id="maze-ico-cement" viewBox="0 0 48 48">
      <rect x="9" y="7" width="30" height="35" rx="6" fill="url(#mz-slate)" />
      <rect x="13" y="14" width="22" height="14" rx="3" fill="url(#mz-amber)" />
      <path d="M16 19h16M16 23h10" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M13 33h22" stroke="#CBD5E1" strokeWidth="2" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-mabati" viewBox="0 0 48 48">
      <rect x="6" y="11" width="36" height="26" rx="4" fill="url(#mz-red)" />
      <path d="M12 11v26M18 11v26M24 11v26M30 11v26M36 11v26" stroke="#FECDD3" strokeWidth="2" opacity="0.7" />
      <path d="M6 19h36" stroke="#fff" strokeWidth="1.5" opacity="0.45" />
    </symbol>

    <symbol id="maze-ico-steel" viewBox="0 0 48 48">
      <path d="M9 35L35 9" stroke="url(#mz-slate)" strokeWidth="5.5" strokeLinecap="round" />
      <path d="M14 39L39 14" stroke="#64748B" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M16 28l4 4M22 22l4 4M28 16l4 4" stroke="#E2E8F0" strokeWidth="2" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-timber" viewBox="0 0 48 48">
      <rect x="7" y="13" width="34" height="11" rx="3" fill="url(#mz-orange)" />
      <rect x="9" y="25" width="32" height="11" rx="3" fill="#B45309" />
      <path d="M13 18h14M20 30h15" stroke="#FDE68A" strokeWidth="2" strokeLinecap="round" opacity="0.75" />
    </symbol>

    <symbol id="maze-ico-paint" viewBox="0 0 48 48">
      <rect x="11" y="14" width="24" height="26" rx="4" fill="url(#mz-blue)" />
      <rect x="9" y="11" width="28" height="6" rx="3" fill="#E2E8F0" />
      <path d="M16 17v8a3 3 0 006 0v-8h5v5a2.5 2.5 0 005 0v-5" fill="#FDE047" />
      <path d="M35 16c4 0 6 4 6 8s-2 7-6 7" fill="none" stroke="#64748B" strokeWidth="2.5" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-pipe" viewBox="0 0 48 48">
      <path d="M10 17h18a8 8 0 018 8v12" fill="none" stroke="url(#mz-green)" strokeWidth="9" strokeLinecap="round" />
      <rect x="7" y="11" width="6" height="12" rx="2" fill="#166534" />
      <rect x="30" y="34" width="12" height="6" rx="2" fill="#166534" />
    </symbol>

    <symbol id="maze-ico-tank" viewBox="0 0 48 48">
      <rect x="11" y="11" width="26" height="30" rx="6" fill="url(#mz-slate)" />
      <rect x="17" y="7" width="14" height="5" rx="2" fill="#475569" />
      <path d="M11 20h26M11 29h26" stroke="#0F172A" strokeWidth="2.5" />
      <circle cx="24" cy="24.5" r="3" fill="#38BDF8" />
    </symbol>

    <symbol id="maze-ico-drill" viewBox="0 0 48 48">
      <rect x="10" y="13" width="22" height="12" rx="4" fill="url(#mz-amber)" />
      <rect x="32" y="16" width="8" height="6" rx="2" fill="#475569" />
      <path d="M40 19h5" stroke="#94A3B8" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M15 25l-2 13h7l3-13z" fill="#334155" />
      <rect x="11" y="37" width="12" height="4" rx="1.5" fill="#F59E0B" />
    </symbol>

    <symbol id="maze-ico-hammer" viewBox="0 0 48 48">
      <path d="M13 13h19l4 4-4 4H13z" fill="url(#mz-slate)" />
      <rect x="20" y="20" width="6" height="21" rx="3" fill="url(#mz-amber)" />
      <circle cx="23" cy="17" r="2" fill="#E2E8F0" />
    </symbol>

    <symbol id="maze-ico-electric" viewBox="0 0 48 48">
      <circle cx="24" cy="20" r="12" fill="url(#mz-amber)" />
      <path d="M25 12l-6 9h6l-2 8 7-10h-6z" fill="#FFFBEB" />
      <rect x="18" y="33" width="12" height="7" rx="3" fill="#475569" />
    </symbol>

    <symbol id="maze-ico-lock" viewBox="0 0 48 48">
      <path d="M16 21v-5a8 8 0 0116 0v5" fill="none" stroke="#64748B" strokeWidth="4.5" strokeLinecap="round" />
      <rect x="11" y="20" width="26" height="20" rx="5" fill="url(#mz-amber)" />
      <circle cx="24" cy="29" r="3" fill="#78350F" />
      <path d="M24 31v4" stroke="#78350F" strokeWidth="2.5" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-tile" viewBox="0 0 48 48">
      <rect x="9" y="9" width="14" height="14" rx="3" fill="url(#mz-blue)" />
      <rect x="25" y="9" width="14" height="14" rx="3" fill="#93C5FD" />
      <rect x="9" y="25" width="14" height="14" rx="3" fill="#93C5FD" />
      <rect x="25" y="25" width="14" height="14" rx="3" fill="url(#mz-blue)" />
    </symbol>

    <symbol id="maze-ico-ladder" viewBox="0 0 48 48">
      <path d="M15 40L21 8M33 40L27 8" stroke="#475569" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M19 16h10M18 24h12M16 32h16" stroke="url(#mz-amber)" strokeWidth="3" strokeLinecap="round" />
    </symbol>

    {/* CLOTHES & FASHION */}
    <symbol id="maze-ico-shirt" viewBox="0 0 48 48">
      <path d="M15 10l9 4 9-4 8 7-5 7-4-2v17H16V22l-4 2-5-7z" fill="url(#mz-purple)" />
      <path d="M20 11a4 4 0 008 0" fill="none" stroke="#FAE8FF" strokeWidth="2.2" />
    </symbol>

    <symbol id="maze-ico-trousers" viewBox="0 0 48 48">
      <path d="M13 10h22l3 29h-9l-5-17-5 17h-9z" fill="url(#mz-blue)" />
      <path d="M14 14h20" stroke="#BFDBFE" strokeWidth="2" />
    </symbol>

    <symbol id="maze-ico-dress" viewBox="0 0 48 48">
      <path d="M18 9l6 4 6-4 3 10-4 3 7 18H12l7-18-4-3z" fill="url(#mz-red)" />
      <path d="M19 22h10" stroke="#FECDD3" strokeWidth="2" />
    </symbol>

    <symbol id="maze-ico-jacket" viewBox="0 0 48 48">
      <path d="M16 10h16l8 9-4 10-4-2v12H16V27l-4 2-4-10z" fill="url(#mz-slate)" />
      <path d="M24 13v26" stroke="#E2E8F0" strokeWidth="2" />
      <circle cx="24" cy="11" r="3.5" fill="#94A3B8" />
    </symbol>

    <symbol id="maze-ico-textile" viewBox="0 0 48 48">
      <rect x="8" y="13" width="32" height="22" rx="5" fill="url(#mz-orange)" />
      <path d="M12 19h24M12 24h24M12 29h24" stroke="#FEF08A" strokeWidth="2" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-bag" viewBox="0 0 48 48">
      <path d="M18 16v-3a6 6 0 0112 0v3" fill="none" stroke="#7E22CE" strokeWidth="3.5" />
      <rect x="10" y="16" width="28" height="23" rx="6" fill="url(#mz-purple)" />
      <rect x="17" y="23" width="14" height="7" rx="2" fill="#FAE8FF" opacity="0.85" />
    </symbol>

    {/* SHOES & FOOTWEAR */}
    <symbol id="maze-ico-sneaker" viewBox="0 0 48 48">
      <path d="M8 29c2-7 8-12 13-11l7 6h9a5 5 0 015 5v4H8z" fill="url(#mz-blue)" />
      <rect x="7" y="32" width="35" height="5" rx="2.5" fill="#F8FAFC" stroke="#CBD5E1" />
      <path d="M21 20l4 4M24 18l4 4" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-boot" viewBox="0 0 48 48">
      <path d="M14 10h12v17l11 4a4 4 0 013 4v4H13z" fill="url(#mz-amber)" />
      <rect x="12" y="36" width="28" height="5" rx="2" fill="#451A03" />
    </symbol>

    <symbol id="maze-ico-sandal" viewBox="0 0 48 48">
      <ellipse cx="24" cy="29" rx="16" ry="7" fill="url(#mz-orange)" />
      <path d="M15 26c4-9 14-9 18 0" fill="none" stroke="#7C2D12" strokeWidth="4" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-heel" viewBox="0 0 48 48">
      <path d="M9 17c4 9 11 13 21 14h9a3 3 0 013 3v3H24l-9-8v8h-4V17z" fill="url(#mz-red)" />
    </symbol>

    {/* FAST FOOD & DINING */}
    <symbol id="maze-ico-burger" viewBox="0 0 48 48">
      <path d="M9 21c0-7 6.5-11 15-11s15 4 15 11H9z" fill="url(#mz-amber)" />
      <rect x="8" y="22" width="32" height="4" rx="2" fill="#22C55E" />
      <rect x="8" y="26" width="32" height="5.5" rx="2.5" fill="#7C2D12" />
      <path d="M9 32h30v3a5 5 0 01-5 5H14a5 5 0 01-5-5v-3z" fill="#FBBF24" />
    </symbol>

    <symbol id="maze-ico-pizza" viewBox="0 0 48 48">
      <path d="M24 8L40 36c-9 5-23 5-32 0z" fill="url(#mz-amber)" />
      <path d="M10 34c9 4 19 4 28 0" stroke="#B45309" strokeWidth="5" strokeLinecap="round" />
      <circle cx="24" cy="21" r="3" fill="#DC2626" />
      <circle cx="19" cy="29" r="2.8" fill="#DC2626" />
      <circle cx="29" cy="29" r="2.8" fill="#DC2626" />
    </symbol>

    <symbol id="maze-ico-chicken" viewBox="0 0 48 48">
      <circle cx="21" cy="21" r="11" fill="url(#mz-orange)" />
      <path d="M27 25l10 9" stroke="#FEF3C7" strokeWidth="5.5" strokeLinecap="round" />
      <circle cx="38" cy="35" r="3.5" fill="#FDE68A" />
    </symbol>

    <symbol id="maze-ico-fries" viewBox="0 0 48 48">
      <rect x="14" y="10" width="4" height="16" rx="1.5" fill="#FACC15" />
      <rect x="20" y="7" width="4" height="19" rx="1.5" fill="#FDE047" />
      <rect x="26" y="9" width="4" height="17" rx="1.5" fill="#FACC15" />
      <rect x="31" y="12" width="4" height="14" rx="1.5" fill="#EAB308" />
      <path d="M11 21h26l-3 18H14z" fill="url(#mz-red)" />
    </symbol>

    <symbol id="maze-ico-rice" viewBox="0 0 48 48">
      <path d="M12 22c0-7 24-7 24 0z" fill="#FEF3C7" />
      <circle cx="20" cy="19" r="1.5" fill="#D97706" />
      <circle cx="27" cy="18" r="1.5" fill="#16A34A" />
      <path d="M8 22h32a16 14 0 01-32 0z" fill="url(#mz-orange)" />
    </symbol>

    <symbol id="maze-ico-pastry" viewBox="0 0 48 48">
      <path d="M24 10L40 36H8z" fill="url(#mz-amber)" stroke="#B45309" strokeWidth="2" strokeLinejoin="round" />
      <path d="M20 24l4-4 4 4" stroke="#FEF3C7" strokeWidth="2" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-coffee" viewBox="0 0 48 48">
      <path d="M13 18h19v13a9 9 0 01-9 9h-1a9 9 0 01-9-9V18z" fill="url(#mz-amber)" />
      <path d="M32 21h4a4 4 0 010 8h-4" fill="none" stroke="#92400E" strokeWidth="3.5" />
      <path d="M18 10c0 3 2 3 2 5M24 9c0 3 2 3 2 6" stroke="#94A3B8" strokeWidth="2" strokeLinecap="round" />
    </symbol>

    {/* GROCERIES & HOUSEHOLD */}
    <symbol id="maze-ico-milk" viewBox="0 0 48 48">
      <path d="M16 10h16l3 7v23H13V17z" fill="#EFF6FF" stroke="#3B82F6" strokeWidth="2" />
      <rect x="13" y="21" width="22" height="11" fill="url(#mz-blue)" />
      <rect x="18" y="7" width="12" height="4" rx="1.5" fill="#1D4ED8" />
    </symbol>

    <symbol id="maze-ico-flour" viewBox="0 0 48 48">
      <rect x="11" y="9" width="26" height="31" rx="6" fill="url(#mz-cream)" />
      <rect x="15" y="16" width="18" height="14" rx="3" fill="url(#mz-green)" />
      <path d="M19 23h10" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-oil" viewBox="0 0 48 48">
      <rect x="13" y="14" width="22" height="26" rx="5" fill="url(#mz-amber)" />
      <rect x="19" y="8" width="10" height="6" rx="2" fill="#DC2626" />
      <path d="M29 17h4v8h-4" fill="#FEF3C7" />
    </symbol>

    <symbol id="maze-ico-bread" viewBox="0 0 48 48">
      <path d="M9 21c0-6 6-10 15-10s15 4 15 10v15a4 4 0 01-4 4H13a4 4 0 01-4-4V21z" fill="url(#mz-amber)" />
      <path d="M14 23h20v12H14z" fill="#FEF3C7" opacity="0.85" />
    </symbol>

    <symbol id="maze-ico-egg" viewBox="0 0 48 48">
      <ellipse cx="18" cy="24" rx="9" ry="12" fill="#FEF3C7" stroke="#F59E0B" strokeWidth="2" />
      <ellipse cx="30" cy="26" rx="9" ry="12" fill="#FDE68A" stroke="#D97706" strokeWidth="2" />
    </symbol>

    <symbol id="maze-ico-tomato" viewBox="0 0 48 48">
      <circle cx="24" cy="26" r="13" fill="url(#mz-red)" />
      <path d="M24 10c-2 4-6 5-6 5s4 1 6 3c2-2 6-3 6-3s-4-1-6-5z" fill="#16A34A" />
      <circle cx="19" cy="22" r="2.5" fill="#FFE4E6" opacity="0.7" />
    </symbol>

    <symbol id="maze-ico-banana" viewBox="0 0 48 48">
      <path d="M11 33c10 4 23-3 26-19 3 9-2 23-16 25-6 1-11-2-10-6z" fill="url(#mz-amber)" />
      <path d="M35 12l3 2" stroke="#78350F" strokeWidth="3" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-meat" viewBox="0 0 48 48">
      <ellipse cx="24" cy="25" rx="15" ry="11" fill="url(#mz-red)" />
      <ellipse cx="20" cy="24" rx="5" ry="3.5" fill="#FFE4E6" />
      <circle cx="20" cy="24" r="2" fill="#FB7185" />
    </symbol>

    <symbol id="maze-ico-soap" viewBox="0 0 48 48">
      <rect x="13" y="15" width="22" height="25" rx="5" fill="url(#mz-blue)" />
      <path d="M20 15V9h8v6" fill="#38BDF8" />
      <circle cx="24" cy="27" r="5" fill="#E0F2FE" />
    </symbol>

    <symbol id="maze-ico-medicine" viewBox="0 0 48 48">
      <rect x="10" y="10" width="28" height="28" rx="7" fill="url(#mz-green)" />
      <path d="M24 17v14M17 24h14" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" />
    </symbol>

    <symbol id="maze-ico-gas" viewBox="0 0 48 48">
      <rect x="13" y="15" width="22" height="25" rx="7" fill="url(#mz-orange)" />
      <path d="M18 15v-5h12v5" fill="none" stroke="#475569" strokeWidth="3.5" />
      <circle cx="24" cy="27" r="4" fill="#FEF08A" />
    </symbol>

    <symbol id="maze-ico-default" viewBox="0 0 48 48">
      <path d="M16 18l5-8M32 18l-5-8" stroke="#15803D" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M8 18h32l-4 20H12z" fill="url(#mz-green)" />
      <path d="M16 25h16M18 31h12" stroke="#DCFCE7" strokeWidth="2.4" strokeLinecap="round" />
    </symbol>
  </svg>
);
