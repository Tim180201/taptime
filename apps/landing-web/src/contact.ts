import product from '../../../shared/product.json' with { type: 'json' };

const domain = new URL(product.appUrl).hostname;
const email = `kontakt@${domain}`;
const message = [
  'Betrieb:',
  'Ihr Name:',
  'E-Mail-Adresse für die Einladung:',
  'Ungefähre Zahl der Mitarbeiter:',
  'Branche:',
].join('\r\n\r\n');

// Render the complete links at build time so they also work without JavaScript.
export function landingHtml(html: string): string {
  const request = `mailto:${email}?subject=`;
  return html
    .replaceAll('%PORTAL_HOST%', `portal.${domain}`)
    .replaceAll('%CONTACT_EMAIL%', email)
    .replaceAll('%START_MAIL%', request + encodeURIComponent(`${product.name} kostenlos starten`) + '&amp;body=' + encodeURIComponent(message))
    .replaceAll('%DEMO_MAIL%', request + encodeURIComponent(`${product.name} Demo`))
    .replaceAll('%YEAR%', String(new Date().getFullYear()));
}
