(() => {
  const DATA_URL = "./data/books.json";
  const ISSUES_URL = "https://github.com/taiwanjh1103-spec/wg_history/issues";
  const FORMAT_ORDER = { EPUB: 0, PDF: 1, TXT: 2 };

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function parseRegions(book) {
    if (Array.isArray(book.regions) && book.regions.length) {
      return book.regions.map((r) => String(r).trim()).filter((r) => r && r !== "—");
    }
    const raw = String(book.region || "").trim();
    if (!raw || raw === "—") return [];
    return raw.split(/[、,，/]+/).map((r) => r.trim()).filter((r) => r && r !== "—");
  }

  // 把同一本书的不同格式（EPUB / PDF / TXT）合并成一条馆藏记录
  function groupBooks(rawBooks) {
    const map = new Map();
    for (const item of rawBooks) {
      const titleKey = String(item.title || "").trim().replace(/\s+/g, " ");
      const key = item.group_id || titleKey;
      const itemRegions = parseRegions(item);
      const fileEntry = {
        id: item.id,
        format: String(item.format || "").toUpperCase(),
        size: item.size || "",
        filename: item.filename || "",
        download_url: item.download_url || "",
        file_url: item.file_url || "",
      };

      if (!map.has(key)) {
        map.set(key, {
          id: item.id,
          title: item.title || "",
          author: item.author && item.author !== "—" ? item.author : "—",
          regions: itemRegions,
          description: item.description || "",
          cover_url: item.cover_url || "",
          files: [fileEntry],
        });
      } else {
        const entry = map.get(key);
        entry.files.push(fileEntry);
        if (entry.author === "—" && item.author && item.author !== "—") {
          entry.author = item.author;
        }
        if (!entry.description && item.description) entry.description = item.description;
        // 优先使用 EPUB 封面
        if ((!entry.cover_url || fileEntry.format === "EPUB") && item.cover_url) {
          entry.cover_url = item.cover_url;
        }
        for (const r of itemRegions) {
          if (!entry.regions.includes(r)) entry.regions.push(r);
        }
      }
    }

    const grouped = Array.from(map.values());
    for (const book of grouped) {
      book.files.sort((a, b) => (FORMAT_ORDER[a.format] ?? 9) - (FORMAT_ORDER[b.format] ?? 9));
      // 默认书目 ID 使用排序后的首选格式（优先 EPUB）
      if (book.files[0]) book.id = book.files[0].id;
    }
    return grouped;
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
    const rawBooks = Array.isArray(data) ? data : (data.books || []);
    return groupBooks(rawBooks);
  }

  function countValues(items, extractor) {
    const counts = new Map();
    for (const item of items) {
      const vals = extractor(item);
      for (const v of vals) {
        if (!v || v === "—") continue;
        counts.set(v, (counts.get(v) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0], "zh-CN");
    });
  }

  function buildQueryString(state) {
    const p = new URLSearchParams();
    if (state.region !== "ALL") p.set("region", state.region);
    if (state.author !== "ALL") p.set("author", state.author);
    if (state.q) p.set("q", state.q);
    return p.toString();
  }

  function initIndex(books) {
    const listEl = document.getElementById("bookList");
    const regionPillsEl = document.getElementById("regionPills");
    const authorPillsEl = document.getElementById("authorPills");
    if (!listEl || !regionPillsEl || !authorPillsEl) return;

    const searchInput = document.getElementById("searchInput");
    const countEl = document.getElementById("resultCount");
    const params = new URLSearchParams(location.search);

    const regions = countValues(books, (b) => b.regions);
    const authors = countValues(books, (b) => (b.author && b.author !== "—" ? [b.author] : []));

    const state = {
      region: params.get("region") || "ALL",
      author: params.get("author") || "ALL",
      q: params.get("q") || "",
    };

    if (searchInput && state.q) searchInput.value = state.q;

    function syncURL() {
      const qs = buildQueryString(state);
      const next = qs ? `${location.pathname}?${qs}` : location.pathname;
      history.replaceState(null, "", next);
    }

    function renderPillGroup(container, entries, activeVal, onSelect) {
      const buttons = [
        `<button type="button" class="pill${activeVal === "ALL" ? " active" : ""}" data-val="ALL">全部<span class="pill-count">${books.length}</span></button>`,
        ...entries.map(([name, cnt]) =>
          `<button type="button" class="pill${activeVal === name ? " active" : ""}" data-val="${esc(name)}">${esc(name)}<span class="pill-count">${cnt}</span></button>`
        ),
      ];
      container.innerHTML = buttons.join("");
      container.querySelectorAll(".pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          const val = btn.dataset.val;
          onSelect(val === activeVal && val !== "ALL" ? "ALL" : val);
        });
      });
    }

    function render() {
      const q = (state.q || "").trim().toLowerCase();
      const filtered = books.filter((b) => {
        if (state.region !== "ALL" && !b.regions.includes(state.region)) return false;
        if (state.author !== "ALL" && b.author !== state.author) return false;
        if (q) {
          const hay = `${b.title} ${b.author} ${b.regions.join(" ")} ${b.description || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      renderPillGroup(regionPillsEl, regions, state.region, (val) => {
        state.region = val;
        syncURL();
        render();
      });
      renderPillGroup(authorPillsEl, authors, state.author, (val) => {
        state.author = val;
        syncURL();
        render();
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

      const backQs = buildQueryString(state);
      listEl.innerHTML = filtered.map((b) => {
        const detailParams = new URLSearchParams({ id: b.id });
        if (backQs) detailParams.set("from", backQs);
        const href = `./book.html?${detailParams.toString()}`;
        const desc = b.description ? `<p class="book-row-desc">${esc(b.description)}</p>` : "";
        const fmtText = b.files.map((f) => f.format).join(" / ");
        const metaParts = [];
        if (b.regions.length) metaParts.push(b.regions.join("、"));
        if (fmtText) metaParts.push(fmtText);
        const metaHTML = metaParts.length
          ? `<span class="book-row-meta">${esc(metaParts.join(" · "))}</span>`
          : "";
        return `
          <li class="book-row">
            <div class="book-row-head">
              <div class="book-row-main">
                <h2 class="book-row-title"><a href="${href}">${esc(b.title)}</a></h2>
                <span class="book-row-author">${esc(b.author)}</span>
              </div>
              ${metaHTML}
            </div>
            ${desc}
          </li>`;
      }).join("");
    }

    searchInput?.addEventListener("input", () => {
      state.q = searchInput.value.trim();
      syncURL();
      render();
    });

    render();
  }

  function initDetail(books) {
    const box = document.getElementById("detailContainer");
    const searchInput = document.getElementById("searchInput");
    if (!box) return;

    searchInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && searchInput.value.trim()) {
        location.href = `./index.html?q=${encodeURIComponent(searchInput.value.trim())}`;
      }
    });

    const params = new URLSearchParams(location.search);
    const id = params.get("id");
    const fromQs = params.get("from") || "";
    const backUrl = fromQs ? `./index.html?${fromQs}` : "./index.html";

    const book = books.find((b) => b.id === id || b.files.some((f) => f.id === id)) || books[0];

    if (!book) {
      box.innerHTML = `<div class="empty-state">未找到对应书目。<a href="./index.html">返回目录</a></div>`;
      return;
    }

    document.title = `${book.title} — 六七十年代历史资料`;

    const regionCell = book.regions.length
      ? book.regions.map((r) => `<a class="region-link" href="./index.html?region=${encodeURIComponent(r)}">${esc(r)}</a>`).join(`<span class="region-sep">、</span>`)
      : "—";

    const formatRows = book.files.map((f, idx) => {
      const resolvedUrl = f.download_url ? new URL(f.download_url, location.href).href : f.file_url;
      const readUrl = `./read.html?url=${encodeURIComponent(resolvedUrl)}&name=${encodeURIComponent(f.filename)}&id=${encodeURIComponent(book.id)}`;
      const isPrimary = f.format === "EPUB" || (idx === 0 && !book.files.some((x) => x.format === "EPUB"));
      const badgeCls = f.format === "EPUB" ? "fmt-epub" : f.format === "PDF" ? "fmt-pdf" : "";
      return `
        <div class="format-card">
          <div class="format-card-info">
            <span class="format-badge ${badgeCls}">${esc(f.format)}</span>
            <span class="format-size">${esc(f.size)}</span>
          </div>
          <div class="format-actions">
            <a class="btn ${isPrimary ? "btn-primary" : "btn-outline"}" href="${readUrl}">在线阅读</a>
            <a class="btn btn-outline" href="${esc(f.download_url)}" download>下载</a>
          </div>
        </div>`;
    }).join("");

    const formatSummary = book.files.map((f) => f.format).join(" / ");

    box.innerHTML = `
      <div class="detail-layout">
        ${coverHTML(book)}
        <div class="detail-info">
          <h1>${esc(book.title)}</h1>
          <table class="detail-table">
            <tr><th>作者</th><td>${esc(book.author)}</td></tr>
            <tr><th>地区</th><td>${regionCell}</td></tr>
            <tr><th>格式</th><td>${esc(formatSummary)}</td></tr>
          </table>
          ${book.description ? `<p class="detail-desc">${esc(book.description)}</p>` : ""}
          <div class="format-list">
            ${formatRows}
          </div>
          <div class="detail-actions">
            <a class="btn btn-outline" href="${esc(backUrl)}">返回</a>
            <a class="feedback-link" href="${ISSUES_URL}" target="_blank" rel="noopener">反馈</a>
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
