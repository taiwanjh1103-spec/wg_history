export async function renderLibrary(root: HTMLElement): Promise<void> {
  root.innerHTML = `<main style="display:grid;place-items:center;min-height:100dvh;padding:24px;background:var(--bg);color:var(--ink);">
    <section style="max-width:420px;width:100%;padding:32px 28px;background:var(--panel-solid);border:1px solid var(--line);border-radius:14px;text-align:center;">
      <h1 style="margin:0 0 10px;font-size:20px;font-family:var(--reader-font);color:var(--ink);">史料阅览</h1>
      <p style="margin:0 0 22px;font-size:14px;line-height:1.7;color:var(--muted);">请从书库首页选择文献打开阅读。</p>
      <a class="button primary" href="../index.html" target="_top">返回书库</a>
    </section>
  </main>`;
}
