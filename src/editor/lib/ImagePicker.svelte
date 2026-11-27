<script lang="ts">
  import { createToast, updateToast, dismissToast } from "./toasts";
  import { processImage, imageSourceLimit, heicName } from "./process-image";
  import { safeMediaLabel } from "../../media-types";
  import { locale, t } from "../i18n";
  import { onMount, onDestroy, tick } from "svelte";
  import { revealRows } from "./navigation-motion";
  import Icon from "./Icon.svelte";
  import MediaUsage from "./MediaUsage.svelte";
  import { mediaDeletionSnapshot } from "./media-usage-data";
  import type { Manifest } from "../../manifest/types";
  import type { MediaUsageEntry } from "../../manifest/media-usage";
  import ActionDialog from "./ActionDialog.svelte";
  import Select from "./Select.svelte";
  import { getSettings, setSettings } from "./settings";
  import { DEFAULT_MAX_FILE_SIZE, MEDIA_CATEGORIES, mediaMetadata, mediaAccept, validUploadName, matchesMediaAccept, safeFileUrl } from "../../media-types";
  import config from "virtual:rigel-config";
  import { onMediaReset, mediaUploadGuard, refreshMediaPreviews, mediaBackend, listMedia, saveMediaMetadata, deleteMedia } from "./media-backend";
  import { parseEmbedUrl, embedWatchUrl, type EmbedProvider } from "./embeds";
  import type { EmbedData } from "../blocks/embed";
  import type { VideoData } from "../blocks/video";
  import { filterMedia, modifiedMonth, mediaSize, mediaIcon, assetFile, type MediaAsset } from "./media-library";
  import { searchImages, importStockImage, importImageUrl, uploadMedia, safeImageUrl, STOCK_PROVIDERS, type StockResult, type StockSource } from "./images";

  let { value = "", altText = "", triggerLabel, kind = "image", accept, video, onvideo, embed, onembed, onpick, inline = false, toolbar = false, hiddenTrigger = false, onopen, onclose, manifest, onusage }: {
    manifest?: Manifest;
    onusage?: (entry: MediaUsageEntry) => void;
    video?: VideoData;
    onvideo?: (video: VideoData) => void;
    embed?: EmbedData;
    onembed?: (embed: EmbedData) => void;
    kind?: "image" | "video" | "file";
    accept?: string;
    value?: string; onpick?: (url: string, alt: string, credit?: StockResult) => void;
    altText?: string; triggerLabel?: string;
    inline?: boolean; toolbar?: boolean; hiddenTrigger?: boolean; onopen?: () => void; onclose?: () => void;
  } = $props();
  const id = $props.id();
  const maxFileSize = config.maxFileSize ?? DEFAULT_MAX_FILE_SIZE;
  const demoMode = config.backend === "demo";
  let open = $state(false);
  let tab = $state<"library" | "upload" | "url" | EmbedProvider | StockSource>("library");
  const providerTab = $derived(tab === "youtube" || tab === "vimeo");
  const editing = $derived(!!embed || !!value);
  const stockKeys = $derived(open ? getSettings().apiKeys : null);
  const tabs = $derived((demoMode ? ["library"] : kind === "file" ? ["library", "upload"] : kind === "video" ? ["library", "upload", "url", "youtube", "vimeo"] : ["library", "upload", "url", "picsum", ...Object.keys(STOCK_PROVIDERS).filter(source => stockKeys?.[source as keyof typeof STOCK_PROVIDERS]?.trim())]) as (typeof tab)[]);
  let videoTitle = $state("");
  let privacy = $state(true);
  let muted = $state(false);
  let controls = $state(true);
  let query = $state("");
  let filter = $state("");
  let format = $state("");
  let month = $state("");
  let view = $state<"grid" | "list">(getSettings().userPref.mediaView);
  function setView(next: "grid" | "list") { view = next; setSettings({ userPref: { previewSplit: getSettings().userPref.previewSplit, mediaView: next } }); }
  let librarySelection = $state("");
  let results = $state<StockResult[]>([]);
  let assets = $state<MediaAsset[]>([]);
  const hasLibraryAssets = $derived(inline && assets.length > 0);
  let writable = $state(false);
  let folder = $state("");
  let dragDepth = $state(0);
  let uploadQueue = $state<{ name: string; file?: File; state: "queued" | "uploading" | "done" | "error"; error?: string }[]>([]);
  let queueRunning = false;
  let queueGeneration = 0;
  let queueGuard: (() => void) | undefined;
  let progressToast = 0;
  const queueToasts = new Set<number>();
  function queueNotice(kind: "success" | "error", message: string) { queueToasts.add(createToast({ kind, message })); }
  function queueProgress(finished = false) {
    const completed = uploadQueue.filter(item => item.state === "done").length;
    const failed = uploadQueue.filter(item => item.state === "error").length;
    const total = uploadQueue.length;
    updateToast(progressToast, { kind: finished ? "info" : "progress", message: finished ? $t("media.uploadSummary", { completed, failed, total }) : $t("media.uploadingBatch", { total }) + "\n" + $t("media.uploadCount", { completed: completed + failed, total }) });
  }
  function stopQueue() {
    queueGeneration++; queueGuard = undefined; uploadQueue = []; dragDepth = 0;
    for (const id of queueToasts) dismissToast(id);
    queueToasts.clear(); dismissToast(metadataToast);
  }
  async function enqueue(files: File[]) {
    if (!inline || !writable || demoMode || picking || savingMeta) return;
    if (!queueGuard) {
      try { queueGuard = mediaUploadGuard(); }
      catch (e) { error = e instanceof Error ? e.message : $t("media.uploadFailedGeneric"); return; }
    }
    const guard = queueGuard;
    if (!guard) return;
    if (!queueRunning && !uploadQueue.some(item => item.state === "queued")) {
      if (!files.length) return;
      uploadQueue = [];
      progressToast = createToast({ kind: "progress", message: $t("media.uploadingBatch", { total: files.length }) });
      queueToasts.add(progressToast);
    }
    uploadQueue.push(...files.map(file => ({ name: file.name, file, state: "queued" as const })));
    queueProgress();
    if (open) close();
    if (queueRunning) return;
    queueRunning = true;
    const generation = queueGeneration;
    const assertActive = () => {
      guard();
      if (generation !== queueGeneration || !writable) throw new Error($t("connection.reloadDraft"));
    };
    try {
      for (const item of uploadQueue) {
        if (generation !== queueGeneration) break;
        if (item.state !== "queued" || !item.file) continue;
        item.state = "uploading";
        try {
          assertActive();
          await uploadMedia(item.file, {}, assertActive);
          assertActive();
          item.state = "done";
          queueNotice("success", $t("media.fileUploaded", { name: item.name }));
        } catch (e) {
          if (generation !== queueGeneration) break;
          item.state = "error"; item.error = e instanceof Error ? e.message : $t("media.uploadFailedGeneric");
          queueNotice("error", `${item.name}: ${item.error}`);
        } finally { item.file = undefined; }
        if (generation === queueGeneration) queueProgress();
      }
      if (generation === queueGeneration) {
        assertActive();
        await library();
      }
    } catch (e) {
      if (generation === queueGeneration) {
        error = e instanceof Error ? e.message : $t("media.uploadFailedGeneric");
        queueNotice("error", error);
        for (const item of uploadQueue) if (item.state === "queued") { item.state = "error"; item.error = error; item.file = undefined; }
      }
    } finally {
      if (generation === queueGeneration) queueProgress(!uploadQueue.some(item => item.state === "queued"));
      queueRunning = false;
      if (uploadQueue.some(item => item.state === "queued")) void enqueue([]);
    }
  }
  function fileDrag(event: DragEvent) { return Array.from(event.dataTransfer?.types ?? []).includes("Files"); }
  function dragOver(event: DragEvent) {
    if (!fileDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = writable && !demoMode ? "copy" : "none";
  }
  function dropFiles(event: DragEvent) {
    if (!fileDrag(event)) return;
    event.preventDefault(); dragDepth = 0;
    void enqueue(Array.from(event.dataTransfer?.files ?? []));
  }
  let loading = $state(false);
  let picking = $state(false);
  let searched = $state(false);
  let requestId = 0;
  let error = $state("");
  let notice = $state("");
  let urlInput = $state("");
  let alt = $state("");
  let selected = $state<{url: string; stock?: StockResult; file?: File; asset?: MediaAsset} | null>(null);
  const selectedMetadata = $derived(mediaMetadata(selected?.file?.name ?? assetFile(selected?.asset?.url ?? "")));
  let metaName = $state("");
  let metaTitle = $state("");
  let metaDescription = $state("");
  let metaAlt = $state("");
  let confirmDelete = $state(false);
  let deleteUnverified = $state(false);
  let deleteTrigger = $state<HTMLButtonElement>();
  let savingMeta = $state(false);
  let metadataToast = 0;
  let trigger: HTMLButtonElement;
  let dialog: HTMLDialogElement;
  let cancel: HTMLButtonElement;
  let objectURL = "";
  const filtered = $derived(filterMedia(assets, filter, format, month));
  const months = $derived([...new Set(assets.map(a => modifiedMonth(a.modified)).filter(Boolean))].sort().reverse());
  function resetFilters() { filter = ""; format = ""; month = ""; }
  function selectAsset(asset: MediaAsset) {
    if (kind === "file" && (!safeFileUrl(asset.url) || !matchesMediaAccept(asset.url, accept))) { error = $t("media.chooseAcceptedFile", { accept: accept ?? mediaAccept() }); return; }
    librarySelection = asset.url; selected = {url: asset.url, asset};
    metaName = asset.name; metaTitle = asset.title ?? ""; metaDescription = asset.description ?? ""; metaAlt = asset.alt ?? "";
    alt = value ? altText : asset.alt ?? "";
    if (inline) { tab = "library"; open = true; }
  }
  async function saveMetadata() {
    if (demoMode || !selected?.asset || !writable || savingMeta) return;
    const url = selected.asset.url, request = requestId;
    savingMeta = true;
    dismissToast(metadataToast);
    metadataToast = createToast({ kind: "progress", message: $t("media.saving") });
    try {
      await saveMediaMetadata({ url, name: metaName.trim() || undefined, title: metaTitle.trim(), description: metaDescription.trim(), ...(selected.asset.type?.startsWith("image/") ? { alt: metaAlt } : {}) });
      await library();
      if (request !== requestId) { dismissToast(metadataToast); return; }
      selected = { url, asset: assets.find(a => a.url === url) };
      updateToast(metadataToast, { kind: "success", message: $t("media.metadataSaved") });
    } catch {
      if (request === requestId) updateToast(metadataToast, { kind: "error", message: $t("media.metadataSaveFailed") });
      else dismissToast(metadataToast);
    }
    finally { savingMeta = false; }
  }
  async function requestDelete() {
    if (!selected?.asset || !writable || picking || savingMeta) return;
    const asset = selected.asset, request = requestId, current = manifest;
    picking = true;
    deleteUnverified = false;
    try {
      if (manifest) {
        const usage = await mediaDeletionSnapshot(manifest, asset.url);
        if (request !== requestId || selected?.asset !== asset || manifest !== current) return;
        if (usage.blocked) { createToast({ kind: "error", message: $t("media.deleteInUse") }); return; }
        deleteUnverified = usage.unverified || usage.error;
      }
      confirmDelete = true;
    } finally { picking = false; }
  }
  async function deleteFile() {
    if (!selected?.asset || !writable || picking || savingMeta) return;
    const url = selected.asset.url, request = requestId;
    picking = true;
    try {
      await deleteMedia(url);
      if (request !== requestId) return;
      assets = assets.filter(asset => asset.url !== url);
      librarySelection = "";
      createToast({ kind: "success", message: $t("media.fileDeleted") });
      close();
    } finally { picking = false; }
  }
  const needsImport = $derived(!!selected?.file || (kind !== "video" && !!selected && ((inline && tab === "url") || !selected.url.startsWith("/")) && selected.stock?.source !== "unsplash"));
  const imageImport = $derived(needsImport && kind === "image" && (!selected?.file || mediaMetadata(selected.file.name)?.category === "Images"));
  const metadataImport = $derived(needsImport && (inline || imageImport));
  function selectStock(image: StockResult) {
    selected = { url: image.url, stock: image };
    metaTitle = (image.title ?? "").slice(0, 200); metaDescription = (image.description ?? "").slice(0, 1000);
    alt = (image.alt ?? altText).slice(0, 1000);
  }

  async function library(refresh = false) {
    const request = requestId, data = await listMedia(refresh);
    if (request !== requestId) return;
    assets = data.assets.filter((asset: MediaAsset) => inline || (kind === "file" ? safeFileUrl(asset.url) && matchesMediaAccept(asset.url, accept) : asset.type?.startsWith(kind === "video" ? "video/" : "image/")));
    writable = !demoMode && data.writable === true;
    folder = data.folder;
  }
  onMount(() => {
    if (inline) void run();
    return onMediaReset(() => { stopQueue(); close(); assets = []; writable = false; }, () => { if (inline) void run(); });
  });
  onDestroy(() => { stopQueue(); requestId++; releaseFile(); });
  $effect(() => {
    if (open && dialog) { dialog.showModal(); cancel?.focus(); }
  });
  function releaseFile() { if (objectURL) URL.revokeObjectURL(objectURL); objectURL = ""; }
  async function run(refresh = false) {
    if (picking) return;
    const request = ++requestId;
    error = "";
    if (providerTab) return;
    if (tab === "url") {
      if (!safeImageUrl(urlInput.trim())) { error = $t(kind === "video" ? "media.enterVideoUrl" : "media.enterImageUrl"); return; }
      const metadata = mediaMetadata(new URL(urlInput.trim(), location.origin).pathname);
      if (kind === "video" && metadata?.category !== "Video") { error = $t("media.chooseVideoUrl"); return; }
      if (kind === "image" && metadata && metadata.category !== "Images") { error = $t("media.chooseImageUrl"); return; }
      selected = { url: urlInput.trim() };
      return;
    }
    loading = true; results = []; searched = false;
    try {
      if (tab === "library" || tab === "upload") { await library(refresh); if (refresh) refreshMediaPreviews(); }
      else {
        const found = await searchImages(tab as StockSource, query);
        if (request === requestId) results = found;
      }
      if (request === requestId) searched = true;
    } catch (e) { if (request === requestId) error = e instanceof Error ? e.message : $t("media.searchFailed"); }
    finally { if (request === requestId) loading = false; }
  }
  async function confirm() {
    if (demoMode && (tab !== "library" || !selected?.asset)) { error = $t("shell.demoMediaReadOnly"); return; }
    if (providerTab) {
      const ref = parseEmbedUrl(urlInput);
      if (!ref || ref.provider !== tab) { error = $t("media.pasteVideoUrl", { provider: tab === "youtube" ? "YouTube" : "Vimeo" }); return; }
      onembed?.({ ...ref, title: videoTitle.trim() || undefined, privacy });
      close();
      return;
    }
    if (!selected || picking) return;
    const request = ++requestId;
    const choice = selected;
    if (kind === "file" && !matchesMediaAccept(choice.file?.name ?? choice.url, accept)) { error = $t("media.chooseAcceptedFile", { accept: accept ?? mediaAccept() }); return; }
    const metadata = metadataImport ? { title: metaTitle.trim(), description: metaDescription.trim(), ...(imageImport ? { alt: alt.trim() } : {}) } : null;
    picking = true; error = "";
    try {
      const url = choice.file ? await uploadMedia(choice.file, metadata ?? {}) : choice.stock ? await importStockImage(choice.stock, metadata ?? {}) : needsImport ? await importImageUrl(choice.url, metadata ?? {}) : choice.url;
      if (!safeImageUrl(url)) throw new Error($t("media.unsafeMediaUrl"));
      if (kind === "file" && (!safeFileUrl(url) || !matchesMediaAccept(url, accept))) throw new Error($t("media.chooseAcceptedFile", { accept: accept ?? mediaAccept() }));
      if (metadata && mediaBackend() !== "github") await saveMediaMetadata({ url, ...metadata }, "media.uploadedMetadataFailed");
      if (kind === "video" && mediaMetadata(new URL(url, location.origin).pathname)?.category !== "Video") throw new Error($t("media.chooseVideoUrl"));
      if (request === requestId) {
        if (inline) {
          await library(); resetFilters(); notice = $t("media.availableInLibrary");
        } else if (kind === "video") onvideo?.({ src: url, caption: alt.trim() || undefined, muted, controls });
        else onpick?.(url, alt, choice.stock);
        close();
      }
    } catch (e) { if (request === requestId) error = e instanceof Error ? e.message : $t(kind === "file" ? "media.uploadFailedGeneric" : "media.photoImportFailed"); }
    finally { if (request === requestId) picking = false; }
  }
  async function upload(file?: File) {
    if (demoMode) return;
    if (!file || picking) return;
    error = "";
    const limit = imageSourceLimit(file.name, getSettings().imageProcessing, maxFileSize);
    if (kind === "file" && !matchesMediaAccept(file.name, accept)) { error = $t("media.chooseAcceptedFile", { accept: accept ?? mediaAccept() }); return; }
    if (file.size > limit) { error = $t("local.mediaTooLarge", { limit: limit / 1024 / 1024 }); return; }
    if ((!validUploadName(file.name) && !(heicName(file.name) && safeMediaLabel(file.name))) || (!inline && kind !== "file" && (heicName(file.name) ? "Images" : mediaMetadata(file.name)?.category) !== (kind === "video" ? "Video" : "Images"))) {
      error = $t("local.unsupportedMedia"); return;
    }
    const request = ++requestId;
    picking = true;
    try { file = await processImage(file, getSettings().imageProcessing); }
    catch (e) { if (request === requestId) error = e instanceof Error ? e.message : $t("media.imageProcessingFailed"); return; }
    finally { if (request === requestId) picking = false; }
    if (request !== requestId) return;
    const type = mediaMetadata(file.name)!.type;
    releaseFile(); objectURL = URL.createObjectURL(new Blob([file], { type: type === "text/plain" ? "text/plain; charset=utf-8" : type }));
    metaTitle = file.name.replace(/\.[^.]+$/, "").slice(0, 200); metaDescription = ""; alt = altText;
    selected = { url: objectURL, file };
  }
  function close() {
    requestId++; confirmDelete = false; dialog?.close(); open = false; loading = false; picking = false; selected = null; error = "";
    releaseFile(); onclose?.(); trigger?.focus();
  }
  function changeTab(next: typeof tab) {
    if (demoMode) next = "library";
    alt = altText; metaTitle = ""; metaDescription = "";
    requestId++; releaseFile(); tab = next; results = []; selected = null; error = ""; searched = false; loading = false;
    if (next === "youtube" || next === "vimeo") {
      urlInput = embed?.provider === next ? embedWatchUrl(embed) : next === "youtube" ? "https://www.youtube.com/watch?v=dQw4w9WgXcQ" : "https://vimeo.com/861680818";
      videoTitle = embed?.provider === next ? embed.title ?? "" : next === "youtube" ? "Rick Astley - Never Gonna Give You Up (Rickroll)" : "The Rolling Stones - Angry";
      privacy = embed?.provider === next ? embed.privacy : true;
      return;
    }
    urlInput = value;
    if (tab !== "url") void run();
  }
  export function launch() { onopen?.(); open = true; urlInput = value; alt = altText; changeTab(inline ? "upload" : "library"); }
  export function launchVideo(source: "library" | EmbedProvider) { onopen?.(); open = true; muted = video?.muted === true; controls = video?.controls !== false; changeTab(source); }
</script>

<style>
  .media-library { position: relative; flex: 1; min-height: 12rem; padding: 1.5rem 1.75rem 4rem; outline: 2px solid transparent; outline-offset: -2px; }
  .media-library.media-dragging { outline-color: var(--accent); background: var(--accent-soft); }
  .media-drop-hint { position: absolute; right: 1.75rem; bottom: 1rem; left: 1.75rem; margin: 0; color: var(--text-muted); text-align: right; pointer-events: none; }
  @media (max-width: 600px) { .media-library { padding: 1rem 1rem 4rem; } .media-drop-hint { right: 1rem; left: 1rem; } }
</style>

{#if inline}
  <div class="media-library" class:media-dragging={dragDepth > 0 && writable && !demoMode} role="region" aria-label={$t("media.library")} ondragenter={event => { if (fileDrag(event)) { event.preventDefault(); dragDepth++; } }} ondragleave={event => { if (fileDrag(event)) dragDepth = Math.max(0, dragDepth - 1); }} ondragover={dragOver} ondrop={dropFiles}>
  <div class="titlebar"><h2>{$t("media.heading")}</h2><button bind:this={trigger} type="button" class="primary" disabled={demoMode || !writable} onclick={launch}>{$t("media.upload")}</button></div>
    {#if writable}<p class="media-drop-hint">{$t("media.dropFiles")}</p>{/if}
    {@render libraryBrowser()}
    {#if notice}<p role="status">{notice}</p>{/if}
    {#if error && !open}<p class="error" role="alert">{error}</p>{/if}
  </div>
{:else if toolbar}
  <button bind:this={trigger} data-image-trigger={kind === "image" ? "" : undefined} type="button" aria-label={triggerLabel ?? $t("media.insertImage")} data-tooltip={triggerLabel ?? $t("media.insertImage")} hidden={hiddenTrigger} onmousedown={event => event.preventDefault()} onclick={launch}><Icon name="image" size={18} /></button>
{:else}
  <div class="image-field">
    {#if kind === "file"}
      {#if value && safeFileUrl(value)}<a href={value} download>{assetFile(value)}</a>{:else}<span>{$t("media.noFile")}</span>{/if}
    {:else if value}<img src={value} alt="" class="preview" />{:else}<div class="preview empty">{$t("media.noImage")}</div>{/if}
    <button bind:this={trigger} type="button" class="outlined" onclick={launch}>{$t("media.choose")}</button>
    {#if value && onpick}<button type="button" class="outlined icon-only" aria-label={$t(kind === "file" ? "media.removeFile" : "media.removeImage")} data-tooltip={$t(kind === "file" ? "media.removeFile" : "media.removeImage")} onclick={() => onpick?.("", "")}><Icon name="x" size={14} /></button>{/if}
  </div>
{/if}

{#snippet libraryBrowser()}
  {#if demoMode}<p class="hint">{$t("shell.demoMediaReadOnly")}</p>{/if}
  <p class="hint">{$t(writable ? "media.repositoryWritable" : "media.repositorySnapshot", { folder: folder || "…" })}</p>
  <div class="media-tools">
    <div class="media-views" role="group" aria-label={$t("media.view")}>
      <button type="button" class="outlined icon-only" data-tooltip={$t("media.gridView")} aria-label={$t("media.gridView")} aria-pressed={view === "grid"} onclick={() => setView("grid")}><Icon name="squaresFour" size={18} /></button>
      <button type="button" class="outlined icon-only" data-tooltip={$t("media.listView")} aria-label={$t("media.listView")} aria-pressed={view === "list"} onclick={() => setView("list")}><Icon name="listBullets" size={18} /></button>
    </div>
    <div class="media-select">
      <Select ariaLabel={$t(inline || kind === "file" ? "media.type" : kind === "video" ? "media.videoFormat" : "media.imageFormat")} value={format} onchange={next => { format = String(next); }} options={inline || kind === "file" ? [{ value: "", label: $t("media.allItems") }, ...MEDIA_CATEGORIES.map(category => ({ value: category, label: $t(`media.category.${category}`) }))] : kind === "video" ? [{ value: "", label: $t("media.allVideos") }, { value: "video/mp4", label: "MP4" }, { value: "video/webm", label: "WebM" }, { value: "video/quicktime", label: "MOV" }] : [{ value: "", label: $t("media.allImages") }, ...["jpeg", "png", "webp", "gif", "avif"].map(format => ({ value: `image/${format}`, label: format === "jpeg" ? "JPEG" : format === "webp" ? "WebP" : format.toUpperCase() }))]} />
    </div>
    <div class="media-select">
      <Select ariaLabel={$t("media.modifiedMonth")} data-tooltip={$t("media.modifiedMonthHint")} value={month} onchange={next => { month = String(next); }} options={[{ value: "", label: $t("media.allModifiedDates") }, ...months.map(date => ({ value: date, label: new Date(date + "-01T00:00:00Z").toLocaleDateString($locale, { month: "long", year: "numeric", timeZone: "UTC" }) }))]} />
    </div>
    <button type="button" class="outlined" onclick={() => { tab = "library"; void run(true); }} disabled={loading || picking}>{$t("media.refresh")}</button>
    {#if filter || format || month}<button type="button" class="outlined" onclick={resetFilters}>{$t("media.resetFilters")}</button>{/if}
    <input class="media-search" aria-label={$t("media.searchMedia")} type="search" bind:value={filter} placeholder={$t("media.searchMediaPlaceholder")} />
  </div>
  {#if view === "grid"}<div class="grid" {@attach hasLibraryAssets ? revealRows : undefined}>
    {#each filtered as asset, index}
      {@const extension = mediaMetadata(assetFile(asset.url))?.extension.toUpperCase() ?? $t("media.fileExtension")}
      <figure><button type="button" class="thumb" aria-label={asset.name} aria-describedby={`${id}-extension-${index}`} data-tooltip={asset.name} aria-pressed={librarySelection === asset.url} onclick={() => selectAsset(asset)}>{#if asset.type?.startsWith("image/")}<img src={asset.url} alt={asset.name} loading="lazy" />{:else if asset.type?.startsWith("video/")}<video src={`${asset.url}#t=0.001`} muted preload="metadata" playsinline aria-hidden="true"></video>{:else}<span class="media-file-icon"><Icon name={mediaIcon(assetFile(asset.url))} size={40} /><span>{mediaMetadata(assetFile(asset.url))?.category ? $t(`media.category.${mediaMetadata(assetFile(asset.url))!.category}`) : ""}</span></span>{/if}<span id={`${id}-extension-${index}`} class="media-extension">{extension}</span></button><figcaption>{asset.name}</figcaption></figure>
    {/each}
  </div>
  {:else}<div class="table-card media-table"><table aria-label={$t("media.library")}><thead><tr><th scope="col">{$t("media.file")}</th><th scope="col">{$t("media.fileType")}</th><th scope="col">{$t("media.size")}</th><th scope="col">{$t("media.modifiedUtc")}</th></tr></thead><tbody {@attach hasLibraryAssets ? revealRows : undefined}>
    {#each filtered as asset}<tr><td><button type="button" class="table-link media-file" aria-pressed={librarySelection === asset.url} onclick={() => selectAsset(asset)}><span class="media-thumbnail" aria-hidden="true">{#if asset.type?.startsWith("image/")}<img src={asset.url} alt="" loading="lazy" />{:else}<Icon name={mediaIcon(assetFile(asset.url))} size={28} />{/if}</span><span>{asset.name}</span></button></td><td>{asset.type?.replace("image/", "").toUpperCase() || "—"}</td><td>{mediaSize(asset.size)}</td><td>{modifiedMonth(asset.modified) ? new Date(asset.modified!).toLocaleDateString($locale, {timeZone: "UTC"}) : "—"}</td></tr>{/each}
  </tbody></table></div>{/if}
  {#if loading}<p role="status">{$t("media.loading")}</p>{:else if !filtered.length}<p role="status">{$t(assets.length ? "media.noMatches" : "media.emptyFolder")}</p>{/if}
{/snippet}

{#if open}
  <dialog ondragover={inline ? dragOver : undefined} ondrop={inline ? dropFiles : undefined} bind:this={dialog} class="rigel-modal-backdrop rigel image-dialog" class:media-insert={providerTab} aria-label={$t(providerTab ? editing ? "media.editVideo" : "media.addVideoLink" : inline ? "media.uploadMedia" : kind === "file" ? "media.chooseFile" : kind === "video" ? "media.chooseVideo" : "media.chooseImage")} oncancel={e => { e.preventDefault(); if (!picking) close(); }} onclick={e => { if (e.target === dialog && !picking) close(); }}>
    <div class="rigel-modal image-picker">
      <div class="media-head"><h2>{providerTab ? $t(editing ? "media.editProviderVideo" : "media.addProviderVideo", { provider: tab === "youtube" ? "YouTube" : "Vimeo" }) : $t(selected ? "media.previewMedia" : inline ? "media.uploadMedia" : kind === "file" ? "media.chooseFile" : kind === "video" ? "media.chooseVideo" : "media.chooseImage")}</h2><button bind:this={cancel} type="button" class="close" aria-label={$t("media.close")} disabled={picking} onclick={close}><Icon name="x" size={14} weight="bold" /></button></div>
      {#if selected}
        <div class="media-selection" class:media-editing={(inline && !!selected.asset) || metadataImport}>
          <div class="media-preview">
          {#if kind === "video" || selectedMetadata?.category === "Video"}
            <video src={selected.url} controls={kind === "video" ? controls : true} muted={kind === "video" ? muted : false} preload="metadata" playsinline></video>
          {:else if selectedMetadata?.extension === "pdf" || selectedMetadata?.extension === "txt"}
            <iframe src={`${selected.file ? selected.url : `${selected.url}?preview=1`}${selectedMetadata.extension === "pdf" ? "#navpanes=0&view=FitH" : ""}`} title={$t(selectedMetadata.extension === "pdf" ? "media.pdfPreview" : "media.textPreview")} sandbox={selectedMetadata.extension === "txt" ? "" : undefined}></iframe>
          {:else if (!selected.file && !selected.asset) || selectedMetadata?.category === "Images"}
            <img src={selected.url} alt={$t("media.selectedImagePreview")} />
          {:else}
            <div class="media-file-icon"><Icon name={mediaIcon(selected.file?.name ?? assetFile(selected.asset?.url ?? ""))} size={64} /><p>{selectedMetadata?.category ? $t(`media.category.${selectedMetadata.category}`) : ""} · {mediaSize(selected.file?.size ?? selected.asset?.size)}</p><p>{selectedMetadata?.type}</p></div>
          {/if}
          </div>
          <div class="media-details">
          {#if (inline && selected.asset) || metadataImport}
            <div class="media-meta">
              {#if inline && selected.asset}<label><span>{$t("media.displayName")}</span><input aria-label={$t("media.mediaDisplayName")} type="text" maxlength="120" readonly={demoMode} bind:value={metaName} /></label>{/if}
              {#if imageImport}<label><span>{$t("media.decorativeAlt")}</span><input aria-label={$t("media.imageAlt")} type="text" maxlength="1000" disabled={picking} bind:value={alt} /></label>{:else if selected.asset?.type?.startsWith("image/")}<label><span>{$t("media.alt")}</span><textarea aria-label={$t("media.mediaAlt")} rows="3" maxlength="1000" readonly={demoMode} bind:value={metaAlt}></textarea></label>{/if}
              <label><span>{$t("media.title")}</span><input aria-label={$t(imageImport ? "media.imageTitle" : "media.mediaTitle")} type="text" maxlength="200" readonly={demoMode} disabled={picking} bind:value={metaTitle} /></label>
              <label><span>{$t("media.description")}</span><textarea aria-label={$t(imageImport ? "media.imageDescription" : "media.mediaDescription")} rows="3" maxlength="1000" readonly={demoMode} disabled={picking} bind:value={metaDescription}></textarea></label>
              {#if !selected.asset && selected.file}<p class="hint">{selected.file.name}</p>{/if}
            </div>
          {:else if selected.file}
            <p class="hint">{selected.file.name}</p>
          {:else if !selected.asset}
            <label><span>{$t(kind === "video" ? "media.videoUrl" : "media.imageUrl")}</span><input type="text" readonly value={selected.url} /></label>
          {/if}
          {#if selected.asset}<div class="media-attribution">{#if inline || metadataImport}<p class="hint">{$t("media.author", { author: selected.asset.author || $t("media.localUser") })}</p>{/if}{#if manifest && onusage}<MediaUsage {manifest} url={selected.asset.url} onselect={entry => { close(); onusage?.(entry); }} />{/if}</div>{/if}
          {#if imageImport && !selected.file}<label><span>{$t("media.imageUrl")}</span><input type="text" readonly value={selected.url} /></label>{/if}
          {#if !inline && kind !== "file" && !imageImport}<label><span>{$t(kind === "video" ? "media.captionOptional" : "media.descriptiveAlt")}</span><input aria-label={kind === "video" ? $t("media.videoCaption") : undefined} type="text" bind:value={alt} /></label>{/if}
          {#if kind === "video"}
            <label class="inline"><input type="checkbox" role="switch" class="switch" aria-label={$t("media.muted")} bind:checked={muted} /><span>{$t("media.muted")}</span></label>
            <label class="inline"><input type="checkbox" role="switch" class="switch" aria-label={$t("media.showControls")} bind:checked={controls} /><span>{$t("media.showControls")}</span></label>
          {/if}
          {#if selected.stock?.credit}<p class="hint">{selected.stock.credit}</p>{/if}
          {#if needsImport}<p class="hint">{$t(selected.file ? "media.confirmUpload" : "media.confirmDownload")}</p>{/if}
          </div>
          <div class="media-actions" class:with-media-path={!!selected.asset}>
          {#if selected.asset}
            <a class="outlined media-download" href={selected.asset.url} download={assetFile(selected.asset.url)}>{$t("media.downloadFile")}</a>
            {#if inline && writable}<button bind:this={deleteTrigger} type="button" class="danger-btn" aria-label={$t("media.deleteFile")} disabled={picking || savingMeta} onclick={() => { void requestDelete(); }}>{$t("media.deleteFile")}</button>{/if}
            <div class="media-path" role="textbox" aria-readonly="true" aria-label={$t("media.filePath")} tabindex="0"><code>{selected.asset.url}</code></div>
          {/if}
          <div class="media-button-actions">
          {#if inline && selected.asset}
            <button type="button" class="outlined" disabled={picking || savingMeta} onclick={close}>{$t("media.cancel")}</button>
            <button type="button" class="primary" disabled={!writable || picking || savingMeta} onclick={saveMetadata}>{$t(savingMeta ? "media.saving" : "media.save")}</button>
          {:else}
            <button type="button" class="outlined" disabled={picking} onclick={() => { selected = null; releaseFile(); }}>{$t("media.back")}</button>
            {#if inline && tab === "library"}<button type="button" class="primary" onclick={close}>{$t("media.done")}</button>{:else}<button type="button" class="primary" disabled={picking || (needsImport && !writable)} onclick={confirm}>{$t(picking ? kind === "file" ? "media.uploadingFile" : kind === "video" ? "media.uploadingVideo" : "media.importingPhoto" : kind === "file" ? selected.file ? "media.uploadFile" : "media.useFile" : kind === "video" ? "media.useVideo" : !inline ? "media.insertImage" : selected.file && mediaMetadata(selected.file.name)?.category !== "Images" ? "media.uploadFile" : "media.importImage")}</button>{/if}
          {/if}</div>
          </div>
        </div>
      {:else}
        <div class="tabs" aria-label={$t(kind === "file" ? "media.fileSources" : kind === "video" ? "media.videoSources" : "media.imageSources")}>
          {#each tabs.filter(source => !inline || (source !== "library" && source !== "unsplash")) as source}<button type="button" data-source={source} class:active={tab === source} aria-pressed={tab === source} disabled={picking} onclick={() => changeTab(source)}>{source === "youtube" ? "YouTube" : source === "vimeo" ? "Vimeo" : source === "library" || source === "upload" || source === "url" ? $t(`media.source.${source}`) : source}</button>{/each}
        </div>
        {#if inline}<p class="hint">{$t("media.unsplashUploadsHint")}</p>{/if}
        {#if providerTab}
          <p class="hint">{$t("media.providerLinkHint", { provider: tab === "youtube" ? "YouTube" : "Vimeo" })}</p>
          <label><span>{$t("media.videoUrl")}</span><input type="text" bind:value={urlInput} placeholder={tab === "youtube" ? "https://www.youtube.com/watch?v=…" : "https://vimeo.com/…"} /></label>
          <label><span>{$t("media.accessibleTitle")}</span><input type="text" maxlength="200" bind:value={videoTitle} /></label>
          <label class="inline"><input type="checkbox" role="switch" class="switch" bind:checked={privacy} /><span>{$t("media.privacyEnhanced")}</span></label>
          <div class="media-actions media-button-actions">
            <button type="button" class="outlined" onclick={close}>{$t("media.cancel")}</button>
            <button type="button" class="primary" onclick={confirm}>{$t(editing ? "media.updateVideo" : "media.insert")}</button>
          </div>
        {:else if tab === "library"}
          {@render libraryBrowser()}
        {:else if tab === "upload"}
          <p class="hint">{$t(inline ? "media.dropFiles" : "media.localFileHint")}</p>
          {#if kind === "file" && accept}<p class="hint">{$t("media.chooseAcceptedFile", { accept })}</p>{/if}
          {#if writable}<label><span>{$t(kind === "video" ? "media.uploadVideoLimit" : inline || kind === "file" ? "media.uploadMediaLimit" : "media.uploadImageLimit", { limit: maxFileSize / 1024 / 1024 })}</span><input type="file" accept={kind === "file" ? accept ?? mediaAccept() : kind === "video" ? ".mp4,.webm,.mov" : mediaAccept(!inline) + ",.heic,.heif"} multiple={inline} onchange={e => { if (inline) { void enqueue(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ""; } else void upload(e.currentTarget.files?.[0]); }} /></label>{:else}<p role="status">{$t("media.readOnlyUploads")}</p>{/if}
        {:else if tab === "url"}
          <label><span>{$t(kind === "video" ? "media.videoUrl" : "media.imageUrl")}</span><input type="url" bind:value={urlInput} placeholder={$t(kind === "video" ? "media.videoUrlPlaceholder" : "media.imageUrlPlaceholder")} /></label>
          <button type="button" class="primary" onclick={() => run()}>{$t("media.useUrl")}</button>
        {:else}
          <p class="hint">{$t(tab === "picsum" ? "media.picsumHint" : tab === "unsplash" ? "media.unsplashHint" : "media.stockImportHint")}</p>
          <div class="search-row"><input aria-label={$t("media.searchPhotos")} type="search" bind:value={query} placeholder={$t("media.searchPhotosPlaceholder")} onkeydown={e => e.key === "Enter" && run()} /><button type="button" class="primary" onclick={() => run()} disabled={loading || picking}>{loading ? "…" : $t("media.search")}</button></div>
          {#if searched && !results.length && !error}<p class="hint" role="status">{$t("media.noPhotos")}</p>{/if}
          <div class="grid">
            {#each results as r (r.url)}
              <figure><button type="button" class="thumb" disabled={picking} onclick={() => selectStock(r)} data-tooltip={r.credit}><img src={r.thumb} alt={r.credit} loading="lazy" /></button><figcaption>{#if r.creditURL?.startsWith("https://")}<a href={r.creditURL} target="_blank" rel="noopener noreferrer">{r.credit}</a>{:else}{r.credit}{/if}</figcaption></figure>
            {/each}
          </div>
        {/if}
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
    </div>
  </dialog>
  {#if confirmDelete && selected?.asset}
    <ActionDialog title={$t("media.deleteTitle", { name: selected.asset.name })} description={$t(deleteUnverified ? "media.deleteUnverified" : "media.deleteDescription")} confirmLabel={$t("media.deleteFile")} danger onconfirm={deleteFile} onclose={async () => { confirmDelete = false; await tick(); deleteTrigger?.focus(); }} />
  {/if}
{/if}
