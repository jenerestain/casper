# syntax=docker/dockerfile:1
# Build context = repository root (the workspace needs crates/*).
FROM rust:1.98-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY apps/api ./apps/api
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/local/cargo/git \
    --mount=type=cache,target=/src/target \
    cargo build --release -p casper-api && cp target/release/casper-api /casper-api

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home casper
COPY --from=build /casper-api /usr/local/bin/casper-api
USER casper
ENV RUST_LOG=info
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/casper-api"]
