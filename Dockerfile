FROM node:22-alpine

RUN apk add --no-cache \
  chromium \
  nss \
  freetype \
  harfbuzz \
  ca-certificates \
  ttf-freefont

ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

RUN mkdir -p /home/node/app/node_modules && mkdir -p /home/node/app/public && mkdir -p /home/node/app/.cache/pdf && chown -R node:node /home/node/app

RUN addgroup app && adduser -S -G app app

WORKDIR /home/node/app

COPY package*.json ./

COPY --chown=node:node package*.json ./

USER node

RUN npm install

COPY --chown=node:node . .

EXPOSE 8000

# CMD [ "npm", "run", "dev" ]
CMD [ "npm", "start" ]
