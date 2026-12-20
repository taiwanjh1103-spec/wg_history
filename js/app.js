(() => {
  const DATA_URL = "./data/books.json";

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function coverHTML(book) {
    const badge = `<span class="fmt-badge fmt-${esc(book.format)}">${esc(book.format)}</span>`;
    if (book.cover_url) {
      return `<div class="book-cover">${badge}<img src="${esc(book.cover_url)}" alt="${esc(book.title)}" loading="lazy" /></div>`;
    }
    const cat = book.category && book.category !== "默认分类" ? book.category : "历史资料";
    return `
      <div class="book-cover">
        ${badge}
        <div class="cover-typo">
          <div class="cover-frame">
            <div class="cover-cat">${esc(cat)}</div>
            <div class="cover-title">${esc(book.title)}</div>
            <div class="cover-author">${esc(book.author)}</div>
          </div>
        </div>
      </div>`;
  }

  function bookCardHTML(book) {
    const detailUrl = `./book.html?id=${encodeURIComponent(book.id)}`;
    const readUrl = `./read.html?url=${encodeURIComponent(book.file_url)}&name=${encodeURIComponent(book.filename)}&id=${encodeURIComponent(book.id)}`;
    return `
      <article class="book-card">
        <a class="cover-link" href="${detailUrl}">
          ${coverHTML(book)}
        </a>
        <div class="book-body">
          <h3 class="book-title"><a href="${detailUrl}">${esc(book.title)}</a></h3>
          <div class="book-meta">
            <div>作者：${esc(book.author)}</div>
            <div>${esc(book.size)}${book.category && book.category !== "默认分类" ? ` · ${esc(book.category)}` : ""}</div>
          </div>
          <div class="book-actions">
            <a class="btn btn-primary" href="${readUrl}">在线阅读</a>
            <a class="btn btn-outline" href="${esc(book.download_url)}" download>下载</a>
          </div>
        </div>
      </article>`;
  }

  async function loadCatalog() {
    const res = await fetch(DATA_URL, { cache: "no-store" });
    if (!res.ok) throw new Error("无法读取书目清单");
    const data = await res.json();
    // 兼容数组或 { books, updated_at } 两种结构
    if (Array.isArray(data)) return { books: data, updated_at: "" };
    return { books: data.books || [], updated_at: data.updated_at || "" };
  }

  function setupMobileMenu() {
    const btn = document.getElementById("mobileToggle");
    const nav = document.getElementById("navLinks");
    if (btn && nav) {
      btn.addEventListener("click", () => nav.classList.toggle("open"));
    }
  }

  async function initIndex(catalog) {
    const grid = document.getElementById("bookGrid");
    if (!grid) return;

    const searchInput = document.getElementById("searchInput");
    const catSelect = document.getElementById("catSelect");
    const resultInfo = document.getElementById("resultInfo");
    const pills = document.querySelectorAll(".pill[data-fmt]");
    const statTotal = document.getElementById("statTotal");
    const statUpdated = document.getElementById("statUpdated");
    const statBreakdown = document.getElementById("statBreakdown");

    const books = catalog.books;
    if (statTotal) statTotal.textContent = books.length;
    if (statUpdated && catalog.updated_at) statUpdated.textContent = catalog.updated_at;
    if (statBreakdown) {
      const counts = {};
      books.forEach((b) => { counts[b.format] = (counts[b.format] || 0) + 1; });
      const parts = Object.entries(counts).map(([k, v]) => `${k} ${v} 册`);
      statBreakdown.textContent = parts.length ? parts.join(" / ") : "暂无书目";
    }

    const categories = [...new Set(books.map((b) => b.category || "默认分类"))].sort();
    if (catSelect) {
      if (categories.length <= 1 && categories[0] === "默认分类") {
        catSelect.style.display = "none";
      } else {
        categories.forEach((c) => {
          const opt = document.createElement("option");
          opt.value = c;
          opt.textContent = c;
          catSelect.appendChild(opt);
        });
      }
    }

    let currentFmt = "ALL";

    function render() {
      const q = (searchInput?.value || "").trim().toLowerCase();
      const cat = catSelect?.value || "ALL";
      const list = books.filter((b) => {
        if (currentFmt !== "ALL" && b.format !== currentFmt) return false;
        if (cat !== "ALL" && (b.category || "默认分类") !== cat) return false;
        if (q) {
          const hay = `${b.title} ${b.author} ${b.category || ""} ${b.filename}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (resultInfo) {
        resultInfo.textContent = list.length === books.length
          ? `共 ${books.length} 册`
          : `筛选出 ${list.length} / ${books.length} 册`;
      }

      if (!list.length) {
        grid.innerHTML = `<div class="empty-state">${
          books.length === 0
            ? "暂无书目。将 .epub、.pdf 或 .txt 放入仓库的 books/ 文件夹后提交，目录将自动生成。"
            : "没有找到匹配的资料，请尝试其他关键词或筛选条件。"
        }</div>`;
        return;
      }

      grid.innerHTML = list.map(bookCardHTML).join("");
    }

    searchInput?.addEventListener("input", render);
    catSelect?.addEventListener("change", render);
    pills.forEach((pill) => {
      pill.addEventListener("click", () => {
        pills.forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        currentFmt = pill.dataset.fmt;
        render();
      });
    });

    const params = new URLSearchParams(location.search);
    if (params.get("q") && searchInput) {
      searchInput.value = params.get("q");
    }
    render();
  }

  async function initCategories(catalog) {
    const container = document.getElementById("categoriesContainer");
    if (!container) return;

    const searchInput = document.getElementById("searchInput");
    const books = catalog.books;

    function render() {
      const q = (searchInput?.value || "").trim().toLowerCase();
      const filtered = q
        ? books.filter((b) => `${b.title} ${b.author} ${b.category || ""}`.toLowerCase().includes(q))
        : books;

      if (!filtered.length) {
        container.innerHTML = `<div class="empty-state">暂无匹配的分类书目。</div>`;
        return;
      }

      const groups = new Map();
      filtered.forEach((b) => {
        const c = b.category || "默认分类";
        if (!groups.has(c)) groups.set(c, []);
        groups.get(c).push(b);
      });

      const sections = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], "zh-CN"));
      container.innerHTML = sections.map(([cat, items]) => `
        <section class="cat-section">
          <h2 class="cat-heading">${esc(cat)} <span>共 ${items.length} 册</span></h2>
          <div class="book-grid">${items.map(bookCardHTML).join("")}</div>
        </section>
      `).join("");
    }

    searchInput?.addEventListener("input", render);
    render();
  }

  async function initDetail(catalog) {
    const box = document.getElementById("detailContainer");
    if (!box) return;

    const params = new URLSearchParams(location.search);
    const id = params.get("id");
    const book = catalog.books.find((b) => b.id === id) || catalog.books[0];

    if (!book) {
      box.innerHTML = `<div class="empty-state">未找到对应书目。<a href="./index.html">返回书库首页</a></div>`;
      return;
    }

    document.title = `${book.title} — 六七十年代历史研究资料库`;
    const readUrl = `./read.html?url=${encodeURIComponent(book.file_url)}&name=${encodeURIComponent(book.filename)}&id=${encodeURIComponent(book.id)}`;
    const issueUrl = `https://github.com/taiwanjh1103-spec/wg_history/issues/new?title=${encodeURIComponent(`【校勘反馈】${book.title}`)}`;

    box.innerHTML = `
      <div class="detail-layout">
        <div class="detail-cover">${coverHTML(book)}</div>
        <div class="detail-info">
          <h1>${esc(book.title)}</h1>
          <table class="detail-table">
            <tr><th>作者</th><td>${esc(book.author)}</td></tr>
            <tr><th>分类</th><td>${esc(book.category || "默认分类")}</td></tr>
            <tr><th>格式</th><td>${esc(book.format)}</td></tr>
            <tr><th>文件大小</th><td>${esc(book.size)}</td></tr>
            <tr><th>原文件名</th><td><code>${esc(book.filename)}</code></td></tr>
          </table>
          ${book.description ? `<div class="detail-desc">${esc(book.description)}</div>` : ""}
          <div class="detail-actions">
            <a class="btn btn-primary" href="${readUrl}">在线阅读</a>
            <a class="btn btn-outline" href="${esc(book.download_url)}" download>下载原档</a>
            <a class="btn btn-outline" href="./index.html">返回书库</a>
          </div>
          <p class="detail-note">
            在阅览中如发现错字、标点或引注不妥之处，欢迎前往
            <a href="${issueUrl}" target="_blank" rel="noopener">GitHub Issues 提交纠错反馈</a>。
          </p>
        </div>
      </div>`;
  }

  document.addEventListener("DOMContentLoaded", async () => {
    setupMobileMenu();
    const page = document.body.dataset.page;
    if (!page || page === "about") {
      const searchInput = document.getElementById("searchInput");
      searchInput?.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && searchInput.value.trim()) {
          location.href = `./index.html?q=${encodeURIComponent(searchInput.value.trim())}`;
        }
      });
      return;
    }

    try {
      const catalog = await loadCatalog();
      if (page === "index") await initIndex(catalog);
      else if (page === "categories") await initCategories(catalog);
      else if (page === "detail") await initDetail(catalog);
    } catch (err) {
      const target = document.getElementById("bookGrid")
        || document.getElementById("categoriesContainer")
        || document.getElementById("detailContainer");
      if (target) {
        target.innerHTML = `<div class="empty-state">加载书目失败：${esc(err.message)}。请确认已运行 GitHub Actions 生成 data/books.json。</div>`;
      }
    }
  });
})();
