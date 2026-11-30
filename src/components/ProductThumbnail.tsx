import React, { useState } from 'react';
import { getProductVisual } from '../lib/productVisuals.ts';

interface ProductThumbnailProps {
  title: string;
  department?: string | null;
  imageUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES = {
  sm: { box: 'w-10 h-10 rounded-xl', svg: 'w-6 h-6' },
  md: { box: 'w-12 h-12 rounded-xl', svg: 'w-8 h-8' },
  lg: { box: 'w-14 h-14 rounded-xl', svg: 'w-9 h-9' },
};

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
        <svg aria-hidden="true" className={dims.svg}>
          <use href={`#${visual.spriteId}`} />
        </svg>
      )}
    </div>
  );
};
