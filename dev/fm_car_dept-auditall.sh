#!/bin/bash
# Audit of the car department screens at every reference size (no screenshots). usage: bash dev/fm_car_dept-auditall.sh [team|fixture:<name>]
export NODE_PATH=/home/user/node_modules
cd /home/user/workspace/f1-manager-26
WHO=${1:-astonmartin}
SPECS=development,development:next,development:grid,development@project,development@reliability,development@research,facilities,facilities@upgrade,facilities@refurbish,engine,engine@supply,engine@pitch,engine@pitch2
for S in ${SIZESETS:-320x568,375x667,375x812,430x932 568x320,667x375,740x360,812x375 932x430,768x1024,820x1180,869x554 900x600,960x540,1024x768,1087x689 1180x820,1280x720,1280x800 1440x900,1920x1080}; do
  SIZES=$S flock -w 900 /tmp/fm-dom.lock timeout 290 node dev/fm_car_dept-vp.js 0 0 $SPECS $WHO 2>&1 | cut -c1-220
done
echo ALLDONE
