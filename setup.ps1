# SafeWalk one-time setup for Windows PowerShell:  .\setup.ps1
# (If scripts are blocked:  Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass)
$ErrorActionPreference = "Stop"
if (-not (Test-Path .venv)) { python -m venv .venv }
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env; Write-Host "Created .env: open it to add optional keys (Twilio, Groq, SMTP)." }
python init_db.py
Write-Host "`nSetup done. Run the tests:  python -m pytest -q`nStart the app:    python app.py   then open http://127.0.0.1:5000"
