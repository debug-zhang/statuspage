# -*- coding: utf-8 -*-
"""把 web/（前端）与 data/（采集产物）合成 site/，本地预览入口。

历史上 site/ 由 GitHub Actions 部署到 Pages；2026-12-10 下线后 Pages 已删除，
这里只剩本地构建用途。
"""

import argparse
import json
import os
import shutil
import sys


def build(root):
    root = os.path.abspath(root)
    web = os.path.join(root, "web")
    data = os.path.join(root, "data")
    site = os.path.join(root, "site")

    index_html = os.path.join(web, "index.html")
    if not os.path.exists(index_html):
        print("缺少 web/index.html", file=sys.stderr)
        return 1

    shutil.rmtree(site, ignore_errors=True)
    shutil.copytree(web, site)

    # 前端开发期的 mock 数据不能带进发布产物
    shutil.rmtree(os.path.join(site, "data"), ignore_errors=True)
    shutil.rmtree(os.path.join(site, "feeds"), ignore_errors=True)

    if os.path.isdir(data):
        shutil.copytree(data, os.path.join(site, "data"))
        # 契约要求订阅文件在站点根 feeds/ 下；data/feeds 是采集产物，复制后提升一层
        source_feeds = os.path.join(data, "feeds")
        if os.path.isdir(source_feeds):
            shutil.copytree(source_feeds, os.path.join(site, "feeds"))
            shutil.rmtree(os.path.join(site, "data", "feeds"), ignore_errors=True)
    else:
        print("警告：缺少 data/，先运行 python3 -m collector --root %s" % root, file=sys.stderr)

    open(os.path.join(site, ".nojekyll"), "w").close()

    manifest = os.path.join(site, "data", "index.json")
    if os.path.exists(manifest):
        with open(manifest, "r", encoding="utf-8") as handle:
            index = json.load(handle)
        print(
            "site/ 构建完成：revision=%s，%d 家平台"
            % (index.get("revision", "?"), index.get("summary", {}).get("total", 0))
        )
    else:
        print("site/ 已生成，但缺少 data/index.json", file=sys.stderr)
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="构建可发布的静态站点")
    parser.add_argument("--root", default=".", help="仓库根目录")
    args = parser.parse_args(argv)
    return build(args.root)


if __name__ == "__main__":
    sys.exit(main())