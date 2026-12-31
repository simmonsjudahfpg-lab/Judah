FROM python:3.12-slim
WORKDIR /app
COPY . /app
ENV PORT=8765 RIVL_DATA_DIR=/app/data RIVL_DEMO=0
RUN mkdir -p /app/data /app/data/uploads
EXPOSE 8765
CMD ["python", "server.py"]
