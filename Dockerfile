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
# Install the app dependencies, then remove pip, setuptools and their bundled
# wheels from the runtime image.  The app never invokes pip, and the scanner
# otherwise keeps finding the old copies pip vendors for its own use.
RUN pip install --no-cache-dir -r requirements.txt \
    && rm -rf /usr/local/lib/python*/ensurepip \
        /usr/local/lib/python*/site-packages/pip* \
        /usr/local/lib/python*/site-packages/setuptools* \
        /usr/local/lib/python*/site-packages/wheel* \
        /usr/local/bin/pip*

COPY app ./app

RUN useradd --create-home --shell /usr/sbin/nologin --uid 10001 app \
    && chown -R app:app /app

USER app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*"]
