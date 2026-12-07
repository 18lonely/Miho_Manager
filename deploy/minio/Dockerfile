# MinIO không còn phát hành image dựng sẵn (Docker Hub/quay.io) từ cuối 2025.
# Build từ mã nguồn chính thức, cố định theo tag phát hành cuối cùng.
FROM golang:1-bookworm AS build
ARG MINIO_TAG=RELEASE.2025-10-15T17-29-55Z
WORKDIR /src
RUN git clone --depth 1 --branch ${MINIO_TAG} https://github.com/minio/minio.git .
RUN --mount=type=cache,target=/root/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/minio .

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /out/minio /usr/local/bin/minio
EXPOSE 9000 9001
ENTRYPOINT ["/usr/local/bin/minio"]
