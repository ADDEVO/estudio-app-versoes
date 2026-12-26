FROM node:24-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production DB_PATH=/data/estudio.db TRUST_PROXY=1
EXPOSE 3000
CMD ["node","--disable-warning=ExperimentalWarning","src/server.js"]
