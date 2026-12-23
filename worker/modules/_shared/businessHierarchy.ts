import type { Env } from '../../index.ts';

/**
 * Idempotently repairs the organisation/business skeleton for an already-verified business owner.
 * Called only when requireBusiness finds a missing business row; normal requests do not pay this write cost.
 */
export async function ensureBusinessHierarchyForOwner(db: Env['DB'], uid: string): Promise<void> {
  const stamp = new Date().toISOString();
  const statements = [
    db.prepare(`INSERT OR IGNORE INTO organisations
      (id, owner_uid, name, status, created_at, updated_at)
      SELECT 'org_' || u.uid, u.uid,
        COALESCE(
          CASE WHEN json_valid(u.vendor_profile) = 1
            THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.shop_name') AS TEXT)), '')
            ELSE NULL END,
          u.username
        ),
        'ACTIVE', COALESCE(NULLIF(u.created, ''), ?), ?
      FROM users u
      WHERE u.uid = ? AND (u.role = 'vendor' OR u.admin = 1 OR EXISTS
        (SELECT 1 FROM vendor_states vs WHERE vs.uid = u.uid))`).bind(stamp, stamp, uid),
    db.prepare(`INSERT OR IGNORE INTO legal_entities
      (id, organisation_id, business_id, legal_name, kra_pin, registration_no, tax_regime,
       verification_status, is_default, created_at, updated_at)
      SELECT 'ent_' || u.uid, 'org_' || u.uid, u.uid,
        COALESCE(
          CASE WHEN json_valid(u.vendor_profile) = 1
            THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.shop_name') AS TEXT)), '')
            ELSE NULL END,
          u.username
        ),
        NULL, NULL,
        CASE WHEN json_valid(u.vendor_profile) = 1
          THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.tax_regime') AS TEXT)), '')
          ELSE NULL END,
        'NEEDS_VERIFICATION', 1, COALESCE(NULLIF(u.created, ''), ?), ?
      FROM users u
      WHERE u.uid = ? AND (u.role = 'vendor' OR u.admin = 1 OR EXISTS
        (SELECT 1 FROM vendor_states vs WHERE vs.uid = u.uid))`).bind(stamp, stamp, uid),
    db.prepare(`INSERT OR IGNORE INTO businesses
      (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name,
       default_branch_id, status, created_at, updated_at)
      SELECT u.uid, u.uid, 'org_' || u.uid, 'ent_' || u.uid,
        CASE WHEN json_valid(u.vendor_profile) = 1
          THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.business_type') AS TEXT)), '')
          ELSE NULL END,
        COALESCE(
          CASE WHEN json_valid(u.vendor_profile) = 1
            THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.shop_name') AS TEXT)), '')
            ELSE NULL END,
          u.username
        ),
        'main', 'ACTIVE', COALESCE(NULLIF(u.created, ''), ?), ?
      FROM users u
      WHERE u.uid = ? AND (u.role = 'vendor' OR u.admin = 1 OR EXISTS
        (SELECT 1 FROM vendor_states vs WHERE vs.uid = u.uid))`).bind(stamp, stamp, uid),
    db.prepare(`INSERT OR IGNORE INTO branches
      (business_id, id, legal_entity_id, code, name, county, town, address, phone,
       is_default, active, created_at, updated_at)
      SELECT b.id, 'main', b.legal_entity_id, 'MAIN', b.display_name || ' — Main Branch',
        CASE WHEN json_valid(u.vendor_profile) = 1
          THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.county') AS TEXT)), '')
          ELSE NULL END,
        CASE WHEN json_valid(u.vendor_profile) = 1
          THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.town') AS TEXT)), '')
          ELSE NULL END,
        CASE WHEN json_valid(u.vendor_profile) = 1
          THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.exact_location') AS TEXT)), '')
          ELSE NULL END,
        CASE WHEN json_valid(u.vendor_profile) = 1
          THEN NULLIF(TRIM(CAST(json_extract(u.vendor_profile, '$.contact_info') AS TEXT)), '')
          ELSE NULL END,
        1, 1, b.created_at, b.updated_at
      FROM businesses b JOIN users u ON u.uid = b.owner_uid
      WHERE b.id = ?`).bind(uid),
    db.prepare(`INSERT OR IGNORE INTO warehouses
      (business_id, id, branch_id, code, name, is_default, active, created_at, updated_at)
      SELECT b.id, 'default', 'main', 'WH-MAIN', 'Main Warehouse', 1, 1, b.created_at, b.updated_at
      FROM businesses b WHERE b.id = ?`).bind(uid),
    db.prepare(`INSERT OR IGNORE INTO departments
      (business_id, id, branch_id, code, name, active, created_at, updated_at)
      SELECT b.id, 'general', 'main', 'GEN', 'General Counter', 1, b.created_at, b.updated_at
      FROM businesses b WHERE b.id = ?`).bind(uid),
    db.prepare(`INSERT OR IGNORE INTO terminals
      (business_id, id, branch_id, department_id, code, name, device_id, etims_scu_id,
       verification_status, active, created_at, updated_at)
      SELECT b.id, 'till_main', 'main', 'general', 'TILL-01', 'Main Till', NULL, NULL,
       'NEEDS_VERIFICATION', 1, b.created_at, b.updated_at
      FROM businesses b WHERE b.id = ?`).bind(uid),
    db.prepare(`INSERT OR IGNORE INTO role_assignments
      (id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id,
       active, created_by, created_at, updated_at)
      SELECT 'ra_owner_' || b.id, b.id, b.owner_uid, 'user', NULL,
        CASE WHEN u.admin = 1 THEN 'admin' ELSE 'owner' END,
        'business', b.id, 1, b.owner_uid, b.created_at, b.updated_at
      FROM businesses b JOIN users u ON u.uid = b.owner_uid WHERE b.id = ?`).bind(uid),
    db.prepare(`INSERT OR IGNORE INTO role_assignments
      (id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id,
       active, created_by, created_at, updated_at)
      SELECT 'ra_staff_' || s.id, s.shop_uid, s.id, 'staff', s.id,
        CASE WHEN LOWER(s.role) IN ('owner', 'manager', 'cashier', 'accountant', 'auditor', 'hr_manager', 'it_admin', 'procurement', 'stock_controller', 'operations_manager', 'branch_manager', 'supervisor', 'sales_attendant', 'customer_service')
          THEN LOWER(s.role) ELSE 'cashier' END,
        'business', s.shop_uid, s.active, s.shop_uid,
        COALESCE(NULLIF(s.created, ''), ?), ?
      FROM shop_staff s WHERE s.shop_uid = ?`).bind(stamp, stamp, uid),
  ];

  if (typeof db.batch === 'function') {
    await db.batch(statements);
  } else {
    for (const statement of statements) await statement.run();
  }
}
