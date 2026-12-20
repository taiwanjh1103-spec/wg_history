#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
扫描 books/ 下的 .epub / .pdf / .txt，
自动提取 EPUB 内嵌封面 / PDF 第一页缩略图到 data/covers/，
生成 data/books.json 与 README.md。
"""
import hashlib
import json
import re
import subprocess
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
COVERS_DIR = Path("data/covers")
SUPPORTED_EXTS = {".epub", ".pdf", ".txt"}
COVER_EXTS = (".jpg", ".jpeg", ".png", ".webp")
SITE_TITLE = "六七十年代历史研究资料库"


def human_size(num_bytes: int) -> str:
    size = float(num_bytes)
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024.0 or unit == "GB":
            return f"{int(size)} {unit}" if unit == "B" else f"{size:.1f} {unit}"
        size /= 1024.0
    return f"{num_bytes} B"


def strip_html(s: str) -> str:
    return re.sub(r"<[^>]+>", "", s or "").strip()


def resolve_zip_path(base_opf: str, href: str) -> str:
    base_dir = Path(base_opf).parent.as_posix()
    href = urllib.parse.unquote(href.split("#")[0])
    if base_dir in ("", "."):
        return href.lstrip("/")
    return Path(base_dir, href).as_posix()


def extract_epub_meta_and_cover(epub_path: Path, book_id: str):
    """提取 EPUB 书名、作者、简介，并将内嵌封面保存到 data/covers/。"""
    title = author = desc = None
    cover_url = ""
    try:
        with zipfile.ZipFile(epub_path, "r") as zf:
            names = set(zf.namelist())
            if "META-INF/container.xml" not in names:
                return title, author, desc, cover_url
            container = ET.fromstring(zf.read("META-INF/container.xml"))
            rootfile = container.find(".//{*}rootfile")
            if rootfile is None:
                return title, author, desc, cover_url
            opf_path = rootfile.attrib.get("full-path", "")
            if opf_path not in names:
                return title, author, desc, cover_url

            opf = ET.fromstring(zf.read(opf_path))
            ns = "{http://purl.org/dc/elements/1.1/}"
            t = opf.find(f".//{ns}title")
            a = opf.find(f".//{ns}creator")
            d = opf.find(f".//{ns}description")
            title = t.text.strip() if (t is not None and t.text) else None
            author = a.text.strip() if (a is not None and a.text) else None
            desc = strip_html(d.text) if (d is not None and d.text) else None

            # 查找封面 item：优先 EPUB3 properties="cover-image"，其次 EPUB2 <meta name="cover">
            manifest = {}
            cover_href = None
            for item in opf.findall(".//{*}manifest/{*}item"):
                iid = item.attrib.get("id", "")
                href = item.attrib.get("href", "")
                props = item.attrib.get("properties", "")
                mtype = item.attrib.get("media-type", "")
                if iid and href:
                    manifest[iid] = (href, mtype)
                if "cover-image" in props.split() and href:
                    cover_href = href
                    break

            if not cover_href:
                for meta in opf.findall(".//{*}metadata/{*}meta"):
                    if meta.attrib.get("name", "").lower() == "cover":
                        cid = meta.attrib.get("content", "")
                        if cid in manifest:
                            cover_href = manifest[cid][0]
                            break

            if not cover_href:
                for iid, (href, mtype) in manifest.items():
                    if mtype.startswith("image/") and "cover" in (iid + href).lower():
                        cover_href = href
                        break

            if cover_href:
                zmember = resolve_zip_path(opf_path, cover_href)
                if zmember in names:
                    ext = Path(zmember).suffix.lower()
                    if ext not in COVER_EXTS:
                        ext = ".jpg"
                    COVERS_DIR.mkdir(parents=True, exist_ok=True)
                    out_cover = COVERS_DIR / f"{book_id}{ext}"
                    out_cover.write_bytes(zf.read(zmember))
                    cover_url = f"./data/covers/{out_cover.name}"
    except Exception:
        pass
    return title, author, desc, cover_url


def extract_pdf_cover(pdf_path: Path, book_id: str) -> str:
    """使用 pdftoppm 提取 PDF 第一页为 JPG 缩略图。"""
    try:
        COVERS_DIR.mkdir(parents=True, exist_ok=True)
        out_prefix = COVERS_DIR / book_id
        out_jpg = COVERS_DIR / f"{book_id}.jpg"
        res = subprocess.run(
            ["pdftoppm", "-jpeg", "-f", "1", "-l", "1", "-scale-to", "600", "-singlefile", str(pdf_path), str(out_prefix)],
            capture_output=True,
            timeout=20,
        )
        if res.returncode == 0 and out_jpg.is_file() and out_jpg.stat().st_size > 0:
            return f"./data/covers/{out_jpg.name}"
    except Exception:
        pass
    return ""


def parse_filename_meta(stem: str):
    for sep in ("_", "－", "—"):
        if sep in stem:
            parts = [p.strip() for p in stem.split(sep, 1)]
            if len(parts) == 2 and parts[0] and parts[1]:
                return parts[0], parts[1]
    return stem.strip(), ""


def find_sidecar_cover(path: Path) -> str:
    for ext in COVER_EXTS:
        candidate = path.with_suffix(ext)
        if candidate.is_file():
            rel = candidate.relative_to(Path(".")).as_posix()
            return "./" + urllib.parse.quote(rel, safe="/")
    return ""


def scan_books():
    books = []
    if not BOOKS_DIR.exists():
        return books

    # 清理旧的封面缓存，避免残留
    COVERS_DIR.mkdir(parents=True, exist_ok=True)
    active_ids = set()

    for path in sorted(BOOKS_DIR.rglob("*")):
        if not path.is_file() or path.suffix.lower() not in SUPPORTED_EXTS:
            continue

        rel_path = path.relative_to(Path(".")).as_posix()
        book_id = hashlib.md5(rel_path.encode("utf-8")).hexdigest()[:10]
        active_ids.add(book_id)

        title = author = desc = None
        cover_url = find_sidecar_cover(path)
        ext = path.suffix.lower()

        if ext == ".epub":
            t, a, d, epub_cover = extract_epub_meta_and_cover(path, book_id)
            title, author, desc = t, a, d
            if not cover_url and epub_cover:
                cover_url = epub_cover
        elif ext == ".pdf" and not cover_url:
            cover_url = extract_pdf_cover(path, book_id)

        fn_title, fn_author = parse_filename_meta(path.stem)
        title = title or fn_title
        author = author or fn_author or "—"
        encoded_rel = urllib.parse.quote(rel_path, safe="/")
        file_url = SITE_BASE + encoded_rel

        books.append({
            "id": book_id,
            "title": title,
            "author": author,
            "format": ext[1:].upper(),
            "size": human_size(path.stat().st_size),
            "filename": path.name,
            "description": desc or "",
            "cover_url": cover_url,
            "download_url": encoded_rel,
            "file_url": file_url,
        })

    # 删除已不存在书目的旧封面
    for old_cov in COVERS_DIR.iterdir():
        if old_cov.is_file() and old_cov.stem not in active_ids:
            old_cov.unlink(missing_ok=True)

    books.sort(key=lambda x: (x["title"], x["format"]))
    return books


def generate_readme(books, updated_str):
    lines = [
        f"# {SITE_TITLE}",
        "",
        f"在线书库：[{SITE_BASE}]({SITE_BASE})",
        "",
    ]
    if not books:
        lines.append("> 暂无文件。")
    else:
        lines.append("| 书名 | 作者 | 格式 | 大小 | 操作 |")
        lines.append("| --- | --- | --- | --- | --- |")
        for b in books:
            t = b["title"].replace("|", "｜")
            a = b["author"].replace("|", "｜")
            read_url = f"{SITE_BASE}read.html?url={urllib.parse.quote(b['file_url'], safe='')}&name={urllib.parse.quote(b['filename'], safe='')}&id={b['id']}"
            lines.append(f"| {t} | {a} | {b['format']} | {b['size']} | [在线阅读]({read_url}) ｜ [下载]({b['download_url']}) |")
    lines.extend(["", f"*更新于 {updated_str}（UTC+8）*", ""])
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
    print(f"Updated data/books.json, covers, and README.md with {len(books)} book(s).")


if __name__ == "__main__":
    main()
