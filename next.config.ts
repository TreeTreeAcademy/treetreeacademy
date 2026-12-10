import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Static-friendly; content lives in content/ as JSON
  output: undefined,
  // 口语助教: encrypted lesson files are read at runtime by these routes; make sure they ship with the functions.
  outputFileTracingIncludes: {
    "/yingyu": ["./private/yingyu/**/*"],
    "/yingyu/[lesson]": ["./private/yingyu/**/*"],
    "/api/yingyu/a/[lesson]/[token]": ["./private/yingyu/**/*"],
    "/api/reader-import/yingyu-check": ["./private/yingyu/**/*"],
    "/api/yingyu/practice": ["./private/yingyu/**/*"],
    // 汉字认读: encrypted book data + audio/picture packs
    "/api/hanzi/data": ["./private/hanzi/**/*"],
    "/api/hanzi/state": ["./private/hanzi/**/*"],
    "/api/hanzi/a/[i]": ["./private/hanzi/**/*"],
    "/api/reader-import/hanzi-plan": ["./private/hanzi/**/*"],
    "/api/reader-import/hanzi-check": ["./private/hanzi/**/*"],
  },
  // 树儿学院学习中心: static app in public/reader (login-protected by middleware.ts)
  async redirects() {
    return [{ source: "/reader", destination: "/reader/index.html", permanent: false }];
  },
};

export default nextConfig;
