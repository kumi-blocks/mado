# syntax=docker/dockerfile:1
# The cd passes GO_VERSION from go.mod; GOTOOLCHAIN=local fails the build when the two differ instead of downloading.
ARG GO_VERSION=1.27.5
ARG BUN_VERSION=1.3.3
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION}-alpine AS web
WORKDIR /src/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web ./
RUN bun run build

FROM --platform=$BUILDPLATFORM golang:${GO_VERSION}-alpine AS build
WORKDIR /src
ENV GOTOOLCHAIN=local CGO_ENABLED=0 GOFLAGS=-trimpath GOWORK=off
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY . .
COPY --from=web /src/web/dist ./internal/platform/webui/dist
ARG TARGETOS TARGETARCH VERSION=dev
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    GOOS=$TARGETOS GOARCH=$TARGETARCH go build -ldflags "-s -w -X main.version=${VERSION}" -o /out/platform-mado ./cmd/platform-mado

FROM gcr.io/distroless/static-debian12:nonroot AS service
COPY --from=build /out/platform-mado /platform-mado
COPY config /etc/kumi
ENV KUMI_CONFIG_DIR=/etc/kumi
EXPOSE 8080 8081
USER 65532:65532
ENTRYPOINT ["/platform-mado"]
