FROM denoland/deno:alpine
WORKDIR /app
COPY main.ts .
USER deno
CMD ["run", "--allow-net", "--allow-env", "main.ts"]





