import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  BranchRecord,
  BusinessRecord,
  DepartmentRecord,
  LegalEntityRecord,
  OrgScopeType,
  OrganisationRecord,
  ScopedRoleAssignment,
  TerminalRecord,
  WarehouseRecord,
} from '../shared/orgRbac/permissions.ts';

export interface OrgStructureResponse {
  ok: boolean;
  business_id: string;
  organisation: OrganisationRecord | null;
  legal_entities: LegalEntityRecord[];
  business: BusinessRecord | null;
  branches: BranchRecord[];
  warehouses: WarehouseRecord[];
  departments: DepartmentRecord[];
  terminals: TerminalRecord[];
}

export interface RbacRoleInfo {
  id: string;
  business_id: string | null;
  code: string;
  name: string;
  description: string | null;
  is_system: number;
  permissions: string[];
}

export interface RbacStaffMemberInfo {
  id: string;
  business_id: string;
  name: string;
  role: string;
  active: number;
  created: string;
}

export interface RbacRolesResponse {
  ok: boolean;
  business_id: string;
  roles: RbacRoleInfo[];
  assignments: ScopedRoleAssignment[];
  staff: RbacStaffMemberInfo[];
}

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function orgRbacRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix?: string
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(idempotencyPrefix || 'orgrbac');
  }

  const res = await fetch(resolveApiUrl(path), {
    method,
    headers,
    credentials: 'include',
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  if (!res.ok) {
    const errObj =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as { code?: string; message?: string })
        : null;
    const message =
      errObj?.message ||
      (typeof parsed.error === 'string' ? parsed.error : '') ||
      `Request failed (${res.status})`;
    throw new ApiHttpError(res.status, message, errObj?.code);
  }
  return parsed as unknown as T;
}

export const orgRbacApi = {
  getStructure(token?: string | null): Promise<OrgStructureResponse> {
    return orgRbacRequest<OrgStructureResponse>(
      'GET',
      '/api/v2/business/org/structure',
      token
    );
  },

  saveBranch(
    payload: {
      id?: string;
      code?: string;
      name: string;
      legal_entity_id?: string;
      county?: string;
      town?: string;
      address?: string;
      phone?: string;
      is_default?: boolean;
      active?: boolean;
    },
    token?: string | null
  ): Promise<{ ok: boolean; branch: BranchRecord }> {
    return orgRbacRequest<{ ok: boolean; branch: BranchRecord }>(
      'POST',
      '/api/v2/business/org/branches',
      token,
      payload,
      'branch'
    );
  },

  saveUnit(
    payload: {
      unit_type: 'warehouse' | 'department' | 'terminal';
      id?: string;
      branch_id: string;
      department_id?: string;
      code?: string;
      name: string;
      device_id?: string;
      active?: boolean;
    },
    token?: string | null
  ): Promise<{ ok: boolean; unit_type: string; unit: Record<string, unknown> }> {
    return orgRbacRequest<{ ok: boolean; unit_type: string; unit: Record<string, unknown> }>(
      'POST',
      '/api/v2/business/org/units',
      token,
      payload,
      'unit'
    );
  },

  getRoles(token?: string | null): Promise<RbacRolesResponse> {
    return orgRbacRequest<RbacRolesResponse>('GET', '/api/v2/business/rbac/roles', token);
  },

  saveRoleAssignment(
    payload: {
      id?: string;
      subject_uid: string;
      subject_type?: 'user' | 'staff';
      staff_id?: string | null;
      role_id: string;
      scope_type: OrgScopeType;
      scope_id: string;
      active?: boolean;
    },
    token?: string | null
  ): Promise<{ ok: boolean; assignment: ScopedRoleAssignment }> {
    return orgRbacRequest<{ ok: boolean; assignment: ScopedRoleAssignment }>(
      'POST',
      '/api/v2/business/rbac/assignments',
      token,
      payload,
      'rbac_assign'
    );
  },
};
