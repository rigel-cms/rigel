<script module lang="ts">
  import { createContext } from "svelte";
  const [getRevert, setRevert] = createContext<(path: string) => (() => void) | undefined>();
  export { setRevert };
</script>

<script lang="ts">
  import { tick } from "svelte";
  import { t } from "../i18n";
  import Icon from "./Icon.svelte";

  let { path, label }: { path: string; label: string } = $props();
  const lookup = getRevert();
  const revert = $derived(lookup(path));
</script>

{#if revert}
  {@const name = $t("fields.revertField", { label })}
  <button type="button" class="field-revert" aria-label={name} data-tooltip={name} onmousedown={event => event.preventDefault()} onclick={async event => {
    const field = event.currentTarget.parentElement;
    revert?.();
    await tick();
    field?.querySelector<HTMLElement>('input:not([readonly]), textarea, [contenteditable="true"], button:not(:disabled)')?.focus({ preventScroll: true });
  }}><Icon name="arrowUUpLeft" size={16} /></button>
{/if}