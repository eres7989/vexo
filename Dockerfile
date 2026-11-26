FROM node:22-bookworm-slim

WORKDIR /app

# Install Python 3 runtime + ffmpeg for yt_resolver.py (yt-dlp, ytmusicapi, pytubefix)
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Create dedicated virtualenv cleanly (no PEP 668 system Python conflict)
RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:${PATH}"
ENV PYTHON_BIN="/opt/venv/bin/python"

COPY server/requirements.txt ./server/requirements.txt
RUN pip install --no-cache-dir --upgrade pip \
  && pip install --no-cache-dir -r ./server/requirements.txt

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run typecheck && npm run build \
  && chown -R node:node /app

ENV NODE_ENV=production
USER node
EXPOSE 10000

CMD ["npm", "run", "start:prod"]
