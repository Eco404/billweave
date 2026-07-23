export type AccessRole = 'viewer' | 'editor' | 'manager';
export type PermissionGroup = 'superadmin' | 'admin' | 'user';
export type LocaleCode = 'zh-CN' | 'en-US';
export type SettlementMode = 'manual' | 'scheduled';
export type SettlementCycle = 'manual' | 'weekly' | 'monthly' | 'custom';
export type ReceiptJobStatus = 'queued' | 'processing' | 'done' | 'failed';
export type SettlementBatchStatus = 'draft' | 'confirmed' | 'cancelled';
export type ExpenseSourceType = 'manual' | 'receipt_assisted';
export type ExpensePayerMode = 'single' | 'multi';
export type PluginRuntimeState = 'disabled' | 'enabled' | 'error';

export interface SetupStatus {
  initialized: boolean;
}

export interface MessageDescriptor {
  code: string;
  params?: Record<string, string | number | boolean | null>;
}

export interface ApiMessageResponse {
  message: MessageDescriptor;
}

export interface CurrentUser {
  id: number;
  username: string;
  email: string | null;
  is_active: boolean;
  permission_group: PermissionGroup;
  locale: LocaleCode;
  last_login_at: string | null;
}

export interface InstalledPlugin {
  id: number;
  plugin_id: string;
  name: string;
  version: string;
  description: string | null;
  author: string | null;
  homepage: string | null;
  billweave_version: string;
  capabilities: string[];
  is_enabled: boolean;
  is_loaded: boolean;
  runtime_state: PluginRuntimeState;
  last_error: string | null;
  installed_at: string;
  updated_at: string;
}

export interface RuntimeCapabilityProvider {
  plugin_id: string;
  name: string;
  version: string;
}

export interface RuntimeCapability {
  capability: string;
  providers: RuntimeCapabilityProvider[];
}

export interface RuntimeCapabilities {
  capabilities: RuntimeCapability[];
}

export interface UserOption {
  id: number;
  username: string;
  email: string | null;
  is_active: boolean;
}

export interface User extends UserOption {
  permission_group: PermissionGroup;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface PermissionGroupSummary {
  code: PermissionGroup;
  label: string;
  description: string | null;
  member_user_ids: number[];
  members: Array<{
    id: number;
    username: string;
    email: string | null;
    is_active: boolean;
    permission_group: PermissionGroup;
  }>;
}

export interface UserManagedLedger {
  ledger_id: number;
  ledger_name: string;
  currency: string;
  access_role: AccessRole;
  is_owner: boolean;
}

export interface LedgerAccessAssignment {
  user_id: number;
  access_role: AccessRole;
}

export interface Ledger {
  id: number;
  name: string;
  currency: string;
  settlement_mode: SettlementMode;
  settlement_cycle: SettlementCycle;
  settlement_day: number | null;
  draft_auto_cleanup_enabled: boolean;
  draft_expiry_hours: number;
  created_by_user_id: number;
  created_at: string;
  updated_at: string;
  current_user_role: AccessRole;
  is_pinned: boolean;
  is_archived: boolean;
  visible_users: LedgerAccessAssignment[];
}

export interface LedgerMember {
  id: number;
  ledger_id: number;
  name: string;
  linked_user_id: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface LedgerBalanceRow {
  member_id: number;
  member_name: string;
  paid_total_cents: number;
  owed_total_cents: number;
  balance_cents: number;
}

export interface ExpenseShare {
  id: number;
  member_id: number;
  amount_cents: number;
}

export interface ExpensePayer {
  id: number;
  member_id: number;
  amount_cents: number;
}

export interface CommonShareParticipant {
  member_id: number;
  weight: number;
}

export type ParsedReceiptItemKind =
  | 'item'
  | 'discount'
  | 'pfand_charge'
  | 'pfand_refund'
  | 'total'
  | 'tax'
  | 'payment'
  | 'unknown';

export interface AllocationSourceItem {
  item_id: string;
  name: string;
  amount_cents: number;
  kind: ParsedReceiptItemKind | string | null;
  raw_text: string | null;
  search_query: string | null;
}

export interface CommonShare {
  amount_cents: number;
  participants: CommonShareParticipant[];
  source_items?: AllocationSourceItem[];
}

export interface AllocationInputSnapshot {
  direct_shares: Array<{ member_id: number; amount_cents: number; source_items?: AllocationSourceItem[] }>;
  common_shares: CommonShare[];
}

export interface Expense {
  id: number;
  ledger_id: number;
  payer_mode: ExpensePayerMode;
  payer_member_id: number;
  payers: ExpensePayer[];
  note: string | null;
  expense_date: string;
  total_amount_cents: number;
  currency: string;
  source_type: ExpenseSourceType;
  attachment_id: number | null;
  receipt_parse_job_id: number | null;
  created_by_user_id: number;
  updated_by_user_id: number;
  created_at: string;
  updated_at: string;
  shares: ExpenseShare[];
  allocation_input: AllocationInputSnapshot | null;
  is_locked: boolean;
}

export interface ExpenseDraftPayload {
  payer_mode?: ExpensePayerMode;
  payer_member_id?: number;
  payers?: Array<{
    member_id?: number;
    amount?: number | null;
  }>;
  expense_date?: string | null;
  note?: string | null;
  attachment_id?: number | null;
  receipt_parse_job_id?: number | null;
  direct_shares?: Array<{
    member_id?: number;
    amount?: number | string | null;
    source_items?: AllocationSourceItem[];
  }>;
  common_shares?: Array<{
    amount?: number | string | null;
    participant_ids?: number[];
    participant_weights?: Array<{
      member_id: number;
      weight?: number | null;
    }>;
    source_items?: AllocationSourceItem[];
  }>;
}

export interface ExpenseDraft {
  id: number;
  ledger_id: number;
  attachment_id: number | null;
  receipt_parse_job_id: number | null;
  payload_json: ExpenseDraftPayload | null;
  created_by_user_id: number;
  created_at: string;
  updated_at: string;
}

export interface ExpensePage {
  items: Expense[];
  offset: number;
  limit: number;
  has_more: boolean;
  next_offset: number | null;
}

export interface Attachment {
  id: number;
  ledger_id: number;
  expense_id: number | null;
  file_name: string;
  stored_name: string;
  mime_type: string;
  file_path: string;
  file_size: number;
  uploaded_by_user_id: number;
  created_at: string;
}

export interface ReceiptJob {
  id: number;
  ledger_id: number;
  attachment_id: number;
  status: ReceiptJobStatus;
  raw_text: string | null;
  parsed_result_json: Record<string, unknown> | null;
  error: MessageDescriptor | null;
  provider_plugin_id: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

export interface ParsedReceiptItem {
  item_id: string;
  raw_text: string;
  name: string;
  amount_cents: number;
  kind: ParsedReceiptItemKind | string;
  detail?: string | null;
  confidence?: number | null;
  search_query?: string | null;
}

export interface ParsedReceiptResult {
  merchant_candidate: string | null;
  merchant_rule?: string | null;
  date_candidate: string | null;
  total_amount_candidate: number | null;
  currency_candidate?: string | null;
  items: ParsedReceiptItem[];
  ignored_lines?: string[];
  warnings?: string[];
}

export interface AttachmentUploadResponse {
  attachment: Attachment;
  receipt_job: ReceiptJob | null;
}

export interface SettlementTransfer {
  id?: number | null;
  from_member_id: number;
  to_member_id: number;
  amount_cents: number;
  status?: string | null;
  created_at?: string | null;
}

export interface SettlementPreview {
  scope_hash: string;
  expense_ids: number[];
  balances: LedgerBalanceRow[];
  transfers: SettlementTransfer[];
}

export interface SettlementBatch {
  id: number;
  ledger_id: number;
  mode: SettlementMode;
  period_start: string | null;
  period_end: string | null;
  status: SettlementBatchStatus;
  scope_hash: string | null;
  created_by_user_id: number | null;
  created_at: string;
  confirmed_at: string | null;
  note: string | null;
  expense_ids: number[];
  transfers: SettlementTransfer[];
}
