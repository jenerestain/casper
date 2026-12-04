# syntax=docker/dockerfile:1
# Multi-stage build of the Astro static site, served by nginx inside the `web` service.
# The public nginx (infra/nginx) proxies "/" here and renders /casper-config.js itself, so
# nothing secret (API key) is ever baked into this image.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY astro.config.mjs tsconfig.json ./
COPY public ./public
COPY src ./src
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
# nginx:alpine renders /etc/nginx/templates/*.template with envsubst at start (CASPER_WEB_PORT).
ENV CASPER_WEB_PORT=3001 NGINX_ENVSUBST_FILTER=^CASPER_
EXPOSE 3001
