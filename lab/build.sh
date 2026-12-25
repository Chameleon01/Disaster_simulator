#!/bin/sh
set -eu
mkdir -p .cache public/lab
c++ -std=c++17 -O3 -ffp-contract=off lab/monai.cpp -o .cache/monai
.cache/monai
gzip -n -9 -c .cache/monai.bin > public/lab/monai.bin.gz
uv run --no-project --with xlrd==2.0.2 python lab/verify.py
