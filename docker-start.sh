#!/bin/sh
# Hosts attach the data disk as root, so hand it to the app user before dropping privileges.
set -e
chown -R node:node /data
exec setpriv --reuid=node --regid=node --init-groups node server.js
