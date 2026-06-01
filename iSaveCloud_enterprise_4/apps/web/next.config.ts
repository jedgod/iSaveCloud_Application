import path from "node:path";

const nextConfig = {
  outputFileTracingRoot: path.join(__dirname, "../../"),
  eslint: {
    ignoreDuringBuilds: true
  }
};

export default nextConfig;
