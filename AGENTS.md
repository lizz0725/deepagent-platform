# Project Agent Instructions

## Local Web Service Management

- Manage the FastAPI web service through `scripts/web-service.sh`; do not start a second instance with `.venv/bin/python -m deepagent_app.web`.
- Use `scripts/web-service.sh start`, `stop`, `restart`, and `status` for lifecycle operations. Use `scripts/web-service.sh logs` (or `logs -f`) to inspect output.
- The script stores its PID and log files in the Git-ignored `.runtime/` directory and verifies process ownership before stopping anything. Do not kill an unknown process just because it uses port 8000.
- After starting or restarting, verify `scripts/web-service.sh status` and check that `http://127.0.0.1:8000/` and `http://127.0.0.1:8000/admin` respond successfully.
