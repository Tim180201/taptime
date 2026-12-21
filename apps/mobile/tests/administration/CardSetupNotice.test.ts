import { beforeEach, expect, it, vi } from 'vitest';

const { alert, read, write } = vi.hoisted(() => ({ alert: vi.fn(), read: vi.fn(), write: vi.fn() }));
vi.mock('react-native', () => ({ Alert: {alert} }));
vi.mock('expo-secure-store', () => ({ getItemAsync: read, setItemAsync: write, WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6 }));
import { confirmCardOverwrite, confirmCardSetup } from '../../src/administration/CardSetupNotice';

beforeEach(() => {
  vi.resetAllMocks();
  const saved = new Map<string,string>();
  read.mockImplementation(async key => saved.get(key));
  write.mockImplementation(async (key, value) => saved.set(key, value));
  alert.mockImplementation((_title, _message, buttons) => buttons.at(-1).onPress());
});

it('shows the explanation on request and remembers confirmation per organization on this device', async () => {
  alert.mockImplementationOnce((_title, _message, buttons) => buttons.find((b: {text:string}) => b.text === 'Mehr erfahren').onPress());
  expect(await confirmCardSetup('first')).toBe(true);
  expect(alert.mock.calls[0]![1]).toBe('Richte Karten nur mit deinem eigenen Handy in der Taptura-App ein.');
  expect(alert.mock.calls[1]![1]).toMatch(/ab Werk bekannte Schlüssel.*Spezialgerät.*wenigen Zentimetern.*nur für diese Karte Stempel fälschen.*anderen Karten bleiben geschützt.*fertig eingerichtete Karten/);
  expect(write).toHaveBeenCalledExactlyOnceWith('taptura.card-setup.v1.first','1',{keychainAccessible:6});
  expect(await confirmCardSetup('first')).toBe(true);
  expect(alert).toHaveBeenCalledTimes(2);
  expect(await confirmCardSetup('second')).toBe(true);
  expect(alert).toHaveBeenCalledTimes(3);
});
it('does not remember cancellation and shows the notice again after a storage failure', async () => {
  alert.mockImplementationOnce((_title, _message, buttons) => buttons[0].onPress());
  expect(await confirmCardSetup('org')).toBe(false);
  expect(write).not.toHaveBeenCalled();
  read.mockRejectedValueOnce(new Error());
  write.mockRejectedValueOnce(new Error());
  expect(await confirmCardSetup('org')).toBe(true);
  expect(await confirmCardSetup('org')).toBe(true);
  expect(alert).toHaveBeenCalledTimes(3);
});

it('requires explicit consent for every overwrite and treats dismissal as cancellation',async()=>{
  alert.mockImplementationOnce((_title,_message,buttons)=>buttons[0].onPress())
    .mockImplementationOnce((_title,_message,_buttons,options)=>options.onDismiss());
  expect(await confirmCardOverwrite()).toBe(false);
  expect(await confirmCardOverwrite()).toBe(false);
  expect(await confirmCardOverwrite()).toBe(true);
  expect(alert.mock.calls[2][2][1]).toMatchObject({text:'Inhalt ersetzen',style:'destructive'});
  expect(write).not.toHaveBeenCalled();
});
