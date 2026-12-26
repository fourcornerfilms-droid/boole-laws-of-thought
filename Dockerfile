FROM node:24-slim

WORKDIR /app

# Copy only runtime files (zero external npm dependencies needed)
COPY package.json ./
COPY server ./server
COPY public ./public
COPY data/boole.db data/study_plan.json data/resources.json ./data/

# Cloud Run / Render / Railway inject PORT and GEMINI_API_KEY as server-side secrets
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080

EXPOSE 8080

CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
