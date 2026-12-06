import { crc32, deflateSync } from 'node:zlib';
import type { BrandingResponse } from '@taptime/core';

export function grayscalePng(width: number, height: number) {
  function chunk(type: string, data: Buffer) {
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'), chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.alloc((width + 1) * height))),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}

export const brandOwner = {organizationId:'org',userId:'user',membershipId:'member'};
export const sampleBrand = {
  light:{accent:'#234675',onAccent:'#FFFFFF',logo:grayscalePng(760,40)},
  dark:{accent:'#BFD9FB',onAccent:'#0E1512',logo:grayscalePng(246,250)},
};
export const brandResponse: BrandingResponse = {
  contractVersion:1, version:1, organizationId:brandOwner.organizationId,organizationName:'Blauwerk',branding:sampleBrand,
};
