import type { MenuDocument } from "./menu";

export type CopyField =
  | { key: string; type: "string"; label: string; placeholder?: string }
  | { key: string; type: "text"; label: string }
  | { key: string; type: "markdown"; label: string }
  | { key: string; type: "image"; label: string }
  | { key: string; type: "list"; label: string; item: { fields: CopyField[] } };

export interface CopyGroup {
  id: string;
  label: string;
  fields: CopyField[];
}

export interface CopyPage {
  slug: string;
  locale?: string;
  label: string;
  shared?: boolean;
  category?: string;
  groups: CopyGroup[];
  values: Record<string, Record<string, unknown>>;
}

export interface GitHubBackendConfig {
  repo: string;
  branch: string;
  publishBranch: string;
  repoRoot: string;
  authOrigin: string;
  apiOrigin?: string;
  appSlug: string;
  copyDir: string;
  publicDir?: string;
  mediaDir?: string;
  maxFileSize?: number;
  jsonOutput?: import("../json-output").JsonOutput;
  collections: { name: string; folder: string }[];
  menus?: { folder: string; maxDepth: number };
}

export interface Manifest {
  recoveryScope?: string;
  contentLocales?: import("../config").ContentLocalesConfig;
  search?: { scope: import("../config").SearchScope };
  backend?: "github" | "demo";
  github?: GitHubBackendConfig;
  sidebar?: import("./navigation").SidebarEntry[];
  siteLinks?: import("../config").SiteLink[];
  preview?: import("../preview").PreviewConfig;
  pages: CopyPage[];
  collections?: ManifestCollection[];
  menus?: { maxDepth: number; entries: MenuDocument[] };
  schema?: import("../schema/types").Schema;
  documents?: import("../schema/types").ContentDocument[];
  contentIndex?: { state: "pending" | "indexing" | "complete" | "error"; error?: string };
}

export interface CollectionField {
  key: string;
  label: string;
  labelKey?: string;
  group?: "page" | "content" | "seo";
  type: "string" | "text" | "boolean" | "date" | "tags" | "markdown" | "image" | "reference";
  to?: string;
  multiple?: boolean;
  required?: boolean;
  options?: import("./references").ReferenceOption[];
}

export interface CollectionPost {
  slug: string;
  frontmatter: Record<string, unknown>;
  body?: import("../article-body").ArticleBody;
}

export interface ManifestCollection {
  storageSlugs?: string[];
  index?: { state: "pending" | "indexing" | "complete" | "error"; loaded: number; total: number; error?: string };
  name: string;
  locale?: string;
  label: string;
  listTitle?: string;
  fields: CollectionField[];
  columns?: string[];
  posts: CollectionPost[];
}

export function defineCopy(page: CopyPage): CopyPage {
  return page;
}