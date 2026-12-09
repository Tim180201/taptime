import { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { LEGAL_LINKS } from '../../../../shared/product';
import { AppText } from './primitives';
import { useMobileTokens } from './useMobileTheme';

export function LegalLinks() {
  const tokens = useMobileTokens();
  const [failed, setFailed] = useState(false);
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 }}>
    {LEGAL_LINKS.map(({ label, url }) =>
      <Pressable key={url} accessibilityRole="link" accessibilityLabel={label}
        style={{ minHeight: 44, justifyContent: 'center' }}
        onPress={() => {
          setFailed(false);
          void Linking.openURL(url).catch(() => setFailed(true));
        }}>
        <AppText style={{ color: tokens.color.accent, textDecorationLine: 'underline' }}>{label}</AppText>
      </Pressable>
    )}
    {failed ? <AppText accessibilityRole="alert">Der Link konnte nicht geöffnet werden. Versuche es erneut.</AppText> : null}
  </View>;
}
