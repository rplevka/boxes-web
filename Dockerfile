FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DEBIAN_FRONTEND=noninteractive \
    HOME=/home/app

# pstoedit + ghostscript provide DXF, G-code, PLT and PDF export.  The DejaVu
# fonts keep labels readable in PostScript/PDF output.
RUN apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
        pstoedit \
        ghostscript \
        fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./
# pip vendors its own msgpack/urllib3/setuptools, and an old pip shows up as
# vulnerable copies in the image scan.  Upgrade pip first, then the app deps.
# The base image also ships a stale setuptools wheel in ensurepip; nothing at
# runtime needs create-venv bootstrapping, so drop it.
RUN pip install --no-cache-dir --upgrade pip==26.3.1 \
    && pip install --no-cache-dir -r requirements.txt \
    && pip install --no-cache-dir --upgrade \
        setuptools==83.0.0 \
        urllib3==2.8.0 \
        msgpack==1.2.3 \
    && rm -rf /usr/local/lib/python*/ensurepip

COPY app ./app

RUN useradd --create-home --shell /usr/sbin/nologin --uid 10001 app \
    && chown -R app:app /app

USER app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*"]
