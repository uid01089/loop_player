#!/bin/sh
npm run build

scp  -r ./dist/* podyman@home:/home/podyman/docker/nginx7972/html/loop_player

