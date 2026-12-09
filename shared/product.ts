import product from './product.json';

export const APP_NAME = product.name;
export const APP_URL = product.appUrl;

export const LEGAL_LINKS = [
  { label: 'Impressum', url: product.imprintUrl },
  { label: 'Datenschutzerklärung', url: product.privacyUrl },
] as const;
