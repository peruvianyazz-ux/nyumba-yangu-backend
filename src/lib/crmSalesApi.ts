import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ContractBillingFrequency,
  CrmLeadRecord,
  CrmOpportunityRecord,
  CrmPolicyRuleKey,
  CrmPolicyRuleRow,
  CustomerContractRecord,
  CustomerDepositRecord,
  CustomerFullProfile,
  GiftCardRecord,
  LayawayPlanRecord,
  LeadStage,
  LoyaltyAccountRecord,
  LoyaltyRuleRow,
  LoyaltyTransactionRecord,
  OpportunityStage,
  QuotationStatus,
  SalesOrderRecord,
  SalesQuotationRecord,
  SupportSlaPolicyRow,
  SupportTicketCommentRecord,
  SupportTicketPriority,
  SupportTicketRecord,
  SupportTicketStatus,
  VerificationStatus,
} from '../shared/crmSales/types.ts';
import type { ArCustomerRecord, ArInvoiceLineInput, ArInvoiceRecord } from '../shared/customerLedger/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function crmRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'crm',
  extraHeaders?: Record<string, string>
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(extraHeaders || {}),
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(idempotencyPrefix);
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
    throw new ApiHttpError(
      res.status,
      message,
      errObj?.code || (typeof parsed.code === 'string' ? parsed.code : undefined)
    );
  }

  return parsed as unknown as T;
}

// Policy Rules
export async function listCrmPolicyRules(token?: string | null): Promise<CrmPolicyRuleRow[]> {
  const res = await crmRequest<{ rules: CrmPolicyRuleRow[] }>('GET', '/api/v2/crm/rules', token);
  return res.rules || [];
}

export async function upsertCrmPolicyRule(
  input: {
    id?: string;
    rule_key: CrmPolicyRuleKey;
    value_int: number;
    effective_from?: string;
    verification_status?: VerificationStatus;
    note?: string;
  },
  token?: string | null
): Promise<CrmPolicyRuleRow> {
  const res = await crmRequest<{ rule: CrmPolicyRuleRow }>(
    'POST',
    '/api/v2/crm/rules',
    token,
    input,
    'crmrule'
  );
  return res.rule;
}

// Leads & Opportunities
export async function listCrmLeads(token?: string | null): Promise<CrmLeadRecord[]> {
  const res = await crmRequest<{ leads: CrmLeadRecord[] }>('GET', '/api/v2/crm/leads', token);
  return res.leads || [];
}

export async function createCrmLead(
  input: {
    name: string;
    phone?: string;
    email?: string;
    company?: string;
    source?: string;
    expected_value_minor?: number;
    next_follow_up_date?: string;
    notes?: string;
  },
  token?: string | null
): Promise<CrmLeadRecord> {
  const res = await crmRequest<{ lead: CrmLeadRecord }>(
    'POST',
    '/api/v2/crm/leads',
    token,
    input,
    'crmlead'
  );
  return res.lead;
}

export async function updateCrmLeadStage(
  leadId: string,
  input: { stage: LeadStage; notes?: string },
  token?: string | null
): Promise<CrmLeadRecord> {
  const res = await crmRequest<{ lead: CrmLeadRecord }>(
    'POST',
    `/api/v2/crm/leads/${encodeURIComponent(leadId)}/stage`,
    token,
    input,
    'leadstg'
  );
  return res.lead;
}

export async function convertLeadToCustomer(
  leadId: string,
  input: {
    credit_limit_minor?: number;
    create_opportunity?: boolean;
    opportunity_title?: string;
  },
  token?: string | null
): Promise<{ customer: ArCustomerRecord; opportunity: CrmOpportunityRecord | null }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/leads/${encodeURIComponent(leadId)}/convert-customer`,
    token,
    input,
    'leadconv'
  );
}

export async function listCrmOpportunities(token?: string | null): Promise<CrmOpportunityRecord[]> {
  const res = await crmRequest<{ opportunities: CrmOpportunityRecord[] }>(
    'GET',
    '/api/v2/crm/opportunities',
    token
  );
  return res.opportunities || [];
}

export async function createCrmOpportunity(
  input: {
    customer_id: string;
    title: string;
    stage?: OpportunityStage;
    expected_value_minor: number;
    probability_bps?: number;
    expected_close_date?: string;
    notes?: string;
  },
  token?: string | null
): Promise<CrmOpportunityRecord> {
  const res = await crmRequest<{ opportunity: CrmOpportunityRecord }>(
    'POST',
    '/api/v2/crm/opportunities',
    token,
    input,
    'crmopp'
  );
  return res.opportunity;
}

export async function updateCrmOpportunityStage(
  oppId: string,
  input: { stage: OpportunityStage; lost_reason?: string },
  token?: string | null
): Promise<CrmOpportunityRecord> {
  const res = await crmRequest<{ opportunity: CrmOpportunityRecord }>(
    'POST',
    `/api/v2/crm/opportunities/${encodeURIComponent(oppId)}/stage`,
    token,
    input,
    'oppstg'
  );
  return res.opportunity;
}

// Quotations & Sales Orders
export async function listSalesQuotations(token?: string | null): Promise<SalesQuotationRecord[]> {
  const res = await crmRequest<{ quotations: SalesQuotationRecord[] }>(
    'GET',
    '/api/v2/crm/quotations',
    token
  );
  return res.quotations || [];
}

export async function createSalesQuotation(
  input: {
    customer_id: string;
    opportunity_id?: string;
    quote_date?: string;
    valid_until?: string;
    status?: 'DRAFT' | 'SENT';
    lines: ArInvoiceLineInput[];
    notes?: string;
  },
  token?: string | null
): Promise<SalesQuotationRecord> {
  const res = await crmRequest<{ quotation: SalesQuotationRecord }>(
    'POST',
    '/api/v2/crm/quotations',
    token,
    input,
    'quote'
  );
  return res.quotation;
}

export async function updateQuotationStatus(
  quotationId: string,
  status: QuotationStatus,
  token?: string | null
): Promise<SalesQuotationRecord> {
  const res = await crmRequest<{ quotation: SalesQuotationRecord }>(
    'POST',
    `/api/v2/crm/quotations/${encodeURIComponent(quotationId)}/status`,
    token,
    { status },
    'qtstat'
  );
  return res.quotation;
}

export async function convertQuotationToOrder(
  quotationId: string,
  token?: string | null
): Promise<SalesOrderRecord> {
  const res = await crmRequest<{ order: SalesOrderRecord }>(
    'POST',
    `/api/v2/crm/quotations/${encodeURIComponent(quotationId)}/convert-order`,
    token,
    {},
    'qtord'
  );
  return res.order;
}

export async function convertQuotationToInvoice(
  quotationId: string,
  token?: string | null
): Promise<{ invoice: ArInvoiceRecord; journal_id: string }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/quotations/${encodeURIComponent(quotationId)}/convert-invoice`,
    token,
    {},
    'qtinv'
  );
}

export async function listSalesOrders(token?: string | null): Promise<SalesOrderRecord[]> {
  const res = await crmRequest<{ orders: SalesOrderRecord[] }>('GET', '/api/v2/crm/orders', token);
  return res.orders || [];
}

export async function convertOrderToInvoice(
  orderId: string,
  token?: string | null
): Promise<{ invoice: ArInvoiceRecord; journal_id: string }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/orders/${encodeURIComponent(orderId)}/convert-invoice`,
    token,
    {},
    'ordinv'
  );
}

// Contracts
export async function listCustomerContracts(token?: string | null): Promise<CustomerContractRecord[]> {
  const res = await crmRequest<{ contracts: CustomerContractRecord[] }>(
    'GET',
    '/api/v2/crm/contracts',
    token
  );
  return res.contracts || [];
}

export async function createCustomerContract(
  input: {
    customer_id: string;
    title: string;
    contract_type?: string;
    start_date: string;
    end_date: string;
    renewal_date?: string;
    auto_renew?: boolean;
    billing_frequency: ContractBillingFrequency;
    total_value_minor: number;
    installment_count?: number;
    notes?: string;
  },
  token?: string | null
): Promise<CustomerContractRecord> {
  const res = await crmRequest<{ contract: CustomerContractRecord }>(
    'POST',
    '/api/v2/crm/contracts',
    token,
    input,
    'ctr'
  );
  return res.contract;
}

export async function invoiceContractSchedule(
  contractId: string,
  scheduleId: string,
  token?: string | null
): Promise<{ invoice: ArInvoiceRecord; journal_id: string }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/contracts/${encodeURIComponent(contractId)}/schedules/${encodeURIComponent(scheduleId)}/invoice`,
    token,
    {},
    'ctrinv'
  );
}

export async function renewCustomerContract(
  contractId: string,
  input: { term_months?: number; total_value_minor?: number },
  token?: string | null
): Promise<CustomerContractRecord> {
  const res = await crmRequest<{ contract: CustomerContractRecord }>(
    'POST',
    `/api/v2/crm/contracts/${encodeURIComponent(contractId)}/renew`,
    token,
    input,
    'ctrren'
  );
  return res.contract;
}

// Loyalty & Gift Cards
export async function listLoyaltyRules(token?: string | null): Promise<LoyaltyRuleRow[]> {
  const res = await crmRequest<{ rules: LoyaltyRuleRow[] }>('GET', '/api/v2/crm/loyalty/rules', token);
  return res.rules || [];
}

export async function upsertLoyaltyRule(
  input: Partial<LoyaltyRuleRow>,
  token?: string | null
): Promise<LoyaltyRuleRow> {
  const res = await crmRequest<{ rule: LoyaltyRuleRow }>(
    'POST',
    '/api/v2/crm/loyalty/rules',
    token,
    input,
    'loyrule'
  );
  return res.rule;
}

export async function listLoyaltyAccounts(
  token?: string | null,
  extraHeaders?: Record<string, string>
): Promise<LoyaltyAccountRecord[]> {
  const res = await crmRequest<{ accounts: LoyaltyAccountRecord[] }>(
    'GET',
    '/api/v2/crm/loyalty/accounts',
    token,
    undefined,
    'crm',
    extraHeaders
  );
  return res.accounts || [];
}

export async function enrollLoyaltyCustomer(
  input: {
    customer_id?: string;
    name?: string;
    phone?: string;
    email?: string;
    notes?: string;
    credit_limit_minor?: number;
    force_new?: boolean;
  },
  token?: string | null,
  extraHeaders?: Record<string, string>
): Promise<{
  ok: boolean;
  customer_created: boolean;
  already_enrolled: boolean;
  customer: ArCustomerRecord;
  account: LoyaltyAccountRecord;
  active_rule: LoyaltyRuleRow | null;
}> {
  return crmRequest(
    'POST',
    '/api/v2/crm/loyalty/enroll',
    token,
    input,
    'loyenr',
    extraHeaders
  );
}

export async function awardLoyaltyPointsForPosSale(
  input: {
    customer_id: string;
    sale_id?: string;
    sale_uuid?: string;
  },
  token?: string | null,
  extraHeaders?: Record<string, string>
): Promise<{
  ok: boolean;
  earned_points: number;
  points_balance: number;
  account: LoyaltyAccountRecord;
}> {
  return crmRequest(
    'POST',
    '/api/v2/crm/loyalty/award-sale',
    token,
    input,
    'loyawd',
    extraHeaders
  );
}

export async function listLoyaltyTransactions(token?: string | null): Promise<LoyaltyTransactionRecord[]> {
  const res = await crmRequest<{ transactions: LoyaltyTransactionRecord[] }>(
    'GET',
    '/api/v2/crm/loyalty/transactions',
    token
  );
  return res.transactions || [];
}

export async function earnLoyaltyPoints(
  input: { customer_id: string; spend_minor?: number; points?: number; note?: string },
  token?: string | null
): Promise<{ account: LoyaltyAccountRecord; journal_id: string | null }> {
  return crmRequest('POST', '/api/v2/crm/loyalty/earn', token, input, 'loyearn');
}

export async function redeemLoyaltyPoints(
  input: { customer_id: string; points: number; invoice_id?: string; note?: string },
  token?: string | null
): Promise<{ account: LoyaltyAccountRecord; journal_id: string }> {
  return crmRequest('POST', '/api/v2/crm/loyalty/redeem', token, input, 'loyred');
}

export async function listGiftCards(token?: string | null): Promise<GiftCardRecord[]> {
  const res = await crmRequest<{ gift_cards: GiftCardRecord[] }>('GET', '/api/v2/crm/gift-cards', token);
  return res.gift_cards || [];
}

export async function issueGiftCard(
  input: {
    customer_id?: string;
    card_code?: string;
    initial_balance_minor: number;
    payment_method: string;
    expiry_date?: string;
    notes?: string;
  },
  token?: string | null
): Promise<{ gift_card: GiftCardRecord; journal_id: string }> {
  return crmRequest('POST', '/api/v2/crm/gift-cards', token, input, 'gciss');
}

export async function topupGiftCard(
  cardId: string,
  input: { amount_minor: number; payment_method: string; note?: string },
  token?: string | null
): Promise<{ gift_card: GiftCardRecord; journal_id: string }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/gift-cards/${encodeURIComponent(cardId)}/topup`,
    token,
    input,
    'gctop'
  );
}

export async function redeemGiftCard(
  cardId: string,
  input: { amount_minor: number; invoice_id?: string; note?: string },
  token?: string | null
): Promise<{ gift_card: GiftCardRecord; journal_id: string }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/gift-cards/${encodeURIComponent(cardId)}/redeem`,
    token,
    input,
    'gcred'
  );
}

// Layaways & Deposits
export async function listLayaways(token?: string | null): Promise<LayawayPlanRecord[]> {
  const res = await crmRequest<{ layaways: LayawayPlanRecord[] }>('GET', '/api/v2/crm/layaways', token);
  return res.layaways || [];
}

export async function createLayaway(
  input: {
    customer_id: string;
    total_minor: number;
    initial_deposit_minor: number;
    payment_method?: string;
    due_date: string;
    notes?: string;
  },
  token?: string | null
): Promise<{ layaway: LayawayPlanRecord }> {
  return crmRequest('POST', '/api/v2/crm/layaways', token, input, 'lay');
}

export async function payLayawayInstallment(
  layawayId: string,
  input: { amount_minor: number; payment_method: string; payment_reference?: string },
  token?: string | null
): Promise<{ layaway: LayawayPlanRecord; journal_id: string }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/layaways/${encodeURIComponent(layawayId)}/payments`,
    token,
    input,
    'laypay'
  );
}

export async function completeLayaway(
  layawayId: string,
  input: { allow_credit_balance?: boolean },
  token?: string | null
): Promise<{ layaway: LayawayPlanRecord; invoice: ArInvoiceRecord }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/layaways/${encodeURIComponent(layawayId)}/complete`,
    token,
    input,
    'laycomp'
  );
}

export async function listCustomerDeposits(token?: string | null): Promise<CustomerDepositRecord[]> {
  const res = await crmRequest<{ deposits: CustomerDepositRecord[] }>('GET', '/api/v2/crm/deposits', token);
  return res.deposits || [];
}

export async function createCustomerDeposit(
  input: {
    customer_id: string;
    amount_minor: number;
    payment_method: string;
    payment_reference?: string;
    notes?: string;
  },
  token?: string | null
): Promise<{ deposit: CustomerDepositRecord; journal_id: string }> {
  return crmRequest('POST', '/api/v2/crm/deposits', token, input, 'dep');
}

export async function applyCustomerDeposit(
  depositId: string,
  input: { invoice_id: string; amount_minor?: number },
  token?: string | null
): Promise<{ deposit: CustomerDepositRecord; journal_id: string }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/deposits/${encodeURIComponent(depositId)}/apply`,
    token,
    input,
    'depapp'
  );
}

export async function refundCustomerDeposit(
  depositId: string,
  input: { payment_method?: string; forfeit_fee_minor?: number },
  token?: string | null
): Promise<{ deposit: CustomerDepositRecord; journal_id: string }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/deposits/${encodeURIComponent(depositId)}/refund`,
    token,
    input,
    'depref'
  );
}

// Support Tickets & SLAs
export async function listSlaPolicies(token?: string | null): Promise<SupportSlaPolicyRow[]> {
  const res = await crmRequest<{ policies: SupportSlaPolicyRow[] }>(
    'GET',
    '/api/v2/crm/tickets/sla-policies',
    token
  );
  return res.policies || [];
}

export async function upsertSlaPolicy(
  input: Partial<SupportSlaPolicyRow> & { priority: SupportTicketPriority },
  token?: string | null
): Promise<SupportSlaPolicyRow> {
  const res = await crmRequest<{ policy: SupportSlaPolicyRow }>(
    'POST',
    '/api/v2/crm/tickets/sla-policies',
    token,
    input,
    'slapol'
  );
  return res.policy;
}

export async function listSupportTickets(token?: string | null): Promise<SupportTicketRecord[]> {
  const res = await crmRequest<{ tickets: SupportTicketRecord[] }>('GET', '/api/v2/crm/tickets', token);
  return res.tickets || [];
}

export async function getSupportTicketDetail(
  ticketId: string,
  token?: string | null
): Promise<{ ticket: SupportTicketRecord; comments: SupportTicketCommentRecord[] }> {
  return crmRequest('GET', `/api/v2/crm/tickets/${encodeURIComponent(ticketId)}`, token);
}

export async function createSupportTicket(
  input: {
    customer_id: string;
    subject: string;
    description?: string;
    category?: string;
    priority: SupportTicketPriority;
    assigned_to_name?: string;
  },
  token?: string | null
): Promise<SupportTicketRecord> {
  const res = await crmRequest<{ ticket: SupportTicketRecord }>(
    'POST',
    '/api/v2/crm/tickets',
    token,
    input,
    'tkt'
  );
  return res.ticket;
}

export async function assignSupportTicket(
  ticketId: string,
  input: { assigned_to_uid?: string; assigned_to_name?: string },
  token?: string | null
): Promise<SupportTicketRecord> {
  const res = await crmRequest<{ ticket: SupportTicketRecord }>(
    'POST',
    `/api/v2/crm/tickets/${encodeURIComponent(ticketId)}/assign`,
    token,
    input,
    'tktasg'
  );
  return res.ticket;
}

export async function respondSupportTicket(
  ticketId: string,
  input: { body: string; is_internal?: boolean; status?: SupportTicketStatus },
  token?: string | null
): Promise<{ ticket: SupportTicketRecord; comment: SupportTicketCommentRecord }> {
  return crmRequest(
    'POST',
    `/api/v2/crm/tickets/${encodeURIComponent(ticketId)}/respond`,
    token,
    input,
    'tktrsp'
  );
}

export async function resolveSupportTicket(
  ticketId: string,
  input: { resolution_summary?: string; status?: 'RESOLVED' | 'CLOSED' },
  token?: string | null
): Promise<SupportTicketRecord> {
  const res = await crmRequest<{ ticket: SupportTicketRecord }>(
    'POST',
    `/api/v2/crm/tickets/${encodeURIComponent(ticketId)}/resolve`,
    token,
    input,
    'tktres'
  );
  return res.ticket;
}

// Customer 360
export async function getCustomerFullProfile(
  customerId: string,
  token?: string | null
): Promise<CustomerFullProfile> {
  const res = await crmRequest<{ profile: CustomerFullProfile }>(
    'GET',
    `/api/v2/crm/customers/${encodeURIComponent(customerId)}/profile`,
    token
  );
  return res.profile;
}
