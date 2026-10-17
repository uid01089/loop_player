ARG VARIANT=22-bullseye
FROM mcr.microsoft.com/devcontainers/javascript-node:1-${VARIANT}

RUN apt-get update \
    && export DEBIAN_FRONTEND=noninteractive \
    && apt-get install -y --no-install-recommends \
        libasound2 \
        libgbm1 \
        libgtk-3-0 \
        libnss3 \
        libxss1 \
        xvfb \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# Install opencode globally
RUN npm i -g opencode-ai@latest
