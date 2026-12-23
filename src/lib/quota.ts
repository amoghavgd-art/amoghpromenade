const QUOTA_EVENT = 'gmp-quota-exceeded';

export function dispatchQuotaExceeded(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(QUOTA_EVENT));
  }
}

export function isQuotaError(err: unknown): boolean {
  if (!err) return false;
  const text =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === 'string'
        ? err
        : JSON.stringify(err);
  const upper = text.toUpperCase();
  return (
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('OVER_QUERY_LIMIT') ||
    upper.includes('OVERQUOTAMAPERROR') ||
    upper.includes('QUOTAEXCEEDEDERROR') ||
    upper.includes('HTTP 429') ||
    upper.includes('STATUS 429') ||
    (typeof err === 'object' &&
      err !== null &&
      ((err as { status?: number }).status === 429 ||
        (err as { code?: string }).code === 'RESOURCE_EXHAUSTED' ||
        (err as { code?: string }).code === 'OVER_QUERY_LIMIT'))
  );
}

export function handleMapsError(err: unknown): boolean {
  if (isQuotaError(err)) {
    dispatchQuotaExceeded();
    return true;
  }
  return false;
}

export function getQuotaEventName(): string {
  return QUOTA_EVENT;
}
