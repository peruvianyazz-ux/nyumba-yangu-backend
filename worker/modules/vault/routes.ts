import { base64ToBytes } from '../../../src/shared/storage/service.ts';
import {
  buildExpiryReminderMessage,
  evaluateDocumentExpiry,
  type DocumentExpiryReminderRecord,
  type VaultCategory,
  type VaultDocumentRecord,
} from '../../../src/shared/vault/contractVault.ts';
import { GuardError, jsonResponse, requireBusiness, requirePermission, resolveConsolidatedOrBranchScope } from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  extractIdempotencyKey,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import { WorkerStorageService } from '../storage/service.ts';
import { startWorkflowInstanceD1 } from '../workflows/service.ts';
import type { WorkerModule } from '../registry.ts';

const VALID_CATEGORIES = new Set<VaultCategory>([
  'CONTRACT',
  'FRANCHISE_AGREEMENT',
  'LEASE',
  'LICENSE_PERMIT',
  'COMPLIANCE',
  'SUPPLIER_CONTRACT',
  'EMPLOYEE_CONTRACT',
  'OTHER',
]);

function mapVaultDocument(row: VaultDocumentRecord, asOfDate: string): VaultDocumentRecord {
  const evalRes = evaluateDocumentExpiry({
    expiryDate: row.expiry_date,
    reminderDaysBefore: row.reminder_days_before,
    vaultStatus: row.vault_status,
    archivedAt: row.archived_at,
    asOfDate,
  });
  return {
    ...row,
    reminder_days_before: Number(row.reminder_days_before ?? 30),
    expiry_alert_state: evalRes.expiry_alert_state,
    days_to_expiry: evalRes.days_to_expiry,
  };
}

export const vaultContractsModule: WorkerModule = {
  name: 'vaultContracts',
  register(router) {
    router.get('/api/v2/vault-contracts', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const branchClause = branchScope === '__consolidated__' ? '' : ' AND branch_id = ?';
      const branchBinds = branchScope === '__consolidated__' ? [businessId] : [businessId, branchScope];
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();
      const categoryFilter = cleanText(url.searchParams.get('category'), 40)?.toUpperCase() || '';
      const alertFilter = cleanText(url.searchParams.get('alert_state'), 24)?.toUpperCase() || '';
      const q = (cleanText(url.searchParams.get('q'), 80) || '').toLowerCase();

      const [docsRes, remRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size,
                  uploaded_by, linked_entity, filename, storage_backend,
                  vault_category, title, counterparty_name, contract_ref, effective_date,
                  expiry_date, reminder_days_before, vault_status, owner_uid, notes,
                  last_reminded_at, archived_at, created_at, updated_at
           FROM documents
           WHERE business_id = ?${branchClause}
             AND (kind IN ('uploaded_document', 'vault_file') OR vault_category IS NOT NULL OR expiry_date IS NOT NULL)
           ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, created_at DESC
           LIMIT 100`
        )
          .bind(...branchBinds)
          .all<VaultDocumentRecord>(),
        env.DB.prepare(
          `SELECT * FROM document_expiry_reminders
           WHERE business_id = ?${branchClause}
           ORDER BY CASE WHEN status IN ('PENDING', 'SENT') THEN 0 ELSE 1 END, remind_on_date DESC
           LIMIT 100`
        )
          .bind(...branchBinds)
          .all<DocumentExpiryReminderRecord>(),
      ]);

      let enriched = (docsRes.results || []).map((r) => mapVaultDocument(r, asOfDate));
      if (categoryFilter && categoryFilter !== 'ALL') {
        enriched = enriched.filter((d) => (d.vault_category || 'OTHER') === categoryFilter);
      }
      if (alertFilter && alertFilter !== 'ALL') {
        enriched = enriched.filter((d) => d.expiry_alert_state === alertFilter);
      }
      if (q) {
        enriched = enriched.filter((d) =>
          `${d.title || ''} ${d.filename || ''} ${d.counterparty_name || ''} ${d.contract_ref || ''}`
            .toLowerCase()
            .includes(q)
        );
      }

      const summary = {
        total: enriched.length,
        expired: enriched.filter((d) => d.expiry_alert_state === 'EXPIRED').length,
        due_soon: enriched.filter((d) => d.expiry_alert_state === 'DUE_SOON').length,
        active: enriched.filter((d) => d.expiry_alert_state === 'ACTIVE').length,
        pending_reminders: (remRes.results || []).filter(
          (r) => r.status === 'PENDING' || r.status === 'SENT'
        ).length,
      };

      return jsonResponse({
        ok: true,
        business_id: businessId,
        as_of_date: asOfDate,
        documents: enriched,
        reminders: remRes.results || [],
        summary,
      });
    });

    router.post('/api/v2/vault-contracts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'purchases.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const title = cleanText(body.title, 160);
      const filename = cleanText(body.filename, 120) || (title ? `${title.replace(/\s+/g, '_')}.txt` : 'contract.txt');
      if (!title) {
        throw new GuardError(400, 'MISSING_TITLE', 'Document/contract title is required.');
      }

      const rawCat = String(body.vault_category || 'CONTRACT').trim().toUpperCase() as VaultCategory;
      const vaultCategory: VaultCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : 'CONTRACT';
      const effectiveDate = cleanText(body.effective_date, 10);
      const expiryDate = cleanText(body.expiry_date, 10);
      if (effectiveDate && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
        throw new GuardError(400, 'INVALID_DATE', 'effective_date must be YYYY-MM-DD.');
      }
      if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
        throw new GuardError(400, 'INVALID_DATE', 'expiry_date must be YYYY-MM-DD.');
      }
      const reminderDaysBefore = Math.max(0, Math.min(365, Math.trunc(Number(body.reminder_days_before ?? 30))));

      let bytes: Uint8Array;
      let mimeType = cleanText(body.mime_type, 80) || 'application/octet-stream';
      if (typeof body.content_base64 === 'string' && body.content_base64.trim()) {
        bytes = base64ToBytes(body.content_base64.trim());
      } else {
        const textContent =
          typeof body.content_text === 'string' && body.content_text.trim()
            ? body.content_text
            : `Vault Document: ${title}\nRef: ${cleanText(body.contract_ref, 64) || 'N/A'}\nCounterparty: ${cleanText(body.counterparty_name, 120) || 'N/A'}\nExpiry: ${expiryDate || 'None'}`;
        bytes = new TextEncoder().encode(textContent);
        mimeType = 'text/plain; charset=utf-8';
      }

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const storage = new WorkerStorageService(env);
      const stored = await storage.put({
        businessId,
        branchId,
        kind: 'vault_file',
        bytes,
        mimeType,
        uploadedBy: actorUid,
        linkedEntity: cleanText(body.linked_entity, 120) || `vault:${vaultCategory.toLowerCase()}`,
        filename,
        nowIso,
      });

      const counterpartyName = cleanText(body.counterparty_name, 140);
      const contractRef = cleanText(body.contract_ref, 64);
      const ownerUid = cleanText(body.owner_uid, 64) || actorUid;
      const notes = cleanText(body.notes, 300);

      await env.DB.prepare(
        `UPDATE documents
         SET vault_category = ?, title = ?, counterparty_name = ?, contract_ref = ?,
             effective_date = ?, expiry_date = ?, reminder_days_before = ?,
             vault_status = 'ACTIVE', owner_uid = ?, notes = ?, updated_at = ?
         WHERE business_id = ? AND id = ?`
      )
        .bind(
          vaultCategory,
          title,
          counterpartyName,
          contractRef,
          effectiveDate,
          expiryDate,
          reminderDaysBefore,
          ownerUid,
          notes,
          nowIso,
          businessId,
          stored.document.id
        )
        .run();

      const updatedRow = await env.DB.prepare(
        `SELECT id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size,
                uploaded_by, linked_entity, filename, storage_backend,
                vault_category, title, counterparty_name, contract_ref, effective_date,
                expiry_date, reminder_days_before, vault_status, owner_uid, notes,
                last_reminded_at, archived_at, created_at, updated_at
         FROM documents WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, stored.document.id)
        .first<VaultDocumentRecord>();

      const enrichedDoc = updatedRow ? mapVaultDocument(updatedRow, nowIso.slice(0, 10)) : null;

      let approvalWorkflow = null;
      if (body.require_renewal_approval === true) {
        approvalWorkflow = await startWorkflowInstanceD1({
          db: env.DB,
          businessId,
          branchId,
          entityType: 'vault_document',
          entityId: stored.document.id,
          actionType: 'CONTRACT_RENEWAL',
          summary: `Approve Contract Vault Item: ${title}${counterpartyName ? ` (${counterpartyName})` : ''}`,
          amountMinor: 0,
          payload: { document_id: stored.document.id, contract_ref: contractRef, expiry_date: expiryDate },
          actorUid,
          actorName: ctx.username,
          actorRole: ctx.role,
          idempotencyKey: `wf_${idempotencyKey}`,
          nowIso,
        });
      }

      const signed = await storage.createSignedUrl({
        businessId,
        documentId: stored.document.id,
        expiresInSec: 3600,
      });

      const responsePayload = {
        ok: true,
        business_id: businessId,
        document: enrichedDoc,
        signed_url: signed.url,
        workflow: approvalWorkflow
          ? { instance: approvalWorkflow.instance, approval: approvalWorkflow.approval }
          : null,
      };
      await buildIdempotencyStatement(
        env.DB,
        businessId,
        idempotencyKey,
        'documents',
        stored.document.id,
        responsePayload,
        nowIso
      ).run();

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'VAULT_DOCUMENT_STORED',
        entityType: 'vault_document',
        entityId: stored.document.id,
        actorUid,
        actorRole: ctx.role,
        payload: { title, vault_category: vaultCategory, expiry_date: expiryDate },
        createdAt: nowIso,
      });

      return jsonResponse(responsePayload);
    });

    router.patch('/api/v2/vault-contracts/:id', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'purchases.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const docId = cleanText(params.id, 64);
      if (!docId) throw new GuardError(400, 'MISSING_DOCUMENT_ID', 'Document id is required.');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const existing = await env.DB.prepare(
        `SELECT * FROM documents WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, docId)
        .first<VaultDocumentRecord>();
      if (!existing) throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Vault document not found.');
      requirePermission(ctx, 'purchases.create', existing.branch_id);
      const scopedIdempotencyKey = `${existing.branch_id}:${idempotencyKey}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const expiryDate =
        body.expiry_date !== undefined ? cleanText(body.expiry_date, 10) : existing.expiry_date;
      if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
        throw new GuardError(400, 'INVALID_DATE', 'expiry_date must be YYYY-MM-DD.');
      }
      const vaultStatus =
        body.vault_status === 'RENEWED' ||
        body.vault_status === 'EXPIRED' ||
        body.vault_status === 'ARCHIVED' ||
        body.vault_status === 'ACTIVE'
          ? String(body.vault_status)
          : existing.vault_status || 'ACTIVE';
      const nowIso = new Date().toISOString();
      const archivedAt = vaultStatus === 'ARCHIVED' ? existing.archived_at || nowIso : null;
      const reminderDays =
        body.reminder_days_before !== undefined
          ? Math.max(0, Math.min(365, Math.trunc(Number(body.reminder_days_before))))
          : Number(existing.reminder_days_before ?? 30);

      await env.DB.prepare(
        `UPDATE documents
         SET title = ?, counterparty_name = ?, contract_ref = ?, expiry_date = ?,
             reminder_days_before = ?, vault_status = ?, notes = ?, archived_at = ?, updated_at = ?
         WHERE business_id = ? AND id = ?`
      )
        .bind(
          cleanText(body.title, 160) || existing.title,
          body.counterparty_name !== undefined
            ? cleanText(body.counterparty_name, 140)
            : existing.counterparty_name,
          body.contract_ref !== undefined
            ? cleanText(body.contract_ref, 64)
            : existing.contract_ref,
          expiryDate,
          reminderDays,
          vaultStatus,
          body.notes !== undefined ? cleanText(body.notes, 300) : existing.notes,
          archivedAt,
          nowIso,
          businessId,
          docId
        )
        .run();

      const updated = await env.DB.prepare('SELECT * FROM documents WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, docId)
        .first<VaultDocumentRecord>();

      const responsePayload = {
        ok: true,
        business_id: businessId,
        document: updated ? mapVaultDocument(updated, nowIso.slice(0, 10)) : null,
      };
      await buildIdempotencyStatement(env.DB, businessId, scopedIdempotencyKey, 'documents', docId, responsePayload, nowIso).run();
      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/vault-contracts/check-expiry', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'purchases.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const branchClause = branchScope === '__consolidated__' ? '' : ' AND branch_id = ?';
      const branchBinds = branchScope === '__consolidated__' ? [businessId] : [businessId, branchScope];
      const idempotencyKey = extractIdempotencyKey(request, body);
      const scopedIdempotencyKey = idempotencyKey ? `${branchScope}:${idempotencyKey}` : '';
      if (scopedIdempotencyKey) {
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const asOfDate = cleanText(body.as_of_date, 10) || todayIsoDate();
      const nowIso = new Date().toISOString();
      const channel =
        body.channel === 'EMAIL' || body.channel === 'SMS' || body.channel === 'ALL'
          ? String(body.channel)
          : 'INBOX';

      const docsRes = await env.DB.prepare(
        `SELECT id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size,
                uploaded_by, linked_entity, filename, storage_backend,
                vault_category, title, counterparty_name, contract_ref, effective_date,
                expiry_date, reminder_days_before, vault_status, owner_uid, notes,
                last_reminded_at, archived_at, created_at, updated_at
         FROM documents
         WHERE business_id = ?${branchClause}
           AND expiry_date IS NOT NULL
           AND vault_status != 'ARCHIVED'
           AND archived_at IS NULL
         ORDER BY expiry_date ASC
         LIMIT 50`
      )
        .bind(...branchBinds)
        .all<VaultDocumentRecord>();

      const stmts: D1Statement[] = [];
      const generated: DocumentExpiryReminderRecord[] = [];

      for (const doc of docsRes.results || []) {
        const evalRes = evaluateDocumentExpiry({
          expiryDate: doc.expiry_date,
          reminderDaysBefore: doc.reminder_days_before,
          vaultStatus: doc.vault_status,
          archivedAt: doc.archived_at,
          asOfDate,
        });
        if (!evalRes.should_remind || !doc.expiry_date || evalRes.days_to_expiry === null) {
          continue;
        }
        const remId = nextId('drem');
        const msg = buildExpiryReminderMessage({
          title: doc.title,
          filename: doc.filename,
          contract_ref: doc.contract_ref,
          counterparty_name: doc.counterparty_name,
          expiry_date: doc.expiry_date,
          days_remaining: evalRes.days_to_expiry,
        });
        const remRecord: DocumentExpiryReminderRecord = {
          id: remId,
          business_id: businessId,
          branch_id: doc.branch_id || 'main',
          document_id: doc.id,
          remind_on_date: asOfDate,
          expiry_date: doc.expiry_date,
          days_remaining: evalRes.days_to_expiry,
          channel: channel as DocumentExpiryReminderRecord['channel'],
          status: 'PENDING',
          message: msg,
          acknowledged_by: null,
          acknowledged_at: null,
          idempotency_key: `rem:${doc.id}:${asOfDate}`,
          created_at: nowIso,
          updated_at: nowIso,
        };
        generated.push(remRecord);

        stmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO document_expiry_reminders (
              id, business_id, branch_id, document_id, remind_on_date, expiry_date,
              days_remaining, channel, status, message, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)`
          ).bind(
            remRecord.id,
            businessId,
            remRecord.branch_id,
            remRecord.document_id,
            remRecord.remind_on_date,
            remRecord.expiry_date,
            remRecord.days_remaining,
            remRecord.channel,
            remRecord.message,
            remRecord.idempotency_key,
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `UPDATE documents
             SET last_reminded_at = ?,
                 vault_status = CASE WHEN ? < 0 THEN 'EXPIRED' ELSE vault_status END,
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          ).bind(nowIso, evalRes.days_to_expiry, nowIso, businessId, doc.id)
        );
      }

      if (stmts.length > 0) {
        await runBatches(env.DB, stmts);
      }

      const responsePayload = {
        ok: true,
        business_id: businessId,
        as_of_date: asOfDate,
        checked_count: (docsRes.results || []).length,
        reminders_generated: generated.length,
        reminders: generated,
      };
      if (idempotencyKey) {
        await buildIdempotencyStatement(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'document_expiry_reminders',
          `sweep_${asOfDate}`,
          responsePayload,
          nowIso
        ).run();
      }

      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/vault-contracts/reminders/:id/ack', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'purchases.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const remId = cleanText(params.id, 64);
      if (!remId) throw new GuardError(400, 'MISSING_REMINDER_ID', 'Reminder id is required.');

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const nextStatus = body.status === 'DISMISSED' ? 'DISMISSED' : 'ACKNOWLEDGED';
      const reminder = await env.DB.prepare(
        'SELECT branch_id FROM document_expiry_reminders WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, remId)
        .first<{ branch_id: string }>();
      if (!reminder) throw new GuardError(404, 'REMINDER_NOT_FOUND', 'Expiry reminder not found.');
      requirePermission(ctx, 'purchases.create', reminder.branch_id);

      const info = await env.DB.prepare(
        `UPDATE document_expiry_reminders
         SET status = ?, acknowledged_by = ?, acknowledged_at = ?, updated_at = ?
         WHERE business_id = ? AND id = ?`
      )
        .bind(nextStatus, actorUid, nowIso, nowIso, businessId, remId)
        .run();

      if (Number(info.meta?.changes || 0) === 0) {
        throw new GuardError(404, 'REMINDER_NOT_FOUND', 'Expiry reminder not found.');
      }

      return jsonResponse({ ok: true, business_id: businessId, id: remId, status: nextStatus });
    });
  },
};
