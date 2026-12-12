FROM node:24-alpine
WORKDIR /app
COPY server.mjs ./server.mjs
USER node
ENV PROBE_HOST=0.0.0.0 PROBE_CONFIG=/config/targets.json PORT=8788
EXPOSE 8788
CMD ["node", "server.mjs"]
