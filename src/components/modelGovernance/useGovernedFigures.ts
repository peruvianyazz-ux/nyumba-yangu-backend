import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComplianceStaffHeaders } from '../../lib/complianceApi.ts';
import { modelGovernanceApi } from '../../lib/modelGovernanceApi.ts';
import type {
  AboutThisNumberPayload,
  UpsertFigureProvenanceInput,
} from '../../shared/modelGovernance/types.ts';

export interface UseGovernedFiguresOptions {
  sessionToken?: string | null;
  businessUid?: string;
  staffHeaders?: ComplianceStaffHeaders;
  isReadOnlyRole?: boolean;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

/**
 * Shared React hook for analytic consoles to:
 *  - persist computed figure provenance, confidence intervals, inputs & limitations cleanly
 *  - open the 'About this number' side panel from any analytic figure
 */
export function useGovernedFigures(
  opts: UseGovernedFiguresOptions,
  figuresToPersist: UpsertFigureProvenanceInput[] = []
) {
  const { sessionToken, businessUid, staffHeaders, isReadOnlyRole = false, onNotify } = opts;
  const [aboutPayload, setAboutPayload] = useState<AboutThisNumberPayload | null>(null);
  const lastFingerprintRef = useRef<string>('');

  useEffect(() => {
    if (!sessionToken || isReadOnlyRole) return;
    if (businessUid === '*') return;
    if (!figuresToPersist.length) return;

    const batch = figuresToPersist.slice(0, 50);
    const fingerprint = batch
      .map(
        (f) =>
          `${f.branch_id || '__consolidated__'}::${f.figure_key}::${f.point_value_text}::${f.calculation_date}::${f.model_version}`
      )
      .join('|');

    if (!fingerprint || fingerprint === lastFingerprintRef.current) return;
    lastFingerprintRef.current = fingerprint;

    void modelGovernanceApi
      .upsertFigures(
        sessionToken,
        {
          business_id: businessUid,
          figures: batch,
        },
        staffHeaders
      )
      .catch(() => {
        // Non-blocking provenance sync; interactive 'About this number' always carries client payload
      });
  }, [sessionToken, businessUid, staffHeaders, isReadOnlyRole, figuresToPersist]);

  const openAbout = useCallback((payload: AboutThisNumberPayload) => {
    setAboutPayload(payload);
  }, []);

  const closeAbout = useCallback(() => {
    setAboutPayload(null);
  }, []);

  return {
    aboutPayload,
    openAbout,
    closeAbout,
    drawerProps: {
      open: Boolean(aboutPayload),
      figurePayload: aboutPayload,
      sessionToken,
      businessUid,
      staffHeaders,
      isReadOnlyRole,
      onClose: closeAbout,
      onNotify,
    },
  };
}
