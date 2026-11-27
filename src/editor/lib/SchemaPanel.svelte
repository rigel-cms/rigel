<script lang="ts">
  import type { Snippet } from "svelte";
  import { t } from "../i18n";
  import SchemaField from "./SchemaField.svelte";
  import RevertField from "./RevertField.svelte";
  import { createToast } from "./toasts";
  import Icon from "./Icon.svelte";
  import PropertiesTabs from "./PropertiesTabs.svelte";
  import SeoGuidance from "./SeoGuidance.svelte";
  import Select from "./Select.svelte";
  import { onDestroy, tick } from "svelte";
  import {
    blankItem,
    duplicateItem,
    fieldForPath,
    insertItemCopy,
    moveItem,
    replaceAt,
    restoreSection,
    sectionLabel,
    sectionList,
    sectionTypeDef,
    type RemovedSection,
    type SelectedField,
  } from "./schema-edit";
  import { cloneJson, resolvePath } from "../../schema/paths";
  import { fieldGroup } from "../../manifest/seo";
  import type { ContentDocument, DocumentDef, FieldDef, Schema } from "../../schema/types";
  import { slugify } from "../../slugs";
  import { isProtectedDocument } from "../../schema/deletion";

  let {
    removedSection = $bindable<RemovedSection | null>(null),
    copiedSection = $bindable<Record<string, unknown> | null>(null),
    metadata, schema, docType, values, docId, selected, creating, pending, documents, focusToken, devMode, pagePath = null, ondelete, deleteDisabled = false, inlineFields = [], oneditfield = () => {}, onchange, onselect, oneditdocument,
  }: {
    removedSection?: RemovedSection | null;
    copiedSection?: Record<string, unknown> | null;
    metadata?: Snippet;
    schema: Schema;
    docType: DocumentDef;
    values: Record<string, unknown>;
    docId: string;
    selected: SelectedField | null;
    creating: boolean;
    pending: string[];
    documents: ContentDocument[];
    focusToken: number;
    devMode: boolean;
    pagePath?: string | null;
    ondelete?: () => void;
    deleteDisabled?: boolean;
    inlineFields?: string[];
    oneditfield?: (path: string) => void;
    onchange: (next: Record<string, unknown>) => void;
    onselect: (next: SelectedField | null) => void;
    oneditdocument: (id: string) => void;
  } = $props();

  let host: HTMLDivElement;
  let tab = $state<"page" | "content" | "seo">("page");
  let addType = $state("");
  const protectedPage = $derived(isProtectedDocument(docType, docId.slice(docType.name.length + 1)));
  const sections = $derived(sectionList(values));
  const sectionField = $derived(docType.fields.find(field => field.key === "sections" && field.type === "array"));
  const allowedTypes = $derived(schema.objects.filter(object => object.type === "section" && sectionField?.items?.some(item => item.type === "object" && item.name === object.name)));
  const hasRoom = $derived(sectionField?.max === undefined || sections.length < sectionField.max);
  const canPaste = $derived(!docType.shared && hasRoom && allowedTypes.some(type => type.name === copiedSection?._type));
  const anchor = $derived(selected?.docId === docId ? sections.findIndex(section => section._key === selected?.sectionKey) : -1);
  const pasteIndex = $derived(anchor < 0 ? sections.length : anchor + 1);
  const selectedField = $derived(selected?.docId === docId ? fieldForPath(schema, docType, values, selected.path) : null);
  const selectedSection = $derived(selected?.sectionKey ? sectionTypeDef(schema, sections.find((section) => section._key === selected?.sectionKey)?._type) : undefined);
  const selectedValue = $derived(selected && selectedField ? resolvePath(values, selected.path).value : undefined);
  const docFields = $derived(docType.fields.filter((field) => field.key !== "sections" && (docType.shared || field.key !== "slug")));
  const seoFields = $derived(docType.shared ? [] : docFields.filter(field => fieldGroup(field) === "seo"));

  $effect(() => {
    void focusToken;
    const path = selected?.docId === docId ? selected.path : "";
    const sectionKey = selected?.docId === docId ? selected.sectionKey : undefined;
    const rootField = docFields.find(field => field.key === path.split(".")[0]);
    tab = docType.shared || sectionKey || path === "sections" || path.startsWith("sections.") ? "content" : rootField ? fieldGroup(rootField) : "page";
    if (!focusToken || !host) return;
    let cancelled = false;
    void tick().then(() => {
      if (cancelled) return;
      const properties = host.querySelector(sectionKey ? ".section-properties" : docType.shared ? ".document-properties" : `#properties-${tab}`);
      const field = [...properties?.querySelectorAll<HTMLElement>("[data-schema-path]") ?? []].find((element) => element.dataset.schemaPath === path);
      const scope = field ?? properties;
      const target = scope?.querySelector<HTMLElement>('[contenteditable="true"]')
        ?? scope?.querySelector<HTMLElement>('button[role="combobox"], input:not([type="hidden"]), textarea')
        ?? scope?.querySelector<HTMLElement>('button:not(:disabled)');
      target?.focus();
      target?.scrollIntoView({ block: "nearest" });
    });
    return () => { cancelled = true; };
  });

  function setSections(next: Record<string, unknown>[]) {
    onchange({ ...values, sections: next });
  }

  function addSection() {
    const def = allowedTypes.find(object => object.name === addType);
    if (!def || !hasRoom) return;
    const section = blankItem(def.fields);
    section._type = addType;
    setSections([...sections, section]);
    onselect({ docId, path: "", sectionKey: String(section._key) });
    addType = "";
  }

  function copySection(section: Record<string, unknown>) {
    copiedSection = cloneJson(section);
    createToast({ kind: "info", message: $t("fields.sectionCopied", { label: sectionLabel(schema, section) }) });
  }

  function pasteSection() {
    if (!copiedSection || !canPaste) return;
    const index = pasteIndex;
    const next = insertItemCopy(sections, index, copiedSection);
    setSections(next);
    onselect({ docId, path: "", sectionKey: String(next[index]._key) });
  }

  async function removeSection(index: number) {
    const section = cloneJson(sections[index]);
    setSections(sections.filter((_, position) => position !== index));
    removedSection = { section, index };
    await tick();
    host.querySelector<HTMLButtonElement>(".restore-section")?.focus();
  }

  async function restoreRemoved() {
    if (!removedSection) return;
    const { section } = removedSection;
    setSections(restoreSection(sections, removedSection));
    removedSection = null;
    await tick();
    host.querySelector<HTMLButtonElement>(`[data-section-key="${CSS.escape(String(section._key))}"] .structure-row`)?.focus();
  }

  let dragging = $state<string | null>(null);
  let target = $state<number | null>(null);
  let message = $state("");
  let pointer: { key: string; docId: string; pointerId: number; x: number; y: number; handle: HTMLButtonElement } | null = null;

  function cancelDrag() {
    const active = pointer;
    pointer = null;
    dragging = null;
    target = null;
    if (active?.handle.hasPointerCapture(active.pointerId)) active.handle.releasePointerCapture(active.pointerId);
  }
  onDestroy(cancelDrag);

  function startDrag(event: PointerEvent, key: string) {
    if (event.button !== 0 || !event.isPrimary || pointer) return;
    const handle = event.currentTarget as HTMLButtonElement;
    pointer = { key, docId, pointerId: event.pointerId, x: event.clientX, y: event.clientY, handle };
    handle.setPointerCapture(event.pointerId);
  }

  function dropAt(x: number, y: number) {
    const list = document.elementFromPoint(x, y)?.closest('.structure-list');
    const source = pointer?.handle.closest('li');
    if (!list || source?.parentElement !== list || pointer?.docId !== docId) return null;
    const rows = [...list.querySelectorAll(":scope > [data-section-key]")];
    const before = rows.findIndex(row => { const rect = row.getBoundingClientRect(); return y < rect.top + rect.height / 2; });
    const insertion = before < 0 ? rows.length : before;
    const from = sections.findIndex(section => section._key === pointer?.key);
    return from < 0 || insertion === from || insertion === from + 1 ? null : insertion;
  }

  function dragPointer(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.pointerId) return;
    if (!dragging && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 5) return;
    dragging = pointer.key;
    target = dropAt(event.clientX, event.clientY);
  }

  function finishDrag(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.pointerId) return;
    const captured = pointer.handle.hasPointerCapture(event.pointerId);
    const from = captured ? sections.findIndex(section => section._key === dragging) : -1;
    const insertion = dropAt(event.clientX, event.clientY);
    cancelDrag();
    if (from < 0 || insertion === null) return;
    const next = [...sections];
    const [section] = next.splice(from, 1);
    const index = insertion > from ? insertion - 1 : insertion;
    next.splice(index, 0, section);
    setSections(next);
    message = $t("fields.sectionMoved", { label: sectionLabel(schema, section), position: index + 1, count: next.length });
  }

  async function moveWithKeyboard(event: KeyboardEvent, index: number) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    if (pointer) return;
    const delta = event.key === "ArrowUp" ? -1 : 1;
    const position = index + delta;
    if (position < 0 || position >= sections.length) return;
    const handle = event.currentTarget as HTMLButtonElement;
    const label = sectionLabel(schema, sections[index]);
    setSections(moveItem(sections, index, delta) as Record<string, unknown>[]);
    message = $t("fields.sectionMoved", { label, position: position + 1, count: sections.length });
    await tick();
    handle.focus({ preventScroll: true });
  }
</script>

<svelte:window onpointermove={dragPointer} onpointerup={finishDrag} onpointercancel={cancelDrag} onkeydown={event => { if (event.key === 'Escape' && pointer) { event.preventDefault(); cancelDrag(); message = $t('fields.menuMoveCancelled'); } }} />

<div class="schema-panel" bind:this={host}>
  {#snippet documentField(field: FieldDef)}
    <SchemaField {schema} {documents} {devMode} {inlineFields} {oneditfield} {field} base={field.key} value={values[field.key]} onvalue={(next) => onchange(replaceAt(values, field.key, next))} />
  {/snippet}
  {#if docType.shared}
    <p class="shared-badge"><Icon name="info" size={12} /> {$t(docType.demo ? "fields.demoContentNotice" : "fields.sharedContentNotice")}</p>
  {/if}
  {#if !docType.shared}<PropertiesTabs bind:tab seo={seoFields.length > 0} />{/if}
  <div id={docType.shared ? undefined : "properties-page"} role={docType.shared ? undefined : "tabpanel"} aria-labelledby={docType.shared ? undefined : "properties-tab-page"} hidden={!docType.shared && tab !== "page"}>
  <section class="document-properties">
    <h3>{$t(docType.shared ? "fields.content" : "fields.pageProperties")}</h3>
    {#if !docType.shared}
      <div class="revertible">
        <label><span>{$t("fields.urlSlug")}</span><input type="text" value={String(values.slug ?? docId.slice(docType.name.length + 1))} oninput={(event) => onchange({ ...values, slug: event.currentTarget.value })} onblur={() => { if (Object.hasOwn(values, "slug")) onchange({ ...values, slug: slugify(String(values.slug)) }); }} /></label>
        <RevertField path="slug" label={$t("fields.urlSlug")} />
      </div>
      <p class="hint">{$t("fields.documentSlugHint")}</p>
      <label class="page-path"><span>{$t("shell.websiteRoute")}</span><input type="text" value={pagePath ?? $t("shell.notConfigured")} readonly /></label>
    {/if}
    {#each docFields.filter(field => docType.shared || fieldGroup(field) === "page") as field (field.key)}
      {@render documentField(field)}
    {/each}
  </section>
  {#if creating}
    <p class="panel-note">{$t("fields.newPageNotice")}</p>
  {/if}
  {#if !docType.shared && ondelete}
    <section>
      <button type="button" class="danger-btn" disabled={deleteDisabled || protectedPage} aria-describedby={protectedPage ? "page-delete-notice" : undefined} onclick={ondelete}>{$t("shell.deletePage")}</button>
      {#if protectedPage}<p id="page-delete-notice" class="hint">{$t("local.pageProtected")}</p>{/if}
    </section>
  {/if}
  {#if !docType.shared && metadata}{@render metadata()}{/if}
  </div>
  <div id="properties-content" role={docType.shared ? undefined : "tabpanel"} aria-labelledby={docType.shared ? undefined : "properties-tab-content"} hidden={tab !== "content"}>
  {#if !docType.shared}
    <section class="document-content">
      {#each docFields.filter(field => fieldGroup(field) === "content") as field (field.key)}
        {@render documentField(field)}
      {/each}
    </section>
  {/if}
  {#if allowedTypes.length || sections.length || values.sections !== undefined}
    <section>
      <h3>{$t("fields.structure")}</h3>
      <p id="section-reorder-hint" class="reorder-status">{$t("fields.sectionReorderHint")}</p>
      <p class="reorder-status" role="status" aria-live="polite">{message}</p>
      <ul class="structure-list">
        {#snippet pasteRow()}
          {#if canPaste && copiedSection}
            <li class="paste-section"><button type="button" onclick={pasteSection}>{$t("fields.pasteSection", { label: sectionLabel(schema, copiedSection) })}</button></li>
          {/if}
        {/snippet}
        {#snippet restoreRow(removed: RemovedSection)}
          <li class="removed-section"><button type="button" class="restore-section" onclick={restoreRemoved}><span>{$t("fields.restoreSection", { label: sectionLabel(schema, removed.section, $t("fields.section")) })}</span><Icon name="arrowUUpLeft" /></button></li>
        {/snippet}
        {#each sections as section, index (section._key)}
          {@const label = sectionLabel(schema, section, $t("fields.section"))}
          {#if pasteIndex === index}{@render pasteRow()}{/if}
          {#if removedSection?.index === index}{@render restoreRow(removedSection)}{/if}
          <li class:active={selected?.sectionKey === section._key} class:is-dragging={dragging === section._key} class:drop-before={target === index} class:drop-after={target === sections.length && index === sections.length - 1} data-section-key={section._key}>
            <button type="button" class="outlined icon-only section-drag" aria-label={$t("fields.reorderSection", { label })} aria-describedby="section-reorder-hint" onpointerdown={event => startDrag(event, String(section._key))} onlostpointercapture={cancelDrag} onkeydown={event => moveWithKeyboard(event, index)}><Icon name="dotsSixVertical" /></button>
            <button type="button" class="structure-row" data-tooltip={label} onclick={() => onselect({ docId, path: "", sectionKey: String(section._key) })}>
              <span>{label}</span>
              {#if devMode}<span class="schema-key">{section._key}</span>{/if}
            </button>
            <div class="structure-actions">
              {#if !docType.shared}<button type="button" aria-label={$t("fields.copySection", { label })} data-tooltip={$t("fields.copySection", { label })} onclick={() => copySection(section)}><Icon name="clipboard" size={16} /></button>{/if}
              <button type="button" disabled={!hasRoom} aria-label={$t("fields.duplicateSection", { label })} data-tooltip={$t("fields.duplicate")} onclick={() => setSections(duplicateItem(sections, index))}>⧉</button>
              <button type="button" aria-label={$t("fields.removeSection", { label })} data-tooltip={$t("fields.remove")} onclick={() => removeSection(index)}>×</button>
            </div>
          </li>
        {/each}
        {#if removedSection?.index === sections.length}{@render restoreRow(removedSection)}{/if}
        {#if pasteIndex === sections.length}{@render pasteRow()}{/if}
      </ul>
      {#if copiedSection && !docType.shared && !canPaste}<p class="hint">{$t("fields.cannotPasteSection", { label: sectionLabel(schema, copiedSection) })}</p>{/if}
      <div class="add-section">
        <Select ariaLabel={$t("fields.sectionTypeToAdd")} value={addType} onchange={next => { addType = String(next); }} options={[{ value: "", label: $t("fields.chooseSection") }, ...allowedTypes.map(type => ({ value: type.name, label: type.title }))]} />
        <button type="button" class="outlined" disabled={!hasRoom || !allowedTypes.some(type => type.name === addType)} onclick={addSection}>{$t("fields.addSection")}</button>
      </div>
      {#if pending.length}<p class="panel-note" role="status">{$t("fields.pendingSections", { count: pending.length })}</p>{/if}
    </section>
  {/if}

  {#if selectedSection || (selectedField && selected?.path.startsWith("sections."))}
  <section class="section-properties">
    <h3>{$t("fields.sectionProperties")}</h3>
    {#if selectedSection && selected?.sectionKey}
      <p class="selected-path">{selectedField ? `${selectedField.labelKey ? $t(selectedField.labelKey) : selectedField.label} · ` : ""}{selectedSection.title}</p>
      {#each selectedSection.fields as field (field.key)}
        {@const reference = field.type === "reference" ? sections.find((section) => section._key === selected?.sectionKey)?.[field.key] as { _ref?: string } | undefined : undefined}
        <div data-schema-path={`sections.${selected.sectionKey}.${field.key}`}>
          <SchemaField
            {schema}
            {documents}
            {devMode}
            {inlineFields}
            {oneditfield}
            {field}
            base={`sections.${selected.sectionKey}.${field.key}`}
            value={sections.find((section) => section._key === selected?.sectionKey)?.[field.key]}
            onvalue={(next) => onchange(replaceAt(values, `sections.${selected!.sectionKey}.${field.key}`, next))}
          />
          {#if reference?._ref && documents.some((doc) => doc.id === reference._ref)}
            <button type="button" class="outlined" onclick={() => oneditdocument(reference._ref!)}>{$t("fields.editReference", { label: field.label.toLowerCase() })}</button>
          {/if}
        </div>
      {/each}
    {:else if selectedField && selected}
      <p class="selected-path">{selectedField.labelKey ? $t(selectedField.labelKey) : selectedField.label}{selected.sectionKey ? ` · ${sectionLabel(schema, sections.find((section) => section._key === selected.sectionKey), $t("fields.section"))}` : ""}</p>
      <SchemaField
        {schema}
        {documents}
        {devMode}
        {inlineFields}
        {oneditfield}
        field={selectedField}
        base={selected.path}
        value={selectedValue}
        onvalue={(next) => onchange(replaceAt(values, selected.path, next))}
      />

    {/if}
  </section>
  {/if}
  </div>
  {#if seoFields.length}
    <div id="properties-seo" role="tabpanel" aria-labelledby="properties-tab-seo" hidden={tab !== "seo"}>
    <section class="seo-fields">
      <h3>{$t("fields.seo")}</h3>
      {#each seoFields as field (field.key)}
        <div data-schema-path={field.key}>
          {@render documentField(field)}
          <SeoGuidance field={field.key} value={values[field.key]} />
        </div>
      {/each}
    </section>
    </div>
  {/if}
  {#if docType.shared && metadata}{@render metadata()}{/if}
</div>
