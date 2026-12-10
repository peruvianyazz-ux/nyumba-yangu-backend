import React, { useEffect, useState } from 'react';
import { Camera, Trash2, Upload } from 'lucide-react';
import { resolveApiUrl } from '../lib/api.ts';
import { compressProductPhotoHd } from '../lib/imageCompression.ts';
import { getProductVisual, type ProductIconKey } from '../lib/productVisuals.ts';
import { buildCanonicalProductKey, normalizeBarcode } from '../shared/canonicalProduct.ts';
import { CameraPhotoModal } from './CameraPhotoModal.tsx';

interface ProductThumbnailProps {
  title: string;
  department?: string | null;
  imageUrl?: string | null;
  size?: 'sm' | 'card' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES = {
  sm: { box: 'w-10 h-10 rounded-xl', px: 28 },
  card: { box: 'w-11 h-11 rounded-xl', px: 30 },
  md: { box: 'w-12 h-12 rounded-xl', px: 34 },
  lg: { box: 'w-14 h-14 rounded-xl', px: 38 },
};

export interface CategoryPastelPalette {
  bgHex: string;
  bgClass: string;
  ringHex: string;
  accentHex: string;
}

export function getCategoryPastelPalette(
  iconKey: ProductIconKey,
  department?: string | null
): CategoryPastelPalette {
  const dept = (department || '').toLowerCase();
  if (
    iconKey === 'soap' ||
    iconKey === 'tissue' ||
    iconKey === 'toothpaste' ||
    iconKey === 'diaper' ||
    iconKey === 'water' ||
    iconKey === 'milk' ||
    iconKey === 'drink' ||
    iconKey === 'fish' ||
    iconKey === 'phone' ||
    iconKey === 'tv_screen' ||
    iconKey === 'kettle' ||
    iconKey === 'transport_bus' ||
    iconKey === 'tile' ||
    dept.includes('electronic') ||
    dept.includes('isp') ||
    dept.includes('transport')
  ) {
    return {
      bgHex: '#E0F2FE',
      bgClass: 'bg-[#E0F2FE]',
      ringHex: '#BAE6FD',
      accentHex: '#0284C7',
    };
  }
  if (
    iconKey === 'tomato' ||
    iconKey === 'onion' ||
    iconKey === 'greens' ||
    iconKey === 'banana' ||
    iconKey === 'mango_fruit' ||
    iconKey === 'medicine' ||
    iconKey === 'tea' ||
    iconKey === 'jembe' ||
    iconKey === 'basket' ||
    dept.includes('produce') ||
    dept.includes('fresh') ||
    dept.includes('pharmacy')
  ) {
    return {
      bgHex: '#DCFCE7',
      bgClass: 'bg-[#DCFCE7]',
      ringHex: '#BBF7D0',
      accentHex: '#15803D',
    };
  }
  if (
    iconKey === 'shirt' ||
    iconKey === 'trousers' ||
    iconKey === 'dress' ||
    iconKey === 'jacket' ||
    iconKey === 'bag' ||
    iconKey === 'sneaker' ||
    iconKey === 'boot' ||
    iconKey === 'sandal' ||
    iconKey === 'heel' ||
    iconKey === 'watch_jewel' ||
    iconKey === 'service_scissors' ||
    iconKey === 'real_estate_home' ||
    dept.includes('fashion') ||
    dept.includes('clothes') ||
    dept.includes('cosmetic') ||
    dept.includes('lotion') ||
    dept.includes('salon')
  ) {
    return {
      bgHex: '#F3E8FF',
      bgClass: 'bg-[#F3E8FF]',
      ringHex: '#E9D5FF',
      accentHex: '#7E22CE',
    };
  }
  if (
    iconKey === 'burger' ||
    iconKey === 'pizza' ||
    iconKey === 'chicken' ||
    iconKey === 'fries' ||
    iconKey === 'pilau' ||
    iconKey === 'chapati' ||
    iconKey === 'pastry' ||
    iconKey === 'tea_coffee' ||
    iconKey === 'spice' ||
    iconKey === 'peanut_butter' ||
    iconKey === 'honey_jam' ||
    iconKey === 'gas' ||
    iconKey === 'sausage' ||
    iconKey === 'meat' ||
    iconKey === 'hammer' ||
    iconKey === 'drill' ||
    iconKey === 'timber' ||
    iconKey === 'lock' ||
    dept.includes('food') ||
    dept.includes('bakery') ||
    dept.includes('cafe') ||
    dept.includes('hardware')
  ) {
    return {
      bgHex: '#FFEDD5',
      bgClass: 'bg-[#FFEDD5]',
      ringHex: '#FED7AA',
      accentHex: '#C2410C',
    };
  }
  return {
    bgHex: '#FEF3C7',
    bgClass: 'bg-[#FEF3C7]',
    ringHex: '#FDE68A',
    accentHex: '#B45309',
  };
}

/**
 * Rich, multi-layered 120x90 category & product SVG illustrations rendered 100% client-side.
 * Zero Cloudflare R2 bandwidth and zero D1 reads.
 */
function renderStudioProductSvg(
  iconKey: ProductIconKey,
  title: string,
  department?: string | null
): React.ReactNode {
  const palette = getCategoryPastelPalette(iconKey, department);
  const lowerTitle = title.toLowerCase();
  const isLotionOrSerum = /\b(lotion|cream|vaseline|moisturiz|oil|serum|shampoo|conditioner|body|hair)\b/.test(
    lowerTitle
  );
  const isSnackPouch = /\b(crisp|chips|snack|biscuit|cookie|popcorn|nuts|cracker|sweet|candy)\b/.test(
    lowerTitle
  );
  const isGlassJar = /\b(jam|honey|peanut|butter|sauce|mayo|pickle|coffee|nescafe|coffee\s+jar)\b/.test(
    lowerTitle
  );
  const isSoapBar =
    iconKey === 'soap' &&
    !/\b(liquid|detergent|wash|bleach|jik|omo|persil|ariel|bottle|pump)\b/.test(lowerTitle);

  const effectiveVisual = isLotionOrSerum
    ? 'lotion_pump'
    : isSnackPouch
      ? 'snack_pouch'
      : isGlassJar && iconKey !== 'cooking_oil'
        ? 'checkered_jar'
        : isSoapBar
          ? 'soap_bar'
          : iconKey;

  const renderGraphic = (): React.ReactNode => {
    switch (effectiveVisual) {
      case 'snack_pouch':
        return (
          <g>
            {/* Layer 1: Ground shadow & decorative crunch arcs */}
            <ellipse cx="60" cy="79" rx="28" ry="4.5" fill="#D97706" opacity="0.16" />
            <circle cx="24" cy="24" r="5" fill="#FDE68A" />
            <circle cx="96" cy="27" r="4" fill="#FED7AA" />
            {/* Layer 2: Foil snack pouch silhouette */}
            <path
              d="M37 14h46l-3 8c3 12 3 32 0 44l3 8H37l3-8c-3-12-3-32 0-44l-3-8z"
              fill="#F59E0B"
              stroke="#92400E"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            {/* Top/bottom crimps */}
            <path d="M38 17h44M38 71h44" stroke="#B45309" strokeWidth="2" strokeDasharray="3 2" />
            {/* Layer 3: Inner warm cream label band + crisp waves */}
            <rect x="41" y="25" width="38" height="36" rx="6" fill="#FFFBEB" stroke="#D97706" strokeWidth="1.6" />
            <path d="M46 37c4-4 8 4 14 0s10 4 14 0" fill="none" stroke="#E03A26" strokeWidth="3.2" strokeLinecap="round" />
            <circle cx="52" cy="49" r="4.5" fill="#FBBF24" stroke="#B45309" strokeWidth="1.4" />
            <circle cx="65" cy="48" r="5.5" fill="#F59E0B" stroke="#B45309" strokeWidth="1.4" />
            {/* Layer 4: Specular highlight */}
            <path d="M43 24v38" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" opacity="0.55" />
          </g>
        );

      case 'soap_bar':
        return (
          <g>
            {/* Layer 1: Shadow & floating iridescent soap bubbles */}
            <ellipse cx="60" cy="75" rx="30" ry="5" fill="#0284C7" opacity="0.18" />
            <circle cx="26" cy="29" r="7.5" fill="#FFFFFF" stroke="#38BDF8" strokeWidth="1.8" />
            <circle cx="23.5" cy="26.5" r="2" fill="#BAE6FD" />
            <circle cx="92" cy="23" r="6" fill="#FFFFFF" stroke="#0EA5E9" strokeWidth="1.8" />
            <circle cx="97" cy="36" r="3.8" fill="#E0F2FE" stroke="#38BDF8" strokeWidth="1.5" />
            <circle cx="34" cy="18" r="3.5" fill="#BAE6FD" stroke="#0284C7" strokeWidth="1.3" />
            {/* Layer 2: Sculpted 3D soap bar base */}
            <rect x="27" y="39" width="66" height="31" rx="14" fill="#0284C7" stroke="#075985" strokeWidth="2.2" />
            {/* Layer 3: Sculpted upper bevel */}
            <rect x="27" y="31" width="66" height="29" rx="13" fill="#38BDF8" stroke="#0369A1" strokeWidth="2.2" />
            <rect x="36" y="37" width="48" height="17" rx="8.5" fill="#BAE6FD" stroke="#0284C7" strokeWidth="1.5" />
            {/* Layer 4: Glossy curved highlight */}
            <path d="M40 35c10-2 28-2 38 0" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" opacity="0.85" />
            <circle cx="60" cy="45.5" r="3.5" fill="#FFFFFF" opacity="0.7" />
          </g>
        );

      case 'lotion_pump':
        return (
          <g>
            {/* Layer 1: Ground shadow & botanical accent */}
            <ellipse cx="60" cy="79" rx="22" ry="4.5" fill="#7E22CE" opacity="0.16" />
            <circle cx="88" cy="34" r="6" fill="#E9D5FF" />
            <circle cx="31" cy="28" r="4.5" fill="#DDD6FE" />
            {/* Layer 2: Pump dispenser neck & nozzle */}
            <path d="M55 20h10v8H55z" fill="#E9D5FF" stroke="#6B21A8" strokeWidth="1.8" />
            <path d="M53 14h16c4 0 8 2 10 5l-5 2c-2-1-4-2-7-2H53v-5z" fill="#9333EA" stroke="#581C87" strokeWidth="1.8" strokeLinejoin="round" />
            <rect x="57" y="16" width="6" height="5" fill="#6B21A8" />
            {/* Layer 3: Bottle body */}
            <path
              d="M42 32c0-4 5-7 12-7h12c7 0 12 3 12 7v37c0 5-4 8-10 8H52c-6 0-10-3-10-8V32z"
              fill="#C084FC"
              stroke="#6B21A8"
              strokeWidth="2.2"
            />
            <rect x="46" y="38" width="28" height="27" rx="5" fill="#FAF5FF" stroke="#9333EA" strokeWidth="1.6" />
            {/* Layer 4: Droplet emblem & specular streak */}
            <path d="M60 44c3.5 4.2 5.5 6.8 5.5 9.2a5.5 5.5 0 01-11 0c0-2.4 2-5 5.5-9.2z" fill="#A855F7" />
            <path d="M45 34v32" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" opacity="0.65" />
          </g>
        );

      case 'checkered_jar':
      case 'honey_jam':
      case 'peanut_butter':
        return (
          <g>
            {/* Layer 1: Shadow & warm accent */}
            <ellipse cx="60" cy="79" rx="25" ry="4.5" fill="#B45309" opacity="0.16" />
            {/* Layer 2: Glass jar body */}
            <rect x="37" y="27" width="46" height="49" rx="11" fill="#FDE68A" stroke="#92400E" strokeWidth="2.2" />
            <rect x="40" y="31" width="40" height="41" rx="8" fill="#F59E0B" opacity="0.72" />
            {/* Layer 3: Checkered gingham lid */}
            <rect x="39" y="14" width="42" height="12" rx="4" fill="#FFFFFF" stroke="#991B1B" strokeWidth="2" />
            <rect x="41" y="15.5" width="7.5" height="4.5" fill="#E03A26" />
            <rect x="56" y="15.5" width="7.5" height="4.5" fill="#E03A26" />
            <rect x="71" y="15.5" width="7.5" height="4.5" fill="#E03A26" />
            <rect x="48.5" y="20" width="7.5" height="4.5" fill="#E03A26" />
            <rect x="63.5" y="20" width="7.5" height="4.5" fill="#E03A26" />
            {/* Layer 4: Cream front label & glass gloss */}
            <rect x="43" y="38" width="34" height="24" rx="4" fill="#FFFBEB" stroke="#B45309" strokeWidth="1.6" />
            <circle cx="56" cy="50" r="4.5" fill="#D97706" />
            <circle cx="64" cy="50" r="4.5" fill="#B45309" />
            <path d="M41 33v32" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" opacity="0.7" />
          </g>
        );

      case 'rice':
      case 'pilau':
      case 'beans':
        return (
          <g>
            {/* Layer 1: Shadow & rising steam wisps */}
            <ellipse cx="60" cy="77" rx="30" ry="5" fill="#9A3412" opacity="0.16" />
            <path d="M46 13c0 4 4 5 4 9M60 10c0 4 4 5 4 9M74 13c0 4 4 5 4 9" stroke="#94A3B8" strokeWidth="2.6" strokeLinecap="round" fill="none" />
            {/* Layer 2: Mound of grains/meal */}
            <path d="M29 45c0-13 13-21 31-21s31 8 31 21H29z" fill={effectiveVisual === 'beans' ? '#FDE047' : '#FFFBEB'} stroke="#B45309" strokeWidth="2.2" />
            {/* Grain details */}
            <ellipse cx="48" cy="36" rx="4" ry="2.2" transform="rotate(-18 48 36)" fill={effectiveVisual === 'beans' ? '#EAB308' : '#FFFFFF'} stroke="#CBD5E1" strokeWidth="1" />
            <ellipse cx="62" cy="32" rx="4" ry="2.2" transform="rotate(15 62 32)" fill={effectiveVisual === 'beans' ? '#FACC15' : '#FFFFFF'} stroke="#CBD5E1" strokeWidth="1" />
            <ellipse cx="73" cy="38" rx="4" ry="2.2" transform="rotate(24 73 38)" fill={effectiveVisual === 'beans' ? '#CA8A04' : '#FFFFFF'} stroke="#CBD5E1" strokeWidth="1" />
            {effectiveVisual === 'pilau' && (
              <>
                <circle cx="54" cy="40" r="2.6" fill="#16A34A" />
                <circle cx="67" cy="40" r="2.6" fill="#B45309" />
              </>
            )}
            {/* Layer 3: Steaming vermilion/terracotta bowl */}
            <path d="M24 45h72c0 17-14 29-36 29S24 62 24 45z" fill={effectiveVisual === 'beans' ? '#C2410C' : '#E03A26'} stroke="#7C2D12" strokeWidth="2.4" strokeLinejoin="round" />
            <rect x="44" y="72" width="32" height="5" rx="2.5" fill="#7C2D12" />
            {/* Layer 4: Decorative bowl stripe & rim highlight */}
            <path d="M32 53h56" stroke="#FEF3C7" strokeWidth="2.6" strokeLinecap="round" />
            <path d="M28 48h64" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" opacity="0.45" />
          </g>
        );

      case 'flour':
        return (
          <g>
            <ellipse cx="60" cy="79" rx="24" ry="4.5" fill="#92400E" opacity="0.16" />
            <path d="M43 13h34l-4 8h9c6 0 10 6 10 17v27c0 7-5 11-12 11H40c-7 0-12-4-12-11V38c0-11 4-17 10-17h9l-4-8z" fill="#FFFFFF" stroke="#B45309" strokeWidth="2.2" strokeLinejoin="round" />
            <rect x="41" y="18" width="38" height="7" rx="3" fill="#F59E0B" stroke="#92400E" strokeWidth="1.6" />
            <rect x="36" y="32" width="48" height="34" rx="6" fill="#FFFBEB" stroke="#F59E0B" strokeWidth="2" />
            <path d="M60 59V39" stroke="#B45309" strokeWidth="2.2" strokeLinecap="round" />
            <ellipse cx="54.5" cy="44" rx="4" ry="2.2" transform="rotate(-30 54.5 44)" fill="#F59E0B" />
            <ellipse cx="65.5" cy="44" rx="4" ry="2.2" transform="rotate(30 65.5 44)" fill="#F59E0B" />
            <ellipse cx="54.5" cy="51.5" rx="4" ry="2.2" transform="rotate(-30 54.5 51.5)" fill="#D97706" />
            <ellipse cx="65.5" cy="51.5" rx="4" ry="2.2" transform="rotate(30 65.5 51.5)" fill="#D97706" />
            <path d="M33 34v28" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" opacity="0.7" />
          </g>
        );

      case 'cooking_oil':
        return (
          <g>
            <ellipse cx="60" cy="79" rx="24" ry="4.5" fill="#B45309" opacity="0.16" />
            <rect x="50" y="10" width="20" height="8" rx="3" fill="#E03A26" stroke="#991B1B" strokeWidth="2" />
            <path d="M37 28c0-7 5-11 12-11h22c7 0 12 4 12 11v38c0 7-5 11-12 11H49c-7 0-12-4-12-11V28z" fill="#FBBF24" stroke="#B45309" strokeWidth="2.3" />
            <rect x="65" y="25" width="9" height="17" rx="4" fill="#FEF3C7" stroke="#B45309" strokeWidth="1.8" />
            <path d="M55 41c5 6 7.5 10 7.5 13.5a7.5 7.5 0 01-15 0c0-3.5 2.5-7.5 7.5-13.5z" fill="#FEF08A" stroke="#D97706" strokeWidth="1.8" />
            <path d="M43 31v32" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" opacity="0.6" />
          </g>
        );

      case 'milk':
        return (
          <g>
            <ellipse cx="60" cy="79" rx="22" ry="4.5" fill="#1D4ED8" opacity="0.16" />
            <rect x="44" y="10" width="32" height="7" rx="2" fill="#2563EB" stroke="#1E40AF" strokeWidth="1.8" />
            <path d="M44 17h32l8 12v46H36V29l8-12z" fill="#FFFFFF" stroke="#1D4ED8" strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M36 29h48" stroke="#1D4ED8" strokeWidth="2" />
            <rect x="38" y="38" width="44" height="24" fill="#3B82F6" />
            <path d="M60 42c4.5 5 6.5 8 6.5 10.8a6.5 6.5 0 01-13 0c0-2.8 2-5.8 6.5-10.8z" fill="#EFF6FF" />
            <path d="M41 32v38" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" opacity="0.65" />
          </g>
        );

      case 'soap':
        return (
          <g>
            <ellipse cx="60" cy="79" rx="23" ry="4.5" fill="#0284C7" opacity="0.16" />
            <circle cx="88" cy="24" r="5" fill="#FFFFFF" stroke="#0284C7" strokeWidth="1.6" />
            <circle cx="95" cy="34" r="3.2" fill="#BAE6FD" stroke="#0284C7" strokeWidth="1.4" />
            <rect x="48" y="11" width="24" height="10" rx="3" fill="#0284C7" stroke="#075985" strokeWidth="2" />
            <rect x="37" y="21" width="46" height="54" rx="11" fill="#38BDF8" stroke="#0369A1" strokeWidth="2.2" />
            <rect x="42" y="33" width="36" height="28" rx="6" fill="#E0F2FE" stroke="#0284C7" strokeWidth="1.8" />
            <circle cx="60" cy="47" r="7" fill="#0EA5E9" />
            <path d="M42 26v42" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" opacity="0.65" />
          </g>
        );

      case 'tomato':
      case 'greens':
      case 'onion':
      case 'potato':
      case 'banana':
      case 'mango_fruit':
        return (
          <g>
            <ellipse cx="60" cy="79" rx="28" ry="4.5" fill="#15803D" opacity="0.16" />
            <g transform="translate(28, 12) scale(1)">
              {renderInlineProductSvg(iconKey, 64)}
            </g>
          </g>
        );

      default:
        return (
          <g>
            <ellipse cx="60" cy="78" rx="26" ry="4.5" fill={palette.accentHex} opacity="0.16" />
            <g transform="translate(28, 12)">{renderInlineProductSvg(iconKey, 64)}</g>
          </g>
        );
    }
  };

  return (
    <svg
      viewBox="0 0 120 90"
      className="w-full h-full max-w-[132px] max-h-[98px] select-none"
      aria-hidden="true"
    >
      {/* Layer 0: Pastel rounded category card backdrop */}
      <rect
        x="4"
        y="4"
        width="112"
        height="82"
        rx="16"
        fill={palette.bgHex}
        stroke={palette.ringHex}
        strokeWidth="1.5"
      />
      <circle cx="20" cy="18" r="10" fill="#FFFFFF" opacity="0.45" />
      <circle cx="99" cy="71" r="12" fill="#FFFFFF" opacity="0.38" />
      {renderGraphic()}
    </svg>
  );
}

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
          {/* Crisp White & Warm-Gold 2kg Flour Packet with Rolled Top Seal & Wheat Emblem */}
          <path
            d="M21 10h22l-3 6h6c5 0 8 5 8 13v18c0 6-4 9-10 9H20c-6 0-10-3-10-9V29c0-8 3-13 8-13h6l-3-6z"
            fill="#FFFFFF"
            stroke="#B45309"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <rect x="20" y="14" width="24" height="5.5" rx="2.5" fill="#F59E0B" stroke="#92400E" strokeWidth="1.8" />
          <rect x="16" y="25" width="32" height="24" rx="5" fill="#FFFBEB" stroke="#F59E0B" strokeWidth="2" />
          <path d="M32 45V30" stroke="#B45309" strokeWidth="2.2" strokeLinecap="round" />
          <ellipse cx="28" cy="34" rx="3" ry="1.8" transform="rotate(-30 28 34)" fill="#F59E0B" />
          <ellipse cx="36" cy="34" rx="3" ry="1.8" transform="rotate(30 36 34)" fill="#F59E0B" />
          <ellipse cx="28" cy="39.5" rx="3" ry="1.8" transform="rotate(-30 28 39.5)" fill="#D97706" />
          <ellipse cx="36" cy="39.5" rx="3" ry="1.8" transform="rotate(30 36 39.5)" fill="#D97706" />
        </svg>
      );

    case 'rice':
      return (
        <svg {...common}>
          {/* Red & Cream Rice Sack / Steaming Bowl with White Rice Grains */}
          <path d="M22 11c0 3 3 4 3 7M32 8c0 3 3 4 3 7M42 11c0 3 3 4 3 7" stroke="#94A3B8" strokeWidth="2.4" strokeLinecap="round" fill="none" />
          <path d="M13 33c0-10 8-15 19-15s19 5 19 15H13z" fill="#FFFBEB" stroke="#D97706" strokeWidth="2" />
          <ellipse cx="25" cy="26" rx="2.5" ry="1.2" transform="rotate(-20 25 26)" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="0.9" />
          <ellipse cx="35" cy="24" rx="2.5" ry="1.2" transform="rotate(20 35 24)" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="0.9" />
          <ellipse cx="31" cy="29" rx="2.7" ry="1.2" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="0.9" />
          <path d="M10 33h44c0 12-9 20-22 20S10 45 10 33z" fill="#DC2626" stroke="#991B1B" strokeWidth="2.4" />
          <rect x="22" y="53" width="20" height="4" rx="2" fill="#991B1B" />
          <path d="M16 39h32" stroke="#FEF3C7" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      );

    case 'beans':
      return (
        <svg {...common}>
          {/* Warm Terracotta Bowl / Sack Filled with Oval Golden-Yellow Beans */}
          <path d="M14 28c0-9 8-14 18-14s18 5 18 14H14z" fill="#FEF3C7" stroke="#9A3412" strokeWidth="2.2" />
          <ellipse cx="23" cy="24" rx="4.4" ry="2.8" transform="rotate(-20 23 24)" fill="#FACC15" stroke="#A16207" strokeWidth="1.3" />
          <ellipse cx="32" cy="21" rx="4.4" ry="2.8" transform="rotate(15 32 21)" fill="#EAB308" stroke="#A16207" strokeWidth="1.3" />
          <ellipse cx="40" cy="25" rx="4.4" ry="2.8" transform="rotate(25 40 25)" fill="#FDE047" stroke="#A16207" strokeWidth="1.3" />
          <ellipse cx="29" cy="27" rx="4.4" ry="2.8" fill="#FACC15" stroke="#854D0E" strokeWidth="1.3" />
          <path d="M10 30h44c0 13-9 22-22 22S10 43 10 30z" fill="#C2410C" stroke="#7C2D12" strokeWidth="2.4" />
          <path d="M16 37h32" stroke="#FDBA74" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );

    case 'sugar':
      return (
        <svg {...common}>
          <rect x="11" y="11" width="32" height="39" rx="6" fill="#EFF6FF" stroke="#1D4ED8" strokeWidth="2.4" />
          <rect x="16" y="19" width="22" height="14" rx="3" fill="#3B82F6" />
          <path d="M20 26h14" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
          <rect x="33" y="38" width="13" height="13" rx="2.5" fill="#FFFFFF" stroke="#64748B" strokeWidth="2" />
          <rect x="42" y="42" width="13" height="13" rx="2.5" fill="#F8FAFC" stroke="#475569" strokeWidth="2" />
        </svg>
      );

    case 'salt':
      return (
        <svg {...common}>
          {/* Classic Salt Shaker & Pouch */}
          <path d="M23 14c0-3 4-5 9-5s9 2 9 5v4H23v-4z" fill="#94A3B8" stroke="#334155" strokeWidth="2.2" />
          <path d="M18 18h28l4 33a4 4 0 01-4 4H18a4 4 0 01-4-4l4-33z" fill="#F8FAFC" stroke="#0284C7" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="21" y="29" width="22" height="14" rx="3" fill="#0EA5E9" />
          <circle cx="29" cy="13" r="1.2" fill="#1E293B" />
          <circle cx="35" cy="13" r="1.2" fill="#1E293B" />
        </svg>
      );

    case 'cooking_oil':
      return (
        <svg {...common}>
          {/* Yellow Cooking Oil Bottle & Jerrycan */}
          <rect x="25" y="7" width="14" height="6" rx="2" fill="#EF4444" stroke="#991B1B" strokeWidth="2" />
          <path d="M16 21c0-5 4-8 9-8h14c5 0 9 3 9 8v27c0 5-4 8-9 8H25c-5 0-9-3-9-8V21z" fill="#FBBF24" stroke="#B45309" strokeWidth="2.5" />
          <rect x="36" y="19" width="6.5" height="12" rx="3" fill="#FFFBEB" stroke="#B45309" strokeWidth="1.8" />
          <path d="M28 31c3.5 4.5 5.5 7.5 5.5 10a5.5 5.5 0 01-11 0c0-2.5 2-5.5 5.5-10z" fill="#FEF08A" stroke="#D97706" strokeWidth="1.6" />
        </svg>
      );

    case 'milk':
      return (
        <svg {...common}>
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
          <path d="M12 27c0-9 8-15 20-15s20 6 20 15v20c0 4-3 7-7 7H19c-4 0-7-3-7-7V27z" fill="#D97706" stroke="#78350F" strokeWidth="2.5" />
          <path d="M17 28c0-6 6-10 15-10s15 4 15 10v17c0 2-2 4-4 4H21c-2 0-4-2-4-4V28z" fill="#FEF3C7" />
          <path d="M25 27v16M32 25v18M39 27v16" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" opacity="0.65" />
        </svg>
      );

    case 'egg':
      return (
        <svg {...common}>
          <ellipse cx="20" cy="30" rx="10" ry="14" fill="#FEF3C7" stroke="#B45309" strokeWidth="2.2" />
          <ellipse cx="44" cy="30" rx="10" ry="14" fill="#FDE68A" stroke="#B45309" strokeWidth="2.2" />
          <ellipse cx="32" cy="27" rx="11" ry="15" fill="#FFFBEB" stroke="#92400E" strokeWidth="2.4" />
          <path d="M9 39h46l-4 14H13l-4-14z" fill="#94A3B8" stroke="#475569" strokeWidth="2.2" strokeLinejoin="round" />
        </svg>
      );

    case 'tea':
      return (
        <svg {...common}>
          {/* Emerald-Green Tea Leaves Box with Green Tea Leaf Emblem */}
          <rect x="13" y="13" width="38" height="41" rx="6" fill="#10B981" stroke="#065F46" strokeWidth="2.4" />
          <path d="M13 21h38" stroke="#047857" strokeWidth="2.2" />
          <rect x="18" y="25" width="28" height="23" rx="4" fill="#ECFDF5" stroke="#059669" strokeWidth="1.8" />
          <path
            d="M25 41c0-8 6-12 14-12 0 8-5 13-14 12z"
            fill="#16A34A"
            stroke="#14532D"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M25 41l10-9" stroke="#DCFCE7" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );

    case 'tea_coffee':
      return (
        <svg {...common}>
          <path d="M23 11c0 3 3 3 3 6M32 9c0 3 3 3 3 6" stroke="#94A3B8" strokeWidth="2.4" strokeLinecap="round" fill="none" />
          <path d="M14 23h28v17c0 8-6 14-14 14s-14-6-14-14V23z" fill="#B45309" stroke="#78350F" strokeWidth="2.5" />
          <path d="M42 26h6a6 6 0 010 12h-6" fill="none" stroke="#78350F" strokeWidth="4" />
          <ellipse cx="28" cy="23" rx="14" ry="3.5" fill="#78350F" />
          <rect x="22" y="31" width="12" height="10" rx="2" fill="#FEF3C7" />
        </svg>
      );

    case 'noodles':
      return (
        <svg {...common}>
          <rect x="13" y="13" width="38" height="38" rx="7" fill="#FDE047" stroke="#CA8A04" strokeWidth="2.4" />
          <path d="M19 26c4-4 8 4 13 0s9 4 13 0M19 34c4-4 8 4 13 0s9 4 13 0M19 42c4-4 8 4 13 0s9 4 13 0" fill="none" stroke="#DC2626" strokeWidth="3" strokeLinecap="round" />
          <rect x="20" y="17" width="24" height="5" rx="2" fill="#DC2626" />
        </svg>
      );

    case 'spice':
      return (
        <svg {...common}>
          <rect x="21" y="9" width="22" height="8" rx="2.5" fill="#DC2626" stroke="#7F1D1D" strokeWidth="2" />
          <rect x="17" y="17" width="30" height="36" rx="7" fill="#FCA5A5" stroke="#991B1B" strokeWidth="2.4" />
          <rect x="21" y="25" width="22" height="17" rx="3" fill="#FFFBEB" stroke="#B45309" strokeWidth="1.6" />
          <circle cx="32" cy="33.5" r="4" fill="#EA580C" />
        </svg>
      );

    case 'peanut_butter':
      return (
        <svg {...common}>
          {/* Amber Peanut Butter Jar with Brown Lid & Peanut Icon */}
          <rect x="20" y="8" width="24" height="8" rx="2.5" fill="#78350F" stroke="#451A03" strokeWidth="2" />
          <rect x="15" y="16" width="34" height="38" rx="9" fill="#F59E0B" stroke="#92400E" strokeWidth="2.4" />
          <rect x="19" y="24" width="26" height="20" rx="3.5" fill="#FFFBEB" stroke="#B45309" strokeWidth="1.6" />
          <ellipse cx="29" cy="34" rx="4.2" ry="3.3" fill="#D97706" stroke="#78350F" strokeWidth="1.4" />
          <ellipse cx="35" cy="34" rx="4.2" ry="3.3" fill="#B45309" stroke="#78350F" strokeWidth="1.4" />
        </svg>
      );

    case 'honey_jam':
      return (
        <svg {...common}>
          <rect x="21" y="9" width="22" height="7" rx="2.5" fill="#F59E0B" stroke="#78350F" strokeWidth="2" />
          <rect x="16" y="16" width="32" height="37" rx="9" fill="#FBBF24" stroke="#92400E" strokeWidth="2.4" />
          <rect x="21" y="27" width="22" height="14" rx="3" fill="#FFFBEB" />
          <path d="M27 34h10" stroke="#B45309" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      );

    case 'water':
      return (
        <svg {...common}>
          <rect x="26" y="7" width="12" height="5" rx="2" fill="#0284C7" stroke="#075985" strokeWidth="1.8" />
          <path d="M24 12h16l4 10v28a5 5 0 01-5 5H25a5 5 0 01-5-5V22l4-10z" fill="#E0F2FE" stroke="#0284C7" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="21" y="27" width="22" height="13" fill="#0EA5E9" />
          <path d="M32 30c2.5 3 4 4.8 4 6.5a4 4 0 01-8 0c0-1.7 1.5-3.5 4-6.5z" fill="#FFFFFF" />
        </svg>
      );

    case 'tomato':
      return (
        <svg {...common}>
          <circle cx="32" cy="36" r="18" fill="#EF4444" stroke="#991B1B" strokeWidth="2.5" />
          <ellipse cx="25" cy="30" rx="4" ry="2.5" transform="rotate(-30 25 30)" fill="#FCA5A5" />
          <path d="M32 14c-3 5-10 6-10 6s6 3 10 6c4-3 10-6 10-6s-7-1-10-6z" fill="#22C55E" stroke="#15803D" strokeWidth="2" strokeLinejoin="round" />
          <path d="M32 10v8" stroke="#15803D" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );

    case 'onion':
      return (
        <svg {...common}>
          <path d="M32 11l-3 7c-10 4-16 12-16 21 0 9 8 15 19 15s19-6 19-15c0-9-6-17-16-21l-3-7z" fill="#A855F7" stroke="#6B21A8" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M32 18c-5 7-8 15-8 22 0 6 3 11 8 14M32 18c5 7 8 15 8 22 0 6-3 11-8 14" fill="none" stroke="#E9D5FF" strokeWidth="2" />
        </svg>
      );

    case 'potato':
      return (
        <svg {...common}>
          <ellipse cx="26" cy="34" rx="16" ry="12" transform="rotate(-18 26 34)" fill="#D97706" stroke="#78350F" strokeWidth="2.4" />
          <ellipse cx="40" cy="38" rx="14" ry="10" transform="rotate(14 40 38)" fill="#F59E0B" stroke="#78350F" strokeWidth="2.4" />
          <circle cx="22" cy="32" r="1.4" fill="#78350F" />
          <circle cx="43" cy="36" r="1.4" fill="#78350F" />
          <circle cx="37" cy="41" r="1.4" fill="#78350F" />
        </svg>
      );

    case 'greens':
      return (
        <svg {...common}>
          <ellipse cx="24" cy="28" rx="11" ry="15" transform="rotate(-20 24 28)" fill="#22C55E" stroke="#14532D" strokeWidth="2.3" />
          <ellipse cx="40" cy="28" rx="11" ry="15" transform="rotate(20 40 28)" fill="#16A34A" stroke="#14532D" strokeWidth="2.3" />
          <ellipse cx="32" cy="25" rx="11" ry="16" fill="#4ADE80" stroke="#14532D" strokeWidth="2.3" />
          <path d="M32 16v37" stroke="#DCFCE7" strokeWidth="2.8" strokeLinecap="round" />
          <rect x="26" y="44" width="12" height="5" rx="2" fill="#F59E0B" />
        </svg>
      );

    case 'banana':
      return (
        <svg {...common}>
          <path d="M13 44c14 5 32-4 37-26 4 13-3 31-22 34-8 1-15-3-15-8z" fill="#FACC15" stroke="#A16207" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M18 37c11 3 23-3 28-17" fill="none" stroke="#FEF08A" strokeWidth="3" strokeLinecap="round" />
          <path d="M47 13l5 3" stroke="#713F12" strokeWidth="4" strokeLinecap="round" />
        </svg>
      );

    case 'mango_fruit':
      return (
        <svg {...common}>
          <path d="M34 14c10 0 16 8 15 19-1 12-11 20-21 20-8 0-13-6-12-14 1-11 8-25 18-25z" fill="#F97316" stroke="#9A3412" strokeWidth="2.4" />
          <ellipse cx="27" cy="36" rx="5" ry="9" transform="rotate(20 27 36)" fill="#FACC15" opacity="0.85" />
          <path d="M35 14c2-4 7-5 11-3-3 4-7 5-11 3z" fill="#22C55E" stroke="#14532D" strokeWidth="1.8" />
        </svg>
      );

    case 'meat':
      return (
        <svg {...common}>
          <ellipse cx="32" cy="34" rx="21" ry="15" fill="#EF4444" stroke="#991B1B" strokeWidth="2.5" />
          <ellipse cx="26" cy="32" rx="7" ry="4.5" fill="#FECDD3" />
          <circle cx="26" cy="32" r="2.5" fill="#FFFFFF" stroke="#991B1B" strokeWidth="1.5" />
          <path d="M39 28c3 2 5 6 4 10" stroke="#FECDD3" strokeWidth="2.5" strokeLinecap="round" fill="none" />
        </svg>
      );

    case 'fish':
      return (
        <svg {...common}>
          <path d="M46 32l10-10v20l-10-10z" fill="#0284C7" stroke="#075985" strokeWidth="2.2" strokeLinejoin="round" />
          <ellipse cx="29" cy="32" rx="19" ry="12" fill="#38BDF8" stroke="#075985" strokeWidth="2.4" />
          <circle cx="18" cy="30" r="2.2" fill="#0F172A" />
          <path d="M25 26c2 4 2 8 0 12" stroke="#E0F2FE" strokeWidth="2.2" strokeLinecap="round" fill="none" />
        </svg>
      );

    case 'sausage':
      return (
        <svg {...common}>
          <path d="M16 42c-2-12 6-22 18-24 6-1 11 1 14 5" fill="none" stroke="#EA580C" strokeWidth="11" strokeLinecap="round" />
          <path d="M22 47c0-10 8-18 20-18" fill="none" stroke="#C2410C" strokeWidth="10" strokeLinecap="round" />
          <path d="M22 25l4 4M35 19l3 5" stroke="#FDE68A" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );

    case 'soap':
      return (
        <svg {...common}>
          <rect x="24" y="9" width="16" height="8" rx="2.5" fill="#0284C7" stroke="#075985" strokeWidth="2" />
          <rect x="16" y="17" width="32" height="38" rx="8" fill="#38BDF8" stroke="#0369A1" strokeWidth="2.4" />
          <circle cx="32" cy="36" r="8" fill="#E0F2FE" stroke="#0284C7" strokeWidth="2" />
          <circle cx="48" cy="18" r="4" fill="#BAE6FD" stroke="#0284C7" strokeWidth="1.5" />
          <circle cx="52" cy="27" r="2.5" fill="#E0F2FE" stroke="#0284C7" strokeWidth="1.2" />
        </svg>
      );

    case 'tissue':
      return (
        <svg {...common}>
          <ellipse cx="32" cy="19" rx="18" ry="7" fill="#FFFFFF" stroke="#64748B" strokeWidth="2.2" />
          <path d="M14 19v25c0 4 8 7 18 7s18-3 18-7V19" fill="#F8FAFC" stroke="#64748B" strokeWidth="2.2" />
          <ellipse cx="32" cy="19" rx="6" ry="2.5" fill="#94A3B8" />
          <path d="M50 28v17l-10 5" fill="#E2E8F0" stroke="#64748B" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      );

    case 'toothpaste':
      return (
        <svg {...common}>
          <path d="M13 42l25-25 11 11-25 25-11-11z" fill="#0EA5E9" stroke="#0369A1" strokeWidth="2.2" strokeLinejoin="round" />
          <rect x="41" y="12" width="10" height="8" rx="2" transform="rotate(45 41 12)" fill="#FFFFFF" stroke="#0369A1" strokeWidth="2" />
          <path d="M23 36l8-8" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" />
        </svg>
      );

    case 'diaper':
      return (
        <svg {...common}>
          <rect x="12" y="13" width="40" height="39" rx="8" fill="#BAE6FD" stroke="#0284C7" strokeWidth="2.4" />
          <path d="M12 24h40" stroke="#0284C7" strokeWidth="2.4" />
          <circle cx="32" cy="38" r="8" fill="#FFFFFF" stroke="#0284C7" strokeWidth="2" />
          <path d="M29 38h6M32 35v6" stroke="#16A34A" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );

    case 'medicine':
      return (
        <svg {...common}>
          <path d="M24 15v-4a4 4 0 014-4h8a4 4 0 014 4v4" fill="none" stroke="#15803D" strokeWidth="3" />
          <rect x="11" y="15" width="42" height="38" rx="9" fill="#22C55E" stroke="#14532D" strokeWidth="2.5" />
          <path d="M32 23v22M21 34h22" stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" />
        </svg>
      );

    case 'gas':
      return (
        <svg {...common}>
          <path d="M23 18v-7h18v7" fill="none" stroke="#334155" strokeWidth="4" strokeLinejoin="round" />
          <rect x="29" y="12" width="6" height="5" fill="#F59E0B" />
          <rect x="16" y="18" width="32" height="37" rx="10" fill="#F97316" stroke="#9A3412" strokeWidth="2.5" />
          <path d="M32 27c4 4 6 7 6 10a6 6 0 01-12 0c0-3 2-6 6-10z" fill="#FEF08A" />
        </svg>
      );

    case 'cement':
      return (
        <svg {...common}>
          <rect x="12" y="9" width="40" height="46" rx="7" fill="#64748B" stroke="#1E293B" strokeWidth="2.5" />
          <rect x="16" y="19" width="32" height="17" rx="3" fill="#F59E0B" stroke="#92400E" strokeWidth="1.8" />
          <path d="M21 26h22M21 31h14" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M18 44h28" stroke="#CBD5E1" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );

    case 'mabati':
      return (
        <svg {...common}>
          <rect x="8" y="14" width="48" height="36" rx="5" fill="#DC2626" stroke="#7F1D1D" strokeWidth="2.5" />
          <path d="M16 14v36M24 14v36M32 14v36M40 14v36M48 14v36" stroke="#FCA5A5" strokeWidth="2.5" />
          <path d="M8 24h48" stroke="#FFFFFF" strokeWidth="2" opacity="0.45" />
        </svg>
      );

    case 'steel':
      return (
        <svg {...common}>
          <path d="M11 47L47 11" stroke="#475569" strokeWidth="7" strokeLinecap="round" />
          <path d="M19 53L53 19" stroke="#64748B" strokeWidth="6" strokeLinecap="round" />
          <path d="M21 37l5 5M29 29l5 5M37 21l5 5" stroke="#E2E8F0" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );

    case 'nails':
      return (
        <svg {...common}>
          <rect x="14" y="12" width="12" height="4" rx="1.5" fill="#475569" stroke="#0F172A" strokeWidth="1.5" />
          <path d="M20 16v33l-2 4-2-4V16" fill="#94A3B8" stroke="#1E293B" strokeWidth="1.8" />
          <rect x="31" y="18" width="12" height="4" rx="1.5" fill="#475569" stroke="#0F172A" strokeWidth="1.5" />
          <path d="M37 22v28l-2 4-2-4V22" fill="#CBD5E1" stroke="#1E293B" strokeWidth="1.8" />
          <rect x="44" y="14" width="10" height="4" rx="1.5" fill="#475569" stroke="#0F172A" strokeWidth="1.5" />
          <path d="M49 18v27l-2 4-2-4V18" fill="#94A3B8" stroke="#1E293B" strokeWidth="1.8" />
        </svg>
      );

    case 'timber':
      return (
        <svg {...common}>
          <rect x="9" y="15" width="46" height="15" rx="4" fill="#D97706" stroke="#78350F" strokeWidth="2.4" />
          <rect x="11" y="33" width="44" height="15" rx="4" fill="#B45309" stroke="#78350F" strokeWidth="2.4" />
          <path d="M16 22h20M24 40h22" stroke="#FDE68A" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );

    case 'paint':
      return (
        <svg {...common}>
          {/* Colorful Paint Bucket with Dripping Brush */}
          <rect x="13" y="22" width="31" height="32" rx="5" fill="#2563EB" stroke="#1E3A8A" strokeWidth="2.4" />
          <rect x="10" y="17" width="37" height="7" rx="3" fill="#E2E8F0" stroke="#475569" strokeWidth="2" />
          <path d="M18 24v10a3.5 3.5 0 007 0V24h6v7a3.5 3.5 0 007 0v-7z" fill="#FACC15" stroke="#CA8A04" strokeWidth="1.5" />
          <path d="M44 25c5 0 7 4 7 9s-2 9-7 9" fill="none" stroke="#64748B" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M38 11l7-4 5 7-7 4z" fill="#D97706" stroke="#78350F" strokeWidth="1.8" strokeLinejoin="round" />
          <rect x="33" y="11" width="9" height="8" rx="2" fill="#EC4899" stroke="#831843" strokeWidth="1.8" />
        </svg>
      );

    case 'pipe':
      return (
        <svg {...common}>
          <path d="M13 22h24a11 11 0 0111 11v17" fill="none" stroke="#16A34A" strokeWidth="12" strokeLinecap="round" />
          <rect x="8" y="14" width="8" height="16" rx="2.5" fill="#14532D" />
          <rect x="40" y="45" width="16" height="8" rx="2.5" fill="#14532D" />
        </svg>
      );

    case 'tank':
      return (
        <svg {...common}>
          <rect x="22" y="8" width="20" height="7" rx="2.5" fill="#475569" stroke="#0F172A" strokeWidth="2" />
          <rect x="14" y="14" width="36" height="41" rx="8" fill="#1E293B" stroke="#0F172A" strokeWidth="2.5" />
          <path d="M14 26h36M14 39h36" stroke="#64748B" strokeWidth="2.6" />
          <circle cx="32" cy="32.5" r="4" fill="#38BDF8" />
        </svg>
      );

    case 'drill':
      return (
        <svg {...common}>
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
          {/* Steel Claw Hammer with Yellow/Black Grip Handle */}
          <path d="M15 13h27c5 0 8 4 9 9-4-2-7-2-10-1v4H15V13z" fill="#94A3B8" stroke="#1E293B" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="25" y="25" width="9" height="30" rx="4" fill="#FACC15" stroke="#854D0E" strokeWidth="2.2" />
          <rect x="25.5" y="40" width="8" height="12" rx="3" fill="#1E293B" />
        </svg>
      );

    case 'wrench':
      return (
        <svg {...common}>
          <path
            d="M42 12a11 11 0 00-13 14L13 42a5 5 0 007 7l16-16a11 11 0 0014-13l-6 6-5-5 6-6z"
            fill="#94A3B8"
            stroke="#1E293B"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <circle cx="17" cy="46" r="2" fill="#1E293B" />
        </svg>
      );

    case 'electric':
      return (
        <svg {...common}>
          <circle cx="32" cy="26" r="16" fill="#FDE047" stroke="#B45309" strokeWidth="2.4" />
          <path d="M34 15l-8 12h8l-3 11 10-14h-8z" fill="#FFFFFF" stroke="#D97706" strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="24" y="43" width="16" height="10" rx="3.5" fill="#64748B" stroke="#1E293B" strokeWidth="2" />
        </svg>
      );

    case 'lock':
      return (
        <svg {...common}>
          <path d="M21 27v-7a11 11 0 0122 0v7" fill="none" stroke="#475569" strokeWidth="6" strokeLinecap="round" />
          <rect x="14" y="26" width="36" height="28" rx="7" fill="#F59E0B" stroke="#78350F" strokeWidth="2.5" />
          <circle cx="32" cy="38" r="4" fill="#451A03" />
          <path d="M32 41v6" stroke="#451A03" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );

    case 'tile':
      return (
        <svg {...common}>
          <rect x="11" y="11" width="19" height="19" rx="4" fill="#3B82F6" stroke="#1E40AF" strokeWidth="2" />
          <rect x="34" y="11" width="19" height="19" rx="4" fill="#93C5FD" stroke="#1E40AF" strokeWidth="2" />
          <rect x="11" y="34" width="19" height="19" rx="4" fill="#93C5FD" stroke="#1E40AF" strokeWidth="2" />
          <rect x="34" y="34" width="19" height="19" rx="4" fill="#3B82F6" stroke="#1E40AF" strokeWidth="2" />
        </svg>
      );

    case 'ladder':
      return (
        <svg {...common}>
          <path d="M18 54L27 10M46 54L37 10" stroke="#475569" strokeWidth="4.5" strokeLinecap="round" />
          <path d="M24 21h16M22 32h20M20 43h24" stroke="#F59E0B" strokeWidth="4" strokeLinecap="round" />
        </svg>
      );

    case 'shirt':
      return (
        <svg {...common}>
          <path d="M20 12l12 5 12-5 11 9-7 9-5-3v24H21V27l-5 3-7-9z" fill="#A855F7" stroke="#581C87" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M26 14a6 6 0 0012 0" fill="none" stroke="#F3E8FF" strokeWidth="2.5" />
        </svg>
      );

    case 'trousers':
      return (
        <svg {...common}>
          <path d="M17 12h30l4 40H38l-6-23-6 23H13z" fill="#2563EB" stroke="#1E3A8A" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M18 18h28" stroke="#BFDBFE" strokeWidth="2.4" />
        </svg>
      );

    case 'dress':
      return (
        <svg {...common}>
          <path d="M24 11l8 5 8-5 4 13-5 4 9 24H16l9-24-5-4z" fill="#EC4899" stroke="#831843" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M25 28h14" stroke="#FBCFE8" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );

    case 'jacket':
      return (
        <svg {...common}>
          <path d="M21 13h22l10 12-5 13-5-3v17H21V35l-5 3-5-13z" fill="#334155" stroke="#0F172A" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M32 16v36" stroke="#E2E8F0" strokeWidth="2.4" />
          <circle cx="32" cy="13" r="5" fill="#64748B" stroke="#0F172A" strokeWidth="2" />
        </svg>
      );

    case 'textile':
      return (
        <svg {...common}>
          <rect x="10" y="16" width="44" height="32" rx="6" fill="#EA580C" stroke="#7C2D12" strokeWidth="2.4" />
          <path d="M15 25h34M15 32h34M15 39h34" stroke="#FDE047" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );

    case 'bag':
      return (
        <svg {...common}>
          <path d="M24 20v-4a8 8 0 0116 0v4" fill="none" stroke="#581C87" strokeWidth="4" />
          <rect x="14" y="20" width="36" height="32" rx="8" fill="#9333EA" stroke="#581C87" strokeWidth="2.4" />
          <rect x="22" y="30" width="20" height="11" rx="3" fill="#F3E8FF" stroke="#6B21A8" strokeWidth="1.8" />
        </svg>
      );

    case 'sneaker':
      return (
        <svg {...common}>
          <path d="M10 40c3-10 10-16 17-15l9 8h12a7 7 0 017 7v5H10z" fill="#0284C7" stroke="#075985" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="8" y="44" width="48" height="7" rx="3.5" fill="#FFFFFF" stroke="#475569" strokeWidth="2" />
          <path d="M27 27l5 5M31 24l5 5" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );

    case 'boot':
      return (
        <svg {...common}>
          <path d="M18 13h16v23l14 5a5 5 0 014 5v5H16z" fill="#D97706" stroke="#78350F" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="15" y="47" width="38" height="7" rx="2.5" fill="#451A03" />
        </svg>
      );

    case 'sandal':
      return (
        <svg {...common}>
          <ellipse cx="32" cy="40" rx="22" ry="9" fill="#F97316" stroke="#7C2D12" strokeWidth="2.4" />
          <path d="M19 36c6-13 20-13 26 0" fill="none" stroke="#7C2D12" strokeWidth="5" strokeLinecap="round" />
        </svg>
      );

    case 'heel':
      return (
        <svg {...common}>
          <path d="M11 23c6 12 15 17 28 19h12a4 4 0 014 4v4H32l-12-11v11h-6V23z" fill="#E11D48" stroke="#881337" strokeWidth="2.4" strokeLinejoin="round" />
        </svg>
      );

    case 'burger':
      return (
        <svg {...common}>
          <path d="M12 28c0-9 9-15 20-15s20 6 20 15H12z" fill="#F59E0B" stroke="#92400E" strokeWidth="2.4" />
          <rect x="10" y="29" width="44" height="5.5" rx="2.5" fill="#22C55E" />
          <rect x="10" y="35" width="44" height="7" rx="3" fill="#7C2D12" />
          <path d="M12 43h40v4a7 7 0 01-7 7H19a7 7 0 01-7-7v-4z" fill="#FBBF24" stroke="#92400E" strokeWidth="2.4" />
        </svg>
      );

    case 'pizza':
      return (
        <svg {...common}>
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
          <circle cx="27" cy="27" r="14" fill="#EA580C" stroke="#7C2D12" strokeWidth="2.4" />
          <path d="M36 34l14 13" stroke="#FEF3C7" strokeWidth="7" strokeLinecap="round" />
          <circle cx="51" cy="48" r="4.5" fill="#FDE68A" stroke="#92400E" strokeWidth="2" />
        </svg>
      );

    case 'fries':
      return (
        <svg {...common}>
          <rect x="18" y="13" width="5.5" height="21" rx="2" fill="#FACC15" stroke="#A16207" strokeWidth="1.5" />
          <rect x="26" y="9" width="5.5" height="25" rx="2" fill="#FDE047" stroke="#A16207" strokeWidth="1.5" />
          <rect x="34" y="12" width="5.5" height="22" rx="2" fill="#FACC15" stroke="#A16207" strokeWidth="1.5" />
          <rect x="41" y="16" width="5.5" height="18" rx="2" fill="#EAB308" stroke="#A16207" strokeWidth="1.5" />
          <path d="M14 28h36l-4 25H18z" fill="#DC2626" stroke="#7F1D1D" strokeWidth="2.4" strokeLinejoin="round" />
        </svg>
      );

    case 'pilau':
      return (
        <svg {...common}>
          {/* Spiced Golden-Amber Pilau Rice Platter */}
          <ellipse cx="32" cy="41" rx="23" ry="12" fill="#F8FAFC" stroke="#475569" strokeWidth="2.3" />
          <path d="M13 38c3-13 13-19 19-19s16 6 19 19z" fill="#D97706" stroke="#92400E" strokeWidth="2.2" strokeLinejoin="round" />
          <circle cx="26" cy="31" r="2.4" fill="#7C2D12" />
          <circle cx="36" cy="29" r="2.4" fill="#7C2D12" />
          <circle cx="32" cy="35" r="2.2" fill="#16A34A" />
          <path d="M22 25l4-2M39 24l3 2" stroke="#FDE68A" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );

    case 'chapati':
      return (
        <svg {...common}>
          {/* Layered Golden Chapati Flatbreads on Plate */}
          <ellipse cx="32" cy="40" rx="23" ry="12" fill="#FFFFFF" stroke="#64748B" strokeWidth="2.2" />
          <ellipse cx="32" cy="36" rx="18" ry="10" fill="#F59E0B" stroke="#92400E" strokeWidth="2.2" />
          <ellipse cx="30" cy="31" rx="16" ry="9" fill="#FBBF24" stroke="#92400E" strokeWidth="2.2" />
          <circle cx="24" cy="30" r="1.8" fill="#B45309" />
          <circle cx="34" cy="28" r="2" fill="#B45309" />
          <circle cx="37" cy="33" r="1.5" fill="#B45309" />
        </svg>
      );

    case 'pastry':
      return (
        <svg {...common}>
          <path d="M32 13L53 49H11z" fill="#F59E0B" stroke="#92400E" strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M26 32l6-6 6 6" stroke="#FEF3C7" strokeWidth="2.6" strokeLinecap="round" fill="none" />
        </svg>
      );

    case 'drink':
      return (
        <svg {...common}>
          <path d="M34 9l4 11" stroke="#EF4444" strokeWidth="3.5" strokeLinecap="round" />
          <path d="M19 20h26l-4 33H23z" fill="#38BDF8" stroke="#0369A1" strokeWidth="2.4" strokeLinejoin="round" />
          <ellipse cx="32" cy="20" rx="13" ry="3.5" fill="#E0F2FE" stroke="#0369A1" strokeWidth="2" />
        </svg>
      );

    case 'jembe':
      return (
        <svg {...common}>
          <path d="M16 52l26-34" stroke="#B45309" strokeWidth="6" strokeLinecap="round" />
          <path d="M30 14h22l-4 14H33z" fill="#64748B" stroke="#1E293B" strokeWidth="2.3" strokeLinejoin="round" />
          <circle cx="38" cy="20" r="3" fill="#CBD5E1" stroke="#1E293B" strokeWidth="1.5" />
        </svg>
      );

    case 'phone':
      return (
        <svg {...common}>
          <rect x="19" y="8" width="26" height="48" rx="6" fill="#0F172A" stroke="#334155" strokeWidth="2.4" />
          <rect x="22" y="14" width="20" height="34" rx="2.5" fill="#38BDF8" />
          <path d="M26 24l12-6v18l-12 6z" fill="#BAE6FD" opacity="0.65" />
          <circle cx="32" cy="51.5" r="2" fill="#94A3B8" />
        </svg>
      );

    case 'tv_screen':
      return (
        <svg {...common}>
          <rect x="9" y="13" width="46" height="31" rx="5" fill="#0F172A" stroke="#334155" strokeWidth="2.4" />
          <rect x="13" y="17" width="38" height="23" rx="2.5" fill="#0EA5E9" />
          <path d="M26 44l-4 8M38 44l4 8M20 52h24" stroke="#475569" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );

    case 'kettle':
      return (
        <svg {...common}>
          <path d="M22 18h20l6 29a5 5 0 01-5 5H21a5 5 0 01-5-5l6-29z" fill="#E2E8F0" stroke="#334155" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M44 22h7a5 5 0 015 5v9a5 5 0 01-5 5h-4" fill="none" stroke="#1E293B" strokeWidth="4" strokeLinecap="round" />
          <path d="M19 18l-6-4v8z" fill="#94A3B8" stroke="#334155" strokeWidth="1.8" />
          <rect x="18" y="48" width="28" height="6" rx="2.5" fill="#334155" />
        </svg>
      );

    case 'transport_bus':
      return (
        <svg {...common}>
          <rect x="10" y="14" width="44" height="32" rx="7" fill="#0284C7" stroke="#075985" strokeWidth="2.4" />
          <rect x="15" y="19" width="15" height="11" rx="2" fill="#E0F2FE" />
          <rect x="33" y="19" width="16" height="11" rx="2" fill="#E0F2FE" />
          <path d="M10 36h44" stroke="#FACC15" strokeWidth="3.5" />
          <circle cx="20" cy="48" r="5" fill="#1E293B" stroke="#94A3B8" strokeWidth="2" />
          <circle cx="44" cy="48" r="5" fill="#1E293B" stroke="#94A3B8" strokeWidth="2" />
        </svg>
      );

    case 'furniture_sofa':
      return (
        <svg {...common}>
          <rect x="14" y="16" width="36" height="18" rx="6" fill="#0D9488" stroke="#115E59" strokeWidth="2.3" />
          <rect x="9" y="27" width="46" height="17" rx="5" fill="#14B8A6" stroke="#115E59" strokeWidth="2.3" />
          <path d="M16 44v7M48 44v7" stroke="#78350F" strokeWidth="4" strokeLinecap="round" />
        </svg>
      );

    case 'service_scissors':
      return (
        <svg {...common}>
          <circle cx="19" cy="44" r="7" fill="none" stroke="#4F46E5" strokeWidth="3.5" />
          <circle cx="45" cy="44" r="7" fill="none" stroke="#4F46E5" strokeWidth="3.5" />
          <path d="M23 39l22-27M41 39L19 12" stroke="#475569" strokeWidth="3.5" strokeLinecap="round" />
          <circle cx="32" cy="27" r="2.2" fill="#0F172A" />
        </svg>
      );

    case 'school_book':
      return (
        <svg {...common}>
          <rect x="13" y="10" width="38" height="44" rx="5" fill="#2563EB" stroke="#1E3A8A" strokeWidth="2.4" />
          <path d="M21 10v44" stroke="#93C5FD" strokeWidth="2.6" />
          <rect x="26" y="19" width="18" height="10" rx="2" fill="#EFF6FF" />
          <path d="M26 37h17M26 43h12" stroke="#BFDBFE" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );

    case 'watch_jewel':
      return (
        <svg {...common}>
          <rect x="24" y="8" width="16" height="48" rx="4" fill="#9333EA" stroke="#581C87" strokeWidth="2.2" />
          <circle cx="32" cy="32" r="14" fill="#FAF5FF" stroke="#6B21A8" strokeWidth="2.6" />
          <path d="M32 24v8l5 4" fill="none" stroke="#6B21A8" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      );

    case 'real_estate_home':
      return (
        <svg {...common}>
          <path d="M10 30L32 12l22 18" fill="#4F46E5" stroke="#312E81" strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M16 28v24h32V28" fill="#EEF2FF" stroke="#312E81" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="27" y="37" width="10" height="15" rx="1.5" fill="#6366F1" stroke="#312E81" strokeWidth="1.8" />
          <rect x="20" y="30" width="7" height="6" rx="1" fill="#C7D2FE" stroke="#4338CA" strokeWidth="1.5" />
          <rect x="37" y="30" width="7" height="6" rx="1" fill="#C7D2FE" stroke="#4338CA" strokeWidth="1.5" />
        </svg>
      );

    case 'basket':
    default:
      return (
        <svg {...common}>
          <path d="M21 24l7-11M43 24l-7-11" stroke="#15803D" strokeWidth="4.2" strokeLinecap="round" />
          <path d="M10 24h44l-5 27H15z" fill="#22C55E" stroke="#14532D" strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M21 34h22M23 42h18" stroke="#DCFCE7" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );
  }
}

export function isCustomVendorUploadUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^data:image\/(webp|jpeg|jpg|png|gif);base64,/i.test(trimmed)) return true;
  if (/^\/(?:api\/media|r2|assets)\//i.test(trimmed) && !trimmed.includes('..') && !/\.svg(\?|$)/i.test(trimmed)) {
    return true;
  }
  if (/^https?:\/\/\S+$/i.test(trimmed) && !/\.svg(\?|$)/i.test(trimmed)) {
    return true;
  }
  return false;
}

export function resolveRenderableMediaUrl(url?: string | null): string | null {
  if (!isCustomVendorUploadUrl(url)) return null;
  const trimmed = url!.trim();
  if (/^\/(?:api\/media|r2)\//i.test(trimmed)) {
    return resolveApiUrl(trimmed);
  }
  return trimmed;
}

export interface ThumbnailLookupItem {
  id?: string;
  name?: string;
  product?: string;
  brand?: string;
  unit?: string;
  barcode?: string;
  canonical_key?: string;
  image_url?: string;
}

export function resolveProductThumbnailUrl(opts: {
  product?: string | null;
  brand?: string | null;
  unit?: string | null;
  barcode?: string | null;
  canonicalKey?: string | null;
  imageUrl?: string | null;
  vendorListingId?: string | null;
  products?: Array<{ name: string; brand?: string; unit?: string; barcode?: string; image_url?: string }>;
  purchases?: Array<{ product: string; brand?: string; unit?: string; barcode?: string; image_url?: string }>;
  vendorListings?: Array<{
    id?: string;
    product: string;
    brand?: string;
    unit?: string;
    barcode?: string;
    canonical_key?: string;
    image_url?: string;
  }>;
  marketPrices?: Array<{ product: string; brand?: string; unit?: string; barcode?: string; image_url?: string }>;
  extraCatalog?: Array<{
    name: string;
    brand?: string;
    unit?: string;
    barcode?: string;
    canonical_key?: string;
    image_url?: string;
  }>;
}): string | undefined {
  if (isCustomVendorUploadUrl(opts.imageUrl)) {
    return opts.imageUrl!.trim();
  }
  if (opts.vendorListingId && opts.vendorListings?.length) {
    const byId = opts.vendorListings.find(
      (v) => v.id === opts.vendorListingId && isCustomVendorUploadUrl(v.image_url)
    );
    if (byId?.image_url) return byId.image_url.trim();
  }

  const cleanBarcode = normalizeBarcode(opts.barcode);
  const normProd = String(opts.product || '').trim().toLowerCase();
  const normBrand = String(opts.brand || '').trim().toLowerCase();
  if (!normProd && !cleanBarcode && !opts.canonicalKey) return undefined;

  const lists: Array<ThumbnailLookupItem[] | undefined> = [
    opts.vendorListings,
    opts.products,
    opts.marketPrices,
    opts.purchases,
    opts.extraCatalog,
  ];

  if (cleanBarcode) {
    for (const list of lists) {
      if (!list || list.length === 0) continue;
      const byBarcode = list.find(
        (item) => normalizeBarcode(item.barcode) === cleanBarcode && isCustomVendorUploadUrl(item.image_url)
      );
      if (byBarcode?.image_url) return byBarcode.image_url.trim();
    }
  }

  if (normProd) {
    for (const list of lists) {
      if (!list || list.length === 0) continue;
      if (normBrand) {
        const exactWithBrand = list.find(
          (item) =>
            (item.name || item.product || '').trim().toLowerCase() === normProd &&
            (item.brand || '').trim().toLowerCase() === normBrand &&
            isCustomVendorUploadUrl(item.image_url)
        );
        if (exactWithBrand?.image_url) return exactWithBrand.image_url.trim();
      }
      const byName = list.find(
        (item) =>
          (item.name || item.product || '').trim().toLowerCase() === normProd &&
          isCustomVendorUploadUrl(item.image_url)
      );
      if (byName?.image_url) return byName.image_url.trim();
    }
  }

  const targetFullKey =
    String(opts.canonicalKey || '').trim() ||
    (normProd ? buildCanonicalProductKey(normProd, normBrand || undefined, opts.unit || undefined) : '');
  const targetNameKey = normProd ? buildCanonicalProductKey(normProd, undefined, opts.unit || undefined) : '';

  if (targetFullKey || targetNameKey) {
    for (const list of lists) {
      if (!list || list.length === 0) continue;
      for (const item of list) {
        if (!isCustomVendorUploadUrl(item.image_url)) continue;
        const itemTitle = (item.name || item.product || '').trim();
        if (!itemTitle) continue;
        const itemKey =
          (item.canonical_key || '').trim() ||
          buildCanonicalProductKey(itemTitle, item.brand || undefined, item.unit || undefined);
        if (targetFullKey && itemKey && itemKey === targetFullKey) {
          return item.image_url!.trim();
        }
        const itemNameKey = buildCanonicalProductKey(itemTitle, undefined, item.unit || undefined);
        if (targetNameKey && itemNameKey && itemNameKey === targetNameKey) {
          if (!normBrand || !item.brand || item.brand.trim().toLowerCase() === normBrand) {
            return item.image_url!.trim();
          }
        }
      }
    }
  }

  return undefined;
}

export const ProductThumbnail: React.FC<ProductThumbnailProps> = ({
  title,
  department,
  imageUrl,
  size = 'md',
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [defaultImgFailed, setDefaultImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  const visual = getProductVisual(title, department);

  useEffect(() => {
    setDefaultImgFailed(false);
  }, [visual.defaultImageUrl]);

  const palette = getCategoryPastelPalette(visual.iconKey, department);
  const dims = SIZE_CLASSES[size];

  const validImageUrl = !imgFailed ? resolveRenderableMediaUrl(imageUrl) : null;
  const defaultThumbUrl = !defaultImgFailed ? resolveRenderableMediaUrl(visual.defaultImageUrl) : null;
  const displayImageUrl = validImageUrl || defaultThumbUrl;

  return (
    <div
      title={`${title} · ${visual.label}`}
      className={`relative shrink-0 overflow-hidden border flex items-center justify-center ${dims.box} ${
        displayImageUrl ? visual.frameClass : `${palette.bgClass} border-black/10`
      } ${className}`}
    >
      {displayImageUrl ? (
        <img
          src={displayImageUrl}
          alt={title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => {
            if (validImageUrl && displayImageUrl === validImageUrl) {
              setImgFailed(true);
            } else {
              setDefaultImgFailed(true);
            }
          }}
          className="w-full h-full object-cover crisp-studio-img"
        />
      ) : (
        renderInlineProductSvg(visual.iconKey, dims.px)
      )}
    </div>
  );
};

export const ProductStudioImage: React.FC<{
  title: string;
  department?: string | null;
  imageUrl?: string | null;
  svgPx?: number;
  className?: string;
  imgClassName?: string;
}> = ({
  title,
  department,
  imageUrl,
  className = 'h-28 sm:h-32 w-full p-2 bg-white',
  imgClassName = 'h-full w-full object-contain crisp-studio-img transition-transform duration-200 group-hover:scale-[1.03]',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [defaultImgFailed, setDefaultImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  const visual = getProductVisual(title, department);

  useEffect(() => {
    setDefaultImgFailed(false);
  }, [visual.defaultImageUrl]);

  const validImageUrl = !imgFailed ? resolveRenderableMediaUrl(imageUrl) : null;
  const defaultThumbUrl = !defaultImgFailed ? resolveRenderableMediaUrl(visual.defaultImageUrl) : null;
  const displayImageUrl = validImageUrl || defaultThumbUrl;

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden bg-white ${className}`}
    >
      {displayImageUrl ? (
        <img
          src={displayImageUrl}
          alt={title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            if (validImageUrl && displayImageUrl === validImageUrl) {
              setImgFailed(true);
            } else {
              setDefaultImgFailed(true);
            }
          }}
          className={imgClassName}
        />
      ) : (
        <div
          className="w-full h-full flex items-center justify-center"
          aria-label={visual.label || title}
        >
          {renderStudioProductSvg(visual.iconKey, title, department)}
        </div>
      )}
    </div>
  );
};

export const ProductPhotoField: React.FC<{
  title: string;
  department?: string | null;
  imageUrl?: string | null;
  resolvedFallbackUrl?: string | null;
  onChange: (nextUrl: string) => void;
  onError?: (msg: string) => void;
  label?: string;
}> = ({
  title,
  department,
  imageUrl,
  resolvedFallbackUrl,
  onChange,
  onError,
  label = 'Item Thumbnail Photo (Optional)',
}) => {
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState('');
  const activeUrl = (imageUrl || '').trim() || (resolvedFallbackUrl || '').trim() || undefined;
  const hasCustom = Boolean((imageUrl || '').trim() && isCustomVendorUploadUrl(imageUrl));
  const visual = getProductVisual(title || 'Item', department);

  const processPhotoFile = async (file: File) => {
    setBusy(true);
    setLocalError(null);
    try {
      const compressed = await compressProductPhotoHd(file);
      onChange(compressed.dataUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not process selected photo.';
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processPhotoFile(file);
  };

  const applyExternalUrl = () => {
    const clean = draftUrl.trim();
    if (!clean) {
      setShowUrlInput(false);
      return;
    }
    if (!isCustomVendorUploadUrl(clean)) {
      const msg = 'Enter a valid https:// product photo URL (JPG, PNG, or WebP).';
      setLocalError(msg);
      onError?.(msg);
      return;
    }
    setLocalError(null);
    onChange(clean.slice(0, 1024));
    setShowUrlInput(false);
    setDraftUrl('');
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/75 px-3 py-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <ProductThumbnail
            title={title || 'Item'}
            department={department}
            imageUrl={activeUrl}
            size="md"
          />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-800 truncate">{label}</p>
            <p className="text-[11px] text-slate-500 truncate">
              {hasCustom
                ? '800px WebP / 4K photo attached (synced to Mall & POS)'
                : activeUrl
                  ? 'Matched photo from catalog / store'
                  : visual.defaultImageUrl
                    ? 'Default category thumbnail shown until you attach a photo or URL'
                    : 'Auto icon shown until you attach a photo or URL'}
            </p>
            {localError && <p className="text-[11px] text-[#D92B2B] mt-0.5">{localError}</p>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <label
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer ${
              busy ? 'opacity-50 pointer-events-none' : ''
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-[#1F5FCF]" />
            <span>{busy ? 'Compressing...' : 'Upload'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/*"
              onChange={(e) => void handleFile(e)}
              className="hidden"
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => setCameraOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 disabled:opacity-50"
          >
            <Camera className="w-3.5 h-3.5 text-[#0F5132]" />
            <span>Take Photo</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDraftUrl(/^https?:\/\//i.test(imageUrl || '') ? String(imageUrl) : '');
              setShowUrlInput((prev) => !prev);
            }}
            className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
          >
            4K URL
          </button>
          {hasCustom && (
            <button
              type="button"
              onClick={() => onChange('')}
              aria-label="Remove item photo"
              className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-500 hover:text-[#D92B2B]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      {showUrlInput && (
        <div className="flex items-center gap-1.5 pt-1 border-t border-slate-200/80">
          <input
            type="url"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            placeholder="https://cdn.example.com/product-4k.webp"
            className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-[#059669]"
          />
          <button
            type="button"
            onClick={applyExternalUrl}
            className="px-2.5 py-1.5 rounded-lg bg-[#059669] text-white text-[11px] font-semibold"
          >
            Attach URL
          </button>
        </div>
      )}
      <CameraPhotoModal
        open={cameraOpen}
        title="Take Product Photo"
        subtitle={title ? `Capture photo for ${title}` : 'Capture a product photo'}
        onClose={() => setCameraOpen(false)}
        onCapture={processPhotoFile}
      />
    </div>
  );
};

