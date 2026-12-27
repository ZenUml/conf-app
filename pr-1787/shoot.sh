#!/bin/bash
# usage: shoot.sh <prefix> <story>...
prefix=$1; shift
ab() { agent-browser --session sb537 "$@"; }
ab set viewport 618 529 >/dev/null 2>&1
for s in "$@"; do
  ab open "http://localhost:6137/iframe.html?id=modal-bylinediagrams--$s&viewMode=story" >/dev/null
  ab set viewport 618 529 >/dev/null
  sleep 6
  ab screenshot "/tmp/task537/$prefix-$s.png"
done
