import { WorkModeText } from './WorkModeField';
import {SubviewBack} from '../navigation/SubviewBack';
import {TimeEditingContext,TimeRecordControls} from '../timeEditing/TimeEditingControls';
import { useContext, useState } from 'react';
import { invitationMessage } from '../employees/presentation';
import type { InvitationStatus } from '../employees/contracts';
import { LineIcon } from '../design/LineIcon';
import { View } from 'react-native';
import type { ManagedPerson, ManagedPersonTime } from '../employees/contracts';
import { roleName } from '../employees/presentation';
import { ActionButton, AppText as Text, Card, Screen } from '../design/primitives';
import { TimeCalendar } from './TimeCalendar';
import { formatClock } from './ownTimeCalendar';
export function PersonTimeScreen({person,value,onBack,onRefresh,busy=false,failed=false,onMonthChange,onResend}: {
  readonly onResend?: ()=>Promise<string>;
  readonly person: ManagedPerson; readonly value: ManagedPersonTime|null;
  readonly onBack: ()=>void; readonly onRefresh: ()=>Promise<void>; readonly busy?: boolean; readonly failed?: boolean; readonly onMonthChange?: (month: string)=>void;
}) {
  const [resending,setResending]=useState(false);
  const [resendNotice,setResendNotice]=useState<string|null>(null);
  const editing = useContext(TimeEditingContext);
  const personEditing = value?.canManageTime === false
    ? editing?.membershipId === person.membershipId ? {...editing,managementScope:null} : null
    : editing;
  return <TimeEditingContext.Provider value={personEditing}><Screen title={person.displayName}>
    <View style={{gap:16}}><SubviewBack label="Mitarbeiter" onBack={onBack} />
      <Card><View style={{flexDirection:'row',gap:8,alignItems:'center'}}><LineIcon name="person" /><Text accessibilityRole="header" style={{fontSize:22,lineHeight:28,fontWeight:'800',flex:1}}>{person.displayName}</Text></View>
        <Text>{roleName(person.role)}{person.location ? ` · ${person.location.name}` : ''}</Text>
        <Text>{value?.activeRecord ? `Aktiv seit ${formatClock(Date.parse(value.activeRecord.startedAt))} · ${value.activeRecord.targetDisplayName}`
          : value ? 'Gerade inaktiv' : 'Arbeitszeiten werden geladen …'}</Text>
        {value?.activeRecord ? <WorkModeText record={value.activeRecord}/> : null}
        {value?.activeRecord ? <TimeRecordControls directStop personName={person.displayName} record={value.activeRecord} targetMembershipId={person.membershipId} onSaved={onRefresh}/> : null}</Card>
      {!person.departedAt && onResend ? <ActionButton title="Einladung erneut senden" disabled={resending} onPress={async()=>{
        setResending(true);
        try { const status=await onResend(); setResendNotice(status==='succeeded'?'Die Einladung wurde per E-Mail versendet.':
          status==='invitation_already_accepted'?'Bereits angemeldet. Bitte „Passwort vergessen“ nutzen.':
          status==='invitation_rate_limited'?'Eine Einladung an diese Person kann höchstens alle zehn Minuten verschickt werden. Bitte versuche es später erneut.':
          invitationMessage(status as InvitationStatus) ?? 'Erneutes Senden ist derzeit nicht erreichbar.'); }
        catch { setResendNotice('Erneutes Senden ist derzeit nicht erreichbar.'); }
        finally { setResending(false); }
      }} /> : null}
      {resendNotice ? <Text accessibilityRole="alert">{resendNotice}</Text> : null}
      {failed ? <Text accessibilityRole="alert">Die Zeiten konnten nicht vollständig geladen werden. Bitte aktualisiere die Ansicht.</Text> : null}
    </View>
    {value ? <TimeCalendar targetMembershipId={person.membershipId} value={value} onRefresh={onRefresh} onMonthChange={onMonthChange} /> : <ActionButton title={busy ? 'Wird geladen …' : 'Erneut versuchen'} disabled={busy} onPress={onRefresh} />}
  </Screen></TimeEditingContext.Provider>;
}
