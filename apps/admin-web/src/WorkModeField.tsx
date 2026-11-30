import {isWorkMode, type WorkMode} from '@taptime/core';

export function workModeLabel(value: WorkMode | null): string {
  return value === 'online' ? 'Online' : value === 'onsite' ? 'Vor Ort' : 'Nicht angegeben';
}

export function WorkModeField({value, onChange, required = false, disabled = false}: {
  value: WorkMode | ''; onChange: (value: WorkMode | '') => void; required?: boolean; disabled?: boolean;
}) {
  return <label>Online / vor Ort
    <select value={value} required={required} disabled={disabled}
      onChange={event => onChange(isWorkMode(event.target.value) ? event.target.value : '')}>
      <option value="">{required ? 'Bitte wählen' : 'Bisherige Angabe beibehalten'}</option>
      <option value="onsite">Vor Ort</option>
      <option value="online">Online</option>
    </select>
  </label>;
}
