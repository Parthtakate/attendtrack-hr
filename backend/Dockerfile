# AttendTrack HR server.
# Build (from the backend/ folder):  docker build -t attendtrack-api .
# Run:  docker run -d --name attendtrack-api --restart unless-stopped --env-file .env -p 127.0.0.1:3000:3000 attendtrack-api
# This file has not been run on the PC it was written on (no Docker there). Build it once on the host and read the output.

# ---- Stage 1: build ----
FROM node:20-alpine AS build
# openssl and libc6-compat: Prisma's engines need them on Alpine. python3/make/g++: bcrypt compiles here if no prebuilt binary fits.
RUN apk add --no-cache openssl libc6-compat python3 make g++
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build
# Keep only what the server needs at run time, plus the Prisma CLI (a dev dependency) for "migrate deploy" at start.
RUN PRISMA_VERSION="$(node -p "require('./package-lock.json').packages['node_modules/prisma'].version")" \
 && npm prune --omit=dev \
 && npm install --no-save --omit=dev "prisma@${PRISMA_VERSION}" \
 && npx prisma generate \
 && npm cache clean --force

# ---- Stage 2: run ----
FROM node:20-alpine
RUN apk add --no-cache openssl libc6-compat
ENV NODE_ENV=production
# The Prisma CLI would otherwise call home for a version check at every start.
ENV CHECKPOINT_DISABLE=1
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma ./prisma
USER node
EXPOSE 3000
# Apply pending migrations, then start the server.
# First admin (once): docker exec -it attendtrack-api sh, then follow docs/DEPLOYMENT.md section 4.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main"]
