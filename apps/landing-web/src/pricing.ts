// The visible no-script price list is the only source of limits and prices.
export function initPricing(rates: HTMLElement) {
  const table = rates.querySelector('table')!;
  const tiers = Array.from(table.tBodies[0].rows, row => {
    const [label = '', price = ''] = Array.from(row.cells, cell => cell.textContent.trim());
    return { label, price, limit: Number(label.match(/^bis (\d+)$/)?.[1]) };
  });
  if (!tiers.length || tiers.some(({ limit, price }, index) =>
    !Number.isSafeInteger(limit) || limit <= (tiers[index - 1]?.limit ?? 0) || !/^\d+ €$/.test(price))) return;

  const [requestLabel, requestPrice] = table.tFoot!.rows[0].cells;
  const requestNote = rates.querySelector('.note')!.textContent;
  const template = rates.querySelector('template')!;
  const calculator = template.content;
  const slider = calculator.querySelector('input')!;
  const size = calculator.querySelector<HTMLElement>('.team-size')!;
  const packages = calculator.querySelector<HTMLElement>('.packages')!;
  const name = calculator.querySelector<HTMLElement>('.package-name')!;
  const amount = calculator.querySelector('strong')!;
  const note = calculator.querySelector<HTMLElement>('.price-note')!;
  calculator.querySelector('label')!.textContent = table.caption!.textContent;
  const max = tiers[tiers.length - 1].limit;
  slider.max = String(max + 1);
  slider.value = String(tiers[0].limit);

  function update() {
    const count = slider.valueAsNumber;
    const selected = tiers.find(tier => count <= tier.limit);
    size.textContent = selected ? String(count) : `${max}+`;
    slider.setAttribute('aria-valuetext', selected ? String(count) : requestLabel.textContent);
    name.textContent = !selected ? requestLabel.textContent : selected === tiers[0]
      ? '' : `Paket ${selected.label} aktive Zugänge`;
    amount.textContent = selected?.price ?? requestPrice.textContent;
    note.textContent = !selected ? requestNote : selected === tiers[0]
      ? 'für bis zu fünf aktive Zugänge' : 'pro Monat zzgl. 19 % USt.';
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(tiers[index] === selected)));
  }

  const buttons = tiers.map(tier => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${tier.label} · ${tier.price}`;
    button.addEventListener('click', () => {
      slider.value = String(tier.limit);
      update();
    });
    packages.append(button);
    return button;
  });
  slider.addEventListener('input', update);
  update();
  rates.replaceChildren(calculator);
}
