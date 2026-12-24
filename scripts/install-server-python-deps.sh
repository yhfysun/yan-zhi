#!/usr/bin/env bash
# 服务器侧 Web 文件/表格/PDF/Office 分析依赖。
# 用法（Linux 服务器 root 执行）：
#   bash scripts/install-server-python-deps.sh
# 可通过 YZ_SERVER_PYTHON_VENV 指定 venv 路径，默认落在共享目录，不随 release 覆盖。
set -euo pipefail

VENV="${YZ_SERVER_PYTHON_VENV:-/opt/yan-zhi-server/shared/python-venv}"

if ! python3 -m venv "$VENV"; then
  echo "创建 venv 失败。Ubuntu/Debian 请先安装 python3.10-venv（或对应版本的 python3-venv）。" >&2
  exit 1
fi

"$VENV/bin/python" -m pip install --upgrade --no-cache-dir pip wheel
"$VENV/bin/python" -m pip install --no-cache-dir \
  pandas==2.3.3 \
  numpy==2.2.6 \
  openpyxl==3.1.5 \
  xlsxwriter==3.3.7 \
  Pillow==12.3.0 \
  python-docx==1.2.0 \
  python-pptx==1.0.2 \
  pypdf==7.4.2 \
  pdfplumber==0.11.10 \
  reportlab==5.1.0 \
  lxml==6.2.1 \
  matplotlib==3.10.9 \
  PyMuPDF==1.28.2 \
  edge-tts==7.0.0

if [ "$(id -u)" = "0" ] && id yanzhi >/dev/null 2>&1; then
  chown -R yanzhi:yanzhi "$VENV"
fi

"$VENV/bin/python" - <<'PY'
import pandas, numpy, openpyxl, xlsxwriter, PIL, docx, pptx
import pypdf, pdfplumber, reportlab, lxml, matplotlib, fitz

print("Web Python deps OK:", "pandas", pandas.__version__, "numpy", numpy.__version__)
PY
