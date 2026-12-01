import type { ProductScanState } from '../scan/contracts';
import { AppText as Text, Card } from '../design/primitives';

export function RestoreReviewNotice({ reviews, additional = 0 }: { readonly additional?: number | undefined; readonly reviews: ProductScanState['restoreReviews'] }) {
  if (!reviews?.length) return null;
  return <Card>
    {reviews.map(row => <Text key={row.workEventId}>
      {new Date(row.occurredAt).toLocaleString('de-DE',{timeZone:'Europe/Berlin'})} · Wird nach Wiederherstellung geprüft
    </Text>)}
    {additional > 0 && <Text>
      {additional === 1 ? 'Die Serverauskunft zählt 1 weiteren offenen Fall ohne Einzeldaten mit.'
        : `Die Serverauskunft zählt ${additional} weitere offene Fälle ohne Einzeldaten mit.`}
    </Text>}
    <Text>Solange die Prüfung offen ist, werden auch neue Erfassungen geprüft und die Knöpfe auf dem Sperrbildschirm ausgeblendet.</Text>
  </Card>;
}
