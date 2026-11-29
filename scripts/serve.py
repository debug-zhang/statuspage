# -*- coding: utf-8 -*-
"""本地预览：python3 scripts/serve.py [--port 8000]

服务的目录是 site/（由 scripts/build_site.py 生成）。
"""

import argparse
import functools
import http.server
import os
import sys


def main(argv=None):
    parser = argparse.ArgumentParser(description="StatusPage 本地预览")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--root", default=".")
    args = parser.parse_args(argv)

    site = os.path.join(os.path.abspath(args.root), "site")
    if not os.path.exists(os.path.join(site, "index.html")):
        print("site/ 不存在，先运行 python3 scripts/build_site.py", file=sys.stderr)
        return 1

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=site)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    print("StatusPage 预览：http://127.0.0.1:%d/" % args.port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())