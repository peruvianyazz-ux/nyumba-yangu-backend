import React, { useState } from 'react';
import { Check, Copy, FileText, Printer, X } from 'lucide-react';
import { minorToKesDisplay } from '../../shared/realEstate/engine.ts';
import type {
  RealEstateLandlordRecord,
  RealEstateLandlordStatementRecord,
  RealEstatePropertyRecord,
} from '../../shared/realEstate/types.ts';

interface RealEstateLandlordStatementPreviewProps {
  statement: RealEstateLandlordStatementRecord;
  landlord?: RealEstateLandlordRecord;
  property?: RealEstatePropertyRecord;
  agencyName?: string;
  onClose: () => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const RealEstateLandlordStatementPreview: React.FC<
  RealEstateLandlordStatementPreviewProps
> = ({ statement, landlord, property, agencyName, onClose }) => {
  const [copied, setCopied] = useState(false);

  const plainSummary = [
    `LANDLORD REMITTANCE STATEMENT — ${statement.statement_no}`,
    `Agency: ${agencyName || 'Maze Property Management'}`,
    `Property: ${property?.name || statement.property_id}`,
    `Landlord: ${landlord?.full_name || statement.landlord_id}${
      landlord?.kra_pin ? ` (PIN: ${landlord.kra_pin})` : ''
    }`,
    `Period: ${statement.period_ym}`,
    `----------------------------------------`,
    `Gross Rent Collected:       ${fmtKes(statement.gross_rent_collected_minor)}`,
    `Service Charge Collected:   ${fmtKes(statement.service_charge_collected_minor)}`,
    `Less Maintenance Deducted: -${fmtKes(statement.maintenance_deduction_minor)}`,
    `Less Mgmt Commission (${(statement.commission_bps / 100).toFixed(1)}%): -${fmtKes(
      statement.agent_commission_minor
    )}`,
    `----------------------------------------`,
    `NET PAYABLE TO LANDLORD:    ${fmtKes(statement.net_payable_minor)}`,
    `Status: ${statement.status}${
      statement.settlement_reference ? ` (Ref: ${statement.settlement_reference})` : ''
    }`,
  ].join('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(plainSummary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors in restricted iframes
    }
  };

  return (
    <div className="rounded-xl border border-emerald-300 bg-white p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-[#0F5132]" />
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Landlord Statement Preview · {statement.statement_no}
            </h4>
            <p className="text-[11px] text-slate-500">
              {landlord?.full_name || statement.landlord_id} ·{' '}
              {property?.name || statement.property_id} · Period {statement.period_ym}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Summary'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close statement preview"
            className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5 text-xs">
          <p>
            <span className="text-slate-500">Landlord Payout Method:</span>{' '}
            <strong className="uppercase">{landlord?.payout_method || 'bank'}</strong>{' '}
            {landlord?.payout_account ? `(${landlord.payout_account})` : ''}
          </p>
          {landlord?.kra_pin && (
            <p>
              <span className="text-slate-500">Landlord KRA PIN:</span>{' '}
              <span className="font-mono font-semibold">{landlord.kra_pin}</span>
            </p>
          )}
          <p>
            <span className="text-slate-500">Statement Status:</span>{' '}
            <strong className="text-[#0F5132]">{statement.status}</strong>
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-1.5 tabular-nums">
          <div className="flex justify-between">
            <span className="text-slate-600">Gross Rent Collected</span>
            <span className="font-mono font-semibold text-slate-900">
              {fmtKes(statement.gross_rent_collected_minor)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">Service Charge Collected</span>
            <span className="font-mono font-semibold text-slate-900">
              {fmtKes(statement.service_charge_collected_minor)}
            </span>
          </div>
          <div className="flex justify-between text-rose-700">
            <span>Less Maintenance Deductions (5235)</span>
            <span className="font-mono">-{fmtKes(statement.maintenance_deduction_minor)}</span>
          </div>
          <div className="flex justify-between text-emerald-800">
            <span>
              Less Agent Commission ({(statement.commission_bps / 100).toFixed(1)}% · 4028)
            </span>
            <span className="font-mono">-{fmtKes(statement.agent_commission_minor)}</span>
          </div>
          <div className="border-t border-slate-300 pt-1.5 flex justify-between text-sm font-bold text-slate-900">
            <span>Net Remittance Payable (2210)</span>
            <span className="font-mono text-[#0F5132]">{fmtKes(statement.net_payable_minor)}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
