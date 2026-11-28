export function revealPane(pane: HTMLElement) {
  if (!pane.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const animation = pane.animate([{ opacity: 0.72 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
  return () => animation.cancel();
}

export function revealRows(list: HTMLElement) {
  if (!list.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rows = list.querySelectorAll(':scope > :nth-child(-n+8)');
  const animations = Array.from(rows, (row, index) => row.animate(
    [{ opacity: 0.3, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }],
    { duration: 180, delay: index * 22, easing: 'ease-out', fill: 'backwards' },
  ));
  return () => animations.forEach(animation => animation.cancel());
}