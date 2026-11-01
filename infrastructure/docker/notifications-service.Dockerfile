FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY services/notifications-service/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY services/notifications-service/ /app/
COPY shared/ /app/shared/

EXPOSE 8002

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8002"]
