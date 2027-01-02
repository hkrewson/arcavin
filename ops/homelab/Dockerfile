FROM nginx:stable-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce
RUN apk del --no-cache nginx-module-acme nginx-module-geoip nginx-module-image-filter nginx-module-njs nginx-module-xslt curl gettext-envsubst && apk upgrade --no-cache
COPY nginx.conf /etc/nginx/nginx.conf
COPY dist/ /srv/
USER 10001:10001
ENTRYPOINT ["nginx", "-g", "daemon off;"]
