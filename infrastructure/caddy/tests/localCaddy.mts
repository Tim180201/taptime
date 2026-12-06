import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';

// Production site addresses select the routes in tests too. Only the transport and ports change.
export function localListeners(source: string): string {
  return source.replace(/^((?:http:\/\/)?[\w.-]+(?:, (?:http:\/\/)?[\w.-]+)*) \{$/gm, (_, addresses: string) => {
    const local = addresses.split(', ').map(address => address.startsWith('http://')
      ? address + ':8081'
      : 'http://' + address + ':8080');
    return local.join(', ') + ' {';
  });
}

export function siteBlock(source: string, address: string): string {
  for (const match of source.matchAll(/^([^\s(][^\n]*?) \{\n[\s\S]*?^\}/gm)) {
    if (match[1]!.split(', ').includes(address)) return match[0];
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
