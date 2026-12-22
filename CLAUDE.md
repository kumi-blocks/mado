# Commands

- Build and unit tests: `make build`, `make test`. One Go test: `go test ./internal/console/command -run TestName`.
- Lint: `make lint` (gofmt, vet, golangci-lint with the `integration` tag, squawk on `migrations/mado`, contract check).
- SPA: `make web-check` runs what CI runs. In `web/`: `bun run test`, `bun run lint`, `bun run typecheck`, `bun run format`, `bun run dev` (port 7002, proxies to `MADO_BACKEND`, default `http://localhost:8160`).
- Integration (Docker): `make test-integration`. Browser e2e: `make web` first, then `make e2e`, which builds Kagi from `KAGI_DIR` (default `../kagi`).
- Run locally: `make web && make run` (`KUMI_ENV=local`, needs `KUMI_DEV_HOST`).

# Conventions

- `/bff/*` is code-first with huma. After changing a `/bff` operation, run `make openapi` to rewrite `api/openapi/mado.v1.yaml`, then `cd web && bun run api` to regenerate `web/src/api/schema`. Commit both. CI fails on any diff.
- `contracts/*.v1.yaml` are copies of the products' OpenAPI documents. Refresh them with `make contracts` (reads `PRODUCTS_DIR`, default `..`). Do not hand-edit them. The proxy forwards only the operations they declare for the kind of caller of the session (ADR 42), and a contract whose scopes do not say who calls them stops the startup.
- UI text goes in `web/src/locales/<lang>/*.json`, never inline. English is the default.
- Problem responses are translated by their `code` on the SPA. New BFF errors are `MADO-*` in `internal/console/domain/errors.go`.
- Lint and format the SPA with oxlint and oxfmt, not ESLint or Prettier. Components come from the shadcn CLI (`web/components.json`), on Base UI. For UI work follow the shadcn skills in `web/.agents/skills` (`shadcn`, `migrate-radix-to-base`): pick the shadcn component that fits before writing markup.

# Gotchas

- `make e2e` embeds the SPA from `internal/platform/webui/dist`. A stale or empty `dist` gives a blank console in the browser test.
- `make test-integration` skips `TestTheConsoleInABrowser`. Only `make e2e` runs it.
- `typecheck` uses TypeScript 7, but `bun run api` (openapi-typescript) needs the TypeScript 6 install that stays in `package.json`. Do not remove it.
- `config/local.env` binds `:8160`, the same port as Kiroku's local profile. Do not run both locally without changing both `HTTP_ADDR` and `ADMIN_ADDR` (`:8161` in both).
- Sign-in fails until the tenant's console app (`<tid>.console`) trusts `<MADO_PUBLIC_ORIGIN>/bff/jwks` (`private_key_jwt`).
- `go.mod` requires the libs by published version, with no `replace`. Bump them with tools `scripts/release/libs-bump.sh <version>`; try an unreleased libs change from a `go.work` outside the repos. CI uses `GOWORK=off`.

# Boundaries

- Mado keeps sessions only. No business data, no ledger cache, no screen preferences (those stay in `localStorage`).
- The browser never holds a token. Tokens, refresh tokens and DPoP keys stay in the BFF, encrypted with `kumi-keys`.
- No impersonation, and no path for a Kumi operator to customer data. The area comes from the session's `tid`.
- Mado changes no other service. A missing product feature is fixed in that product's `/v1`, not worked around in the BFF.
