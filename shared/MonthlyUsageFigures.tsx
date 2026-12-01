import type { MonthlyUsage } from '@taptime/core';

const decimal = new Intl.NumberFormat('de-DE',{minimumFractionDigits:1, maximumFractionDigits:1});

export function MonthlyUsageFigures({ usage }: { readonly usage: MonthlyUsage }) {
  return <span className="monthly-usage">
    <strong>Personen mit erfasster Zeit</strong>
    {usage.months.map(({month,people}) => <span key={month}>{month}: {people}</span>)}
    {usage.average !== null && <span>Dreimonatsdurchschnitt: {decimal.format(usage.average)}</span>}
  </span>;
}
