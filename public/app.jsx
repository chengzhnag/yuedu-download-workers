import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { APP_PAGES } from "../src/page-routes";
import "./styles.css";
import {
  BookOpen,
  Search,
  Database,
  Download,
  Settings,
  Plus,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Play,
  Pause,
  FileText,
  ChevronRight,
  ChevronLeft,
  X,
  ArrowRight,
  Code2,
  Sliders,
  ExternalLink,
  Layers,
  Sparkles,
  BookMarked,
  Clock,
  ListFilter,
  Eye,
  Type,
  Sun,
  Moon,
  Feather,
  DownloadCloud,
  LockKeyhole,
  LogOut
} from "lucide-react";

// Helper for API calls
async function apiFetch(path, options = {}) {
  try {
    const requestPath = path.startsWith("./api/") ? path.slice(1) : path;
    const res = await fetch(requestPath, options);
    if (!res.ok) {
      if (res.status === 401) {
        window.dispatchEvent(new Event("auth:expired"));
      }
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }
    return await res.json();
  } catch (err) {
    console.error("API Error:", path, err);
    throw err;
  }
}

function LoginScreen({ configured, onLogin }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async event => {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "登录失败");
      setPassword("");
      onLogin();
    } catch (loginError) {
      setError(loginError.message || "登录失败，请稍后重试");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="login-page">
      <section className="login-card">
        <div className="login-mark"><BookOpen className="h-6 w-6" /></div>
        <p className="login-eyebrow">LEGADO READER</p>
        <h1>欢迎回来</h1>
        <p className="login-description">输入访问密码，继续管理你的书架与下载任务。</p>

        {configured ? (
          <form onSubmit={handleSubmit} className="login-form">
            <label htmlFor="login-password">访问密码</label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              required
              value={password}
              onChange={event => setPassword(event.target.value)}
              placeholder="请输入登录密码"
              disabled={isSubmitting}
            />
            {error && <p className="login-error" role="alert">{error}</p>}
            <button type="submit" disabled={isSubmitting || !password}>
              <span>{isSubmitting ? "正在验证…" : "登录"}</span>
              <LockKeyhole className="h-4 w-4" />
            </button>
          </form>
        ) : (
          <p className="login-configuration" role="status">
            尚未配置登录密码。请在 <code>wrangler.json</code> 的 <code>vars.LOGIN_PASSWORD</code> 中设置密码后重新部署。
          </p>
        )}
        <p className="login-footnote">仅限个人访问 · 会话使用安全 Cookie 保存</p>
      </section>
    </main>
  );
}

function ConfirmDialog({ dialog, onResolve }) {
  const cancelButtonRef = useRef(null);

  useEffect(() => {
    cancelButtonRef.current?.focus();
  }, []);

  return (
    <div
      className="confirm-dialog-backdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onResolve(false);
      }}
    >
      <section
        className={`confirm-dialog ${dialog.destructive ? "is-destructive" : ""}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-message"
        onKeyDown={event => {
          if (event.key === "Escape") onResolve(false);
        }}
      >
        <div className="confirm-dialog-icon"><AlertCircle className="h-5 w-5" /></div>
        <div className="confirm-dialog-copy">
          <h2 id="confirm-dialog-title">{dialog.title}</h2>
          <p id="confirm-dialog-message">{dialog.message}</p>
        </div>
        <div className="confirm-dialog-actions">
          <button ref={cancelButtonRef} type="button" className="confirm-dialog-cancel" onClick={() => onResolve(false)}>
            {dialog.cancelLabel || "取消"}
          </button>
          <button type="button" className="confirm-dialog-accept" onClick={() => onResolve(true)}>
            {dialog.confirmLabel || "确定"}
          </button>
        </div>
      </section>
    </div>
  );
}

export function App() {
  const getCurrentPage = () => APP_PAGES.find(page => page.path === window.location.pathname);
  const [activeTab, setActiveTabState] = useState(() => getCurrentPage()?.tab || "bookshelf");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [authStatus, setAuthStatus] = useState("checking");
  const [passwordConfigured, setPasswordConfigured] = useState(true);
  const [confirmation, setConfirmation] = useState(null);
  const confirmationResolverRef = useRef(null);
  const setActiveTab = tab => {
    const page = APP_PAGES.find(item => item.tab === tab);
    if (!page) return;
    if (window.location.pathname !== page.path) {
      window.history.pushState({}, "", page.path);
    }
    setActiveTabState(page.tab);
  };
  const [toast, setToast] = useState(null);

  const requestConfirmation = options =>
    new Promise(resolve => {
      confirmationResolverRef.current = resolve;
      setConfirmation(options);
    });

  const resolveConfirmation = confirmed => {
    const resolve = confirmationResolverRef.current;
    confirmationResolverRef.current = null;
    setConfirmation(null);
    resolve?.(confirmed);
  };

  // Global State
  const [bookshelf, setBookshelf] = useState([]);
  const [sources, setSources] = useState([]);
  const [downloads, setDownloads] = useState([]);

  // Active Reader / Detail State
  const [activeReader, setActiveReader] = useState(null); // { book, chapterIndex, chapters, content }
  const [detailModalBook, setDetailModalBook] = useState(null); // { info, chapters, sourceName, sourceId }
  const detailRequestIdRef = useRef(0);
  const [importModalOpen, setImportModalOpen] = useState(false);

  // Notification helper
  const showToast = (message, type = "success") => {
    setToast({ message, type, id: Date.now() });
    setTimeout(() => {
      setToast(null);
    }, 3500);
  };

  const loadBookDetail = async ({ bookUrl, sourceId, sourceName, info: fallbackInfo }) => {
    const requestId = ++detailRequestIdRef.current;
    setDetailModalBook({
      info: fallbackInfo,
      chapters: [],
      sourceName: sourceName || "书源",
      sourceId,
      bookUrl,
      loading: true,
      error: ""
    });

    try {
      const infoData = await apiFetch(
        `./api/book/info?url=${encodeURIComponent(bookUrl)}&sourceId=${encodeURIComponent(sourceId || "")}`
      );
      if (detailRequestIdRef.current !== requestId) return;
      setDetailModalBook({
        info: infoData.info || fallbackInfo,
        chapters: infoData.chapters || [],
        sourceName: infoData.sourceName || sourceName || "书源",
        sourceId,
        bookUrl,
        loading: false,
        error: ""
      });
    } catch (error) {
      if (detailRequestIdRef.current !== requestId) return;
      setDetailModalBook(current => current?.bookUrl === bookUrl
        ? { ...current, loading: false, error: error.message }
        : current);
    }
  };

  // Initial Data Load
  const loadBookshelf = async () => {
    try {
      const data = await apiFetch("./api/bookshelf");
      if (data.ok) setBookshelf(data.bookshelf || []);
    } catch (e) {}
  };

  const loadSources = async () => {
    try {
      const data = await apiFetch("./api/sources");
      if (data.ok) setSources(data.sources || []);
    } catch (e) {}
  };

  const loadDownloads = async () => {
    try {
      const data = await apiFetch("./api/downloads");
      if (data.ok) setDownloads(data.downloads || []);
    } catch (e) {}
  };

  const hasActiveDownloads = downloads.some(download => download.status === "downloading");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/session", { cache: "no-store" })
      .then(response => response.json())
      .then(data => {
        if (cancelled) return;
        setPasswordConfigured(Boolean(data.configured));
        setAuthStatus(data.authenticated ? "authenticated" : "unauthenticated");
      })
      .catch(() => {
        if (!cancelled) setAuthStatus("unauthenticated");
      });

    const handleAuthExpired = () => setAuthStatus("unauthenticated");
    window.addEventListener("auth:expired", handleAuthExpired);
    return () => {
      cancelled = true;
      window.removeEventListener("auth:expired", handleAuthExpired);
    };
  }, []);

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    const syncRoute = () => {
      const page = getCurrentPage();
      if (page) {
        setActiveTabState(page.tab);
      } else {
        window.history.replaceState({}, "", "/");
        setActiveTabState("bookshelf");
      }
    };
    window.addEventListener("popstate", syncRoute);
    syncRoute();

    loadBookshelf();
    loadSources();
    loadDownloads();

    return () => {
      window.removeEventListener("popstate", syncRoute);
    };
  }, [authStatus]);

  useEffect(() => {
    if (!hasActiveDownloads) return;

    const interval = setInterval(() => {
      loadDownloads();
    }, 3000);
    return () => clearInterval(interval);
  }, [hasActiveDownloads]);

  // Quick read entry point
  const startReading = async (book, chapterIdx = 0, chapterList = null, sourceId = null) => {
    try {
      let chapters = chapterList;
      let sId = sourceId || book.source_id || book.sourceId;

      if (!chapters || chapters.length === 0) {
        showToast("正在获取最新章节目录...", "info");
        const infoData = await apiFetch(`./api/book/info?url=${encodeURIComponent(book.book_url || book.bookUrl)}&sourceId=${encodeURIComponent(sId || "")}`);
        if (!infoData.ok || !infoData.chapters || infoData.chapters.length === 0) {
          throw new Error("未能读取到本书章节目录");
        }
        chapters = infoData.chapters;
      }

      const targetChapter = chapters[chapterIdx] || chapters[0];
      if (!targetChapter) throw new Error("目标章节不存在");

      showToast(`正在加载：《${targetChapter.title}》...`, "info");
      const chapterData = await apiFetch(`./api/book/chapter?url=${encodeURIComponent(targetChapter.url)}&sourceId=${encodeURIComponent(sId || "")}`);

      setActiveReader({
        book: {
          title: book.title || book.name,
          author: book.author,
          bookUrl: book.book_url || book.bookUrl,
          coverUrl: book.cover_url || book.coverUrl,
          id: book.id
        },
        sourceId: sId,
        chapterIndex: chapterIdx,
        chapters,
        currentChapter: targetChapter,
        content: chapterData.content || "暂无正文"
      });

      // Update bookshelf progress if book is in bookshelf
      if (book.id) {
        apiFetch(`./api/bookshelf/${book.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            current_chapter_index: chapterIdx,
            current_chapter_title: targetChapter.title,
            total_chapters: chapters.length
          })
        }).then(() => loadBookshelf()).catch(() => {});
      }
    } catch (err) {
      showToast(`加载章节失败: ${err.message}`, "error");
    }
  };

  // Add book to bookshelf
  const addToBookshelf = async (book, info = null, chapters = []) => {
    try {
      const bookUrl = book.bookUrl || book.book_url || "";
      const payload = {
        title: book.title || book.name,
        author: book.author || "未知",
        cover_url: book.coverUrl || book.cover_url || "",
        intro: book.intro || "",
        source_id: book.sourceId || book.source_id || book.sourceUrl || "",
        book_url: bookUrl,
        toc_url: book.tocUrl || book.toc_url || bookUrl,
        last_chapter_title: book.lastChapter || (chapters.length > 0 ? chapters[chapters.length - 1].title : ""),
        total_chapters: chapters.length
      };

      const res = await apiFetch("./api/bookshelf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        if (res.added) {
          showToast(`《${payload.title}》已成功加入书架！`);
        } else {
          showToast(`《${payload.title}》已在书架中`, "info");
        }
        await loadBookshelf();
      }
    } catch (err) {
      showToast(`加入书架失败: ${err.message}`, "error");
    }
  };

  // Remove from bookshelf
  const removeFromBookshelf = async (id, title) => {
    if (!(await requestConfirmation({
      title: "移除书籍",
      message: `确定将《${title}》从书架中移除吗？`,
      confirmLabel: "移除",
      destructive: true
    }))) return;
    try {
      await apiFetch(`./api/bookshelf/${id}`, { method: "DELETE" });
      showToast(`《${title}》已从书架移除`);
      loadBookshelf();
    } catch (err) {
      showToast(`移除失败: ${err.message}`, "error");
    }
  };

  // Create Download Task
  const createDownloadTask = async (bookTitle, author, sourceName, sourceId, bookUrl, chapters) => {
    if (!chapters || chapters.length === 0) {
      showToast("未检测到可下载的章节目录", "error");
      return;
    }

    try {
      showToast(`已创建下载任务：《${bookTitle}》（共 ${chapters.length} 章）`, "info");
      const res = await apiFetch("./api/downloads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookTitle,
          author,
          sourceName,
          sourceId,
          bookUrl,
          chapters
        })
      });

      if (res.ok) {
        showToast(`下载任务《${bookTitle}》后台开始执行！可在"下载管理"查看`);
        loadDownloads();
        setActiveTab("downloads");
      }
    } catch (err) {
      showToast(`创建下载任务失败: ${err.message}`, "error");
    }
  };

  const handleLogout = async () => {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setAuthStatus("unauthenticated");
      window.history.replaceState({}, "", "/login");
    } catch (error) {
      showToast(`退出登录失败：${error.message}`, "error");
    }
  };

  if (authStatus !== "authenticated") {
    if (authStatus === "checking") {
      return <main className="login-page"><p className="login-loading">正在确认登录状态…</p></main>;
    }
    return (
      <LoginScreen
        configured={passwordConfigured}
        onLogin={() => {
          setPasswordConfigured(true);
          setAuthStatus("authenticated");
        }}
      />
    );
  }

  return (
    <div className="app-shell flex h-screen bg-[#0A0E1A] text-slate-100 overflow-hidden">
      {/* Toast Banner */}
      {toast && (
        <div className={`fixed top-4 right-4 z-50 flex items-center gap-2.5 px-4 py-3 rounded-lg shadow-xl border text-sm font-medium animate-toast-enter ${
          toast.type === "error"
            ? "bg-red-950/90 border-red-800 text-red-200"
            : toast.type === "info"
            ? "bg-indigo-950/90 border-indigo-800 text-indigo-200"
            : "bg-emerald-950/90 border-emerald-800 text-emerald-200"
        }`}>
          {toast.type === "error" ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Sidebar Navigation */}
      <aside className={`app-sidebar w-64 border-r border-slate-800/80 bg-[#111827] flex flex-col shrink-0 select-none ${sidebarCollapsed ? "is-collapsed" : ""}`}>
        <div className="mobile-app-header p-4 border-b border-slate-800/80 flex items-center gap-3">
          <div className="mobile-app-mark w-9 h-9 rounded-lg bg-indigo-600 flex items-center justify-center text-white shadow-md shadow-indigo-600/30">
            <BookOpen className="w-5 h-5" />
          </div>
          <div className="sidebar-brand-text mobile-brand-copy">
            <h1 className="font-bold text-sm tracking-tight text-white">阅读书源小说下载器</h1>
            <p className="text-[11px] text-slate-400">Legado 3.0 & D1 Engine</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="login-logout-mobile ml-auto inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs text-slate-500 transition hover:bg-stone-100 hover:text-stone-800"
            aria-label="退出登录"
          >
            <LogOut className="h-4 w-4" />
            <span>退出</span>
          </button>
        </div>

        <button
          type="button"
          className="sidebar-collapse-toggle"
          onClick={() => setSidebarCollapsed(collapsed => !collapsed)}
          aria-label={sidebarCollapsed ? "展开侧边栏" : "折叠侧边栏"}
          aria-expanded={!sidebarCollapsed}
          title={sidebarCollapsed ? "展开侧边栏" : "折叠侧边栏"}
        >
          {sidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>

        <nav className="app-nav flex-1 p-3 space-y-1" aria-label="主导航">
          <button
            title="我的书架"
            onClick={() => setActiveTab("bookshelf")}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${
              activeTab === "bookshelf"
                ? "bg-indigo-600/15 text-indigo-400 border border-indigo-500/30"
                : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
            }`}
          >
            <BookMarked className="w-4 h-4" />
            <span className="flex-1 text-left">我的书架</span>
            {bookshelf.length > 0 && (
              <span className="text-xs bg-slate-800 text-slate-300 px-2 py-0.5 rounded-full tabular-nums">
                {bookshelf.length}
              </span>
            )}
          </button>

          <button
            title="全网搜索"
            onClick={() => setActiveTab("search")}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${
              activeTab === "search"
                ? "bg-indigo-600/15 text-indigo-400 border border-indigo-500/30"
                : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
            }`}
          >
            <Search className="w-4 h-4" />
            <span className="flex-1 text-left">全网搜索</span>
          </button>

          <button
            title="书源配置"
            onClick={() => setActiveTab("sources")}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${
              activeTab === "sources"
                ? "bg-indigo-600/15 text-indigo-400 border border-indigo-500/30"
                : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
            }`}
          >
            <Layers className="w-4 h-4" />
            <span className="flex-1 text-left">书源配置</span>
            <span className="text-xs bg-slate-800 text-slate-400 px-2 py-0.5 rounded-full tabular-nums">
              {sources.filter(s => s.enabled).length}/{sources.length}
            </span>
          </button>

          <button
            title="下载管理"
            onClick={() => setActiveTab("downloads")}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${
              activeTab === "downloads"
                ? "bg-indigo-600/15 text-indigo-400 border border-indigo-500/30"
                : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
            }`}
          >
            <DownloadCloud className="w-4 h-4" />
            <span className="flex-1 text-left">下载管理</span>
            {downloads.filter(d => d.status === "downloading").length > 0 && (
              <span className="text-xs bg-indigo-500 text-white px-2 py-0.5 rounded-full font-bold animate-pulse tabular-nums">
                {downloads.filter(d => d.status === "downloading").length}
              </span>
            )}
          </button>

          <button
            title="规则调试器"
            onClick={() => setActiveTab("debugger")}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${
              activeTab === "debugger"
                ? "bg-indigo-600/15 text-indigo-400 border border-indigo-500/30"
                : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
            }`}
          >
            <Code2 className="w-4 h-4" />
            <span className="flex-1 text-left">规则调试器</span>
          </button>
        </nav>

        {/* Bottom Info Widget */}
        <div className="sidebar-info p-3 m-3 bg-slate-900/80 border border-slate-800 rounded-lg text-xs space-y-1.5 text-slate-400">
          <div className="flex items-center justify-between text-slate-300 font-medium">
            <span>D1 存储状态</span>
            <span className="flex items-center gap-1 text-emerald-400 text-[11px]">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
              已连接
            </span>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            支持 Legado (阅读 3.0) 书源解析，TXT离线下载，全网规则互通。
          </p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="sidebar-logout mx-3 mb-4 inline-flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
        >
          <LogOut className="h-4 w-4" />
          <span>退出登录</span>
        </button>
      </aside>

      {/* Main Content Area */}
      <main className="app-main flex-1 flex flex-col min-w-0 overflow-y-auto bg-[#0A0E1A]">
        {activeTab === "bookshelf" && (
          <BookshelfView
            bookshelf={bookshelf}
            onOpenReader={(b) => startReading(b, b.current_chapter_index || 0)}
            onOpenDetail={(b) => {
              loadBookDetail({
                bookUrl: b.book_url,
                sourceId: b.source_id,
                sourceName: "书源",
                info: { title: b.title, author: b.author, intro: b.intro, coverUrl: b.cover_url }
              });
            }}
            onRemove={removeFromBookshelf}
            onGoSearch={() => setActiveTab("search")}
          />
        )}

        {activeTab === "search" && (
          <SearchView
            sources={sources}
            bookshelf={bookshelf}
            onStartReading={(b, sourceId) => startReading(b, 0, null, sourceId)}
            onAddToBookshelf={addToBookshelf}
            onOpenDetail={(b) => {
              loadBookDetail({
                bookUrl: b.bookUrl,
                sourceId: b.sourceUrl,
                sourceName: b.sourceName || "书源",
                info: { title: b.title, author: b.author, intro: b.intro, coverUrl: b.coverUrl }
              });
            }}
          />
        )}

        {activeTab === "sources" && (
          <SourcesView
            sources={sources}
            onReload={loadSources}
            onOpenImport={() => setImportModalOpen(true)}
            showToast={showToast}
            requestConfirmation={requestConfirmation}
          />
        )}

        {activeTab === "downloads" && (
          <DownloadsView
            downloads={downloads}
            onReload={loadDownloads}
            showToast={showToast}
            requestConfirmation={requestConfirmation}
          />
        )}

        {activeTab === "debugger" && (
          <DebuggerView sources={sources} showToast={showToast} />
        )}
      </main>

      {/* Fullscreen Reading Overlay */}
      {activeReader && (
        <ReaderModal
          readerState={activeReader}
          onClose={() => setActiveReader(null)}
          onChapterChange={async (newIdx) => {
            const targetCh = activeReader.chapters[newIdx];
            if (!targetCh) return;
            showToast(`正在加载第 ${newIdx + 1} 章...`, "info");
            try {
              const chData = await apiFetch(`./api/book/chapter?url=${encodeURIComponent(targetCh.url)}&sourceId=${encodeURIComponent(activeReader.sourceId || "")}`);
              setActiveReader({
                ...activeReader,
                chapterIndex: newIdx,
                currentChapter: targetCh,
                content: chData.content || "暂无正文"
              });

              // Save read progress if book is in bookshelf
              if (activeReader.book.id) {
                apiFetch(`./api/bookshelf/${activeReader.book.id}`, {
                  method: "PUT",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    current_chapter_index: newIdx,
                    current_chapter_title: targetCh.title,
                    total_chapters: activeReader.chapters.length
                  })
                }).then(() => loadBookshelf()).catch(() => {});
              }
            } catch (e) {
              showToast(`切换章节失败: ${e.message}`, "error");
            }
          }}
          onAddToBookshelf={() => addToBookshelf(activeReader.book, null, activeReader.chapters)}
          onStartDownload={() => createDownloadTask(activeReader.book.title, activeReader.book.author, "当前源", activeReader.sourceId, activeReader.book.bookUrl, activeReader.chapters)}
        />
      )}

      {/* Book Detail & TOC Modal */}
      {detailModalBook && (
        <BookDetailModal
          data={detailModalBook}
          onClose={() => {
            detailRequestIdRef.current++;
            setDetailModalBook(null);
          }}
          onStartReading={(chIdx) => {
            startReading(
              {
                title: detailModalBook.info.title,
                author: detailModalBook.info.author,
                bookUrl: detailModalBook.bookUrl,
                coverUrl: detailModalBook.info.coverUrl
              },
              chIdx,
              detailModalBook.chapters,
              detailModalBook.sourceId
            );
            setDetailModalBook(null);
          }}
          onAddToBookshelf={() => {
            addToBookshelf(
              {
                title: detailModalBook.info.title,
                author: detailModalBook.info.author,
                coverUrl: detailModalBook.info.coverUrl,
                intro: detailModalBook.info.intro,
                sourceId: detailModalBook.sourceId,
                bookUrl: detailModalBook.bookUrl
              },
              detailModalBook.info,
              detailModalBook.chapters
            );
          }}
          onCreateDownload={(selectedChapters) => {
            createDownloadTask(
              detailModalBook.info.title,
              detailModalBook.info.author,
              detailModalBook.sourceName,
              detailModalBook.sourceId,
              detailModalBook.bookUrl,
              selectedChapters
            );
            setDetailModalBook(null);
          }}
        />
      )}

      {/* Import Book Sources Modal */}
      {importModalOpen && (
        <ImportSourcesModal
          onClose={() => setImportModalOpen(false)}
          onSuccess={(count) => {
            showToast(`成功导入 ${count} 个阅读书源！`);
            loadSources();
            setImportModalOpen(false);
          }}
          showToast={showToast}
        />
      )}

      {confirmation && (
        <ConfirmDialog dialog={confirmation} onResolve={resolveConfirmation} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// 1. BOOKSHELF VIEW
// ---------------------------------------------------------------------
function BookshelfView({ bookshelf, onOpenReader, onOpenDetail, onRemove, onGoSearch }) {
  return (
    <div className="p-8 max-w-7xl mx-auto w-full space-y-6">
      <div className="flex items-center justify-between border-b border-slate-800 pb-5">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
            <BookMarked className="w-6 h-6 text-indigo-400" />
            我的书架
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            已收藏 {bookshelf.length} 本小说，离线阅读进度与云端同步
          </p>
        </div>
        <button
          onClick={onGoSearch}
          className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-lg text-sm font-medium transition shadow-sm"
        >
          <Search className="w-4 h-4" />
          全网搜索小说
        </button>
      </div>

      {bookshelf.length === 0 ? (
        <div className="border border-dashed border-slate-800 rounded-2xl p-12 text-center my-8 bg-slate-900/30">
          <BookOpen className="w-12 h-12 text-slate-600 mx-auto mb-3 stroke-[1.5]" />
          <h3 className="text-lg font-semibold text-slate-200">书架空空如也</h3>
          <p className="text-slate-400 text-sm mt-1 max-w-md mx-auto">
            你还没有添加任何小说到书架，快去搜索喜爱的网络小说或探索内置名著吧！
          </p>
          <button
            onClick={onGoSearch}
            className="mt-6 inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white px-5 py-2.5 rounded-lg text-sm font-medium transition shadow-md shadow-indigo-600/20"
          >
            去搜索小说
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {bookshelf.map((b) => {
            const currentIdx = b.current_chapter_index || 0;
            const totalCh = b.total_chapters || 1;
            const progressPct = Math.min(100, Math.round(((currentIdx + 1) / totalCh) * 100));

            return (
              <div
                key={b.id}
                className="group relative bg-[#111827] border border-slate-800 rounded-xl p-4 hover:border-slate-700 transition shadow-sm flex flex-col justify-between"
              >
                <div className="flex gap-3.5">
                  <div className="w-20 h-28 rounded-lg overflow-hidden bg-slate-800 shrink-0 border border-slate-700/50 shadow-inner relative">
                    {b.cover_url ? (
                      <img
                        src={b.cover_url}
                        alt={b.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                        onError={(e) => { e.target.style.display = 'none'; }}
                      />
                    ) : null}
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent flex items-end p-1.5 text-[10px] text-slate-300 font-mono">
                      {progressPct}%
                    </div>
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <h3 className="font-semibold text-slate-100 text-base leading-snug truncate group-hover:text-indigo-400 transition">
                      {b.title}
                    </h3>
                    <p className="text-xs text-slate-400 font-medium">{b.author || "未知作者"}</p>
                    <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed">
                      {b.intro || "暂无简介"}
                    </p>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-800/80 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate-400">
                    <span className="truncate max-w-[180px] font-mono">
                      {b.current_chapter_title || `第 ${currentIdx + 1} 章`}
                    </span>
                    <span className="text-slate-500 tabular-nums">
                      {currentIdx + 1} / {totalCh}
                    </span>
                  </div>

                  {/* Progress bar */}
                  <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                    <div
                      className="bg-indigo-500 h-full transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() => onOpenReader(b)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 py-1.5 rounded-md text-xs font-medium transition"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      继续阅读
                    </button>
                    <button
                      onClick={() => onOpenDetail(b)}
                      className="p-1.5 text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded-md transition"
                      title="查看全书目录"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => onRemove(b.id, b.title)}
                      className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-md transition"
                      title="移除书架"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// 2. SEARCH VIEW
// ---------------------------------------------------------------------
function SearchView({ sources, bookshelf, onStartReading, onAddToBookshelf, onOpenDetail }) {
  const [query, setQuery] = useState("");
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [searchResponse, setSearchResponse] = useState(null);
  const [searchError, setSearchError] = useState("");
  const searchInputRef = useRef(null);
  const activeSearchControllerRef = useRef(null);

  useEffect(() => () => activeSearchControllerRef.current?.abort(), []);

  const handleSearch = async (targetKey = null) => {
    const q = (targetKey || query).trim();
    if (!q) return;

    activeSearchControllerRef.current?.abort();
    const controller = new AbortController();
    activeSearchControllerRef.current = controller;
    setIsSearching(true);
    setSearchResponse({
      query: q,
      total: 0,
      results: [],
      completedSources: 0,
      totalSources: selectedSourceId
        ? 1
        : sources.filter(source => source.enabled).length
    });
    setSearchError("");

    try {
      let url = `./api/search?q=${encodeURIComponent(q)}`;
      if (selectedSourceId) {
        url += `&sourceId=${encodeURIComponent(selectedSourceId)}`;
      }

      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        if (response.status === 401) window.dispatchEvent(new Event("auth:expired"));
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `HTTP ${response.status}`);
      }
      if (!response.body) throw new Error("浏览器不支持搜索结果流式接收");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const seen = new Set();
      const results = [];
      const normalizedQuery = q.trim().toLocaleLowerCase();
      let buffer = "";

      const processEvent = event => {
        if (event.type === "batch") {
          for (const book of event.results || []) {
            const key = `${book.title.trim()}__${book.author.trim()}`;
            if (seen.has(key)) continue;
            seen.add(key);
            results.push(book);
          }
          results.sort((a, b) => {
            const aMatches = a.title.trim().toLocaleLowerCase() === normalizedQuery;
            const bMatches = b.title.trim().toLocaleLowerCase() === normalizedQuery;
            return Number(bMatches) - Number(aMatches);
          });
          setSearchResponse({
            query: q,
            total: results.length,
            results: [...results],
            completedSources: event.completedSources,
            totalSources: event.totalSources
          });
        } else if (event.type === "done") {
          setSearchResponse(current => current?.query === q
            ? {
                ...current,
                total: event.total,
                completedSources: event.completedSources,
                totalSources: event.totalSources
              }
            : current);
        } else if (event.type === "error") {
          throw new Error(event.error || "搜索流处理失败");
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (line.trim()) processEvent(JSON.parse(line));
        }
        if (done) break;
      }
      if (buffer.trim()) processEvent(JSON.parse(buffer));
    } catch (err) {
      if (err.name !== "AbortError") {
        controller.abort();
        setSearchError(err.message || "搜索请求失败，请稍后重试。");
      }
    } finally {
      if (activeSearchControllerRef.current === controller) {
        activeSearchControllerRef.current = null;
        setIsSearching(false);
      }
    }
  };

  return (
    <div className="p-8 max-w-7xl mx-auto w-full space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
          <Search className="w-6 h-6 text-indigo-400" />
          全网聚合搜索
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          已启用 {sources.filter(s => s.enabled).length} 个阅读书源，多源并发抓取小说
        </p>
      </div>

      {/* Search Input Bar */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3 shadow-md">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSearch()}
              placeholder="输入小说名称、作者或关键字 (例如: 三国演义, 凡人修仙)"
              className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
            />
            {query && (
              <button
                onClick={() => setQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="sm:w-56 shrink-0">
            <select
              value={selectedSourceId}
              onChange={(e) => setSelectedSourceId(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="">全部已启用书源 (聚合搜索)</option>
              {sources.filter(s => s.enabled).map(s => (
                <option key={s.id} value={s.id}>
                  {s.bookSourceName}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={() => handleSearch()}
            disabled={isSearching}
            className="bg-indigo-600 hover:bg-indigo-500 text-white px-6 py-2.5 rounded-lg text-sm font-medium transition flex items-center justify-center gap-2 shadow-sm disabled:opacity-50"
          >
            {isSearching ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            搜索
          </button>
        </div>

      </div>

      {/* Search Result Count */}
      {searchResponse && (
        <div className="bg-slate-900/50 border border-slate-800/80 rounded-lg p-3 text-xs text-slate-400">
          {isSearching
            ? <>已找到 <span className="text-indigo-400 font-semibold">{searchResponse.total}</span> 本，已完成 {searchResponse.completedSources} / {searchResponse.totalSources} 个书源</>
            : <>找到 <span className="text-indigo-400 font-semibold">{searchResponse.total}</span> 本相关小说</>}
        </div>
      )}
      {searchError && searchResponse && (
        <div className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
          搜索中断：{searchError}；已返回的结果仍可使用。
        </div>
      )}

      {/* Results Grid */}
      {isSearching && searchResponse?.completedSources === 0 ? (
        <div className="search-loading-grid grid grid-cols-1 md:grid-cols-2 gap-4" aria-label="正在搜索书源" aria-busy="true">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="search-skeleton-card">
              <div className="search-skeleton-cover search-skeleton-shimmer" />
              <div className="search-skeleton-content">
                <div className="search-skeleton-heading">
                  <span className="search-skeleton-line search-skeleton-title search-skeleton-shimmer" />
                  <span className="search-skeleton-line search-skeleton-tag search-skeleton-shimmer" />
                </div>
                <span className="search-skeleton-line search-skeleton-author search-skeleton-shimmer" />
                <div className="search-skeleton-description">
                  <span className="search-skeleton-line search-skeleton-shimmer" />
                  <span className="search-skeleton-line search-skeleton-shimmer" />
                </div>
                <div className="search-skeleton-footer">
                  <span className="search-skeleton-line search-skeleton-chapter search-skeleton-shimmer" />
                  <span className="search-skeleton-actions">
                    <i className="search-skeleton-line search-skeleton-button search-skeleton-shimmer" />
                    <i className="search-skeleton-line search-skeleton-button search-skeleton-shimmer" />
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : searchError && (!searchResponse || searchResponse.results?.length === 0) ? (
        <div className="search-empty-state search-error-state">
          <div className="search-empty-icon"><AlertCircle className="h-6 w-6" /></div>
          <h3>搜索暂时失败</h3>
          <p>{searchError}</p>
          <button type="button" onClick={() => handleSearch()}>重试搜索</button>
        </div>
      ) : !isSearching && searchResponse?.results?.length === 0 ? (
        <div className="search-empty-state">
          <div className="search-empty-icon"><BookOpen className="h-6 w-6" /></div>
          <h3>没有找到相关书籍</h3>
          <p>没有在当前书源中找到“{searchResponse.query || query}”。试试更换关键词，或切换书源范围。</p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setSearchResponse(null);
              searchInputRef.current?.focus();
            }}
          >
            更换关键词
          </button>
        </div>
      ) : !searchResponse ? (
        <div className="search-empty-state search-idle-state">
          <div className="search-empty-icon"><Search className="h-6 w-6" /></div>
          <h3>从搜索开始</h3>
          <p>输入书名、作者或关键词，搜索已启用的书源。也可以选择单个书源进行查找。</p>
        </div>
      ) : searchResponse?.results ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {searchResponse.results.map((book, idx) => {
            const isInBookshelf = Boolean(book.bookUrl && bookshelf.some(savedBook => savedBook.book_url === book.bookUrl));
            return (
            <div
              key={idx}
              className="bg-[#111827] border border-slate-800/90 hover:border-slate-700 rounded-xl p-4 transition flex gap-4"
            >
              <div className="w-24 h-32 rounded-lg bg-slate-800 border border-slate-700/50 shrink-0 overflow-hidden relative">
                {book.coverUrl ? (
                  <img
                    src={book.coverUrl}
                    alt={book.title}
                    className="w-full h-full object-cover"
                    onError={(e) => { e.target.style.display = 'none'; }}
                  />
                ) : null}
                <div
                  className="search-source-badge absolute top-1 left-1 bg-indigo-950/90 text-indigo-300 text-[10px] px-1.5 py-0.5 rounded border border-indigo-800/50"
                  title={book.sourceName}
                >
                  {book.sourceName}
                </div>
              </div>

              <div className="flex-1 min-w-0 flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-bold text-slate-100 text-base truncate">{book.title}</h3>
                    <span className="text-[11px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded shrink-0">
                      {book.kind || "小说"}
                    </span>
                  </div>
                  <p className="text-xs text-indigo-400 font-medium mt-0.5">作者：{book.author}</p>
                  <p className="text-xs text-slate-400 line-clamp-2 mt-1.5 leading-relaxed">
                    {book.intro || "暂无简介内容。"}
                  </p>
                </div>

                <div className="mt-3 pt-2 border-t border-slate-800/60 flex items-center justify-between gap-2">
                  <div className="text-[11px] text-slate-500 truncate max-w-[160px]">
                    {book.lastChapter ? `最新: ${book.lastChapter}` : ""}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => onOpenDetail(book)}
                      className="px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md transition"
                    >
                      查看目录
                    </button>
                    <button
                      onClick={() => onAddToBookshelf(book)}
                      disabled={isInBookshelf}
                      className="px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md transition disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isInBookshelf ? "已在书架" : "+书架"}
                    </button>
                    <button
                      onClick={() => onStartReading(book, book.sourceUrl)}
                      className="px-3 py-1 text-xs bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-md transition"
                    >
                      阅读
                    </button>
                  </div>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------
// 3. SOURCES VIEW
// ---------------------------------------------------------------------
function SourcesView({ sources, onReload, onOpenImport, showToast, requestConfirmation }) {
  const [filterGroup, setFilterGroup] = useState("ALL");
  const [selectedSourceIds, setSelectedSourceIds] = useState(() => new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [sourceHealth, setSourceHealth] = useState({});

  const groups = ["ALL", ...new Set(sources.map(s => s.bookSourceGroup || "默认"))];

  const filteredSources = filterGroup === "ALL" ? sources : sources.filter(s => (s.bookSourceGroup || "默认") === filterGroup);
  const selectedVisibleCount = filteredSources.filter(source => selectedSourceIds.has(source.id)).length;
  const allVisibleSelected = filteredSources.length > 0 && selectedVisibleCount === filteredSources.length;

  useEffect(() => {
    const sourceIds = new Set(sources.map(source => source.id));
    setSelectedSourceIds(current => new Set([...current].filter(id => sourceIds.has(id))));
    setSourceHealth(current => Object.fromEntries(
      Object.entries(current).filter(([id]) => sourceIds.has(id))
    ));
  }, [sources]);

  const toggleSourceSelection = sourceId => {
    setSelectedSourceIds(current => {
      const next = new Set(current);
      if (next.has(sourceId)) next.delete(sourceId);
      else next.add(sourceId);
      return next;
    });
  };

  const toggleVisibleSources = () => {
    setSelectedSourceIds(current => {
      const next = new Set(current);
      if (allVisibleSelected) filteredSources.forEach(source => next.delete(source.id));
      else filteredSources.forEach(source => next.add(source.id));
      return next;
    });
  };

  const toggleSourceEnabled = async (source) => {
    try {
      await apiFetch(`./api/sources/${encodeURIComponent(source.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !source.enabled })
      });
      onReload();
    } catch (e) {
      showToast(`操作失败: ${e.message}`, "error");
    }
  };

  const deleteSource = async (source) => {
    if (!(await requestConfirmation({
      title: "删除书源",
      message: `确定要删除书源《${source.bookSourceName}》吗？`,
      confirmLabel: "删除",
      destructive: true
    }))) return;
    try {
      await apiFetch(`./api/sources/${encodeURIComponent(source.id)}`, { method: "DELETE" });
      setSelectedSourceIds(current => {
        const next = new Set(current);
        next.delete(source.id);
        return next;
      });
      showToast(`已删除书源《${source.bookSourceName}》`);
      onReload();
    } catch (e) {
      showToast(`删除失败: ${e.message}`, "error");
    }
  };

  const deleteSelectedSources = async () => {
    const selectedIds = [...selectedSourceIds];
    if (!selectedIds.length) return;
    if (!(await requestConfirmation({
      title: "批量删除书源",
      message: `确定删除选中的 ${selectedIds.length} 个书源吗？此操作无法撤销。`,
      confirmLabel: "删除",
      destructive: true
    }))) return;

    setIsDeleting(true);
    try {
      await apiFetch("./api/sources/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds })
      });
      setSelectedSourceIds(new Set());
      showToast(`已删除 ${selectedIds.length} 个书源`);
      onReload();
    } catch (e) {
      showToast(`批量删除失败: ${e.message}`, "error");
    } finally {
      setIsDeleting(false);
    }
  };

  const validateSources = async () => {
    if (sources.length === 0) {
      showToast("没有可验证的书源", "error");
      return;
    }

    setIsValidating(true);
    try {
      const response = await apiFetch("./api/sources/validate", { method: "POST" });
      const results = response.results || [];
      setSourceHealth(Object.fromEntries(results.map(result => [result.id, result])));
      const failedSources = results.filter(result => !result.ok);

      if (failedSources.length === 0) {
        showToast(`验证完成，${results.length} 个书源均可用`);
        return;
      }

      const failedNames = failedSources.slice(0, 8).map(source => source.sourceName).join("、");
      const remainingCount = failedSources.length - 8;
      const sourceList = remainingCount > 0
        ? `${failedNames} 等 ${failedSources.length} 个书源`
        : failedNames;
      const failuresWithReasons = failedSources
        .slice(0, 5)
        .map(source => `${source.sourceName}（${source.error}）`)
        .join("；");
      const additionalFailures = failedSources.length > 5
        ? `；另有 ${failedSources.length - 5} 个异常书源`
        : "";
      if (!(await requestConfirmation({
        title: "发现不可用书源",
        message: `使用关键词「三国」验证后发现 ${sourceList} 异常。${failuresWithReasons}${additionalFailures}。是否清除这些书源？`,
        confirmLabel: "清除书源",
        destructive: true
      }))) return;

      setIsDeleting(true);
      await apiFetch("./api/sources/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: failedSources.map(source => source.id) })
      });
      setSelectedSourceIds(current => new Set(
        [...current].filter(id => !failedSources.some(source => source.id === id))
      ));
      setSourceHealth(current => Object.fromEntries(
        Object.entries(current).filter(([id]) => !failedSources.some(source => source.id === id))
      ));
      showToast(`已清除 ${failedSources.length} 个不可用书源`);
      onReload();
    } catch (e) {
      showToast(`验证失败: ${e.message}`, "error");
    } finally {
      setIsValidating(false);
      setIsDeleting(false);
    }
  };

  return (
    <div className="p-8 max-w-7xl mx-auto w-full space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
            <Layers className="w-6 h-6 text-indigo-400" />
            阅读书源管理
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            兼容 Legado (阅读 3.0) JSON 格式规则，支持解析抓取、优先级权重设置
          </p>
          <p className="text-xs text-slate-500 mt-1">
            验证使用关键词「三国」搜索；未解析到结果的书源也会标记为异常
          </p>
        </div>

        <div className="flex items-center gap-2">
          {selectedSourceIds.size > 0 && (
            <button
              onClick={deleteSelectedSources}
              disabled={isDeleting || isValidating}
              className="inline-flex items-center gap-1.5 bg-red-950/70 hover:bg-red-900 text-red-200 border border-red-900/70 disabled:opacity-50 px-3 py-2 rounded-lg text-xs font-medium transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {isDeleting ? "正在删除…" : `删除已选 (${selectedSourceIds.size})`}
            </button>
          )}
          <button
            onClick={validateSources}
            disabled={isValidating || isDeleting}
            className="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50 px-3 py-2 rounded-lg text-xs font-medium transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isValidating ? "animate-spin" : ""}`} />
            {isValidating ? "验证中…" : "验证书源"}
          </button>
          <button
            onClick={onOpenImport}
            className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-lg text-sm font-medium transition shadow-sm"
          >
            <Plus className="w-4 h-4" />
            导入书源
          </button>
        </div>
      </div>

      {/* Group Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {groups.map(g => (
          <button
            key={g}
            onClick={() => setFilterGroup(g)}
            className={`px-3 py-1 rounded-md text-xs font-medium transition whitespace-nowrap ${
              filterGroup === g
                ? "bg-indigo-600 text-white"
                : "bg-slate-900 text-slate-400 border border-slate-800 hover:bg-slate-800"
            }`}
          >
            {g === "ALL" ? `全部 (${sources.length})` : g}
          </button>
        ))}
      </div>

      {/* Sources List Table */}
      <div className="sources-table bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto shadow-sm">
        <table className="w-full text-left text-sm text-slate-300">
          <thead className="bg-slate-900/80 text-xs font-semibold text-slate-400 border-b border-slate-800">
            <tr>
              <th className="p-3.5 pl-5 w-12">
                <input
                  type="checkbox"
                  aria-label="全选当前列表书源"
                  title="全选当前分组书源"
                  checked={allVisibleSelected}
                  ref={element => {
                    if (element) element.indeterminate = selectedVisibleCount > 0 && !allVisibleSelected;
                  }}
                  onChange={toggleVisibleSources}
                  className="h-4 w-4 accent-indigo-500 cursor-pointer"
                />
              </th>
              <th className="p-3.5 pl-5">书源名称</th>
              <th className="p-3.5">分组</th>
              <th className="p-3.5">基础域名</th>
              <th className="p-3.5">权重</th>
              <th className="p-3.5">状态</th>
              <th className="p-3.5 text-right pr-5">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {filteredSources.map((s) => (
              <tr key={s.id} className="hover:bg-slate-800/40 transition">
                <td className="p-3.5 pl-5">
                  <input
                    type="checkbox"
                    aria-label={`选择书源 ${s.bookSourceName}`}
                    checked={selectedSourceIds.has(s.id)}
                    onChange={() => toggleSourceSelection(s.id)}
                    className="h-4 w-4 accent-indigo-500 cursor-pointer"
                  />
                </td>
                <td className="source-name-cell p-3.5 pl-5 font-medium text-slate-100">
                  <span className="source-name-main">
                    <span
                      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
                        sourceHealth[s.id]
                          ? sourceHealth[s.id].ok
                            ? "bg-emerald-400"
                            : "bg-red-400"
                          : "bg-slate-600"
                      }`}
                      title={
                        sourceHealth[s.id]
                          ? sourceHealth[s.id].ok
                            ? `验证通过：解析到 ${sourceHealth[s.id].resultCount} 条结果`
                            : `验证失败：${sourceHealth[s.id].error}`
                          : "尚未验证"
                      }
                      aria-label={
                        sourceHealth[s.id]
                          ? sourceHealth[s.id].ok
                            ? "验证通过"
                            : "验证失败"
                          : "尚未验证"
                      }
                    />
                    <span className="source-name-label">{s.bookSourceName}</span>
                  </span>
                  {s.is_builtin && (
                    <span className="source-name-tag text-[10px] bg-indigo-950 text-indigo-400 px-1.5 py-0.5 rounded border border-indigo-800/40">
                      内置
                    </span>
                  )}
                </td>
                <td className="p-3.5">
                  <span className="source-group-tag text-xs bg-slate-800 text-slate-300 px-2 py-0.5 rounded">
                    {s.bookSourceGroup || "默认"}
                  </span>
                </td>
                <td className="p-3.5 text-xs text-slate-400 font-mono max-w-xs truncate">
                  {s.bookSourceUrl}
                </td>
                <td className="p-3.5 text-xs text-slate-300 tabular-nums">
                  {s.weight || 0}
                </td>
                <td className="p-3.5">
                  <button
                    onClick={() => toggleSourceEnabled(s)}
                    className={`source-status-tag px-2.5 py-1 rounded text-xs font-medium transition ${
                      s.enabled
                        ? "bg-emerald-950/60 text-emerald-300 border border-emerald-800/50"
                        : "bg-slate-800 text-slate-500 border border-slate-700"
                    }`}
                  >
                    {s.enabled ? "已启用" : "已停用"}
                  </button>
                </td>
                <td className="p-3.5 text-right pr-5 space-x-2">
                  <button
                    onClick={() => deleteSource(s)}
                    className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded transition"
                    title="删除此书源"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// 4. DOWNLOADS VIEW
// ---------------------------------------------------------------------
function DownloadsView({ downloads, onReload, showToast, requestConfirmation }) {
  const handleTaskAction = async (id, action, title) => {
    if (
      action === "delete" &&
      !(await requestConfirmation({
        title: "删除下载任务",
        message: `确定要删除《${title}》的下载任务及离线缓存吗？`,
        confirmLabel: "删除",
        destructive: true
      }))
    ) return;

    try {
      await apiFetch(`./api/downloads/${id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action })
      });
      const messages = {
        delete: `已删除下载任务《${title}》`,
        pause: `已请求暂停《${title}》，当前章节结束后将停止`,
        resume: `已继续下载《${title}》`,
        retry: `已重新开始下载《${title}》的失败章节`
      };
      showToast(messages[action] || "下载任务已更新");
      await onReload();
    } catch (e) {
      showToast(`操作失败: ${e.message}`, "error");
    }
  };

  return (
    <div className="p-8 max-w-7xl mx-auto w-full space-y-6">
      <div className="flex items-center justify-between border-b border-slate-800 pb-5">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
            <DownloadCloud className="w-6 h-6 text-indigo-400" />
            下载与离线导出
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            将网络小说批量抓取并存储于 D1 SQLite 数据库，支持导出为 TXT 文件
          </p>
        </div>
        <button
          onClick={onReload}
          className="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-2 rounded-lg text-xs font-medium transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          刷新任务列表
        </button>
      </div>

      {downloads.length === 0 ? (
        <div className="border border-dashed border-slate-800 rounded-2xl p-12 text-center my-8 bg-slate-900/30">
          <Download className="w-12 h-12 text-slate-600 mx-auto mb-3 stroke-[1.5]" />
          <h3 className="text-lg font-semibold text-slate-200">暂无下载任务</h3>
          <p className="text-slate-400 text-sm mt-1 max-w-md mx-auto">
            在搜索结果或书籍详情页中，点击“批量下载”，即可在后台离线抓取全书章节。
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {downloads.map((d) => {
            const total = d.total_chapters || 1;
            const downloaded = d.downloaded_chapters || 0;
            const completedChapters = Number(d.completed_chapters ?? downloaded);
            const failedChapters = Number(d.failed_chapters || 0);
            const pct = Math.min(100, Math.round((downloaded / total) * 100));
            const sizeMB = (d.file_size / (1024 * 1024)).toFixed(2);
            const canExport = ["completed", "partial_failed"].includes(d.status) && completedChapters > 0;
            const canRetry = failedChapters > 0 && !["downloading", "paused"].includes(d.status);
            const progressColor = ["failed", "partial_failed"].includes(d.status)
              ? "bg-rose-500"
              : d.status === "completed"
              ? "bg-emerald-500"
              : d.status === "paused"
              ? "bg-amber-500"
              : "bg-indigo-500";

            return (
              <div
                key={d.id}
                className="download-task-card bg-[#111827] border border-slate-800 rounded-xl p-5 shadow-sm space-y-3"
              >
                <div className="download-task-header flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
                  <div className="download-task-info min-w-0 flex-1">
                    <div className="download-task-title-line flex flex-wrap items-center gap-2">
                      <h3 className="min-w-0 break-words text-lg font-bold text-slate-100">{d.book_title}</h3>
                      <span className="max-w-full whitespace-normal break-words text-xs bg-slate-800 text-slate-400 px-2 py-0.5 rounded">
                        {d.author || "未知作者"}
                      </span>
                      <span className="max-w-full whitespace-normal break-words text-xs bg-indigo-950 text-indigo-400 px-2 py-0.5 rounded border border-indigo-800/40">
                        {d.source_name || "书源"}
                      </span>
                    </div>
                    <p className="mt-1 break-words text-xs text-slate-500 font-mono">
                      创建时间：{new Date(d.created_at).toLocaleString("zh-CN")} · 已缓存约 {sizeMB} MB
                    </p>
                  </div>

                  <div className="download-task-actions flex flex-wrap items-center justify-start sm:justify-end gap-2">
                    {d.status === "downloading" && (
                      <button
                        onClick={() => handleTaskAction(d.id, "pause", d.book_title)}
                        className="inline-flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 px-3 py-1.5 rounded-md text-xs font-medium transition"
                      >
                        <Pause className="w-3.5 h-3.5" />
                        暂停
                      </button>
                    )}

                    {d.status === "paused" && (
                      <button
                        onClick={() => handleTaskAction(d.id, "resume", d.book_title)}
                        className="inline-flex items-center gap-1.5 bg-brand-50 hover:bg-brand-100 text-brand-700 border border-brand-100 px-3 py-1.5 rounded-md text-xs font-medium transition"
                      >
                        <Play className="w-3.5 h-3.5" />
                        继续
                      </button>
                    )}

                    {canRetry && (
                      <button
                        onClick={() => handleTaskAction(d.id, "retry", d.book_title)}
                        className="inline-flex items-center gap-1.5 bg-brand-50 hover:bg-brand-100 text-brand-700 border border-brand-100 px-3 py-1.5 rounded-md text-xs font-medium transition"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        重试 {failedChapters} 章
                      </button>
                    )}

                    {canExport && (
                      <a
                        href={`./api/downloads/${d.id}/export.txt`}
                        download={`${d.book_title}.txt`}
                        className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white px-3.5 py-1.5 rounded-md text-xs font-medium transition shadow-sm"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        导出 TXT 文件
                      </a>
                    )}

                    <button
                      onClick={() => handleTaskAction(d.id, "delete", d.book_title)}
                      className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded transition"
                      title="删除任务"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Download Progress Bar */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className="flex items-center gap-1.5">
                      {d.status === "downloading" ? (
                        <span className="text-indigo-400 font-medium flex items-center gap-1">
                          <RefreshCw className="w-3 h-3 animate-spin" />
                          正在离线下载中...
                        </span>
                      ) : d.status === "paused" ? (
                        <span className="text-amber-700 font-medium flex items-center gap-1">
                          <Pause className="w-3 h-3" />
                          已暂停
                        </span>
                      ) : d.status === "completed" ? (
                        <span className="text-emerald-400 font-medium flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          全本已下载完成
                        </span>
                      ) : d.status === "partial_failed" ? (
                        <span className="text-rose-600 font-medium flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" />
                          部分失败，{failedChapters} 章未下载
                        </span>
                      ) : d.status === "failed" ? (
                        <span className="text-rose-600 font-medium flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" />
                          下载失败，{failedChapters} 章未下载
                        </span>
                      ) : (
                        <span>状态: {d.status}</span>
                      )}
                    </span>
                    <span className="font-mono tabular-nums">
                      {downloaded} / {total} 章 ({pct}%)
                    </span>
                  </div>

                  <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${progressColor}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// 5. DEBUGGER VIEW
// ---------------------------------------------------------------------
function DebuggerView({ sources, showToast }) {
  const [selectedSourceId, setSelectedSourceId] = useState(sources[0]?.id || "");
  const [testKeyword, setTestKeyword] = useState("三国");
  const [testUrl, setTestUrl] = useState("");
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const runTest = async () => {
    const src = sources.find(s => s.id === selectedSourceId) || sources[0];
    if (!src) {
      showToast("请先选择书源", "error");
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    try {
      const res = await apiFetch("./api/sources/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: src,
          testKeyword,
          testUrl: testUrl.trim() || undefined
        })
      });

      setTestResult(res);
    } catch (e) {
      setTestResult({ ok: false, error: e.message });
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <div className="p-8 max-w-7xl mx-auto w-full space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
          <Code2 className="w-6 h-6 text-indigo-400" />
          阅读书源规则调试器
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          实时测试 CSS / XPath / Regex 提取规则，定位抓取耗时与节点语法
        </p>
      </div>

      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">选择要测试的书源：</label>
            <select
              value={selectedSourceId}
              onChange={(e) => setSelectedSourceId(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200"
            >
              {sources.map(s => (
                <option key={s.id} value={s.id}>{s.bookSourceName} ({s.bookSourceUrl})</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">测试类型：</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={testKeyword}
                onChange={(e) => setTestKeyword(e.target.value)}
                placeholder="搜索关键词 (例如: 三国)"
                className="flex-1 bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-600"
              />
              <button
                onClick={runTest}
                disabled={isTesting}
                className="bg-indigo-600 hover:bg-indigo-500 text-white px-5 py-2 rounded-lg text-sm font-medium transition shrink-0 disabled:opacity-50"
              >
                {isTesting ? "调试中..." : "运行调试"}
              </button>
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-400 mb-1.5">或直接指定详情页/目录 URL 测试：</label>
          <input
            type="text"
            value={testUrl}
            onChange={(e) => setTestUrl(e.target.value)}
            placeholder="例如: https://www.bi77.com/book/1234/ (留空则执行搜索测试)"
            className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-600"
          />
        </div>
      </div>

      {/* Debug Output */}
      {testResult && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3 font-mono text-xs">
          <div className="flex items-center justify-between text-slate-300 pb-2 border-b border-slate-800">
            <span className="font-bold text-sm text-indigo-400">调试输出结果</span>
            <span className="text-slate-500">耗时: {testResult.elapsed} ms</span>
          </div>

          <pre className="text-slate-300 bg-slate-950 p-4 rounded-lg overflow-x-auto max-h-96">
            {JSON.stringify(testResult, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// 6. FULLSCREEN READER MODAL
// ---------------------------------------------------------------------
function ReaderModal({ readerState, onClose, onChapterChange, onAddToBookshelf, onStartDownload }) {
  const [fontSize, setFontSize] = useState(18);
  const [theme, setTheme] = useState("dark"); // dark | oled | sepia | light
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const { book, chapterIndex, chapters, currentChapter, content } = readerState;
  const total = chapters.length;

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "ArrowLeft" && chapterIndex > 0) {
        onChapterChange(chapterIndex - 1);
      } else if (e.key === "ArrowRight" && chapterIndex < total - 1) {
        onChapterChange(chapterIndex + 1);
      } else if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [chapterIndex, total]);

  const themeClasses = {
    dark: "bg-[#0F172A] text-slate-200 border-slate-800",
    oled: "bg-black text-slate-300 border-neutral-900",
    sepia: "bg-[#FBF0D9] text-[#3D2C1F] border-[#E8DAB7]",
    light: "bg-white text-slate-800 border-slate-200"
  }[theme];

  return (
    <div className={`reader-overlay fixed inset-0 z-50 flex flex-col ${themeClasses} transition-colors duration-200`}>
      {/* Top Controls Bar */}
      <header className="h-14 px-6 border-b flex items-center justify-between shrink-0 select-none bg-black/10 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-black/10 transition"
            title="退出阅读"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div>
            <h2 className="font-bold text-sm truncate max-w-xs sm:max-w-md">{book.title}</h2>
            <p className="text-[11px] opacity-75 truncate">{currentChapter?.title}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setTocOpen(!tocOpen)}
            className="p-2 rounded-lg hover:bg-black/10 transition text-xs font-medium flex items-center gap-1"
          >
            <ListFilter className="w-4 h-4" />
            <span className="hidden sm:inline">目录</span>
          </button>

          <button
            onClick={() => setSettingsOpen(!settingsOpen)}
            className="p-2 rounded-lg hover:bg-black/10 transition text-xs font-medium flex items-center gap-1"
          >
            <Type className="w-4 h-4" />
            <span className="hidden sm:inline">设置</span>
          </button>

          <button
            onClick={onAddToBookshelf}
            className="p-2 rounded-lg hover:bg-black/10 transition text-xs font-medium flex items-center gap-1"
            title="加书架"
          >
            <BookMarked className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Reader Body Content */}
      <main className="flex-1 overflow-y-auto px-4 py-8 sm:px-12 md:px-24 max-w-4xl mx-auto w-full">
        <h1 className="text-2xl font-bold mb-8 text-center leading-snug">{currentChapter?.title}</h1>

        <div
          className="reader-content space-y-6 leading-relaxed select-text"
          style={{ fontSize: `${fontSize}px` }}
        >
          {content.split("\n\n").map((para, i) => (
            <p key={i}>{para}</p>
          ))}
        </div>

        {/* Chapter Bottom Nav */}
        <div className="mt-16 pt-8 border-t border-black/10 flex items-center justify-between gap-4">
          <button
            onClick={() => onChapterChange(chapterIndex - 1)}
            disabled={chapterIndex <= 0}
            className="px-4 py-2 rounded-lg bg-black/10 hover:bg-black/20 text-sm font-medium transition disabled:opacity-30"
          >
            上一章
          </button>

          <span className="text-xs opacity-75 tabular-nums">
            {chapterIndex + 1} / {total} 章
          </span>

          <button
            onClick={() => onChapterChange(chapterIndex + 1)}
            disabled={chapterIndex >= total - 1}
            className="px-4 py-2 rounded-lg bg-black/10 hover:bg-black/20 text-sm font-medium transition disabled:opacity-30"
          >
            下一章
          </button>
        </div>
      </main>

      {/* Table of Contents Drawer */}
      {tocOpen && (
        <div className="fixed inset-y-0 left-0 z-50 w-80 bg-slate-900 text-slate-100 shadow-2xl border-r border-slate-800 flex flex-col">
          <div className="p-4 border-b border-slate-800 flex items-center justify-between">
            <h3 className="font-bold text-sm">目录 ({total} 章)</h3>
            <button onClick={() => setTocOpen(false)} className="p-1 text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 divide-y divide-slate-800/50 text-xs">
            {chapters.map((ch, idx) => (
              <button
                key={idx}
                onClick={() => {
                  onChapterChange(idx);
                  setTocOpen(false);
                }}
                className={`w-full text-left p-2.5 rounded transition truncate ${
                  idx === chapterIndex
                    ? "bg-indigo-600 text-white font-semibold"
                    : "text-slate-300 hover:bg-slate-800"
                }`}
              >
                {ch.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Reader Settings Floating Popup */}
      {settingsOpen && (
        <div className="fixed top-16 right-6 z-50 w-72 bg-slate-900 text-slate-100 border border-slate-800 rounded-xl p-4 shadow-2xl space-y-4 text-xs">
          <div>
            <label className="block text-slate-400 mb-1.5 font-medium">字号大小 ({fontSize}px)：</label>
            <div className="flex items-center gap-3">
              <span className="text-xs">A-</span>
              <input
                type="range"
                min="14"
                max="28"
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value))}
                className="flex-1 accent-indigo-500"
              />
              <span className="text-base font-bold">A+</span>
            </div>
          </div>

          <div>
            <label className="block text-slate-400 mb-1.5 font-medium">阅读背景主题：</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setTheme("dark")}
                className={`p-2 rounded-lg border text-center font-medium ${
                  theme === "dark" ? "border-indigo-500 bg-slate-800 text-indigo-400" : "border-slate-800 bg-slate-950 text-slate-400"
                }`}
              >
                深色模式
              </button>
              <button
                onClick={() => setTheme("oled")}
                className={`p-2 rounded-lg border text-center font-medium ${
                  theme === "oled" ? "border-indigo-500 bg-black text-indigo-400" : "border-slate-800 bg-black text-slate-400"
                }`}
              >
                极黑 OLED
              </button>
              <button
                onClick={() => setTheme("sepia")}
                className={`p-2 rounded-lg border text-center font-medium ${
                  theme === "sepia" ? "border-amber-600 bg-[#FBF0D9] text-amber-900" : "border-slate-800 bg-[#FBF0D9] text-[#3D2C1F]"
                }`}
              >
                护眼羊皮纸
              </button>
              <button
                onClick={() => setTheme("light")}
                className={`p-2 rounded-lg border text-center font-medium ${
                  theme === "light" ? "border-indigo-500 bg-white text-slate-900" : "border-slate-800 bg-white text-slate-700"
                }`}
              >
                明亮白昼
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// 7. BOOK DETAIL MODAL
// ---------------------------------------------------------------------
function BookDetailModal({ data, onClose, onStartReading, onAddToBookshelf, onCreateDownload }) {
  const { info, chapters, sourceName } = data;
  const chapterList = Array.isArray(chapters) ? chapters : [];

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" aria-busy={data.loading}>
      <div className="bg-[#111827] border border-slate-800 w-full max-w-3xl rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90dvh]">
        {/* Header */}
        <div className="p-5 border-b border-slate-800 flex items-start justify-between gap-4">
          <div className="flex gap-4">
            <div className="w-20 h-28 rounded-lg bg-slate-800 overflow-hidden shrink-0 border border-slate-700">
              {data.loading ? (
                <div className="h-full w-full animate-pulse bg-slate-700" />
              ) : info.coverUrl ? (
                <img src={info.coverUrl} alt={info.title} className="w-full h-full object-cover" />
              ) : null}
            </div>

            <div className="min-w-0 flex-1">
              {data.loading ? (
                <div className="space-y-3 pt-1">
                  <div className="h-5 w-48 max-w-full animate-pulse rounded bg-slate-700" />
                  <div className="h-3 w-28 animate-pulse rounded bg-slate-800" />
                  <div className="h-5 w-20 animate-pulse rounded bg-slate-800" />
                  <div className="space-y-2 pt-1">
                    <div className="h-3 w-full max-w-md animate-pulse rounded bg-slate-800" />
                    <div className="h-3 w-3/4 max-w-sm animate-pulse rounded bg-slate-800" />
                  </div>
                </div>
              ) : (
                <>
                  <h2 className="text-xl font-bold text-white">{info.title}</h2>
                  <p className="text-xs text-indigo-400 font-medium mt-1">作者：{info.author || "未知"}</p>
                  <span className="inline-block mt-2 text-[11px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded">
                    来源：{sourceName}
                  </span>
                  <p className="text-xs text-slate-400 line-clamp-2 mt-2">{info.intro || "暂无简介"}</p>
                </>
              )}
            </div>
          </div>

          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Action Bar */}
        <div className="p-4 bg-slate-900/60 border-b border-slate-800 flex items-center justify-between text-xs">
          {data.loading ? (
            <div className="h-4 w-20 animate-pulse rounded bg-slate-800" />
          ) : (
            <span className="text-slate-400 font-medium">共 {chapterList.length} 章节</span>
          )}

          <div className="flex gap-2">
            {!data.loading && (
              <button
                onClick={onAddToBookshelf}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md font-medium transition"
              >
                + 加入书架
              </button>
            )}
            {!data.loading && chapterList.length > 0 && (
              <>
                <button
                  onClick={() => onCreateDownload(chapterList)}
                  className="px-3 py-1.5 bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 rounded-md font-medium transition"
                >
                  全本离线下载
                </button>
                <button
                  onClick={() => onStartReading(0)}
                  className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-md transition"
                >
                  从第一章阅读
                </button>
              </>
            )}
          </div>
        </div>

        {/* Chapters List Grid */}
        {data.loading ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 grid grid-cols-3 lg:grid-cols-4 gap-2" aria-label="正在加载章节目录">
            {Array.from({ length: 12 }, (_, index) => (
              <div key={index} className="min-h-12 rounded border border-slate-800 bg-slate-900 p-2.5">
                <div className={`h-3 animate-pulse rounded bg-slate-800 ${index % 3 === 0 ? "w-3/4" : "w-full"}`} />
                <div className="mt-2 h-3 w-1/2 animate-pulse rounded bg-slate-800" />
              </div>
            ))}
          </div>
        ) : chapterList.length > 0 ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 grid grid-cols-3 lg:grid-cols-4 gap-2">
            {chapterList.map((ch, idx) => (
              <button
                key={idx}
                onClick={() => onStartReading(idx)}
                className="min-h-12 p-2.5 bg-slate-900 hover:bg-indigo-950/50 hover:text-indigo-300 border border-slate-800 rounded text-left text-xs leading-5 whitespace-normal break-words text-slate-300 transition"
              >
                {ch.title}
              </button>
            ))}
          </div>
        ) : (
          <div className="min-h-64 flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-slate-400">
              <AlertCircle className="h-6 w-6" />
            </div>
            <h3 className="text-sm font-semibold text-slate-200">暂未获取到章节目录</h3>
            <p className="mt-2 max-w-sm text-xs leading-5 text-slate-400">
              {data.error
                ? `目录加载失败：${data.error}`
                : "可以先将本书加入书架，或检查书源目录规则和目标站点是否可用。"}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// 8. IMPORT BOOK SOURCES MODAL
// ---------------------------------------------------------------------
function ImportSourcesModal({ onClose, onSuccess, showToast }) {
  const [activeTab, setActiveTab] = useState("json");
  const [jsonText, setJsonText] = useState("");
  const [subscriptionUrl, setSubscriptionUrl] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleImportJson = async () => {
    if (!jsonText.trim()) return;
    setIsSubmitting(true);
    try {
      const parsed = JSON.parse(jsonText);
      const res = await apiFetch("./api/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed)
      });
      onSuccess(res.importedCount || 1);
    } catch (err) {
      showToast(`JSON 解析或导入失败: ${err.message}`, "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleImportSubscription = async () => {
    if (!subscriptionUrl.trim()) return;
    setIsSubmitting(true);
    try {
      showToast("正在获取订阅源内容...", "info");
      const subRes = await fetch(subscriptionUrl);
      const data = await subRes.json();
      const res = await apiFetch("./api/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data)
      });
      onSuccess(res.importedCount || 1);
    } catch (err) {
      showToast(`订阅抓取失败: ${err.message}`, "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#111827] border border-slate-800 w-full max-w-xl rounded-2xl overflow-hidden shadow-2xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-white">导入阅读 3.0 书源 (Legado Format)</h3>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex border-b border-slate-800 gap-4 text-sm font-medium">
          <button
            onClick={() => setActiveTab("json")}
            className={`pb-2 border-b-2 transition ${
              activeTab === "json" ? "border-indigo-500 text-indigo-400" : "border-transparent text-slate-400"
            }`}
          >
            黏贴 JSON 规则
          </button>
          <button
            onClick={() => setActiveTab("url")}
            className={`pb-2 border-b-2 transition ${
              activeTab === "url" ? "border-indigo-500 text-indigo-400" : "border-transparent text-slate-400"
            }`}
          >
            网络网络订阅链接
          </button>
        </div>

        {activeTab === "json" ? (
          <div className="space-y-3">
            <textarea
              rows={8}
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              placeholder="请黏贴 Legado 3.0 JSON 对象或 JSON 规则数组..."
              className="w-full bg-slate-900 border border-slate-800 rounded-lg p-3 text-xs font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
            />
            <button
              onClick={handleImportJson}
              disabled={isSubmitting || !jsonText}
              className="w-full bg-indigo-600 hover:bg-indigo-500 text-white py-2.5 rounded-lg text-sm font-medium transition disabled:opacity-50"
            >
              解析并导入 JSON
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <input
              type="text"
              value={subscriptionUrl}
              onChange={(e) => setSubscriptionUrl(e.target.value)}
              placeholder="输入网络 Legado 3.0 书源订阅 URL (例如 GitHub/Gitee raw 链接)"
              className="w-full bg-slate-900 border border-slate-800 rounded-lg p-3 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
            />
            <button
              onClick={handleImportSubscription}
              disabled={isSubmitting || !subscriptionUrl}
              className="w-full bg-indigo-600 hover:bg-indigo-500 text-white py-2.5 rounded-lg text-sm font-medium transition disabled:opacity-50"
            >
              在线抓取并导入
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// Mount Root
const root = createRoot(document.getElementById("root"));
root.render(<App />);
