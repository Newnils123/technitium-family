# One page and one program, without dependencies. Dependabot suggests Node updates.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

LABEL org.opencontainers.image.title="Technitium Familly" \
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
