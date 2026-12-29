FROM python:3.12-slim
WORKDIR /app
COPY RIVL-mobile-project.zip .
RUN python -c "import zipfile; zipfile.ZipFile('RIVL-mobile-project.zip').extractall('.')"
WORKDIR /app/RIVL-mobile-project
ENV RIVL_DEMO=1
CMD ["python", "server.py"]
