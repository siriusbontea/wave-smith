import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // better-sqlite3 is a native addon — must stay external to the server bundle.
  serverExternalPackages: ["better-sqlite3"],
  // The engine (a Python environment and ~10 GB of models) and the library
  // live inside the project folder but are never part of the app. Keep the
  // build from walking into them: with the engine installed, a directory read
  // the bundler could not resolve made it scan engine/.venv and stop on a link
  // that points outside the project. The directory reads themselves carry
  // `turbopackIgnore` comments; this keeps file tracing out as well.
  outputFileTracingExcludes: {
    "*": ["engine/**", "data/**", ".runtime/**", "build/**"],
  },
};

export default nextConfig;
