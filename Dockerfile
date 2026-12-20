# Build multi-stage leve (adaptável para Oracle Cloud Free Tier Micro 1GB e ARM64)
FROM node:22-alpine AS builder

WORKDIR /app

ARG NODE_MAX_OLD_SPACE_MB=768
ENV NODE_OPTIONS="--max-old-space-size=${NODE_MAX_OLD_SPACE_MB}"

COPY package.json ./
RUN npm install --no-audit --no-fund --prefer-offline

COPY . .
RUN npm run build

FROM nginx:1.27-alpine AS runner

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
