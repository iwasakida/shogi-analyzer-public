/** @type {import('next').NextConfig} */
const nextConfig = {
  // 開発サーバーの生成物を本番ビルドで上書きしない。
  distDir: process.env.NODE_ENV === "production" ? (process.env.SHOGI_BUILD_DIR || ".next") : ".next-dev",
};

export default nextConfig;
