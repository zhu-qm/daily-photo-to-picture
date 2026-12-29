FROM node:24-bookworm-slim AS web
WORKDIR /work
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app ./app
COPY public ./public
COPY tsconfig.json next.config.mjs ./
RUN npm run build

FROM python:3.14-slim
WORKDIR /studio
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt && useradd --create-home studio && mkdir -p /studio/data/private && chown -R studio:studio /studio/data
COPY --from=web /work/out ./out
COPY server ./server
RUN ln -s /studio/out /studio/public
USER studio
EXPOSE 8000
CMD ["python","-m","uvicorn","server.main:app","--host","0.0.0.0","--port","8000","--no-access-log"]
