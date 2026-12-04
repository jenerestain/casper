# Placeholder for the Astro app. Replace this service's build context with apps/web later
# (keep it listening on $CASPER_WEB_PORT, or change the env var).
FROM nginx:1.27-alpine
COPY default.conf.template /etc/nginx/templates/default.conf.template
COPY index.html auth.html /usr/share/nginx/html/
