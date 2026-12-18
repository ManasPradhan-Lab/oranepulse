# Orane Pulse web app. Cloud-neutral: runs the same on a Mac (Docker Desktop) and on Oracle Cloud (OCI).
FROM node:22-slim AS deps
WORKDIR /app
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build

FROM node:22-slim AS run
WORKDIR /app
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/prisma ./prisma
# For "npx prisma db seed" inside the container: the seed config and the reference-number helper it imports.
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/src/lib/refs.ts ./src/lib/refs.ts
COPY --from=deps /app/node_modules ./node_modules
EXPOSE 3000
# Apply pending database migrations, then start.
CMD ["sh", "-c", "npx prisma migrate deploy && node server.js"]
