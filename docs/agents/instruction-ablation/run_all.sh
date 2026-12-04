#!/usr/bin/env bash
R=/Users/pengxiao/tmp/instruction-ablation-20261204/scripts/run.sh
wave(){ for x in "$@"; do $R ${x%:*} ${x#*:} & done; wait; }
wave r01:A r02:B r03:C
wave r04:B r05:C r06:A
wave r07:C r08:A r09:B
echo ALLDONE
