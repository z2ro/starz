# The server of the root Dockerfile, without the frontend: the bot only calls the API.
FROM python:3.12-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.lock ./
RUN pip install --no-cache-dir -r requirements.lock
COPY pyproject.toml alembic.ini ./
COPY starz ./starz
COPY migrations ./migrations
COPY game_data ./game_data
COPY persistent_data ./persistent_data
RUN useradd --uid 10001 --create-home starz
USER starz
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn starz.api:app --host 0.0.0.0 --port 8000"]
