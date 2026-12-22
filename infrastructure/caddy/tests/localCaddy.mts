import { readFileSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';

// Node built-ins only: the Ubuntu 26.04 operations job runs these helpers without npm packages.
const serverCompose = readFileSync(new URL('../../docker-compose.server.yml', import.meta.url), 'utf8');
const caddyService = /^  caddy:\r?\n((?:(?:    [^\r\n]*)?\r?\n)*)/m.exec(serverCompose)?.[1] ?? '';
const caddyImageLine = /^    image: (\S+)\r?$/m.exec(caddyService);
if (!caddyImageLine) throw new Error('docker-compose.server.yml: caddy image missing');
export const caddyImage: string = caddyImageLine[1]!;

// Production site addresses select the routes in tests too. Only the transport and ports change.
export function localListeners(source: string): string {
  return source.replace(/^((?:http:\/\/)?[\w.-]+(?:, (?:http:\/\/)?[\w.-]+)*)[ \t]+\{(?=[ \t]*(?:#[^\r\n]*)?\r?$)/gm, (_, addresses: string) => {
    const local = addresses.split(', ').map(address => address.startsWith('http://')
      ? address + ':8081'
      : 'http://' + address + ':8080');
    return local.join(', ') + ' {';
  });
}

// Read top-level site headers, skipping the global options and named snippets.
export function* siteBlocks(source: string) {
  for (const [block, header] of source.matchAll(/^([^\s(#{}][^{}#\r\n]*?)[ \t]+\{[ \t]*(?:#[^\r\n]*)?\r?\n[\s\S]*?^\}/gm)) {
    yield { block, addresses: header!.split(/[,\s]+/) };
  }
}

export function httpsSiteNames(source: string): string[] {
  const names = new Set<string>();
  for (const { addresses } of siteBlocks(source)) {
    for (const address of addresses) {
      const url = new URL(address.includes('://') ? address : 'https://' + address);
      if (url.protocol === 'https:') names.add(url.hostname);
    }
  }
  return [...names];
}

export function siteBlock(source: string, address: string): string {
  for (const { block, addresses } of siteBlocks(source)) {
    if (addresses.includes(address)) return block;
  }
  throw new Error('Missing production Caddy site: ' + address);
}

export function requestSite(port: number, host: string, path: string, headers: Record<string, string> = {}, ca?: string): Promise<Response> {
  const get = ca === undefined ? httpGet : httpsGet;
  return new Promise((resolve, reject) => {
    const req = get({ hostname: '127.0.0.1', port, path, servername: host, ca, headers: { ...headers, Host: host }, agent: false }, res => {
      const responseHeaders = new Headers();
      for (let i = 0; i < res.rawHeaders.length; i += 2) {
        responseHeaders.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
      }
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve(new Response(Buffer.concat(chunks), {
        status: res.statusCode,
        headers: responseHeaders,
      })));
    });
    req.on('error', reject);
  });
}
