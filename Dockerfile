FROM node:20-alpine

RUN mkdir -p /home/node/app/node_modules &&  mkdir -p /home/node/app/public && chown -R node:node /home/node/app 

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
