import assert from "node:assert/strict";
import test from "node:test";
import {
  parseBookInfo,
  parseChapterContent,
  parseSearchResults,
  parseToc
} from "../src/legado-parser";
import { BUILTIN_SOURCES, type LegadoSourceRule } from "../src/builtin-sources";

const source: LegadoSourceRule = {
  bookSourceUrl: "https://example.test/",
  bookSourceName: "test"
};

test("parses HTML attributes and Legado chained list selectors", () => {
  const html = `
    <meta property="book_name" content="Novel">
    <ul id="chapters">
      <li><a href="/first">First</a></li>
      <li><a href="/middle">Middle</a></li>
      <li><a href="/last">Last</a></li>
    </ul>`;

  const book = parseBookInfo(html, {
    ...source,
    ruleBookInfo: { name: "[property$=book_name]@content" }
  }, "https://example.test/book");
  const chapters = parseToc(html, {
    ...source,
    ruleToc: {
      chapterList: "id.chapters@tag.a[-1,0]",
      chapterName: "text",
      chapterUrl: "href"
    }
  }, "https://example.test/book");

  assert.equal(book.title, "Novel");
  assert.deepEqual(chapters.map(chapter => chapter.title), ["Last", "First"]);
  assert.deepEqual(chapters.map(chapter => chapter.url), [
    "https://example.test/last",
    "https://example.test/first"
  ]);
});

test("implements Legado concatenation, fallback, and interleaving operators", () => {
  const html = `
    <div class="book">
      <h2>Title</h2>
      <a href="/title">Book</a>
      <span class="left">L1</span><span class="left">L2</span>
      <span class="right">R1</span><span class="right">R2</span>
      <table><tr><td>Fantasy</td><td>Complete</td></tr></table>
    </div>`;
  const results = parseSearchResults(html, {
    ...source,
    ruleSearch: {
      bookList: "class.book",
      name: "h2@text",
      bookUrl: "a@href",
      kind: "td.0@text&&td.1@text"
    }
  }, "https://example.test/search");
  const fallback = parseSearchResults(html, {
    ...source,
    ruleSearch: {
      bookList: "class.book",
      name: "h2@text",
      bookUrl: "a@href",
      kind: "td.9@text||td.1@text"
    }
  }, "https://example.test/search");
  const interleaved = parseSearchResults(html, {
    ...source,
    ruleSearch: {
      bookList: "class.book",
      name: "h2@text",
      bookUrl: "a@href",
      kind: "span.left@text%%span.right@text"
    }
  }, "https://example.test/search");

  assert.equal(results[0].kind, "Fantasy\nComplete");
  assert.equal(fallback[0].kind, "Complete");
  assert.equal(interleaved[0].kind, "L1\nR1\nL2\nR2");
});

test("textNodes returns direct text nodes without descendant text", () => {
  const content = parseChapterContent(`
    <div id="content">Before <a>nested link text</a> after enough chapter text to keep this above the fallback threshold.</div>`,
  {
    ...source,
    ruleContent: { content: "id.content@textNodes" }
  });

  assert.match(content, /Before/);
  assert.match(content, /after enough chapter text/);
  assert.doesNotMatch(content, /nested link text/);
});

test("supports JSONPath bracket properties, filters, and regular-expression predicates", () => {
  const json = JSON.stringify({
    items: [
      { title: "Short", price: 5, url: "/short" },
      { title: "Keep One", price: 10, url: "/one" },
      { title: "Keep Two", price: 20, url: "/two" }
    ]
  });
  const results = parseSearchResults(json, {
    ...source,
    ruleSearch: {
      bookList: "$['items'][?(@.price >= 10)]",
      name: "$.title",
      bookUrl: "$.url"
    }
  }, "https://example.test/search");
  const regexResults = parseSearchResults(json, {
    ...source,
    ruleSearch: {
      bookList: "$.items[?(@.title =~ /Keep/i)]",
      name: "$.title",
      bookUrl: "$.url"
    }
  }, "https://example.test/search");

  assert.deepEqual(results.map(book => book.title), ["Keep One", "Keep Two"]);
  assert.deepEqual(regexResults.map(book => book.title), ["Keep One", "Keep Two"]);
});

test("supports XPath list selection, relative fields, and URL attributes", () => {
  const chapters = parseToc(`
    <ul>
      <li><a href="/first">First chapter</a></li>
      <li><a href="/second">Second chapter</a></li>
    </ul>`, {
    ...source,
    ruleToc: {
      chapterList: "@XPath://li",
      chapterName: "@XPath:./a/text()",
      chapterUrl: "@XPath:./a/@href"
    }
  }, "https://example.test/book");

  assert.deepEqual(chapters.map(chapter => chapter.title), ["First chapter", "Second chapter"]);
  assert.deepEqual(chapters.map(chapter => chapter.url), [
    "https://example.test/first",
    "https://example.test/second"
  ]);
});

test("returns a clear error for dynamic JS rules in the Worker parser", () => {
  assert.throws(() => parseSearchResults("<div><a href='/book'>Book</a></div>", {
    ...source,
    ruleSearch: {
      bookList: "div",
      name: "@js:result",
      bookUrl: "a@href"
    }
  }, "https://example.test/search"), /JavaScript and network-backed Legado rules are not supported/);

  assert.throws(() => parseSearchResults(JSON.stringify([{ title: "Book" }]), {
    ...source,
    ruleSearch: { name: "@js:result" }
  }, "https://example.test/search"), /JavaScript and network-backed Legado rules are not supported/);

  assert.throws(() => parseToc(JSON.stringify({ chapters: [] }), {
    ...source,
    ruleToc: { chapterList: "@js:result" }
  }, "https://example.test/book"), /JavaScript and network-backed Legado rules are not supported/);
});

test("preserves the built-in QQ chapter URL rule adapter", () => {
  const qqSource = BUILTIN_SOURCES.find(item => item.bookSourceUrl.startsWith("https://so.html5.qq.com"));
  if (!qqSource) throw new Error("The built-in QQ source must be configured");

  const chapters = parseToc(JSON.stringify({
    data: { rows: [{ serialID: "17", serialName: "Chapter 17" }] }
  }), qqSource, "https://novel.html5.qq.com/book?bookId=42");

  assert.equal(chapters.length, 1);
  assert.equal(chapters[0].title, "Chapter 17");
  assert.match(chapters[0].url, /^https:\/\/novel\.html5\.qq\.com\/be-api\/content\/ads-read,/);
});
