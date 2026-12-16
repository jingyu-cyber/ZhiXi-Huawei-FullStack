import type { NextConfig } from "next";

const isLowMemBuild = process.env.NEXT_LOW_MEM === "1";

const nextConfig: NextConfig = {
  // 生产构建开启严格 TypeScript 类型检查
  typescript: {
    ignoreBuildErrors: false,
  },
  ...(isLowMemBuild
    ? {
        // 低内存云主机（1.6 GB RAM）安全构建模式：限制单 CPU 并发，避免开启实验性内存裁剪影响 build-manifest 生成
        experimental: {
          cpus: 1,
        },
      }
    : {}),
  // 允许来自 127.0.0.1 的开发请求（跨来源请求修复）
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  // 允许加载外部图片
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.hdslb.com",
      },
      {
        protocol: "https",
        hostname: "**.bilivideo.com",
      },
      {
        protocol: "http",
        hostname: "localhost",
      },
    ],
  },
};

export default nextConfig;
