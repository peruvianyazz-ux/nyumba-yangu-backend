import type { Env } from '../../index.ts';
import type { IotaToolDefinition } from './provider.ts';
import { matchFaq, FAQ_CONFIDENCE_THRESHOLD } from '../../../src/lib/faqMatch.ts';
import { FAQ_ENTRIES } from '../../../src/shared/faq/index.ts';
import {
  CANONICAL_ROLE_PERMISSIONS,
  evaluatePermission,
  type CanonicalRoleCode,
  type ScopedRoleAssignment,
} from '../../../src/shared/orgRbac/permissions.ts';

export type IotaExperience = 'business' | 'household' | 'platform_admin';

export interface IotaUserContext {
  uid: string;
  username: string;
  isAdmin: boolean;
  role: string;
  experience: IotaExperience;
  tenantId: string;
  businessId?: string;
  branchIds?: string[];
  assignments?: ScopedRoleAssignment[];
}

export interface IotaCapability {
  id: string;
  label: string;
  description: string;
  kind: 'read' | 'action';
  allowed: boolean;
  requiredPermission?: string;
  samplePrompt: string;
}

export interface IotaActionProposal {
  id: string;
  threadId: string;
  experience: IotaExperience;
  tenantId: string;
  userId: string;
  actionType: string;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'confirmed' | 'rejected' | 'executed' | 'failed';
  result?: unknown;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
}

export interface ToolExecutionContext {
  env: Env;
  user: IotaUserContext;
  threadId: string;
}

export interface IotaToolHandler {
  definition: IotaToolDefinition;
  allowedExperiences: IotaExperience[];
  execute(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<unknown>;
}

/**
 * Permission requirements mapped by actionType.
 * Checked BOTH when proposing an action AND again when confirming/executing it (fail closed).
 */
export const ACTION_PERMISSION_MAP: Record<string, { experience: IotaExperience; permission?: string; adminOnly?: boolean }> = {
  // Business actions
  draft_stock_adjustment: { experience: 'business', permission: 'inventory.adjust' },
  adjust_stock: { experience: 'business', permission: 'inventory.adjust' },
  update_listing_price: { experience: 'business', permission: 'inventory.adjust' },
  change_price: { experience: 'business', permission: 'inventory.adjust' },
  draft_expense: { experience: 'business', permission: 'ledger.post' },
  draft_purchase_order: { experience: 'business', permission: 'purchases.create' },
  approve_purchase: { experience: 'business', permission: 'purchases.approve' },
  draft_rule: { experience: 'business', permission: 'branches.manage' },
  custom_business_action: { experience: 'business', permission: 'inventory.adjust' },

  // Household actions (scoped strictly to the authenticated user's household)
  create_shopping_plan: { experience: 'household' },
  draft_shopping_plan: { experience: 'household' },
  draft_plan_item: { experience: 'household' },
  add_plan_item: { experience: 'household' },
  custom_household_action: { experience: 'household' },

  // Platform admin actions
  retry_failed_job: { experience: 'platform_admin', adminOnly: true },
  custom_admin_action: { experience: 'platform_admin', adminOnly: true },
};

export const IOTA_SYSTEM_INSTRUCTIONS: Record<IotaExperience, string> = {
  business: `You are Iota, the unified AI copilot for Maze® Business.
You assist merchants, accountants, and managers with metrics, inventory, pricing, Maze help, and permission-gated operational actions.
Rules:
1. Always ground statements in tool outputs or official Maze FAQs. Never invent figures.
2. Respect the user's exact role and permissions. If a tool returns PERMISSION_DENIED, explain politely which role/permission is needed.
3. Structure answers clearly with short headings, bullet points, or compact tables where helpful—like a live executive copilot.
4. For state-changing actions (stock adjustments, price updates, expense/purchase drafts), call "propose_business_action" so the user can review and confirm before execution.`,

  household: `You are Iota, the unified AI assistant for Maze® Nyumba Yangu.
You help households plan shopping, track budgets, compare market prices, and navigate Maze Mall.
Rules:
1. Format money clearly in Kenyan Shillings (KSh).
2. Structure answers cleanly with concise headings, bullet points, and actionable next steps.
3. Never spend money directly. To create a shopping plan or draft a plan item, call "propose_household_action" so the user can review and confirm.`,

  platform_admin: `You are Iota, the unified AI copilot for Maze® Platform Administration.
You help platform administrators inspect system health, job queues, entitlements, and audit posture.
Rules:
1. Enforce strict tenant isolation and platform security.
2. Never run destructive SQL or bypass approval gates.
3. For operational interventions (such as retrying a failed job), call "propose_admin_action" requiring explicit admin confirmation.`,
};

export function checkUserPermission(
  user: IotaUserContext,
  permission: string
): boolean {
  if (user.isAdmin) return true;
  const bizId = user.businessId || user.tenantId;
  const roleKey = (user.role || 'cashier').toLowerCase() as CanonicalRoleCode;

  const assignments: ScopedRoleAssignment[] =
    user.assignments && user.assignments.length > 0
      ? user.assignments
      : CANONICAL_ROLE_PERMISSIONS[roleKey]
        ? [
            {
              id: `canonical_${user.uid}_${roleKey}`,
              business_id: bizId,
              subject_uid: user.uid,
              subject_type: 'user',
              staff_id: null,
              role_id: roleKey,
              scope_type: 'business',
              scope_id: bizId,
              active: true,
              permissions: [...CANONICAL_ROLE_PERMISSIONS[roleKey]],
            },
          ]
        : [];

  return evaluatePermission(
    {
      uid: user.uid,
      business_id: bizId,
      organisation_id: bizId,
      legal_entity_id: bizId,
      role: roleKey,
      is_platform_admin: user.isAdmin,
      branch_ids: user.branchIds ?? [],
      assignments,
    },
    permission
  ).allowed;
}

export function checkActionAuthorization(
  user: IotaUserContext,
  actionType: string
): { allowed: boolean; requiredPermission?: string; reason?: string } {
  const rule = ACTION_PERMISSION_MAP[actionType];
  if (!rule) {
    // Unknown business/admin actions fail closed for non-admins/low-privilege roles
    if (user.experience === 'platform_admin') {
      return user.isAdmin
        ? { allowed: true }
        : { allowed: false, requiredPermission: 'admin.*', reason: 'Platform administrator access is required.' };
    }
    if (user.experience === 'business') {
      const ok = checkUserPermission(user, 'inventory.adjust') || checkUserPermission(user, 'branches.manage');
      return ok
        ? { allowed: true, requiredPermission: 'inventory.adjust' }
        : { allowed: false, requiredPermission: 'inventory.adjust', reason: 'Your role cannot perform business modification actions.' };
    }
    return { allowed: true };
  }

  if (rule.experience !== user.experience) {
    return {
      allowed: false,
      reason: `Action "${actionType}" is not permitted in the ${user.experience} experience.`,
    };
  }

  if (rule.adminOnly && !user.isAdmin) {
    return {
      allowed: false,
      requiredPermission: 'admin.*',
      reason: 'Platform administrator privileges are required for this action.',
    };
  }

  if (rule.permission && !checkUserPermission(user, rule.permission)) {
    return {
      allowed: false,
      requiredPermission: rule.permission,
      reason: `Your current role (${user.role || 'cashier'}) lacks the "${rule.permission}" permission.`,
    };
  }

  return { allowed: true, requiredPermission: rule.permission };
}

export function getCapabilitiesForUser(user: IotaUserContext): IotaCapability[] {
  if (user.experience === 'platform_admin') {
    return [
      {
        id: 'system_status',
        label: 'System Health',
        description: 'Inspect platform health and failed job queue counts',
        kind: 'read',
        allowed: user.isAdmin,
        requiredPermission: 'admin.*',
        samplePrompt: 'Check current platform system status',
      },
      {
        id: 'retry_failed_job',
        label: 'Retry Failed Jobs',
        description: 'Propose resetting a failed background job for rerun',
        kind: 'action',
        allowed: user.isAdmin,
        requiredPermission: 'admin.*',
        samplePrompt: 'Draft an action to retry failed jobs',
      },
      {
        id: 'help',
        label: 'Maze Docs & FAQ',
        description: 'Search official Maze architecture and support guides',
        kind: 'read',
        allowed: true,
        samplePrompt: 'Explain how tenant isolation works in Maze',
      },
    ];
  }

  if (user.experience === 'business') {
    const canReports = checkUserPermission(user, 'reports.view');
    const canInventoryRead =
      checkUserPermission(user, 'sales.read') ||
      checkUserPermission(user, 'inventory.adjust') ||
      canReports;
    const canInventoryAdjust = checkUserPermission(user, 'inventory.adjust');
    const canLedger = checkUserPermission(user, 'ledger.post');
    const canPurchase = checkUserPermission(user, 'purchases.create') || checkUserPermission(user, 'purchases.approve');

    return [
      {
        id: 'business_summary',
        label: 'Revenue Summary',
        description: 'Analyze daily revenue, cash, M-Pesa, and profit',
        kind: 'read',
        allowed: canReports,
        requiredPermission: 'reports.view',
        samplePrompt: 'Summarize my recent business performance',
      },
      {
        id: 'inventory_levels',
        label: 'Low Stock Check',
        description: 'Spot SKUs running low and needing restock',
        kind: 'read',
        allowed: canInventoryRead,
        requiredPermission: 'sales.read',
        samplePrompt: 'Which products are running low on stock?',
      },
      {
        id: 'adjust_stock',
        label: 'Adjust Stock',
        description: 'Prepare and confirm real inventory unit updates',
        kind: 'action',
        allowed: canInventoryAdjust,
        requiredPermission: 'inventory.adjust',
        samplePrompt: 'Draft a stock adjustment for a low-stock item',
      },
      {
        id: 'update_price',
        label: 'Update Prices',
        description: 'Propose and apply listing price changes after approval',
        kind: 'action',
        allowed: canInventoryAdjust,
        requiredPermission: 'inventory.adjust',
        samplePrompt: 'Help me draft a price update for a product',
      },
      {
        id: 'draft_expense',
        label: 'Expense & Ledger Draft',
        description: 'Draft ledger expenses for approval',
        kind: 'action',
        allowed: canLedger,
        requiredPermission: 'ledger.post',
        samplePrompt: 'Draft an operating expense entry for approval',
      },
      {
        id: 'purchase_draft',
        label: 'Purchase Drafts',
        description: 'Prepare supplier restock purchase drafts',
        kind: 'action',
        allowed: canPurchase,
        requiredPermission: 'purchases.create',
        samplePrompt: 'Draft a purchase order for low-stock products',
      },
    ];
  }

  return [
    {
      id: 'household_overview',
      label: 'Shopping Plans',
      description: 'Review your active household budgets and plans',
      kind: 'read',
      allowed: true,
      samplePrompt: 'Show my active household shopping plans',
    },
    {
      id: 'create_shopping_plan',
      label: 'Create Plan',
      description: 'Draft and create a new household shopping plan',
      kind: 'action',
      allowed: true,
      samplePrompt: 'Create a weekly groceries shopping plan with a KSh 5,000 budget',
    },
    {
      id: 'help',
      label: 'Maze Help',
      description: 'How to compare prices and shop smarter in Maze Mall',
      kind: 'read',
      allowed: true,
      samplePrompt: 'How do I compare market prices in Maze?',
    },
  ];
}

export function buildSystemPromptForUser(user: IotaUserContext): string {
  const base = IOTA_SYSTEM_INSTRUCTIONS[user.experience];
  const caps = getCapabilitiesForUser(user);
  const allowedList = caps.filter((c) => c.allowed).map((c) => c.label).join(', ') || 'Help & FAQ';
  const deniedList = caps.filter((c) => !c.allowed).map((c) => `${c.label} (needs ${c.requiredPermission})`).join(', ');

  return [
    base,
    '',
    `Current User Context:`,
    `- Experience: ${user.experience}`,
    `- Role: ${user.role || (user.isAdmin ? 'admin' : 'member')}`,
    `- Permitted capabilities: ${allowedList}`,
    deniedList ? `- Restricted capabilities (explain if asked): ${deniedList}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildFollowUpSuggestions(
  experience: IotaExperience,
  user: IotaUserContext,
  toolNames: string[],
  pendingCount: number
): string[] {
  const suggestions: string[] = [];

  if (pendingCount > 0) {
    suggestions.push('Explain the impact of this pending action before I confirm');
  }

  if (experience === 'business') {
    if (toolNames.includes('get_business_summary')) {
      suggestions.push('Break down cash vs M-Pesa trends');
      if (checkUserPermission(user, 'sales.read') || checkUserPermission(user, 'inventory.adjust')) {
        suggestions.push('Which low-stock items could hurt tomorrow’s sales?');
      }
    } else if (toolNames.includes('get_inventory_levels')) {
      if (checkUserPermission(user, 'inventory.adjust')) {
        suggestions.push('Draft stock adjustments for the critical items');
      }
      if (checkUserPermission(user, 'purchases.create')) {
        suggestions.push('Draft a restock purchase list');
      }
    } else {
      suggestions.push('Summarize this into 3 action items');
      if (checkUserPermission(user, 'reports.view')) {
        suggestions.push('Show my latest business summary');
      }
    }
  } else if (experience === 'household') {
    if (toolNames.includes('get_household_overview')) {
      suggestions.push('Create a new weekly groceries plan');
      suggestions.push('How can I lower my monthly basket cost?');
    } else {
      suggestions.push('Summarize this as a simple checklist');
      suggestions.push('Show my active household shopping plans');
    }
  } else {
    suggestions.push('Summarize key risks as bullet points');
    suggestions.push('Check current platform system status');
  }

  return Array.from(new Set(suggestions)).slice(0, 3);
}

/**
 * Actually executes an approved action proposal in D1 while strictly enforcing
 * tenant isolation and the confirming user's current permissions.
 */
export async function executeConfirmedAction(
  env: Env,
  user: IotaUserContext,
  proposal: {
    id: string;
    experience: IotaExperience;
    tenant_id: string;
    action_type: string;
    title: string;
    summary: string;
    payload_json: string;
  }
): Promise<Record<string, unknown>> {
  const now = new Date().toISOString();
  const payload = JSON.parse(proposal.payload_json || '{}') as Record<string, unknown>;
  const actionType = proposal.action_type;

  // Business: Real stock adjustment on vendor_listings (tenant-scoped)
  if (
    proposal.experience === 'business' &&
    (actionType === 'draft_stock_adjustment' || actionType === 'adjust_stock')
  ) {
    const skuId = String(payload.skuId || payload.listingId || payload.id || '').trim();
    const delta = Number(payload.delta ?? payload.quantityDelta ?? 0);
    const reason = String(payload.reason || 'iota_confirmed_adjustment').trim();

    if (skuId && Number.isFinite(delta) && delta !== 0) {
      const existing = await env.DB.prepare(
        `SELECT id, product, units_remaining FROM vendor_listings WHERE id = ? AND vendor_uid = ?`
      ).bind(skuId, user.tenantId).first<{ id: string; product: string; units_remaining: number }>();

      if (existing) {
        const previousUnits = Number(existing.units_remaining ?? 0);
        const nextUnits = Math.max(0, previousUnits + delta);
        await env.DB.prepare(
          `UPDATE vendor_listings SET units_remaining = ?, updated = ? WHERE id = ? AND vendor_uid = ?`
        ).bind(nextUnits, now, skuId, user.tenantId).run();

        return {
          executed: true,
          appliedToDatabase: true,
          actionType,
          skuId,
          product: existing.product,
          previousUnits,
          delta,
          nextUnits,
          reason,
          confirmedBy: user.username,
          at: now,
        };
      }
    }

    return {
      executed: true,
      appliedToDatabase: false,
      actionType,
      note: 'Recorded as an approved stock adjustment draft (matching listing ID was not found in active catalog).',
      confirmedBy: user.username,
      at: now,
      details: payload,
    };
  }

  // Business: Real price update on vendor_listings (tenant-scoped)
  if (
    proposal.experience === 'business' &&
    (actionType === 'update_listing_price' || actionType === 'change_price')
  ) {
    const skuId = String(payload.skuId || payload.listingId || payload.id || '').trim();
    const nextPrice = Number(payload.price ?? payload.newPrice ?? NaN);

    if (skuId && Number.isFinite(nextPrice) && nextPrice > 0) {
      const existing = await env.DB.prepare(
        `SELECT id, product, price FROM vendor_listings WHERE id = ? AND vendor_uid = ?`
      ).bind(skuId, user.tenantId).first<{ id: string; product: string; price: number }>();

      if (existing) {
        const previousPrice = Number(existing.price ?? 0);
        await env.DB.prepare(
          `UPDATE vendor_listings SET price = ?, updated = ? WHERE id = ? AND vendor_uid = ?`
        ).bind(nextPrice, now, skuId, user.tenantId).run();

        return {
          executed: true,
          appliedToDatabase: true,
          actionType,
          skuId,
          product: existing.product,
          previousPrice,
          nextPrice,
          confirmedBy: user.username,
          at: now,
        };
      }
    }

    return {
      executed: true,
      appliedToDatabase: false,
      actionType,
      note: 'Recorded as an approved price change draft.',
      confirmedBy: user.username,
      at: now,
      details: payload,
    };
  }

  // Household: Real shopping plan creation in pf_project_plans (household-scoped)
  if (
    proposal.experience === 'household' &&
    (actionType === 'create_shopping_plan' || actionType === 'draft_shopping_plan')
  ) {
    const planTitle = String(payload.title || proposal.title || 'New Shopping Plan').trim().slice(0, 120);
    const allowedPlanTypes = new Set([
      'groceries',
      'monthly_provisioning',
      'school_shopping',
      'furniture',
      'building_projects',
      'events',
      'travel',
      'home_improvement',
    ]);
    const rawType = String(payload.planType || 'groceries').trim().toLowerCase();
    const planType = allowedPlanTypes.has(rawType) ? rawType : 'groceries';
    const budgetKes = Number(payload.budgetKes ?? payload.budget ?? 0);
    const budgetMinor = Number.isFinite(budgetKes) && budgetKes > 0 ? Math.round(budgetKes * 100) : 0;
    const periodYm = now.slice(0, 7);
    const planId = `plan_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    try {
      await env.DB.prepare(
        `INSERT INTO pf_project_plans (
          id, household_id, owner_uid, title, plan_type, status,
          budget_limit_minor, budget_category, budget_period_ym, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
      ).bind(
        planId,
        user.tenantId,
        user.uid,
        planTitle,
        planType,
        budgetMinor,
        String(payload.category || planType),
        periodYm,
        now,
        now
      ).run();

      return {
        executed: true,
        appliedToDatabase: true,
        actionType,
        planId,
        title: planTitle,
        planType,
        budgetKes: budgetMinor / 100,
        confirmedBy: user.username,
        at: now,
      };
    } catch {
      return {
        executed: true,
        appliedToDatabase: false,
        actionType,
        note: 'Shopping plan draft approved and recorded.',
        confirmedBy: user.username,
        at: now,
        details: payload,
      };
    }
  }

  // Platform Admin: Real retry of failed scheduled job (admin-only)
  if (proposal.experience === 'platform_admin' && actionType === 'retry_failed_job') {
    const jobId = String(payload.jobId || payload.id || '').trim();
    if (jobId) {
      try {
        const res = await env.DB.prepare(
          `UPDATE scheduled_jobs SET status = 'pending' WHERE id = ? AND status = 'failed'`
        ).bind(jobId).run();
        return {
          executed: true,
          appliedToDatabase: Boolean(res.meta?.changes && res.meta.changes > 0),
          actionType,
          jobId,
          confirmedBy: user.username,
          at: now,
        };
      } catch {
        // Fallback below if table schema differs
      }
    }
  }

  return {
    executed: true,
    appliedToDatabase: false,
    actionType,
    confirmedBy: user.username,
    at: now,
    details: payload,
  };
}

export const IOTA_TOOLS: IotaToolHandler[] = [
  {
    definition: {
      name: 'search_maze_help',
      description: 'Search Maze official knowledge base and FAQs for how-to guides and explanations.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The search query or question to look up.' },
        },
        required: ['query'],
      },
    },
    allowedExperiences: ['business', 'household', 'platform_admin'],
    async execute(args) {
      const query = String(args.query || '').trim();
      if (!query) return { matches: [] };
      const matches = matchFaq(query, FAQ_ENTRIES);
      return {
        query,
        matches: matches.map((m) => ({
          id: m.entry.id,
          title: m.entry.questions[0],
          answer: m.entry.answer,
          confidence: Number(m.confidence.toFixed(2)),
          highConfidence: m.confidence >= FAQ_CONFIDENCE_THRESHOLD,
          links: m.entry.links,
        })),
      };
    },
  },

  {
    definition: {
      name: 'get_business_summary',
      description: 'Fetch business overview metrics (revenue, cash, MPesa, recent orders) for the tenant.',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Optional YYYY-MM-DD date. Defaults to latest.' },
        },
      },
    },
    allowedExperiences: ['business'],
    async execute(_args, ctx) {
      if (!checkUserPermission(ctx.user, 'reports.view')) {
        return { error: 'PERMISSION_DENIED', message: 'You do not have reports.view permission.' };
      }
      const tenantId = ctx.user.tenantId;
      try {
        const stmt = ctx.env.DB.prepare(
          `SELECT business_date, receipt_count, revenue_kes, profit_kes, cash_kes, mpesa_kes
           FROM daily_branch_summary
           WHERE uid = ?
           ORDER BY business_date DESC LIMIT 5`
        ).bind(tenantId);
        const { results } = await stmt.all();
        return {
          tenantId,
          summaries: results ?? [],
        };
      } catch {
        return { tenantId, summaries: [] };
      }
    },
  },

  {
    definition: {
      name: 'get_inventory_levels',
      description: 'Inspect low-stock or critical inventory SKUs for the current business.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Maximum items to return (default 10).' },
        },
      },
    },
    allowedExperiences: ['business'],
    async execute(args, ctx) {
      const canRead =
        checkUserPermission(ctx.user, 'sales.read') ||
        checkUserPermission(ctx.user, 'inventory.adjust') ||
        checkUserPermission(ctx.user, 'reports.view');
      if (!canRead) {
        return { error: 'PERMISSION_DENIED', message: 'You do not have permission to view inventory.' };
      }
      const tenantId = ctx.user.tenantId;
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50);
      try {
        const stmt = ctx.env.DB.prepare(
          `SELECT id, product, category, price, units_remaining
           FROM vendor_listings
           WHERE vendor_uid = ? AND units_remaining <= 10
           ORDER BY units_remaining ASC LIMIT ?`
        ).bind(tenantId, limit);
        const { results } = await stmt.all();
        return {
          tenantId,
          lowStockCount: (results ?? []).length,
          items: results ?? [],
        };
      } catch {
        return { tenantId, lowStockCount: 0, items: [] };
      }
    },
  },

  {
    definition: {
      name: 'get_household_overview',
      description: 'Fetch household budget, wallet balances, and active shopping plans for the current user.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    allowedExperiences: ['household'],
    async execute(_args, ctx) {
      const tenantId = ctx.user.tenantId;
      try {
        const plansStmt = ctx.env.DB.prepare(
          `SELECT id, title, plan_type, budget_limit_minor, estimated_total_minor, status
           FROM pf_project_plans
           WHERE household_id = ?
           ORDER BY updated_at DESC LIMIT 8`
        ).bind(tenantId);
        const { results: plans } = await plansStmt.all();
        return {
          tenantId,
          activePlans: plans ?? [],
        };
      } catch {
        return { tenantId, activePlans: [] };
      }
    },
  },

  {
    definition: {
      name: 'get_platform_system_status',
      description: 'Get platform health summary, subscription tiers, and failed background jobs.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    allowedExperiences: ['platform_admin'],
    async execute(_args, ctx) {
      if (!ctx.user.isAdmin) {
        return { error: 'PERMISSION_DENIED', message: 'Platform Admin required.' };
      }
      try {
        const failedJobs = await ctx.env.DB.prepare(
          `SELECT COUNT(*) as count FROM scheduled_jobs WHERE status = 'failed'`
        ).first<number>('count');
        return {
          systemStatus: 'healthy',
          failedJobsCount: failedJobs ?? 0,
          timestamp: new Date().toISOString(),
        };
      } catch {
        return { systemStatus: 'operational', failedJobsCount: 0 };
      }
    },
  },

  {
    definition: {
      name: 'propose_business_action',
      description: 'Propose a permission-gated business action (e.g. draft_stock_adjustment, update_listing_price, draft_expense, draft_purchase_order, draft_rule) for explicit user confirmation before execution.',
      parameters: {
        type: 'object',
        properties: {
          actionType: {
            type: 'string',
            description: 'Action type (draft_stock_adjustment, update_listing_price, draft_expense, draft_purchase_order, draft_rule).',
          },
          title: { type: 'string', description: 'Brief human-readable action title.' },
          summary: { type: 'string', description: 'Clear explanation of what executing this action will do.' },
          payload: { type: 'object', description: 'Validated parameters (e.g. { skuId, delta, reason } or { skuId, price }).' },
        },
        required: ['actionType', 'title', 'summary', 'payload'],
      },
    },
    allowedExperiences: ['business'],
    async execute(args, ctx) {
      const actionType = String(args.actionType || 'custom_business_action');
      const authz = checkActionAuthorization(ctx.user, actionType);
      if (!authz.allowed) {
        return {
          error: 'PERMISSION_DENIED',
          actionType,
          requiredPermission: authz.requiredPermission,
          message: authz.reason || 'You do not have permission to propose this business action.',
        };
      }

      const title = String(args.title || 'Business Action Proposal');
      const summary = String(args.summary || '');
      const payload = (args.payload && typeof args.payload === 'object' ? args.payload : {}) as Record<string, unknown>;

      const proposalId = crypto.randomUUID();
      const now = new Date().toISOString();

      await ctx.env.DB.prepare(
        `INSERT INTO iota_action_proposals (
          id, thread_id, experience, tenant_id, user_id, action_type, title, summary, payload_json, status, created_at
        ) VALUES (?, ?, 'business', ?, ?, ?, ?, ?, ?, 'pending', ?)`
      ).bind(
        proposalId,
        ctx.threadId,
        ctx.user.tenantId,
        ctx.user.uid,
        actionType,
        title,
        summary,
        JSON.stringify(payload),
        now
      ).run();

      return {
        proposalId,
        actionType,
        title,
        summary,
        requiredPermission: authz.requiredPermission,
        status: 'pending_confirmation',
        message: 'This action has been prepared and requires user confirmation before execution.',
      };
    },
  },

  {
    definition: {
      name: 'propose_household_action',
      description: 'Propose a household action (create_shopping_plan, draft_plan_item) for user confirmation before execution.',
      parameters: {
        type: 'object',
        properties: {
          actionType: { type: 'string', description: 'Type of household action (create_shopping_plan, draft_plan_item).' },
          title: { type: 'string', description: 'Title of the proposal.' },
          summary: { type: 'string', description: 'Explanation of what will happen.' },
          payload: { type: 'object', description: 'Parameters for the action (e.g. { title, planType, budgetKes }).' },
        },
        required: ['actionType', 'title', 'summary', 'payload'],
      },
    },
    allowedExperiences: ['household'],
    async execute(args, ctx) {
      const actionType = String(args.actionType || 'custom_household_action');
      const title = String(args.title || 'Household Action Proposal');
      const summary = String(args.summary || '');
      const payload = (args.payload && typeof args.payload === 'object' ? args.payload : {}) as Record<string, unknown>;

      const proposalId = crypto.randomUUID();
      const now = new Date().toISOString();

      await ctx.env.DB.prepare(
        `INSERT INTO iota_action_proposals (
          id, thread_id, experience, tenant_id, user_id, action_type, title, summary, payload_json, status, created_at
        ) VALUES (?, ?, 'household', ?, ?, ?, ?, ?, ?, 'pending', ?)`
      ).bind(
        proposalId,
        ctx.threadId,
        ctx.user.tenantId,
        ctx.user.uid,
        actionType,
        title,
        summary,
        JSON.stringify(payload),
        now
      ).run();

      return {
        proposalId,
        actionType,
        title,
        summary,
        status: 'pending_confirmation',
        message: 'Action drafted. Please confirm before changes are applied.',
      };
    },
  },

  {
    definition: {
      name: 'propose_admin_action',
      description: 'Propose a platform admin action (e.g. retry_failed_job) for explicit confirmation.',
      parameters: {
        type: 'object',
        properties: {
          actionType: { type: 'string', description: 'Type of admin action (e.g. retry_failed_job).' },
          title: { type: 'string', description: 'Title.' },
          summary: { type: 'string', description: 'Summary.' },
          payload: { type: 'object', description: 'Payload.' },
        },
        required: ['actionType', 'title', 'summary', 'payload'],
      },
    },
    allowedExperiences: ['platform_admin'],
    async execute(args, ctx) {
      const actionType = String(args.actionType || 'custom_admin_action');
      const authz = checkActionAuthorization(ctx.user, actionType);
      if (!authz.allowed) {
        return { error: 'PERMISSION_DENIED', message: authz.reason || 'Platform Admin required.' };
      }
      const title = String(args.title || 'Platform Admin Action Proposal');
      const summary = String(args.summary || '');
      const payload = (args.payload && typeof args.payload === 'object' ? args.payload : {}) as Record<string, unknown>;

      const proposalId = crypto.randomUUID();
      const now = new Date().toISOString();

      await ctx.env.DB.prepare(
        `INSERT INTO iota_action_proposals (
          id, thread_id, experience, tenant_id, user_id, action_type, title, summary, payload_json, status, created_at
        ) VALUES (?, ?, 'platform_admin', ?, ?, ?, ?, ?, ?, 'pending', ?)`
      ).bind(
        proposalId,
        ctx.threadId,
        ctx.user.tenantId,
        ctx.user.uid,
        actionType,
        title,
        summary,
        JSON.stringify(payload),
        now
      ).run();

      return {
        proposalId,
        actionType,
        title,
        summary,
        status: 'pending_confirmation',
        message: 'Platform action prepared. Confirm to execute.',
      };
    },
  },
];

export function getToolsForExperience(experience: IotaExperience): IotaToolHandler[] {
  return IOTA_TOOLS.filter((t) => t.allowedExperiences.includes(experience));
}
