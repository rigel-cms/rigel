<script lang="ts">
  import { t } from "../i18n";
  import { tick, untrack } from "svelte";
  import { fetchPreview } from "./preview-frame";
  import { mediaPreviews } from "./media-backend";
  import { subscribeMediaLabels } from "./embed-preview";

  let { url, title, frame = $bindable(), reloadToken = 0, onload, onloading, onerror, onkeydown }: {
    url: string;
    title: string;
    frame?: HTMLIFrameElement;
    reloadToken?: number;
    onload: () => void;
    onloading: () => void;
    onerror: (message: string) => void;
    onkeydown?: (event: KeyboardEvent) => void;
  } = $props();
  let source = $state<{ src?: string; srcdoc?: string; ready: (event: Event) => void; fail: () => void } | null>(null);
  let phase = $state<"pending" | "slow" | "ready" | "error">("pending");
  const revealed = $derived(phase === "ready");

  $effect(() => {
    const target = new URL(url, location.href);
    void reloadToken;

    const controller = new AbortController();
    const { signal } = controller;
    let stopMediaLabels: (() => void) | undefined;
    let stopMediaPreviews: (() => void) | undefined;
    source = null;
    phase = "pending";
    untrack(onloading);
    function fail(message = $t("richtext.preparedPageLoadError")) {
      if (signal.aborted) return;
      controller.abort();
      clearTimeout(timeout);
      phase = "error";
      onerror(message);
    }
    const timeout = setTimeout(() => fail($t("richtext.previewTimeout")), 20000);
    function wait(ms: number) {
      return new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
        const timer = setTimeout(finish, ms);
        signal.addEventListener("abort", finish, { once: true });
      });
    }
    wait(150).then(() => { if (!signal.aborted && phase === "pending") phase = "slow"; });
    async function ready(event: Event) {
      const iframe = event.currentTarget as HTMLIFrameElement;
      const doc = iframe.contentDocument;
      if (signal.aborted) return;
      if (!doc || (target.origin === location.origin && new URL(doc.URL).pathname.replace(/\/$/, "") !== target.pathname.replace(/\/$/, ""))) {
        fail();
        return;
      }
      try {
        if (doc.fonts) await Promise.race([doc.fonts.ready.catch(() => {}), wait(200)]);
        if (signal.aborted || iframe !== frame) return;
        if (onkeydown) doc.addEventListener("keydown", onkeydown, { capture: true, signal });
        onload();
        await tick();
        if (signal.aborted || iframe !== frame) return;
        stopMediaLabels?.();
        stopMediaLabels = subscribeMediaLabels(doc.body);
        stopMediaPreviews?.();
        stopMediaPreviews = mediaPreviews(doc.body).destroy;
        clearTimeout(timeout);
        phase = "ready";
      } catch (cause) {
        fail(cause instanceof Error ? cause.message : $t("richtext.previewUnavailable"));
      }
    }
    const handlers = { ready, fail: () => fail() };
    if (target.origin === location.origin) source = { src: target.href, ...handlers };
    else fetchPreview(target, signal).then(srcdoc => {
      if (!signal.aborted) source = { srcdoc, ...handlers };
    }).catch(cause => {
      fail(cause instanceof Error ? cause.message : $t("richtext.previewUnavailable"));
    });
    return () => { stopMediaPreviews?.(); stopMediaLabels?.(); controller.abort(); clearTimeout(timeout); };
  });
</script>

<div class="preview-frame" aria-busy={phase === "pending" || phase === "slow"}>
  {#if source}
    {#key source}
      <iframe bind:this={frame} {title} sandbox="allow-same-origin" referrerpolicy="no-referrer" src={source.src} srcdoc={source.srcdoc} onload={source.ready} onerror={source.fail} class:revealed inert={!revealed} aria-hidden={!revealed}></iframe>
    {/key}
  {/if}
  {#if phase === "slow"}
    <div class="preview-loading" role="status"><span class="preview-spinner" aria-hidden="true"></span>{$t("richtext.loadingPreview")}</div>
  {/if}
</div>
