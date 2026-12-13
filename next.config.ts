import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Builds a small self-contained server for the Docker image.
  output: "standalone",
  // Hides the Next.js "N" button during npm run dev. Build errors still show on screen.
  devIndicators: false,
  // Native/Node-only packages stay out of the bundle.
  serverExternalPackages: ["better-sqlite3", "juice", "html-to-text", "@aws-sdk/client-sesv2"],
  experimental: {
    // The sign-in check reads each request first and would cut off anything over its 10 MB default.
    proxyClientMaxBodySize: "30mb",
  },
};

export default nextConfig;
