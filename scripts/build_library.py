#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
扫描 books/ 文件夹下的 .epub / .pdf / .txt 文件，
自动生成带搜索筛选的 index.html 与 README.md 书单。
"""
import html
import json
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone, timedelta
from pathlib import Path

# ===== 基本配置（如需修改仓库名或阅读器地址，只改这里）=====
GITHUB_USER = "taiwanjh1103-spec"
REPO_NAME = "wg_history"
READER_BASE = f"https://{GITHUB_USER}.github.io/epubjs/"
SITE_BASE = f"https://{GITHUB_USER}.github.io/{REPO_NAME}/"
BOOKS_DIR = Path("books")
SITE_TITLE = "六七十年代历史研究资料库"
SITE_INTRO = (
    "本仓库陆续整理发布二十世纪六七十年代相关历史研究资料。"
    "当前主要工作，是将散落民间的当事人回忆录自 PDF 档案悉心校订、"
    "重排为便于阅读、检索与流传的 EPUB 电子书，免使前辈亲历者留下的宝贵历史经验与一手记录随时间散佚。"
)
REPO_URL = f"https://github.com/{GITHUB_USER}/{REPO_NAME}"
SUPPORTED_EXTS = {".epub", ".pdf", ".txt"}


def human_size(num_bytes: int) -> str:
    size = float(num_bytes)
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024.0 or unit == "GB":
            if unit == "B":
                return f"{int(size)} {unit}"
            return f"{size:.1f} {unit}"
        size /= 1024.0
    return f"{num_bytes} B"


def extract_epub_meta(epub_path: Path):
    """尝试读取 EPUB 内部 metadata 的书名与作者；失败则返回 (None, None)。"""
    try:
        with zipfile.ZipFile(epub_path, "r") as zf:
            if "META-INF/container.xml" not in zf.namelist():
                return None, None
            container = ET.fromstring(zf.read("META-INF/container.xml"))
            rootfile = container.find(".//{*}rootfile")
            if rootfile is None:
                return None, None
            opf_path = rootfile.attrib.get("full-path", "")
            if not opf_path or opf_path not in zf.namelist():
                return None, None
            opf = ET.fromstring(zf.read(opf_path))
            title_el = opf.find(".//{http://purl.org/dc/elements/1.1/}title")
            creator_el = opf.find(".//{http://purl.org/dc/elements/1.1/}creator")
            title = title_el.text.strip() if (title_el is not None and title_el.text) else None
            author = creator_el.text.strip() if (creator_el is not None and creator_el.text) else None
            return title, author
    except Exception:
        return None, None


def parse_filename_meta(stem: str):
    """按 '书名_作者' 或 '书名—作者' 拆分；否则作者留空。"""
    for sep in ("_", "－", "—"):
        if sep in stem:
            parts = [p.strip() for p in stem.split(sep, 1)]
            if len(parts) == 2 and parts[0] and parts[1]:
                return parts[0], parts[1]
    return stem.strip(), ""


def scan_books():
    books = []
    if not BOOKS_DIR.exists():
        return books

    for path in sorted(BOOKS_DIR.rglob("*")):
        if not path.is_file():
            continue
        ext = path.suffix.lower()
        if ext not in SUPPORTED_EXTS:
            continue

        rel_path = path.relative_to(Path(".")).as_posix()
        rel_inside = path.relative_to(BOOKS_DIR).as_posix()
        category = path.relative_to(BOOKS_DIR).parent.as_posix()
        if category == ".":
            category = "默认分类"

        title, author = None, None
        if ext == ".epub":
            title, author = extract_epub_meta(path)

        fn_title, fn_author = parse_filename_meta(path.stem)
        title = title or fn_title
        author = author or fn_author or "—"

        encoded_rel = urllib.parse.quote(rel_path, safe="/")
        file_url = SITE_BASE + encoded_rel
        reader_url = (
            f"{READER_BASE}#/open?url={urllib.parse.quote(file_url, safe='')}"
            f"&name={urllib.parse.quote(path.name, safe='')}"
        )

        books.append({
            "title": title,
            "author": author,
            "format": ext[1:].upper(),
            "category": category,
            "size": human_size(path.stat().st_size),
            "filename": path.name,
            "rel_path": rel_path,
            "download_url": encoded_rel,
            "reader_url": reader_url,
            "rel_inside": rel_inside,
        })

    books.sort(key=lambda x: (x["category"], x["title"], x["format"]))
    return books


def generate_readme(books, updated_str):
    lines = [
        f"# {SITE_TITLE}",
        "",
        SITE_INTRO,
        "",
        f"在线书库主页：[{SITE_BASE}]({SITE_BASE})",
        "",
        "如在阅览中发现错字、标点或引注不妥之处，敬请前往 "
        f"[Issues]({REPO_URL}/issues) 反馈指正，群策群力、务求去伪存真。",
        "",
        f"## 馆藏目录（共 {len(books)} 册）",
        "",
    ]

    if not books:
        lines.append("> 暂无文件。将 `.epub`、`.pdf` 或 `.txt` 放入 `books/` 文件夹后推送，GitHub Actions 会自动更新本目录。")
    else:
        lines.append("| 书名 | 作者 | 格式 | 分类 | 大小 | 操作 |")
        lines.append("| --- | --- | --- | --- | --- | --- |")
        for b in books:
            t = b["title"].replace("|", "｜")
            a = b["author"].replace("|", "｜")
            c = b["category"].replace("|", "｜")
            ops = f"[在线阅读]({b['reader_url']}) ｜ [下载]({b['download_url']})"
            lines.append(f"| {t} | {a} | {b['format']} | {c} | {b['size']} | {ops} |")

    lines.extend([
        "",
        "---",
        f"*最后自动更新于 {updated_str}（UTC+8）*",
        "",
    ])
    return "\n".join(lines)


def generate_html(books, updated_str):
    books_json = json.dumps(books, ensure_ascii=False)
    categories = sorted({b["category"] for b in books})
    cat_options = "\n".join(
        f'<option value="{html.escape(c)}">{html.escape(c)}</option>'
        for c in categories
    )
    has_categories = len(categories) > 1 or (len(categories) == 1 and categories[0] != "默认分类")
    cat_select_html = (
        f'<select id="catFilter" aria-label="按分类筛选"><option value="ALL">全部分类</option>{cat_options}</select>'
        if has_categories
        else ""
    )

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(SITE_TITLE)}</title>
  <style>
    :root {{
      --bg: #f6f3ec;
      --card: #fffdf8;
      --text: #22201c;
      --muted: #665f55;
      --border: #ddd5c7;
      --accent: #8c2d19;
      --accent-hover: #6e2212;
      --tag-epub: #1f5c3e;
      --tag-pdf: #8c2d19;
      --tag-txt: #3a5175;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Noto Serif SC", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.65;
    }}
    .wrap {{
      max-width: 980px;
      margin: 0 auto;
      padding: 36px 20px 60px;
    }}
    header {{
      border-bottom: 2px solid var(--accent);
      padding-bottom: 20px;
      margin-bottom: 24px;
    }}
    h1 {{
      margin: 0 0 10px;
      font-family: "Noto Serif SC", "Songti SC", "STSong", Georgia, serif;
      font-size: clamp(1.6rem, 3vw, 2.2rem);
      color: var(--accent);
      letter-spacing: 0.03em;
    }}
    .intro {{
      margin: 0 0 12px;
      color: var(--muted);
      font-size: 0.96rem;
    }}
    .meta-bar {{
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
      font-size: 0.88rem;
      color: var(--muted);
    }}
    .meta-bar a {{
      color: var(--accent);
      text-decoration: none;
      border-bottom: 1px dashed var(--accent);
    }}
    .controls {{
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-bottom: 18px;
      align-items: center;
    }}
    input[type="search"], select {{
      padding: 9px 12px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--card);
      color: var(--text);
      font-size: 0.95rem;
    }}
    input[type="search"] {{ flex: 1 1 240px; }}
    .fmt-group {{
      display: flex;
      gap: 6px;
    }}
    .fmt-btn {{
      padding: 8px 13px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: var(--card);
      color: var(--text);
      cursor: pointer;
      font-size: 0.88rem;
    }}
    .fmt-btn.active {{
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
    }}
    .count {{
      margin: 0 0 14px;
      font-size: 0.9rem;
      color: var(--muted);
    }}
    .grid {{
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
      gap: 14px;
    }}
    .card {{
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 12px;
    }}
    .card-title {{
      margin: 0 0 6px;
      font-family: "Noto Serif SC", "Songti SC", "STSong", Georgia, serif;
      font-size: 1.08rem;
      line-height: 1.45;
      color: var(--text);
    }}
    .card-meta {{
      font-size: 0.86rem;
      color: var(--muted);
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }}
    .badge {{
      display: inline-block;
      padding: 1px 7px;
      border-radius: 4px;
      color: #fff;
      font-size: 0.76rem;
      font-weight: 600;
      letter-spacing: 0.04em;
    }}
    .badge-EPUB {{ background: var(--tag-epub); }}
    .badge-PDF {{ background: var(--tag-pdf); }}
    .badge-TXT {{ background: var(--tag-txt); }}
    .actions {{
      display: flex;
      gap: 8px;
      margin-top: 4px;
    }}
    .btn {{
      flex: 1;
      text-align: center;
      padding: 7px 10px;
      border-radius: 5px;
      text-decoration: none;
      font-size: 0.88rem;
      transition: background 0.15s;
    }}
    .btn-primary {{
      background: var(--accent);
      color: #fff;
    }}
    .btn-primary:hover {{ background: var(--accent-hover); }}
    .btn-ghost {{
      border: 1px solid var(--border);
      color: var(--text);
      background: transparent;
    }}
    .btn-ghost:hover {{ background: #efeae0; }}
    .empty {{
      grid-column: 1 / -1;
      padding: 36px 20px;
      text-align: center;
      background: var(--card);
      border: 1px dashed var(--border);
      border-radius: 8px;
      color: var(--muted);
    }}
    footer {{
      margin-top: 40px;
      padding-top: 16px;
      border-top: 1px solid var(--border);
      font-size: 0.85rem;
      color: var(--muted);
      text-align: center;
    }}
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>{html.escape(SITE_TITLE)}</h1>
      <p class="intro">{html.escape(SITE_INTRO)}</p>
      <div class="meta-bar">
        <span>馆藏总数：<strong>{len(books)}</strong> 册</span>
        <span>·</span>
        <span>最后更新：{html.escape(updated_str)}（UTC+8）</span>
        <span>·</span>
        <a href="{html.escape(REPO_URL)}/issues" target="_blank" rel="noopener">纠错与反馈</a>
        <span>·</span>
        <a href="{html.escape(REPO_URL)}" target="_blank" rel="noopener">GitHub 仓库</a>
      </div>
    </header>

    <div class="controls">
      <input type="search" id="searchInput" placeholder="搜索书名或作者……" />
      {cat_select_html}
      <div class="fmt-group" role="group" aria-label="按格式筛选">
        <button type="button" class="fmt-btn active" data-fmt="ALL">全部</button>
        <button type="button" class="fmt-btn" data-fmt="EPUB">EPUB</button>
        <button type="button" class="fmt-btn" data-fmt="PDF">PDF</button>
        <button type="button" class="fmt-btn" data-fmt="TXT">TXT</button>
      </div>
    </div>

    <p class="count" id="resultCount"></p>
    <main class="grid" id="bookGrid"></main>

    <footer>
      在线阅读由开源项目 jiang068/epubjs（基于 EPUB.js / PDF.js）提供支持；如遇大文件无法预览，请点击“下载原档”。
    </footer>
  </div>

  <script>
    const BOOKS = {books_json};
    let currentFmt = "ALL";

    const searchInput = document.getElementById("searchInput");
    const catFilter = document.getElementById("catFilter");
    const bookGrid = document.getElementById("bookGrid");
    const resultCount = document.getElementById("resultCount");
    const fmtBtns = document.querySelectorAll(".fmt-btn");

    function escapeHtml(s) {{
      return String(s).replace(/[&<>"']/g, c => ({{
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
      }}[c]));
    }}

    function render() {{
      const q = (searchInput.value || "").trim().toLowerCase();
      const cat = catFilter ? catFilter.value : "ALL";
      const filtered = BOOKS.filter(b => {{
        if (currentFmt !== "ALL" && b.format !== currentFmt) return false;
        if (cat !== "ALL" && b.category !== cat) return false;
        if (q && !(`${{b.title}} ${{b.author}} ${{b.filename}}`.toLowerCase().includes(q))) return false;
        return true;
      }});

      resultCount.textContent = filtered.length === BOOKS.length
        ? `当前显示全部 ${{filtered.length}} 册`
        : `筛选出 ${{filtered.length}} / ${{BOOKS.length}} 册`;

      if (filtered.length === 0) {{
        bookGrid.innerHTML = `<div class="empty">${{BOOKS.length === 0 ? "暂无书目。将 .epub / .pdf / .txt 放入 books/ 文件夹后推送即可自动上线。" : "没有找到符合条件的书目，请尝试更换关键词或筛选条件。"}}</div>`;
        return;
      }}

      bookGrid.innerHTML = filtered.map(b => `
        <article class="card">
          <div>
            <h2 class="card-title">${{escapeHtml(b.title)}}</h2>
            <div class="card-meta">
              <span class="badge badge-${{escapeHtml(b.format)}}">${{escapeHtml(b.format)}}</span>
              <span>作者：${{escapeHtml(b.author)}}</span>
              <span>· ${{escapeHtml(b.size)}}</span>
              ${{b.category !== "默认分类" ? `<span>· ${{escapeHtml(b.category)}}</span>` : ""}}
            </div>
          </div>
          <div class="actions">
            <a class="btn btn-primary" href="${{escapeHtml(b.reader_url)}}" target="_blank" rel="noopener">在线阅读</a>
            <a class="btn btn-ghost" href="${{escapeHtml(b.download_url)}}" download>下载原档</a>
          </div>
        </article>
      `).join("");
    }}

    searchInput.addEventListener("input", render);
    if (catFilter) catFilter.addEventListener("change", render);
    fmtBtns.forEach(btn => {{
      btn.addEventListener("click", () => {{
        fmtBtns.forEach(x => x.classList.remove("active"));
        btn.classList.add("active");
        currentFmt = btn.dataset.fmt;
        render();
      }});
    }});

    render();
  </script>
</body>
</html>
"""


def main():
    tz = timezone(timedelta(hours=8))
    updated_str = datetime.now(tz).strftime("%Y-%m-%d %H:%M")
    books = scan_books()

    Path("README.md").write_text(generate_readme(books, updated_str), encoding="utf-8")
    Path("index.html").write_text(generate_html(books, updated_str), encoding="utf-8")
    print(f"Generated README.md and index.html with {len(books)} book(s).")


if __name__ == "__main__":
    main()
