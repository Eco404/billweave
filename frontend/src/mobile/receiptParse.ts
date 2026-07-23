import type { ParsedReceiptItem, ParsedReceiptResult, ReceiptJob } from '../api/types';

export function normalizeParsedResult(job: ReceiptJob | null): ParsedReceiptResult | null {
  const payload = job?.parsed_result_json;
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const items = (Array.isArray(record.items) ? record.items : []).reduce<ParsedReceiptItem[]>((accumulator, rawItem, index) => {
    if (!rawItem || typeof rawItem !== 'object') {
      return accumulator;
    }

    const item = rawItem as Record<string, unknown>;
    const amountCents = Number(item.amount_cents);
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name || !Number.isFinite(amountCents)) {
      return accumulator;
    }

    accumulator.push({
      item_id: typeof item.item_id === 'string' ? item.item_id : `item-${index + 1}`,
      raw_text: typeof item.raw_text === 'string' ? item.raw_text : name,
      name,
      amount_cents: amountCents,
      kind: typeof item.kind === 'string' ? item.kind : 'unknown',
      detail: typeof item.detail === 'string' ? item.detail : null,
      confidence: typeof item.confidence === 'number' ? item.confidence : null,
      search_query: typeof item.search_query === 'string' ? item.search_query : null,
      inferred_name: typeof item.inferred_name === 'string' ? item.inferred_name : null,
      parent_item_id: typeof item.parent_item_id === 'string' ? item.parent_item_id : null,
      default_selected: item.default_selected !== false,
    });
    return accumulator;
  }, []);

  return {
    merchant_candidate: typeof record.merchant_candidate === 'string' ? record.merchant_candidate : null,
    merchant_rule: typeof record.merchant_rule === 'string' ? record.merchant_rule : null,
    date_candidate: typeof record.date_candidate === 'string' ? record.date_candidate : null,
    total_amount_candidate: typeof record.total_amount_candidate === 'number' ? record.total_amount_candidate : null,
    currency_candidate: typeof record.currency_candidate === 'string' ? record.currency_candidate : null,
    items,
    ignored_lines: Array.isArray(record.ignored_lines)
      ? record.ignored_lines.filter((line): line is string => typeof line === 'string')
      : [],
    warnings: Array.isArray(record.warnings)
      ? record.warnings.filter((line): line is string | { code: string; params?: Record<string, string | number | boolean | null> } =>
          typeof line === 'string' || Boolean(line && typeof line === 'object' && typeof (line as { code?: unknown }).code === 'string'))
      : [],
  };
}

export function buildRawTextPreview(item: { name: string; raw_text: string; detail?: string | null }) {
  const normalizedName = item.name.replace(/\s+/g, ' ').trim().toLowerCase();
  const normalizedRawText = item.raw_text.replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalizedRawText) {
    return null;
  }
  if (normalizedRawText.toLowerCase() === normalizedName) {
    return null;
  }
  if (item.detail && item.detail.trim() === normalizedRawText) {
    return null;
  }
  return item.raw_text;
}

export function getReceiptSearchQuery(item: { search_query?: string | null; name: string }) {
  return item.search_query?.trim() || item.name;
}
