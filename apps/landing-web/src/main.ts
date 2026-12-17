import { initExample } from './example';
import { initPricing } from './pricing';

function initMenu(menu: HTMLDetailsElement) {
  const toggle = menu.querySelector('summary')!;
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      toggle.focus();
    }
  });
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element) || !menu.open) return;
    if (!menu.contains(event.target) || event.target.closest('a')) menu.open = false;
  });
  document.addEventListener('focusin', event => {
    if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
  });
}

function initFeatures(nav: HTMLElement) {
  const links = [...nav.querySelectorAll('a')];
  const panels = links.map(link => document.getElementById(link.hash.slice(1))!);
  if (!links.length || panels.some(panel => !panel)) return;

  function select(index: number) {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
  }

  const tabs = links.map((link, index) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = 'tab-' + panels[index].id;
    tab.textContent = link.textContent;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panels[index].id);
    tab.addEventListener('click', () => select(index));
    tab.addEventListener('keydown', event => {
      const next = new Map([
        ['ArrowLeft', index - 1], ['ArrowUp', index - 1], ['ArrowRight', index + 1],
        ['ArrowDown', index + 1], ['Home', 0], ['End', tabs.length - 1],
      ]).get(event.key);
      if (next === undefined) return;
      event.preventDefault();
      const target = (next + tabs.length) % tabs.length;
      select(target);
      tabs[target].focus();
    });
    return tab;
  });
  nav.setAttribute('role', 'tablist');
  nav.replaceChildren(...tabs);
  panels.forEach((panel, i) => {
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tabs[i].id);
    panel.tabIndex = 0;
  });
  select(Math.max(0, links.findIndex(link => link.hash === location.hash)));
}

function initColors(section: HTMLElement) {
  const preview = section.querySelector<HTMLElement>('.custom')!;
  const selection = section.querySelector<HTMLElement>('.selection span')!;
  const options = section.querySelectorAll<HTMLLIElement>('.palette li');
  const buttons = Array.from(options, option => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(preview.classList.contains(option.className)));
    button.setAttribute('aria-label', option.textContent.trim());
    button.addEventListener('click', () => {
      preview.className = 'custom ' + option.className;
      selection.textContent = button.getAttribute('aria-label');
      buttons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    });
    option.replaceChildren(button);
    return button;
  });
}

initMenu(document.querySelector<HTMLDetailsElement>('.menu')!);
initFeatures(document.querySelector<HTMLElement>('.feature-links')!);
initColors(document.querySelector<HTMLElement>('#marke')!);
initPricing(document.querySelector<HTMLElement>('.rates')!);
initExample(document.querySelector<HTMLElement>('.example')!);
