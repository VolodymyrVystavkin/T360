FROM python:3.13-slim
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libx11-6 libxext6 \
    && rm -rf /var/lib/apt/lists/*
COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt \
    && python -c "from build123d import Solid; assert Solid.make_box(1, 1, 1).is_valid"
COPY backend/app ./app
COPY frontend/public/favicon-32x32.png ./app/accounts/t360-mark.png
COPY backend/alembic.ini ./alembic.ini
COPY backend/migrations ./migrations
RUN useradd --create-home appuser
USER appuser
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')"
CMD ["python", "-m", "app.accounts.start"]
