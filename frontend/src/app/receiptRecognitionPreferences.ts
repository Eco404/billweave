const RECEIPT_RECOGNITION_PREFERENCE_PREFIX = 'billweave.receipt-recognition';

interface ReceiptRecognitionPreference {
  providerPluginId?: string;
  modelProfileIds?: Record<string, number>;
}

function preferenceKey(userId: number) {
  return `${RECEIPT_RECOGNITION_PREFERENCE_PREFIX}.${userId}`;
}

function readPreference(userId: number): ReceiptRecognitionPreference {
  try {
    const raw = localStorage.getItem(preferenceKey(userId));
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as ReceiptRecognitionPreference;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_error) {
    return {};
  }
}

function writePreference(userId: number, preference: ReceiptRecognitionPreference) {
  try {
    localStorage.setItem(preferenceKey(userId), JSON.stringify(preference));
  } catch (_error) {
    // Parsing remains usable when browser storage is unavailable.
  }
}

export function getPreferredReceiptRecognizer(userId: number): string | undefined {
  const value = readPreference(userId).providerPluginId;
  return typeof value === 'string' && value ? value : undefined;
}

export function setPreferredReceiptRecognizer(userId: number, providerPluginId: string) {
  writePreference(userId, {
    ...readPreference(userId),
    providerPluginId,
  });
}

export function getPreferredReceiptModel(userId: number, providerPluginId: string): number | undefined {
  const value = readPreference(userId).modelProfileIds?.[providerPluginId];
  return Number.isInteger(value) && Number(value) > 0 ? value : undefined;
}

export function setPreferredReceiptModel(userId: number, providerPluginId: string, modelProfileId: number) {
  const current = readPreference(userId);
  writePreference(userId, {
    ...current,
    modelProfileIds: {
      ...current.modelProfileIds,
      [providerPluginId]: modelProfileId,
    },
  });
}
