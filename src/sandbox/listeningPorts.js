// Read-only socket discovery. No probing connections or dependency on ss/netstat.
export function parseListeningPorts(text) {
  const ports = new Map();
  let family = 'IPv4';
  for (const line of text.split('\n')) {
    if (line === '@ipv6') { family = 'IPv6'; continue; }
    const columns = line.trim().split(/\s+/);
    if (columns[3] !== '0A') continue;
    const match = /^([0-9A-F]+):([0-9A-F]{4})$/i.exec(columns[1] || '');
    if (!match) continue;
    const port = parseInt(match[2], 16);
    if (!port) continue;
    const hex = match[1];
    let address;
    if (hex.length === 8) address = hex.match(/../g).reverse().map(byte => parseInt(byte, 16)).join('.');
    else if (hex.length === 32) {
      const bytes = hex.match(/.{8}/g).map(word => word.match(/../g).reverse().join('')).join('');
      address = bytes === '0'.repeat(32) ? '::' : bytes === '0'.repeat(31) + '1' ? '::1' : bytes.match(/.{4}/g).map(word => parseInt(word, 16).toString(16)).join(':');
    } else continue;
    const entry = ports.get(port) || { port, bindings: [] };
    if (!entry.bindings.some(binding => binding.address === address && binding.family === family)) entry.bindings.push({ address, family });
    ports.set(port, entry);
  }
  return [...ports.values()].sort((a, b) => a.port - b.port);
}
