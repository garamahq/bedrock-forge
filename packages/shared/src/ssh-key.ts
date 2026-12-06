const PEM_PRIVATE_KEY_BEGIN_RE = /^-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY)-----/;
const PEM_PRIVATE_KEY_END_RE = /-----END ((?:[A-Z0-9]+ )*PRIVATE KEY)-----$/;

/**
 * Validates that a string is a complete PEM/OpenSSH private key (matching
 * BEGIN/END header labels and non-empty body). Rejects placeholders such as
 * "REPLACE_ME", public keys, certificates, and truncated keys.
 */
export function isValidPemPrivateKey(value: string): boolean {
  const trimmed = value.trim();
  const beginMatch = trimmed.match(PEM_PRIVATE_KEY_BEGIN_RE);
  if (!beginMatch) return false;
  const endMatch = trimmed.match(PEM_PRIVATE_KEY_END_RE);
  if (!endMatch) return false;
  if (beginMatch[1] !== endMatch[1]) return false;
  const inner = trimmed
    .slice(beginMatch[0].length, trimmed.length - endMatch[0].length)
    .trim();
  return inner.length > 0 && !inner.includes("-----BEGIN ");
}
