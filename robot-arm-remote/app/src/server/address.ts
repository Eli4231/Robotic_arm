const DEFAULT_PORT = 8080; // the server's default PORT

// Turns what the user typed into the task server's address, or null if it isn't one.
// A local address (private, loopback or link-local IPv4, or localhost) is plain WebSocket; a name on
// the internet is always encrypted, whatever was typed, because the password goes through it.
// A public IPv4 address is refused: it can be neither trusted as local nor given a certificate.
function isLocalIp(host: string): boolean {
  const [a, b] = host.split('.').map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

export function toServerUrl(input: string): string | null {
  const text = input.trim().replace(/^(wss?|https?):\/\//i, '').replace(/\/(app\/?)?$/, '').toLowerCase();
  const match = /^([a-z0-9.-]+?)(?::(\d{1,5}))?$/.exec(text);
  if (!match) return null;
  const [, host, port] = match;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return null;

  const numeric = /^[\d.]+$/.test(host);
  const ip = numeric && /^(\d{1,3}\.){3}\d{1,3}$/.test(host) && host.split('.').every((part) => Number(part) <= 255);
  if (ip && !isLocalIp(host)) return null;
  if (ip || host === 'localhost') return `ws://${host}:${port ?? DEFAULT_PORT}/app`;

  const label = '[a-z0-9]([a-z0-9-]*[a-z0-9])?';
  if (numeric || !new RegExp(`^${label}(\\.${label})+$`).test(host)) return null;
  return `wss://${host}${port ? `:${port}` : ''}/app`;
}
