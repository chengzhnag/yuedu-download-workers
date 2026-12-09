import { DurableObject } from "cloudflare:workers";
import { Hono } from "hono";
import { BUILTIN_SOURCES, LegadoSourceRule } from "./builtin-sources";
import {
  parseSearchResults,
  parseBookInfo,
  parseToc,
  parseChapterContent,
  resolveUrl,
  BookSearchResult
} from "./legado-parser";
import { APP_PAGES } from "./page-routes";
import { decodeResponseText } from "./encoding";

const SESSION_COOKIE = "yuedu_session";
const SESSION_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
const textEncoder = new TextEncoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}

async function getSessionKey(password: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(password),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function createSessionToken(password: string): Promise<string> {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_LIFETIME_SECONDS;
  const nonce = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  const payload = `${expiresAt}.${nonce}`;
  const encodedPayload = bytesToBase64Url(textEncoder.encode(payload));
  const signature = await crypto.subtle.sign("HMAC", await getSessionKey(password), textEncoder.encode(payload));
  return `${encodedPayload}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

async function hasValidSession(request: Request, password: string): Promise<boolean> {
  const cookieHeader = request.headers.get("Cookie") || "";
  const sessionCookie = cookieHeader
    .split(";")
    .map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(`${SESSION_COOKIE}=`));
  if (!sessionCookie) return false;

  const token = sessionCookie.slice(SESSION_COOKIE.length + 1);
  const [encodedPayload, encodedSignature, extra] = token.split(".");
  if (!encodedPayload || !encodedSignature || extra !== undefined) return false;

  try {
    const payload = new TextDecoder().decode(base64UrlToBytes(encodedPayload));
    const [expiresAtText, nonce, payloadExtra] = payload.split(".");
    const expiresAt = Number(expiresAtText);
    if (
      !Number.isSafeInteger(expiresAt) ||
      expiresAt <= Math.floor(Date.now() / 1000) ||
      !nonce ||
      payloadExtra !== undefined
    ) {
      return false;
    }

    return await crypto.subtle.verify(
      "HMAC",
      await getSessionKey(password),
      base64UrlToBytes(encodedSignature),
      textEncoder.encode(payload)
    );
  } catch {
    return false;
  }
}

function jsonResponse(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = textEncoder.encode(left);
  const rightBytes = textEncoder.encode(right);
  let difference = leftBytes.length ^ rightBytes.length;
  const length = Math.max(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (leftBytes[index] || 0) ^ (rightBytes[index] || 0);
  }
  return difference === 0;
}

function hasSameOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === url.origin;
  } catch {
    return false;
  }
}

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, character => {
    const entities: Record<string, string> = {
      "<": "&lt;",
      ">": "&gt;",
      "&": "&amp;",
      "'": "&apos;",
      "\"": "&quot;"
    };
    return entities[character];
  });
}

export class App extends DurableObject {
  private app = new Hono();
  private initialized = false;
  private processingDownloads = new Map<string, Promise<void>>();

  constructor(ctx: any, env: any) {
    super(ctx, env);
    this.setupRoutes();
  }

  private initDatabase() {
    if (this.initialized) return;

    if (!this.ctx?.storage?.sql) {
      console.warn("this.ctx.storage.sql is missing; database initialization was skipped.");
      this.initialized = true;
      return;
    }

    try {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS book_sources (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          group_name TEXT,
          url TEXT NOT NULL,
          type INTEGER DEFAULT 0,
          enabled INTEGER DEFAULT 1,
          weight INTEGER DEFAULT 0,
          rule_json TEXT NOT NULL,
          is_builtin INTEGER DEFAULT 0,
          created_at INTEGER,
          updated_at INTEGER
        )
      `);

      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS bookshelf (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          author TEXT,
          cover_url TEXT,
          intro TEXT,
          source_id TEXT,
          book_url TEXT NOT NULL,
          toc_url TEXT,
          last_chapter_title TEXT,
          current_chapter_index INTEGER DEFAULT 0,
          current_chapter_title TEXT,
          current_scroll_position REAL DEFAULT 0,
          total_chapters INTEGER DEFAULT 0,
          updated_at INTEGER,
          created_at INTEGER
        )
      `);

      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS download_history (
          id TEXT PRIMARY KEY,
          book_id TEXT,
          book_title TEXT NOT NULL,
          author TEXT,
          source_name TEXT,
          source_id TEXT,
          book_url TEXT,
          total_chapters INTEGER DEFAULT 0,
          downloaded_chapters INTEGER DEFAULT 0,
          status TEXT DEFAULT 'pending',
          file_size INTEGER DEFAULT 0,
          created_at INTEGER,
          completed_at INTEGER
        )
      `);

      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS download_chapters (
          id TEXT PRIMARY KEY,
          download_id TEXT NOT NULL,
          chapter_index INTEGER NOT NULL,
          chapter_title TEXT NOT NULL,
          chapter_url TEXT NOT NULL,
          content TEXT,
          status TEXT DEFAULT 'pending',
          updated_at INTEGER
        )
      `);

      this.seedBuiltinSources();
      this.initialized = true;
    } catch (err) {
      console.error("Database initialization error:", err);
      throw err;
    }
  }

  private seedBuiltinSources() {
    const now = Date.now();
    const retiredBuiltinUrls = [
      "https://www.bi77.com",
      "https://www.xbiqugu.net",
      "https://www.dingdian33.com",
      "https://www.69shuba.com",
      "https://www.deqixs.com",
      "https://api.legado-sample.local"
    ];
    for (const url of retiredBuiltinUrls) {
      this.ctx.storage.sql.exec(`DELETE FROM book_sources WHERE id = ? AND is_builtin = 1`, url);
    }

    for (const src of BUILTIN_SOURCES) {
      this.ctx.storage.sql.exec(
        `INSERT OR IGNORE INTO book_sources (id, name, group_name, url, type, enabled, weight, rule_json, is_builtin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        src.bookSourceUrl,
        src.bookSourceName,
        src.bookSourceGroup || "默认",
        src.bookSourceUrl,
        src.bookSourceType || 0,
        src.enabled !== false ? 1 : 0,
        src.weight || 0,
        JSON.stringify(src),
        1,
        now,
        now
      );
    }
  }

  private async fetchPage(url: string, sourceHeaders?: any, requestInit: RequestInit = {}): Promise<string> {
    const requestOptionsStart = url.indexOf(",{");
    if (requestOptionsStart !== -1) {
      const requestOptions = JSON.parse(url.slice(requestOptionsStart + 1)) as RequestInit;
      url = url.slice(0, requestOptionsStart);
      requestInit = {
        ...requestOptions,
        ...requestInit,
        headers: {
          ...(requestOptions.headers as Record<string, string> | undefined),
          ...(requestInit.headers as Record<string, string> | undefined)
        }
      };
    }

    const headers: Record<string, string> = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"
    };

    if (sourceHeaders) {
      if (typeof sourceHeaders === "string") {
        try {
          const parsed = JSON.parse(sourceHeaders);
          Object.assign(headers, parsed);
        } catch (e) {}
      } else if (typeof sourceHeaders === "object") {
        Object.assign(headers, sourceHeaders);
      }
    }

    if (requestInit.headers) {
      new Headers(requestInit.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }

    const res = await fetch(url, { ...requestInit, headers, redirect: "follow" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }

    const buffer = await res.arrayBuffer();
    return decodeResponseText(buffer, res.headers.get("content-type") || "");
  }

  private async fetchSearchPage(
    source: LegadoSourceRule,
    keyword: string,
    timeoutMs = 0,
    parentSignal?: AbortSignal
  ): Promise<{ html: string; url: string }> {
    const searchRule = source.searchUrl || "";
    const optionsStart = searchRule.indexOf(",{");
    const urlTemplate = optionsStart === -1 ? searchRule : searchRule.slice(0, optionsStart);
    const requestOptions = optionsStart === -1
      ? {}
      : JSON.parse(searchRule.slice(optionsStart + 1)) as { method?: string; body?: string; headers?: Record<string, string> };
    const url = resolveUrl(urlTemplate.replaceAll("{{key}}", encodeURIComponent(keyword)), source.bookSourceUrl);
    const method = (requestOptions.method || "GET").toUpperCase();
    const body = requestOptions.body?.replaceAll("{{key}}", encodeURIComponent(keyword));
    const headers = { ...(requestOptions.headers || {}) };

    if (body && method !== "GET" && !Object.keys(headers).some(name => name.toLowerCase() === "content-type")) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }

    const signals = [
      ...(timeoutMs > 0 ? [AbortSignal.timeout(timeoutMs)] : []),
      ...(parentSignal ? [parentSignal] : [])
    ];
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    const html = await this.fetchPage(url, source.header, {
      method,
      ...(body && method !== "GET" ? { body } : {}),
      headers,
      ...(signal ? { signal } : {})
    });
    return { html, url };
  }

  private setupRoutes() {
    this.app.onError((err, c) => {
      console.error("Hono error:", err);
      return c.json(
        {
          ok: false,
          error: err.message || String(err),
          stack: err.stack
        },
        500
      );
    });

    // Middleware to ensure DB is initialized
    this.app.use("*", async (c, next) => {
      const pathname = new URL(c.req.url).pathname;
      if (pathname === "/robots.txt" || pathname === "/sitemap.xml") {
        await next();
        return;
      }

      try {
        this.initDatabase();
      } catch (e: any) {
        console.error("Failed inside middleware initDatabase:", e);
        return c.json({ ok: false, error: "DB Init Failed: " + (e.message || String(e)) }, 500);
      }
      await next();
    });

    this.app.get("/robots.txt", c => {
      return c.body(
        "User-agent: *\nDisallow: /\n",
        200,
        {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=3600"
        }
      );
    });

    this.app.get("/sitemap.xml", c => {
      const urls = APP_PAGES.map(({ path }) => {
        const location = escapeXml(new URL(path, c.req.url).href);
        const priority = path === "/" ? "1.0" : "0.7";
        return `  <url><loc>${location}</loc><changefreq>weekly</changefreq><priority>${priority}</priority></url>`;
      }).join("\n");
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
      return c.body(xml, 200, {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=3600"
      });
    });

    // -------------------------------------------------------------------
    // BOOK SOURCES MANAGEMENT
    // -------------------------------------------------------------------

    // List all sources
    this.app.get("/api/sources", c => {
      const rows = this.ctx.storage.sql
        .exec(`SELECT * FROM book_sources ORDER BY weight DESC, created_at DESC`)
        .toArray();
      const sources = rows.map(r => ({
        ...JSON.parse(r.rule_json as string),
        id: r.id,
        enabled: Boolean(r.enabled),
        weight: r.weight,
        is_builtin: Boolean(r.is_builtin)
      }));
      return c.json({ ok: true, sources });
    });

    // Add or Batch Import Sources
    this.app.post("/api/sources", async c => {
      const body = await c.req.json();
      const now = Date.now();
      let importedCount = 0;

      const items: LegadoSourceRule[] = Array.isArray(body) ? body : [body];

      for (const item of items) {
        if (!item.bookSourceUrl || !item.bookSourceName) continue;
        const id = item.bookSourceUrl;
        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO book_sources (id, name, group_name, url, type, enabled, weight, rule_json, is_builtin, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          item.bookSourceName,
          item.bookSourceGroup || "导入书源",
          item.bookSourceUrl,
          item.bookSourceType || 0,
          item.enabled !== false ? 1 : 0,
          item.weight || 0,
          JSON.stringify(item),
          0,
          now,
          now
        );
        importedCount++;
      }

      return c.json({ ok: true, importedCount });
    });

    this.app.post("/api/sources/bulk-delete", async c => {
      const body = await c.req.json<{ ids?: unknown }>();
      if (
        !Array.isArray(body.ids) ||
        body.ids.length === 0 ||
        !body.ids.every(id => typeof id === "string" && id.trim().length > 0)
      ) {
        return c.json({ ok: false, error: "A non-empty array of source IDs is required" }, 400);
      }

      const ids = [...new Set(body.ids as string[])];
      for (const id of ids) {
        this.ctx.storage.sql.exec(`DELETE FROM book_sources WHERE id = ?`, id);
      }
      return c.json({ ok: true, deletedCount: ids.length });
    });

    // Update single source
    this.app.put("/api/sources/:id", async c => {
      const id = c.req.param("id");
      const body = await c.req.json();
      const now = Date.now();

      const existing = this.ctx.storage.sql
        .exec(`SELECT rule_json FROM book_sources WHERE id = ?`, id)
        .toArray()[0];

      if (!existing) {
        return c.json({ ok: false, error: "Source not found" }, 404);
      }

      const ruleObj = {
        ...JSON.parse(existing.rule_json as string),
        ...body
      };

      this.ctx.storage.sql.exec(
        `UPDATE book_sources SET name = ?, group_name = ?, enabled = ?, weight = ?, rule_json = ?, updated_at = ? WHERE id = ?`,
        ruleObj.bookSourceName,
        ruleObj.bookSourceGroup || "默认",
        ruleObj.enabled ? 1 : 0,
        ruleObj.weight || 0,
        JSON.stringify(ruleObj),
        now,
        id
      );

      return c.json({ ok: true, source: ruleObj });
    });

    // Delete single source
    this.app.delete("/api/sources/:id", c => {
      const id = c.req.param("id");
      this.ctx.storage.sql.exec(`DELETE FROM book_sources WHERE id = ?`, id);
      return c.json({ ok: true });
    });

    // Test a source rule interactively
    this.app.post("/api/sources/test", async c => {
      const { source, testKeyword, testUrl } = await c.req.json<{
        source: LegadoSourceRule;
        testKeyword?: string;
        testUrl?: string;
      }>();

      const debugTimeoutMs = 6000;
      const startTime = Date.now();
      try {
        if (testUrl) {
          const html = await this.fetchPage(testUrl, source.header, {
            signal: AbortSignal.timeout(debugTimeoutMs)
          });
          const chapters = parseToc(html, source, testUrl);
          const bookInfo = parseBookInfo(html, source, testUrl);
          const content = parseChapterContent(html, source);
          const elapsed = Date.now() - startTime;

          return c.json({
            ok: true,
            elapsed,
            type: "url_test",
            bookInfo,
            chaptersCount: chapters.length,
            sampleChapters: chapters.slice(0, 5),
            contentSnippet: content ? content.substring(0, 300) : "无正文匹配"
          });
        } else {
          const keyword = testKeyword || "三国";
          if (!source.searchUrl) {
            return c.json({ ok: false, error: "Search URL rule is empty" });
          }

          const { html, url } = await this.fetchSearchPage(source, keyword, debugTimeoutMs);
          const results = parseSearchResults(html, source, url);
          const elapsed = Date.now() - startTime;

          return c.json({
            ok: true,
            elapsed,
            type: "search_test",
            resultsCount: results.length,
            results: results.slice(0, 10)
          });
        }
      } catch (err: any) {
        const error = err.name === "TimeoutError" || err.name === "AbortError"
          ? `调试请求超时（${debugTimeoutMs / 1000} 秒）`
          : err.message || String(err);
        return c.json({
          ok: false,
          elapsed: Date.now() - startTime,
          error
        });
      }
    });

    this.app.post("/api/sources/validate", async c => {
      const rows = this.ctx.storage.sql
        .exec(`SELECT id, name, rule_json FROM book_sources ORDER BY weight DESC, created_at DESC`)
        .toArray();
      const results = new Array<{
        id: string;
        sourceName: string;
        ok: boolean;
        resultCount: number;
        error?: string;
      }>(rows.length);
      let nextIndex = 0;

      const validateNext = async () => {
        while (nextIndex < rows.length) {
          const index = nextIndex++;
          const row = rows[index];
          const result = {
            id: row.id as string,
            sourceName: row.name as string,
            ok: false,
            resultCount: 0,
            error: ""
          };

          try {
            const source = JSON.parse(row.rule_json as string) as LegadoSourceRule;
            result.sourceName = source.bookSourceName || result.sourceName;
            if (!source.searchUrl) {
              result.error = "未配置搜索规则";
            } else {
              const { html, url } = await this.fetchSearchPage(source, "三国", 5000);
              const matches = parseSearchResults(html, source, url);
              result.resultCount = matches.length;
              if (matches.length > 0) result.ok = true;
              else result.error = "未解析到搜索结果，可能搜索规则已失效";
            }
          } catch (error) {
            result.error = error instanceof Error ? error.message : String(error);
          }

          results[index] = result;
        }
      };

      await Promise.all(Array.from({ length: Math.min(20, rows.length) }, () => validateNext()));
      return c.json({ ok: true, checked: results.length, results });
    });

    // -------------------------------------------------------------------
    // SEARCH NOVELS ACROSS SOURCES
    // -------------------------------------------------------------------

    this.app.get("/api/search", async c => {
      const q = (c.req.query("q") || "").trim();
      const sourceId = c.req.query("sourceId");

      if (!q) {
        return c.json({ ok: true, results: [] });
      }

      // Get sources
      let query = `SELECT * FROM book_sources WHERE enabled = 1 ORDER BY weight DESC`;
      if (sourceId) {
        query = `SELECT * FROM book_sources WHERE id = '${sourceId.replace(/'/g, "''")}' AND enabled = 1`;
      }

      const rows = this.ctx.storage.sql.exec(query).toArray();
      const sources: LegadoSourceRule[] = rows.map(r => JSON.parse(r.rule_json as string));

      const encoder = new TextEncoder();
      const abortController = new AbortController();
      let cancelled = false;
      const stream = new ReadableStream<Uint8Array>({
        start: controller => {
          const send = (event: Record<string, unknown>) => {
            if (!cancelled) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          };

          return (async () => {
            const seen = new Set<string>();
            let total = 0;
            let completed = 0;

            await Promise.all(sources.map(async source => {
              const startTime = Date.now();
              const result: {
                sourceName: string;
                count: number;
                elapsed: number;
                ok: boolean;
                error?: string;
              } = {
                sourceName: source.bookSourceName,
                count: 0,
                elapsed: 0,
                ok: false
              };
              let matches: BookSearchResult[] = [];

              try {
                if (!source.searchUrl) {
                  result.error = "Search URL rule is empty";
                } else {
                  const { html, url } = await this.fetchSearchPage(source, q, 5000, abortController.signal);
                  matches = parseSearchResults(html, source, url);
                  result.count = matches.length;
                  result.ok = true;
                }
              } catch (error) {
                result.error = error instanceof Error && error.name === "TimeoutError"
                  ? "Search timed out after 5 seconds"
                  : error instanceof Error
                  ? error.message
                  : String(error);
              }

              result.elapsed = Date.now() - startTime;
              const batch: BookSearchResult[] = [];
              for (const item of matches) {
                const key = `${item.title.trim()}__${item.author.trim()}`;
                if (seen.has(key)) continue;
                seen.add(key);
                batch.push(item);
                total++;
              }
              completed++;
              send({
                type: "batch",
                query: q,
                results: batch,
                source: result,
                completedSources: completed,
                totalSources: sources.length
              });
            }));

            send({ type: "done", query: q, total, completedSources: completed, totalSources: sources.length });
            if (!cancelled) controller.close();
          })().catch(error => {
            send({ type: "error", error: error instanceof Error ? error.message : String(error) });
            if (!cancelled) controller.close();
          });
        },
        cancel: () => {
          cancelled = true;
          abortController.abort();
        }
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Content-Type-Options": "nosniff"
        }
      });
    });

    // -------------------------------------------------------------------
    // BOOK DETAIL, TOC & CHAPTER READER
    // -------------------------------------------------------------------

    // Get Book Details & Toc Link
    this.app.get("/api/book/info", async c => {
      const bookUrl = c.req.query("url");
      const sourceId = c.req.query("sourceId");

      if (!bookUrl) return c.json({ ok: false, error: "Missing book url" }, 400);

      let source: LegadoSourceRule | undefined;
      if (sourceId) {
        const row = this.ctx.storage.sql.exec(`SELECT rule_json FROM book_sources WHERE id = ?`, sourceId).toArray()[0];
        if (row) source = JSON.parse(row.rule_json as string);
      }
      if (!source) {
        // Find matching source by domain prefix, or use the highest-weight enabled source.
        const rows = this.ctx.storage.sql.exec(`SELECT rule_json FROM book_sources WHERE enabled = 1`).toArray();
        for (const r of rows) {
          const s = JSON.parse(r.rule_json as string) as LegadoSourceRule;
          if (bookUrl.startsWith(s.bookSourceUrl)) {
            source = s;
            break;
          }
        }
        if (!source && rows.length > 0) {
          source = JSON.parse(rows[0].rule_json as string);
        }
      }

      if (!source) {
        return c.json({ ok: false, error: "No book source found" }, 404);
      }

      try {
        const html = await this.fetchPage(bookUrl, source.header);
        const info = parseBookInfo(html, source, bookUrl);
        const chapters = parseToc(html, source, info.tocUrl || bookUrl);

        return c.json({
          ok: true,
          info,
          chaptersCount: chapters.length,
          chapters: chapters,
          sourceName: source.bookSourceName,
          sourceId: source.bookSourceUrl
        });
      } catch (err: any) {
        return c.json({ ok: false, error: err.message }, 500);
      }
    });

    // Get Chapter Content
    this.app.get("/api/book/chapter", async c => {
      const chapterUrl = c.req.query("url");
      const sourceId = c.req.query("sourceId");

      if (!chapterUrl) return c.json({ ok: false, error: "Missing chapter url" }, 400);

      let source: LegadoSourceRule | undefined;
      if (sourceId) {
        const row = this.ctx.storage.sql.exec(`SELECT rule_json FROM book_sources WHERE id = ?`, sourceId).toArray()[0];
        if (row) source = JSON.parse(row.rule_json as string);
      }
      if (!source) {
        const rows = this.ctx.storage.sql.exec(`SELECT rule_json FROM book_sources WHERE enabled = 1`).toArray();
        for (const r of rows) {
          const s = JSON.parse(r.rule_json as string);
          if (chapterUrl.startsWith(s.bookSourceUrl)) {
            source = s;
            break;
          }
        }
      }
      if (!source) {
        source = BUILTIN_SOURCES[0];
      }

      try {
        const html = await this.fetchPage(chapterUrl, source.header);
        const content = parseChapterContent(html, source);
        return c.json({
          ok: true,
          content: content || "暂无正文内容，请检查书源规则或稍后重试。"
        });
      } catch (err: any) {
        return c.json({ ok: false, error: err.message }, 500);
      }
    });

    // -------------------------------------------------------------------
    // BOOKSHELF / FAVORITES MANAGEMENT
    // -------------------------------------------------------------------

    this.app.get("/api/bookshelf", c => {
      const rows = this.ctx.storage.sql.exec(`SELECT * FROM bookshelf ORDER BY updated_at DESC`).toArray();
      return c.json({ ok: true, bookshelf: rows });
    });

    this.app.post("/api/bookshelf", async c => {
      const body = await c.req.json();
      const bookUrl = String(body.book_url || body.bookUrl || "").trim();
      const title = body.title || body.name || "未知书名";
      const author = body.author || "未知作者";
      const sourceId = body.source_id || body.sourceId || body.sourceUrl || "";
      const existing = bookUrl
        ? this.ctx.storage.sql
            .exec(`SELECT id FROM bookshelf WHERE book_url = ? LIMIT 1`, bookUrl)
            .toArray()[0]
        : this.ctx.storage.sql
            .exec(
              `SELECT id FROM bookshelf WHERE book_url = '' AND title = ? AND author = ? AND source_id = ? LIMIT 1`,
              title,
              author,
              sourceId
            )
            .toArray()[0];

      if (existing) {
        return c.json({ ok: true, added: false, id: existing.id });
      }

      const id = body.id || `b_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const now = Date.now();

      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO bookshelf
         (id, title, author, cover_url, intro, source_id, book_url, toc_url, last_chapter_title, current_chapter_index, current_chapter_title, current_scroll_position, total_chapters, updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        title,
        author,
        body.cover_url || "",
        body.intro || "",
        sourceId,
        bookUrl,
        body.toc_url || body.tocUrl || bookUrl,
        body.last_chapter_title || "",
        body.current_chapter_index || 0,
        body.current_chapter_title || "",
        body.current_scroll_position || 0,
        body.total_chapters || 0,
        now,
        now
      );

      return c.json({ ok: true, added: true, id });
    });

    this.app.put("/api/bookshelf/:id", async c => {
      const id = c.req.param("id");
      const body = await c.req.json();
      const now = Date.now();

      this.ctx.storage.sql.exec(
        `UPDATE bookshelf SET
         current_chapter_index = COALESCE(?, current_chapter_index),
         current_chapter_title = COALESCE(?, current_chapter_title),
         current_scroll_position = COALESCE(?, current_scroll_position),
         last_chapter_title = COALESCE(?, last_chapter_title),
         total_chapters = COALESCE(?, total_chapters),
         updated_at = ?
         WHERE id = ?`,
        body.current_chapter_index,
        body.current_chapter_title,
        body.current_scroll_position,
        body.last_chapter_title,
        body.total_chapters,
        now,
        id
      );

      return c.json({ ok: true });
    });

    this.app.delete("/api/bookshelf/:id", c => {
      const id = c.req.param("id");
      this.ctx.storage.sql.exec(`DELETE FROM bookshelf WHERE id = ?`, id);
      return c.json({ ok: true });
    });

    // -------------------------------------------------------------------
    // DOWNLOAD MANAGER & OFFLINE CHAPTER STORAGE
    // -------------------------------------------------------------------

    // Get all download tasks
    this.app.get("/api/downloads", c => {
      const rows = this.ctx.storage.sql
        .exec(`
          SELECT h.*,
            (SELECT COUNT(*) FROM download_chapters c WHERE c.download_id = h.id AND c.status = 'completed') AS completed_chapters,
            (SELECT COUNT(*) FROM download_chapters c WHERE c.download_id = h.id AND c.status = 'failed') AS failed_chapters
          FROM download_history h
          ORDER BY h.created_at DESC
        `)
        .toArray();
      return c.json({ ok: true, downloads: rows });
    });

    // Create a download task
    this.app.post("/api/downloads", async c => {
      const body = await c.req.json<{
        bookTitle: string;
        author?: string;
        sourceName?: string;
        sourceId?: string;
        bookUrl?: string;
        chapters: Array<{ index: number; title: string; url: string }>;
      }>();

      if (!body.bookTitle?.trim() || !Array.isArray(body.chapters) || body.chapters.length === 0) {
        return c.json({ ok: false, error: "Book title and at least one chapter are required" }, 400);
      }

      const downloadId = `dl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const now = Date.now();

      // Create download history record
      this.ctx.storage.sql.exec(
        `INSERT INTO download_history (id, book_title, author, source_name, source_id, book_url, total_chapters, downloaded_chapters, status, file_size, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        downloadId,
        body.bookTitle,
        body.author || "未知作者",
        body.sourceName || "默认书源",
        body.sourceId || "",
        body.bookUrl || "",
        body.chapters.length,
        0,
        "downloading",
        0,
        now
      );

      // Insert chapter download placeholders into SQLite
      for (const ch of body.chapters) {
        const chId = `${downloadId}_c${ch.index}`;
        this.ctx.storage.sql.exec(
          `INSERT INTO download_chapters (id, download_id, chapter_index, chapter_title, chapter_url, content, status, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          chId,
          downloadId,
          ch.index,
          ch.title,
          ch.url,
          "",
          "pending",
          now
        );
      }

      // Immediately fetch chapter content (batch download process asynchronously)
      this.scheduleDownloadTask(downloadId, body.sourceId);

      return c.json({ ok: true, downloadId, message: "Download task created successfully" });
    });

    // Get single download task detail with cached chapters
    this.app.get("/api/downloads/:id", c => {
      const id = c.req.param("id");
      const task = this.ctx.storage.sql.exec(`SELECT * FROM download_history WHERE id = ?`, id).toArray()[0];
      if (!task) return c.json({ ok: false, error: "Download task not found" }, 404);

      const chapters = this.ctx.storage.sql
        .exec(`SELECT id, download_id, chapter_index, chapter_title, chapter_url, status FROM download_chapters WHERE download_id = ? ORDER BY chapter_index ASC`, id)
        .toArray();

      return c.json({ ok: true, download: task, chapters });
    });

    // Actions on download tasks
    this.app.post("/api/downloads/:id/action", async c => {
      const id = c.req.param("id");
      const { action } = await c.req.json<{ action: string }>();
      const task = this.ctx.storage.sql
        .exec(`SELECT id, source_id, status FROM download_history WHERE id = ?`, id)
        .toArray()[0];

      if (!task) {
        return c.json({ ok: false, error: "Download task not found" }, 404);
      }

      if (action === "delete") {
        this.ctx.storage.sql.exec(`DELETE FROM download_history WHERE id = ?`, id);
        this.ctx.storage.sql.exec(`DELETE FROM download_chapters WHERE download_id = ?`, id);
        return c.json({ ok: true, message: "Deleted task and chapter cache" });
      }

      if (action === "pause") {
        if (task.status !== "downloading") {
          return c.json({ ok: false, error: "Only active downloads can be paused" }, 409);
        }
        this.ctx.storage.sql.exec(
          `UPDATE download_history SET status = 'paused' WHERE id = ? AND status = 'downloading'`,
          id
        );
        const processing = this.processingDownloads.get(id);
        if (processing) await processing;
        return c.json({ ok: true, message: "Download paused after the current chapter" });
      }

      if (action === "resume") {
        if (task.status !== "paused") {
          return c.json({ ok: false, error: "Only paused downloads can be resumed" }, 409);
        }
        this.ctx.storage.sql.exec(
          `UPDATE download_history SET status = 'downloading', completed_at = NULL WHERE id = ? AND status = 'paused'`,
          id
        );
        this.scheduleDownloadTask(id, task.source_id as string);
        return c.json({ ok: true, message: "Download resumed" });
      }

      if (action === "retry") {
        const failedCount = this.ctx.storage.sql
          .exec(`SELECT COUNT(*) AS count FROM download_chapters WHERE download_id = ? AND status = 'failed'`, id)
          .one()?.count as number;
        if (Number(failedCount || 0) === 0) {
          return c.json({ ok: false, error: "This download has no failed chapters to retry" }, 409);
        }
        if (task.status === "paused") {
          return c.json({ ok: false, error: "Resume the paused download instead" }, 409);
        }

        this.ctx.storage.sql.exec(
          `UPDATE download_history SET status = 'downloading', completed_at = NULL WHERE id = ?`,
          id
        );
        this.scheduleDownloadTask(id, task.source_id as string);
        return c.json({ ok: true, message: "Retrying failed chapters" });
      }

      return c.json({ ok: false, error: "Unsupported download action" }, 400);
    });

    // Export cached novel as full .txt file download
    this.app.get("/api/downloads/:id/export.txt", c => {
      const id = c.req.param("id");
      const task = this.ctx.storage.sql.exec(`SELECT * FROM download_history WHERE id = ?`, id).toArray()[0];
      if (!task) return c.text("Task not found", 404);

      const chapters = this.ctx.storage.sql
        .exec(`SELECT chapter_index, chapter_title, content FROM download_chapters WHERE download_id = ? ORDER BY chapter_index ASC`, id)
        .toArray();

      let textContent = `《${task.book_title}》\n作者：${task.author || "未知"}\n来源：${task.source_name || "网络书源"}\n下载时间：${new Date(task.created_at as number).toLocaleString("zh-CN")}\n\n=========================================\n\n`;

      for (const ch of chapters) {
        textContent += `${ch.chapter_title}\n\n${ch.content || "(本章未能成功下载正文)"}\n\n-----------------------------------------\n\n`;
      }

      const filename = encodeURIComponent(`${task.book_title}.txt`);

      return new Response(textContent, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${filename}`
        }
      });
    });

  }

  private scheduleDownloadTask(downloadId: string, sourceId?: string): Promise<void> {
    const activeTask = this.processingDownloads.get(downloadId);
    if (activeTask) {
      const followup = activeTask.then(async () => {
        const task = this.ctx.storage.sql
          .exec(`SELECT status FROM download_history WHERE id = ?`, downloadId)
          .toArray()[0];
        if (task?.status === "downloading") {
          await this.scheduleDownloadTask(downloadId, sourceId);
        }
      });
      this.ctx.waitUntil(followup);
      return followup;
    }

    const processing = Promise.resolve().then(() => this.processDownloadTask(downloadId, sourceId));
    const tracked = processing.finally(() => this.processingDownloads.delete(downloadId));
    this.processingDownloads.set(downloadId, tracked);
    this.ctx.waitUntil(tracked);
    return tracked;
  }

  // Helper background task executor to download chapters
  private async processDownloadTask(downloadId: string, sourceId?: string): Promise<void> {
    try {
      const task = this.ctx.storage.sql
        .exec(`SELECT status FROM download_history WHERE id = ?`, downloadId)
        .toArray()[0];
      if (!task || task.status !== "downloading") return;

      let source: LegadoSourceRule | undefined;
      if (sourceId) {
        const row = this.ctx.storage.sql.exec(`SELECT rule_json FROM book_sources WHERE id = ?`, sourceId).toArray()[0];
        if (row) source = JSON.parse(row.rule_json as string);
      }
      if (!source) {
        source = BUILTIN_SOURCES[0];
      }

      const pendingChapters = this.ctx.storage.sql
        .exec(`SELECT id, chapter_index, chapter_title, chapter_url FROM download_chapters WHERE download_id = ? AND (status = 'pending' OR status = 'failed') ORDER BY chapter_index ASC`, downloadId)
        .toArray();

      let downloadedCount = Number(
        this.ctx.storage.sql
          .exec(`SELECT COUNT(*) AS count FROM download_chapters WHERE download_id = ? AND status = 'completed'`, downloadId)
          .one()?.count || 0
      );

      for (const chapter of pendingChapters) {
        const currentTask = this.ctx.storage.sql
          .exec(`SELECT status FROM download_history WHERE id = ?`, downloadId)
          .toArray()[0];
        if (!currentTask || currentTask.status !== "downloading") return;

        try {
          const html = await this.fetchPage(chapter.chapter_url as string, source.header);
          const content = parseChapterContent(html, source);
          if (!content.trim()) {
            throw new Error("Chapter content is empty");
          }

          const now = Date.now();
          const chapterSize = content.length * 2;
          this.ctx.storage.sql.exec(
            `UPDATE download_chapters SET content = ?, status = 'completed', updated_at = ? WHERE id = ?`,
            content,
            now,
            chapter.id
          );

          downloadedCount++;
          this.ctx.storage.sql.exec(
            `UPDATE download_history SET downloaded_chapters = ?, file_size = file_size + ? WHERE id = ?`,
            downloadedCount,
            chapterSize,
            downloadId
          );
        } catch (error) {
          console.warn(`Failed to download chapter ${chapter.chapter_index} for task ${downloadId}:`, error);
          this.ctx.storage.sql.exec(
            `UPDATE download_chapters SET status = 'failed', updated_at = ? WHERE id = ?`,
            Date.now(),
            chapter.id
          );
        }
      }

      const currentTask = this.ctx.storage.sql
        .exec(`SELECT status FROM download_history WHERE id = ?`, downloadId)
        .toArray()[0];
      if (!currentTask || currentTask.status !== "downloading") return;

      const counts = this.ctx.storage.sql
        .exec(`
          SELECT
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_count,
            SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count
          FROM download_chapters
          WHERE download_id = ?
        `, downloadId)
        .one();
      const completedCount = Number(counts?.completed_count || 0);
      const failedCount = Number(counts?.failed_count || 0);
      const status = failedCount === 0 ? "completed" : completedCount === 0 ? "failed" : "partial_failed";

      this.ctx.storage.sql.exec(
        `UPDATE download_history SET status = ?, downloaded_chapters = ?, completed_at = ? WHERE id = ? AND status = 'downloading'`,
        status,
        completedCount,
        Date.now(),
        downloadId
      );
    } catch (error) {
      console.error(`Download task processing failed for ${downloadId}:`, error);
      const currentTask = this.ctx.storage.sql
        .exec(`SELECT status FROM download_history WHERE id = ?`, downloadId)
        .toArray()[0];
      if (currentTask?.status === "downloading") {
        this.ctx.storage.sql.exec(
          `UPDATE download_chapters SET status = 'failed', updated_at = ? WHERE download_id = ? AND status = 'pending'`,
          Date.now(),
          downloadId
        );
        const counts = this.ctx.storage.sql
          .exec(`
            SELECT
              SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_count,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count
            FROM download_chapters
            WHERE download_id = ?
          `, downloadId)
          .one();
        const completedCount = Number(counts?.completed_count || 0);
        const failedCount = Number(counts?.failed_count || 0);
        const status = failedCount === 0 ? "completed" : completedCount === 0 ? "failed" : "partial_failed";
        this.ctx.storage.sql.exec(
          `UPDATE download_history SET status = ?, downloaded_chapters = ?, completed_at = ? WHERE id = ? AND status = 'downloading'`,
          status,
          completedCount,
          Date.now(),
          downloadId
        );
      }
    }
  }

  async fetch(request: Request) {
    try {
      return await this.app.fetch(request, this.env, this.ctx);
    } catch (err: any) {
      console.error("App fetch error:", err);
      return new Response(
        JSON.stringify({
          ok: false,
          error: err.message || String(err),
          stack: err.stack
        }),
        {
          status: 500,
          headers: { "Content-Type": "application/json" }
        }
      );
    }
  }
}

export default {
  async fetch(request: Request, env: any) {
    const url = new URL(request.url);
    const normalizedPath = url.pathname.replace(/\/+$/, "") || "/";
    const seoPaths = ["/robots.txt", "/sitemap.xml"];
    const loginPassword = typeof env.LOGIN_PASSWORD === "string" ? env.LOGIN_PASSWORD : "";
    const passwordConfigured = loginPassword.length > 0;
    const authPath = normalizedPath === "/api/auth/session"
      || normalizedPath === "/api/auth/login"
      || normalizedPath === "/api/auth/logout";

    if (normalizedPath === "/api/auth/session" && request.method === "GET") {
      return jsonResponse({
        authenticated: passwordConfigured && await hasValidSession(request, loginPassword),
        configured: passwordConfigured
      });
    }

    if (normalizedPath === "/api/auth/login" && request.method === "POST") {
      if (!passwordConfigured) {
        return jsonResponse({ ok: false, error: "LOGIN_PASSWORD is not configured" }, 503);
      }

      if (!hasSameOrigin(request, url)) {
        return jsonResponse({ ok: false, error: "Forbidden" }, 403);
      }

      const bodyText = await request.text();
      if (bodyText.length > 4096) {
        return jsonResponse({ ok: false, error: "Request body is too large" }, 413);
      }

      let body: unknown;
      try {
        body = JSON.parse(bodyText);
      } catch {
        return jsonResponse({ ok: false, error: "Invalid request body" }, 400);
      }

      if (
        !body ||
        typeof body !== "object" ||
        !("password" in body) ||
        typeof body.password !== "string" ||
        !constantTimeEqual(body.password, loginPassword)
      ) {
        return jsonResponse({ ok: false, error: "密码错误" }, 401);
      }

      const secure = url.protocol === "https:" ? "; Secure" : "";
      const cookie = `${SESSION_COOKIE}=${await createSessionToken(loginPassword)}; Path=/; Max-Age=${SESSION_LIFETIME_SECONDS}; HttpOnly; SameSite=Strict${secure}`;
      return jsonResponse({ ok: true }, 200, { "Set-Cookie": cookie });
    }

    if (normalizedPath === "/api/auth/logout" && request.method === "POST") {
      if (!hasSameOrigin(request, url)) {
        return jsonResponse({ ok: false, error: "Forbidden" }, 403);
      }

      const secure = url.protocol === "https:" ? "; Secure" : "";
      return jsonResponse(
        { ok: true },
        200,
        { "Set-Cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure}` }
      );
    }

    if (authPath) {
      return jsonResponse({ ok: false, error: "Method not allowed" }, 405, { Allow: "GET, POST" });
    }

    const authenticated = passwordConfigured && await hasValidSession(request, loginPassword);
    const isApiRequest = url.pathname.startsWith("/api/");
    const isDocumentRequest =
      request.method === "GET" &&
      (request.headers.get("Accept")?.includes("text/html") ||
        APP_PAGES.some(page => page.path === normalizedPath) ||
        normalizedPath === "/sitemap.xml");

    if (!authenticated && (isApiRequest || normalizedPath === "/sitemap.xml")) {
      return jsonResponse(
        {
          ok: false,
          error: passwordConfigured ? "Authentication required" : "LOGIN_PASSWORD is not configured"
        },
        passwordConfigured ? 401 : 503
      );
    }

    if (!authenticated && isDocumentRequest && normalizedPath !== "/login") {
      return new Response(null, {
        status: 302,
        headers: { Location: new URL("/login", url).href, "Cache-Control": "no-store" }
      });
    }

    if (authenticated && isDocumentRequest && normalizedPath === "/login") {
      return new Response(null, {
        status: 302,
        headers: { Location: new URL("/", url).href, "Cache-Control": "no-store" }
      });
    }

    if (url.pathname.startsWith("/api/") || seoPaths.includes(normalizedPath)) {
      const namespace = env.APP;
      if (namespace && typeof namespace.get === "function") {
        const id = namespace.idFromName("default");
        const stub = namespace.get(id);
        if (stub && typeof stub.fetch === "function") {
          const appInstance = stub as any;
          appInstance.env = env;
          const appRequest = normalizedPath === url.pathname
            ? request
            : new Request(new URL(`${normalizedPath}${url.search}`, url), request);
          return appInstance.fetch(appRequest);
        }
      }

      return new Response(JSON.stringify({ ok: false, error: "Durable Object binding missing" }), {
        status: 500,
        headers: { "Content-Type": "application/json" }
      });
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  }
};
