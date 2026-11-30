import { useMemo, type PropsWithChildren } from 'react';
import type { CachedBranding } from '../branding/MobileBranding';
import { brandedMobileTokens } from './tokens';
import { MobileThemeContext, useMobileTheme } from './useMobileTheme';

export function MobileBrandThemeProvider({ brand, children }: PropsWithChildren<{brand: CachedBranding | null}>) {
  const base = useMobileTheme();
  const value = useMemo(() => brand
    ? {...base,brand,tokens:brandedMobileTokens(base.theme,brand.branding)}
    : base, [base,brand]);
  return <MobileThemeContext.Provider value={value}>{children}</MobileThemeContext.Provider>;
}
