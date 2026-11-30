import { inflateSync } from 'node:zlib';

// After the shared header/chunk validation, check the compressed image data.
// PNG 8.1 (Adam7) defines the start and stride (x, y, dx, dy) of each pass.
const adam7 = [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]] as const;
const samplesPerPixel: Record<number,number> = {0:1,2:3,3:1,4:2,6:4};

export function hasValidBrandPixels(logo: string): boolean {
  const bytes = Buffer.from(logo,'base64');
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  const bitsPerPixel = bytes[24]! * samplesPerPixel[bytes[25]!]!;
  const passes = bytes[28]===1 ? adam7 : [[0,0,1,1]] as const;
  const rowStarts: number[] = [];
  let expectedSize = 0;
  for (const [x,y,dx,dy] of passes) {
    const columns = Math.ceil((width-x)/dx);
    if (columns <= 0) continue;
    const rowSize = 1 + Math.ceil(columns*bitsPerPixel/8);
    for (let line=y; line<height; line+=dy) {
      rowStarts.push(expectedSize);
      expectedSize += rowSize;
    }
  }
  const chunks: Buffer[] = [];
  for (let offset=8; offset<bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    if (bytes.toString('ascii',offset+4,offset+8)==='IDAT') chunks.push(bytes.subarray(offset+8,offset+8+size));
    offset += 12+size;
  }
  try {
    const pixels = inflateSync(Buffer.concat(chunks),{maxOutputLength:expectedSize});
    return pixels.length===expectedSize && rowStarts.every(offset => pixels[offset]! <= 4);
  } catch { return false; }
}
