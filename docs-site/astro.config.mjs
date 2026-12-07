// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";

// Set DOCS_SITE_URL in Cloudflare Pages (or your shell) to the custom domain once it is attached.
const siteUrl = process.env.DOCS_SITE_URL ?? "https://laplace.example.com";

export default defineConfig({
  site: siteUrl,
  integrations: [
    starlight({
      title: "Laplace Docs",
      description:
        "Documentation for Laplace, a code editor built around LLM agents for engineers who still care about the code.",
      logo: {
        src: "./src/assets/brand/laplace-wordmark.png",
        alt: "laplace.",
        replacesTitle: true,
      },
      favicon: "/favicon.png",
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/iamwendellbalagot/laplace",
        },
      ],
      editLink: {
        baseUrl:
          "https://github.com/iamwendellbalagot/laplace/edit/main/docs-site/",
      },
      customCss: [
        "@fontsource/jetbrains-mono/400.css",
        "@fontsource/jetbrains-mono/500.css",
        "@fontsource/jetbrains-mono/600.css",
        "@fontsource/jetbrains-mono/700.css",
        "./src/styles/laplace.css",
      ],
      sidebar: [
        {
          label: "01 // Getting Started",
          items: [
            { label: "Installation", slug: "getting-started/installation" },
            { label: "First Launch", slug: "getting-started/first-launch" },
            { label: "The Core Loop", slug: "getting-started/core-loop" },
          ],
        },
        {
          label: "02 // Workbench",
          items: [
            { label: "Workspace Editor", slug: "workbench/workspace-editor" },
            { label: "Finder & X-Ray", slug: "workbench/finder-and-xray" },
            {
              label: "Keyboard & Leader",
              slug: "workbench/keyboard-and-leader",
            },
          ],
        },
        {
          label: "03 // Rook Agent",
          items: [
            { label: "Ask & Build", slug: "rook-agent/ask-and-build" },
            {
              label: "Commands & Queue",
              slug: "rook-agent/commands-and-queue",
            },
            {
              label: "Verification & Auto-fix",
              slug: "rook-agent/verification-and-autofix",
            },
            {
              label: "Subagents & Memory",
              slug: "rook-agent/subagents-and-memory",
            },
          ],
        },
        {
          label: "04 // Screens",
          items: [
            { label: "Delta", slug: "screens/delta" },
            { label: "System", slug: "screens/system" },
            { label: "Arsenal", slug: "screens/arsenal" },
            { label: "Defense", slug: "screens/defense" },
            { label: "Integrity", slug: "screens/integrity" },
          ],
        },
        {
          label: "05 // Reference",
          items: [
            { label: "Shortcuts", slug: "reference/shortcuts" },
            {
              label: "Configuration & Data",
              slug: "reference/configuration-and-data",
            },
            { label: "Benchmarks", slug: "reference/benchmarks" },
            { label: "Release Status", slug: "reference/release-status" },
            { label: "Troubleshooting", slug: "reference/troubleshooting" },
          ],
        },
      ],
    }),
  ],
});
