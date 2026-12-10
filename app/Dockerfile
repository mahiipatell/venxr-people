# Venxr People web app (PWA), served by nginx. Build from the repository root:
#   docker build -f app/Dockerfile --build-arg VITE_API_URL=https://api.example -t venxr-people-app .
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY api/package.json api/
COPY app/package.json app/
RUN npm ci --workspace=app --workspace=shared
COPY shared shared
COPY app app
ARG VITE_API_URL=http://localhost:4000
ARG VITE_SENTRY_DSN=
ENV VITE_API_URL=$VITE_API_URL VITE_SENTRY_DSN=$VITE_SENTRY_DSN
RUN npm run build --workspace=app

FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
