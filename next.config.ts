import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      ...["teacher", "student"].map((role) => ({
        source: `/${role}/classes/:classId/assignments/:path*`,
        destination: `/${role}/classes/:classId/activity/:path*`,
        permanent: true,
      })),
      {
        source: "/assignment/:assignmentId",
        destination: "/activity/:assignmentId",
        permanent: true,
      },
      {
        source: "/teacher/classes/:classId/activity/:assignmentId/submissions",
        destination: "/teacher/classes/:classId/activity/:assignmentId?tab=submissions",
        permanent: true,
      },
    ];
  },
  output: "standalone",
  allowedDevOrigins: ["http://localhost:3000", "http://127.0.0.1:3000"],
  serverExternalPackages: ["pdf-parse", "@napi-rs/canvas"],
};

export default nextConfig;
