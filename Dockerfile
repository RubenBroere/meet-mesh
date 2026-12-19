# Stage 1: Restore .NET 10 solution & export OpenAPI specification offline
FROM mcr.microsoft.com/dotnet/sdk:10.0-noble AS dotnet-openapi
WORKDIR /src

ENV DOTNET_CLI_TELEMETRY_OPTOUT=1

COPY Directory.Build.props Directory.Packages.props .editorconfig MeetMesh.slnx ./
COPY src/MeetMesh.Core/MeetMesh.Core.csproj src/MeetMesh.Core/
COPY src/MeetMesh.SyncWorker/MeetMesh.SyncWorker.csproj src/MeetMesh.SyncWorker/
COPY src/MeetMesh.Api/MeetMesh.Api.csproj src/MeetMesh.Api/
RUN dotnet restore src/MeetMesh.Api/MeetMesh.Api.csproj

COPY src/MeetMesh.Core/ src/MeetMesh.Core/
COPY src/MeetMesh.SyncWorker/ src/MeetMesh.SyncWorker/
COPY src/MeetMesh.Api/ src/MeetMesh.Api/

RUN dotnet build src/MeetMesh.Api/MeetMesh.Api.csproj \
    -c Release \
    -p:OpenApiGenerateDocuments=true \
    --no-restore

# Stage 2: Generate TypeScript DTOs/React Query hooks via Orval & build React + Vite SPA
FROM node:26-alpine AS web-build
WORKDIR /src/web

ARG APP_VERSION=0.0.0-dev
ARG GIT_SHA=dev

ENV VITE_APP_VERSION=${APP_VERSION}
ENV VITE_APP_COMMIT=${GIT_SHA}

COPY src/MeetMesh.Web/package.json src/MeetMesh.Web/package-lock.json ./
RUN npm ci

COPY src/MeetMesh.Web/ ./
COPY --from=dotnet-openapi /src/src/MeetMesh.Api/obj/openapi/v1.json /src/openapi/v1.json

RUN OPENAPI_SPEC_PATH=/src/openapi/v1.json npm run generate:types && npm run build

# Stage 3: Bundle SPA into wwwroot & publish .NET 10 API + SyncWorker (reuses Stage 1 restore)
FROM dotnet-openapi AS dotnet-build
WORKDIR /src

ARG APP_VERSION=0.0.0-dev
ARG GIT_SHA=dev
ARG BUILD_DATE=unknown

COPY --from=web-build /src/web/dist/ src/MeetMesh.Api/wwwroot/

RUN dotnet publish src/MeetMesh.Api/MeetMesh.Api.csproj \
    -c Release \
    -o /app/publish \
    --no-restore \
    -p:Version=${APP_VERSION} \
    -p:InformationalVersion=${APP_VERSION}+${GIT_SHA} \
    -p:IncludeSourceRevisionInInformationalVersion=false \
    -p:BuildDate=${BUILD_DATE}

# Stage 4: Single-container Playwright + .NET runtime (API + Hangfire + SPA)
# Pinned to match Microsoft.Playwright 1.65.2 in Directory.Packages.props
FROM mcr.microsoft.com/playwright/dotnet:v1.66.1-noble AS runtime
WORKDIR /app

ARG APP_VERSION=0.0.0-dev
ARG GIT_SHA=dev
ARG BUILD_DATE=unknown

LABEL org.opencontainers.image.title="MeetMesh" \
      org.opencontainers.image.description="Multi-user calendar and scheduling poll auto-sync platform" \
      org.opencontainers.image.source="https://github.com/RubenBroere/meet-mesh" \
      org.opencontainers.image.url="https://github.com/RubenBroere/meet-mesh" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.created="${BUILD_DATE}"

# Install curl for healthcheck and strip unused Firefox/WebKit browsers (MeetMesh uses Chromium only)
RUN apt-get update && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && rm -rf /ms-playwright/firefox* /ms-playwright/webkit*

# Keep /app owned by root:root (read-only to non-root pwuser at runtime)
COPY --from=dotnet-build /app/publish ./

USER pwuser

ENV ASPNETCORE_URLS=http://+:8080
ENV ASPNETCORE_ENVIRONMENT=Production
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV DOTNET_CLI_TELEMETRY_OPTOUT=1
ENV DOTNET_EnableDiagnostics=0

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://localhost:8080/health || exit 1

ENTRYPOINT ["dotnet", "MeetMesh.Api.dll"]
