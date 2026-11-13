FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY microservicios/auth-service/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY microservicios/auth-service/ /app/
COPY microservicios/shared/ /app/shared/

EXPOSE 8001

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001"]
