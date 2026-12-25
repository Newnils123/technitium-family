# Une seule page et un seul programme, sans dépendance. Dependabot propose les mises à jour de Node.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

LABEL org.opencontainers.image.title="Technitium Famille" \
      org.opencontainers.image.description="Filtrage DNS familial pour Technitium, réglable à la souris" \
      org.opencontainers.image.licenses="GPL-3.0-or-later"

# Les gestionnaires de paquets ne servent pas à l'usage.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn* /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg && \
    printf '#!/bin/sh\nexec node /opt/famille/src/principal.ts "$@"\n' > /usr/local/bin/famille && chmod 755 /usr/local/bin/famille && \
    install -d -o node -g node /data

COPY package.json LICENSE TIERS.md /opt/famille/
COPY configuration /opt/famille/configuration
COPY web /opt/famille/web
COPY src /opt/famille/src

ENV NODE_ENV=production
USER node
WORKDIR /opt/famille
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s CMD ["famille", "sante"]
ENTRYPOINT ["famille"]
CMD ["demarrer"]
