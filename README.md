# 史料阅览

简洁典雅的纯前端电子书与历史文献阅读器，支持 **EPUB、PDF、TXT** 等格式，适合部署于 GitHub Pages。

## 特点
- 宣纸、竹纸、毛边、素灰、赭石、暮色、玄墨七套古典护眼配色
- 预设思源宋体、霞鹜文楷、思源黑体及系统默认字体
- 支持目录导航、翻页/滚动切换、字号与行距调节、本地进度记忆
- 支持通过 URL 参数直接嵌入页面：`?url=<HTTPS文件地址>&name=<书名>&embed=1`

## 构建与部署
```bash
npm ci
npm run typecheck
npm run build
```
构建产物位于 `dist/`，可直接发布至 GitHub Pages 或其他静态托管服务。
