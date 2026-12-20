(() => {
  const DATA_URL = "./data/books.json";

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function coverHTML(book) {
    if (book.cover_url) {
      return `<div class="detail-cover"><img src="${esc(book.cover_url)}" alt="${esc(book.title)}" /></div>`;
    }
    return `
      <div class="detail-cover">
        <div class="cover-typo">
          <div class="cover-frame">
            <div class="cover-title">${esc(book.title)}</div>
            <div class="cover-author">${esc(book.author)}</div>
          </div>
        </div>
      </div>`;
  }

  async function loadCatalog() {
    const res = await fetch(DATA_URL, { cache: "no-store" });
    if (!res.ok) throw new Error("无法读取书目清单");
    const data = await res.json();
    return Array.isArray(data) ? data : (data.books || []);
  }

  function initIndex(books) {
    const listEl = document.getElementById("bookList");
    if (!listEl) return;

    const searchInput = document.getElementById("searchInput");
    const countEl = document.getElementById("resultCount");
    const pills = document.querySelectorAll(".pill[data-fmt]");
    let currentFmt = "ALL";

    function render() {
      const q = (searchInput?.value || "").trim().toLowerCase();
      const filtered = books.filter((b) => {
        if (currentFmt !== "ALL" && b.format !== currentFmt) return false;
        if (q) {
          const hay = `${b.title} ${b.author} ${b.description || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (countEl) {
        countEl.textContent = filtered.length === books.length
          ? `${books.length} 册`
          : `${filtered.length} / ${books.length} 册`;
      }

      if (!filtered.length) {
        listEl.innerHTML = `<li class="empty-state">${
          books.length === 0 ? "暂无书目。" : "没有找到匹配结果。"
        }</li>`;
        return;
      }

      listEl.innerHTML = filtered.map((b) => {
        const href = `./book.html?id=${encodeURIComponent(b.id)}`;
        const desc = b.description ? `<p class="book-row-desc">${esc(b.description)}</p>` : "";
        return `
          <li class="book-row">
            <div class="book-row-head">
              <h2 class="book-row-title"><a href="${href}">${esc(b.title)}</a></h2>
              <span class="book-row-author">${esc(b.author)}</span>
            </div>
            ${desc}
          </li>`;
      }).join("");
    }

    searchInput?.addEventListener("input", render);
    pills.forEach((pill) => {
      pill.addEventListener("click", () => {
        pills.forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        currentFmt = pill.dataset.fmt;
        render();
      });
    });

    const params = new URLSearchParams(location.search);
    if (params.get("q") && searchInput) searchInput.value = params.get("q");
    render();
  }

  function initDetail(books) {
    const box = document.getElementById("detailContainer");
    if (!box) return;

    const id = new URLSearchParams(location.search).get("id");
    const book = books.find((b) => b.id === id) || books[0];

    if (!book) {
      box.innerHTML = `<div class="empty-state">未找到对应书目。<a href="./index.html">返回目录</a></div>`;
      return;
    }

    document.title = `${book.title} — 六七十年代历史研究资料库`;
    const readUrl = `./read.html?url=${encodeURIComponent(book.file_url)}&name=${encodeURIComponent(book.filename)}&id=${encodeURIComponent(book.id)}`;

    box.innerHTML = `
      <div class="detail-layout">
        ${coverHTML(book)}
        <div class="detail-info">
          <h1>${esc(book.title)}</h1>
          <table class="detail-table">
            <tr><th>作者</th><td>${esc(book.author)}</td></tr>
            <tr><th>格式</th><td>${esc(book.format)}</td></tr>
            <tr><th>大小</th><td>${esc(book.size)}</td></tr>
          </table>
          ${book.description ? `<p class="detail-desc">${esc(book.description)}</p>` : ""}
          <div class="detail-actions">
            <a class="btn btn-primary" href="${readUrl}">在线阅读</a>
            <a class="btn btn-outline" href="${esc(book.download_url)}" download>下载</a>
            <a class="btn btn-outline" href="./index.html">返回</a>
          </div>
        </div>
      </div>`;
  }

  document.addEventListener("DOMContentLoaded", async () => {
    const page = document.body.dataset.page;
    const searchInput = document.getElementById("searchInput");

    if (page === "about") {
      searchInput?.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && searchInput.value.trim()) {
          location.href = `./index.html?q=${encodeURIComponent(searchInput.value.trim())}`;
        }
      });
      return;
    }

    try {
      const books = await loadCatalog();
      if (page === "index") initIndex(books);
      else if (page === "detail") initDetail(books);
    } catch (err) {
      const target = document.getElementById("bookList") || document.getElementById("detailContainer");
      if (target) target.innerHTML = `<div class="empty-state">加载失败：${esc(err.message)}</div>`;
    }
  });
})();
