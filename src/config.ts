import type { CollectionField } from "./manifest/types";
import { validateSchema } from "./schema/validate";
import type { Schema } from "./schema/types";
import { validateSidebar, type SidebarEntry } from "./manifest/navigation";
import { withSeoFields } from "./manifest/seo";
import { previewBaseUrl, previewRoute, safePreviewUrl } from "./preview-urls";
import type { JsonOutput } from "./json-output";
import { DEFAULT_MAX_FILE_SIZE } from "./media-types";
import { imageProcessingOptions, type ImageProcessing } from "./image-processing";
import { systemMessage } from "./editor/i18n/format";
import { localeNames, type Locale } from "./editor/i18n/locales";
import { validateContentLocales, validateContentLocale } from "./manifest/content-locales";
import { effectiveSearchScope } from "./manifest/search";
import { validateFieldFormat } from "./field-format";

export interface ContentLocalesConfig {
  defaultLocale: string;
  locales: { code: string; label: string }[];
}

export type SearchScope = "all" | "currentLocale";

export interface SiteLink {
  label: string;
  href: string;
}

export interface RigelConfig {
  copyDir: string;
  mediaDir?: string;
  maxFileSize?: number;
  imageProcessing?: Partial<ImageProcessing>;
  preview?: import("./preview").PreviewConfig;
  backend: "local" | "github" | "demo";
  jsonOutput?: JsonOutput;
  demo?: boolean;
  languages?: Locale[];
  contentLocales?: ContentLocalesConfig;
  search?: { scope: SearchScope };
  extensions?: string[];
  collections?: CollectionConfig[];
  menus?: { folder: string; maxDepth?: number };
  schema?: Schema;
  sidebar?: SidebarEntry[];
  siteLinks?: SiteLink[];
  repo?: string;
  branch?: string;
  publishBranch?: string;
  repoRoot?: string;
  authOrigin?: string;
  apiOrigin?: string;
  appSlug?: string;
  users?: string[];
}

export interface CollectionConfig {
  name: string;
  locale?: string;
  label?: string;
  listTitle?: string;
  folder: string;
  fields: CollectionField[];
  columns?: string[];
}

const DEFAULTS: Pick<RigelConfig, "copyDir" | "backend"> = {
  copyDir: "src/content/copy",
  backend: "local",
};

export function parseConfig(options: Partial<RigelConfig> = {}): RigelConfig {
  const cfg = { ...DEFAULTS, ...options };
  if (!["local", "github", "demo"].includes(cfg.backend)) throw new Error("rigel: backend must be local, github or demo");
  cfg.search = { scope: effectiveSearchScope(cfg.search, undefined) };
  if (cfg.imageProcessing !== undefined) {
    const value = cfg.imageProcessing;
    const normalized = imageProcessingOptions(value);
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !Object.hasOwn(normalized, key) || value[key as keyof ImageProcessing] !== normalized[key as keyof ImageProcessing])) throw new Error("rigel: invalid imageProcessing options");
  }
  cfg.imageProcessing = imageProcessingOptions(cfg.imageProcessing);
  if (cfg.contentLocales !== undefined) {
    validateContentLocales(cfg.contentLocales);
    cfg.contentLocales = { ...cfg.contentLocales, locales: cfg.contentLocales.locales.map(locale => ({ ...locale })) };
  }
  for (const type of cfg.schema?.documents ?? []) validateContentLocale(type.locale, cfg.contentLocales, type.name);
  for (const collection of cfg.collections ?? []) validateContentLocale(collection.locale, cfg.contentLocales, collection.name);
  if (cfg.extensions === undefined) cfg.extensions = [];
  if (!Array.isArray(cfg.extensions) || Array.from(cfg.extensions).some(module => typeof module !== "string" || !module.startsWith("./") || !module.slice(2).split("/").every(part => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part) && part !== "node_modules" && part !== "." && part !== "..")) || new Set(cfg.extensions).size !== cfg.extensions.length) throw new Error("rigel: extensions must be unique explicit ./module paths inside the site project");
  cfg.extensions = [...cfg.extensions];
  if (cfg.languages === undefined) cfg.languages = ["en", "fr"];
  if (!Array.isArray(cfg.languages) || Array.from(cfg.languages).some(language => typeof language !== "string" || !Object.hasOwn(localeNames, language))) throw new Error("rigel: languages must be an array of supported locale codes");
  cfg.languages = [...new Set<Locale>(["en", ...cfg.languages])];
  if (cfg.maxFileSize === undefined) cfg.maxFileSize = DEFAULT_MAX_FILE_SIZE;
  if (!Number.isSafeInteger(cfg.maxFileSize) || cfg.maxFileSize <= 0) throw new Error("rigel: maxFileSize must be a positive integer in bytes");
  if (cfg.jsonOutput === undefined) cfg.jsonOutput = "pretty";
  if (cfg.jsonOutput !== "pretty" && cfg.jsonOutput !== "minified") throw new Error("rigel: jsonOutput must be pretty or minified");
  if (cfg.demo === undefined) cfg.demo = true;
  if (typeof cfg.demo !== "boolean") throw new Error("rigel: demo must be boolean");
  if (cfg.preview) {
    cfg.preview = { ...cfg.preview };
    if (cfg.preview.formats !== undefined) {
      const formats = cfg.preview.formats;
      if (!formats || typeof formats !== "object" || Array.isArray(formats) || ![Object.prototype, null].includes(Object.getPrototypeOf(formats))) throw new Error("rigel: preview formats must be a plain named object");
      for (const [name, format] of Object.entries(formats)) {
        if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(name) || ["__proto__", "constructor", "prototype"].includes(name)) throw new Error("rigel: invalid preview format name");
        validateFieldFormat(format);
      }
      cfg.preview.formats = structuredClone(formats);
    }
    for (const key of ["liveUrl", "draftUrl"] as const) if (cfg.preview[key] !== undefined) cfg.preview[key] = previewBaseUrl(cfg.preview[key]);
    for (const mappings of [cfg.preview.pages, cfg.preview.documents, cfg.preview.collections]) {
      for (const mapping of Object.values(mappings ?? {})) {
        if (mapping && typeof mapping === "object" && mapping.template !== undefined && !previewRoute(mapping.template, true)) throw new Error("rigel: preview template must be a static root-relative path; only /rigel/preview/ is allowed inside the CMS");
      }
    }
  }
  if (cfg.mediaDir !== undefined && (typeof cfg.mediaDir !== "string" || !cfg.mediaDir.split("/").every(part => /^[a-zA-Z0-9_-][a-zA-Z0-9_. -]*$/.test(part)))) throw new Error("rigel: mediaDir must be a relative folder inside publicDir");
  if (cfg.backend === "github") {
    if (typeof cfg.repo !== "string" || !/^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\/[a-zA-Z0-9_.-]+$/.test(cfg.repo) || [".", ".."].includes(cfg.repo.split("/")[1])) throw new Error("rigel: github backend requires `repo: owner/name`");
    cfg.branch ??= "drafts";
    cfg.publishBranch ??= "main";
    cfg.repoRoot ??= "";
    cfg.authOrigin ??= "https://auth.rigelcms.dev";
    cfg.apiOrigin ??= "https://api.github.com";
    cfg.appSlug ??= "rigel-cms";
    const safePath = (value: unknown): value is string => typeof value === "string" && value.split("/").every(part => /^[a-zA-Z0-9_-][a-zA-Z0-9_. -]*$/.test(part));
    for (const folder of [cfg.copyDir, ...(cfg.repoRoot === "" ? [] : [cfg.repoRoot]), ...(cfg.collections ?? []).map(c => c.folder), ...(cfg.schema?.documents ?? []).map(d => d.folder)]) if (!safePath(folder)) throw new Error("rigel: github content paths must be safe relative folders");
    for (const branch of [cfg.branch, cfg.publishBranch]) if (typeof branch !== "string" || !branch || /[\s~^:?*\[\\\x00-\x1f\x7f]/.test(branch) || branch.includes("..") || branch.includes("@{") || branch.split("/").some(part => !part || part.startsWith(".") || part.endsWith(".") || part.endsWith(".lock")) || branch === "@" || branch.startsWith("-")) throw new Error("rigel: invalid github branch");
    if (cfg.branch === cfg.publishBranch) throw new Error("rigel: drafts branch must differ from publishBranch");
    if (typeof cfg.appSlug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cfg.appSlug)) throw new Error("rigel: invalid github appSlug");
    const origin = (value: string, key: "authOrigin" | "apiOrigin") => {
      try {
        const url = new URL(value);
        if (url.username || url.password || url.search || url.hash || url.pathname !== "/" || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) throw new Error();
        return url.origin;
      } catch { throw new Error(`rigel: ${key} must be an HTTPS origin (HTTP is allowed on loopback)`); }
    };
    cfg.authOrigin = origin(cfg.authOrigin, "authOrigin");
    cfg.apiOrigin = origin(cfg.apiOrigin, "apiOrigin");
  }
  if (cfg.menus !== undefined) {
    const menus = cfg.menus;
    if (!menus || typeof menus.folder !== "string" || !menus.folder.split("/").every((part) => /^[a-zA-Z0-9_-][a-zA-Z0-9_. -]*$/.test(part)))
      throw new Error("rigel: menus.folder must be a relative folder inside the site root");
    const maxDepth = menus.maxDepth === undefined ? 3 : menus.maxDepth;
    if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 10)
      throw new Error("rigel: menus.maxDepth must be an integer from 1 to 10");
    cfg.menus = { folder: menus.folder, maxDepth };
  }
  if (cfg.schema !== undefined) {
    const declared = validateSchema(cfg.schema);
    const schema = cfg.demo ? declared : validateSchema({ ...declared, documents: declared.documents.filter(type => !type.demo) });
    cfg.schema = { ...schema, documents: schema.documents.map(type => {
      if (type.shared) return type;
      const fields = withSeoFields(type.fields);
      if (!fields.some(field => field.key === "draft")) fields.push({ key: "draft", label: systemMessage("defaults.draft"), labelKey: "defaults.draft", type: "boolean" });
      return { ...type, fields };
    }) };
  }
  if (cfg.collections) cfg.collections = cfg.collections.map(collection => ({ ...collection, fields: withSeoFields(collection.fields) }));
  for (const collection of cfg.collections ?? []) {
    for (const field of collection.fields) {
      if (field.group !== undefined && !["page", "content", "seo"].includes(field.group)) throw new Error(`rigel: ${collection.name}.${field.key}: group must be page, content or seo`);
      if (field.required !== undefined && typeof field.required !== "boolean") throw new Error(`rigel: ${collection.name}.${field.key}: required must be boolean`);
      if (field.type !== "reference") continue;
      if (field.multiple !== undefined && typeof field.multiple !== "boolean") throw new Error(`rigel: ${collection.name}.${field.key}: multiple must be boolean`);
      if ((field.to !== undefined ? 1 : 0) + (field.options !== undefined ? 1 : 0) !== 1) throw new Error(`rigel: ${collection.name}.${field.key}: reference requires either to or options`);
      if (field.to !== undefined && !cfg.schema?.documents.some(type => type.name === field.to)) throw new Error(`rigel: ${collection.name}.${field.key}: unknown reference target`);
      if (field.options !== undefined) {
        if (!Array.isArray(field.options) || field.options.some(option => !option || typeof option.value !== "string" || !option.value.trim() || typeof option.label !== "string" || !option.label.trim() || ["photo", "description", "email", "url"].some(key => key in option && typeof option[key as keyof typeof option] !== "string")) || new Set(field.options.map(option => option.value)).size !== field.options.length) throw new Error(`rigel: ${collection.name}.${field.key}: invalid reference options`);
      }
    }
  }
  if (cfg.sidebar !== undefined) validateSidebar(cfg.sidebar);
  if (cfg.siteLinks !== undefined) {
    if (!Array.isArray(cfg.siteLinks) || Array.from(cfg.siteLinks).some(link => {
      if (!link || typeof link.label !== "string" || !link.label.trim() || typeof link.href !== "string" || !safePreviewUrl(link.href)) return true;
      try {
        if (/^[a-z][a-z\d+.-]*:/i.test(link.href) && !/^https?:\/\//i.test(link.href)) return true;
        const url = new URL(link.href, "https://rigel.invalid/");
        return !!(url.username || url.password) || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)));
      } catch { return true; }
    })) throw new Error("rigel: siteLinks must be an array of label and safe relative or HTTPS href links (HTTP allowed on loopback)");
    cfg.siteLinks = cfg.siteLinks.map(({ label, href }) => ({ label, href }));
  }

  return cfg;
}
