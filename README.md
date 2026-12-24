# Mado

Binário do Mado (窓, janela), o console web da Kumi. É por ele que o admin do cliente gerencia equipe, apps, login, ledger, políticas do Mamori, eventos e auditoria, e que o operador da Kumi gerencia tenants e planos. O desenho está no ADR 24, e o login no ADR 30 e no ADR 34.

## Objetivo

- Servir a SPA (React, em `web/`) e o BFF em Go no mesmo processo e na mesma imagem.
- Fazer o login com o Kagi pela `/v1` e guardar refresh token e chave DPoP cifrados no Postgres. O navegador só tem o cookie `__Host-mado`.
- Repassar para cada produto só as operações que o OpenAPI dele declara, em `/api/<serviço>/*`, com um token por produto.
- Mostrar o menu pelo que o tenant contratou, pelo que está instalado e pelos escopos da sessão (ADR 32).
- Dar ao admin do cliente a tela das extensões, onde ele liga e desliga o Kiroku e o Nagare. Com o Nagare desligado, as páginas dele somem do menu. A trilha continua no menu com o Kiroku desligado (ADR 41).
- Dar ao cliente do Mamori as políticas: escrever as regras e os limites, simular o rascunho nas transações que já passaram, publicar, voltar a uma versão, escolher a política e o modo de cada contexto, acompanhar as decisões e aprovar ou recusar as que ficaram em revisão (ADR 43). Só os apps pedem, confirmam e liberam decisões.
- Dar ao operador o rascunho, o registro, o cancelamento e o pacote da licença de cada instalação, e ao cliente BYOC a licença dele. No console da própria instalação, a licença vem do Kura (ADR 39).
- Pedir o segundo fator de novo quando a API do produto pedir, e devolver o formulário preenchido para a pessoa confirmar (ADR 40). O rascunho fica na aba do navegador por até 15 minutos, sem segredos.

O Mado não guarda dado de negócio, não personifica ninguém e não muda nenhum serviço: é mais um cliente da `/v1`. O operador da Kumi nunca vê dado de cliente. A área (plataforma ou cliente) vem do `tid` da sessão.

| `RUN_MODE` | O que roda |
|---|---|
| `api` | `/bff/*`, `/api/<serviço>/*` e a SPA |
| `worker` | a limpeza das sessões vencidas, a cada `MADO_SWEEP_EVERY` |
| `all` (padrão) | os dois no mesmo processo |

## Rotas

- `/bff/*` é a API própria do console: login (`/bff/sign-in/*` e o retorno do SSO em `/bff/sso/callback`), sessão (`/bff/me`, `/bff/logout`), quem pode chamar o quê, lido dos contratos (`/bff/catalog`) e a JWKS do cliente (`GET /bff/jwks`). O contrato é code-first com huma: `api/openapi/mado.v1.yaml` é gerado do código.
- `/api/<serviço>/*` é o proxy para `kagi`, `kanri`, `kura`, `mamori`, `nagare` e `kiroku`. Ele só encaminha as operações das cópias em `contracts/` que aceitam o tipo de chamador da sessão (ADR 42): `person` na área do cliente, `person` e `operator` na área da plataforma. As outras respondem `404` `MADO-0004`, como uma operação que não existe.
- Toda chamada que não é `GET` leva o header `X-Mado-CSRF`, lido de `/bff/me`. Os erros próprios são `MADO-*` (`internal/console/domain/errors.go`).

O BFF se autentica no app de console de cada tenant (`<tid>.console`) por `private_key_jwt`. O app do tenant precisa confiar em `<MADO_PUBLIC_ORIGIN>/bff/jwks`.

## Rodar

O perfil `local` (`config/local.env`) usa a infra do ambiente de dev e precisa de `KUMI_DEV_HOST`. Ele sobe em `:8160`.

```sh
make web                # builda a SPA e a copia para internal/platform/webui/dist
make run                # build, migrate up e o processo, com KUMI_ENV=local
```

Para mexer na SPA com recarga, deixe o `make run` de pé e rode o Vite em outro terminal. Ele sobe em `:7002` e repassa `/bff` e `/api` para `MADO_BACKEND` (padrão `http://localhost:8160`):

```sh
cd web && bun run dev
```

Sem backend, `make web-mock` sobe a SPA com dados falsos na mesma porta. `?persona=` escolhe quem entrou: `tenant` (admin de um cliente do SaaS), `operator`, `byoc` (cliente com instalação própria, no console da Kumi) ou `installation` (o console dentro da instalação dele). `?extensions=kiroku` deixa ligadas só as extensões listadas; `?extensions=` desliga todas, como num cliente novo.

Outros alvos: `make migrate`, `make migrate-status`, `make openapi` (regrava `api/openapi/mado.v1.yaml`) e `make contracts` (copia o OpenAPI de cada produto de `PRODUCTS_DIR`, padrão `..`, para `contracts/`). Com `DATABASE_APP_ROLE`, a migração dá a esse papel só as linhas das tabelas e recusa um papel com mais poder; o processo roda com ele (`DATABASE_URL`), e o dono só migra (`DATABASE_MIGRATION_URL`).

## Testar

| Alvo | O que faz | Precisa de |
|---|---|---|
| `make test` | testes de unidade do Go | |
| `make lint` | gofmt, `go vet`, golangci-lint, squawk nas migrações e `api-lint` (o contrato do `/bff` igual ao do código) | |
| `make web-check` | regenera os tipos da API e falha com diferença, depois oxfmt, oxlint, typecheck e Vitest | bun |
| `make contracts-check` | falha quando uma cópia em `contracts/` difere do produto | os repositórios dos produtos ao lado |
| `make test-integration` | integração com Postgres e Kagi falso em Testcontainers | Docker |
| `make e2e` | compila o Kagi de `KAGI_DIR` (padrão `../kagi`) e entra no console num navegador headless | Docker e `make web` antes |

O CI (`.github/workflows/ci.yml`) roda `make build lint test web-check contracts-check` em PR e em merge no `develop`, com os produtos clonados do `develop`. A integração e o e2e rodam pelo `integration.yml`, disparado à mão (`workflow_dispatch`): `e2e_run` escolhe um teste só, e a falha guarda a tela e o HTML, sem os segredos, no artefato `e2e-failure`.

Antes de todo push na `develop` que mude mais que Markdown, rode `make pre-push` com o Docker de pé, já com o `git pull --rebase` feito. Se a `develop` andar durante a rodada, faça o rebase e repita só quando os commits novos mexerem no código que a sua mudança usa ou altera. Ele roda o mesmo que o CI e mais as suítes que precisam de Docker (`make test-integration` e o e2e do navegador, que usa o Kagi de `../kagi`). Essas o CI não roda, para poupar os minutos do Actions: o `integration.yml` só sobe à mão (`workflow_dispatch`). O `pre-push` também falha quando o código alcança uma vulnerabilidade publicada (`make vuln`, com o govulncheck) ou quando um commit novo traz um segredo (`make secrets`, com o gitleaks).

## Configuração

O `kumi-runtime` lê `config/<KUMI_ENV>.env`. Os valores do chart sobrescrevem os do perfil `dev`.

| Variável | Padrão | Uso |
|---|---|---|
| `DATABASE_URL` | obrigatória | Postgres das sessões |
| `MADO_PUBLIC_ORIGIN` | obrigatória | origem do console, como `https://console.<domínio>` |
| `MADO_KAGI_ISSUER` | obrigatória | issuer OIDC do Kagi |
| `MADO_UPSTREAM_KAGI_URL`, `MADO_UPSTREAM_KANRI_URL`, `MADO_UPSTREAM_KURA_URL`, `MADO_UPSTREAM_MAMORI_URL`, `MADO_UPSTREAM_NAGARE_URL`, `MADO_UPSTREAM_KIROKU_URL` | vazio | origem de cada produto. Produto sem URL não está instalado e some do menu. As extensões (Nagare e Kiroku) seguem o ADR 41: a tela delas diz se estão ligadas |
| `MADO_PLATFORM_TENANT_ID` | vazio | `tid` que abre a área de operação. Vazio no BYOC |
| `MADO_CONTRACT_SOURCE`, `TENANCY_FEED_FILE` | `kanri`, `/etc/kumi/tenancy/tenants.json` | de onde vem o contratado: o Kanri ou o arquivo do BYOC |
| `MADO_CLIENT_SIGNING_RING` | `mado-client` | anel da chave do `private_key_jwt` |
| `KEYS_PROVIDER`, `KEYS_*` | | porta de chaves (`kumi-keys`): `local` no perfil local, `vault` no dev |
| `MADO_TRUSTED_PROXIES` | vazio | CIDRs dos gateways na frente do console |
| `MADO_SIGN_IN_RATE_PER_MINUTE` | `120` | pedidos de login por minuto por endereço. `0` desliga |
| `MADO_SWEEP_EVERY` | `5m` | ciclo da limpeza de sessões |

## ADRs

- [43: Mamori, o controle de transações](https://github.com/kumi-blocks/architecture/blob/develop/adr/43-mamori-controle-de-transacoes.md)
- [24: Mado, o console web da Kumi](https://github.com/kumi-blocks/architecture/blob/develop/adr/24-mado-console-web.md)
- [30: Login no console pela API do Kagi](https://github.com/kumi-blocks/architecture/blob/develop/adr/30-login-no-console-pela-api-do-kagi.md)
- [34: Login no console pelo SSO do tenant](https://github.com/kumi-blocks/architecture/blob/develop/adr/34-login-no-console-pelo-sso-do-tenant.md)
- [39: Licença emitida, renovada e guardada pelo Kanri](https://github.com/kumi-blocks/architecture/blob/develop/adr/39-licenca-emitida-e-guardada-pelo-kanri.md)
- [40: MFA recente imposta pela API](https://github.com/kumi-blocks/architecture/blob/develop/adr/40-mfa-recente-imposta-pela-api.md)
- [42: Um padrão único de acesso](https://github.com/kumi-blocks/architecture/blob/develop/adr/42-padrao-unico-de-acesso.md)
- [41: Nagare e Kiroku são extensões](https://github.com/kumi-blocks/architecture/blob/develop/adr/41-nagare-e-kiroku-sao-extensoes.md)
- [32: Escopos, profiles e áreas do console](https://github.com/kumi-blocks/architecture/blob/develop/adr/32-escopos-perfis-e-areas-do-console.md)
- [29: Onboarding das pessoas de um cliente](https://github.com/kumi-blocks/architecture/blob/develop/adr/29-onboarding-das-pessoas-de-um-cliente.md)
- [26: Profiles do tenant no Kagi e profiles só da plataforma](https://github.com/kumi-blocks/architecture/blob/develop/adr/26-profiles-do-tenant-e-profiles-da-plataforma.md)
- [16: Rotação, audiência por recurso, DPoP e MFA nos escopos de dinheiro](https://github.com/kumi-blocks/architecture/blob/develop/adr/16-seguranca-do-token-rotacao-audiencia-dpop-mfa.md)
- [10: Documentação de API](https://github.com/kumi-blocks/architecture/blob/develop/adr/10-documentacao-de-api.md)
