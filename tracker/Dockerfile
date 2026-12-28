FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends antiword poppler-utils tesseract-ocr tesseract-ocr-kor tesseract-ocr-eng && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
ENV TZ=Asia/Seoul PYTHONDONTWRITEBYTECODE=1 OMP_THREAD_LIMIT=1
COPY *.py ./
USER 65534:65534
