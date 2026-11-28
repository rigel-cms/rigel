import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import schema from "../../../tests/fixtures/site/src/content/schema";
import { validateDocument } from "../../schema/validate";
import type { ContentDocument } from "../../schema/types";
import { blankItem, fieldRevert, insertItemCopy, restoreSection, sectionLabel } from "./schema-edit";

test("pastes independent sections at the chosen position but keeps their references", () => {
  const source = { _key: "source", _type: "grid", cards: [{ _key: "card", title: "Summer sale", author: { _ref: "author:alex" } }] };
  const destination = [{ ...source, _key: "intro" }, { ...source, _key: "footer" }];
  const result = insertItemCopy(destination, 1, source);
  const pasted = result[1], another = insertItemCopy([], 0, source)[0];
  expect(result.map(s => s._key)).toEqual(["intro", pasted._key, "footer"]);
  expect(new Set([source._key, pasted._key, another._key]).size).toBe(3);
  expect(new Set([source, pasted, another].map(s => s.cards[0]._key)).size).toBe(3);
  expect(pasted.cards[0].author._ref).toBe("author:alex");
  pasted.cards[0].title = "Autumn sale";
  expect(source.cards[0].title).toBe("Summer sale");
  expect(destination.map(s => s._key)).toEqual(["intro", "footer"]);
});

test("structure labels prefer the draft heading and only use declared plain text", () => {
  expect(sectionLabel(schema, { _type: "hero", title: "Summer\n sale" })).toBe("Hero · Summer sale");
  expect(sectionLabel(schema, { _type: "pageIntro", eyebrow: "Studio", title: "About" })).toBe("Page introduction · About");
  expect(sectionLabel(schema, { _type: "wideImage", image: "/cover.jpg", alt: "Blue sky" })).toBe("Wide image · Blue sky");
  expect(sectionLabel(schema, { _type: "cta", title: "Not a declared field", callout: { _ref: "callout:studio" } })).toBe("Call to action");
});

test("restores the removed draft section between its siblings without replacing their edits", () => {
  const section = { _key: "hero", title: "Edited before removal", cards: [{ _key: "card" }] };
  const current = [{ _key: "first", title: "Edited after removal" }, { _key: "last" }];
  expect(restoreSection(current, { section, index: 1 })).toEqual([current[0], section, current[1]]);
  expect(current).toHaveLength(2);
});

test("reverts one field against its saved item, keeping other edits and their order", () => {
  const saved = { cards: [{ _key: "a", title: "A" }, { _key: "b", title: "B" }] };
  const draft = { cards: [{ _key: "b", title: "Edited B", note: "draft" }, { _key: "a", title: "Edited A" }] };
  expect(fieldRevert(draft, null, "cards.b.title")).toBeUndefined();
  fieldRevert(draft, saved, "cards.b.title")?.();
  expect(draft.cards).toEqual([{ _key: "b", title: "B", note: "draft" }, { _key: "a", title: "Edited A" }]);
  expect(fieldRevert(draft, saved, "cards.b.title")).toBeUndefined();
  fieldRevert(draft, saved, "cards.b.note")?.();
  expect(Object.hasOwn(draft.cards[0], "note")).toBe(false);
});

test("reverts fields in an optional object without leaving an empty object behind", () => {
  const saved = { title: "Original" };
  const draft = { ...saved, seo: { title: "One", description: "Two" } };
  fieldRevert(draft, saved, "seo.title")?.();
  expect(draft.seo).toEqual({ description: "Two" });
  fieldRevert(draft, saved, "seo.description")?.();
  expect(draft).toEqual(saved);
});

const documents: ContentDocument[] = schema.documents.filter(def => ["logoSet", "callout"].includes(def.name)).flatMap(def =>
  readdirSync(`tests/fixtures/site/${def.folder}`).filter(file => file.endsWith(".json")).map(file => {
    const slug = file.slice(0, -5);
    return { id: `${def.name}:${slug}`, type: def.name, slug, data: JSON.parse(readFileSync(`tests/fixtures/site/${def.folder}/${file}`, "utf8")) };
  }),
);

test.each(schema.objects.filter(def => def.type === "section"))("$name starts with valid, independent content", def => {
  const section: Record<string, unknown> = { ...blankItem(def.fields), _type: def.name };
  const page = { _type: "page", title: "New page", sections: [section] };
  expect(() => validateDocument(schema, "page", "test", page, documents)).not.toThrow();
  const other: Record<string, unknown> = { ...blankItem(def.fields), _type: def.name };
  expect(other._key).not.toBe(section._key);
  for (const field of def.fields.filter(field => field.initialValue !== undefined)) {
    const normalize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, child) => key === "_key" ? undefined : child));
    expect(normalize(section[field.key])).toEqual(normalize(field.initialValue));
  }
});

test("array defaults receive fresh keys without mutating their declaration", () => {
  const fields = [{ key: "items", label: "Items", type: "array" as const, initialValue: [{ _key: "starter", title: "New item" }] }];
  const first = blankItem(fields).items as { _key: string; title: string }[];
  const second = blankItem(fields).items as { _key: string; title: string }[];
  expect(first[0]._key).not.toBe(second[0]._key);
  first[0].title = "Edited";
  expect(second[0].title).toBe("New item");
  expect(fields[0].initialValue).toEqual([{ _key: "starter", title: "New item" }]);
});

test("clearing required starter content still fails validation", () => {
  const def = schema.objects.find(def => def.name === "pageIntro")!;
  const section = { ...blankItem(def.fields), _type: def.name, title: "" };
  expect(() => validateDocument(schema, "page", "test", { title: "New page", sections: [section] }, documents)).toThrow(/title: required/);
});
