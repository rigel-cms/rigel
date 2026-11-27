export async function collectionEntrance() {
  const pane = document.getElementById('rigel-editor-pane');
  const blog = document.querySelector('aside [data-collection="blog"]');
  blog.focus();
  blog.click();
  await new Promise(requestAnimationFrame);
  const rows = [...pane.querySelectorAll('tbody tr')];
  return {
    pane: pane.getAnimations().length,
    delays: rows.map(row => row.getAnimations()[0]?.effect.getTiming().delay ?? null),
    focusKept: blog === document.activeElement,
  };
}