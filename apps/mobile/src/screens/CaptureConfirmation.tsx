import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { ScanRing } from '../design/ScanRing';
import { AppText as Text, TouchTarget } from '../design/primitives';
import { useMobileTokens } from '../design/useMobileTheme';
import { useReducedMotion } from '../design/useReducedMotion';
import type { ProductScanCapability } from '../scan/contracts';
import type { ScanScreenPresentation } from '../scan/presentOutcome';
import type { CaptureSnapshot } from './tapMoment';

export function useCardOpening(scan: ProductScanCapability) {
  return useSyncExternalStore(scan.cards?.subscribe ?? empty, scan.cards?.getState ?? unknown, unknown);
}

export function useCaptureSnapshot(scan: ProductScanCapability) {
  const view = scan.presentation;
  return useSyncExternalStore(view?.subscribe ?? empty, view?.getState ?? unknown, unknown);
}
const empty = () => () => {};
const unknown = () => null;

/** Shared by the scan surface and both manual forms. Speech and haptics belong to the runtime. */
export function CaptureConfirmation({snapshot, resting, size, scan, disabled, handsFree, measure, announceResting}: {
  snapshot: CaptureSnapshot | null;
  resting: ScanScreenPresentation;
  announceResting?: boolean;
  size: number;
  scan?: ProductScanCapability;
  disabled?: boolean;
  handsFree?: boolean;
  measure?: (height: number) => void;
}) {
  const tokens = useMobileTokens();
  const moment = snapshot?.moment;
  const copy = moment ?? resting;
  const color = copy.tone === 'success' ? tokens.color.success
    : copy.tone === 'neutral' ? tokens.color.text : copy.tone === 'error' ? tokens.color.error : tokens.color.notice;
  const ring = <ScanRing size={size} animate={!!scan && !moment && !snapshot?.recognized && !disabled}
    scanning={!!snapshot?.recognized} result={moment?.tone === 'success' ? 'confirmed' : null}
    pulse={moment}/>;
  const content = <>
    <Text style={[styles.title, {color}]}>{copy.title}</Text>
    <Text style={[styles.message, {color:tokens.color.textMuted}]} numberOfLines={copy.tone === 'success' ? 2 : undefined}>{copy.message}</Text>
  </>;
  return <>
    {scan && !handsFree ? <TouchTarget accessibilityRole="button" accessibilityLabel="Karte scannen"
      accessibilityState={{disabled}} disabled={disabled} onPress={() => scan.scan()} testID="scan-button">{ring}</TouchTarget> : ring}
    <View testID="scan-copy" accessibilityLiveRegion={announceResting && !moment ? 'polite' : undefined}
      style={[styles.copy,!scan && styles.manualCopy]} onLayout={event => measure?.(event.nativeEvent.layout.height)}>
      {snapshot ? <FadeIn change={moment ?? null}>{content}</FadeIn> : content}
    </View>
  </>;
}

function FadeIn({change,children}:{change:object|null;children:React.ReactNode}) {
  const reduced = useReducedMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  const previous = useRef(change);
  useLayoutEffect(() => {
    const changed = previous.current !== change;
    previous.current = change;
    if (reduced || !changed) { opacity.setValue(1); return; }
    opacity.setValue(0);
    const fade = Animated.timing(opacity, {toValue:1,duration:180,useNativeDriver:true});
    fade.start();
    return () => fade.stop();
  }, [opacity,change,reduced]);
  return <Animated.View style={[styles.text, {opacity}]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  manualCopy: {flex:1,minWidth:0},
  copy: {minHeight:76, alignSelf:'stretch',alignItems:'center',gap:8,flexShrink:1},
  text: {alignItems:'center',gap:8},
  title: {fontSize:22,lineHeight:28,fontWeight:'800',textAlign:'center'},
  message: {fontSize:13,lineHeight:20,textAlign:'center',maxWidth:320},
});
