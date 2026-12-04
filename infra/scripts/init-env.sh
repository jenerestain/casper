#!/bin/sh
# Create .env from .env.example with freshly generated secrets (never overwrites an existing .env).
set -eu
cd "$(dirname "$0")/../.."
[ -f .env ] && { echo ".env already exists; leaving it alone"; exit 0; }
rnd() { openssl rand -hex "$1"; }
sed -e "s|CHANGE_ME_api_key_min_16_chars|$(rnd 24)|" \
    -e "s|CHANGE_ME_auth_db_password|$(rnd 16)|" \
    -e "s|CHANGE_ME_app_db_password|$(rnd 16)|" \
    -e "s|CHANGE_ME_kratos_cookie_secret_32chars_min|$(rnd 32)|" \
    -e "s|CHANGE_ME_kratos_cipher_secret_exactly_32_chars|$(rnd 16)|" \
    .env.example > .env
chmod 600 .env
echo "wrote .env with generated secrets"
