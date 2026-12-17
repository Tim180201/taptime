type State = 'ready' | 'running' | 'ended';

export function initExample(example: HTMLElement) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const graphic = example.querySelector<HTMLElement>('.nfc-card')!;
  const card = document.createElement('button');
  card.type = 'button';
  card.className = graphic.className;
  card.setAttribute('aria-label', 'Karte antippen: Kunde Müller, Eingang Hauptstraße');
  const control = example.querySelector<HTMLButtonElement>('.playback')!;
  const [pause, replay] = control.querySelectorAll('span');
  const hint = example.querySelector<HTMLElement>('.hint')!;
  const [start, end] = example.querySelectorAll<HTMLLIElement>('.results li');
  const readings = example.querySelectorAll<HTMLElement>('.reading');
  const chip = example.querySelector<HTMLElement>('.screen .status')!;
  const period = example.querySelector<HTMLElement>('.entry .mono')!;
  const duration = example.querySelector<HTMLElement>('.entry .status')!;
  const finalPeriod = period.textContent;
  const finalDuration = duration.textContent;
  let state: State = 'ready';
  let timer: number | undefined;
  let animation: Animation | undefined;

  function show(next: State) {
    state = next;
    const reading = example.querySelector<HTMLElement>(`[data-state="${state}"]`)!;
    for (const item of readings) item.hidden = item !== reading;
    chip.textContent = reading.dataset.chip!;
    period.textContent = reading.dataset.period ?? finalPeriod;
    duration.textContent = reading.dataset.duration ?? finalDuration;
    duration.classList.toggle('running', state === 'running');
    hint.hidden = state !== 'ready';
    start.hidden = state !== 'running';
    end.hidden = state !== 'ended';
    if (state !== 'ready' && !motion.matches) {
      animation = card.animate(
        [{ transform: 'none' }, { transform: 'translateX(7%) rotate(-2deg)' }, { transform: 'none' }],
        { duration: 360, easing: 'ease-in-out' },
      );
    }
  }

  function stop() {
    window.clearTimeout(timer);
    timer = undefined;
    animation?.cancel();
    pause.hidden = true;
    replay.hidden = false;
  }

  function play() {
    stop();
    show('ready');
    pause.hidden = false;
    replay.hidden = true;
    timer = window.setTimeout(() => {
      show('running');
      timer = window.setTimeout(() => {
        stop();
        show('ended');
      }, 4500);
    }, 2000);
  }

  card.addEventListener('click', event => {
    // A double click during recognition is a single gesture.
    if (event.detail > 1) return;
    stop();
    show(state === 'running' ? 'ended' : 'running');
  });
  control.addEventListener('click', () => timer === undefined ? play() : stop());
  motion.addEventListener('change', () => { if (motion.matches) stop(); });
  card.append(...graphic.childNodes);
  graphic.replaceWith(card);
  control.hidden = false;
  if (motion.matches) {
    stop();
    show('ready');
  } else play();
}
