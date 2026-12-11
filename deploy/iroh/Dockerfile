# The hub's iroh endpoint (crates/hub-iroh, HK-91), built from this repository at one commit with the lock as it is.
# The builder is the toolchain rust-toolchain.toml pins; the image it ships in holds only the binary.
FROM docker.io/library/rust:1.97.1-slim-bookworm@sha256:2775a09d208ff0d7c1f50490c45b62db929e87ba1dcbc3f2132ac71a704bcdd3 AS build
WORKDIR /src
COPY . .
RUN cargo build --release --locked -p hub-iroh

FROM docker.io/library/debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
COPY --from=build /src/target/release/hub-iroh /usr/local/bin/hub-iroh
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/hub-iroh"]
