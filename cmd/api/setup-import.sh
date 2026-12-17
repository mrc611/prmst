#!/bin/sh
# Run from the repository root. No client data is involved in installation.
set -eu
env_dir=${CRM_IMPORT_ENV:-.venv-import}
if [ ! -x "$env_dir/bin/python" ]; then
  uv venv --python 3.12 "$env_dir"
fi
uv pip install --python "$env_dir/bin/python" --only-binary :all: -r cmd/api/import-requirements.txt
for lang in rus eng; do
  case "$lang" in
    rus) checksum=e16e5e036cce1d9ec2b00063cf8b54472625b9e14d893a169e2b0dedeb4df225 ;;
    eng) checksum=7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2 ;;
  esac
  path="$env_dir/$lang.traineddata"
  if [ ! -f "$path" ]; then
    curl -fsSL --retry 2 -o "$path" "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/$lang.traineddata"
  fi
  "$env_dir/bin/python" -c 'import hashlib,sys,pathlib
if hashlib.sha256(pathlib.Path(sys.argv[1]).read_bytes()).hexdigest()!=sys.argv[2]:
    sys.exit("OCR model checksum mismatch")' "$path" "$checksum"
done
