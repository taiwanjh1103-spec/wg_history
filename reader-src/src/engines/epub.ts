import ePub from "epubjs";
import { materializeBlob } from "../core/source";
import type { BookMetadata, BookSource, ImageFit, Locator, ReaderEngine, ReaderFlow, ReaderFont, ReaderHost, ReaderSpread, ReaderTheme } from "../types";
import { getFontCss } from "../core/preferences";

const PALETTES: Record<Exclude<ReaderTheme, "original">, { background: string; color: string; link: string }> = {
  paper: { background: "#fdf6ec", color: "#2e2925", link: "#7b2c2c" },
  eye: { background: "#eef1ea", color: "#2a3028", link: "#3f6246" },
  sepia: { background: "#f3ead8", color: "#3a3126", link: "#7d522f" },
  ochre: { background: "#f4ece6", color: "#362925", link: "#7b2c2c" },
  night: { background: "#23211e", color: "#d8d0c5", link: "#c88a7a" },
  oled: { background: "#141312", color: "#cfc7bc", link: "#c48576" }
};

export class EpubEngine implements ReaderEngine {
  readonly format = "epub" as const;
  private book: any;
  private rendition: any;
  private host?: ReaderHost;
  private fontSize = 100;
  private theme: ReaderTheme = "paper";
  private fontFamily: ReaderFont = "serif";
  private spread: ReaderSpread = "single";
  private flow: ReaderFlow = "paginated";
  private lineHeight = 1.85;
  private imageFit: ImageFit = "contain";
  private zoom = 90;
  private fixedLayout = false;
  private fixedPageCount = 0;
  private locationsReady = false;
  private lastRawLocation?: any;
  private destroyed = false;
  private flowTransitionVersion = 0;
  private navigationVersion = 0;
  private resizeHandler = () => {
    this.applySpread();
    window.requestAnimationFrame(() => this.alignAllFixedLayoutPages());
  };
  private scrolledSurface?: HTMLElement;
  private scrolledLocationTimer?: number;
  private scrolledBoundaryTimer?: number;
  private lastFixedScrolledHref?: string;
  private scrolledBoundaryHandler = (): void => {
    if (this.flow !== "scrolled" || !this.rendition?.manager) return;
    const container = this.rendition.manager.container as HTMLElement | undefined;
    if (!container) return;
    if (!this.fixedLayout) return;
    window.clearTimeout(this.scrolledLocationTimer);
    this.scrolledLocationTimer = window.setTimeout(() => this.emitFixedScrolledLocation(), 90);
    if (container.scrollTop + container.clientHeight >= container.scrollHeight - 500) {
      this.scheduleFixedLayoutCheck();
    }
  };

  async open(source: BookSource, host: ReaderHost): Promise<BookMetadata> {
    this.destroyed = false;
    this.host = host;
    const blob = await materializeBlob(source);
    this.book = ePub(await blob.arrayBuffer());
    await this.book.ready;
    // EPUB.js deliberately sandboxes its srcdoc frames without script
    // execution. Strip script elements before the XHTML is copied into those
    // frames so harmless-but-unsupported EPUB scripts do not spam the console
    // with one "Blocked script execution" error per spine item.
    this.book.spine?.hooks?.serialize?.register?.(this.sanitizeSectionOutput);
    const metadataRaw = await Promise.resolve(this.book.loaded?.metadata || this.book.packaging?.metadata || {});
    const packageMetadata = this.book.packaging?.metadata || this.book.package?.metadata || metadataRaw;
    this.fixedLayout = packageMetadata?.layout === "pre-paginated" || this.book.displayOptions?.fixedLayout === "true";
    const spineItems = this.book.spine?.items || [];
    this.fixedPageCount = spineItems.filter((item: any) => item.linear !== "no").length || spineItems.length;
    const title = metadataRaw?.title || (source.kind === "stored" ? source.record.name : source.kind === "file" ? source.file.name : source.name || "EPUB 小说");
    const chapters = await this.readToc();
    const metadata: BookMetadata = { title, author: metadataRaw?.creator, format: this.format, total: this.fixedLayout ? this.fixedPageCount : undefined, chapters };
    host.onMetadata(metadata);
    // EPUB.js appends its container instead of replacing the mount node.
    // Remove the shell's loading placeholder before creating the rendition.
    host.surface.replaceChildren();
    this.createRendition();
    const rendition = this.rendition;
    window.addEventListener("resize", this.resizeHandler);
    await this.prepareRenditionFlow(rendition);
    await rendition.display();
    if (this.rendition !== rendition || this.destroyed) return metadata;
    this.configureFixedLayoutAxis();
    this.setFontSize(this.fontSize);
    this.applyAllDocuments();
    if (this.fixedLayout && this.flow === "scrolled") this.emitFixedScrolledLocation();
    if (this.fixedLayout && this.flow === "scrolled") this.scheduleFixedLayoutCheck();
    // A fixed-layout EPUB is already paginated by its spine: generating
    // character locations for every image page only delays the progress UI.
    if (!this.fixedLayout) void this.generateLocations();
    return metadata;
  }

  private createRendition(): void {
    if (!this.book || !this.host) return;
    const surface = this.host.surface;
    this.rendition = this.book.renderTo(surface, {
      width: "100%",
      height: "100%",
      flow: this.flow === "scrolled" ? "scrolled" : "paginated",
      manager: this.flow === "scrolled" ? "continuous" : "default",
      spread: this.effectiveSpread(),
      minSpreadWidth: 0,
      allowScriptedContent: false
    });
    const rendition = this.rendition;
    const isCurrentRendition = () => !this.destroyed && this.rendition === rendition;
    this.setSurfaceFlowClass();
    this.configureFixedLayoutAxis();
    this.bindScrolledBoundary();
    // EPUB.js invokes the content hook before the view is painted. Apply the
    // reader overrides here as well as from `rendered`, otherwise images can
    // briefly use the EPUB's original layout and then jump/resize a frame later.
    rendition.hooks?.content?.register?.((contents: any) => {
      if (isCurrentRendition()) this.enhanceDocument(this.documentFromView(contents));
    });
    rendition.on("rendered", (_section: unknown, view: any) => {
      if (!isCurrentRendition()) return;
      const doc = this.documentFromView(view);
      this.enhanceDocument(doc);
      this.alignFixedLayoutPage(doc);
    });
    rendition.on("relocated", (location: any) => {
      if (!isCurrentRendition()) return;
      if (!this.fixedLayout || this.flow !== "scrolled" || !this.emitFixedScrolledLocation()) this.emitLocation(location);
    });
  }

  private emitLocation(location: any): void {
    this.lastRawLocation = location;
    const cfi = location?.start?.cfi;
    const isScrolled = this.flow === "scrolled";
    const href = location?.start?.href;
    const fixedSection = this.fixedLayout && href ? this.book.spine?.get?.(href) : undefined;
    const linearSections = this.fixedLayout
      ? (this.book.spine?.items || []).filter((item: any) => item.linear !== "no")
      : [];
    const fixedPage = fixedSection
      ? linearSections.findIndex((item: any) => item.href === fixedSection.href) + 1
      : undefined;
    const percent = this.fixedLayout && fixedPage && this.fixedPageCount > 1
      ? (fixedPage - 1) / (this.fixedPageCount - 1)
      : this.locationsReady && cfi ? this.book.locations.percentageFromCfi(cfi) : undefined;
    this.host?.onLocation({
        kind: this.format,
        // EPUB.js reports section-local page numbers for continuous flow.
        // They are not a meaningful global page counter and can appear to
        // jump when the continuous manager adds/removes spine views. Persist
        // only the CFI/href in this mode.
        page: isScrolled ? undefined : fixedPage || location?.start?.displayed?.page,
        total: isScrolled ? undefined : this.fixedLayout ? this.fixedPageCount : location?.start?.displayed?.total,
        cfi,
        href,
        percent,
        atStart: Boolean(location?.atStart),
        atEnd: Boolean(location?.atEnd)
      }, percent);
  }

  private async generateLocations(): Promise<void> {
    const rendition = this.rendition;
    try {
      this.book.locations.pause = 10;
      await this.book.locations.generate(1200);
      if (this.destroyed || !this.book || this.rendition !== rendition) return;
      this.locationsReady = this.book.locations.length() > 0;
      const current = rendition?.currentLocation?.();
      if (current) this.emitLocation(current);
    } catch {
      this.locationsReady = false;
    }
  }

  private cfiForDisplayedPage(page: number, total?: number): string | undefined {
    if (!this.locationsReady || !this.book?.locations?._locations?.length) return undefined;
    const locations = this.book.locations._locations as string[];
    const displayedTotal = this.lastRawLocation?.start?.displayed?.total;
    const href = this.lastRawLocation?.start?.href;
    const section = href ? this.book.spine.get(href) : undefined;
    const spineIndex = section?.index;
    const isChapterScoped = typeof total === "number" && typeof displayedTotal === "number" && total === displayedTotal && page <= displayedTotal;
    const sectionLocations = isChapterScoped && typeof spineIndex === "number"
      ? locations.filter((cfi) => {
        const match = cfi.match(/\/6\/(\d+)!/);
        return match ? (Number(match[1]) - 2) / 2 === spineIndex : false;
      })
      : [];
    const candidates = sectionLocations.length ? sectionLocations : locations;
    const denominator = Math.max(1, (isChapterScoped ? displayedTotal! : (total || candidates.length)) - 1);
    const ratio = Math.max(0, Math.min(1, (Math.max(1, page) - 1) / denominator));
    return candidates[Math.min(candidates.length - 1, Math.max(0, Math.round(ratio * (candidates.length - 1))))];
  }

  private async readToc(): Promise<Array<{ label: string; href: string }>> {
    try {
      let navigation: any;
      try {
        navigation = await Promise.resolve(this.book.loaded?.navigation);
      } catch {
        navigation = undefined;
      }
      const toc = navigation?.toc || this.book.navigation?.toc || [];
      const chapters: Array<{ label: string; href: string }> = [];
      const resolveSpineHref = (href: string): string => {
        const hashIdx = href.indexOf("#");
        const rawPath = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
        const fragment = hashIdx >= 0 ? href.slice(hashIdx) : "";
        let baseName = rawPath.split("/").pop() || rawPath;
        try { baseName = decodeURIComponent(baseName); } catch { /* ignore */ }
        const spineItems = (this.book?.spine?.items || []) as Array<{ href?: string }>;
        const matched = spineItems.find((item) => {
          if (!item.href) return false;
          let itemBase = item.href.split("/").pop() || item.href;
          try { itemBase = decodeURIComponent(itemBase); } catch { /* ignore */ }
          return item.href === rawPath || item.href.endsWith(rawPath) || itemBase === baseName;
        });
        return matched?.href ? `${matched.href}${fragment}` : href;
      };
      const append = (items: any[], depth = 0): void => {
        for (const item of items || []) {
          if (typeof item?.href === "string" && item.href.trim()) {
            const label = String(item.label || "未命名章节").trim();
            chapters.push({ label: `${"　".repeat(depth)}${label}`, href: resolveSpineHref(item.href.trim()) });
          }
          append(item?.subitems || item?.children || [], depth + 1);
        }
      };
      append(toc);
      return chapters;
    } catch { return []; }
  }

  async next(): Promise<void> {
    this.navigationVersion += 1;
    if (this.flow === "scrolled") {
      this.scrollSurface(1);
      void Promise.resolve(this.rendition?.manager?.check?.()).catch(() => undefined);
      return;
    }
    await this.rendition?.next();
  }
  async prev(): Promise<void> {
    this.navigationVersion += 1;
    if (this.flow === "scrolled") {
      this.scrollSurface(-1);
      void Promise.resolve(this.rendition?.manager?.check?.()).catch(() => undefined);
      return;
    }
    await this.rendition?.prev();
  }

  private scrollSurface(direction: 1 | -1): boolean {
    const surface = this.host?.surface;
    if (!surface) return false;
    const manager = this.rendition?.manager;
    // Check the real outer continuous scroll container FIRST (.epub-container / manager.container).
    // Checking iframe scrollingElement first can match a non-scrollable iframe with 2-3px rounding overflow.
    const containers = [
      manager?.container,
      surface.querySelector<HTMLElement>(".epub-container"),
      manager?.stage?.container,
      surface
    ].filter(Boolean) as HTMLElement[];
    const seen = new Set<HTMLElement>();
    for (const container of containers) {
      if (seen.has(container)) continue;
      seen.add(container);
      if (container.scrollHeight <= container.clientHeight + 2) continue;
      const before = container.scrollTop;
      const distance = Math.max(80, container.clientHeight * 0.88) * direction;
      const targetTop = Math.max(0, Math.min(container.scrollHeight - container.clientHeight, before + distance));
      container.scrollTop = targetTop;
      if (manager && container === manager.container) {
        manager.scrollTop = container.scrollTop;
      }
      if (container.scrollTop !== before) {
        return true;
      }
    }
    const frames = [...surface.querySelectorAll<HTMLIFrameElement>("iframe")];
    for (const frame of frames) {
      const document = frame.contentDocument;
      const scroller = document?.scrollingElement;
      if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 2) continue;
      const before = scroller.scrollTop;
      const distance = Math.max(80, scroller.clientHeight * 0.88) * direction;
      scroller.scrollTop = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, before + distance));
      if (scroller.scrollTop !== before) {
        return true;
      }
    }
    return false;
  }
  async goTo(locator: Locator): Promise<void> {
    this.navigationVersion += 1;
    const rendition = this.rendition;
    let target: string | undefined;
    if (locator.cfi || locator.href) {
      target = locator.cfi || locator.href;
    } else if (locator.page) {
      if (this.fixedLayout) {
        const sections = (this.book?.spine?.items || []).filter((item: any) => item.linear !== "no");
        const idx = Math.max(0, Math.min(sections.length - 1, locator.page - 1));
        target = sections[idx]?.href;
      } else {
        if (!this.locationsReady || !this.book?.locations?._locations?.length) {
          throw new Error("正在计算全书页码，请稍后再试或先用目录跳转");
        }
        target = this.cfiForDisplayedPage(locator.page, locator.total);
      }
    }
    if (!target || !rendition) return;
    const navigation = this.navigationVersion;
    const hashIdx = String(target).indexOf("#");
    const rawPath = hashIdx >= 0 ? String(target).slice(0, hashIdx) : String(target);
    const fragment = hashIdx >= 0 ? String(target).slice(hashIdx + 1) : "";
    try {
      await rendition.display(target);
    } catch (error) {
      // Fallback: match spine item by decoded filename while preserving #fragment anchor
      let baseName = rawPath.split("/").pop() || rawPath;
      try { baseName = decodeURIComponent(baseName); } catch { /* ignore */ }
      const spineItems = (this.book?.spine?.items || []) as Array<{ href?: string }>;
      const matched = spineItems.find((item) => {
        if (!item.href) return false;
        let itemBase = item.href.split("/").pop() || item.href;
        try { itemBase = decodeURIComponent(itemBase); } catch { /* ignore */ }
        return item.href === rawPath || item.href.endsWith(rawPath) || itemBase === baseName;
      });
      const fallbackTarget = matched?.href
        ? (fragment ? `${matched.href}#${fragment}` : matched.href)
        : undefined;
      if (fallbackTarget && fallbackTarget !== target) {
        try {
          await rendition.display(fallbackTarget);
        } catch {
          await rendition.display(matched!.href!);
        }
      } else {
        throw error;
      }
    }
    if (this.flow === "scrolled" && this.host?.surface) {
      if (fragment) {
        let decodedId = fragment;
        try { decodedId = decodeURIComponent(fragment); } catch { /* ignore */ }
        for (const frame of Array.from(this.host.surface.querySelectorAll<HTMLIFrameElement>("iframe"))) {
          const el = frame.contentDocument?.getElementById(decodedId);
          if (el) {
            el.scrollIntoView({ behavior: "auto", block: "start" });
            break;
          }
        }
      } else if (locator.href) {
        const decodeSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
        const normRaw = decodeSafe(rawPath);
        const targetBase = normRaw.split("/").pop() || normRaw;
        const manager = this.rendition?.manager;
        const container = (manager?.container || this.host.surface.querySelector<HTMLElement>(".epub-container")) as HTMLElement | undefined;
        const views = manager?.views?.all?.() || [];
        const matchedView = views.find((view: any) => {
          const vh = decodeSafe(String(view?.section?.href || ""));
          return vh === normRaw || vh.endsWith(normRaw) || normRaw.endsWith(vh) || (vh.split("/").pop() || vh) === targetBase;
        });
        const el = matchedView?.element as HTMLElement | undefined;
        if (container && el) {
          const containerRect = container.getBoundingClientRect();
          const elRect = el.getBoundingClientRect();
          const targetTop = Math.max(0, container.scrollTop + elRect.top - containerRect.top);
          container.scrollTop = targetTop;
          if (manager) manager.scrollTop = container.scrollTop;
        }
      }
    }
    if (this.rendition !== rendition || this.destroyed || this.navigationVersion !== navigation) return;
    if (this.fixedLayout && this.flow === "scrolled") this.emitFixedScrolledLocation();
    if (this.fixedLayout && this.flow === "scrolled") this.scheduleFixedLayoutCheck();
    else {
      const current = rendition.currentLocation?.();
      if (current) this.emitLocation(current);
    }
  }

  setFontSize(percent: number): void { this.fontSize = percent; this.rendition?.themes?.fontSize(`${percent}%`); }
  setFontFamily(font: ReaderFont): void { this.fontFamily = font; this.applyAllDocuments(); }
  setTheme(theme: ReaderTheme): void {
    this.theme = theme;
    this.applyAllDocuments();
  }

  setSpread(spread: ReaderSpread): void {
    this.spread = spread;
    if (this.flow === "scrolled") return;
    this.applySpread(true);
  }

  setFlow(flow: ReaderFlow): void {
    if (this.flow === flow && this.rendition) return;
    const transition = ++this.flowTransitionVersion;
    this.flow = flow;
    this.setSurfaceFlowClass();
    if (!this.rendition || !this.host || !this.book) return;
    const oldRendition = this.rendition;
    const currentStart = oldRendition.currentLocation?.()?.start;
    const cfi = currentStart?.cfi || this.lastRawLocation?.start?.cfi;
    const href = currentStart?.href || this.lastRawLocation?.start?.href;
    const navigation = this.navigationVersion;
    this.lastFixedScrolledHref = undefined;
    // EPUB.js leaves the continuous manager's asynchronous trim queue alive
    // after destroy(). Cancel it before its old views are removed; otherwise
    // a queued trim can try removing a node from the replacement rendition.
    const oldManager = oldRendition.manager;
    if (oldManager) {
      window.clearTimeout(oldManager.trimTimeout);
      oldManager.q?.stop?.();
      oldManager.trim = () => Promise.resolve();
    }
    oldRendition.destroy?.();
    this.host.surface.replaceChildren();
    this.createRendition();
    const rendition = this.rendition;
    const target = this.fixedLayout ? (href || cfi) : cfi;
    const stillCurrent = () => !this.destroyed && this.rendition === rendition && this.flowTransitionVersion === transition && this.navigationVersion === navigation;
    void this.prepareRenditionFlow(rendition).then(() => {
      if (!stillCurrent()) return;
      return rendition.display(target);
    }).then(() => {
      if (!stillCurrent()) return;
      this.configureFixedLayoutAxis();
      if (this.fixedLayout && this.flow === "scrolled" && href) {
        const manager = this.rendition?.manager;
        const section = this.book?.spine?.get?.(href);
        const view = section ? manager?.views?.find?.(section) : undefined;
        const position = view?.position?.();
        if (manager?.container && position && Number.isFinite(position.top)) {
          manager.container.scrollTop = Math.max(0, position.top);
          manager.scrollTop = manager.container.scrollTop;
          manager.scrollLeft = manager.container.scrollLeft;
        }
      }
      this.setFontSize(this.fontSize);
      this.applyAllDocuments();
      if (this.fixedLayout && this.flow === "scrolled") this.emitFixedScrolledLocation();
      if (this.fixedLayout && this.flow === "scrolled") this.scheduleFixedLayoutCheck();
      else {
        const current = this.rendition?.currentLocation?.();
        if (current) this.emitLocation(current);
      }
    }).catch((error: unknown) => {
      if (stillCurrent()) this.host?.onError(error);
    });
  }

  setLineHeight(lineHeight: number): void {
    this.lineHeight = lineHeight;
    this.applyAllDocuments();
  }

  setImageFit(fit: ImageFit): void {
    this.imageFit = fit;
    this.applyAllDocuments();
  }

  setZoom(percent: number): void {
    this.zoom = Math.max(30, Math.min(100, percent));
    this.setSurfaceFlowClass();
    this.applyAllDocuments();
    if (this.flow === "scrolled") {
      window.requestAnimationFrame(() => this.applyAllDocuments());
      window.setTimeout(() => this.applyAllDocuments(), 80);
    }
  }

  private effectiveSpread(): "none" | "always" {
    return this.flow !== "scrolled" && this.spread === "double" && window.innerWidth > 760 ? "always" : "none";
  }

  private setSurfaceFlowClass(): void {
    const surface = this.host?.surface;
    if (!surface) return;
    surface.classList.toggle("reader-flow-scrolled", this.flow === "scrolled");
    surface.classList.toggle("reader-epub-fixed-layout", this.fixedLayout);
    surface.style.setProperty("--reader-scroll-width", `${this.zoom}%`);
  }

  private bindScrolledBoundary(): void {
    this.scrolledSurface?.removeEventListener("scroll", this.scrolledBoundaryHandler, true);
    this.scrolledSurface = undefined;
    window.clearTimeout(this.scrolledLocationTimer);
    window.clearTimeout(this.scrolledBoundaryTimer);
    if (this.flow !== "scrolled" || !this.host?.surface) return;
    this.scrolledSurface = this.host.surface;
    this.scrolledSurface.addEventListener("scroll", this.scrolledBoundaryHandler, { capture: true, passive: true });
  }

  private scheduleFixedLayoutCheck(): void {
    if (!this.fixedLayout || this.flow !== "scrolled") return;
    window.clearTimeout(this.scrolledBoundaryTimer);
    this.scrolledBoundaryTimer = window.setTimeout(() => {
      if (this.destroyed || this.flow !== "scrolled") return;
      const manager = this.rendition?.manager;
      if (!manager?.container) return;
      // ContinuousViewManager fills neighboring spine pages when explicitly
      // checked. A restored position can already be at the end of its
      // currently mounted pages and therefore produce no native scroll event.
      void Promise.resolve(manager.check?.()).catch((error: unknown) => this.host?.onError(error));
    }, 25);
  }

  private configureFixedLayoutAxis(): void {
    const manager = this.rendition?.manager;
    if (!manager) return;
    if (this.flow === "scrolled" && !manager.__archiveCoordinateSyncWrapped) {
      const scrollTo = manager.scrollTo?.bind(manager);
      const check = manager.check?.bind(manager);
      manager.__archiveCoordinateSyncWrapped = true;
      if (scrollTo) {
        manager.scrollTo = (left: number, top: number, silent?: boolean) => {
          const result = scrollTo(left, top, silent);
          // EPUB.js clear()/display() updates the actual scroll element but
          // leaves ContinuousViewManager's cached coordinates untouched.
          // The following fill() then thinks it is still at the previous
          // chapter and prepends pages there instead of staying at the target.
          if (!manager.settings?.fullsize && manager.container) {
            manager.scrollTop = manager.container.scrollTop;
            manager.scrollLeft = manager.container.scrollLeft;
          }
          return result;
        };
      }
      if (check) {
        manager.check = (...args: unknown[]) => {
          if (!manager.settings?.fullsize && manager.container) {
            manager.scrollTop = manager.container.scrollTop;
            manager.scrollLeft = manager.container.scrollLeft;
          }
          return check(...args);
        };
      }
    }
    if (this.flow === "scrolled" && !this.fixedLayout && !manager.__archiveRetainViewGeometry) {
      // ContinuousViewManager unloads an offscreen iframe and recreates it
      // when reading back. For a long text chapter its resize compensation
      // can move the viewport by thousands of pixels. Keep loaded text views
      // mounted throughout this rendition so upward reading remains stable.
      // Fixed-layout image pages retain EPUB.js' normal view recycling.
      manager.__archiveRetainViewGeometry = true;
      manager.update = () => {
        for (const view of manager.views?.all?.() || []) {
          if (view.displayed) view.show?.();
        }
        return Promise.resolve();
      };
      manager.trim = () => Promise.resolve();
    }
    if (this.flow === "scrolled" && this.fixedLayout && !manager.__archiveRetainFixedGeometry) {
      // Keep lightweight page wrappers in place. EPUB.js' trim removes an
      // entire page and compensates scrollTop. Keep the page geometry stable
      // during reverse scrolling while its normal update() still unloads
      // distant image iframes to bound decoded artwork memory.
      manager.__archiveRetainFixedGeometry = true;
      manager.trim = () => Promise.resolve();
    }
    if (!this.fixedLayout) return;
    // EPUB.js derives a horizontal axis from `writing-mode: vertical-rl`.
    // That is right for vertical text, but fixed-layout pages are scanned
    // artwork: spreads need a horizontal paginated axis, while continuous
    // reading must remain vertical so later spine pages are appended below.
    if (!manager.__archiveFixedLayoutAxisWrapped) {
      const updateAxis = manager.updateAxis?.bind(manager);
      if (!updateAxis) return;
      manager.__archiveFixedLayoutAxisWrapped = true;
      manager.updateAxis = (_axis: string, forceUpdate?: boolean) => updateAxis(
        this.flow === "scrolled" ? "vertical" : "horizontal",
        forceUpdate
      );
    }
    manager.updateAxis(this.flow === "scrolled" ? "vertical" : "horizontal", true);
    if (this.flow === "scrolled") {
      // RTL is a page-turning direction, not a vertical scroll direction.
      // With RTL here EPUB.js reverses its scrollTop calculation and thinks
      // the reader is at the start when actually at the bottom, so it never
      // appends the next image page.
      manager.direction?.("ltr");
    }
  }

  private emitFixedScrolledLocation(): boolean {
    const manager = this.rendition?.manager;
    const container = manager?.container as HTMLElement | undefined;
    const views = manager?.views?.all?.() || [];
    if (!container || !views.length || !this.host) return false;
    const containerTop = container.getBoundingClientRect().top;
    const marker = container.scrollTop + container.clientHeight / 2;
    const positioned = views.map((view: any) => {
      const rect = view.element?.getBoundingClientRect?.();
      const top = rect ? container.scrollTop + rect.top - containerTop : Number(view.element?.offsetTop || 0);
      const height = Number(rect?.height || view.height?.() || view.element?.offsetHeight || container.clientHeight);
      return { view, top, bottom: top + height };
    });
    const active = positioned.find((item: any) => item.top <= marker && item.bottom > marker)?.view;
    if (!active?.section?.href) return false;
    const href = active.section.href;
    if (href === this.lastFixedScrolledHref) return true;
    this.lastFixedScrolledHref = href;
    const linearSections = (this.book?.spine?.items || []).filter((item: any) => item.linear !== "no");
    const pageIndex = linearSections.findIndex((item: any) => item.href === href);
    const percent = pageIndex >= 0 && linearSections.length > 1 ? pageIndex / (linearSections.length - 1) : 0;
    this.lastRawLocation = { start: { href, cfi: active.section.cfiBase } };
    this.host.onLocation({
      kind: this.format,
      href,
      percent,
      atStart: pageIndex === 0,
      atEnd: pageIndex === linearSections.length - 1
    }, percent);
    return true;
  }

  private applySpread(restoreLocation = false): void {
    if (!this.rendition?.spread) return;
    const cfi = restoreLocation ? this.rendition.currentLocation?.()?.start?.cfi : undefined;
    this.rendition.spread(this.effectiveSpread(), 0);
    if (cfi) void this.rendition.display(cfi);
  }

  private documentFromView(view: any): Document | undefined {
    return view?.document || view?.contents?.document || view?.contents?.content?.ownerDocument;
  }

  private sanitizeSectionOutput = (output: unknown, section: any): void => {
    if (typeof output !== "string" || !section) return;
    // Earlier serialize hooks (notably EPUB.js resource substitution) write
    // the resolved blob/data URLs to section.output. The hook receives the
    // original output argument, so sanitizing that argument would undo image
    // URL substitution and break every illustration.
    const resolved = typeof section.output === "string" ? section.output : output;
    section.output = resolved
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
      .replace(/<script\b[^>]*\/\s*>/gi, "")
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/\s+(?:href|src|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*'|\s*javascript:[^\s>]+)/gi, "");
  };

  private applyAllDocuments(): void {
    const contents = this.rendition?.getContents?.() || [];
    for (const content of contents) {
      const doc = content?.document || content?.content?.ownerDocument;
      this.enhanceDocument(doc);
      this.alignFixedLayoutPage(doc);
    }
  }

  private alignAllFixedLayoutPages(): void {
    if (!this.fixedLayout) return;
    const contents = this.rendition?.getContents?.() || [];
    for (const content of contents) this.alignFixedLayoutPage(content?.document || content?.content?.ownerDocument);
  }

  private alignFixedLayoutPage(doc?: Document): void {
    if (!this.fixedLayout || !doc?.body) return;
    const frame = doc.defaultView?.frameElement as HTMLIFrameElement | null;
    if (!frame?.isConnected) return;
    const body = doc.body;
    // EPUB.js scales a pre-paginated page to fit the frame's height, but
    // anchors it to the left when the viewport is wider than the artwork.
    // Center the already-scaled page without altering its intrinsic size.
    body.style.position = "relative";
    body.style.left = "0px";
    body.style.top = "0px";
    const frameRect = frame.getBoundingClientRect();
    const pageRect = body.getBoundingClientRect();
    body.style.left = `${Math.max(0, (frameRect.width - pageRect.width) / 2)}px`;
    body.style.top = `${Math.max(0, (frameRect.height - pageRect.height) / 2)}px`;
  }

  private markIllustrations(doc: Document): void {
    // Fixed-layout pages are already scaled by EPUB.js from the OPF viewport.
    // Rewriting SVG/img dimensions here applies a second transform and makes
    // full-page artwork appear tiny or jump after the first paint.
    if (this.fixedLayout) return;
    const body = doc.body;
    if (!body) return;
    const media = [...body.querySelectorAll<HTMLElement>("img, svg")];
    const textLength = (body.innerText || "").replace(/\s/g, "").length;
    body.classList.toggle("archive-image-page", media.length === 1 && textLength < 180);
    media.forEach((element) => {
      if (element.tagName.toLowerCase() === "img") {
        const image = element as HTMLImageElement;
        // Some EPUBs ship a `.fit` rule with a percentage/line-height based
        // max-height. In continuous mode that value can resolve against the
        // still-growing iframe and collapse a perfectly loaded image to a
        // few pixels. Set the intrinsic height explicitly; the surrounding
        // reader container still controls the available width.
        if (this.flow === "scrolled") {
          image.style.setProperty("width", "100%", "important");
          image.style.setProperty("height", "auto", "important");
          image.style.setProperty("max-width", "100%", "important");
          image.style.setProperty("max-height", "none", "important");
        }
        const mark = () => image.classList.toggle("archive-large-illustration", image.naturalWidth >= 320 || image.naturalHeight >= 320 || media.length === 1);
        mark();
        if (!image.complete && image.dataset.archiveImageListener !== "1") {
          image.dataset.archiveImageListener = "1";
          image.addEventListener("load", () => { mark(); this.enhanceDocument(doc); }, { once: true });
        }
      } else {
        element.classList.add("archive-large-illustration");
      }
    });
  }

  private async prepareRenditionFlow(rendition = this.rendition): Promise<void> {
    if (!rendition) return;
    // EPUB.js applies the package flow and writing-mode while starting. For
    // scanned Japanese fixed-layout books, the XHTML often declares vertical
    // writing even though pages themselves must be laid out as image pages.
    // Install the axis override after the manager exists but before its first
    // view is displayed, otherwise ContinuousViewManager can preload the book
    // along the wrong axis and create a giant blank scroll range.
    await rendition.started;
    if (this.rendition !== rendition || this.destroyed) return;
    rendition.flow(this.flow === "scrolled" ? "scrolled" : "paginated");
    this.configureFixedLayoutAxis();
  }

  private enhanceDocument(doc?: Document): void {
    if (!doc?.head || !doc.body) return;
    // EPUB XHTML is untrusted input. EPUB.js renders it in a sandbox, but
    // remove inline handlers and javascript: URLs as a second defensive line
    // before applying reader-specific behavior.
    doc.querySelectorAll("*").forEach((element) => {
      [...element.attributes].forEach((attribute) => {
        if (/^on/i.test(attribute.name) || ((attribute.name === "href" || attribute.name === "src" || attribute.name === "xlink:href") && /^\s*javascript:/i.test(attribute.value))) {
          element.removeAttribute(attribute.name);
        }
      });
    });
    this.paintDocumentBackground(doc);
    if (doc.body.dataset.archiveInteractionBound !== "1") {
      doc.body.dataset.archiveInteractionBound = "1";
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
          this.host?.onInteraction?.();
          void (dx < 0 ? this.next() : this.prev());
        }
      };
      let touchStartX = 0;
      let touchStartY = 0;
      let touchLastX = 0;
      let touchLastY = 0;
      let touchActive = false;
      const touchTarget = doc.defaultView || doc;
      touchTarget.addEventListener("touchstart", ((event: TouchEvent) => {
        if (event.touches.length !== 1) { touchActive = false; return; }
        touchStartX = touchLastX = event.touches[0].screenX;
        touchStartY = touchLastY = event.touches[0].screenY;
        touchActive = true;
      }) as EventListener, { capture: true, passive: true });
      touchTarget.addEventListener("touchmove", ((event: TouchEvent) => {
        if (!touchActive || event.touches.length !== 1) return;
        touchLastX = event.touches[0].screenX;
        touchLastY = event.touches[0].screenY;
        const dx = touchLastX - touchStartX;
        const dy = touchLastY - touchStartY;
        if (this.flow === "paginated" && Math.abs(dx) > 18 && Math.abs(dx) > Math.abs(dy) * 1.4 && event.cancelable) {
          event.preventDefault();
        }
      }) as EventListener, { capture: true, passive: false });
      touchTarget.addEventListener("touchend", ((event: TouchEvent) => {
        if (!touchActive) return;
        touchActive = false;
        const endX = event.changedTouches.length ? event.changedTouches[0].screenX : touchLastX;
        const endY = event.changedTouches.length ? event.changedTouches[0].screenY : touchLastY;
        trySwipeTurn(endX - touchStartX, endY - touchStartY);
      }) as EventListener, { capture: true, passive: true });
      touchTarget.addEventListener("touchcancel", () => { touchActive = false; }, { capture: true, passive: true });
      let pointerStartX = 0;
      let pointerStartY = 0;
      let pointerActive = false;
      doc.addEventListener("pointerdown", (event: PointerEvent) => {
        if (event.pointerType === "touch") return;
        pointerStartX = event.clientX;
        pointerStartY = event.clientY;
        pointerActive = true;
      }, { passive: true });
      doc.addEventListener("pointerup", (event: PointerEvent) => {
        if (event.pointerType === "touch" || !pointerActive) return;
        pointerActive = false;
        trySwipeTurn(event.clientX - pointerStartX, event.clientY - pointerStartY);
      }, { passive: true });
      doc.addEventListener("pointercancel", () => { pointerActive = false; }, { passive: true });
      // Pointer events cover real mouse/touch input. Keep a click listener as
      // well because some embedded-document implementations synthesize click
      // without exposing the pointerdown event to the parent document.
      doc.addEventListener("pointerdown", notifyInteraction, { passive: true });
      doc.addEventListener("click", (event: MouseEvent) => {
        notifyInteraction();
        const target = event.target instanceof Element ? event.target : null;
        // 弹窗式脚注拦截
        const link = target?.closest<HTMLAnchorElement>("a[href]");
        if (link) {
          const href = link.getAttribute("href") || "";
          const hashIdx = href.indexOf("#");
          const isFootnote = link.matches('a[role="doc-noteref"], a.noteref, a.duokan-footnote, a[epub\\:type~="noteref"]')
            || (!!link.closest("sup") && hashIdx >= 0)
            || /#(fn|note|footnote|n\d|ch\d+_n)/i.test(href);
          if (isFootnote && hashIdx >= 0) {
            const rawId = href.slice(hashIdx + 1);
            let noteId = rawId;
            try { noteId = decodeURIComponent(rawId); } catch {}
            const sameFile = hashIdx === 0 || href.startsWith("#");
            const noteEl = sameFile ? doc.getElementById(noteId) : null;
            const noteText = (noteEl?.textContent || "").replace(/\s+/g, " ").trim();
            if (noteEl && noteText) {
              event.preventDefault();
              event.stopPropagation();
              const label = (link.textContent || "").trim() || "注释";
              this.host?.onFootnote?.({ label, text: noteText });
              return;
            }
          }
          return;
        }
        // 忽略图片预览点击与文本选中
        if (target?.closest("img, svg, button, input, textarea, select")) return;
        const selected = doc.getSelection?.()?.toString().trim() || "";
        if (selected) return;
        if (Date.now() - lastSwipeAt < 320) return;
        this.host?.onCenterTap?.();
      });
      doc.addEventListener("keydown", (event: KeyboardEvent) => {
        notifyInteraction();
        if (["ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Escape"].includes(event.key)) {
          event.preventDefault();
          if (event.repeat && this.flow !== "scrolled") return;
          this.host?.onKey?.(event.key);
        }
      });
    }
    let style = doc.querySelector<HTMLStyleElement>("#archive-reader-overrides");
    if (!style) {
      style = doc.createElement("style");
      style.id = "archive-reader-overrides";
      doc.head.append(style);
    }
    const palette = this.theme === "original" ? undefined : PALETTES[this.theme];
    const touchCss = this.flow === "paginated" ? "html, body { touch-action: pan-y !important; }" : "";
    const fontCss = `${touchCss} body, p, div, span, li, td, th, blockquote { font-family: ${getFontCss(this.fontFamily)} !important; }`;
    const themeCss = palette ? `
      ${fontCss}
      html, body { background: ${palette.background} !important; color: ${palette.color} !important; }
      body :is(p, span, li, td, th, h1, h2, h3, h4, h5, h6):not([style*="color"]) { color: ${palette.color} !important; }
      a { color: ${palette.link} !important; }
    ` : fontCss;
    if (this.fixedLayout) {
      // EPUB.js owns sizing and scaling for pre-paginated content. Keep the
      // source page's viewport, SVG viewBox, and intrinsic image geometry
      // intact; only paint the outer background for the selected theme.
      style.textContent = themeCss;
      return;
    }
    // A small preflight is installed before classifying images. It prevents
    // the browser from painting the source EPUB's unconstrained image first.
    style.textContent = `
      ${themeCss}
      img, svg { display: block; max-width: 100% !important; height: auto; object-fit: contain; }
      figure { max-width: 100% !important; margin-inline: auto !important; }
      ${this.flow === "scrolled" ? "html, body { width: 100% !important; height: auto !important; min-height: 0 !important; overflow: visible !important; } img, svg { max-height: none !important; }" : ""}
    `;
    this.markIllustrations(doc);
    const illustrationCss = this.imageFit === "width" ? `
      img.archive-large-illustration, svg.archive-large-illustration { display: block !important; width: 100% !important; height: auto !important; max-width: 100% !important; max-height: none !important; margin: 1em auto !important; object-fit: contain !important; }
    ` : this.imageFit === "original" ? `
      img.archive-large-illustration, svg.archive-large-illustration { display: block !important; width: auto !important; height: auto !important; max-width: 100% !important; max-height: 80vh !important; margin: 1em auto !important; object-fit: contain !important; }
    ` : `
      img.archive-large-illustration, svg.archive-large-illustration { display: block !important; width: min(100%, 960px) !important; height: auto !important; max-width: 100% !important; max-height: 82vh !important; margin: 1em auto !important; object-fit: contain !important; }
      body.archive-image-page { margin: 0 !important; padding: 0 !important; overflow: hidden !important; }
      body.archive-image-page img.archive-large-illustration, body.archive-image-page svg.archive-large-illustration { position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; max-width: 100vw !important; max-height: 100vh !important; margin: 0 !important; object-fit: contain !important; }
    `;
    const flowCss = this.flow === "scrolled" ? `
      html, body { width: 100% !important; height: auto !important; min-height: 0 !important; overflow: visible !important; }
      body.archive-image-page { margin: 0 !important; padding: 0 !important; overflow: visible !important; }
      img, svg { max-height: none !important; }
      /* Match the image-page selector above. Without the body qualifier its
         fixed-position rule wins on specificity and collapses cover SVGs to
         the viewport height, leaving a long blank area in scroll mode. */
      body.archive-image-page img.archive-large-illustration,
      body.archive-image-page svg.archive-large-illustration { position: static !important; inset: auto !important; display: block !important; width: 100% !important; height: auto !important; max-width: 100% !important; max-height: none !important; margin: 1em auto !important; object-fit: contain !important; }
    ` : fontCss;
    style.textContent = `
      ${themeCss}
      p, li, blockquote { line-height: ${this.lineHeight} !important; }
      img, svg { max-width: 100% !important; object-fit: contain; }
      figure { max-width: 100% !important; margin-inline: auto !important; }
      ${illustrationCss}
      ${flowCss}
    `;
    // Let EPUB.js finish attaching the view before changing its iframe
    // height. Doing it synchronously during the content hook can race its
    // own MutationObserver while the frame is still being mounted.
  }

  private paintDocumentBackground(doc?: Document): void {
    if (!doc?.documentElement || !doc.body) return;
    const palette = this.theme === "original" ? undefined : PALETTES[this.theme];
    const background = palette?.background || "transparent";
    doc.documentElement.style.backgroundColor = background;
    doc.body.style.backgroundColor = background;
  }

  destroy(): void { this.destroyed = true; window.removeEventListener("resize", this.resizeHandler); this.bindScrolledBoundary(); this.rendition?.destroy?.(); this.book?.destroy?.(); this.host?.surface.replaceChildren(); this.rendition = undefined; this.book = undefined; this.host = undefined; }
}
