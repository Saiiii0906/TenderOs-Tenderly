/**
 * Formats an ISO-8601 UTC timestamp consistently for procurement audit & deadline displays.
 */
export function formatUtcTimestamp(iso: string | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Invalid date';
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm} UTC`;
}

/**
 * Computes informational countdown text relative to a reference UTC timestamp.
 * Browser clocks are never authoritative; server enforces actual submission cutoffs.
 */
export function formatCountdown(
  deadlineIso: string,
  nowMs: number = Date.now(),
): { label: string; isUrgent: boolean; isClosed: boolean } {
  const target = new Date(deadlineIso).getTime();
  if (Number.isNaN(target)) {
    return { label: 'Invalid deadline', isUrgent: false, isClosed: true };
  }
  const diffMs = target - nowMs;
  if (diffMs <= 0) {
    return { label: 'Closed', isUrgent: false, isClosed: true };
  }
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  const isUrgent = diffMs <= 72 * 3600 * 1000;

  if (days > 0) {
    return { label: `${days}d ${hours}h left`, isUrgent, isClosed: false };
  }
  return { label: `${hours}h ${minutes}m left`, isUrgent, isClosed: false };
}

/**
 * Parses a decimal string into integer minor units (e.g. cents) for safe display/comparison
 * without floating-point rounding drift.
 */
export function parseDecimalToCents(raw: string | undefined): bigint | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/,/g, '');
  const match = /^(-?)(\d+)(?:\.(\d{1,4}))?$/.exec(cleaned);
  if (!match) return null;
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = BigInt(match[2] ?? '0');
  const frac = (match[3] ?? '').padEnd(2, '0').slice(0, 2);
  return sign * (whole * 100n + BigInt(frac));
}

export function formatCurrencyDecimal(raw: string | undefined, currency = 'INR'): string {
  if (!raw) return '—';
  const cents = parseDecimalToCents(raw);
  if (cents === null) return raw;
  const isNegative = cents < 0n;
  const abs = isNegative ? -cents : cents;
  const whole = abs / 100n;
  const frac = String(abs % 100n).padStart(2, '0');
  const wholeStr = whole.toString();
  const wholeFormatted =
    currency === 'INR'
      ? wholeStr.length <= 3
        ? wholeStr
        : `${wholeStr.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${wholeStr.slice(-3)}`
      : wholeStr.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const prefix = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : `${currency} `;
  return `${isNegative ? '-' : ''}${prefix}${wholeFormatted}.${frac}`;
}

export function formatDecimalScore(raw: string | undefined, decimals = 2): string {
  if (!raw) return '—';
  const num = Number(raw);
  if (Number.isNaN(num)) return raw;
  return num.toFixed(decimals);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function truncateHash(hash: string | undefined, head = 10, tail = 8): string {
  if (!hash) return 'Pending';
  if (hash.length <= head + tail + 3) return hash;
  return `${hash.slice(0, head)}...${hash.slice(-tail)}`;
}
