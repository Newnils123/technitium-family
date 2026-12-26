# One page and one program, without dependencies. Dependabot suggests Node updates.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

LABEL org.opencontainers.image.title="Technitium Family" \
      org.opencontainers.image.description="Family DNS filtering for Technitium, set up with a mouse" \
      org.opencontainers.image.licenses="GPL-3.0-or-later"

# Package managers are not needed at run time. "famille" is the command name used up to 0.4.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn* /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg && \
    printf '#!/bin/sh\nexec node /opt/family/src/main.ts "$@"\n' > /usr/local/bin/family && chmod 755 /usr/local/bin/family && \
    ln -s family /usr/local/bin/famille && \
    install -d -o node -g node /data

COPY package.json LICENSE THIRD_PARTY.md /opt/family/
COPY config /opt/family/config
COPY web /opt/family/web
COPY src /opt/family/src

ENV NODE_ENV=production
USER node
WORKDIR /opt/family
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s CMD ["family", "health"]
ENTRYPOINT ["family"]
CMD ["start"]
