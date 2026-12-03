FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-venv \
    python3-pip \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install production Node dependencies first for better Docker layer caching
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Install Python OR-Tools solver in an isolated venv and verify import at build time
COPY worker/requirements.txt ./worker/requirements.txt
RUN python3 -m venv /app/.venv \
    && /app/.venv/bin/pip install --no-cache-dir -r ./worker/requirements.txt \
    && /app/.venv/bin/python -c "from ortools.sat.python import cp_model; print('OR-Tools ready:', cp_model.CpModel.__name__)"

# Copy backend application code
COPY src ./src
COPY worker ./worker
COPY scripts ./scripts

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DB_ADAPTER=firebase
ENV PYTHON_BIN=/app/.venv/bin/python
ENV SOLVER_TIME_LIMIT_SEC=180
ENV SOLVER_WORKERS=1
ENV MAX_CONCURRENT_SOLVES=1

EXPOSE 3000
CMD ["npm", "start"]
