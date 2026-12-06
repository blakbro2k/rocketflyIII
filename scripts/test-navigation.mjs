import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// The static frontend is served as ES modules, without a Node package or DOM dependency.
const source = await readFile(new URL("../src/main/resources/static/navigation.js", import.meta.url), "utf8");
const { navigationLink } = await import(`data:text/javascript,${encodeURIComponent(source)}`);

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
  }
  append(...children) { this.children.push(...children); }
  setAttribute(name, value) { this.attributes[name] = value; }
}
globalThis.document = { createElement: name => new Element(name) };

test("navigation uses a native link with a decorative chevron and intact destination", () => {
  const href = "account.html?id=42&month=2026-11";
  const link = navigationLink("Checking & Savings", href, "nav-link nav-row-link");
  assert.equal(link.tagName, "a");
  assert.equal(link.href, href);
  assert.equal(link.className, "nav-link nav-row-link");
  assert.equal(link.children[0].textContent, "Checking & Savings");
  assert.equal(link.children[1].attributes["aria-hidden"], "true");
  assert.equal(link.children[1].className, "nav-chevron");
});

test("labels are inserted as text, not HTML", () => {
  const link = navigationLink("<Example>", "/display.html");
  assert.equal(link.className, "nav-link");
  assert.equal(link.children[0].textContent, "<Example>");
  assert.equal(link.children[0].innerHTML, undefined);
});
