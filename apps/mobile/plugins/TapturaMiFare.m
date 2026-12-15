// react-native-nfc-manager 3.17.2 only exposes raw MiFare commands.
// Extend its connected reader, so no second Core NFC session or rediscovery is needed.
#import <react-native-nfc-manager/NfcManager.h>

@interface NfcManager (TapturaMiFare)
@end

@implementation NfcManager (TapturaMiFare)

RCT_REMAP_METHOD(tapturaSupportsMiFareISO7816, tapturaSupportsMiFareISO7816:(RCTResponseSenderBlock)callback)
{
    id<NFCMiFareTag> tag = self.tagSession.connectedTag.asNFCMiFareTag;
    callback(@[@(tag.mifareFamily == NFCMiFareDESFire || tag.mifareFamily == NFCMiFarePlus)]);
}

RCT_REMAP_METHOD(tapturaMiFareISO7816, tapturaMiFareISO7816:(NSArray *)bytes callback:(RCTResponseSenderBlock)callback)
{
    id<NFCMiFareTag> tag = self.tagSession.connectedTag.asNFCMiFareTag;
    NFCISO7816APDU *apdu = [[NFCISO7816APDU alloc] initWithData:arrayToData(bytes)];
    if (!tag || !apdu) {
        callback(@[[NSNull null]]);
        return;
    }
    [tag sendMiFareISO7816Command:apdu completionHandler:^(NSData *response, uint8_t sw1, uint8_t sw2, NSError *error) {
        if (error) {
            callback(@[[NSNull null]]);
            return;
        }
        callback(@[[dataToArray(response) arrayByAddingObjectsFromArray:@[@(sw1), @(sw2)]]]);
    }];
}
@end
