export interface LegadoSourceRule {
  bookSourceUrl: string;
  bookSourceName: string;
  bookSourceGroup?: string;
  bookSourceType?: number;
  bookSourceComment?: string;
  enabled?: boolean;
  weight?: number;
  header?: string | Record<string, string>;
  searchUrl?: string;
  exploreUrl?: string;
  ruleSearch?: {
    bookList?: string;
    name?: string;
    author?: string;
    kind?: string;
    wordCount?: string;
    lastChapter?: string;
    intro?: string;
    coverUrl?: string;
    bookUrl?: string;
    checkKeyWord?: string;
  };
  ruleBookInfo?: {
    init?: string;
    name?: string;
    author?: string;
    kind?: string;
    wordCount?: string;
    lastChapter?: string;
    intro?: string;
    coverUrl?: string;
    tocUrl?: string;
  };
  ruleExplore?: {
    bookList?: string;
    name?: string;
    author?: string;
    kind?: string;
    intro?: string;
    coverUrl?: string;
    bookUrl?: string;
  };
  ruleToc?: {
    chapterList?: string;
    chapterName?: string;
    chapterUrl?: string;
    isVip?: string;
    updateTime?: string;
    nextTocUrl?: string;
  };
  ruleContent?: {
    content?: string;
    nextContentUrl?: string;
    replaceRegex?: string;
  };
}

export const BUILTIN_SOURCES: LegadoSourceRule[] = [
  {
    bookSourceUrl: "https://so.html5.qq.com#🎃",
    bookSourceName: "🍊 QQ浏览器#bybk.cc",
    bookSourceGroup: "正版",
    bookSourceType: 0,
    enabled: true,
    weight: 0,
    header: JSON.stringify({
      "User-Agent": "Mozilla/5.0 (Linux; U; Android 13; zh-cn; V2183A Build/TP1A.220624.014) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/89.0.4389.72 MQQBrowser/13.4 Mobile Safari/537.36 COVC/046223",
      Referer: "https://novel.html5.qq.com/"
    }),
    searchUrl: "https://so.html5.qq.com/ajax/real/search_result?tabId=360&q={{key}}",
    ruleSearch: {
      bookList: "$.data.state[*]",
      name: "$..title",
      author: "$..author",
      kind: "$.groupID##.*_##",
      intro: "$..abstract",
      coverUrl: "$..cover_url",
      bookUrl: "https://novel.html5.qq.com/qbread/api/novel/bookInfo?resourceId={{book.kind}}",
      checkKeyWord: ""
    },
    ruleBookInfo: {
      name: "$..resourceName",
      author: "$..author",
      kind: "$..resourceID",
      wordCount: "$..contentsize",
      lastChapter: "$..lastSerialname",
      intro: "$..summary",
      coverUrl: "$..picurl",
      tocUrl: "https://novel.html5.qq.com/qbread/api/book/all-chapter?bookId={{book.kind}}"
    },
    ruleToc: {
      chapterList: "$..rows[*]",
      chapterName: "$.serialName",
      chapterUrl: "$.serialID\n@js:\nlet data = JSON.stringify({\n  ContentAnchorBatch: [{\n    BookID: book.kind,\n    ChapterSeqNo: [\n      result\n    ]\n  }],\n  Scene: \"chapter\"\n})\nlet option = {\"method\":\"POST\",\"body\":data}\n\"https://novel.html5.qq.com/be-api/content/ads-read,\"+JSON.stringify(option)"
    },
    ruleContent: {
      content: "$.data.Content[0].Content"
    }
  },
  {
    bookSourceUrl: "https://www.layuzhaiwu.xyz#🎃",
    bookSourceName: "笔趣阁🎃#51#bybk.cc",
    bookSourceGroup: "常规",
    bookSourceType: 0,
    enabled: true,
    weight: 0,
    exploreUrl: "[{\"title\":\"榜    单\",\"url\":\"\",\"style\":{\"layout_flexBasisPercent\":1,\"layout_flexGrow\":1}},{\"title\":\"最近更新\",\"url\":\"/top_lastupdate/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"最新入库\",\"url\":\"/top_postdate/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"总点击榜\",\"url\":\"/top_allvisit/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"月点击榜\",\"url\":\"/top_monthvisit/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"总推荐榜\",\"url\":\"/top_allvote/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"月推荐榜\",\"url\":\"/top_monthvote/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"总月票榜\",\"url\":\"/top_allvipvote/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"总鲜花榜\",\"url\":\"/top_allflower/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"月勤更榜\",\"url\":\"/top_monthwords/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"收藏榜\",\"url\":\"/top_goodnum/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"字数榜\",\"url\":\"/top_words/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"新书榜\",\"url\":\"/top_newhot/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"分    类\",\"url\":\"\",\"style\":{\"layout_flexBasisPercent\":1,\"layout_flexGrow\":1}},{\"title\":\"玄幻奇幻\",\"url\":\"/xuanhuan/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"武侠仙侠\",\"url\":\"/wuxia/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"都市生活\",\"url\":\"/dushi/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"穿越历史\",\"url\":\"/chuanyue/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"科幻未来\",\"url\":\"kehuan/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"游戏竞技\",\"url\":\"youxi/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"其他类型\",\"url\":\"qita/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.29}}]",
    ruleBookInfo: {
      name: "[property$=book_name]@content",
      author: "[property$=author]@content",
      kind: "[property~=category|status|update_time]@content##\\s.*",
      lastChapter: "[property$=latest_chapter_name]@content",
      intro: "[property$=description]@content##(^|[。！？]+[”」）】]?)##$1<br>",
      coverUrl: "[property$=image]@content",
      init: ""
    },
    ruleExplore: {
      bookList: ".lst-item",
      name: "h2@text",
      author: "span.0@text",
      kind: "span.1@text",
      intro: "a.1@text",
      coverUrl: "img@_src",
      bookUrl: "a.0@href"
    },
    ruleSearch: {
      bookList: "#hism",
      name: "a.1@text",
      author: "span.1@text",
      kind: "span.0@text",
      lastChapter: "a.2@text",
      intro: "p.0@text",
      coverUrl: "img@_src",
      bookUrl: "a.1@href"
    },
    ruleToc: {
      chapterList: "#chapterList li a",
      chapterName: "text",
      chapterUrl: "href"
    },
    ruleContent: {
      content: "#TextContent@html"
    },
    searchUrl: "/search.html,{\n  \"method\":\"POST\",\n  \"body\":\"searchkey={{key}}\"\n\t}"
  },
  {
    bookSourceUrl: "http://www.mayitxt.org/",
    bookSourceName: "蚂蚁阅读#bybk.cc",
    bookSourceGroup: "常规",
    bookSourceType: 0,
    enabled: true,
    weight: 0,
    exploreUrl: "[{\"title\":\"❀榜单❀\",\"url\":\"\",\"style\":{\"layout_flexBasisPercent\":1,\"layout_flexGrow\":1}},{\"title\":\"总点击榜\",\"url\":\"/top/allvisit/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"总推荐榜\",\"url\":\"/top/allvote/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"月点击榜\",\"url\":\"/top/monthvisit/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"月推荐榜\",\"url\":\"/top/monthvote/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"周点击榜\",\"url\":\"/top/weekvisit/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"周推荐榜\",\"url\":\"/top/weekvote/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"最新更新\",\"url\":\"/top/postdate/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"最新入库\",\"url\":\"/top_postdate/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"总收藏榜\",\"url\":\"/top/goodnum/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"字数榜\",\"url\":\"/top/size/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"❀分类❀\",\"url\":\"\",\"style\":{\"layout_flexBasisPercent\":1,\"layout_flexGrow\":1}},{\"title\":\"玄幻\",\"url\":\"/sort/1/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"仙侠\",\"url\":\"/sort/2/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"都市\",\"url\":\"/sort/3/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"历史\",\"url\":\"/sort/4/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"军事\",\"url\":\"/sort/5/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"悬疑\",\"url\":\"/sort/6/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"科幻\",\"url\":\"/sort/7/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"游戏\",\"url\":\"/sort/8/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"现言\",\"url\":\"/sort/9/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"古言\",\"url\":\"/sort/10/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"穿越\",\"url\":\"/sort/11/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"青春\",\"url\":\"/sort/12/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"豪门\",\"url\":\"/sort/14/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"耽美\",\"url\":\"/sort/15/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}},{\"title\":\"其他\",\"url\":\"/sort/13/{{page}}.html\",\"style\":{\"layout_flexBasisPercent\":0.25,\"layout_flexGrow\":1}}]",
    ruleBookInfo: {
      name: "id.main_title@h1@text",
      author: "class.book_name@i@text",
      intro: "class.brief breviary@text",
      coverUrl: "class.book_left@tag.a@tag.img@src",
      lastChapter: "class.list@tag.a@text",
      tocUrl: "class.button_list@tag.a.2@href",
      wordCount: "class.data_list@em.0@text"
    },
    ruleSearch: {
      bookList: "class.BOX@tbody@tr!0",
      name: "td.2@text",
      author: "td.5@text",
      kind: "td.1@text&&td.4@text&&td.6@text",
      lastChapter: "td.3@text",
      bookUrl: "td.2@a@href"
    },
    ruleToc: {
      chapterList: "class.bd@li",
      chapterName: "text",
      chapterUrl: "tag.a@href"
    },
    ruleContent: {
      content: "id.ChapterContents@html##最新网址：www.mayitxt.org|免费小说*请记住蚂蚁阅读网www.mayitxt.com|***"
    },
    searchUrl: "/modules/article/search.php?q={{key}}&searchtype=all&s=17333194950446968473/,{\n  \"method\": \"get\"\n}"
  }
];
