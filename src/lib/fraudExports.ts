import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import { FRAUD_DETECTOR_LABELS } from '../shared/fraud/detectors.ts';
import type { FraudEvidencePack } from '../shared/fraud/types.ts';
import { COPYRIGHT_NOTICE } from '../shared/syncCore.ts';

function cleanPdfText(text: unknown): string {
  return String(text ?? '')
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201c|\u201d/g, '"')
    .replace(/\u00b7/g, ' | ')
    .replace(/\u2192/g, '->');
}

function fmtKesMinor(minor: number): string {
  const kes = Number(minor || 0) / 100;
  return `KES ${kes.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function safeSlug(shopName: string): string {
  return (
    String(shopName || 'maze')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'maze'
  );
}

export function exportFraudEvidencePackJson(
  pack: FraudEvidencePack,
  shopName = 'maze'
): void {
  const json = JSON.stringify(pack, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeSlug(shopName)}-fraud-evidence-pack-${pack.generated_at.slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportFraudEvidencePackExcel(
  pack: FraudEvidencePack,
  shopName = 'maze'
): void {
  const wb = XLSX.utils.book_new();

  const alertRows = pack.alerts.map(({ alert }) => ({
    Alert_ID: alert.id,
    Status: alert.status.toUpperCase(),
    Severity: alert.severity,
    Risk_Score: alert.risk_score,
    Detector: FRAUD_DETECTOR_LABELS[alert.detector_key] || alert.detector_key,
    Branch: alert.branch_id,
    Title: alert.title,
    Subject: `${alert.subject_type}:${alert.subject_label}`,
    Exposure_KES: Number((alert.exposure_minor / 100).toFixed(2)),
    Metric_Value: alert.metric_value,
    Threshold_Value: alert.threshold_value,
    Window_Start: alert.window_start,
    Window_End: alert.window_end,
    Evidence_Count: alert.evidence_count,
    Reviewed_By: alert.reviewed_by || '',
    Reviewed_At: alert.reviewed_at || '',
    Resolution_Note: alert.resolution_note || '',
    Summary: alert.summary,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(alertRows), 'Ranked_Alerts');

  const evidenceRows = pack.alerts.flatMap(({ alert, evidence }) =>
    evidence.map((ev) => ({
      Alert_ID: alert.id,
      Alert_Title: alert.title,
      Detector: alert.detector_key,
      Status: alert.status.toUpperCase(),
      Evidence_ID: ev.id,
      Evidence_Type: ev.evidence_type,
      Record_ID: ev.record_id,
      Record_Ref: ev.record_ref || '',
      Occurred_At: ev.occurred_at,
      Actor_ID: ev.actor_id || '',
      Actor_Name: ev.actor_name || '',
      Branch: ev.branch_id,
      Amount_KES: Number((ev.amount_minor / 100).toFixed(2)),
      Detail_JSON: ev.detail_json,
    }))
  );
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(evidenceRows), 'Evidence_Rows');

  const policyEntries = Object.entries(pack.policy_snapshot).map(([key, val]) => ({
    Policy_Field: key,
    Value: Array.isArray(val) ? val.join(', ') : String(val),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(policyEntries), 'Threshold_Policy');

  XLSX.writeFile(
    wb,
    `${safeSlug(shopName)}-fraud-evidence-pack-${pack.generated_at.slice(0, 10)}.xlsx`
  );
}

export function exportFraudEvidencePackPdf(
  pack: FraudEvidencePack,
  shopName = 'Maze Business'
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 44;

  const ensureSpace = (needed = 26) => {
    if (y + needed > 785) {
      doc.addPage();
      y = 44;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('AUDIT EVIDENCE PACK - FRAUD & ANOMALY DETECTION', 40, y);
  y += 18;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    cleanPdfText(
      `Business: ${shopName} | Scope: ${pack.branch_id} | Exported by: ${pack.exported_by}`
    ),
    40,
    y
  );
  y += 14;
  doc.text(
    cleanPdfText(
      `Generated: ${pack.generated_at.slice(0, 19).replace('T', ' ')} UTC | Alerts: ${
        pack.alert_count
      } | Total Exposure: ${fmtKesMinor(pack.total_exposure_minor)}`
    ),
    40,
    y
  );
  y += 12;
  doc.setDrawColor(180);
  doc.line(40, y, 555, y);
  y += 18;

  if (pack.alerts.length === 0) {
    doc.text('No alerts included in this audit evidence pack.', 40, y);
  }

  for (const { alert, evidence } of pack.alerts) {
    ensureSpace(88);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(
      cleanPdfText(
        `[${alert.severity} | Score ${alert.risk_score}/100 | ${alert.status.toUpperCase()}] ${alert.title}`
      ).slice(0, 92),
      40,
      y
    );
    y += 14;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);

    const summaryLines = doc.splitTextToSize(cleanPdfText(alert.summary), 510) as string[];
    for (const line of summaryLines) {
      ensureSpace(13);
      doc.text(line, 44, y);
      y += 12;
    }

    ensureSpace(16);
    doc.text(
      cleanPdfText(
        `Detector: ${alert.detector_key} | Branch: ${alert.branch_id} | Exposure: ${fmtKesMinor(
          alert.exposure_minor
        )} | Window: ${alert.window_start} to ${alert.window_end}`
      ),
      44,
      y
    );
    y += 13;

    if (alert.reviewed_by || alert.resolution_note) {
      ensureSpace(15);
      doc.text(
        cleanPdfText(
          `Audit Review: ${alert.reviewed_by || 'n/a'} (${alert.reviewed_at || 'n/a'}) - ${
            alert.resolution_note || 'No note'
          }`
        ).slice(0, 96),
        44,
        y
      );
      y += 13;
    }

    if (evidence.length > 0) {
      ensureSpace(22);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.text(`Supporting Evidence (${evidence.length} row(s)):`, 48, y);
      y += 12;
      doc.setFont('helvetica', 'normal');
      for (const ev of evidence.slice(0, 20)) {
        ensureSpace(13);
        const line = cleanPdfText(
          `- ${ev.occurred_at.slice(0, 16).replace('T', ' ')} | ${ev.evidence_type} | ${
            ev.record_ref || ev.record_id
          } | ${ev.actor_name || ev.actor_id || 'system'} | ${fmtKesMinor(ev.amount_minor)}`
        );
        doc.text(line.slice(0, 102), 52, y);
        y += 11.5;
      }
      if (evidence.length > 20) {
        ensureSpace(12);
        doc.text(`... +${evidence.length - 20} additional rows included in JSON/Excel pack`, 52, y);
        y += 12;
      }
    }
    y += 10;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(110);
  doc.text(
    cleanPdfText(`${COPYRIGHT_NOTICE} | Pack v${pack.pack_version}`),
    40,
    815
  );
  doc.save(
    `${safeSlug(shopName)}-fraud-evidence-pack-${pack.generated_at.slice(0, 10)}.pdf`
  );
}
