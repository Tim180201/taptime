// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { MobileSessionState } from '../../src/auth/contracts';
import { mobileThemes } from '../../src/design/tokens';
import { MobileThemeContext } from '../../src/design/useMobileTheme';
import { brandOwner, brandResponse, sampleBrand } from '../support/brandingFixture';

vi.mock('react-native', async () => ({
  ...await vi.importActual<typeof import('react-native')>('react-native-web'),
  BackHandler:{addEventListener:()=>({remove(){}})},
  AccessibilityInfo:{announceForAccessibility(){},isReduceMotionEnabled:async()=>true,addEventListener:()=>({remove(){}})},
}));
vi.mock('expo-constants', () => ({default:{expoConfig:{}}}));
const { FontReadyContext } = await import('../../src/design/primitives');
const { AppNavigator } = await import('../../src/navigation/AppNavigator');
const noop = async () => {};
const subscribe = () => () => {};
const identity = {...brandOwner,role:'administrator' as const,nfcSetupAvailable:true};
const brand = {organizationName:brandResponse.organizationName,branding:sampleBrand,etag:null};
const ready = {status:'offline_ready' as const,queueCount:0,outcome:null};
const inactive = {status:'inactive' as const};
function view(theme: 'dark'|'light', state: MobileSessionState) {
  return <MobileThemeContext.Provider value={{theme,preference:theme,tokens:mobileThemes[theme],setPreference(){}}}>
    <FontReadyContext.Provider value><AppNavigator branding={{getState:()=>brand,subscribe}}
      session={{getState:()=>state,subscribe} as never}
      scan={{getState:()=>ready,subscribe,scan:noop,cancel:noop,retry:noop}}
      administration={{getState:()=>inactive,subscribe,refresh:noop,cancel:noop} as never}
      offlineManual={{} as never} /></FontReadyContext.Provider>
  </MobileThemeContext.Provider>;
}
afterEach(cleanup);

it.each(['light','dark'] as const)('T149b fits the correct tenant image in every main header (%s)', theme => {
  const rendered = render(view(theme,{status:'authenticated',session:identity}));
  function checkHeader() {
    const image = screen.getByRole('img',{name:brand.organizationName});
    expect(image.getAttribute('src')).toBe(`data:image/png;base64,${sampleBrand[theme].logo}`);
    const logo = image.parentElement!;
    expect(getComputedStyle(logo.firstElementChild!).backgroundSize).toBe('contain');
    expect(parseFloat(getComputedStyle(logo).width)).toBeLessThan(320 - 44);
    expect(getComputedStyle(logo.parentElement!).flexWrap).toBe('wrap');
    expect(screen.getByText('von Taptura')).toBeDefined();
  }
  checkHeader();
  for (const name of ['Meine Zeiten','Kunden','Karten']) {
    fireEvent.click(screen.getByRole('tab',{name}));
    checkHeader();
  }
  fireEvent.click(screen.getByRole('button',{name:/^Übertragung:/}));
  checkHeader();
  rendered.rerender(view(theme,{status:'context_unavailable'}));
  checkHeader();
  for (const state of [{status:'signed_out'},{status:'enrollment_only',notice:null}] as const) {
    rendered.rerender(view(theme,state));
    expect(screen.queryByRole('img',{name:brand.organizationName})).toBeNull();
    expect(screen.queryByText('von Taptura')).toBeNull();
  }
});
