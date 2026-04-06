import type { DraftCommonShare, DraftDirectShare } from '../app/allocations';

const RECEIPT_PARSE_SESSION_PREFIX = 'billweave.mobile.receipt-parse-session';

export interface MobileReceiptParseSession {
  attachment_id: number;
  receipt_parse_job_id: number | null;
  direct_shares: DraftDirectShare[];
  common_shares: DraftCommonShare[];
  updated_at: number;
}

function getStorageKey(sessionKey: string) {
  return `${RECEIPT_PARSE_SESSION_PREFIX}:${sessionKey}`;
}

export function readMobileReceiptParseSession(sessionKey: string | null | undefined): MobileReceiptParseSession | null {
  if (!sessionKey) {
    return null;
  }
  try {
    const raw = sessionStorage.getItem(getStorageKey(sessionKey));
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as MobileReceiptParseSession;
  } catch {
    return null;
  }
}

export function writeMobileReceiptParseSession(sessionKey: string | null | undefined, session: MobileReceiptParseSession) {
  if (!sessionKey) {
    return;
  }
  try {
    sessionStorage.setItem(getStorageKey(sessionKey), JSON.stringify(session));
  } catch {
    // Ignore storage failures in limited environments.
  }
}

export function clearMobileReceiptParseSession(sessionKey: string | null | undefined) {
  if (!sessionKey) {
    return;
  }
  try {
    sessionStorage.removeItem(getStorageKey(sessionKey));
  } catch {
    // Ignore storage failures in limited environments.
  }
}
