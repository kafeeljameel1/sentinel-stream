import time
from contextlib import asynccontextmanager
import aiosqlite

DB_PATH = "sentinel_stream.db"


@asynccontextmanager
async def get_db():
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("PRAGMA foreign_keys = ON;")
        db.row_factory = aiosqlite.Row
        yield db


async def init_db(default_admin_hash: str) -> None:
    async with get_db() as db:
        await db.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'operator',
                created_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS edge_nodes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                node_key TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                location TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                alert_threshold REAL NOT NULL DEFAULT 0.82,
                owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS channel_profiles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                packet_loss_pct REAL NOT NULL DEFAULT 0.0,
                simulated_delay_ms INTEGER NOT NULL DEFAULT 0,
                confidence_threshold REAL NOT NULL DEFAULT 0.5,
                is_active INTEGER NOT NULL DEFAULT 0,
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                updated_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS alerts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                edge_node_id INTEGER NOT NULL REFERENCES edge_nodes(id) ON DELETE CASCADE,
                label TEXT NOT NULL,
                confidence REAL NOT NULL,
                latency_ms REAL NOT NULL,
                status TEXT NOT NULL DEFAULT 'open',
                operator_note TEXT NOT NULL DEFAULT '',
                acknowledged_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at REAL NOT NULL
            );
            """
        )

        # Seed initial demo data if database is empty
        cursor = await db.execute("SELECT COUNT(*) AS cnt FROM users")
        row = await cursor.fetchone()
        if row["cnt"] == 0:
            now = time.time()
            cur = await db.execute(
                "INSERT INTO users (username, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)",
                ("admin", "admin@sentinel.local", default_admin_hash, "admin", now),
            )
            admin_id = cur.lastrowid

            await db.executemany(
                """
                INSERT INTO edge_nodes (node_key, name, location, is_active, alert_threshold, owner_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    ("edge-cam-01", "North Perimeter Optical", "Sector A - Gate 1", 1, 0.82, admin_id, now),
                    ("edge-cam-02", "Boiler Thermal Sensor", "Sector B - Plant 2", 1, 0.82, admin_id, now),
                ],
            )

            await db.executemany(
                """
                INSERT INTO channel_profiles (name, packet_loss_pct, simulated_delay_ms, confidence_threshold, is_active, created_by, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    ("Nominal Fiber Link", 0.0, 0, 0.50, 1, admin_id, now),
                    ("Congested Wi-Fi Mesh", 18.0, 140, 0.60, 0, admin_id, now),
                    ("Severe Rayleigh Fading", 48.0, 420, 0.75, 0, admin_id, now),
                ],
            )

        await db.commit()