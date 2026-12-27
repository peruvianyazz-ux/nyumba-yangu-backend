import { useMemo, useState } from 'react';
import { FileDown } from 'lucide-react';
import { formatMoney, formatQty } from '../../shared/summaryCore';
import { categoryReportCsv, purchasesByCategory, salesByCategory } from '../../shared/taxonomy/categoryReport';
import type { EtimsVendorConfig, VendorRestockPurchase, VendorSale, VendorSku } from '../../shared/types';

interface Props {
  skus: VendorSku[];
  sales: VendorSale[];
  restocks: VendorRestockPurchase[];
  etimsConfig?: Partial<EtimsVendorConfig> | null;
  showTax: boolean;
}

export function CategoryReport({ skus, sales, restocks, etimsConfig, showTax }: Props) {
  const [view, setView] = useState<'sales' | 'purchases'>('sales');
  const salesRows = useMemo(() => salesByCategory(skus, sales, etimsConfig), [skus, sales, etimsConfig]);
  const purchaseRows = useMemo(() => purchasesByCategory(restocks), [restocks]);

  const download = () => {
    const url = URL.createObjectURL(
      new Blob([categoryReportCsv(salesRows, purchaseRows)], { type: 'text/csv;charset=utf-8' })
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'maze_category_report.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const rows =
    view === 'sales'
      ? salesRows.map((r) => ({
          key: r.key,
          name: r.name,
          main: formatMoney(r.sales),
          details: [
            `${formatQty(r.units)} units`,
            ...(showTax ? [`Tax ${formatMoney(r.tax)}`] : []),
            `Gross profit ${formatMoney(r.profit)}`,
            ...(r.returns > 0 ? [`Returns ${formatMoney(r.returns)}`] : []),
          ],
        }))
      : purchaseRows.map((r) => ({
          key: r.key,
          name: r.name,
          main: formatMoney(r.spent),
          details: [`${formatQty(r.units)} units`],
        }));

  return (
    <section aria-label="Report by category" className="bento-glass p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold text-slate-900">By category</h3>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Report type" className="inline-flex rounded-xl border border-slate-300 bg-white p-0.5">
            {(['sales', 'purchases'] as const).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                onClick={() => setView(id)}
                className={`min-h-[36px] px-3 rounded-[10px] text-xs font-semibold ${
                  view === id ? 'bg-slate-900 text-white' : 'text-slate-700'
                }`}
              >
                {id === 'sales' ? 'Sales' : 'Purchases'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={download}
            disabled={!salesRows.length && !purchaseRows.length}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 disabled:opacity-50"
          >
            <FileDown className="w-3.5 h-3.5" />
            Download CSV
          </button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">No {view} in these dates.</p>
      ) : (
        <ul className="divide-y divide-slate-200">
          {rows.map((row) => (
            <li key={row.key} className="py-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words text-sm font-semibold text-slate-900">{row.name}</span>
                <span className="shrink-0 text-sm font-bold text-slate-900 tabular-nums">{row.main}</span>
              </div>
              <p className="text-xs text-slate-500 tabular-nums">{row.details.join(' · ')}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-500">
        Each {view === 'sales' ? 'sale' : 'purchase'} stays in the category the product had when it was recorded.
      </p>
    </section>
  );
}
