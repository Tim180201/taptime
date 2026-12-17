import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('landing uses the common heading colours and button radius without a theme switch', () => {
  const css = readFileSync(new URL('../../landing-web/src/style.css', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../../landing-web/index.html', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  for (const heading of ['h1', 'h2', 'h3']) {
    const colors = rules.filter(rule => rule[1].split(',').some(selector => selector.trim() === heading))
      .flatMap(rule => [...rule[2].matchAll(/(?:^|;)\s*color:\s*([^;]+)/g)].map(match => match[1]));
    expect(new Set(colors), heading).toEqual(new Set(['var(--color-text)']));
  }
  expect(css).toMatch(/h1 em\s*\{[^}]*color:\s*var\(--color-accent\)/);
  expect(css).toMatch(/\.btn\s*\{[^}]*border-radius:\s*9px\s*;/);
  expect(html).not.toContain('theme-control');
});
