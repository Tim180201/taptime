export const proof = { k: 1, e: 'AB'.repeat(16), c: 'CD'.repeat(8) };
export const link = 'https://taptura.de/tag?k=1&e=' + proof.e + '&c=' + proof.c;
const ascii = (text: string) => Array.from(new TextEncoder().encode(text));
const type = ascii('taptura.de:t');
const payload = [4, ...ascii(link.slice(8))];
export const records = [
  { tnf: 4 as const, type, id: [], payload: [] },
  { tnf: 1 as const, type: [0x55], id: [], payload },
];
export const message = [0x94, type.length, 0, ...type, 0x51, 1, payload.length, 0x55, ...payload];
export const file = [0, message.length, ...message];
