import type { Metadata } from "next";
import "@fontsource-variable/noto-serif-sc";
import "@fontsource-variable/noto-serif-jp";
import "@fontsource/ma-shan-zheng";
import "@fontsource-variable/cormorant-garamond";
import "./globals.css";

export const metadata: Metadata = {
  title: "日常入画 · 照片艺术工作室",
  description:
    "从一张生活照出发，寻找相似的馆藏名画，制作属于你的绘画与诗歌海报。",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
