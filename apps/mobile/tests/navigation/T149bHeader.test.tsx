// @vitest-environment jsdom
import { TapMomentPresenter } from '../../src/screens/tapMoment';
import { EMPTY_OWN_TIME_DISPLAY } from '../../src/work/ProvisionalOwnTime';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { brandLogoAspectRatio } from '@taptime/core';
import type { ProductScanState } from '../../src/scan/contracts';
import type { MobileSessionState } from '../../src/auth/contracts';
import { mobileThemes } from '../../src/design/tokens';
import { MobileThemeContext } from '../../src/design/useMobileTheme';
import { brandOwner, brandResponse, grayscalePng, sampleBrand } from '../support/brandingFixture';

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
function view(theme: 'dark'|'light', state: MobileSessionState, scanState: ProductScanState = ready, branding: typeof brand | null = brand, presenter?: TapMomentPresenter) {
  return <MobileThemeContext.Provider value={{theme,preference:theme,tokens:mobileThemes[theme],setPreference(){}}}>
    <FontReadyContext.Provider value><AppNavigator branding={{getState:()=>branding,subscribe}}
      session={{getState:()=>state,subscribe} as never}
      scan={{presentation:presenter?.view,getState:()=>scanState,subscribe,scan:noop,cancel:noop,retry:noop}}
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
  rendered.rerender(view(theme,{status:'signed_out'}));
  expect(screen.queryByRole('img',{name:brand.organizationName})).toBeNull();
  expect(screen.queryByText('von Taptura')).toBeNull();
});

for (const theme of ['light','dark'] as const) {
  it.each([true,false])(`T149b keeps confirmed and pending status colors in the ${theme} navigator (branded: %s)`, branded => {
    const branding = branded ? brand : null;
    const session = {status:'authenticated' as const,session:identity};
    const confirmed: ProductScanState = {status:'server_decision',queueCount:0,outcome:{status:'time_entry_started'}};
    const palette = mobileThemes[theme].color;
    function cssColor(hex: string) {
      const probe = document.createElement('span');
      probe.style.color = hex;
      return probe.style.color;
    }
    const presenter = new TapMomentPresenter();
    presenter.appended('one','Ziel');
    presenter.decide('one','time_entry_started');
    const rendered = render(view(theme,session,confirmed,branding,presenter));
    const transmission = screen.getByRole('button',{name:'Übertragung: alles bestätigt'});
    expect.soft(getComputedStyle(transmission.firstElementChild!).backgroundColor,'confirmed dot').toBe(cssColor(palette.success));
    expect.soft(getComputedStyle(screen.getByText('Zeit läuft')).color,'confirmed scan').toBe(cssColor(palette.success));
    const scanGlyph = screen.getByTestId('scan-ring').querySelector('svg')!;
    expect(scanGlyph.getAttribute('color')).toBe(mobileThemes.dark.color.scanOnResult);
    expect(getComputedStyle(scanGlyph.parentElement!).backgroundColor).toBe(
      cssColor(mobileThemes.dark.color.success),
    );
    fireEvent.click(transmission);
    expect.soft(getComputedStyle(screen.getByText('Alles bestätigt')).color,'synchronization status').toBe(cssColor(palette.success));

    const pending = new TapMomentPresenter();
    pending.queue(1);
    pending.appended('two','Ziel');
    pending.projected('two',EMPTY_OWN_TIME_DISPLAY,true);
    rendered.rerender(view(theme,session,{status:'saved_locally',queueCount:1},branding,pending));
    expect(getComputedStyle(screen.getByText('Erfassungen warten')).color).toBe(cssColor(palette.textMuted));
    fireEvent.click(screen.getByRole('tab',{name:'Erfassen'}));
    expect(getComputedStyle(screen.getByText('Erfasst')).color).toBe(cssColor(palette.success));
  });
}

it.each([
  [64, 64, 32], [90, 60, 48], [192, 64, 96], [760, 40, 96],
])('T158 sizes the header for a %i × %i PNG', (width, height, expectedWidth) => {
  const logo = grayscalePng(width, height);
  const branding = {...brand, branding:{...sampleBrand, light:{...sampleBrand.light, logo}}};
  render(view('light', {status:'authenticated', session:identity}, ready, branding));
  const frame = screen.getByRole('img', {name:brand.organizationName}).parentElement!;
  expect(getComputedStyle(frame).height).toBe('32px');
  expect(getComputedStyle(frame).width).toBe(`${expectedWidth}px`);
});

it.each(['!', 'AAAA', grayscalePng(0, 32), grayscalePng(32, 0)])('T158 keeps the default frame for an unreadable cached logo (%#)', logo => {
  expect(brandLogoAspectRatio(logo)).toBeNull();
  const branding = {...brand, branding:{...sampleBrand, dark:{...sampleBrand.dark, logo}}};
  render(view('dark', {status:'authenticated', session:identity}, ready, branding));
  const frame = screen.getByRole('img', {name:brand.organizationName}).parentElement!;
  expect(getComputedStyle(frame).width).toBe('96px');
});
