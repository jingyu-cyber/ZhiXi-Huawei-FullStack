import type { Metadata } from "next";
import { ThemeProvider } from "@/components/ThemeProvider";
import SessionGuard from "@/components/SessionGuard";
import BuddyProvider from "@/components/BuddyProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "知析 ZhiXi — 个人视频知识导航系统",
  description: "基于 B 站收藏视频自动构建知识树、规划学习路径、追溯视频片段证据 — AI 驱动的个人视频知识引擎",
  icons: { icon: "/logo-mark.png" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("bilimind-theme");if(t==="dark"||t==="light"){document.documentElement.setAttribute("data-theme",t);}}catch(e){}})();`,
          }}
        />
      </head>
      <body className="antialiased" suppressHydrationWarning>
        <ThemeProvider>
          <BuddyProvider>
            <SessionGuard>
              {children}
            </SessionGuard>
          </BuddyProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
