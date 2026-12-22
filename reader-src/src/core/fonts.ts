import type { ReaderFont } from "../types";

/**
 * 按需异步加载开源中文字体（优先大陆友好镜像，不阻塞首屏渲染）。
 * 默认系统宋体不发起任何外部请求；仅当用户主动选择在线字体时加载。
 * 若网络受限或全部镜像加载失败，自动静默移除 <link> 并退回系统字体。
 */
const FONT_STYLESHEETS: Record<Exclude<ReaderFont, "system">, { id: string; urls: string[] }> = {
  serif: {
    id: "archive-font-noto-serif",
    urls: [
      "https://fonts.loli.net/css2?family=Noto+Serif+SC:wght@400;600;700&display=swap",
      "https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;600;700&display=swap"
    ]
  },
  sans: {
    id: "archive-font-noto-sans",
    urls: [
      "https://fonts.loli.net/css2?family=Noto+Sans+SC:wght@400;500;700&display=swap",
      "https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;700&display=swap"
    ]
  },
  kai: {
    id: "archive-font-wenkai",
    urls: [
      "https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/style.css"
    ]
  }
};

const loadedOrLoading = new Set<string>();

function injectWithFallback(id: string, urls: string[], index = 0): void {
  if (index >= urls.length || document.getElementById(id)) {
    return;
  }
  const link = document.createElement("link");
  link.id = id;
  link.rel = "stylesheet";
  link.href = urls[index];
  link.media = "print";
  link.onload = () => {
    link.media = "all";
  };
  link.onerror = () => {
    link.remove();
    injectWithFallback(id, urls, index + 1);
  };
  document.head.appendChild(link);
}

export function ensureFontLoaded(font: ReaderFont): void {
  if (font === "system" || typeof document === "undefined") return;
  const spec = FONT_STYLESHEETS[font];
  if (!spec || loadedOrLoading.has(spec.id)) return;
  loadedOrLoading.add(spec.id);
  injectWithFallback(spec.id, spec.urls);
}
