import React, { useState } from 'react';
import { getProductVisual, type ProductIconKey } from '../lib/productVisuals.ts';

interface ProductThumbnailProps {
  title: string;
  department?: string | null;
  imageUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES = {
  sm: { box: 'w-10 h-10 rounded-xl', px: 28 },
  md: { box: 'w-12 h-12 rounded-xl', px: 34 },
  lg: { box: 'w-14 h-14 rounded-xl', px: 38 },
};

function renderInlineProductSvg(iconKey: ProductIconKey, px: number): React.ReactNode {
  const common = {
    viewBox: '0 0 64 64',
    width: px,
    height: px,
    'aria-hidden': true as const,
  };

  switch (iconKey) {
    case 'flour':
      return (
        <svg {...common}>
          {/* Cinched Flour Sack with Wheat Stalk Emblem */}
          <path
            d="M22 10h20l-3 7h6c5 0 9 5 9 13v17c0 6-4 9-10 9H20c-6 0-10-3-10-9V30c0-8 4-13 9-13h6l-3-7z"
            fill="#FDE68A"
            stroke="#92400E"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <rect x="21" y="15" width="22" height="5" rx="2.5" fill="#16A34A" stroke="#14532D" strokeWidth="1.8" />
          <rect x="17" y="26" width="30" height="22" rx="5" fill="#FFFBEB" stroke="#D97706" strokeWidth="1.8" />
          {/* Golden Wheat Stalk */}
          <path d="M32 44V30" stroke="#B45309" strokeWidth="2.2" strokeLinecap="round" />
          <ellipse cx="28.5" cy="34" rx="2.8" ry="1.8" transform="rotate(-30 28.5 34)" fill="#F59E0B" />
          <ellipse cx="35.5" cy="34" rx="2.8" ry="1.8" transform="rotate(30 35.5 34)" fill="#F59E0B" />
          <ellipse cx="28.5" cy="39" rx="2.8" ry="1.8" transform="rotate(-30 28.5 39)" fill="#D97706" />
          <ellipse cx="35.5" cy="39" rx="2.8" ry="1.8" transform="rotate(30 35.5 39)" fill="#D97706" />
        </svg>
      );

    case 'rice':
      return (
        <svg {...common}>
          {/* Steaming Rice Bowl with Grains */}
          <path d="M22 12c0 3 3 4 3 7M32 9c0 3 3 4 3 7M42 12c0 3 3 4 3 7" stroke="#94A3B8" strokeWidth="2.4" strokeLinecap="round" fill="none" />
          <path d="M13 33c0-10 8-15 19-15s19 5 19 15H13z" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="2.2" />
          <ellipse cx="25" cy="26" rx="2.4" ry="1.2" transform="rotate(-20 25 26)" fill="#E2E8F0" />
          <ellipse cx="35" cy="24" rx="2.4" ry="1.2" transform="rotate(20 35 24)" fill="#E2E8F0" />
          <ellipse cx="31" cy="29" rx="2.6" ry="1.2" fill="#E2E8F0" />
          <path d="M10 33h44c0 12-9 20-22 20S10 45 10 33z" fill="#0EA5E9" stroke="#0369A1" strokeWidth="2.4" />
          <rect x="22" y="53" width="20" height="4" rx="2" fill="#0369A1" />
          <path d="M16 39h32" stroke="#BAE6FD" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );

    case 'sugar':
      return (
        <svg {...common}>
          {/* Sugar Sack + Two Sugar Cubes */}
          <rect x="11" y="11" width="32" height="39" rx="6" fill="#EFF6FF" stroke="#1D4ED8" strokeWidth="2.4" />
          <rect x="16" y="19" width="22" height="14" rx="3" fill="#3B82F6" />
          <path d="M20 26h14" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
          <rect x="33" y="38" width="13" height="13" rx="2.5" fill="#FFFFFF" stroke="#64748B" strokeWidth="2" />
          <rect x="42" y="42" width="13" height="13" rx="2.5" fill="#F8FAFC" stroke="#475569" strokeWidth="2" />
        </svg>
      );

    case 'oil':
      return (
        <svg {...common}>
          {/* Cooking Oil Jerrycan */}
          <rect x="24" y="7" width="14" height="7" rx="2" fill="#EF4444" stroke="#991B1B" strokeWidth="2" />
          <path d="M15 21c0-5 4-8 9-8h16c5 0 9 3 9 8v27c0 5-4 8-9 8H24c-5 0-9-3-9-8V21z" fill="#FBBF24" stroke="#B45309" strokeWidth="2.5" />
          <rect x="36" y="19" width="7" height="12" rx="3" fill="#FFFBEB" stroke="#B45309" strokeWidth="1.8" />
          <ellipse cx="27" cy="39" rx="6" ry="8" fill="#FEF08A" opacity="0.85" />
        </svg>
      );

    case 'milk':
      return (
        <svg {...common}>
          {/* Blue & White Milk Carton */}
          <path d="M21 10h22l5 10v34H16V20l5-10z" fill="#FFFFFF" stroke="#1D4ED8" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="21" y="7" width="22" height="5" rx="1.5" fill="#2563EB" stroke="#1E40AF" strokeWidth="1.8" />
          <path d="M16 20h32" stroke="#1D4ED8" strokeWidth="2" />
          <rect x="17" y="28" width="30" height="16" fill="#3B82F6" />
          <path d="M32 31c3.5 4 5 6.5 5 8.5a5 5 0 01-10 0c0-2 1.5-4.5 5-8.5z" fill="#EFF6FF" />
        </svg>
      );

    case 'bread':
      return (
        <svg {...common}>
          {/* Sliced Bread Loaf */}
          <path d="M12 27c0-9 8-15 20-15s20 6 20 15v20c0 4-3 7-7 7H19c-4 0-7-3-7-7V27z" fill="#D97706" stroke="#78350F" strokeWidth="2.5" />
          <path d="M17 28c0-6 6-10 15-10s15 4 15 10v17c0 2-2 4-4 4H21c-2 0-4-2-4-4V28z" fill="#FEF3C7" />
          <path d="M25 27v16M32 25v18M39 27v16" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" opacity="0.65" />
        </svg>
      );

    case 'egg':
      return (
        <svg {...common}>
          {/* Egg Tray with Three Eggs */}
          <ellipse cx="20" cy="30" rx="10" ry="14" fill="#FEF3C7" stroke="#B45309" strokeWidth="2.2" />
          <ellipse cx="44" cy="30" rx="10" ry="14" fill="#FDE68A" stroke="#B45309" strokeWidth="2.2" />
          <ellipse cx="32" cy="27" rx="11" ry="15" fill="#FFFBEB" stroke="#92400E" strokeWidth="2.4" />
          <path d="M9 39h46l-4 14H13l-4-14z" fill="#94A3B8" stroke="#475569" strokeWidth="2.2" strokeLinejoin="round" />
        </svg>
      );

    case 'tea_coffee':
      return (
        <svg {...common}>
          {/* Warm Tea / Coffee Mug with Steam */}
          <path d="M23 11c0 3 3 3 3 6M32 9c0 3 3 3 3 6" stroke="#94A3B8" strokeWidth="2.4" strokeLinecap="round" fill="none" />
          <path d="M14 23h28v17c0 8-6 14-14 14s-14-6-14-14V23z" fill="#B45309" stroke="#78350F" strokeWidth="2.5" />
          <path d="M42 26h6a6 6 0 010 12h-6" fill="none" stroke="#78350F" strokeWidth="4" />
          <ellipse cx="28" cy="23" rx="14" ry="3.5" fill="#78350F" />
          <rect x="22" y="31" width="12" height="10" rx="2" fill="#FEF3C7" />
        </svg>
      );

    case 'tomato':
      return (
        <svg {...common}>
          {/* Plump Red Tomato & Leafy Calyx */}
          <circle cx="32" cy="36" r="18" fill="#EF4444" stroke="#991B1B" strokeWidth="2.5" />
          <ellipse cx="25" cy="30" rx="4" ry="2.5" transform="rotate(-30 25 30)" fill="#FCA5A5" />
          <path d="M32 14c-3 5-10 6-10 6s6 3 10 6c4-3 10-6 10-6s-7-1-10-6z" fill="#22C55E" stroke="#15803D" strokeWidth="2" strokeLinejoin="round" />
          <path d="M32 10v8" stroke="#15803D" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );

    case 'banana':
      return (
        <svg {...common}>
          {/* Golden Banana Bunch */}
          <path d="M13 44c14 5 32-4 37-26 4 13-3 31-22 34-8 1-15-3-15-8z" fill="#FACC15" stroke="#A16207" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M18 37c11 3 23-3 28-17" fill="none" stroke="#FEF08A" strokeWidth="3" strokeLinecap="round" />
          <path d="M47 13l5 3" stroke="#713F12" strokeWidth="4" strokeLinecap="round" />
        </svg>
      );

    case 'meat':
      return (
        <svg {...common}>
          {/* Fresh Cut Meat / Tilapia */}
          <ellipse cx="32" cy="34" rx="21" ry="15" fill="#EF4444" stroke="#991B1B" strokeWidth="2.5" />
          <ellipse cx="26" cy="32" rx="7" ry="4.5" fill="#FECDD3" />
          <circle cx="26" cy="32" r="2.5" fill="#FFFFFF" stroke="#991B1B" strokeWidth="1.5" />
          <path d="M39 28c3 2 5 6 4 10" stroke="#FECDD3" strokeWidth="2.5" strokeLinecap="round" fill="none" />
        </svg>
      );

    case 'soap':
      return (
        <svg {...common}>
          {/* Detergent Bottle & Soap Bubbles */}
          <rect x="24" y="9" width="16" height="8" rx="2.5" fill="#0284C7" stroke="#075985" strokeWidth="2" />
          <rect x="16" y="17" width="32" height="38" rx="8" fill="#38BDF8" stroke="#0369A1" strokeWidth="2.4" />
          <circle cx="32" cy="36" r="8" fill="#E0F2FE" stroke="#0284C7" strokeWidth="2" />
          <circle cx="48" cy="18" r="4" fill="#BAE6FD" stroke="#0284C7" strokeWidth="1.5" />
          <circle cx="52" cy="27" r="2.5" fill="#E0F2FE" stroke="#0284C7" strokeWidth="1.2" />
        </svg>
      );

    case 'medicine':
      return (
        <svg {...common}>
          {/* Pharmacy / Personal Care First-Aid Kit */}
          <path d="M24 15v-4a4 4 0 014-4h8a4 4 0 014 4v4" fill="none" stroke="#15803D" strokeWidth="3" />
          <rect x="11" y="15" width="42" height="38" rx="9" fill="#22C55E" stroke="#14532D" strokeWidth="2.5" />
          <path d="M32 23v22M21 34h22" stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" />
        </svg>
      );

    case 'gas':
      return (
        <svg {...common}>
          {/* Orange LPG Cooking Gas Cylinder */}
          <path d="M23 18v-7h18v7" fill="none" stroke="#334155" strokeWidth="4" strokeLinejoin="round" />
          <rect x="29" y="12" width="6" height="5" fill="#F59E0B" />
          <rect x="16" y="18" width="32" height="37" rx="10" fill="#F97316" stroke="#9A3412" strokeWidth="2.5" />
          <path d="M32 27c4 4 6 7 6 10a6 6 0 01-12 0c0-3 2-6 6-10z" fill="#FEF08A" />
        </svg>
      );

    case 'cement':
      return (
        <svg {...common}>
          {/* 50kg Hardware Cement Bag */}
          <rect x="12" y="9" width="40" height="46" rx="7" fill="#64748B" stroke="#1E293B" strokeWidth="2.5" />
          <rect x="16" y="19" width="32" height="17" rx="3" fill="#F59E0B" stroke="#92400E" strokeWidth="1.8" />
          <path d="M21 26h22M21 31h14" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M18 44h28" stroke="#CBD5E1" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );

    case 'mabati':
      return (
        <svg {...common}>
          {/* Corrugated Mabati Roofing Sheet */}
          <rect x="8" y="14" width="48" height="36" rx="5" fill="#DC2626" stroke="#7F1D1D" strokeWidth="2.5" />
          <path d="M16 14v36M24 14v36M32 14v36M40 14v36M48 14v36" stroke="#FCA5A5" strokeWidth="2.5" />
          <path d="M8 24h48" stroke="#FFFFFF" strokeWidth="2" opacity="0.45" />
        </svg>
      );

    case 'steel':
      return (
        <svg {...common}>
          {/* Ribbed Deformed Steel Bars */}
          <path d="M11 47L47 11" stroke="#475569" strokeWidth="7" strokeLinecap="round" />
          <path d="M19 53L53 19" stroke="#64748B" strokeWidth="6" strokeLinecap="round" />
          <path d="M21 37l5 5M29 29l5 5M37 21l5 5" stroke="#E2E8F0" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );

    case 'timber':
      return (
        <svg {...common}>
          {/* Stacked Treated Timber Planks */}
          <rect x="9" y="15" width="46" height="15" rx="4" fill="#D97706" stroke="#78350F" strokeWidth="2.4" />
          <rect x="11" y="33" width="44" height="15" rx="4" fill="#B45309" stroke="#78350F" strokeWidth="2.4" />
          <path d="M16 22h20M24 40h22" stroke="#FDE68A" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );

    case 'paint':
      return (
        <svg {...common}>
          {/* Paint Bucket with Sunny Drip */}
          <rect x="14" y="18" width="32" height="36" rx="5" fill="#2563EB" stroke="#1E3A8A" strokeWidth="2.4" />
          <rect x="11" y="13" width="38" height="8" rx="3.5" fill="#E2E8F0" stroke="#475569" strokeWidth="2" />
          <path d="M20 21v11a4 4 0 008 0V21h6v7a3.5 3.5 0 007 0v-7z" fill="#FACC15" stroke="#CA8A04" strokeWidth="1.5" />
          <path d="M46 21c5 0 8 5 8 11s-3 10-8 10" fill="none" stroke="#64748B" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );

    case 'pipe':
      return (
        <svg {...common}>
          {/* PPR / HDPE Plumbing Elbow Pipe */}
          <path d="M13 22h24a11 11 0 0111 11v17" fill="none" stroke="#16A34A" strokeWidth="12" strokeLinecap="round" />
          <rect x="8" y="14" width="8" height="16" rx="2.5" fill="#14532D" />
          <rect x="40" y="45" width="16" height="8" rx="2.5" fill="#14532D" />
        </svg>
      );

    case 'tank':
      return (
        <svg {...common}>
          {/* Ribbed Water Storage Tank */}
          <rect x="22" y="8" width="20" height="7" rx="2.5" fill="#475569" stroke="#0F172A" strokeWidth="2" />
          <rect x="14" y="14" width="36" height="41" rx="8" fill="#1E293B" stroke="#0F172A" strokeWidth="2.5" />
          <path d="M14 26h36M14 39h36" stroke="#64748B" strokeWidth="2.6" />
          <circle cx="32" cy="32.5" r="4" fill="#38BDF8" />
        </svg>
      );

    case 'drill':
      return (
        <svg {...common}>
          {/* Cordless Power Drill */}
          <rect x="12" y="16" width="28" height="16" rx="5" fill="#F59E0B" stroke="#78350F" strokeWidth="2.4" />
          <rect x="40" y="20" width="10" height="8" rx="2" fill="#475569" stroke="#1E293B" strokeWidth="2" />
          <path d="M50 24h7" stroke="#94A3B8" strokeWidth="3" strokeLinecap="round" />
          <path d="M19 32l-3 18h10l4-18z" fill="#334155" stroke="#0F172A" strokeWidth="2" />
          <rect x="13" y="48" width="17" height="6" rx="2" fill="#F59E0B" stroke="#78350F" strokeWidth="2" />
        </svg>
      );

    case 'hammer':
      return (
        <svg {...common}>
          {/* Steel Claw Hammer with Amber Handle */}
          <path d="M16 14h26c5 0 8 4 9 9-4-2-7-2-10-1v4H16V14z" fill="#475569" stroke="#0F172A" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="25" y="25" width="9" height="30" rx="4" fill="#D97706" stroke="#78350F" strokeWidth="2.4" />
          <rect x="26" y="42" width="7" height="10" rx="2" fill="#1E293B" />
        </svg>
      );

    case 'electric':
      return (
        <svg {...common}>
          {/* Glowing LED Lightbulb */}
          <circle cx="32" cy="26" r="16" fill="#FDE047" stroke="#B45309" strokeWidth="2.4" />
          <path d="M34 15l-8 12h8l-3 11 10-14h-8z" fill="#FFFFFF" stroke="#D97706" strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="24" y="43" width="16" height="10" rx="3.5" fill="#64748B" stroke="#1E293B" strokeWidth="2" />
        </svg>
      );

    case 'lock':
      return (
        <svg {...common}>
          {/* Heavy Brass Security Padlock */}
          <path d="M21 27v-7a11 11 0 0122 0v7" fill="none" stroke="#475569" strokeWidth="6" strokeLinecap="round" />
          <rect x="14" y="26" width="36" height="28" rx="7" fill="#F59E0B" stroke="#78350F" strokeWidth="2.5" />
          <circle cx="32" cy="38" r="4" fill="#451A03" />
          <path d="M32 41v6" stroke="#451A03" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );

    case 'tile':
      return (
        <svg {...common}>
          {/* 2x2 Ceramic Tile Grid */}
          <rect x="11" y="11" width="19" height="19" rx="4" fill="#3B82F6" stroke="#1E40AF" strokeWidth="2" />
          <rect x="34" y="11" width="19" height="19" rx="4" fill="#93C5FD" stroke="#1E40AF" strokeWidth="2" />
          <rect x="11" y="34" width="19" height="19" rx="4" fill="#93C5FD" stroke="#1E40AF" strokeWidth="2" />
          <rect x="34" y="34" width="19" height="19" rx="4" fill="#3B82F6" stroke="#1E40AF" strokeWidth="2" />
        </svg>
      );

    case 'ladder':
      return (
        <svg {...common}>
          {/* A-Frame Aluminium Ladder */}
          <path d="M18 54L27 10M46 54L37 10" stroke="#475569" strokeWidth="4.5" strokeLinecap="round" />
          <path d="M24 21h16M22 32h20M20 43h24" stroke="#F59E0B" strokeWidth="4" strokeLinecap="round" />
        </svg>
      );

    case 'shirt':
      return (
        <svg {...common}>
          {/* Vibrant Purple Shirt */}
          <path d="M20 12l12 5 12-5 11 9-7 9-5-3v24H21V27l-5 3-7-9z" fill="#A855F7" stroke="#581C87" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M26 14a6 6 0 0012 0" fill="none" stroke="#F3E8FF" strokeWidth="2.5" />
        </svg>
      );

    case 'trousers':
      return (
        <svg {...common}>
          {/* Classic Denim Jeans */}
          <path d="M17 12h30l4 40H38l-6-23-6 23H13z" fill="#2563EB" stroke="#1E3A8A" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M18 18h28" stroke="#BFDBFE" strokeWidth="2.4" />
        </svg>
      );

    case 'dress':
      return (
        <svg {...common}>
          {/* Kitenge / Boutique Dress */}
          <path d="M24 11l8 5 8-5 4 13-5 4 9 24H16l9-24-5-4z" fill="#EC4899" stroke="#831843" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M25 28h14" stroke="#FBCFE8" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );

    case 'jacket':
      return (
        <svg {...common}>
          {/* Zip Hoodie / Jacket */}
          <path d="M21 13h22l10 12-5 13-5-3v17H21V35l-5 3-5-13z" fill="#334155" stroke="#0F172A" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M32 16v36" stroke="#E2E8F0" strokeWidth="2.4" />
          <circle cx="32" cy="13" r="5" fill="#64748B" stroke="#0F172A" strokeWidth="2" />
        </svg>
      );

    case 'textile':
      return (
        <svg {...common}>
          {/* Striped Kikoy / Shuka Fold */}
          <rect x="10" y="16" width="44" height="32" rx="6" fill="#EA580C" stroke="#7C2D12" strokeWidth="2.4" />
          <path d="M15 25h34M15 32h34M15 39h34" stroke="#FDE047" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );

    case 'bag':
      return (
        <svg {...common}>
          {/* Everyday Backpack */}
          <path d="M24 20v-4a8 8 0 0116 0v4" fill="none" stroke="#581C87" strokeWidth="4" />
          <rect x="14" y="20" width="36" height="32" rx="8" fill="#9333EA" stroke="#581C87" strokeWidth="2.4" />
          <rect x="22" y="30" width="20" height="11" rx="3" fill="#F3E8FF" stroke="#6B21A8" strokeWidth="1.8" />
        </svg>
      );

    case 'sneaker':
      return (
        <svg {...common}>
          {/* Athletic Running Sneaker */}
          <path d="M10 40c3-10 10-16 17-15l9 8h12a7 7 0 017 7v5H10z" fill="#0284C7" stroke="#075985" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="8" y="44" width="48" height="7" rx="3.5" fill="#FFFFFF" stroke="#475569" strokeWidth="2" />
          <path d="M27 27l5 5M31 24l5 5" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );

    case 'boot':
      return (
        <svg {...common}>
          {/* Rugged Safety / Leather Boot */}
          <path d="M18 13h16v23l14 5a5 5 0 014 5v5H16z" fill="#D97706" stroke="#78350F" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="15" y="47" width="38" height="7" rx="2.5" fill="#451A03" />
        </svg>
      );

    case 'sandal':
      return (
        <svg {...common}>
          {/* Open Safari Sandal / Akala */}
          <ellipse cx="32" cy="40" rx="22" ry="9" fill="#F97316" stroke="#7C2D12" strokeWidth="2.4" />
          <path d="M19 36c6-13 20-13 26 0" fill="none" stroke="#7C2D12" strokeWidth="5" strokeLinecap="round" />
        </svg>
      );

    case 'heel':
      return (
        <svg {...common}>
          {/* Formal Dress / School Shoe */}
          <path d="M11 23c6 12 15 17 28 19h12a4 4 0 014 4v4H32l-12-11v11h-6V23z" fill="#E11D48" stroke="#881337" strokeWidth="2.4" strokeLinejoin="round" />
        </svg>
      );

    case 'burger':
      return (
        <svg {...common}>
          {/* Layered Sesamed Burger */}
          <path d="M12 28c0-9 9-15 20-15s20 6 20 15H12z" fill="#F59E0B" stroke="#92400E" strokeWidth="2.4" />
          <rect x="10" y="29" width="44" height="5.5" rx="2.5" fill="#22C55E" />
          <rect x="10" y="35" width="44" height="7" rx="3" fill="#7C2D12" />
          <path d="M12 43h40v4a7 7 0 01-7 7H19a7 7 0 01-7-7v-4z" fill="#FBBF24" stroke="#92400E" strokeWidth="2.4" />
        </svg>
      );

    case 'pizza':
      return (
        <svg {...common}>
          {/* Pepperoni Pizza Slice */}
          <path d="M32 10L53 48c-12 6-30 6-42 0z" fill="#FBBF24" stroke="#B45309" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M13 45c12 5 26 5 38 0" stroke="#B45309" strokeWidth="6" strokeLinecap="round" />
          <circle cx="32" cy="27" r="4" fill="#DC2626" />
          <circle cx="25" cy="38" r="3.8" fill="#DC2626" />
          <circle cx="39" cy="38" r="3.8" fill="#DC2626" />
        </svg>
      );

    case 'chicken':
      return (
        <svg {...common}>
          {/* Roasted Drumstick / Nyama Choma */}
          <circle cx="27" cy="27" r="14" fill="#EA580C" stroke="#7C2D12" strokeWidth="2.4" />
          <path d="M36 34l14 13" stroke="#FEF3C7" strokeWidth="7" strokeLinecap="round" />
          <circle cx="51" cy="48" r="4.5" fill="#FDE68A" stroke="#92400E" strokeWidth="2" />
        </svg>
      );

    case 'fries':
      return (
        <svg {...common}>
          {/* Crispy Fries Carton */}
          <rect x="18" y="13" width="5.5" height="21" rx="2" fill="#FACC15" stroke="#A16207" strokeWidth="1.5" />
          <rect x="26" y="9" width="5.5" height="25" rx="2" fill="#FDE047" stroke="#A16207" strokeWidth="1.5" />
          <rect x="34" y="12" width="5.5" height="22" rx="2" fill="#FACC15" stroke="#A16207" strokeWidth="1.5" />
          <rect x="41" y="16" width="5.5" height="18" rx="2" fill="#EAB308" stroke="#A16207" strokeWidth="1.5" />
          <path d="M14 28h36l-4 25H18z" fill="#DC2626" stroke="#7F1D1D" strokeWidth="2.4" strokeLinejoin="round" />
        </svg>
      );

    case 'pastry':
      return (
        <svg {...common}>
          {/* Golden Flaky Samosa / Pastry */}
          <path d="M32 13L53 49H11z" fill="#F59E0B" stroke="#92400E" strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M26 32l6-6 6 6" stroke="#FEF3C7" strokeWidth="2.6" strokeLinecap="round" fill="none" />
        </svg>
      );

    case 'drink':
      return (
        <svg {...common}>
          {/* Chilled Cup with Straw */}
          <path d="M34 9l4 11" stroke="#EF4444" strokeWidth="3.5" strokeLinecap="round" />
          <path d="M19 20h26l-4 33H23z" fill="#38BDF8" stroke="#0369A1" strokeWidth="2.4" strokeLinejoin="round" />
          <ellipse cx="32" cy="20" rx="13" ry="3.5" fill="#E0F2FE" stroke="#0369A1" strokeWidth="2" />
        </svg>
      );

    case 'basket':
    default:
      return (
        <svg {...common}>
          {/* Vibrant Kenyan Market Basket */}
          <path d="M21 24l7-11M43 24l-7-11" stroke="#15803D" strokeWidth="4.2" strokeLinecap="round" />
          <path d="M10 24h44l-5 27H15z" fill="#22C55E" stroke="#14532D" strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M21 34h22M23 42h18" stroke="#DCFCE7" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );
  }
}

export const ProductThumbnail: React.FC<ProductThumbnailProps> = ({
  title,
  department,
  imageUrl,
  size = 'md',
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const visual = getProductVisual(title, department);
  const dims = SIZE_CLASSES[size];

  const validImageUrl =
    imageUrl &&
    !imgFailed &&
    (/^https?:\/\//i.test(imageUrl) || /^data:image\//i.test(imageUrl))
      ? imageUrl
      : null;

  return (
    <div
      title={`${title} · ${visual.label}`}
      className={`relative shrink-0 overflow-hidden border flex items-center justify-center ${dims.box} ${visual.frameClass} ${className}`}
    >
      {validImageUrl ? (
        <img
          src={validImageUrl}
          alt={title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        renderInlineProductSvg(visual.iconKey, dims.px)
      )}
    </div>
  );
};
