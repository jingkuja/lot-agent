#!/bin/sh
set -eu
# SQLite, the encryption key and generated files are private to the local agent.
umask 077
exec node packages/server/dist/index.js
