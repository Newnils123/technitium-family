# Les deux interfaces sont reprises de leurs images officielles, figées par empreinte.
# Dependabot propose les mises à jour.
FROM ghcr.io/bygarcia/technitium-console-standalone:1.4.8@sha256:13b4981da9a33c1ef32d708935eab433b0baac836253f39994f6356aa205ed60 AS console

FROM ghcr.io/fail-safe/technitium-dns-companion:1.13.0@sha256:e4db8b3f3f2e12ed2dbd1f5d7fd4ca4b01cf88966c0be48dad44b93263b74437

LABEL org.opencontainers.image.title="Technitium Famille" \
      org.opencontainers.image.description="Filtrage DNS familial pour Technitium, réglable à la souris" \
      org.opencontainers.image.licenses="GPL-3.0-or-later"

USER root
RUN apk add --no-cache nginx && \
    chmod 755 /var/lib/nginx /var/lib/nginx/logs && \
    ln -sf /dev/stderr /var/lib/nginx/logs/error.log
COPY --from=console /usr/share/technitium-console /usr/share/technitium-console
COPY --from=console /etc/nginx/nginx.conf /etc/nginx/nginx.conf
# Aucun journal d'accès : ni adresses ni pages consultées.
RUN sed -i 's|^\( *access_log\) .*;|\1 off;|' /etc/nginx/nginx.conf && grep -q 'access_log off;' /etc/nginx/nginx.conf

COPY package.json LICENSE TIERS.md /opt/famille/
COPY src /opt/famille/src
COPY configuration /opt/famille/configuration
RUN printf '#!/bin/sh\nexec node /opt/famille/src/principal.ts "$@"\n' > /usr/local/bin/famille && chmod 755 /usr/local/bin/famille

USER node
WORKDIR /opt/famille
VOLUME /data
# 8080 : profils et listes ; 3000 : applications et horaires
EXPOSE 8080 3000
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s CMD ["famille", "sante"]
ENTRYPOINT ["dumb-init", "--", "famille"]
CMD ["demarrer"]
