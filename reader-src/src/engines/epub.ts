import "../vendor/foliate-js/view.js";
import type { FoliateViewElement } from "../vendor/foliate-js/view.js";
import { materializeBlob } from "../core/source";
import { getFontCss } from "../core/preferences";
import type {
  BookMetadata,
  BookSource,
  ImageFit,
  Locator,
  ReaderEngine,
  ReaderFlow,
  ReaderFont,
  ReaderHost,
  ReaderSpread,
  ReaderTheme
} from "../types";

const PALETTES: Record<Exclude<ReaderTheme, "original">, { background: string; color: string; link: string }> = {
  paper: { background: "#fdf6ec", color: "#2e2925", link: "#7b2c2c" },
  eye: { background: "#eef1ea", color: "#2a3028", link: "#3f6246" },
  sepia: { background: "#f3ead8", color: "#3a3126", link: "#7d522f" },
  ochre: { background: "#f4ece6", color: "#362925", link: "#7b2c2c" },
  night: { background: "#23211e", color: "#d8d0c5", link: "#c88a7a" },
  oled: { background: "#141312", color: "#cfc7bc", link: "#c48576" }
};

function formatLanguageMap(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const firstKey = Object.keys(record)[0];
    if (firstKey && typeof record[firstKey] === "string") return record[firstKey] as string;
  }
  return "";
}

function formatContributors(value: unknown): string | undefined {
  if (!value) return undefined;
  const list = Array.isArray(value) ? value : [value];
  const names = list
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") {
        return formatLanguageMap((item as { name?: unknown }).name).trim();
      }
      return "";
    })
    .filter(Boolean);
  return names.length ? names.join(" / ") : undefined;
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export class EpubEngine implements ReaderEngine {
  readonly format = "epub" as const;
  private view?: FoliateViewElement;
  private host?: ReaderHost;
  private fontSize = 110;
  private theme: ReaderTheme = "paper";
  private fontFamily: ReaderFont = "system";
  private spread: ReaderSpread = "double";
  private flow: ReaderFlow = "scrolled";
  private lineHeight = 1.8;
  private imageFit: ImageFit = "contain";
  private zoom = 90;
  private fixedLayout = false;
  private sectionCount = 0;
  private chapters: Array<{ label: string; href: string }> = [];
  private destroyed = false;
  private hasNavigated = false;

  private resizeHandler = () => {
    this.applyLayoutAttrs();
  };

  async open(source: BookSource, host: ReaderHost): Promise<BookMetadata> {
    this.destroyed = false;
    this.hasNavigated = false;
    this.host = host;

    const blob = await materializeBlob(source);
    const fileName =
      source.kind === "stored"
        ? source.record.name
        : source.kind === "file"
          ? source.file.name
          : source.name || "book.epub";
    const file = new File([blob], fileName.endsWith(".epub") ? fileName : `${fileName}.epub`, {
      type: "application/epub+zip"
    });

    host.surface.replaceChildren();
    const view = document.createElement("foliate-view") as FoliateViewElement;
    view.style.display = "block";
    view.style.width = "100%";
    view.style.height = "100%";
    view.style.minWidth = "0";
    view.style.minHeight = "0";
    host.surface.append(view);
    this.view = view;

    view.addEventListener("load", this.handleLoad);
    view.addEventListener("relocate", this.handleRelocate);
    view.addEventListener("link", this.handleLink);
    view.addEventListener("external-link", this.handleExternalLink);
    window.addEventListener("resize", this.resizeHandler, { passive: true });

    await view.open(file);
    if (this.destroyed || this.view !== view) {
      view.close();
      return { title: fileName, format: this.format };
    }

    const book = view.book;
    this.fixedLayout = Boolean(view.isFixedLayout);
    const sections = (book?.sections || []) as Array<{ linear?: string; id?: string }>;
    this.sectionCount = sections.filter((s) => s.linear !== "no").length || sections.length;
    this.chapters = this.flattenToc(book?.toc || []);

    const title = formatLanguageMap(book?.metadata?.title).trim() || fileName.replace(/\.epub$/i, "");
    const author = formatContributors(book?.metadata?.author);
    const metadata: BookMetadata = {
      title,
      author,
      format: this.format,
      total: this.fixedLayout ? this.sectionCount : undefined,
      chapters: this.chapters
    };
    host.onMetadata(metadata);

    this.setSurfaceClasses();
    this.applyLayoutAttrs();
    this.applyStyles();

    // Wait briefly or show first linear section immediately if caller doesn't jump right away
    const firstLinear = sections.findIndex((s) => s.linear !== "no");
    const startIndex = firstLinear >= 0 ? firstLinear : 0;
    await view.goTo(startIndex);
    if (!this.destroyed && this.view === view) {
      this.applyStyles();
    }
    return metadata;
  }

  private flattenToc(items: any[], depth = 0): Array<{ label: string; href: string }> {
    const out: Array<{ label: string; href: string }> = [];
    for (const item of items || []) {
      const href = typeof item?.href === "string" ? item.href.trim() : "";
      const rawLabel = typeof item?.label === "string" ? item.label.trim() : "";
      if (href) {
        out.push({ label: `${"　".repeat(depth)}${rawLabel || "未命名章节"}`, href });
      }
      if (Array.isArray(item?.subitems) && item.subitems.length) {
        out.push(...this.flattenToc(item.subitems, depth + 1));
      }
    }
    return out;
  }

  private setSurfaceClasses(): void {
    const surface = this.host?.surface;
    if (!surface) return;
    surface.classList.toggle("reader-flow-scrolled", this.flow === "scrolled");
    surface.classList.toggle("reader-epub-fixed-layout", this.fixedLayout);
    surface.style.setProperty("--reader-scroll-width", `${this.zoom}%`);
    const palette = this.theme === "original" ? undefined : PALETTES[this.theme];
    surface.style.backgroundColor = palette?.background || "";
  }

  private applyLayoutAttrs(): void {
    const renderer = this.view?.renderer;
    if (!renderer) return;
    if (this.fixedLayout) {
      const doubleSpread = this.spread === "double" && window.innerWidth > 760;
      renderer.setAttribute("spread", doubleSpread ? "both" : "none");
      return;
    }
    const isScrolled = this.flow === "scrolled";
    renderer.setAttribute("flow", isScrolled ? "scrolled" : "paginated");
    const cols = !isScrolled && this.spread === "double" && window.innerWidth > 760 ? "2" : "1";
    renderer.setAttribute("max-column-count", cols);
    if (isScrolled) {
      const widthPx = Math.round(400 + (this.zoom / 100) * 445);
      renderer.setAttribute("max-inline-size", `${widthPx}px`);
      renderer.setAttribute("margin", window.innerWidth <= 760 ? "16px" : "24px");
      renderer.setAttribute("gap", "4%");
    } else {
      renderer.setAttribute("max-inline-size", "760px");
      renderer.setAttribute("margin", window.innerWidth <= 760 ? "18px" : "36px");
      renderer.setAttribute("gap", window.innerWidth <= 760 ? "4%" : "6%");
    }
  }

  private buildCss(): string {
    const palette = this.theme === "original" ? undefined : PALETTES[this.theme];
    const fontFamily = getFontCss(this.fontFamily);
    const touchCss = this.flow === "paginated" ? "html, body { touch-action: pan-y !important; }" : "";
    const themeCss = palette
      ? `
        html, body { background: ${palette.background} !important; color: ${palette.color} !important; }
        body :is(p, span, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, dd, dt):not([style*="color"]) { color: ${palette.color} !important; }
        a, a:link, a:visited { color: ${palette.link} !important; }
      `
      : "";

    if (this.fixedLayout) {
      return `${touchCss}\n${themeCss}`;
    }

    const imgCss =
      this.imageFit === "width"
        ? `img, svg { display: block !important; width: 100% !important; height: auto !important; max-width: 100% !important; max-height: none !important; margin: 1em auto !important; object-fit: contain !important; }`
        : this.imageFit === "original"
          ? `img, svg { display: block !important; width: auto !important; height: auto !important; max-width: 100% !important; max-height: ${this.flow === "scrolled" ? "none" : "82vh"} !important; margin: 1em auto !important; object-fit: contain !important; }`
          : `img, svg { display: block !important; max-width: 100% !important; max-height: ${this.flow === "scrolled" ? "none" : "82vh"} !important; width: auto; height: auto; margin: 1em auto !important; object-fit: contain !important; }`;

    return `
      ${touchCss}
      ${themeCss}
      html { font-size: ${this.fontSize}% !important; }
      body, p, div, span, li, td, th, blockquote { font-family: ${fontFamily} !important; }
      p, li, blockquote, dd { line-height: ${this.lineHeight} !important; }
      figure { max-width: 100% !important; margin-inline: auto !important; }
      pre { white-space: pre-wrap !important; }
      ${imgCss}
    `;
  }

  private applyStyles(): void {
    this.setSurfaceClasses();
    this.view?.renderer?.setStyles?.(this.buildCss());
  }

  private handleLoad = (event: Event): void => {
    if (this.destroyed) return;
    const { doc } = (event as CustomEvent<{ doc: Document; index: number }>).detail || {};
    if (!doc?.body) return;

    // Defensive sanitization inside chapter iframe
    doc.querySelectorAll("script").forEach((el) => el.remove());
    doc.querySelectorAll("*").forEach((element) => {
      for (const attribute of [...element.attributes]) {
        if (
          /^on/i.test(attribute.name) ||
          ((attribute.name === "href" || attribute.name === "src" || attribute.name === "xlink:href") &&
            /^\s*javascript:/i.test(attribute.value))
        ) {
          element.removeAttribute(attribute.name);
        }
      }
    });

    if (doc.body.dataset.archiveFoliateBound === "1") return;
    doc.body.dataset.archiveFoliateBound = "1";

    const notifyInteraction = () => this.host?.onInteraction?.();
    let lastSwipeAt = 0;

    const trySwipeTurn = (dx: number, dy: number) => {
      if (this.flow !== "paginated") return;
      const now = Date.now();
      if (now - lastSwipeAt < 280) return;
      const selected = doc.getSelection?.()?.toString().trim() || "";
      if (selected) return;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        lastSwipeAt = now;
        notifyInteraction();
        void (dx < 0 ? this.next() : this.prev());
      }
    };

    let touchStartX = 0;
    let touchStartY = 0;
    let touchLastX = 0;
    let touchLastY = 0;
    let touchActive = false;
    const touchTarget = doc.defaultView || doc;

    touchTarget.addEventListener(
      "touchstart",
      ((event: Event) => {
        const e = event as TouchEvent;
        if (e.touches.length !== 1) {
          touchActive = false;
          return;
        }
        touchStartX = touchLastX = e.touches[0].screenX;
        touchStartY = touchLastY = e.touches[0].screenY;
        touchActive = true;
      }),
      { capture: true, passive: true }
    );
    touchTarget.addEventListener(
      "touchmove",
      ((event: Event) => {
        const e = event as TouchEvent;
        if (!touchActive || e.touches.length !== 1) return;
        touchLastX = e.touches[0].screenX;
        touchLastY = e.touches[0].screenY;
        const dx = touchLastX - touchStartX;
        const dy = touchLastY - touchStartY;
        if (this.flow === "paginated" && Math.abs(dx) > 18 && Math.abs(dx) > Math.abs(dy) * 1.4 && e.cancelable) {
          e.preventDefault();
        }
      }),
      { capture: true, passive: false }
    );
    touchTarget.addEventListener(
      "touchend",
      ((event: Event) => {
        const e = event as TouchEvent;
        if (!touchActive) return;
        touchActive = false;
        const endX = e.changedTouches.length ? e.changedTouches[0].screenX : touchLastX;
        const endY = e.changedTouches.length ? e.changedTouches[0].screenY : touchLastY;
        trySwipeTurn(endX - touchStartX, endY - touchStartY);
      }),
      { capture: true, passive: true }
    );
    touchTarget.addEventListener("touchcancel", () => { touchActive = false; }, { capture: true, passive: true });

    doc.addEventListener("pointerdown", notifyInteraction, { passive: true });
    doc.addEventListener("click", (e: MouseEvent) => {
      notifyInteraction();
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("a[href], img, svg, button, input, textarea, select")) return;
      const selected = doc.getSelection?.()?.toString().trim() || "";
      if (selected) return;
      if (Date.now() - lastSwipeAt < 320) return;
      this.host?.onCenterTap?.();
    });
    doc.addEventListener("keydown", (e: KeyboardEvent) => {
      notifyInteraction();
      if (["ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Escape"].includes(e.key)) {
        e.preventDefault();
        if (e.repeat && this.flow !== "scrolled") return;
        this.host?.onKey?.(e.key);
      }
    });

    this.applyStyles();
  };

  private handleRelocate = (event: Event): void => {
    if (this.destroyed) return;
    const detail = (event as CustomEvent<any>).detail || {};
    const fraction = typeof detail.fraction === "number" && Number.isFinite(detail.fraction)
      ? Math.max(0, Math.min(1, detail.fraction))
      : undefined;
    const sections = (this.view?.book?.sections || []) as Array<{ id?: string; linear?: string }>;
    const sectionIndex = typeof detail.index === "number" ? detail.index : -1;
    const href = detail.tocItem?.href || (sectionIndex >= 0 ? sections[sectionIndex]?.id : undefined);
    const renderer = this.view?.renderer;

    const atStart = this.fixedLayout
      ? sectionIndex <= 0
      : Boolean(renderer?.atStart && (this.flow !== "scrolled" || (fraction ?? 0) <= 0.002));
    const atEnd = this.fixedLayout
      ? sectionIndex >= Math.max(0, this.sectionCount - 1)
      : Boolean(renderer?.atEnd && (this.flow !== "scrolled" || (fraction ?? 1) >= 0.998));

    const locator: Locator = {
      kind: this.format,
      page: this.fixedLayout
        ? Math.max(1, sectionIndex + 1)
        : this.flow === "paginated" && typeof detail.location?.current === "number"
          ? detail.location.current + 1
          : undefined,
      total: this.fixedLayout
        ? this.sectionCount
        : this.flow === "paginated" && typeof detail.location?.total === "number"
          ? detail.location.total
          : undefined,
      cfi: typeof detail.cfi === "string" ? detail.cfi : undefined,
      href: typeof href === "string" ? href : undefined,
      percent: fraction,
      atStart,
      atEnd
    };

    this.hasNavigated = true;
    this.host?.onLocation(locator, fraction);
  };

  private handleLink = (event: Event): void => {
    if (this.destroyed || !this.view?.book) return;
    const { a, href } = (event as CustomEvent<{ a: HTMLAnchorElement; href: string }>).detail || {};
    if (!a || !href) return;

    const rawHref = a.getAttribute("href") || "";
    const isFootnote =
      a.matches('a[role="doc-noteref"], a.noteref, a.duokan-footnote, a[epub\\:type~="noteref"]') ||
      (Boolean(a.closest("sup")) && rawHref.includes("#")) ||
      /#(fn|note|footnote|n\d|ch\d+_n)/i.test(rawHref);

    if (!isFootnote) return;

    event.preventDefault();
    const book = this.view.book;
    void (async () => {
      try {
        const resolved = await Promise.resolve(book.resolveHref(href));
        if (!resolved || typeof resolved.index !== "number") {
          await this.view?.goTo(href);
          return;
        }
        const section = book.sections?.[resolved.index];
        const liveMatch = this.view?.renderer?.getContents?.()?.find((c: any) => c.index === resolved.index);
        const targetDoc: Document | undefined = liveMatch?.doc || (await section?.createDocument?.());
        const targetEl = targetDoc && typeof resolved.anchor === "function" ? resolved.anchor(targetDoc) : undefined;
        const noteText = String(targetEl?.textContent || "").replace(/\s+/g, " ").trim();
        if (noteText) {
          const label = (a.textContent || "").trim() || "注释";
          this.host?.onFootnote?.({ label, text: noteText });
        } else {
          await this.view?.goTo(href);
        }
      } catch {
        await this.view?.goTo(href);
      }
    })();
  };

  private handleExternalLink = (event: Event): void => {
    const href = (event as CustomEvent<{ href_: string }>).detail?.href_;
    if (href && /^https?:\/\//i.test(href)) {
      event.preventDefault();
      window.open(href, "_blank", "noopener,noreferrer");
    }
  };

  async next(): Promise<void> {
    if (!this.view) return;
    if (this.flow === "scrolled" && !this.fixedLayout) {
      const distance = Math.max(80, (this.host?.surface?.clientHeight || window.innerHeight) * 0.88);
      await this.view.next(distance);
      return;
    }
    await this.view.next();
  }

  async prev(): Promise<void> {
    if (!this.view) return;
    if (this.flow === "scrolled" && !this.fixedLayout) {
      const distance = Math.max(80, (this.host?.surface?.clientHeight || window.innerHeight) * 0.88);
      await this.view.prev(distance);
      return;
    }
    await this.view.prev();
  }

  async goTo(locator: Locator): Promise<void> {
    const view = this.view;
    const book = view?.book;
    if (!view || !book) return;

    if (locator.cfi) {
      const result = await view.goTo(locator.cfi);
      if (result) return;
    }

    if (locator.href) {
      const rawHref = locator.href;
      const result = await view.goTo(rawHref);
      if (result) return;

      // Fallback: match by decoded filename against sections/TOC
      const hashIdx = rawHref.indexOf("#");
      const rawPath = decodeSafe(hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref);
      const fragment = hashIdx >= 0 ? rawHref.slice(hashIdx) : "";
      const baseName = rawPath.split("/").pop() || rawPath;

      const matchedChapter = this.chapters.find((c) => {
        const cp = decodeSafe(c.href.split("#")[0]);
        return cp === rawPath || cp.endsWith(rawPath) || (cp.split("/").pop() || cp) === baseName;
      });
      if (matchedChapter) {
        const matchedResult = await view.goTo(fragment ? `${matchedChapter.href.split("#")[0]}${fragment}` : matchedChapter.href);
        if (matchedResult) return;
      }

      const sections = (book.sections || []) as Array<{ id?: string }>;
      const secIndex = sections.findIndex((s) => {
        const sid = decodeSafe(String(s.id || ""));
        return sid === rawPath || sid.endsWith(rawPath) || (sid.split("/").pop() || sid) === baseName;
      });
      if (secIndex >= 0) {
        await view.goTo(secIndex);
        return;
      }
      return;
    }

    if (typeof locator.page === "number" && Number.isFinite(locator.page)) {
      if (this.fixedLayout) {
        const idx = Math.max(0, Math.min(Math.max(0, this.sectionCount - 1), locator.page - 1));
        await view.goTo(idx);
        return;
      }
      if (typeof locator.total === "number" && locator.total > 1) {
        const frac = Math.max(0, Math.min(1, (locator.page - 1) / (locator.total - 1)));
        await view.goToFraction(frac);
        return;
      }
    }

    if (typeof locator.percent === "number" && Number.isFinite(locator.percent)) {
      await view.goToFraction(Math.max(0, Math.min(1, locator.percent)));
      return;
    }

    if (!this.hasNavigated) {
      await view.goTo(0);
    }
  }

  setFontSize(percent: number): void {
    this.fontSize = Math.max(50, Math.min(200, percent));
    this.applyStyles();
  }

  setFontFamily(font: ReaderFont): void {
    this.fontFamily = font;
    this.applyStyles();
  }

  setTheme(theme: ReaderTheme): void {
    this.theme = theme;
    this.applyStyles();
  }

  setSpread(spread: ReaderSpread): void {
    this.spread = spread;
    this.applyLayoutAttrs();
  }

  setFlow(flow: ReaderFlow): void {
    if (this.flow === flow && this.view) return;
    this.flow = flow;
    this.applyLayoutAttrs();
    this.applyStyles();
  }

  setLineHeight(lineHeight: number): void {
    this.lineHeight = Math.max(1.35, Math.min(2.4, lineHeight));
    this.applyStyles();
  }

  setImageFit(fit: ImageFit): void {
    this.imageFit = fit;
    this.applyStyles();
  }

  setZoom(percent: number): void {
    this.zoom = Math.max(30, Math.min(100, percent));
    this.applyLayoutAttrs();
    this.setSurfaceClasses();
  }

  destroy(): void {
    this.destroyed = true;
    window.removeEventListener("resize", this.resizeHandler);
    if (this.view) {
      this.view.removeEventListener("load", this.handleLoad);
      this.view.removeEventListener("relocate", this.handleRelocate);
      this.view.removeEventListener("link", this.handleLink);
      this.view.removeEventListener("external-link", this.handleExternalLink);
      this.view.close();
      this.view.remove();
      this.view = undefined;
    }
    this.host?.surface.replaceChildren();
    this.host = undefined;
  }
}
