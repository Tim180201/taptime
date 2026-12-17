import { fireEvent, screen } from '@testing-library/react';

export function fillClock(label: 'Von' | 'Bis', value: string) {
  const [hour, minute] = value.split(':');
  fireEvent.change(screen.getByLabelText(`${label}, Stunden`), { target: { value: hour } });
  fireEvent.change(screen.getByLabelText(`${label}, Minuten`), { target: { value: minute } });
}
