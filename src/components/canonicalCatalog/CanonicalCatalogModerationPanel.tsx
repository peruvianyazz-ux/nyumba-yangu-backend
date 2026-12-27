import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import { Check, Layers, Plus, RefreshCw, Search, ShieldAlert, X } from 'lucide-react';
import {
  createCanonicalAlias,
  listAliases,
  listCanonicalItems,
  listCanonicalOffers,
  listModerationQueue,
  listRegulatoryClasses,
  listSynonyms,
  resolveCanonicalProduct,
  resolveModerationQueueItem,
  upsertCanonicalItem,
  upsertCanonicalSynonym,
} from '../../lib/canonicalCatalogApi.ts';
import type {
  CanonicalCatalogItem,
  CanonicalModerationQueueItem,
  CanonicalProductAlias,
  CanonicalRegulatoryClassRule,
  CanonicalTokenSynonym,
  PresentedNetworkOffer,
} from '../../shared/canonicalCatalog/types.ts';
import { NetworkOffersComparisonCard } from './NetworkOffersComparisonCard.tsx';

type CatalogAdminTab = 'moderation' | 'catalog' | 'synonyms';

export const CanonicalCatalogModerationPanel: React.FC = () => {
  const [activeTab, setActiveTab] = useState<CatalogAdminTab>('moderation');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Moderation Queue State
  const [queueStatus, setQueueStatus] = useState<'PENDING' | 'ALL'>('PENDING');
  const [queue, setQueue] = useState<CanonicalModerationQueueItem[]>([]);
  const [selectedMatchByQueueId, setSelectedMatchByQueueId] = useState<Record<string, string>>({});
  const [busyQueueId, setBusyQueueId] = useState<string | null>(null);

  // Canonical Catalogue State
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<CanonicalCatalogItem[]>([]);
  const [selectedItem, setSelectedItem] = useState<CanonicalCatalogItem | null>(null);
  const [selectedOffers, setSelectedOffers] = useState<PresentedNetworkOffer[]>([]);
  const [selectedRegRule, setSelectedRegRule] = useState<CanonicalRegulatoryClassRule | null>(null);

  // New Canonical Item Form
  const [showNewForm, setShowNewForm] = useState(false);
  const [newStdName, setNewStdName] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [newManufacturer, setNewManufacturer] = useState('');
  const [newGtin, setNewGtin] = useState('');
  const [newUom, setNewUom] = useState('kg');
  const [newDept, setNewDept] = useState('Pantry & Kitchen');
  const [newRegClass, setNewRegClass] = useState('UNCLASSIFIED');
  const [newRefPriceKes, setNewRefPriceKes] = useState('');
  const [savingItem, setSavingItem] = useState(false);

  // Aliases, Synonyms & Regulatory Classes
  const [aliases, setAliases] = useState<CanonicalProductAlias[]>([]);
  const [synonyms, setSynonyms] = useState<CanonicalTokenSynonym[]>([]);
  const [regClasses, setRegClasses] = useState<CanonicalRegulatoryClassRule[]>([]);
  const [synType, setSynType] = useState<'TOKEN' | 'PHRASE'>('TOKEN');
  const [synSource, setSynSource] = useState('');
  const [synTarget, setSynTarget] = useState('');
  const [aliasTargetCanonicalId, setAliasTargetCanonicalId] = useState('');
  const [aliasTextDraft, setAliasTextDraft] = useState('');
  const [testResolveQuery, setTestResolveQuery] = useState('');
  const [testResolveResult, setTestResolveResult] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [qRows, catRows, synRows, regRows, aliasRows] = await Promise.all([
        listModerationQueue(queueStatus),
        listCanonicalItems({ q: searchQuery.trim() || undefined, limit: 40 }),
        listSynonyms(),
        listRegulatoryClasses(),
        listAliases(),
      ]);
      setQueue(qRows);
      setItems(catRows);
      setSynonyms(synRows);
      setRegClasses(regRows);
      setAliases(aliasRows);
      if (catRows.length > 0 && !aliasTargetCanonicalId) {
        setAliasTargetCanonicalId(catRows[0].id);
      }
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Could not load canonical catalogue data.',
      });
    } finally {
      setLoading(false);
    }
  }, [queueStatus, searchQuery, aliasTargetCanonicalId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleInspectItem = async (item: CanonicalCatalogItem) => {
    setSelectedItem(item);
    try {
      const res = await listCanonicalOffers(item.id);
      setSelectedOffers(res.offers);
      setSelectedRegRule(res.regulatory_class);
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Failed to load offers.',
      });
    }
  };

  const handleResolveQueue = async (
    qItem: CanonicalModerationQueueItem,
    action: 'APPROVE_LINK' | 'PROMOTE_NEW' | 'REJECT'
  ) => {
    const chosenId = selectedMatchByQueueId[qItem.id] || qItem.top_candidate_canonical_id || '';
    if (action === 'APPROVE_LINK' && !chosenId) {
      setFeedback({ tone: 'err', text: 'Select a target canonical product before approving link.' });
      return;
    }
    setBusyQueueId(qItem.id);
    setFeedback(null);
    try {
      const res = await resolveModerationQueueItem(qItem.id, {
        action,
        ...(action === 'APPROVE_LINK' ? { canonical_id: chosenId, create_alias: true } : {}),
        ...(action === 'PROMOTE_NEW'
          ? {
              standard_name: qItem.original_description,
              brand: qItem.original_brand,
              unit_of_measure: qItem.original_unit || 'unit',
              department: qItem.category_hint || 'Pantry & Kitchen',
              gtin: qItem.extracted_gtin,
              ref_price_minor: qItem.unit_price_minor,
            }
          : {}),
      });
      setFeedback({
        tone: 'ok',
        text: `Queue item ${res.queue_id} marked ${res.status}. Preserved seller text: "${res.preserved_original_description}".`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Moderation resolution failed.',
      });
    } finally {
      setBusyQueueId(null);
    }
  };

  const handleCreateCanonicalItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStdName.trim()) {
      setFeedback({ tone: 'err', text: 'Standard product name is required.' });
      return;
    }
    setSavingItem(true);
    setFeedback(null);
    try {
      const refMinor = Math.max(0, Math.round((Number(newRefPriceKes) || 0) * 100));
      const created = await upsertCanonicalItem({
        standard_name: newStdName.trim(),
        brand: newBrand.trim() || null,
        manufacturer: newManufacturer.trim() || null,
        gtin: newGtin.trim() || null,
        unit_of_measure: newUom.trim() || 'unit',
        department: newDept.trim() || 'Pantry & Kitchen',
        regulatory_class_code: newRegClass,
        ref_price_minor: refMinor,
        source_provenance: { source_system: 'admin_console', notes: 'Curated canonical SKU' },
        verification_status: 'NEEDS_VERIFICATION',
      });
      setFeedback({
        tone: 'ok',
        text: `Canonical product "${created.standard_name}" saved (${created.canonical_key}).`,
      });
      setNewStdName('');
      setNewBrand('');
      setNewManufacturer('');
      setNewGtin('');
      setNewRefPriceKes('');
      setShowNewForm(false);
      await loadData();
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Could not create canonical product.',
      });
    } finally {
      setSavingItem(false);
    }
  };

  const handleAddSynonym = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!synSource.trim() || !synTarget.trim()) return;
    setFeedback(null);
    try {
      await upsertCanonicalSynonym({
        synonym_type: synType,
        source_term: synSource.trim(),
        target_term: synTarget.trim(),
        verification_status: 'NEEDS_VERIFICATION',
      });
      setSynSource('');
      setSynTarget('');
      setFeedback({ tone: 'ok', text: 'Synonym rule saved.' });
      await loadData();
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to save synonym.' });
    }
  };

  const handleAddAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aliasTargetCanonicalId || !aliasTextDraft.trim()) return;
    setFeedback(null);
    try {
      await createCanonicalAlias({
        canonical_id: aliasTargetCanonicalId,
        alias_text: aliasTextDraft.trim(),
      });
      setAliasTextDraft('');
      setFeedback({ tone: 'ok', text: 'Product alias added.' });
      await loadData();
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Failed to add alias.' });
    }
  };

  const handleTestResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testResolveQuery.trim()) return;
    try {
      const res = await resolveCanonicalProduct({ q: testResolveQuery.trim() });
      if (res.canonical_item) {
        setTestResolveResult(
          `Matched "${res.canonical_item.standard_name}" (${res.canonical_item.id}) · Key: ${res.normalized_token_key}`
        );
      } else {
        setTestResolveResult(`Unmatched · Normalized key: ${res.normalized_token_key || 'none'}`);
      }
    } catch (err) {
      setTestResolveResult(err instanceof Error ? err.message : 'Resolution error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Canonical Product Catalogue &amp; Moderation
          </h3>
          <p className="text-xs text-slate-500">
            Formalised GTIN/UoM/regulatory master records, order-invariant aliases, seller identifier mappings, and unmatched moderation queue.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {[
            { id: 'moderation' as const, label: `Moderation Queue (${queue.length})` },
            { id: 'catalog' as const, label: `Canonical Items (${items.length})` },
            { id: 'synonyms' as const, label: 'Aliases & Synonyms' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg border text-xs ${
            feedback.tone === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 text-current opacity-70 hover:opacity-100"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {activeTab === 'moderation' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['PENDING', 'ALL'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setQueueStatus(st)}
                  className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                    queueStatus === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {st === 'PENDING' ? 'Pending Review' : 'All Submissions'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh Queue
            </button>
          </div>

          {queue.length === 0 ? (
            <div className="border border-slate-200 rounded-xl p-8 text-center space-y-1">
              <p className="text-sm font-semibold text-slate-900">No unmatched items in queue</p>
              <p className="text-xs text-slate-500">
                Seller and partner SKUs that cannot auto-resolve by GTIN, alias, or synonym key appear here with suggested matches.
              </p>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-200">
              {queue.map((qItem) => {
                const chosenCanonicalId =
                  selectedMatchByQueueId[qItem.id] || qItem.top_candidate_canonical_id || '';
                const busy = busyQueueId === qItem.id;
                return (
                  <div key={qItem.id} className="p-4 space-y-3">
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <p className="text-sm font-semibold text-slate-900">
                          {qItem.original_description}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span>Status: {qItem.status}</span>
                          <span aria-hidden="true">·</span>
                          <span>Type: {qItem.listing_type}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {qItem.seller_identifier_type}: {qItem.seller_identifier}
                          </span>
                          {qItem.extracted_gtin && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">GTIN {qItem.extracted_gtin}</span>
                            </>
                          )}
                          {qItem.original_unit && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Unit: {qItem.original_unit}</span>
                            </>
                          )}
                          {qItem.unit_price_minor > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                KES {(qItem.unit_price_minor / 100).toLocaleString()}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      {qItem.status === 'PENDING' && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busy || !chosenCanonicalId}
                            onClick={() => void handleResolveQueue(qItem, 'APPROVE_LINK')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve &amp; Link
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResolveQueue(qItem, 'PROMOTE_NEW')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Promote New
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResolveQueue(qItem, 'REJECT')}
                            className="px-3 py-1.5 rounded-lg border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>

                    {qItem.status === 'PENDING' && (
                      <div className="bg-slate-50 rounded-lg p-3 space-y-2">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                          <span>Suggested Canonical Matches</span>
                          <span className="text-slate-500">
                            {qItem.suggested_matches.length} candidate(s)
                          </span>
                        </div>
                        {qItem.suggested_matches.length > 0 ? (
                          <div className="space-y-1.5">
                            {qItem.suggested_matches.map((cand) => (
                              <label
                                key={cand.canonical_id}
                                className="flex items-center justify-between gap-3 px-3 py-2 rounded-md bg-white border border-slate-200 text-xs cursor-pointer hover:border-slate-400"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="radio"
                                    name={`cand_${qItem.id}`}
                                    checked={chosenCanonicalId === cand.canonical_id}
                                    onChange={() =>
                                      setSelectedMatchByQueueId((prev) => ({
                                        ...prev,
                                        [qItem.id]: cand.canonical_id,
                                      }))
                                    }
                                  />
                                  <div className="min-w-0">
                                    <p className="font-semibold text-slate-900 truncate">
                                      {cand.standard_name}
                                    </p>
                                    <p className="text-slate-500 truncate">
                                      {cand.match_reasons.join(' · ')}
                                    </p>
                                  </div>
                                </div>
                                <span className="font-mono tabular-nums text-slate-700 shrink-0">
                                  {(cand.score_bps / 100).toFixed(0)}%
                                </span>
                              </label>
                            ))}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 text-xs text-slate-600">
                            <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>
                              No existing matches above threshold. Select an item below or promote as a new canonical product.
                            </span>
                          </div>
                        )}
                        {items.length > 0 && (
                          <div className="pt-1 flex items-center gap-2">
                            <label className="text-xs text-slate-600 whitespace-nowrap">
                              Override target:
                            </label>
                            <MazeSelect
                              value={chosenCanonicalId}
                              onChange={(e) =>
                                setSelectedMatchByQueueId((prev) => ({
                                  ...prev,
                                  [qItem.id]: e.target.value,
                                }))
                              }
                              className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs"
                            >
                              <option value="">-- Choose canonical product --</option>
                              {items.map((it) => (
                                <option key={it.id} value={it.id}>
                                  {it.standard_name} ({it.unit_of_measure})
                                </option>
                              ))}
                            </MazeSelect>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'catalog' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search standard name, brand, manufacturer, or GTIN..."
                className="w-full rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowNewForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {showNewForm ? 'Close Form' : 'New Canonical SKU'}
            </button>
          </div>

          {showNewForm && (
            <form
              onSubmit={handleCreateCanonicalItem}
              className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3"
            >
              <h4 className="text-xs font-bold text-slate-900">
                Create Formal Canonical Catalogue Product
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={newStdName}
                  onChange={(e) => setNewStdName(e.target.value)}
                  placeholder="Standard name *"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={newBrand}
                  onChange={(e) => setNewBrand(e.target.value)}
                  placeholder="Brand"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={newManufacturer}
                  onChange={(e) => setNewManufacturer(e.target.value)}
                  placeholder="Manufacturer"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={newGtin}
                  onChange={(e) => setNewGtin(e.target.value)}
                  placeholder="GS1 GTIN (8/12/13/14 digits)"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono"
                />
                <input
                  type="text"
                  value={newUom}
                  onChange={(e) => setNewUom(e.target.value)}
                  placeholder="Unit of measure (kg, L, tablet)"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <MazeSelect
                  value={newRegClass}
                  onChange={(e) => setNewRegClass(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  {regClasses.map((rc) => (
                    <option key={rc.id} value={rc.class_code}>
                      {rc.class_code} ({rc.authority_code})
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="text"
                  value={newDept}
                  onChange={(e) => setNewDept(e.target.value)}
                  placeholder="Department"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={newRefPriceKes}
                  onChange={(e) => setNewRefPriceKes(e.target.value)}
                  placeholder="Ref price (KES)"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs tabular-nums"
                />
                <button
                  type="submit"
                  disabled={savingItem}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingItem ? 'Saving...' : 'Save Canonical Product'}
                </button>
              </div>
            </form>
          )}

          <div className="border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2.5 px-3 font-semibold">Standard Name</th>
                  <th className="py-2.5 px-3 font-semibold">GTIN</th>
                  <th className="py-2.5 px-3 font-semibold">Brand / Manufacturer</th>
                  <th className="py-2.5 px-3 font-semibold">UoM</th>
                  <th className="py-2.5 px-3 font-semibold">Reg. Class</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Ref Price</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Offers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-semibold text-slate-900">
                      {item.standard_name}
                      <div className="text-[11px] font-normal text-slate-500 font-mono">
                        {item.canonical_key}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                      {item.gtin || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {[item.brand, item.manufacturer].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{item.unit_of_measure}</td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {item.regulatory_class_code} · {item.verification_status}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-800">
                      {item.ref_price_minor > 0
                        ? `KES ${(item.ref_price_minor / 100).toLocaleString()}`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => void handleInspectItem(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                      >
                        <Layers className="w-3 h-3" />
                        Inspect Offers
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedItem && (
            <NetworkOffersComparisonCard
              standardName={selectedItem.standard_name}
              gtin={selectedItem.gtin}
              brand={selectedItem.brand}
              manufacturer={selectedItem.manufacturer}
              unitOfMeasure={selectedItem.unit_of_measure}
              regulatoryClassName={
                selectedRegRule
                  ? `${selectedRegRule.name} (${selectedRegRule.verification_status})`
                  : selectedItem.regulatory_class_code
              }
              offers={selectedOffers}
            />
          )}
        </div>
      )}

      {activeTab === 'synonyms' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="border border-slate-200 rounded-xl p-4 space-y-3">
            <h4 className="text-xs font-bold text-slate-900">
              Resolution Tester (Word-Order &amp; Synonym Check)
            </h4>
            <form onSubmit={handleTestResolve} className="flex gap-2">
              <input
                type="text"
                value={testResolveQuery}
                onChange={(e) => setTestResolveQuery(e.target.value)}
                placeholder="Try 'rice pishori' or 'pishori rice'..."
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold whitespace-nowrap"
              >
                Resolve
              </button>
            </form>
            {testResolveResult && (
              <p className="text-xs text-slate-700 bg-slate-50 rounded-lg px-3 py-2 border border-slate-200">
                {testResolveResult}
              </p>
            )}

            <h4 className="text-xs font-bold text-slate-900 pt-2">
              Add Token / Phrase Synonym
            </h4>
            <form onSubmit={handleAddSynonym} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <MazeSelect
                value={synType}
                onChange={(e) => setSynType(e.target.value === 'PHRASE' ? 'PHRASE' : 'TOKEN')}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                <option value="TOKEN">Token</option>
                <option value="PHRASE">Phrase</option>
              </MazeSelect>
              <input
                type="text"
                value={synSource}
                onChange={(e) => setSynSource(e.target.value)}
                placeholder="Source term (e.g. mchele)"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={synTarget}
                onChange={(e) => setSynTarget(e.target.value)}
                placeholder="Canonical term (e.g. rice)"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold whitespace-nowrap"
              >
                Save Synonym
              </button>
            </form>

            <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto text-xs">
              {synonyms.map((s) => (
                <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                  <span>
                    <span className="font-semibold text-slate-900">{s.source_term}</span>
                    <span className="text-slate-400 mx-1.5">→</span>
                    <span className="font-semibold text-emerald-800">{s.target_term}</span>
                  </span>
                  <span className="text-slate-500">
                    {s.synonym_type} · {s.verification_status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl p-4 space-y-3">
            <h4 className="text-xs font-bold text-slate-900">
              Product Aliases &amp; Regulatory Classes
            </h4>
            <form onSubmit={handleAddAlias} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <MazeSelect
                value={aliasTargetCanonicalId}
                onChange={(e) => setAliasTargetCanonicalId(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                {items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.standard_name}
                  </option>
                ))}
              </MazeSelect>
              <input
                type="text"
                value={aliasTextDraft}
                onChange={(e) => setAliasTextDraft(e.target.value)}
                placeholder="Alias (e.g. Rice Pishori)"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold whitespace-nowrap"
              >
                Add Alias
              </button>
            </form>

            <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto text-xs">
              {aliases.map((a) => (
                <div key={a.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-900 truncate">{a.alias_text}</span>
                  <span className="font-mono text-slate-500 shrink-0">{a.normalized_token_key}</span>
                </div>
              ))}
            </div>

            <h4 className="text-xs font-bold text-slate-900 pt-2">
              Effective-Dated Regulatory Classes
            </h4>
            <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto text-xs">
              {regClasses.map((rc) => (
                <div key={rc.id} className="py-1.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">
                      {rc.class_code} · {rc.authority_code}
                    </p>
                    <p className="text-slate-500 truncate">{rc.name}</p>
                  </div>
                  <span className="text-slate-500 shrink-0">{rc.verification_status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
