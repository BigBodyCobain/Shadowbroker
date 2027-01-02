# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue, pull request or discussion.

1. Open the [Security tab](https://github.com/BigBodyCobain/Shadowbroker/security) of this repository.
2. Click **Report a vulnerability**.
3. Say what is affected, which version or commit you used, and how to reproduce it. A small proof of concept helps.

Only you and the maintainers can see the report. Please do not include other people's data, and take real keys and passwords out of logs and screenshots.

We will reply in the report, work on a fix there with you, and credit you when it is published, unless you would rather stay anonymous. Please give us time to release the fix before sharing details.

## Supported versions

Fixes go into the `main` branch and the [latest release](https://github.com/BigBodyCobain/Shadowbroker/releases/latest). Older releases do not get separate fixes, so please check that the problem still happens on one of those two.

## What to report

- The app: backend, frontend, desktop app, mesh and messaging code, Docker images and Helm chart
- The installer, the updater and the release files
- The public map at shadowbroker.dev

Test only on your own installation. Do not attack the public website, other people's installations, the mesh network, or the services the app gets its data from.

Wrong or missing map data is not a security problem. Please open a [normal issue](https://github.com/BigBodyCobain/Shadowbroker/issues) for that.
