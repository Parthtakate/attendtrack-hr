#!/bin/sh
# Loads a backup made by backup-db.sh into the database in DATABASE_URL.
# It REPLACES the AttendTrack tables there. Stop the server first; start it again afterwards.
# Usage:  DATABASE_URL='postgresql://...' sh restore-db.sh backups/attendtrack-2027-01-02-0300.dump
set -eu
: "${DATABASE_URL:?Set DATABASE_URL first}"
file="${1:?Give the backup file to restore}"
[ -f "$file" ] || { echo "No such file: $file"; exit 1; }

# Same URL clean-up as in backup-db.sh.
url=$(printf '%s' "$DATABASE_URL" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/[?&]$//')
host=$(printf '%s' "$url" | sed -E 's#^[^@]*@([^/:?]+).*#\1#')

echo "This DELETES the current AttendTrack data on $host and loads $file instead."
printf 'Type RESTORE to continue: '
read -r answer
[ "$answer" = "RESTORE" ] || { echo "Cancelled. Nothing was changed."; exit 1; }

# --clean --if-exists: drop each table before it is created again, so no old rows stay behind.
if pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$url" "$file"; then
  echo "Restore finished. Run 'npx prisma migrate deploy' in backend/, start the server and open /api/v1/health."
else
  echo "pg_restore reported errors. Read them above: 'does not exist' notes are harmless; anything else means the restore is incomplete."
  exit 1
fi
