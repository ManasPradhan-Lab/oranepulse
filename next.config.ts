import type { NextConfig } from "next";

// "standalone" builds a small self-contained server for the Docker image (Mac now, Oracle Cloud later).
const nextConfig: NextConfig = { output: "standalone" };

export default nextConfig;
