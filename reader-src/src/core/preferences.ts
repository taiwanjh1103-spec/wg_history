import type { ImageFit, ReaderDirection, ReaderFlow, ReaderFont, ReaderSpread, ReaderTheme } from "../types";

export interface ReaderPreferences {
  theme: ReaderTheme;
  fontFamily: ReaderFont;
  fontSize: number;
  spread: ReaderSpread;
  flow: ReaderFlow;
  lineHeight: number;
  imageFit: ImageFit;
  scrollZoom: number;
  direction: ReaderDirection;
}

export const THEME_OPTIONS: Array<{ id: ReaderTheme; label: string; hint: string }> = [
  { id: "paper", label: "宣纸", hint: "温润米白" },
  { id: "eye", label: "竹纸", hint: "淡青护眼" },
  { id: "sepia", label: "毛边", hint: "旧书暖黄" },
  { id: "original", label: "素灰", hint: "铅印冷灰" },
  { id: "ochre", label: "赭石", hint: "淡茶暖褐" },
  { id: "night", label: "暮色", hint: "柔和深炭" },
  { id: "oled", label: "玄墨", hint: "极深墨黑" }
];

export const FONT_OPTIONS: Array<{ id: ReaderFont; label: string; css: string }> = [
  { id: "system", label: "系统宋体", css: '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", "PMingLiU", Georgia, serif' },
  { id: "serif", label: "思源宋体", css: '"Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif' },
  { id: "kai", label: "霞鹜文楷", css: '"LXGW WenKai", "Kaiti SC", "STKaiti", "KaiTi", "Songti SC", serif' },
  { id: "sans", label: "思源黑体", css: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", sans-serif' }
];

export function getFontCss(font: ReaderFont): string {
  return FONT_OPTIONS.find((item) => item.id === font)?.css || FONT_OPTIONS[0].css;
}

const validThemes = new Set<ReaderTheme>(THEME_OPTIONS.map((item) => item.id));
const validFonts = new Set<ReaderFont>(FONT_OPTIONS.map((item) => item.id));

export function loadPreferences(): ReaderPreferences {
  const rawTheme = localStorage.getItem("archive-theme") as ReaderTheme | null;
  const rawFont = localStorage.getItem("archive-font-family") as ReaderFont | null;
  const storedFontSize = Number(localStorage.getItem("archive-font-size") || 110);
  const storedSpread = localStorage.getItem("archive-spread");
  const storedFlow = localStorage.getItem("archive-flow");
  const storedLineHeight = Number(localStorage.getItem("archive-line-height") || 1.8);
  const storedImageFit = localStorage.getItem("archive-image-fit");
  const storedScrollZoom = Number(localStorage.getItem("archive-scroll-zoom") || 90);
  const storedDirection = localStorage.getItem("archive-direction");
  return {
    theme: rawTheme && validThemes.has(rawTheme) ? rawTheme : "paper",
    fontFamily: rawFont && validFonts.has(rawFont) ? rawFont : "system",
    fontSize: Number.isFinite(storedFontSize) ? Math.max(50, Math.min(200, storedFontSize)) : 110,
    spread: storedSpread === "single" ? "single" : "double",
    flow: storedFlow === "paginated" ? "paginated" : "scrolled",
    lineHeight: Number.isFinite(storedLineHeight) ? Math.max(1.35, Math.min(2.4, storedLineHeight)) : 1.8,
    imageFit: storedImageFit === "width" || storedImageFit === "original" ? storedImageFit : "contain",
    scrollZoom: Number.isFinite(storedScrollZoom) ? Math.max(30, Math.min(100, storedScrollZoom)) : 90,
    direction: storedDirection === "reverse" ? "reverse" : "forward"
  };
}

export function savePreferences(preferences: ReaderPreferences): void {
  localStorage.setItem("archive-theme", preferences.theme);
  localStorage.setItem("archive-font-family", preferences.fontFamily);
  localStorage.setItem("archive-font-size", String(preferences.fontSize));
  localStorage.setItem("archive-spread", preferences.spread);
  localStorage.setItem("archive-flow", preferences.flow);
  localStorage.setItem("archive-line-height", String(preferences.lineHeight));
  localStorage.setItem("archive-image-fit", preferences.imageFit);
  localStorage.setItem("archive-scroll-zoom", String(preferences.scrollZoom));
  localStorage.setItem("archive-direction", preferences.direction);
  applyPreferences(preferences);
}

export function applyPreferences(preferences: ReaderPreferences): void {
  document.body.dataset.theme = preferences.theme;
  document.body.dataset.font = preferences.fontFamily;
  document.documentElement.style.setProperty("--reader-font", getFontCss(preferences.fontFamily));
}
