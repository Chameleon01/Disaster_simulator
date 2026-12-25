#!/bin/sh
set -eu
mkdir -p .cache public/street
c++ -std=c++17 -O3 -ffp-contract=off street/bore.cpp -o .cache/bore
.cache/bore > .cache/water-depths.txt
for field in bore flow; do
  gzip -n -6 -c ".cache/$field.bin" > ".cache/$field.i16.gz"
  mv ".cache/$field.i16.gz" public/street/
done
cat .cache/water-depths.txt
