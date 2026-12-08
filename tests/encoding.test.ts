import assert from "node:assert/strict";
import test from "node:test";
import { decodeResponseText } from "../src/encoding";

const encode = (text: string) => new TextEncoder().encode(text).buffer;

test("decodes UTF-8 responses without mojibaking Chinese", () => {
  assert.equal(decodeResponseText(encode("书名与章节内容")), "书名与章节内容");
  assert.equal(
    decodeResponseText(encode("书名与章节内容"), "text/html; charset=utf-8"),
    "书名与章节内容"
  );
});

test("uses the response charset for GBK and GB18030 content", () => {
  const gbkChinese = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]);
  assert.equal(decodeResponseText(gbkChinese.buffer, "text/html; charset=gbk"), "中文");
  assert.equal(decodeResponseText(gbkChinese.buffer, "text/html; charset=gb2312"), "中文");
  assert.equal(decodeResponseText(gbkChinese.buffer, "text/html; charset=gb18030"), "中文");
});

test("detects charset in an HTML meta tag", () => {
  const prefix = new TextEncoder().encode('<meta http-equiv="Content-Type" content="text/html; charset=gb2312">');
  const bytes = new Uint8Array(prefix.length + 4);
  bytes.set(prefix);
  bytes.set([0xd6, 0xd0, 0xce, 0xc4], prefix.length);
  assert.equal(decodeResponseText(bytes.buffer), '<meta http-equiv="Content-Type" content="text/html; charset=gb2312">中文');
});

test("falls back to GBK only when undeclared data is not valid UTF-8", () => {
  assert.equal(decodeResponseText(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]).buffer), "中文");
});

test("honors a UTF-8 byte order mark", () => {
  const content = new TextEncoder().encode("中文");
  const bytes = new Uint8Array(content.length + 3);
  bytes.set([0xef, 0xbb, 0xbf]);
  bytes.set(content, 3);
  assert.equal(decodeResponseText(bytes.buffer), "中文");
});
