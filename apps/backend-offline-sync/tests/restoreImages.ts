import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const read = (file: string) => readFileSync(new URL(`../../../infrastructure/${file}`, import.meta.url), 'utf8');
export const postgresImage: string = parse(read('docker-compose.server.yml')).services.database.image;
export const nodeImage = read('backend-api/Dockerfile').match(/^FROM (node:\S+) AS runtime$/m)?.[1];
if (!nodeImage) throw new Error('Missing backend runtime image');
