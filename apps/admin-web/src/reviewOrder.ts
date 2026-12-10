import type { SafeReviewItem } from './contracts';

export function requiresOrderedReview(source: SafeReviewItem['source']): boolean {
  return source === 'offline_v2' || source === 'server_legacy';
}

export function reviewsWithEarlierCase(items: readonly SafeReviewItem[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const blocked = new Set<string>();
  for (const item of items) {
    if (!requiresOrderedReview(item.source)) continue;
    const key = `${item.source}/${item.employeeMembershipId}`;
    if (seen.has(key)) blocked.add(item.reviewItemId);
    else seen.add(key);
  }
  return blocked;
}
