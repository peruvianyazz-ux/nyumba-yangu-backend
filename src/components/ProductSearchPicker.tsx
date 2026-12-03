import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';
import type { MarketPriceEntry, Product, Purchase, VendorListing } from '../shared/types.ts';
import { ProductThumbnail, resolveProductThumbnailUrl } from './ProductThumbnail.tsx';

interface ProductSearchPickerProps {
  products: Product[];
  purchases?: Purchase[];
  vendorListings?: VendorListing[];
  marketPrices?: MarketPriceEntry[];
  value: string;
  onChange: (productName: string, matched?: Product) => void;
  placeholder?: string;
  required?: boolean;
  id?: string;
}

export const ProductSearchPicker: React.FC<ProductSearchPickerProps> = ({
  products,
  purchases = [],
  vendorListings = [],
  marketPrices = [],
  value,
  onChange,
  placeholder = 'Search 500+ products by name, brand, or category...',
  required = false,
  id,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  useEffect(() => {
    const onOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...products].sort((a, b) => a.name.localeCompare(b.name));
    if (!q) return sorted.slice(0, 60);

    const starts: Product[] = [];
    const includes: Product[] = [];
    for (const p of sorted) {
      const nameL = p.name.toLowerCase();
      const brandL = (p.brand || '').toLowerCase();
      const catL = (p.category || '').toLowerCase();
      if (nameL.startsWith(q)) {
        starts.push(p);
      } else if (nameL.includes(q) || brandL.includes(q) || catL.includes(q)) {
        includes.push(p);
      }
    }
    return [...starts, ...includes].slice(0, 60);
  }, [products, query]);

  const exactMatch = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return undefined;
    return products.find((p) => p.name.toLowerCase() === q);
  }, [products, query]);

  const resolveMatchedProduct = (prod?: Product): Product | undefined => {
    if (!prod) return undefined;
    const resolvedThumb = resolveProductThumbnailUrl({
      product: prod.name,
      brand: prod.brand,
      imageUrl: prod.image_url,
      products,
      purchases,
      vendorListings,
      marketPrices,
    });
    if (resolvedThumb && resolvedThumb !== prod.image_url) {
      return { ...prod, image_url: resolvedThumb };
    }
    return prod;
  };

  const selectProduct = (prod: Product) => {
    setQuery(prod.name);
    onChange(prod.name, resolveMatchedProduct(prod));
    setOpen(false);
  };

  const commitCustom = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const match = products.find((p) => p.name.toLowerCase() === trimmed.toLowerCase());
    onChange(match ? match.name : trimmed, resolveMatchedProduct(match));
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setOpen(true);
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      if (filtered.length > 0 && open) {
        e.preventDefault();
        const picked = filtered[highlightIdx] || filtered[0];
        if (picked) selectProduct(picked);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          required={required}
          value={query}
          onFocus={() => {
            setOpen(true);
            setHighlightIdx(0);
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            setQuery(nextVal);
            setHighlightIdx(0);
            setOpen(true);
            const matched = products.find(
              (p) => p.name.toLowerCase() === nextVal.trim().toLowerCase()
            );
            onChange(nextVal, resolveMatchedProduct(matched));
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full min-h-[42px] rounded-xl border border-slate-300 pl-9 pr-16 py-2 text-sm focus:border-[#1F5FCF] focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/20 bg-white"
        />
        <div className="absolute right-2 flex items-center gap-0.5">
          {query && (
            <button
              type="button"
              aria-label="Clear selected product"
              onClick={() => {
                setQuery('');
                onChange('', undefined);
                setOpen(true);
              }}
              className="p-1 text-slate-400 hover:text-slate-700 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            aria-label="Toggle product list"
            onClick={() => setOpen((v) => !v)}
            className="p-1 text-slate-400 hover:text-slate-700 rounded"
          >
            <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && (
        <div
          role="listbox"
          className="absolute z-40 mt-1.5 w-full bg-white border border-slate-200 rounded-xl shadow-lg max-h-56 overflow-y-auto divide-y divide-slate-100"
        >
          {query.trim() && !exactMatch && (
            <button
              type="button"
              onClick={commitCustom}
              className="w-full text-left px-3 py-2.5 text-xs font-semibold text-[#1F5FCF] hover:bg-blue-50 flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Use custom product: &ldquo;{query.trim()}&rdquo;</span>
            </button>
          )}

          {filtered.length === 0 ? (
            <div className="px-3 py-4 text-xs text-slate-500 text-center">
              No catalog match. Keep typing to use a custom product name.
            </div>
          ) : (
            filtered.map((prod, idx) => {
              const isSelected = prod.name.toLowerCase() === value.trim().toLowerCase();
              const isHighlighted = idx === highlightIdx;
              return (
                <button
                  key={prod.name}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onClick={() => selectProduct(prod)}
                  className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                    isHighlighted
                      ? 'bg-blue-50/90'
                      : isSelected
                        ? 'bg-slate-50'
                        : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ProductThumbnail
                      title={prod.name}
                      department={prod.category}
                      imageUrl={resolveProductThumbnailUrl({
                        product: prod.name,
                        brand: prod.brand,
                        imageUrl: prod.image_url,
                        products,
                        purchases,
                        vendorListings,
                        marketPrices,
                      })}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {prod.name}
                        {prod.brand ? (
                          <span className="text-xs font-normal text-slate-500"> · {prod.brand}</span>
                        ) : null}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {prod.category} · {prod.cadence}
                      </p>
                    </div>
                  </div>
                  {isSelected && <Check className="w-4 h-4 text-[#1F5FCF] shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
