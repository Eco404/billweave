const QUICK_ENTRY_LEDGER_ID_KEY = 'billweave.mobile.quick-entry-ledger-id';

export function getPreferredQuickEntryLedgerId(): number | null {
  const raw = localStorage.getItem(QUICK_ENTRY_LEDGER_ID_KEY);
  if (!raw) {
    return null;
  }

  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function setPreferredQuickEntryLedgerId(ledgerId: number) {
  localStorage.setItem(QUICK_ENTRY_LEDGER_ID_KEY, String(ledgerId));
}
