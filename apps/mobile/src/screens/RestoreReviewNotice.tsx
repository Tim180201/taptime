import type { ProductScanState } from '../scan/contracts';
import { AppText as Text, Card } from '../design/primitives';

export function RestoreReviewNotice({ reviews }: { readonly reviews: ProductScanState['restoreReviews'] }) {
  if (!reviews?.length) return null;
  return <Card>
    {reviews.map(row => <Text key={row.workEventId}>
      {new Date(row.occurredAt).toLocaleString('de-DE',{timeZone:'Europe/Berlin'})} · Wird nach Wiederherstellung geprüft
    </Text>)}
    <Text>Solange die Prüfung offen ist, werden auch neue Erfassungen geprüft und die Knöpfe auf dem Sperrbildschirm ausgeblendet.</Text>
  </Card>;
}
