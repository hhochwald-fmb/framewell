FROM node:22-alpine
WORKDIR /app
COPY package.json VERSION README.md LICENSE start.mjs server.mjs ./
COPY lib ./lib
COPY bin ./bin
COPY public ./public
ENV DATA_DIR=/data PORT=8095
EXPOSE 8095
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8095/ >/dev/null || exit 1
CMD ["node", "start.mjs"]
