import { useLayoutEffect, useMemo, useRef } from 'react';
import { ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent, type TextInput } from 'react-native';
import { clockDigits, clockSize, editClock, isClockComplete, selectClockRow, turnClock, wheelDigits, type ClockPart } from '@taptime/core';
import { RequiredField, type useRequiredForm } from '../design/RequiredField';
import { AppText, TextField } from '../design/primitives';
import { useMobileTokens } from '../design/useMobileTheme';

type Props = {
  label: 'Beginn' | 'Ende';
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  form: ReturnType<typeof useRequiredForm>;
  error: string | null;
};

const row = 44;

function Wheel({ label, value, part, onChange, disabled }: Omit<Props, 'form' | 'error'> & { part: ClockPart }) {
  const { color, radius } = useMobileTokens();
  const scroll = useRef<ScrollView>(null);
  const size = clockSize[part];
  const digits = clockDigits(value, part);
  const position = (size + Number(digits)) * row;
  // Three copies allow crossing zero in either direction. Return to the middle copy at rest.
  const empty = !digits;
  // Android rounds text lines up and snap intervals down. Lay out each row independently
  // and snap to absolute offsets so fractional pixel densities cannot accumulate an error.
  const offsets = useMemo(() => Array.from({ length: 3 * size }, (_, i) => i * row), [size]);
  const rows = useMemo(() => offsets.map((offset, i) =>
    <View key={offset} style={{ height: row, justifyContent: 'center' }}>
      <AppText numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.5}
        style={{ textAlign: 'center', fontVariant: ['tabular-nums'], fontSize: 18, lineHeight: 24 }}>
        {empty && i === size ? '--' : wheelDigits(part, i)}
      </AppText>
    </View>), [offsets, part, size, empty]);
  const dragging = useRef<string | null>(null);
  function centre(y: number) {
    dragging.current = null;
    scroll.current?.scrollTo?.({ y, animated: false });
  }
  useLayoutEffect(() => {
    // Programmatic scrolling (typing or accessibility actions) must not feed back into the input.
    if (disabled || dragging.current !== digits) centre(position);
  }, [digits, position, disabled]);

  function rotate(event: NativeSyntheticEvent<NativeScrollEvent>, finished = false) {
    if (disabled || dragging.current === null) return;
    const index = Math.round(event.nativeEvent.contentOffset.y / row);
    const next = wheelDigits(part, index);
    if (dragging.current !== next) {
      dragging.current = next;
      onChange(selectClockRow(value, part, index));
    }
    if (finished) centre((size + Number(next)) * row);
  }

  const spoken = isClockComplete(value)
    ? `${Number(clockDigits(value, 'hour'))} Uhr ${Number(clockDigits(value, 'minute'))}`
    : 'Uhrzeit unvollständig';
  return <View style={{ flex: 1, opacity: disabled ? 0.56 : 1 }} accessible accessibilityRole="adjustable"
    accessibilityLabel={label}
    accessibilityValue={{ text: `${spoken}, ${part === 'hour' ? 'Stunden' : 'Minuten'}` }}
    accessibilityState={{ disabled }}
    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    onAccessibilityAction={({ nativeEvent: { actionName } }) => {
      if (disabled) return;
      if (actionName === 'increment' || actionName === 'decrement') {
        onChange(turnClock(value, part, actionName === 'increment' ? 1 : -1));
      }
    }}>
    <View pointerEvents="none" style={{ position: 'absolute', top: row, height: row, left: 0, right: 0,
      backgroundColor: color.surfaceRaised, borderRadius: radius.control }}/>
    <ScrollView ref={scroll} nestedScrollEnabled scrollEnabled={!disabled} showsVerticalScrollIndicator={false}
      snapToOffsets={offsets} decelerationRate="fast" bounces={false} scrollEventThrottle={16}
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ height: 3 * row, flexGrow: 0 }} contentContainerStyle={{ paddingVertical: row }}
      onContentSizeChange={() => centre(position)}
      onScrollBeginDrag={() => { if (!disabled) dragging.current = digits; }}
      onScroll={event => rotate(event)}
      onScrollEndDrag={event => {
        // iOS sends no momentum end when the finger stops on the destination row.
        const { targetContentOffset, contentOffset } = event.nativeEvent;
        rotate(event, targetContentOffset?.y === contentOffset.y);
      }}
      onMomentumScrollEnd={event => rotate(event, true)}>
      {rows}
    </ScrollView>
  </View>;
}

export function ClockInput({ label, value, onChange, disabled, form, error }: Props) {
  const hour = useRef<TextInput>(null);
  const minute = useRef<TextInput>(null);
  const hours = clockDigits(value, 'hour');
  const minutes = clockDigits(value, 'minute');
  const message = isClockComplete(value) ? error : `Bitte ${label} vollständig eingeben.`;
  function segment(part: ClockPart) {
    const digits = part === 'hour' ? hours : minutes;
    function change(text: string) {
      if (disabled) return;
      const next = editClock(value, part, text);
      onChange(next.value);
      if (next.focus !== part) (next.focus === 'hour' ? hour : minute).current?.focus();
    }
    return <TextField ref={part === 'hour' ? hour : minute}
      accessibilityLabel={`${label}, ${part === 'hour' ? 'Stunden' : 'Minuten'}`}
      accessibilityHint={form.submitted && message ? message : undefined}
      value={digits} placeholder="--" keyboardType="number-pad" selectTextOnFocus editable={!disabled}
      style={{ flex: 1, fontSize: 28, textAlign: 'center', fontWeight: '700', paddingHorizontal: 0, fontVariant: ['tabular-nums'] }}
      onChangeText={change}
      onKeyPress={event => { if (event.nativeEvent.key === 'Backspace' && !digits) change(''); }}/>
  }
  return <RequiredField form={form} error={message} focus={() =>
    (hours.length === 2 && minutes.length < 2 ? minute : hour).current?.focus()}>
    <AppText>{label === 'Beginn' ? 'Von' : 'Bis'}</AppText>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {segment('hour')}
      <AppText style={{ fontSize: 24 }}>:</AppText>
      {segment('minute')}
    </View>
    <View style={{ flexDirection: 'row', gap: 24 }}>
      <Wheel label={label} part="hour" value={value} onChange={onChange} disabled={disabled}/>
      <Wheel label={label} part="minute" value={value} onChange={onChange} disabled={disabled}/>
    </View>
  </RequiredField>;
}
