// Contract v1. A theme supplies one accent and a PNG encoded as plain base64.
export type BrandTheme = 'light' | 'dark';
export interface BrandVariant { accent: string; logo: string }
export type BrandingInput = Record<BrandTheme, BrandVariant>;
export type Branding = Record<BrandTheme, BrandVariant & {onAccent: string}>;
export interface BrandingResponse { contractVersion: 1; organizationId:string; organizationName:string; version: number; branding: Branding | null }
export const BRAND_LOGO_MAX_BYTES = 64 * 1024;
export const BRANDING_MAX_BYTES = 256 * 1024;
export const BRANDING_ERRORS = {
  branding_color: 'Geben Sie die Farbe als #RRGGBB ein.',
  branding_contrast: 'Die Farbe braucht auf den Flächen und für die Schrift einen Kontrast von mindestens 4,5 zu 1.',
  branding_png: 'Das Logo muss eine gültige PNG-Datei sein.',
  branding_dimensions: 'Das Logo darf höchstens 768 Pixel breit und 256 Pixel hoch sein.',
  branding_file_size: 'Ein Logo darf höchstens 64 KiB groß sein.',
  branding_animated: 'Bitte verwenden Sie ein unbewegtes PNG-Logo.',
} as const;
type BrandingError = keyof typeof BRANDING_ERRORS;

// Extremal text-bearing surfaces from both web and mobile palettes. Intermediate
// shades are covered because relative luminance is monotonic in the contrast ratio.
const surfaces = {light:['#EAF1ED','#FFFFFF'],dark:['#0E1512','#1B2622']} as const;
const hex = /^#[a-fA-F0-9]{6}$/;
function luminance(color: string): number {
  const [r,g,b] = [1,3,5].map(i => {
    const channel = parseInt(color.slice(i,i+2),16) / 255;
    return channel <= 0.04045 ? channel/12.92 : ((channel+0.055)/1.055) ** 2.4;
  });
  return 0.2126*r! + 0.7152*g! + 0.0722*b!;
}
function contrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x,y)+0.05) / (Math.min(x,y)+0.05);
}
export function brandingColor(theme: BrandTheme, accent: unknown): {onAccent:string} | {error:BrandingError} {
  if (typeof accent !== 'string' || !hex.test(accent)) return {error:'branding_color'};
  const onAccent = contrast(accent,'#FFFFFF') > contrast(accent,'#0E1512') ? '#FFFFFF' : '#0E1512';
  if ([...surfaces[theme],onAccent].some(surface => contrast(surface,accent) < 4.5)) return {error:'branding_contrast'};
  return {onAccent};
}

function pngUint32(bytes: string, offset: number): number {
  return bytes.charCodeAt(offset) * 0x1000000 + bytes.charCodeAt(offset + 1) * 0x10000
    + bytes.charCodeAt(offset + 2) * 256 + bytes.charCodeAt(offset + 3);
}

export function brandLogoAspectRatio(logo: string): number | null {
  // The first 32 Base64 characters include both 32-bit dimensions in IHDR.
  try {
    const header = atob(logo.slice(0, 32));
    const width = pngUint32(header, 16), height = pngUint32(header, 20);
    return width > 0 && height > 0 ? width / height : null;
  } catch {
    return null;
  }
}

export function validateBrandLogo(logo: unknown): BrandingError | null {
  if (typeof logo !== 'string' || !logo.length) return 'branding_png';
  if (logo.length > 4*Math.ceil(BRAND_LOGO_MAX_BYTES/3)) return 'branding_file_size';
  let bytes: string;
  try { bytes = atob(logo); } catch { return 'branding_png'; }
  if (bytes.length > BRAND_LOGO_MAX_BYTES) return 'branding_file_size';
  if (btoa(bytes) !== logo || !bytes.startsWith('\x89PNG\r\n\x1a\n')) return 'branding_png';
  let hasPixels = false;
  let sawData = false;
  let closedData = false;
  let hasPalette = false;
  const depth = bytes.charCodeAt(24), colorType = bytes.charCodeAt(25);
  for (let i=8; i+12<=bytes.length;) {
    const length = pngUint32(bytes,i), type = bytes.slice(i+4,i+8);
    const end = i+8+length;
    if (end+4 > bytes.length) return 'branding_png';
    let crc = 0xffffffff;
    for (let p=i+4; p<end; p++) {
      crc ^= bytes.charCodeAt(p);
      for (let bit=0; bit<8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    if ((~crc >>> 0) !== pngUint32(bytes,end)) return 'branding_png';
    if (i===8 || type==='IHDR') {
      if (i!==8 || type!=='IHDR' || length!==13) return 'branding_png';
      const width = pngUint32(bytes,i+8), height = pngUint32(bytes,i+12);
      if (!width || !height || width>768 || height>256) return 'branding_dimensions';
      const depths: Record<number,number[]> = {0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      if (!depths[bytes.charCodeAt(i+17)]?.includes(bytes.charCodeAt(i+16)) ||
          bytes.charCodeAt(i+18)!==0 || bytes.charCodeAt(i+19)!==0 || bytes.charCodeAt(i+20)>1) return 'branding_png';
    }
    if (['acTL','fcTL','fdAT'].includes(type)) return 'branding_animated';
    if (!/^[A-Za-z]{4}$/.test(type)) return 'branding_png';
    if (type==='PLTE') {
      const maxEntries = colorType===3 ? 2 ** depth : 256;
      if (hasPalette || sawData || colorType===0 || colorType===4 ||
          length===0 || length%3!==0 || length/3>maxEntries) return 'branding_png';
      hasPalette = true;
    } else if (type==='IDAT') {
      if (closedData || (colorType===3 && !hasPalette)) return 'branding_png';
      sawData = true;
      hasPixels ||= length>0;
    } else {
      if (sawData) closedData = true;
      if (type!=='IHDR' && type!=='IEND' && /^[A-Z]/.test(type)) return 'branding_png';
    }
    if (type==='IEND') return hasPixels && length===0 && end+4===bytes.length ? null : 'branding_png';
    i=end+4;
  }
  return 'branding_png';
}

function record(value: unknown): value is Record<string,unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
export function validateBranding(input: unknown): {branding: Branding} | {error: BrandingError|'invalid_request'} {
  if (!record(input) || Object.keys(input).length!==2) return {error:'invalid_request'};
  const result = {} as Branding;
  for (const theme of ['light','dark'] as const) {
    const item = input[theme];
    if (!record(item) || Object.keys(item).length!==2) return {error:'invalid_request'};
    const color = brandingColor(theme,item.accent);
    if ('error' in color) return color;
    const error = validateBrandLogo(item.logo);
    if (error) return {error};
    result[theme] = {accent:(item.accent as string).toUpperCase(),onAccent:color.onAccent,logo:item.logo as string};
  }
  return {branding:result};
}

export function parseBrandingResponse(value: unknown): BrandingResponse | null {
  if (!record(value) || value.contractVersion!==1 || !Number.isSafeInteger(value.version) || Number(value.version)<0) return null;
  if (typeof value.organizationId !== 'string' || typeof value.organizationName !== 'string' || !value.organizationName.trim()) return null;
  const header = {contractVersion:1 as const,organizationId:value.organizationId,organizationName:value.organizationName,version:Number(value.version)};
  if (value.branding===null) return {...header,branding:null};
  const brand = value.branding;
  if (!record(brand) || !record(brand.light) || !record(brand.dark)) return null;
  const parsed = validateBranding({light:{accent:brand.light.accent,logo:brand.light.logo},dark:{accent:brand.dark.accent,logo:brand.dark.logo}});
  if ('error' in parsed || parsed.branding.light.onAccent!==brand.light.onAccent || parsed.branding.dark.onAccent!==brand.dark.onAccent) return null;
  return {...header,branding:parsed.branding};
}
