import asyncio
import json
import random
import time
from contextlib import asynccontextmanager
from typing import List, Optional, Set

import aiosqlite
from fastapi import Depends, FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from auth import (
    create_access_token,
    decode_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from database import get_db, init_db


# --- Pydantic Schemas ---
class UserRegister(BaseModel):
    username: str = Field(min_length=3, max_length=32, pattern=r"^[a-zA-Z0-9_-]+$")
    email: str = Field(min_length=5, max_length=120)
    password: str = Field(min_length=6, max_length=128)


class UserLogin(BaseModel):
    username: str
    password: str


class EdgeNodeCreate(BaseModel):
    node_key: str = Field(min_length=3, max_length=40, pattern=r"^[a-zA-Z0-9_-]+$")
    name: str = Field(min_length=2, max_length=80)
    location: str = Field(min_length=2, max_length=100)
    is_active: bool = True
    alert_threshold: float = Field(default=0.82, ge=0.1, le=0.99)


class EdgeNodeUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    location: str = Field(min_length=2, max_length=100)
    is_active: bool
    alert_threshold: float = Field(ge=0.1, le=0.99)


class ChannelProfileCreate(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    packet_loss_pct: float = Field(default=0.0, ge=0.0, le=80.0)
    simulated_delay_ms: int = Field(default=0, ge=0, le=1000)
    confidence_threshold: float = Field(default=0.5, ge=0.1, le=0.95)
    is_active: bool = False


class ChannelProfileUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    packet_loss_pct: float = Field(ge=0.0, le=80.0)
    simulated_delay_ms: int = Field(ge=0, le=1000)
    confidence_threshold: float = Field(ge=0.1, le=0.95)
    is_active: bool = False


class NetworkSimConfig(BaseModel):
    packet_loss_pct: float = Field(default=0.0, ge=0.0, le=80.0)
    simulated_delay_ms: int = Field(default=0, ge=0, le=1000)
    confidence_threshold: float = Field(default=0.5, ge=0.1, le=0.95)


class AlertCreate(BaseModel):
    edge_node_id: int
    label: str = Field(min_length=2, max_length=50)
    confidence: float = Field(ge=0.1, le=1.0)
    latency_ms: float = Field(default=15.0, ge=0.0)
    operator_note: str = Field(default="", max_length=250)


class AlertUpdate(BaseModel):
    status: str = Field(pattern=r"^(open|acknowledged|resolved)$")
    operator_note: str = Field(default="", max_length=250)


class BoundingBox(BaseModel):
    label: str
    confidence: float
    x: float
    y: float
    w: float
    h: float


class EdgeFramePayload(BaseModel):
    node_id: str
    seq_id: int
    timestamp_ms: float
    snr_db: float
    bandwidth_kbps: float
    edge_fps: float
    boxes: List[BoundingBox] = []
    image_b64: Optional[str] = None


class ConnectionManager:
    def __init__(self) -> None:
        self.active_connections: Set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active_connections.add(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        self.active_connections.discard(websocket)

    async def broadcast(self, message: dict) -> None:
        if not self.active_connections:
            return
        payload = json.dumps(message)
        stale: List[WebSocket] = []
        for ws in self.active_connections:
            try:
                await ws.send_text(payload)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self.disconnect(ws)


frame_queue: asyncio.Queue = asyncio.Queue(maxsize=200)
ws_manager = ConnectionManager()
sim_config = NetworkSimConfig()
metrics = {
    "received_frames": 0,
    "dropped_frames": 0,
    "last_alert_by_node": {},
}


async def load_active_profile_into_runtime() -> None:
    global sim_config
    async with get_db() as db:
        cursor = await db.execute(
            """
            SELECT packet_loss_pct, simulated_delay_ms, confidence_threshold
            FROM channel_profiles
            WHERE is_active = 1
            ORDER BY updated_at DESC LIMIT 1
            """
        )
        row = await cursor.fetchone()
        if row:
            sim_config = NetworkSimConfig(
                packet_loss_pct=row["packet_loss_pct"],
                simulated_delay_ms=row["simulated_delay_ms"],
                confidence_threshold=row["confidence_threshold"],
            )


async def stream_worker() -> None:
    while True:
        payload: EdgeFramePayload = await frame_queue.get()
        try:
            # Verify node exists and is active in SQLite
            async with get_db() as db:
                cursor = await db.execute(
                    "SELECT id, is_active, alert_threshold FROM edge_nodes WHERE node_key = ?",
                    (payload.node_id,),
                )
                node_row = await cursor.fetchone()

            if node_row is None or not node_row["is_active"]:
                continue

            # 1. Simulate wireless packet loss
            if random.random() * 100.0 < sim_config.packet_loss_pct:
                metrics["dropped_frames"] += 1
                await ws_manager.broadcast(
                    {
                        "type": "packet_drop",
                        "node_id": payload.node_id,
                        "seq_id": payload.seq_id,
                        "dropped_total": metrics["dropped_frames"],
                        "received_total": metrics["received_frames"],
                    }
                )
                continue

            # 2. Simulate propagation delay
            if sim_config.simulated_delay_ms > 0:
                await asyncio.sleep(sim_config.simulated_delay_ms / 1000.0)

            # 3. Filter boxes by global confidence threshold
            filtered_boxes = [
                b.model_dump()
                for b in payload.boxes
                if b.confidence >= sim_config.confidence_threshold
            ]

            now_ms = time.time() * 1000.0
            e2e_latency_ms = max(1.0, round(now_ms - payload.timestamp_ms, 2))

            # 4. Persist alert linked to edge_nodes.id if confidence >= node's alert_threshold
            node_thresh = float(node_row["alert_threshold"])
            high_conf = [b for b in filtered_boxes if b["confidence"] >= node_thresh]
            last_ts = metrics["last_alert_by_node"].get(payload.node_id, 0.0)

            if high_conf and (time.time() - last_ts > 4.0):
                metrics["last_alert_by_node"][payload.node_id] = time.time()
                top_box = high_conf[0]
                async with get_db() as db:
                    await db.execute(
                        """
                        INSERT INTO alerts (edge_node_id, label, confidence, latency_ms, status, operator_note, created_at)
                        VALUES (?, ?, ?, ?, 'open', '', ?)
                        """,
                        (
                            node_row["id"],
                            top_box["label"],
                            top_box["confidence"],
                            e2e_latency_ms,
                            time.time(),
                        ),
                    )
                    await db.commit()

            # 5. Broadcast telemetry frame
            await ws_manager.broadcast(
                {
                    "type": "frame_update",
                    "node_id": payload.node_id,
                    "seq_id": payload.seq_id,
                    "e2e_latency_ms": e2e_latency_ms,
                    "snr_db": payload.snr_db,
                    "bandwidth_kbps": payload.bandwidth_kbps,
                    "edge_fps": payload.edge_fps,
                    "queue_depth": frame_queue.qsize(),
                    "dropped_total": metrics["dropped_frames"],
                    "received_total": metrics["received_frames"],
                    "boxes": filtered_boxes,
                    "image_b64": payload.image_b64,
                }
            )
        finally:
            frame_queue.task_done()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db(hash_password("admin123"))
    await load_active_profile_into_runtime()
    worker_task = asyncio.create_task(stream_worker())
    yield
    worker_task.cancel()
    try:
        await worker_task
    except asyncio.CancelledError:
        pass


app = FastAPI(title="SentinelStream Relational Full-Stack API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ==========================================
# 1. AUTHENTICATION ENDPOINTS (users table)
# ==========================================
@app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
async def register_user(body: UserRegister):
    pw_hash = hash_password(body.password)
    now = time.time()
    async with get_db() as db:
        try:
            cur = await db.execute(
                "INSERT INTO users (username, email, password_hash, role, created_at) VALUES (?, ?, ?, 'operator', ?)",
                (body.username.strip(), body.email.strip().lower(), pw_hash, now),
            )
            await db.commit()
            user_id = cur.lastrowid
        except aiosqlite.IntegrityError:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Username or email is already registered",
            )

        cursor = await db.execute(
            "SELECT id, username, email, role, created_at FROM users WHERE id = ?",
            (user_id,),
        )
        user = dict(await cursor.fetchone())

    token = create_access_token(user["id"], user["username"])
    return {"access_token": token, "token_type": "bearer", "user": user}


@app.post("/api/auth/login")
async def login_user(body: UserLogin):
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT id, username, email, password_hash, role, created_at FROM users WHERE username = ?",
            (body.username.strip(),),
        )
        row = await cursor.fetchone()

    if row is None or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    user = {
        "id": row["id"],
        "username": row["username"],
        "email": row["email"],
        "role": row["role"],
        "created_at": row["created_at"],
    }
    token = create_access_token(user["id"], user["username"])
    return {"access_token": token, "token_type": "bearer", "user": user}


@app.get("/api/auth/me")
async def get_me(current_user: dict = Depends(get_current_user)):
    return current_user


# ==========================================
# 2. EDGE NODES CRUD (edge_nodes table)
# ==========================================
@app.get("/api/nodes/active-keys")
async def get_active_node_keys():
    """Lightweight endpoint polled by edge_simulator.py to sync active sensor keys."""
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT node_key FROM edge_nodes WHERE is_active = 1 ORDER BY id ASC"
        )
        rows = await cursor.fetchall()
        return [r["node_key"] for r in rows]


@app.get("/api/nodes")
async def list_nodes(current_user: dict = Depends(get_current_user)):
    async with get_db() as db:
        cursor = await db.execute(
            """
            SELECT n.id, n.node_key, n.name, n.location, n.is_active, n.alert_threshold,
                   n.owner_id, n.created_at, u.username AS owner_username
            FROM edge_nodes n
            JOIN users u ON n.owner_id = u.id
            ORDER BY n.id ASC
            """
        )
        rows = await cursor.fetchall()
        return [dict(r) for r in rows]


@app.post("/api/nodes", status_code=status.HTTP_201_CREATED)
async def create_node(body: EdgeNodeCreate, current_user: dict = Depends(get_current_user)):
    now = time.time()
    async with get_db() as db:
        try:
            cur = await db.execute(
                """
                INSERT INTO edge_nodes (node_key, name, location, is_active, alert_threshold, owner_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    body.node_key.strip(),
                    body.name.strip(),
                    body.location.strip(),
                    1 if body.is_active else 0,
                    body.alert_threshold,
                    current_user["id"],
                    now,
                ),
            )
            await db.commit()
            new_id = cur.lastrowid
        except aiosqlite.IntegrityError:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Node key '{body.node_key}' already exists",
            )

        cursor = await db.execute(
            """
            SELECT n.*, u.username AS owner_username
            FROM edge_nodes n JOIN users u ON n.owner_id = u.id
            WHERE n.id = ?
            """,
            (new_id,),
        )
        created = dict(await cursor.fetchone())

    await ws_manager.broadcast({"type": "nodes_changed"})
    return created


@app.put("/api/nodes/{node_id}")
async def update_node(
    node_id: int, body: EdgeNodeUpdate, current_user: dict = Depends(get_current_user)
):
    async with get_db() as db:
        cur = await db.execute(
            """
            UPDATE edge_nodes
            SET name = ?, location = ?, is_active = ?, alert_threshold = ?
            WHERE id = ?
            """,
            (
                body.name.strip(),
                body.location.strip(),
                1 if body.is_active else 0,
                body.alert_threshold,
                node_id,
            ),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Edge node not found")
        await db.commit()

        cursor = await db.execute(
            """
            SELECT n.*, u.username AS owner_username
            FROM edge_nodes n JOIN users u ON n.owner_id = u.id
            WHERE n.id = ?
            """,
            (node_id,),
        )
        updated = dict(await cursor.fetchone())

    await ws_manager.broadcast({"type": "nodes_changed"})
    return updated


@app.delete("/api/nodes/{node_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_node(node_id: int, current_user: dict = Depends(get_current_user)):
    async with get_db() as db:
        cur = await db.execute("DELETE FROM edge_nodes WHERE id = ?", (node_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Edge node not found")
        await db.commit()
    await ws_manager.broadcast({"type": "nodes_changed"})


# ==========================================
# 3. CHANNEL PROFILES CRUD (channel_profiles)
# ==========================================
@app.get("/api/profiles")
async def list_profiles(current_user: dict = Depends(get_current_user)):
    async with get_db() as db:
        cursor = await db.execute(
            """
            SELECT p.*, u.username AS creator_username
            FROM channel_profiles p
            JOIN users u ON p.created_by = u.id
            ORDER BY p.id ASC
            """
        )
        rows = await cursor.fetchall()
        return [dict(r) for r in rows]


@app.post("/api/profiles", status_code=status.HTTP_201_CREATED)
async def create_profile(
    body: ChannelProfileCreate, current_user: dict = Depends(get_current_user)
):
    global sim_config
    now = time.time()
    async with get_db() as db:
        if body.is_active:
            await db.execute("UPDATE channel_profiles SET is_active = 0")

        cur = await db.execute(
            """
            INSERT INTO channel_profiles
            (name, packet_loss_pct, simulated_delay_ms, confidence_threshold, is_active, created_by, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                body.name.strip(),
                body.packet_loss_pct,
                body.simulated_delay_ms,
                body.confidence_threshold,
                1 if body.is_active else 0,
                current_user["id"],
                now,
            ),
        )
        await db.commit()
        new_id = cur.lastrowid

        cursor = await db.execute(
            """
            SELECT p.*, u.username AS creator_username
            FROM channel_profiles p JOIN users u ON p.created_by = u.id
            WHERE p.id = ?
            """,
            (new_id,),
        )
        created = dict(await cursor.fetchone())

    if body.is_active:
        sim_config = NetworkSimConfig(
            packet_loss_pct=body.packet_loss_pct,
            simulated_delay_ms=body.simulated_delay_ms,
            confidence_threshold=body.confidence_threshold,
        )
        await ws_manager.broadcast({"type": "config_update", "config": sim_config.model_dump()})

    return created


@app.put("/api/profiles/{profile_id}")
async def update_profile(
    profile_id: int, body: ChannelProfileUpdate, current_user: dict = Depends(get_current_user)
):
    global sim_config
    now = time.time()
    async with get_db() as db:
        if body.is_active:
            await db.execute("UPDATE channel_profiles SET is_active = 0")

        cur = await db.execute(
            """
            UPDATE channel_profiles
            SET name = ?, packet_loss_pct = ?, simulated_delay_ms = ?,
                confidence_threshold = ?, is_active = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                body.name.strip(),
                body.packet_loss_pct,
                body.simulated_delay_ms,
                body.confidence_threshold,
                1 if body.is_active else 0,
                now,
                profile_id,
            ),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Channel profile not found")
        await db.commit()

        cursor = await db.execute(
            """
            SELECT p.*, u.username AS creator_username
            FROM channel_profiles p JOIN users u ON p.created_by = u.id
            WHERE p.id = ?
            """,
            (profile_id,),
        )
        updated = dict(await cursor.fetchone())

    if body.is_active:
        sim_config = NetworkSimConfig(
            packet_loss_pct=body.packet_loss_pct,
            simulated_delay_ms=body.simulated_delay_ms,
            confidence_threshold=body.confidence_threshold,
        )
        await ws_manager.broadcast({"type": "config_update", "config": sim_config.model_dump()})

    return updated


@app.delete("/api/profiles/{profile_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_profile(profile_id: int, current_user: dict = Depends(get_current_user)):
    async with get_db() as db:
        cur = await db.execute("DELETE FROM channel_profiles WHERE id = ?", (profile_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Channel profile not found")
        await db.commit()


# ==========================================
# 4. ALERTS CRUD (alerts table)
# ==========================================
@app.get("/api/alerts")
async def list_alerts(limit: int = 20, current_user: dict = Depends(get_current_user)):
    async with get_db() as db:
        cursor = await db.execute(
            """
            SELECT a.id, a.edge_node_id, n.node_key, n.name AS node_name,
                   a.label, a.confidence, a.latency_ms, a.status,
                   a.operator_note, a.acknowledged_by,
                   u.username AS acknowledged_by_username, a.created_at
            FROM alerts a
            JOIN edge_nodes n ON a.edge_node_id = n.id
            LEFT JOIN users u ON a.acknowledged_by = u.id
            ORDER BY a.id DESC
            LIMIT ?
            """,
            (limit,),
        )
        rows = await cursor.fetchall()
        return [dict(r) for r in rows]


@app.post("/api/alerts", status_code=status.HTTP_201_CREATED)
async def create_manual_alert(
    body: AlertCreate, current_user: dict = Depends(get_current_user)
):
    now = time.time()
    async with get_db() as db:
        # Ensure foreign key target edge_node_id exists
        node_cur = await db.execute("SELECT id FROM edge_nodes WHERE id = ?", (body.edge_node_id,))
        if await node_cur.fetchone() is None:
            raise HTTPException(status_code=404, detail="Target edge_node_id does not exist")

        cur = await db.execute(
            """
            INSERT INTO alerts (edge_node_id, label, confidence, latency_ms, status, operator_note, acknowledged_by, created_at)
            VALUES (?, ?, ?, ?, 'open', ?, ?, ?)
            """,
            (
                body.edge_node_id,
                body.label.strip(),
                body.confidence,
                body.latency_ms,
                body.operator_note.strip(),
                current_user["id"],
                now,
            ),
        )
        await db.commit()
        new_id = cur.lastrowid

        cursor = await db.execute(
            """
            SELECT a.*, n.node_key, n.name AS node_name, u.username AS acknowledged_by_username
            FROM alerts a
            JOIN edge_nodes n ON a.edge_node_id = n.id
            LEFT JOIN users u ON a.acknowledged_by = u.id
            WHERE a.id = ?
            """,
            (new_id,),
        )
        return dict(await cursor.fetchone())


@app.put("/api/alerts/{alert_id}")
async def update_alert(
    alert_id: int, body: AlertUpdate, current_user: dict = Depends(get_current_user)
):
    async with get_db() as db:
        cur = await db.execute(
            """
            UPDATE alerts
            SET status = ?, operator_note = ?, acknowledged_by = ?
            WHERE id = ?
            """,
            (body.status, body.operator_note.strip(), current_user["id"], alert_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Alert record not found")
        await db.commit()

        cursor = await db.execute(
            """
            SELECT a.*, n.node_key, n.name AS node_name, u.username AS acknowledged_by_username
            FROM alerts a
            JOIN edge_nodes n ON a.edge_node_id = n.id
            LEFT JOIN users u ON a.acknowledged_by = u.id
            WHERE a.id = ?
            """,
            (alert_id,),
        )
        return dict(await cursor.fetchone())


@app.delete("/api/alerts/{alert_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_alert(alert_id: int, current_user: dict = Depends(get_current_user)):
    async with get_db() as db:
        cur = await db.execute("DELETE FROM alerts WHERE id = ?", (alert_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Alert record not found")
        await db.commit()


# ==========================================
# 5. TELEMETRY INGEST & LIVE WEBSOCKET STREAM
# ==========================================
@app.post("/api/ingest", status_code=202)
async def ingest_frame(payload: EdgeFramePayload):
    metrics["received_frames"] += 1
    if frame_queue.full():
        try:
            frame_queue.get_nowait()
            frame_queue.task_done()
            metrics["dropped_frames"] += 1
        except asyncio.QueueEmpty:
            pass
    await frame_queue.put(payload)
    return {"status": "queued", "queue_depth": frame_queue.qsize()}


@app.post("/api/config")
async def update_live_config(
    new_config: NetworkSimConfig, current_user: dict = Depends(get_current_user)
):
    global sim_config
    sim_config = new_config
    await ws_manager.broadcast({"type": "config_update", "config": sim_config.model_dump()})
    return sim_config


@app.websocket("/ws/stream")
async def websocket_endpoint(websocket: WebSocket, token: Optional[str] = Query(default=None)):
    if not token or decode_access_token(token) is None:
        await websocket.close(code=1008)
        return

    await ws_manager.connect(websocket)
    await websocket.send_text(
        json.dumps({"type": "config_update", "config": sim_config.model_dump()})
    )
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)