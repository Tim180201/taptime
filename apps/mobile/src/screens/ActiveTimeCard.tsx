import {useEffect,useState} from 'react';
import {useMobileTokens} from '../design/useMobileTheme';
import { WorkModeText } from './WorkModeField';
import {captureStatus,captureDuration,type SafeOwnTimeRecord} from '@taptime/mobile-work-contract';
import {StyleSheet,View} from 'react-native';
import {ActionButton,AppText as Text,Card} from '../design/primitives';

/** Both entry points use the same capability and its queue/acknowledgement sequence. */
export function ActiveTimeCard({record,disabled,onStop,onBreak,disabledReason,elapsed,compact=false}:{record:SafeOwnTimeRecord;disabled:boolean;onStop:()=>void;onBreak:()=>void;disabledReason?:string;elapsed?:string;compact?:boolean}) {
  const tokens = useMobileTokens();
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => setHint(false), 2500);
    return () => clearTimeout(timer);
  }, [hint]);
  const action = (perform: () => void) => disabled ? () => setHint(true) : perform;
  return <Card style={compact ? styles.compactCard : undefined}>
    {compact ? <View style={styles.summary}>
      <Text style={styles.status} numberOfLines={1}>{captureStatus(record)}</Text>
      {elapsed ? <Text style={styles.duration}>{elapsed}</Text> : record.calendar ? <Text style={styles.duration}>{captureDuration(record.calendar.workDurationSeconds)}</Text> : null}
    </View> : <>
      <Text style={{fontWeight:'800'}}>{captureStatus(record)}</Text>
      {record.calendar ? <Text>{captureDuration(record.calendar.workDurationSeconds)}</Text> : null}
    </>}
    <WorkModeText record={record}/>
    {compact ? <View style={styles.actions}>
      <ActionButton style={styles.action} title="Zeit beenden" tone="cta" disabled={disabled && !disabledReason} onPress={action(onStop)}/>
      <ActionButton style={styles.action} title={record.breakStartedAt?'Pause beenden':'Pause starten'} tone="secondary" disabled={disabled && !disabledReason} onPress={action(onBreak)}/>
    </View> : <>
      <ActionButton title="Zeit beenden" tone="cta" disabled={disabled && !disabledReason} onPress={action(onStop)}/>
      <ActionButton title={record.breakStartedAt?'Pause beenden':'Pause starten'} tone="secondary" disabled={disabled && !disabledReason} onPress={action(onBreak)}/>
    </>}
    {hint && disabled && disabledReason ? <Text accessibilityLiveRegion="polite"
      style={[styles.hint,{backgroundColor:tokens.color.surface}]}>{disabledReason}</Text> : null}
  </Card>;
}

const styles=StyleSheet.create({
  compactCard:{paddingVertical:5,gap:4},
  hint:{position:'absolute',top:1,left:1,right:1,borderRadius:10,paddingHorizontal:8,
    fontSize:13,lineHeight:18,textAlign:'center',zIndex:1},
  summary:{flexDirection:'row',alignItems:'center',gap:8},
  status:{flexGrow:1,flexShrink:1,flexBasis:200,fontWeight:'800'},
  duration:{fontSize:13,lineHeight:20},
  actions:{flexDirection:'row',flexWrap:'wrap',gap:8},
  action:{flexGrow:1,flexBasis:128},
});
