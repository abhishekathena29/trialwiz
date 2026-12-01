/**
 * Admin's own activity must not pollute the demand / usage analytics. Once an admin signs in on a
 * device, that browser is marked and nothing it does on the public Trial Finder is logged — even
 * after signing out (admins often test searches signed out). Clearing site data resets it.
 */
const KEY = 'trialwiz_exclude_analytics';

export function markAnalyticsExcluded(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // storage unavailable — fall back to the in-memory flag below
  }
  memoryFlag = true;
}

let memoryFlag = false;

export function isAnalyticsExcluded(): boolean {
  if (memoryFlag) return true;
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
