import React, { useState } from 'react';
import { LogOut, Store } from 'lucide-react';
import { api } from '../lib/api.ts';
import { KENYA_COUNTIES, townsForCounty } from '../shared/kenyaLocations.ts';
import type { BusinessVerticalId } from '../shared/businessVerticals.ts';
import type { SessionInfo, VendorProfile } from '../shared/types.ts';
import { BusinessTypeSelectorGrid } from './BusinessTypeSelectorGrid.tsx';
import { LocationSearchSelect } from './LocationSearchSelect.tsx';
import { StoreIconPicker } from './StoreIconPicker.tsx';

interface BusinessAccountGateProps {
  session: SessionInfo;
  onUpgraded: (role: 'consumer' | 'vendor' | 'admin', profile: VendorProfile) => void;
  onSignOut: () => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export const BusinessAccountGate: React.FC<BusinessAccountGateProps> = ({
  session,
  onUpgraded,
  onSignOut,
  onNotify,
}) => {
  const [businessType, setBusinessType] = useState<BusinessVerticalId | ''>('');
  const [shopName, setShopName] = useState(session.username);
  const [county, setCounty] = useState('Nairobi');
  const [town, setTown] = useState('Nairobi CBD');
  const [exactLocation, setExactLocation] = useState('');
  const [contactInfo, setContactInfo] = useState(session.phone_number || session.email || '');
  const [vendorIcon, setVendorIcon] = useState<string | undefined>('icon:mart-bag');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleActivateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!businessType) {
      setError('Please select your Business Type to continue.');
      return;
    }
    if (!county.trim() || !town.trim() || !exactLocation.trim()) {
      setError('County, Town, and Exact Shop Location are required.');
      return;
    }
    setSaving(true);
    try {
      const nextProfile: VendorProfile = {
        shop_name: shopName.trim() || session.username,
        county: county.trim(),
        town: town.trim(),
        exact_location: exactLocation.trim(),
        contact_info: contactInfo.trim() || undefined,
        icon: vendorIcon || undefined,
        business_type: businessType,
      };
      const res = await api.updateProfileSettings(session.token, {
        enable_vendor: true,
        vendor_profile: nextProfile,
      });
      onNotify('Business shop activated — welcome to Maze® Business!');
      onUpgraded(res.role, res.vendor_profile || nextProfile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to activate business profile');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen warm-bento-canvas text-[#0F172A] px-4 py-8 flex items-center justify-center">
      <div className="w-full max-w-2xl bento-glass p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/business-icon.png"
              alt="Maze® Business"
              className="w-11 h-11 rounded-2xl border border-emerald-200 object-cover bg-white shrink-0"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900">
                Activate Your Maze® Business Shop
              </h1>
              <p className="text-xs text-slate-600">
                Signed in as <strong>@{session.username}</strong> (Household account). Set up your shop to use Maze® Business, or sign in with a Business account. For personal household tracking, use the separate <strong>Maze®</strong> Consumer app.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void onSignOut()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>

        <form onSubmit={handleActivateBusiness} className="space-y-4">
          <BusinessTypeSelectorGrid
            variant="light"
            compact
            activeType={businessType}
            saving={saving}
            title="Select Business Type *"
            subtitle="Choose the category that best fits your shop or service."
            onSelect={setBusinessType}
          />

          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Shop / Business Name *
                </label>
                <input
                  type="text"
                  required
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[40px]"
                  placeholder="e.g. Mama Njeri Minimart"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Contact Phone / WhatsApp
                </label>
                <input
                  type="text"
                  value={contactInfo}
                  onChange={(e) => setContactInfo(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[40px]"
                  placeholder="e.g. 0712 345 678"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">County *</label>
                <select
                  value={county}
                  onChange={(e) => {
                    const nextCounty = e.target.value;
                    setCounty(nextCounty);
                    const nextTowns = townsForCounty(nextCounty);
                    setTown(nextTowns[0] || '');
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[40px]"
                >
                  {KENYA_COUNTIES.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Town / Estate *
                </label>
                <LocationSearchSelect
                  value={town}
                  county={county}
                  allowCustom
                  required
                  variant="light"
                  onChange={(nextTown, matchedCounty) => {
                    setTown(nextTown);
                    if (matchedCounty && matchedCounty !== county) {
                      setCounty(matchedCounty);
                    }
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Exact Shop / Pick-up Location *
              </label>
              <input
                type="text"
                required
                value={exactLocation}
                onChange={(e) => setExactLocation(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[40px]"
                placeholder="e.g. Moi Avenue, opposite Posta Stage"
              />
            </div>

            <StoreIconPicker value={vendorIcon} shopName={shopName} onChange={setVendorIcon} compact />
          </div>

          {error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-sm font-bold min-h-[46px] shadow-xs disabled:opacity-60"
          >
            <Store className="w-4 h-4" />
            {saving ? 'Activating Shop...' : 'Activate Shop & Open Maze® Business'}
          </button>
        </form>
      </div>
    </div>
  );
};
