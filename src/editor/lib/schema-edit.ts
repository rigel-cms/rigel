import { cloneJson, newKey, regenerateKeys, resolvePath, setPath } from "../../schema/paths";
import { translate } from "../i18n";
import { isPlainObject, objectDef } from "../../schema/validate";
import type { ContentDocument, DocumentDef, FieldDef, Schema } from "../../schema/types";

export interface SelectedField {
  docId: string;
  path: string;
  sectionKey?: string;
}

export type RemovedSection = { section: Record<string, unknown>; index: number };

export function restoreSection(sections: Record<string, unknown>[], { section, index }: RemovedSection) {
  return [...sections.slice(0, index), section, ...sections.slice(index)];
}

export function sectionList(values: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(values.sections) ? (values.sections as Record<string, unknown>[]) : [];
}

export function sectionTypeDef(schema: Schema, type: unknown) {
  return schema.objects.find((object) => object.name === type && object.type === "section");
}

export function sectionLabel(schema: Schema, section: Record<string, unknown> | undefined, fallback = translate("fields.section")): string {
  const def = sectionTypeDef(schema, section?._type);
  const label = def?.title ?? String(section?._type ?? fallback);
  if (!section || !def) return label;
  const keys = def.fields.filter(field => field.type === "string" || field.type === "text").map(field => field.key);
  for (const key of [...["title", "heading", "headline", "name"].filter(key => keys.includes(key)), ...keys]) {
    const value = section[key];
    if (typeof value !== "string" || !value.trim()) continue;
    const text = value.trim().replace(/\s+/g, " ");
    return `${label} · ${text.replace(/^(.{79}).{2,}$/u, "$1…")}`;
  }
  return label;
}

export function fieldForPath(schema: Schema, docType: DocumentDef, values: Record<string, unknown>, path: string): FieldDef | null {
  if (!path) return null;
  if (path.startsWith("sections.")) {
    const [scope, key, ...rest] = path.split(".");
    if (scope !== "sections" || !key) return null;
    const section = sectionList(values).find((entry) => entry._key === key);
    const def = section ? sectionTypeDef(schema, section._type) : undefined;
    return def ? lookupField(schema, def.fields, rest) : null;
  }
  return lookupField(schema, docType.fields, path.split("."));
}

function lookupField(schema: Schema, fields: FieldDef[], segments: string[]): FieldDef | null {
  let list = fields;
  for (let index = 0; index < segments.length; index++) {
    const field = list.find((entry) => entry.key === segments[index]);
    if (!field) return null;
    if (index === segments.length - 1) return field;
    if (field.type === "object") {
      list = field.of ? objectDef(schema, field.of).fields : field.fields ?? [];
      continue;
    }
    if (field.type === "array") {
      index++;
      if (index >= segments.length) return null;
      const item = field.items?.find((entry) => entry.type === "object");
      if (!item || item.type !== "object") return null;
      list = item.name ? objectDef(schema, item.name).fields : item.fields ?? [];
      continue;
    }
    return null;
  }
  return null;
}

export function itemFields(schema: Schema, field: FieldDef): FieldDef[] {
  const item = field.items?.find((entry) => entry.type === "object");
  if (!item || item.type !== "object") return [];
  return item.name ? objectDef(schema, item.name).fields : item.fields ?? [];
}

export function objectFields(schema: Schema, field: FieldDef): FieldDef[] {
  return field.of ? objectDef(schema, field.of).fields : field.fields ?? [];
}

export function defaultValue(field: FieldDef): unknown {
  if (field.initialValue !== undefined) return regenerateKeys(cloneJson(field.initialValue));
  if (field.type === "array") return [];
  if (field.type === "boolean") return false;
  if (field.type === "number") return 0;
  if (field.type === "color") return "#000000";
  if (field.type === "object") return {};
  if (field.type === "reference") return undefined;
  return "";
}

export function blankItem(fields: FieldDef[]): Record<string, unknown> {
  const item: Record<string, unknown> = { _key: newKey() };
  for (const field of fields) {
    const value = defaultValue(field);
    if (value !== undefined) item[field.key] = value;
  }
  return item;
}

export function moveItem(list: unknown[], index: number, delta: number): unknown[] {
  const next = [...list];
  const target = index + delta;
  if (target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function insertItemCopy<T>(list: T[], index: number, item: T): T[] {
  return [...list.slice(0, index), regenerateKeys(item), ...list.slice(index)];
}

export function duplicateItem<T>(list: T[], index: number): T[] {
  return insertItemCopy(list, index + 1, list[index]);
}

export function replaceAt(values: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const next = cloneJson(values);
  if (!setPath(next, path, value)) return values;
  return next;
}

export function fieldRevert(draft: Record<string, unknown>, saved: Record<string, unknown> | null, path: string) {
  if (!saved) return;
  const split = path.lastIndexOf(".");
  const key = path.slice(split + 1);
  const prefix = path.slice(0, split);
  const parent = (values: Record<string, unknown>) => split < 0 ? values : resolvePath(values, prefix).value;
  const target = parent(draft);
  const savedParent = parent(saved);
  if (!isPlainObject(target) || (!isPlainObject(savedParent) && Object.hasOwn(target, "_key"))) return;
  const before = resolvePath(saved, path), now = resolvePath(draft, path);
  if (JSON.stringify(now.value) === JSON.stringify(before.value)) return;
  return () => {
    if (before.found) target[key] = cloneJson(before.value);
    else delete target[key];
    if (split >= 0 && !isPlainObject(savedParent) && !Object.keys(target).length) fieldRevert(draft, saved, prefix)?.();
  };
}

export function referenceOptions(documents: ContentDocument[], to: string[]) {
  return documents.filter((doc) => to.includes(doc.type));
}
