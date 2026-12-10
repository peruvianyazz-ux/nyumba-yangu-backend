import React, { useRef, useState } from 'react';
import { decodeImageSource } from '../lib/imageCompression.ts';
import { CameraPhotoModal } from './CameraPhotoModal.tsx';
import { resolveRenderableMediaUrl } from './ProductThumbnail.tsx';
import {
  Apple,
  BadgeCheck,
  Beef,
  Bike,
  BookOpen,
  Boxes,
  Building2,
  Calculator,
  Camera,
  ChefHat,
  Coffee,
  Cross,
  Droplets,
  Fish,
  Flame,
  Footprints,
  Hammer,
  Headphones,
  Home,
  Laptop,
  Megaphone,
  PaintRoller,
  PawPrint,
  Pizza,
  Scissors,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  Smartphone,
  Sparkles,
  Sprout,
  Store,
  Sun,
  Trash2,
  Upload,
  UtensilsCrossed,
  Wheat,
  Wrench,
} from 'lucide-react';

export interface StoreIconPreset {
  id: string;
  label: string;
  gradient: string;
  renderIcon: (cls: string) => React.ReactNode;
}

export const STORE_ICON_PRESETS: StoreIconPreset[] = [
  {
    id: 'icon:mart-bag',
    label: 'Minimart Bag',
    gradient: 'from-emerald-500 to-teal-700',
    renderIcon: (cls) => <ShoppingBag className={cls} />,
  },
  {
    id: 'icon:grocery-basket',
    label: 'Fresh Grocery',
    gradient: 'from-lime-500 to-emerald-700',
    renderIcon: (cls) => <ShoppingBasket className={cls} />,
  },
  {
    id: 'icon:general-store',
    label: 'Duka / Storefront',
    gradient: 'from-emerald-600 to-green-800',
    renderIcon: (cls) => <Store className={cls} />,
  },
  {
    id: 'icon:fruit-stand',
    label: 'Mama Mboga',
    gradient: 'from-green-500 to-lime-600',
    renderIcon: (cls) => <Apple className={cls} />,
  },
  {
    id: 'icon:hardware-hammer',
    label: 'Hardware & Timber',
    gradient: 'from-amber-500 to-orange-700',
    renderIcon: (cls) => <Hammer className={cls} />,
  },
  {
    id: 'icon:wrench-tools',
    label: 'Spares & Tools',
    gradient: 'from-slate-600 to-slate-800',
    renderIcon: (cls) => <Wrench className={cls} />,
  },
  {
    id: 'icon:paint-roller',
    label: 'Paint & Finish',
    gradient: 'from-orange-500 to-rose-600',
    renderIcon: (cls) => <PaintRoller className={cls} />,
  },
  {
    id: 'icon:fashion-hanger',
    label: 'Clothes & Boutique',
    gradient: 'from-fuchsia-500 to-purple-700',
    renderIcon: (cls) => <Shirt className={cls} />,
  },
  {
    id: 'icon:sneaker',
    label: 'Shoes & Footwear',
    gradient: 'from-sky-500 to-indigo-700',
    renderIcon: (cls) => <Footprints className={cls} />,
  },
  {
    id: 'icon:tailor-scissors',
    label: 'Tailor & Textiles',
    gradient: 'from-violet-500 to-purple-700',
    renderIcon: (cls) => <Scissors className={cls} />,
  },
  {
    id: 'icon:burger',
    label: 'Fast Food & Grill',
    gradient: 'from-red-500 to-orange-600',
    renderIcon: (cls) => <Pizza className={cls} />,
  },
  {
    id: 'icon:chef-hat',
    label: 'Hotel & Eatery',
    gradient: 'from-amber-500 to-red-600',
    renderIcon: (cls) => <ChefHat className={cls} />,
  },
  {
    id: 'icon:dining-plate',
    label: 'Restaurant',
    gradient: 'from-orange-500 to-amber-700',
    renderIcon: (cls) => <UtensilsCrossed className={cls} />,
  },
  {
    id: 'icon:coffee-cup',
    label: 'Cafe & Chai',
    gradient: 'from-amber-700 to-stone-900',
    renderIcon: (cls) => <Coffee className={cls} />,
  },
  {
    id: 'icon:bakery-bread',
    label: 'Bakery & Cereals',
    gradient: 'from-yellow-500 to-amber-700',
    renderIcon: (cls) => <Wheat className={cls} />,
  },
  {
    id: 'icon:butchery-meat',
    label: 'Butchery & Nyama',
    gradient: 'from-rose-600 to-red-800',
    renderIcon: (cls) => <Beef className={cls} />,
  },
  {
    id: 'icon:fish-market',
    label: 'Fish & Tilapia',
    gradient: 'from-cyan-500 to-blue-700',
    renderIcon: (cls) => <Fish className={cls} />,
  },
  {
    id: 'icon:pharmacy-cross',
    label: 'Chemist & Pharmacy',
    gradient: 'from-emerald-500 to-cyan-700',
    renderIcon: (cls) => <Cross className={cls} />,
  },
  {
    id: 'icon:electronics',
    label: 'Electronics',
    gradient: 'from-blue-600 to-indigo-800',
    renderIcon: (cls) => <Laptop className={cls} />,
  },
  {
    id: 'icon:phone-tech',
    label: 'Phones & Accessories',
    gradient: 'from-indigo-500 to-blue-700',
    renderIcon: (cls) => <Smartphone className={cls} />,
  },
  {
    id: 'icon:gas-cylinder',
    label: 'LPG Gas & Energy',
    gradient: 'from-orange-500 to-red-700',
    renderIcon: (cls) => <Flame className={cls} />,
  },
  {
    id: 'icon:water-drop',
    label: 'Water Refill',
    gradient: 'from-sky-400 to-blue-600',
    renderIcon: (cls) => <Droplets className={cls} />,
  },
  {
    id: 'icon:home-bedding',
    label: 'Home & Beddings',
    gradient: 'from-teal-500 to-emerald-700',
    renderIcon: (cls) => <Home className={cls} />,
  },
  {
    id: 'icon:laundry-sparkle',
    label: 'Cosmetics & Care',
    gradient: 'from-pink-500 to-rose-700',
    renderIcon: (cls) => <Sparkles className={cls} />,
  },
  {
    id: 'icon:bookshop',
    label: 'Bookshop & Stationery',
    gradient: 'from-blue-500 to-sky-700',
    renderIcon: (cls) => <BookOpen className={cls} />,
  },
  {
    id: 'icon:pet-paw',
    label: 'Agrovet & Feeds',
    gradient: 'from-lime-600 to-green-800',
    renderIcon: (cls) => <PawPrint className={cls} />,
  },
  {
    id: 'icon:agri-seed',
    label: 'Farm & Seeds',
    gradient: 'from-green-600 to-emerald-800',
    renderIcon: (cls) => <Sprout className={cls} />,
  },
  {
    id: 'icon:solar-energy',
    label: 'Solar & Lights',
    gradient: 'from-amber-400 to-orange-600',
    renderIcon: (cls) => <Sun className={cls} />,
  },
  {
    id: 'icon:delivery-bike',
    label: 'Boda & Delivery',
    gradient: 'from-cyan-600 to-teal-800',
    renderIcon: (cls) => <Bike className={cls} />,
  },
  {
    id: 'icon:wholesale-box',
    label: 'Wholesale Depot',
    gradient: 'from-stone-600 to-stone-800',
    renderIcon: (cls) => <Boxes className={cls} />,
  },
  {
    id: 'icon:pos-register',
    label: 'Supermarket Till',
    gradient: 'from-emerald-600 to-teal-900',
    renderIcon: (cls) => <Calculator className={cls} />,
  },
  {
    id: 'icon:audio-tech',
    label: 'Sound & Gadgets',
    gradient: 'from-purple-600 to-indigo-900',
    renderIcon: (cls) => <Headphones className={cls} />,
  },
  {
    id: 'icon:real-estate',
    label: 'Real Estate & Homes',
    gradient: 'from-indigo-600 to-violet-800',
    renderIcon: (cls) => <Building2 className={cls} />,
  },
];

const PRESET_MAP = new Map(STORE_ICON_PRESETS.map((p) => [p.id, p]));

const MAX_WEBP_BYTES = 8192;

function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return dataUrl.length;
  const b64 = dataUrl.slice(comma + 1);
  return Math.floor((b64.length * 3) / 4);
}

export async function compressStoreLogoToWebP(
  file: File
): Promise<{ dataUrl: string; bytes: number }> {
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Select a valid PNG, JPG, or WebP image file.');
  }

  const decoded = await decodeImageSource(file);
  try {
    const sizes = [96, 72, 56];
    const qualities = [0.75, 0.65, 0.55, 0.45, 0.35, 0.25];
    let bestDataUrl = '';
    let bestBytes = Infinity;

    const minSide = Math.min(decoded.width, decoded.height);
    const sx = Math.max(0, Math.floor((decoded.width - minSide) / 2));
    const sy = Math.max(0, Math.floor((decoded.height - minSide) / 2));

    for (const size of sizes) {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas compression is unavailable in this browser.');

      for (const mime of ['image/webp', 'image/jpeg']) {
        ctx.clearRect(0, 0, size, size);
        if (mime === 'image/jpeg') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, size, size);
        }
        ctx.drawImage(decoded.source, sx, sy, minSide, minSide, 0, 0, size, size);

        for (const q of qualities) {
          const candidate = canvas.toDataURL(mime, q);
          if (!candidate.startsWith(`data:${mime};base64,`)) continue;
          const bytes = estimateDataUrlBytes(candidate);
          if (bytes < bestBytes) {
            bestDataUrl = candidate;
            bestBytes = bytes;
          }
          if (bytes <= MAX_WEBP_BYTES) {
            return { dataUrl: candidate, bytes };
          }
        }
      }
    }

    if (!bestDataUrl || bestBytes > MAX_WEBP_BYTES) {
      throw new Error('Image is still over 8 KB after compression. Try a simpler logo or choose a preset icon.');
    }
    return { dataUrl: bestDataUrl, bytes: bestBytes };
  } finally {
    decoded.cleanup();
  }
}

export interface StoreAvatarProps {
  icon?: string | null;
  name?: string | null;
  size?: 'xs' | 'sm' | 'chat' | 'md' | 'lg';
  verified?: boolean;
  role?: 'consumer' | 'vendor' | 'admin';
  ring?: 'none' | 'story';
  className?: string;
}

const SIZE_MAP = {
  xs: { box: 'w-7 h-7 rounded-[9px]', ringBox: 'rounded-[11px]', innerRingBox: 'rounded-[9.5px]', icon: 'w-3.5 h-3.5', text: 'text-[10px]', badge: 'w-3 h-3 -bottom-0.5 -right-0.5' },
  sm: { box: 'w-9 h-9 rounded-[11px]', ringBox: 'rounded-[13px]', innerRingBox: 'rounded-[11.5px]', icon: 'w-4 h-4', text: 'text-xs', badge: 'w-3.5 h-3.5 -bottom-0.5 -right-0.5' },
  chat: { box: 'w-10 h-10 rounded-[12px]', ringBox: 'rounded-[14px]', innerRingBox: 'rounded-[12.5px]', icon: 'w-5 h-5', text: 'text-xs', badge: 'w-4 h-4 -bottom-1 -right-1' },
  md: { box: 'w-12 h-12 rounded-[14px]', ringBox: 'rounded-[16px]', innerRingBox: 'rounded-[14.5px]', icon: 'w-6 h-6', text: 'text-sm', badge: 'w-4 h-4 -bottom-1 -right-1' },
  lg: { box: 'w-14 h-14 rounded-[14px]', ringBox: 'rounded-[16px]', innerRingBox: 'rounded-[14.5px]', icon: 'w-7 h-7', text: 'text-base', badge: 'w-4 h-4 -bottom-1 -right-1' },
};

export const StoreAvatar: React.FC<StoreAvatarProps> = ({
  icon,
  name,
  size = 'md',
  verified = false,
  role,
  ring = 'none',
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const dims = SIZE_MAP[size];
  const cleanName = (name || 'Maze Store').trim();
  const initials = cleanName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'MZ';

  const resolvedCustomUrl =
    !imgFailed && icon && !icon.startsWith('icon:') ? resolveRenderableMediaUrl(icon) : null;
  const preset = icon ? PRESET_MAP.get(icon) : undefined;
  const isAnnouncements = icon === 'icon:maze-announcements';
  const isSupport = icon === 'icon:maze-support' || role === 'admin';

  const avatarVisual = resolvedCustomUrl ? (
    <img
      src={resolvedCustomUrl}
      alt={cleanName}
      onError={() => setImgFailed(true)}
      className={`${dims.box} object-cover border border-white/25 bg-white shadow-sm`}
      referrerPolicy="no-referrer"
    />
  ) : preset ? (
    <div
      className={`${dims.box} bg-gradient-to-br ${preset.gradient} text-white flex items-center justify-center shadow-sm border border-white/20`}
      aria-label={preset.label}
    >
      {preset.renderIcon(dims.icon)}
    </div>
  ) : isAnnouncements ? (
    <div
      className={`${dims.box} bg-gradient-to-br from-cyan-400 via-blue-600 to-violet-600 text-white flex items-center justify-center shadow-sm border border-cyan-200/40`}
    >
      <Megaphone className={dims.icon} />
    </div>
  ) : isSupport ? (
    <div
      className={`${dims.box} bg-gradient-to-br from-blue-500 to-indigo-700 text-white flex items-center justify-center shadow-sm border border-white/25`}
    >
      <Sparkles className={dims.icon} />
    </div>
  ) : role === 'vendor' ? (
    <div
      className={`${dims.box} bg-gradient-to-br from-emerald-500 to-teal-700 text-white flex items-center justify-center shadow-sm border border-white/20`}
    >
      <Store className={dims.icon} />
    </div>
  ) : (
    <div
      className={`${dims.box} bg-gradient-to-br from-slate-600 to-slate-800 text-white font-bold ${dims.text} flex items-center justify-center shadow-sm border border-white/20`}
    >
      {initials}
    </div>
  );

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      {ring === 'story' ? (
        <div className={`maze-ig-ring ${dims.ringBox}`}>
          <div className={`bg-[#0B141A] p-[1.5px] ${dims.innerRingBox}`}>
            {avatarVisual}
          </div>
        </div>
      ) : (
        avatarVisual
      )}

      {verified && (
        <span
          title="Verified Business"
          className={`absolute ${dims.badge} rounded-full bg-white text-[#2EAB48] flex items-center justify-center shadow-xs`}
        >
          <BadgeCheck className="w-full h-full fill-emerald-500 text-white" />
        </span>
      )}
    </div>
  );
};

interface StoreIconPickerProps {
  value?: string;
  shopName?: string;
  onChange: (nextIcon: string | undefined) => void;
  compact?: boolean;
}

export const StoreIconPicker: React.FC<StoreIconPickerProps> = ({
  value,
  shopName,
  onChange,
  compact = false,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploadErr, setUploadErr] = useState('');
  const [compressing, setCompressing] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);

  const isCustom = Boolean(
    value && !value.startsWith('icon:') && resolveRenderableMediaUrl(value)
  );
  const customBytes =
    isCustom && value && value.startsWith('data:image/') ? estimateDataUrlBytes(value) : 0;

  const processLogoFile = async (file: File) => {
    setUploadErr('');
    setCompressing(true);
    try {
      const { dataUrl } = await compressStoreLogoToWebP(file);
      onChange(dataUrl);
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Logo upload failed');
    } finally {
      setCompressing(false);
    }
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processLogoFile(file);
  };

  return (
    <div className="isolate rounded-2xl border border-emerald-200 bg-[#F4FBF6] p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
          <StoreAvatar
            icon={value || 'icon:mart-bag'}
            name={shopName || 'Your Store'}
            size={compact ? 'md' : 'lg'}
            verified
            role="vendor"
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-900 leading-snug">
              Store Icon / Business Profile Picture
            </p>
            <p className="text-[11px] text-slate-600 leading-snug mt-0.5 break-words">
              Shown in Messages &amp; Vendor Prices ·{' '}
              {isCustom
                ? `Custom Logo (${customBytes > 0 ? `${(customBytes / 1024).toFixed(1)} KB` : 'Attached'})`
                : value
                  ? `${PRESET_MAP.get(value)?.label || 'Preset Emblem'} (0 B)`
                  : 'Default Emblem (0 B)'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/*"
            onChange={handleFile}
            className="hidden"
          />
          <button
            type="button"
            disabled={compressing}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#2EAB48]/45 bg-white text-[#248F3B] hover:bg-emerald-50 text-xs font-semibold min-h-[36px] whitespace-nowrap shrink-0 transition-colors"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>{compressing ? 'Compressing...' : 'Upload Logo'}</span>
          </button>
          <button
            type="button"
            disabled={compressing}
            onClick={() => setCameraOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold min-h-[36px] whitespace-nowrap shrink-0 transition-colors"
          >
            <Camera className="w-3.5 h-3.5 shrink-0 text-[#0F5132]" />
            <span>Take Photo</span>
          </button>
          {value && (
            <button
              type="button"
              onClick={() => onChange(undefined)}
              title="Reset store icon"
              aria-label="Reset store icon"
              className="p-2 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-red-600 hover:border-red-200 min-h-[36px] shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <CameraPhotoModal
        open={cameraOpen}
        title="Take Store Logo Photo"
        subtitle="Capture a clean photo for your storefront badge"
        onClose={() => setCameraOpen(false)}
        onCapture={processLogoFile}
      />

      {uploadErr && (
        <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
          {uploadErr}
        </p>
      )}

      <div>
        <p className="text-[11px] font-semibold text-slate-600 mb-2 leading-snug">
          Or pick a curated store emblem ({STORE_ICON_PRESETS.length} presets · 0 B extra storage):
        </p>
        <div
          className={`grid ${
            compact ? 'grid-cols-6 sm:grid-cols-11' : 'grid-cols-6 sm:grid-cols-11'
          } gap-2`}
        >
          {STORE_ICON_PRESETS.map((preset) => {
            const active = value === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                title={preset.label}
                aria-label={preset.label}
                aria-pressed={active}
                onClick={() => {
                  setUploadErr('');
                  onChange(preset.id);
                }}
                className={`group relative aspect-square rounded-[12px] bg-gradient-to-br ${preset.gradient} text-white flex items-center justify-center transition-opacity ${
                  active
                    ? 'ring-2 ring-offset-2 ring-[#2EAB48] shadow-md opacity-100'
                    : 'opacity-85 hover:opacity-100'
                }`}
              >
                {preset.renderIcon('w-4 h-4')}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
