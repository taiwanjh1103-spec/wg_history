import { ensureFontLoaded } from "./core/fonts";
import { applyPreferences, loadPreferences, type ReaderPreferences } from "./core/preferences";
import { navigate, readerPath, startRouter, type AppRoute } from "./core/router";
import { recordFromUrl } from "./core/source";
import { getBook, hasBookContent, saveBook } from "./core/storage";
import { toast } from "./ui/common";
import { renderLibrary } from "./views/library";
import { ReaderView } from "./views/reader";
import { renderSettings } from "./views/settings";

export class ArchiveApp {
  private preferences: ReaderPreferences = loadPreferences();
  private reader?: ReaderView;
  private renderToken = 0;

  constructor(private root: HTMLElement) {}

  start(): void {
    applyPreferences(this.preferences);
    if (this.preferences.fontFamily !== "system") {
      ensureFontLoaded(this.preferences.fontFamily);
    }
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      void navigator.serviceWorker.getRegistrations().then((regs) => {
        for (const reg of regs) void reg.unregister();
      }).catch(() => undefined);
      if ("caches" in window) {
        void caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("archive-reader-shell-")).map((k) => caches.delete(k)))).catch(() => undefined);
      }
    }
    const legacy = new URLSearchParams(location.search);
    if (!location.hash && legacy.get("url")) {
      const query = new URLSearchParams({ url: legacy.get("url")! });
      if (legacy.get("name")) query.set("name", legacy.get("name")!);
      navigate("/open", query, true);
    }
    startRouter((route) => void this.render(route));
  }

  private async render(route: AppRoute): Promise<void> {
    const token = ++this.renderToken;
    if (route.name !== "reader") this.destroyReader();
    if (route.name === "library") { await renderLibrary(this.root); return; }
    if (route.name === "settings") {
      renderSettings(this.root, this.preferences, () => applyPreferences(this.preferences));
      return;
    }
    if (route.name === "open") {
      this.root.innerHTML = '<div class="route-loading"><div class="loading-orbit"></div><p>正在准备远程文件…</p></div>';
      const url = route.query.get("url");
      if (!url) { await renderLibrary(this.root); return; }
      try {
        const record = recordFromUrl(url, route.query.get("name") || undefined);
        await saveBook(record);
        if (token === this.renderToken) navigate(readerPath(record.id), undefined, true);
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), true);
        await renderLibrary(this.root);
      }
      return;
    }
    if (route.name === "reader") {
      this.destroyReader();
      this.root.innerHTML = '<div class="route-loading"><div class="loading-orbit"></div><p>正在打开文献…</p></div>';
      const book = await getBook(route.bookId);
      if (token !== this.renderToken) return;
      if (!book) {
        await renderLibrary(this.root);
        return;
      }
      if (!hasBookContent(book)) {
        await renderLibrary(this.root);
        return;
      }
      this.reader = new ReaderView(this.root, book, this.preferences, route.locator);
      await this.reader.mount();
      return;
    }
    await renderLibrary(this.root);
  }

  private destroyReader(): void {
    this.reader?.destroy();
    this.reader = undefined;
  }
}
