set -eu
password=$(cat /password)
[ "${#password}" -eq 64 ]
if [ "$1" = arcavin-admin ]; then
  export MIGRATION_DATABASE_URL="postgres://arcavin_migrator:$password@database:5432/arcavin"
else
  export DATABASE_URL="postgres://arcavin_app:$password@database:5432/arcavin"
fi
unset password
exec "$@"
