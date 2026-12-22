# 四级双练 · 后端镜像（单容器：Node 同源托管前端 + 学习数据接口）
FROM node:20-alpine

WORKDIR /app

# 先装依赖（利用层缓存）；仓库未附 package-lock 时用 npm install。
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY server.js ./
COPY public ./public
COPY packs ./packs
COPY scripts ./scripts

# 数据目录（含词表包子目录），运行时挂卷持久化；非 root 运行。
RUN mkdir -p /app/data/packs && chown -R node:node /app
USER node

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/data

EXPOSE 3000
CMD ["node", "server.js"]
