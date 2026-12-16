"use client";

import Image from "next/image";
import { useTheme } from "@/components/ThemeProvider";

/** 带字完整版 Logo：暗色主题自动切换为浅色字标版本，避免深色字在黑底上突兀 */
export default function BrandLogoFull({ width = 168 }: { width?: number }) {
  const { theme } = useTheme();
  return (
    <Image
      src={theme === "dark" ? "/logo-zhixi-dark.png" : "/logo-zhixi.png"}
      alt="知析 ZhiXi"
      width={width}
      height={Math.round((width * 472) / 492)}
      priority
      style={{ height: "auto" }}
    />
  );
}
