# SentinelStream
Real-Time IoT Edge Telemetry & Incident Management Web Application built with FastAPI, SQLite, React, TypeScript, and HTML5 Canvas.

## How to Run Locally
1. **Backend:** `cd backend` -> `.\venv\Scripts\Activate.ps1` -> `uvicorn main:app --reload --port 8000`
2. **Frontend:** `cd frontend` -> `npm run dev`
3. **Camera Producer:** `cd backend` -> `.\venv\Scripts\Activate.ps1` -> `python edge_simulator.py`
