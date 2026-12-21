import type { TenantReadSessionCoordinator } from '@taptime/backend-read-model';
import type {
  ResolvedScanContext,
  ScanContextResolution,
  ScanContextResolutionCommand,
  ScanContextResolver,
} from './types.js';
import { readSunUid } from '@taptime/backend-schema';
import { CustomerId, createCanonicalNfcUidPayload, isBreakNfcAssignment } from '@taptime/core';

/**
 * Resolves the narrow C2 scan projection entirely inside B5's expiring, read-only tenant session.
 * Missing, inactive, or tenant-inaccessible rows deliberately collapse to one not-resolved result.
 */
export class B5ScanContextResolver implements ScanContextResolver {
  constructor(private readonly coordinator: TenantReadSessionCoordinator) {}

  async resolve(command: ScanContextResolutionCommand): Promise<ScanContextResolution> {
    const result = await this.coordinator.run(
      {
        accessToken: command.accessToken,
        requestedOrganizationId: command.requestedOrganizationId,
      },
      async (repositories): Promise<ResolvedScanContext | null | 'sun_version_unknown' | 'sun_not_configured'> => {
        let payload;
        if ('sunProof' in command) {
          const card = readSunUid(command.sunProof);
          if (card.status === 'not_resolved') return null;
          if (card.status !== 'read') return card.status;
          payload = createCanonicalNfcUidPayload(card.uid);
        } else payload = command.payload;
        const tag = await repositories.nfcTag.findByPayload(payload);
        if (tag === null || tag.payload !== payload) {
          return null;
        }

        const assignment = await repositories.nfcAssignment.findActiveByTagId(tag.id);
        if (
          assignment === null
          || !assignment.active
          || assignment.nfcTagId !== tag.id
        ) {
          return null;
        }

        if (isBreakNfcAssignment(assignment)) {
          return Object.freeze({
            assignmentId: assignment.id,
            nfcTagId: tag.id,
            subject: Object.freeze({ type: 'break' as const }),
          });
        }

        const customer = await repositories.customer.findById(assignment.target.targetId);
        if (customer === null || !customer.active) {
          return null;
        }

        return Object.freeze({
          assignmentId: assignment.id,
          nfcTagId: tag.id,
          subject: Object.freeze({
            type: 'work' as const,
            // Same opaque reference as the lease, including on the installed v1 route.
            target: Object.freeze(customer.targetNotAssigned
              ? { targetType: 'customer' as const, targetId: CustomerId(assignment.id) }
              : { ...assignment.target }),
          }),
        });
      },
    );

    if (result.status === 'rejected') {
      return { status: 'rejected' };
    }
    if (typeof result.value === 'string') return { status: result.value };
    if (result.value === null) {
      return { status: 'not_resolved' };
    }
    return { status: 'resolved', context: result.value };
  }
}
