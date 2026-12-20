/**
 * 异步加载开源中文字体（优先大陆友好镜像，不阻塞首屏渲染）。
 * 若网络受限或超时，自动静默保留系统本机宋体/楷体/黑体。
 */
const FONT_STYLESHEETS: Array<{ id: string; urls: string[] }> = [
  {
    id: "archive-font-noto",
    urls: [
      "https://fonts.loli.net/css2?family=Noto+Sans+SC:wght@400;500;700&family=Noto+Serif+SC:wght@400;600;700&display=swap",
      "https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;700&family=Noto+Serif+SC:wght@400;600;700&display=swap"
    ]
  },
  {
    id: "archive-font-wenkai",
    urls: [
      "https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/style.css"
    ]
  }
];

function injectWithFallback(id: string, urls: string[], index = 0): void {
  if (index >= urls.length || document.getElementById(id)) return;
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

let started = false;
export function loadFontsAsync(): void {
  if (started || typeof document === "undefined") return;
  started = true;
  // 延后到首屏渲染后静默加载，避免阻塞打开速度
  window.setTimeout(() => {
    for (const item of FONT_STYLESHEETS) {
      injectWithFallback(item.id, item.urls);
    }
  }, 50);
}
