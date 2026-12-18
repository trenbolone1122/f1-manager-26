#!/bin/bash
# Screenshots plus audit of the car department screens, a few sizes for each turn at the browser lock.
# usage: bash dev/fm_car_dept-shotall.sh "<w>x<h>,<w>x<h> <w>x<h>,..." [team|fixture:<name>] [tag] [specs]
export NODE_PATH=/home/user/node_modules
cd /home/user/workspace/f1-manager-26
WHO=${2:-astonmartin}; TAG=$3
SPECS=${4:-development,development:next,development:grid,development@project,development@reliability,development@research,facilities,facilities@upgrade,facilities@refurbish,engine,engine@supply,engine@pitch,engine@pitch2}
for S in $1; do
  SIZES=$S SHOTS=1 flock -w 1500 /tmp/fm-dom.lock timeout 420 node dev/fm_car_dept-vp.js 0 0 $SPECS $WHO $TAG 2>&1 | cut -c1-220
done
echo ALLDONE
