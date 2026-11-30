import {
  encodeRestoreEvidenceV1, encodeRestoreEvidenceV2,
  type RestoreEvidenceCommandV1, type RestoreEvidenceCommandV2,
} from '@taptime/offline-sync-contract';
import { mobileSha256Hex } from './MobileLookupHmac';

export type RestoreCommand = RestoreEvidenceCommandV1 | RestoreEvidenceCommandV2;
export type StoredOfflineCommand = RestoreCommand['evidence'];

export function evidenceDigest(command: RestoreCommand, operationId = command.operationId): string {
  const bytes = command.contractVersion === 2
    ? encodeRestoreEvidenceV2({...command, operationId}) : encodeRestoreEvidenceV1({...command, operationId});
  return mobileSha256Hex(bytes);
}
