import {createContext, useContext} from 'react';
import type { WorkMode } from '@taptime/core';
import type { SafeOwnTimeRecord } from '@taptime/mobile-work-contract';
import { View } from 'react-native';
import { ActionButton, AppText } from '../design/primitives';

export const SessionWorkMode = createContext<boolean | undefined>(undefined);

const labels = {onsite: 'Vor Ort', online: 'Online'} as const;

export function WorkModeField({value, onChange, disabled}: {
  value: WorkMode | undefined;
  onChange: (mode: WorkMode) => void;
  disabled?: boolean;
}) {
  return <View style={{gap: 8}}>
    <AppText>Online / vor Ort</AppText>
    {(['onsite', 'online'] as const).map(mode => <ActionButton
      key={mode} title={labels[mode]} accessibilityLabel={labels[mode]}
      aria-selected={value === mode} accessibilityState={{selected: value === mode}}
      tone={value === mode ? 'primary' : 'secondary'} disabled={disabled}
      onPress={() => onChange(mode)}
    />)}
  </View>;
}

export function WorkModeText({record}: {
  record: SafeOwnTimeRecord & {provisionalWorkMode?: WorkMode | null};
}) {
  const enabled = useContext(SessionWorkMode);
  if (enabled === false) return null;
  const mode = record.details ? record.details.workMode : record.provisionalWorkMode;
  return mode === undefined ? null : <AppText>{mode === null ? 'Nicht angegeben' : labels[mode]}</AppText>;
}
