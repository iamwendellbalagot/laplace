---
title: Release Status
description: What the current Laplace beta supports, what is not signed or verified yet, and where the known limitations are listed.
---

<p class="hud-kicker">DOC-05.4 // REFERENCE // RELEASE</p>

Laplace is a **beta**. This page summarizes what is supported today. The source of truth is the repository's [`docs/release-qualification.md`](https://github.com/iamwendellbalagot/laplace/blob/main/docs/release-qualification.md), which is updated with each release.

## Platform

| Platform                                               | Status                |
| ------------------------------------------------------ | --------------------- |
| macOS on Apple Silicon (`aarch64`), macOS 14 and later | Supported beta target |
| macOS on Intel (`x86_64`)                              | Not supported         |
| Windows and Linux                                      | Not supported         |

## Distribution

- Builds are **unsigned and not notarized**. macOS blocks them until you clear the quarantine flag. See [Installation](/getting-started/installation/).
- The app does not check for updates. Download new releases manually.
- Laplace sends no telemetry. Network traffic comes only from provider requests you start and commands you run.

## Verified and not yet verified

Checks run in the repository, such as type checks, the test suites, and the macOS bundle build, are recorded per change in `status.md`. Some things need a real machine or real accounts, and they are not yet verified:

- A clean install on a Mac with no Node, npm, or Rook already present.
- Live provider sign-ins and streamed Ask sessions across providers.
- Accessibility review, including screen readers, IME input, and contrast.
- Large-repository and long-session performance.

## Known limitations

- Laplace is not signed or notarized, so Gatekeeper warnings are expected.
- Some MCP behavior is limited. See [Arsenal](/screens/arsenal/) for what is available.
- The Linux sandbox has not been tested live. On macOS, the Seatbelt sandbox is used.

If something here is out of date, the release-qualification document is the one to trust, and an issue is welcome.
