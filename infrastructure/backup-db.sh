#!/bin/sh
# Writes one full backup of the AttendTrack database (schema "public", where all its tables live).
# Needs pg_dump (PostgreSQL client tools) and DATABASE_URL in the environment (the same value the server uses).
# Usage:  DATABASE_URL='postgresql://...' sh backup-db.sh [folder]      default folder: ./backups
set -eu
: "${DATABASE_URL:?Set DATABASE_URL first}"
dir="${1:-./backups}"
mkdir -p "$dir"
file="$dir/attendtrack-$(date +%Y-%m-%d-%H%M).dump"

# Prisma adds "?schema=public" to the URL; pg_dump does not know that parameter, so it is removed here.
url=$(printf '%s' "$DATABASE_URL" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/[?&]$//')

# Custom format (-Fc) is compressed, and pg_restore rebuilds the tables from it in the right order.
pg_dump --format=custom --schema=public --no-owner --no-privileges --file="$file" "$url"
echo "Backup written: $file"
echo "Copy it somewhere else as well (another machine or a cloud drive). A backup on the same server is not a backup."
