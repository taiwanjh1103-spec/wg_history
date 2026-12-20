#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
扫描 books/ 目录下的 .epub / .pdf / .txt 文件（及可选同名封面 .jpg/.png），
自动生成 data/books.json 与 README.md。
"""
import hashlib
import json
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone, timedelta
from pathlib import Path

GITHUB_USER = "taiwanjh1103-spec"
REPO_NAME = "wg_history"
SITE_BASE = f"https://{GITHUB_USER}.github.io/{REPO_NAME}/"
REPO_URL = f"https://github.com/{GITHUB_USER}/{REPO_NAME}"
BOOKS_DIR = Path("books")
DATA_FILE = Path("data/books.json")
SUPPORTED_EXTS = {".epub", ".pdf", ".txt"}
COVER_EXTS = (".jpg", ".jpeg", ".png", ".webp")
SITE_TITLE = "六七十年代历史研究资料库"
SITE_INTRO = (
    "本仓库陆续整理发布二十世纪六七十年代相关历史研究资料；"
    "现阶段主要工作，是将散落民间的当事人回忆录自 PDF 档案悉心校订、"
    "重排为便于阅读、检索与流传的 EPUB 电子书，免使前辈亲历者留下的宝贵历史经验与一手记录随时间散佚。"
)


def human_size(num_bytes: int) -> str:
    size = float(num_bytes)
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024.0 or unit == "GB":
            return f"{int(size)} {unit}" if unit == "B" else f"{size:.1f} {unit}"
        size /= 1024.0
    return f"{num_bytes} B"


def extract_epub_meta(epub_path: Path):
    try:
        with zipfile.ZipFile(epub_path, "r") as zf:
            if "META-INF/container.xml" not in zf.namelist():
                return None, None, None
            container = ET.fromstring(zf.read("META-INF/container.xml"))
            rootfile = container.find(".//{*}rootfile")
            if rootfile is None:
                return None, None, None
            opf_path = rootfile.attrib.get("full-path", "")
            if not opf_path or opf_path not in zf.namelist():
                return None, None, None
            opf = ET.fromstring(zf.read(opf_path))
            ns = "{http://purl.org/dc/elements/1.1/}"
            title_el = opf.find(f".//{ns}title")
            creator_el = opf.find(f".//{ns}creator")
            desc_el = opf.find(f".//{ns}description")
            title = title_el.text.strip() if (title_el is not None and title_el.text) else None
            author = creator_el.text.strip() if (creator_el is not None and creator_el.text) else None
            desc = desc_el.text.strip() if (desc_el is not None and desc_el.text) else None
            return title, author, desc
    except Exception:
        return None, None, None


def parse_filename_meta(stem: str):
    for sep in ("_", "－", "—"):
        if sep in stem:
            parts = [p.strip() for p in stem.split(sep, 1)]
            if len(parts) == 2 and parts[0] and parts[1]:
                return parts[0], parts[1]
    return stem.strip(), ""


def find_cover(path: Path):
    for ext in COVER_EXTS:
        candidate = path.with_suffix(ext)
        if candidate.is_file():
            rel = candidate.relative_to(Path(".")).as_posix()
            return urllib.parse.quote(rel, safe="/")
    return ""


def scan_books():
    books = []
    if not BOOKS_DIR.exists():
        return books

    for path in sorted(BOOKS_DIR.rglob("*")):
        if not path.is_file() or path.suffix.lower() not in SUPPORTED_EXTS:
            continue

        rel_path = path.relative_to(Path(".")).as_posix()
        category = path.relative_to(BOOKS_DIR).parent.as_posix()
        if category == ".":
            category = "默认分类"

        title, author, desc = None, None, None
        if path.suffix.lower() == ".epub":
            title, author, desc = extract_epub_meta(path)

        fn_title, fn_author = parse_filename_meta(path.stem)
        title = title or fn_title
        author = author or fn_author or "—"
        encoded_rel = urllib.parse.quote(rel_path, safe="/")
        file_url = SITE_BASE + encoded_rel
        book_id = hashlib.md5(rel_path.encode("utf-8")).hexdigest()[:10]

        books.append({
            "id": book_id,
            "title": title,
            "author": author,
            "format": path.suffix.lower()[1:].upper(),
            "category": category,
            "size": human_size(path.stat().st_size),
            "filename": path.name,
            "description": desc or "",
            "cover_url": find_cover(path),
            "download_url": encoded_rel,
            "file_url": file_url,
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
        f"如在阅览中发现错字、标点或引注不妥之处，敬请前往 [Issues]({REPO_URL}/issues) 反馈指正，群策群力、务求去伪存真。",
        "",
        f"## 馆藏目录（共 {len(books)} 册）",
        "",
    ]

    if not books:
        lines.append("> 暂无文件。将 `.epub`、`.pdf` 或 `.txt` 放入 `books/` 文件夹后推送，目录将自动更新。")
    else:
        lines.append("| 书名 | 作者 | 格式 | 分类 | 大小 | 操作 |")
        lines.append("| --- | --- | --- | --- | --- | --- |")
        for b in books:
            t = b["title"].replace("|", "｜")
            a = b["author"].replace("|", "｜")
            c = b["category"].replace("|", "｜")
            read_url = f"{SITE_BASE}read.html?url={urllib.parse.quote(b['file_url'], safe='')}&name={urllib.parse.quote(b['filename'], safe='')}&id={b['id']}"
            ops = f"[在线阅读]({read_url}) ｜ [下载]({b['download_url']})"
            lines.append(f"| {t} | {a} | {b['format']} | {c} | {b['size']} | {ops} |")

    lines.extend(["", "---", f"*最后自动更新于 {updated_str}（UTC+8）*", ""])
    return "\n".join(lines)


def main():
    tz = timezone(timedelta(hours=8))
    updated_str = datetime.now(tz).strftime("%Y-%m-%d %H:%M")
    books = scan_books()

    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    DATA_FILE.write_text(
        json.dumps({"updated_at": updated_str, "books": books}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    Path("README.md").write_text(generate_readme(books, updated_str), encoding="utf-8")
    print(f"Updated data/books.json and README.md with {len(books)} book(s).")


if __name__ == "__main__":
    main()
