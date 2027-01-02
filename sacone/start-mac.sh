#!/bin/bash
# SACONE development on a Mac: first run installs everything and makes a sample database,
# later runs just start the apps. Live shop data stays on the shop server; never copy its .env here.
#   ./start-mac.sh           set up if needed, then start API, ERP, Owner and SAC-POS web
#   ./start-mac.sh --setup   set up only
set -e
cd "$(dirname "$0")"

command -v node >/dev/null || { echo "Node.js not found. Run: brew install node@24 && brew link --force --overwrite node@24"; exit 1; }
major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" != 22 ] && [ "$major" != 24 ]; then
  echo "Node $major found; SACONE is tested on 22 and 24. Run: brew install node@24 && brew link --force --overwrite node@24"
  exit 1
fi

if [ ! -f sacone-api/.env ]; then
  # own settings: local SQLite with sample data, no cloud database, a random first password
  password=$(node -p 'require("crypto").randomBytes(9).toString("base64url") + "aA1"')
  (
    umask 077
    cat > sacone-api/.env <<ENV
PORT=4000
NODE_ENV=development
APP_ENV=development
SERVER_MODE=local
DATABASE_DRIVER=sqlite
DATABASE_PATH=./data/sacone.db
EXPORT_DIR=./data/exports
MONGODB_URI=
MONGODB_WRITE_ENABLED=false
CORS_ORIGIN=http://localhost:3000
SEED_DEMO_DATA=false
DEFAULT_ADMIN_EMAIL=dev@sacone.local
DEFAULT_ADMIN_NAME=Mac Developer
DEFAULT_ADMIN_PASSWORD=$password
ENV
  )
  echo "Made sacone-api/.env for this Mac (sample data, no cloud database)."
elif grep -qE '^MONGODB_URI=.+' sacone-api/.env || grep -qE '^MONGODB_WRITE_ENABLED=(true|1)' sacone-api/.env; then
  echo "sacone-api/.env is connected to the cloud database, so it looks copied from the shop server."
  echo "Delete sacone-api/.env on this Mac and run this again to get safe development settings."
  exit 1
fi

[ -d node_modules ] || npm ci
for app in sacone-api sacone-erp sacone-owner sac-pos sacone-staff; do
  [ -d "$app/node_modules" ] || { echo "Installing $app..."; npm ci --prefix "$app"; }
done

# sample products and parties go in once, with the first database; left on, they would break the tests
if [ -f sacone-api/data/sacone.db ]; then
  npm run db:setup --prefix sacone-api
else
  SEED_DEMO_DATA=true npm run db:setup --prefix sacone-api
fi

if [ "$1" = "--setup" ]; then
  echo "Setup finished. Start with: ./start-mac.sh"
  exit 0
fi

for port in 4000 3000 3001 3002; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port $port is already in use. Close the other SACONE window first."
    exit 1
  fi
done

echo
echo "  ERP         http://localhost:3000   (email and first password: see sacone-api/.env)"
echo "  Owner app   http://localhost:3001"
echo "  SAC-POS web http://localhost:3002   (ready after its first build)"
echo "  API         http://localhost:4000"
echo "  SAC-POS on a phone or simulator: npm run dev:pos   (in a second Terminal)"
echo "  Press Ctrl+C to stop everything."
echo
exec npx concurrently -k -n api,erp,owner,pos-web \
  "npm run dev --prefix sacone-api" \
  "npm run dev --prefix sacone-erp" \
  "npm run dev --prefix sacone-owner" \
  "npm run web:build --prefix sac-pos && npm run web:serve --prefix sac-pos"
