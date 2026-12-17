import { useEffect, useEffectEvent, useRef } from 'react';
import { clockDigits, clockSize, editClock, isClockComplete, turnClock, wheelDigits, type ClockPart } from '@taptime/core';

type Props = {
  label: 'Von' | 'Bis';
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  error?: string;
};

function Wheel({ part, digits, disabled, turn }: {
  part: ClockPart;
  digits: string;
  disabled?: boolean;
  turn: (steps: number) => void;
}) {
  const wheel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; steps: number; moved: boolean } | null>(null);
  const step = useEffectEvent(turn);
  // React's passive wheel listener cannot stop the sheet from scrolling at the same time.
  useEffect(() => {
    const element = wheel.current!;
    if (disabled) return;
    function rotate(event: WheelEvent) {
      if (event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      step(Math.sign(event.deltaY));
    }
    element.addEventListener('wheel', rotate, { passive: false });
    return () => element.removeEventListener('wheel', rotate);
  }, [disabled]);

  return <div ref={wheel} className={`clock-wheel ${part}`} aria-hidden="true"
    onPointerDown={event => {
      if (disabled || event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { y: event.clientY, steps: 0, moved: false };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (disabled || !start || !event.isPrimary) return;
      const steps = Math.round((start.y - event.clientY) / (event.currentTarget.clientHeight / 3));
      if (steps !== start.steps) {
        turn(steps - start.steps);
        start.steps = steps;
        start.moved = true;
      }
    }}
    onPointerUp={event => {
      if (disabled || !drag.current || !event.isPrimary) return;
      if (!drag.current.moved) {
        const { top, height } = event.currentTarget.getBoundingClientRect();
        turn(Math.floor((event.clientY - top) / (height / 3)) - 1);
      }
      drag.current = null;
    }}
    onLostPointerCapture={() => { drag.current = null; }}>
    {[-1, 0, 1].map(offset => <span key={offset}>
      {offset === 0 && !digits ? '--' : wheelDigits(part, Number(digits) + offset)}
    </span>)}
  </div>;
}

export function ClockInput({ label, value, onChange, disabled, error }: Props) {
  const hour = useRef<HTMLInputElement>(null);
  const minute = useRef<HTMLInputElement>(null);
  function segment(part: ClockPart) {
    const digits = clockDigits(value, part);
    const unit = part === 'hour' ? 'Stunden' : 'Minuten';
    const spoken = part === 'hour' ? 'Uhr' : digits === '01' ? 'Minute' : 'Minuten';
    const turn = (steps: number) => {
      if (!disabled) onChange(turnClock(value, part, steps));
    };
    function change(text: string) {
      if (disabled) return;
      const next = editClock(value, part, text);
      onChange(next.value);
      if (next.focus !== part) (next.focus === 'hour' ? hour : minute).current?.focus();
    }
    return <>
      <input ref={part === 'hour' ? hour : minute} className={part} role="spinbutton"
        aria-label={`${label}, ${unit}`} aria-valuemin={0} aria-valuemax={clockSize[part] - 1}
        aria-valuenow={Number(digits)} aria-valuetext={digits ? `${Number(digits)} ${spoken}` : 'Keine Angabe'}
        required inputMode="numeric" autoComplete="off" pattern="[0-9]{2}" placeholder="--"
        value={digits} disabled={disabled}
        data-field-error={part === 'hour' && isClockComplete(value) ? error : undefined}
        onFocus={event => event.currentTarget.select()}
        onClick={event => { if (digits.length === 2) event.currentTarget.select(); }}
        onChange={event => change(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            turn(event.key === 'ArrowUp' ? 1 : -1);
          } else if (event.key === 'Backspace' && !digits) {
            event.preventDefault();
            change('');
          }
        }}/>
      <Wheel part={part} digits={digits} disabled={disabled} turn={turn}/>
    </>;
  }
  return <div className="clock-input">
    <span className="clock-label">{label}</span>
    {segment('hour')}
    <span className="clock-separator" aria-hidden="true">:</span>
    {segment('minute')}
  </div>;
}
