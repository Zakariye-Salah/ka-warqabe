// Shared client-side password policy used by registration and password changes.
// Firebase remains the final authority for account creation and password updates.
export function inspectPassword(password) {
  const value = String(password || '');
  const checks = {
    length: value.length >= 8,
    long: value.length >= 12,
    lower: /[a-z]/.test(value),
    upper: /[A-Z]/.test(value),
    number: /\d/.test(value),
    symbol: /[^A-Za-z0-9]/.test(value)
  };
  const score = Object.values(checks).filter(Boolean).length;
  const valid = checks.length && checks.lower && checks.upper && checks.number;
  const level = score >= 5 ? 'hard' : score >= 3 ? 'medium' : 'easy';
  return { valid, level, score, checks };
}
