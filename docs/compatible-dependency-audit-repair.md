# Compatible dependency audit repair

Scope: audit failures in [PR229 normal checks](https://github.com/Bittrees-Technology/chat/actions/runs/52966678347) and [nightly](https://github.com/Bittrees-Technology/chat/actions/runs/52966694349). This repair is independent of the sync diagnostics change. No runtime configuration, authority, dependency provider, audit threshold or Rust/toolchain pin changes.

## Exact advisory mapping

| Package | Main version → repair | Advisory IDs |
| --- | --- | --- |
| vite | 6.4.5 → 6.4.6 | GHSA-p4f5-76q4-ffq7 |
| ws | 8.23.0 → 8.23.4; 7.5.14 → 7.5.16 | GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr, GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525 |
| parse5 | 8.0.1 → 8.1.1 | GHSA-wp8c-jm64-5g84 |
| es-toolkit | 1.39.3 / 1.44.0 → 1.53.1 | GHSA-mc5p-3gj7-h877 |
| axios | 1.20.0 → 1.22.0; Push 0.34.0 → 0.36.0 | GHSA-6746-99mh-37fc (1.x); GHSA-26pv-57r2-4g6r (both lines) |
| semver | 7.7.2 → 7.8.6; 6.3.1 → 6.3.2 | GHSA-rfgr-cjwv-66j6 |

The patched versions are the minimum patched versions on the supported package lines reported by the registry/advisories. parse5 requires entities 9.0.0 instead of 8.0.0; Axios no longer retains the old proxy-from-env nodes. No unrelated package versions changed. Retained package integrities are identical; only isows/axios-retry peer references changed, plus new informational axios-retry deprecation metadata. Both isolated npm locks change only the ws record.

## Dependency paths before the repair

- `packages/transport` → `@pushprotocol/restapi@1.7.32` → `axios@0.34.0`
- `apps/web` → `@walletconnect/ethereum-provider@2.23.9` → `@reown/appkit@1.8.17-wc-circular-dependencies-fix.0` → `@reown/appkit-utils@1.8.17-wc-circular-dependencies-fix.0` → `@base-org/account@2.4.0` → `@coinbase/cdp-sdk@1.51.2` → `axios@1.20.0`
- `apps/web` → `@walletconnect/ethereum-provider@2.23.9` → `@reown/appkit@1.8.17-wc-circular-dependencies-fix.0` → `@walletconnect/universal-provider@2.23.2` → `es-toolkit@1.39.3`
- `apps/web` → `@walletconnect/ethereum-provider@2.23.9` → `@walletconnect/universal-provider@2.23.9` → `es-toolkit@1.44.0`
- `.` → `jsdom@29.1.1` → `parse5@8.0.1`
- `apps/web` → `@vitejs/plugin-react@4.7.0` → `@babel/core@7.29.7` → `semver@6.3.1`
- `apps/web` → `@walletconnect/ethereum-provider@2.23.9` → `@reown/appkit@1.8.17-wc-circular-dependencies-fix.0` → `semver@7.7.2`
- `apps/web` → `vite@6.4.5`
- `apps/web` → `@walletconnect/ethereum-provider@2.23.9` → `@walletconnect/sign-client@2.23.9` → `@walletconnect/core@2.23.9` → `@walletconnect/jsonrpc-ws-connection@1.0.16` → `ws@7.5.14`
- `api` → `viem@2.53.1` → `ws@8.23.0`

## Exposure and deployed-source boundary

Vite is a development/build dependency. Its critical advisory concerns a network-exposed development server; vite.config.ts currently has server.host=true. The production web route serves built static assets, so this advisory is not by itself proof of production remote code execution. No exploitation or live-network reachability test was performed.

parse5 comes through the jsdom test environment. semver appears in Babel build tooling and the WalletConnect/Reown chain. es-toolkit and Axios are included through wallet/Push dependencies; vulnerable helper/options reachability in the built browser is unverified. Do not equate an affected package with an observed exploit. Browser-native WebSocket is separate from the npm ws implementation. ws is also in the Node viem dependency graph and both isolated worker/gate locks, so the repair covers runtime packages as well as browser/build graphs; protocol reachability depends on actual callers/configuration.

The recorded deployed source 33ef6c0807423fcf214c01f6e3dd670dbf373829 has Vite 6.4.5, parse5 8.0.1, es-toolkit 1.39.3/1.44.0, Axios 0.34.0/1.20.0, semver 6.3.1/7.7.2 and older ws 8.21.0/7.5.11. Main 9723a8618636bee0fc6c2dd48f0173eeec087639 already has ws 8.23.0/7.5.14, still affected by the new findings. These are source/deployment-provenance comparisons, not claims about which vulnerable function is reached by real users. No deployed package or Acer runtime is changed by this PR.

## Validation boundary

Regeneration used pnpm 10.32.1 lockfile-only with scripts disabled and npm lockfile-only with scripts/audit disabled during generation. Separate pnpm full-graph audit and both npm production audits report zero findings. Existing installed dependencies were not updated and cannot qualify the repaired build locally. Required normal/nightly hosted checks must pass against the exact candidate before promotion; Node 24.22.1 and XMTP Rust 1.98.1 workflow pins remain unchanged. No audit waiver or bypass is introduced.
