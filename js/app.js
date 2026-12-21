(() => {
  const DATA_URL = "./data/books.json";
  const ISSUES_NEW_URL = "https://github.com/taiwanjh1103-spec/wg_history/issues/new";
  const FORMAT_ORDER = { EPUB: 0, PDF: 1, TXT: 2 };

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function highlight(text, query) {
    const raw = String(text ?? "");
    const q = (query || "").trim();
    if (!q) return esc(raw);
    const idx = raw.toLowerCase().indexOf(q.toLowerCase());
    if (idx === -1) return esc(raw);
    return (
      esc(raw.slice(0, idx)) +
      `<mark class="hl">${esc(raw.slice(idx, idx + q.length))}</mark>` +
      esc(raw.slice(idx + q.length))
    );
  }

  function parseRegions(book) {
    if (Array.isArray(book.regions) && book.regions.length) {
      return book.regions.map((r) => String(r).trim()).filter((r) => r && r !== "—");
    }
    const raw = String(book.region || "").trim();
    if (!raw || raw === "—") return [];
    return raw.split(/[、,，/]+/).map((r) => r.trim()).filter((r) => r && r !== "—");
  }

  function niceDownloadName(book, file) {
    const ext = file.format ? `.${file.format.toLowerCase()}` : "";
    const base = book.author && book.author !== "—"
      ? `${book.title} - ${book.author}`
      : book.title;
    return `${base}${ext}`.replace(/[\\/:*?"<>|]/g, " ");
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
          cover_thumb: item.cover_thumb || "",
          files: [fileEntry],
        });
      } else {
        const entry = map.get(key);
        entry.files.push(fileEntry);
        if (entry.author === "—" && item.author && item.author !== "—") {
          entry.author = item.author;
        }
        if (!entry.description && item.description) entry.description = item.description;
        if ((!entry.cover_url || fileEntry.format === "EPUB") && item.cover_url) {
          entry.cover_url = item.cover_url;
          entry.cover_thumb = item.cover_thumb || "";
        }
        for (const r of itemRegions) {
          if (!entry.regions.includes(r)) entry.regions.push(r);
        }
      }
    }

    const grouped = Array.from(map.values());
    for (const book of grouped) {
      book.files.sort((a, b) => (FORMAT_ORDER[a.format] ?? 9) - (FORMAT_ORDER[b.format] ?? 9));
      if (book.files[0]) book.id = book.files[0].id;
    }
    return grouped;
  }

  function coverHTML(book, cls = "detail-cover", useThumb = false) {
    const imgSrc = (useThumb && book.cover_thumb) ? book.cover_thumb : book.cover_url;
    if (imgSrc) {
      return `<div class="${cls}"><img src="${esc(imgSrc)}" alt="${esc(book.title)}" loading="lazy" /></div>`;
    }
    return `
      <div class="${cls}">
        <div class="cover-typo">
          <div class="cover-frame">
            <div class="cover-title">${esc(book.title)}</div>
            <div class="cover-author">${esc(book.author)}</div>
          </div>
        </div>
      </div>`;
  }

  // 全局反馈弹窗（预填 GitHub Issues + 一键复制）
  function setupFeedbackModal() {
    let currentBookTitle = "";
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.id = "feedbackModal";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.innerHTML = `
      <div class="modal-card">
        <h2>反馈</h2>
        <div class="modal-field">
          <label for="fbBook">书名（可选）</label>
          <input type="text" id="fbBook" placeholder="若针对某本书，请填写书名" />
        </div>
        <div class="modal-field">
          <label for="fbContent">错处或建议</label>
          <textarea id="fbContent" placeholder="例如：第 X 章错字、排版或引注问题"></textarea>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="fbCancel">取消</button>
          <button type="button" class="btn btn-outline" id="fbCopy">复制内容</button>
          <button type="button" class="btn btn-primary" id="fbSubmit">前往提交</button>
        </div>
        <p class="modal-note">将打开已预填内容的 GitHub Issues 页面，确认后提交即可。</p>
      </div>`;
    document.body.appendChild(backdrop);

    const fbBook = backdrop.querySelector("#fbBook");
    const fbContent = backdrop.querySelector("#fbContent");
    const close = () => backdrop.classList.remove("open");
    const open = (presetTitle = "") => {
      fbBook.value = presetTitle || currentBookTitle || "";
      backdrop.classList.add("open");
      fbContent.focus();
    };

    const buildText = () => {
      const b = fbBook.value.trim();
      const c = fbContent.value.trim();
      return `书名：${b || "未指定"}\n\n问题说明：\n${c || "（请补充）"}`;
    };

    backdrop.querySelector("#fbCancel").addEventListener("click", close);
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

    backdrop.querySelector("#fbCopy").addEventListener("click", async () => {
      const btn = backdrop.querySelector("#fbCopy");
      try {
        await navigator.clipboard.writeText(buildText());
        btn.textContent = "已复制";
        setTimeout(() => { btn.textContent = "复制内容"; }, 1500);
      } catch {
        prompt("请手动复制：", buildText());
      }
    });

    backdrop.querySelector("#fbSubmit").addEventListener("click", () => {
      const b = fbBook.value.trim();
      const title = b ? `勘误反馈：${b}` : "资料反馈";
      const url = `${ISSUES_NEW_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(buildText())}`;
      window.open(url, "_blank", "noopener");
      close();
    });

    document.addEventListener("click", (e) => {
      const trigger = e.target.closest("[data-feedback-open]");
      if (!trigger) return;
      e.preventDefault();
      open(trigger.dataset.bookTitle || "");
    });

    return {
      setBookTitle(t) { currentBookTitle = t || ""; }
    };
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
    if (state.sort && state.sort !== "title") p.set("sort", state.sort);
    if (state.view && state.view !== "list") p.set("view", state.view);
    return p.toString();
  }

  function initIndex(books) {
    const listEl = document.getElementById("bookList");
    const regionPillsEl = document.getElementById("regionPills");
    const authorPillsEl = document.getElementById("authorPills");
    const activeFiltersEl = document.getElementById("activeFilters");
    const sortSelect = document.getElementById("sortSelect");
    const viewBtns = document.querySelectorAll(".view-btn[data-view]");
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
      sort: params.get("sort") === "author" ? "author" : "title",
      view: params.get("view") === "list" ? "list" : "grid",
    };

    if (searchInput && state.q) searchInput.value = state.q;
    if (sortSelect) sortSelect.value = state.sort;

    function syncURL() {
      const qs = buildQueryString(state);
      const next = qs ? `${location.pathname}?${qs}` : location.pathname;
      history.replaceState(null, "", next);
    }

    function resetAll() {
      state.region = "ALL";
      state.author = "ALL";
      state.q = "";
      if (searchInput) searchInput.value = "";
      syncURL();
      render();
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

    function renderActiveChips() {
      if (!activeFiltersEl) return;
      const chips = [];
      if (state.region !== "ALL") {
        chips.push(`<button type="button" class="active-chip" data-clear="region">${esc(state.region)} <span aria-hidden="true">×</span></button>`);
      }
      if (state.author !== "ALL") {
        chips.push(`<button type="button" class="active-chip" data-clear="author">${esc(state.author)} <span aria-hidden="true">×</span></button>`);
      }
      if (state.q) {
        chips.push(`<button type="button" class="active-chip" data-clear="q">“${esc(state.q)}” <span aria-hidden="true">×</span></button>`);
      }
      activeFiltersEl.innerHTML = chips.join("");
      activeFiltersEl.querySelectorAll(".active-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          const k = chip.dataset.clear;
          if (k === "q") {
            state.q = "";
            if (searchInput) searchInput.value = "";
          } else {
            state[k] = "ALL";
          }
          syncURL();
          render();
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

      filtered.sort((a, b) => {
        if (state.sort === "author") {
          const cmp = a.author.localeCompare(b.author, "zh-CN");
          if (cmp !== 0) return cmp;
        }
        return a.title.localeCompare(b.title, "zh-CN");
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
      renderActiveChips();

      viewBtns.forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.view === state.view);
      });
      listEl.classList.toggle("is-grid", state.view === "grid");

      if (countEl) {
        countEl.textContent = filtered.length === books.length
          ? `${books.length} 册`
          : `${filtered.length} / ${books.length} 册`;
      }

      if (!filtered.length) {
        listEl.innerHTML = `<li class="empty-state">${
          books.length === 0
            ? "暂无书目。"
            : `没有找到匹配结果。<button type="button" class="reset-btn" id="resetFilterBtn">重置筛选</button>`
        }</li>`;
        document.getElementById("resetFilterBtn")?.addEventListener("click", resetAll);
        return;
      }

      const backQs = buildQueryString(state);
      listEl.innerHTML = filtered.map((b) => {
        const detailParams = new URLSearchParams({ id: b.id });
        if (backQs) detailParams.set("from", backQs);
        const href = `./book.html?${detailParams.toString()}`;
        const fmtBadges = b.files.map((f) => {
          const cls = f.format === "EPUB" ? "fmt-epub" : f.format === "PDF" ? "fmt-pdf" : "";
          return `<span class="mini-badge ${cls}">${esc(f.format)}</span>`;
        }).join("");
        const regionBadge = b.regions.length
          ? `<span class="mini-region">${highlight(b.regions.join("、"), state.q)}</span>`
          : "";

        if (state.view === "grid") {
          return `
            <li class="book-card">
              <a class="book-card-link" href="${href}">
                ${coverHTML(b, "book-card-cover", true)}
                <h2 class="book-card-title">${highlight(b.title, state.q)}</h2>
                <div class="book-card-author">${highlight(b.author, state.q)}</div>
                <div class="book-card-tags">${regionBadge}${fmtBadges}</div>
              </a>
            </li>`;
        }

        const desc = b.description ? `<p class="book-row-desc">${highlight(b.description, state.q)}</p>` : "";
        return `
          <li class="book-row">
            <div class="book-row-head">
              <div class="book-row-main">
                <h2 class="book-row-title"><a href="${href}">${highlight(b.title, state.q)}</a></h2>
                <span class="book-row-author">${highlight(b.author, state.q)}</span>
              </div>
              <div class="book-row-tags">${regionBadge}${fmtBadges}</div>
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

    sortSelect?.addEventListener("change", () => {
      state.sort = sortSelect.value;
      syncURL();
      render();
    });

    viewBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.view = btn.dataset.view;
        syncURL();
        render();
      });
    });

    render();
  }

  function initDetail(books, feedback) {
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
    feedback?.setBookTitle(book.title);

    const regionCell = book.regions.length
      ? book.regions.map((r) => `<a class="region-link" href="./index.html?region=${encodeURIComponent(r)}">${esc(r)}</a>`).join(`<span class="region-sep">、</span>`)
      : "—";

    const formatRows = book.files.map((f, idx) => {
      const resolvedUrl = f.download_url ? new URL(f.download_url, location.href).href : f.file_url;
      const readUrl = `./read.html?url=${encodeURIComponent(resolvedUrl)}&name=${encodeURIComponent(f.filename)}&id=${encodeURIComponent(book.id)}&title=${encodeURIComponent(book.title)}&author=${encodeURIComponent(book.author)}`;
      const isPrimary = f.format === "EPUB" || (idx === 0 && !book.files.some((x) => x.format === "EPUB"));
      const badgeCls = f.format === "EPUB" ? "fmt-epub" : f.format === "PDF" ? "fmt-pdf" : "";
      const dlName = niceDownloadName(book, f);
      return `
        <div class="format-card">
          <div class="format-card-info">
            <span class="format-badge ${badgeCls}">${esc(f.format)}</span>
            <span class="format-size">${esc(f.size)}</span>
          </div>
          <div class="format-actions">
            <a class="btn ${isPrimary ? "btn-primary" : "btn-outline"}" href="${readUrl}">在线阅读</a>
            <a class="btn btn-outline" href="${esc(f.download_url)}" download="${esc(dlName)}">下载</a>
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
            <tr><th>作者</th><td>${book.author && book.author !== "—" ? `<a class="region-link" href="./index.html?author=${encodeURIComponent(book.author)}">${esc(book.author)}</a>` : "—"}</td></tr>
            <tr><th>地区</th><td>${regionCell}</td></tr>
            <tr><th>格式</th><td>${esc(formatSummary)}</td></tr>
          </table>
          ${book.description ? `<p class="detail-desc">${esc(book.description)}</p>` : ""}
          <div class="format-list">
            ${formatRows}
          </div>
          <div class="detail-actions">
            <a class="btn btn-outline" href="${esc(backUrl)}">返回</a>
            <a class="feedback-link" href="${ISSUES_NEW_URL}" data-feedback-open data-book-title="${esc(book.title)}">反馈</a>
          </div>
        </div>
      </div>`;
  }

  document.addEventListener("DOMContentLoaded", async () => {
    const page = document.body.dataset.page;
    const searchInput = document.getElementById("searchInput");
    const feedback = setupFeedbackModal();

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
      else if (page === "detail") initDetail(books, feedback);
    } catch (err) {
      const target = document.getElementById("bookList") || document.getElementById("detailContainer");
      if (target) target.innerHTML = `<div class="empty-state">加载失败：${esc(err.message)}</div>`;
    }
  });
})();