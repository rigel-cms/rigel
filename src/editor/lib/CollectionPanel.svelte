<script lang="ts">
  import { t } from "../i18n";
  import { tick, type Snippet } from "svelte";
  import type { CollectionField } from "../../manifest/types";
  import type { SelectedField } from "./schema-edit";
  import ImagePicker from "./ImagePicker.svelte";
  import MarkdownEditor from "./MarkdownEditor.svelte";
  import DatePicker from "./DatePicker.svelte";
  import BlockEditor from "./BlockEditor.svelte";
  import type { ArticleBody } from "../../article-body";
  import PropertiesTabs from "./PropertiesTabs.svelte";
  import RevertField from "./RevertField.svelte";
  import SeoGuidance from "./SeoGuidance.svelte";
  import ReferenceSelect from "./ReferenceSelect.svelte";
  import { referenceOptions } from "../../manifest/references";
  import { fieldGroup } from "../../manifest/seo";
  import type { ContentDocument } from "../../schema/types";
  import { slugify } from "../../slugs";

  let { metadata, fields, values, storageSlug, pagePath = null, ondelete, deleteDisabled = false, body, selected, focusToken, devMode, documents = [], bodyInline = false, bodyLoading = false, inlineFields = [], oneditbody = () => {}, oneditfield = () => {}, onchange, onbody }: {
    metadata?: Snippet;
    fields: CollectionField[];
    values: Record<string, unknown>;
    storageSlug: string;
    pagePath?: string | null;
    ondelete: () => void;
    deleteDisabled?: boolean;
    body: ArticleBody;
    bodyInline?: boolean;
    bodyLoading?: boolean;
    inlineFields?: string[];
    oneditbody?: () => void;
    oneditfield?: (path: string) => void;
    selected: SelectedField | null;
    focusToken: number;
    devMode: boolean;
    documents?: ContentDocument[];
    onchange: (key: string, value: unknown) => void;
    onbody: (body: ArticleBody) => void;
  } = $props();
  let host: HTMLDivElement;
  let tab = $state<"page" | "content" | "seo">("page");

  $effect(() => {
    void focusToken;
    const path = selected?.path;
    if (!path || !focusToken) return;
    tab = path === "$body" ? "content" : fieldGroup(fields.find(field => field.key === path) ?? { key: path });
    void tick().then(() => {
      const field = host?.querySelector(`[data-collection-field="${CSS.escape(path)}"]`);
      const control = (path === "$body" ? field?.querySelector<HTMLElement>('[contenteditable="true"]') : field?.querySelector<HTMLElement>('button[role="combobox"], input, textarea, [contenteditable="true"]')) ?? field?.querySelector<HTMLElement>('button');
      control?.focus();
      control?.scrollIntoView({ block: "nearest" });
    });
  });
</script>

<div class="schema-panel collection-panel" bind:this={host}>
  {#snippet collectionField(field: CollectionField)}
      {@const label = field.labelKey ? $t(field.labelKey) : field.label}
      <div class="revertible" data-collection-field={field.key}>
        {#if field.type === "reference"}
          <ReferenceSelect {label} value={values[field.key]} options={referenceOptions(field, documents)} multiple={field.multiple} onchange={(value) => onchange(field.key, value)} />
        {:else if field.type === "boolean"}
          <label class="inline">
            <input type="checkbox" role="switch" class="switch" checked={Boolean(values[field.key])} onchange={(event) => onchange(field.key, event.currentTarget.checked)} />
            <span>{label}{devMode ? ` (${field.key})` : ""}</span>
          </label>
        {:else if field.type === "markdown"}
          {#if inlineFields.includes(field.key)}
            <span class="schema-label">{label}{devMode ? ` (${field.key})` : ""}</span>
            <button type="button" class="outlined" onclick={() => oneditfield(field.key)}>{$t("fields.editRichText")}</button>
            <p class="hint">{$t("fields.editRichTextHint")}</p>
          {:else}
            <MarkdownEditor {label} value={String(values[field.key] ?? "")} oninput={(value) => onchange(field.key, value)} />
          {/if}
        {:else if field.type === "image"}
          <label><span>{label}{devMode ? ` (${field.key})` : ""}</span><ImagePicker value={String(values[field.key] ?? "")} onpick={(value) => onchange(field.key, value)} /></label>
        {:else if field.type === "tags"}
          <label>
            <span>{$t("fields.commaSeparatedLabel", { label: `${label}${devMode ? ` (${field.key})` : ""}` })}</span>
            <input type="text" value={Array.isArray(values[field.key]) ? (values[field.key] as string[]).join(", ") : String(values[field.key] ?? "")} oninput={(event) => onchange(field.key, event.currentTarget.value.split(",").map(value => value.trim()).filter(Boolean))} />
          </label>
        {:else if field.type === "date"}
          <DatePicker label={`${label}${devMode ? ` (${field.key})` : ""}`} value={String(values[field.key] ?? "")} onchange={(value) => onchange(field.key, value)} />
        {:else if field.type === "text"}
          <label><span>{label}{devMode ? ` (${field.key})` : ""}</span><textarea value={String(values[field.key] ?? "")} oninput={(event) => onchange(field.key, event.currentTarget.value)}></textarea></label>
        {:else}
          <label><span>{label}{devMode ? ` (${field.key})` : ""}</span><input type="text" value={String(values[field.key] ?? "")} oninput={(event) => onchange(field.key, event.currentTarget.value)} /></label>
        {/if}
        <RevertField path={field.key} {label} />
      </div>
  {/snippet}
  <PropertiesTabs bind:tab />
  <div id="properties-page" role="tabpanel" aria-labelledby="properties-tab-page" hidden={tab !== "page"}>
  <section>
    <h3>{$t("fields.articleDetails")}</h3>
    <div class="revertible">
      <label><span>{$t("fields.urlSlug")}</span><input type="text" value={String(values.slug ?? storageSlug)} oninput={(event) => onchange("slug", event.currentTarget.value)} onblur={() => { if (Object.hasOwn(values, "slug")) onchange("slug", slugify(String(values.slug))); }} /></label>
      <RevertField path="slug" label={$t("fields.urlSlug")} />
    </div>
    <p class="hint">{$t("fields.collectionSlugHint")}</p>
    <label class="page-path"><span>{$t("shell.websiteRoute")}</span><input type="text" value={pagePath ?? $t("shell.notConfigured")} readonly /></label>
    {#each fields.filter(field => field.key !== "slug" && fieldGroup(field) === "page") as field (field.key)}
      {@render collectionField(field)}
    {/each}
  </section>
  <section>
    <button type="button" class="danger-btn" aria-label={$t("shell.deletePost")} disabled={deleteDisabled} onclick={ondelete}>{$t("shell.deletePost")}</button>
  </section>
  {@render metadata?.()}
  </div>
  <div id="properties-content" role="tabpanel" aria-labelledby="properties-tab-content" hidden={tab !== "content"}>
  <section>
    {#each fields.filter(field => field.key !== "slug" && fieldGroup(field) === "content") as field (field.key)}
      {@render collectionField(field)}
    {/each}
  </section>
  <section class="revertible" data-collection-field="$body">
    {#if bodyInline}
      <button class="outlined" disabled={bodyLoading} onclick={oneditbody}>{$t("fields.editArticleBody")}</button>
      <p class="hint">{$t(bodyLoading ? "fields.loadingPreview" : "fields.editArticleBodyHint")}</p>
    {:else}<BlockEditor value={body} oninput={onbody} />{/if}
    <RevertField path="$body" label={$t("richtext.body")} />
  </section>
  </div>
  <div id="properties-seo" role="tabpanel" aria-labelledby="properties-tab-seo" hidden={tab !== "seo"}>
  <section class="seo-fields">
    <h3>{$t("fields.seo")}</h3>
    {#each fields.filter(field => field.key !== "slug" && fieldGroup(field) === "seo") as field (field.key)}
      <div>
        {@render collectionField(field)}
        <SeoGuidance field={field.key} value={values[field.key]} />
      </div>
    {/each}
  </section>
  </div>
</div>
