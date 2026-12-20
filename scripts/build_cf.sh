#!/usr/bin/env bash
set -euo pipefail

# 构建内置阅读器
cd reader-src
npm ci
npm run build
cd ..

# 组装静态站点目录 _site
rm -rf _site
mkdir -p _site/reader
cp index.html book.html about.html read.html _site/
cp -r css js data _site/
if [ -d books ]; then
  cp -r books _site/
fi
cp -r reader-src/dist/* _site/reader/
touch _site/.nojekyll
