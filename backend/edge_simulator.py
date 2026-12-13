import asyncio
import base64
import hashlib
import math
import random
import time
import cv2
import httpx
import numpy as np

BACKEND_INGEST_URL = "http://127.0.0.1:8000/api/ingest"
ACTIVE_NODES_URL = "http://127.0.0.1:8000/api/nodes/active-keys"


def encode_frame_b64(frame_bgr: np.ndarray) -> str:
    resized = cv2.resize(frame_bgr, (480, 270))
    ok, buf = cv2.imencode(".jpg", resized, [int(cv2.IMWRITE_JPEG_QUALITY), 65])
    if not ok:
        return ""
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


class LaptopWebcamNode:
    """Streams real laptop front camera video and detects bright/warm objects."""

    def __init__(self, node_key: str) -> None:
        self.node_key = node_key
        self.seq_id = 0
        self.cap = cv2.VideoCapture(0)
        if self.cap.isOpened():
            print(f"[CAMERA] Laptop webcam connected to {node_key}!")
        else:
            print(f"[WARNING] Could not open webcam for {node_key}; using fallback visual.")

    def next_payload(self, t: float) -> dict:
        self.seq_id += 1
        boxes = []

        if self.cap.isOpened():
            ok, frame = self.cap.read()
        else:
            ok, frame = False, None

        if ok and frame is not None:
            frame = cv2.flip(frame, 1)  # Mirror view for natural webcam feel
            hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
            # Detect bright warm/red/orange light sources (phone screen, lighter, red object)
            mask1 = cv2.inRange(hsv, (0, 120, 160), (25, 255, 255))
            mask2 = cv2.inRange(hsv, (165, 120, 160), (180, 255, 255))
            mask = cv2.bitwise_or(mask1, mask2)
            contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

            fh, fw = frame.shape[:2]
            for cnt in sorted(contours, key=cv2.contourArea, reverse=True)[:2]:
                area = cv2.contourArea(cnt)
                if area > 900:
                    x, y, w, h = cv2.boundingRect(cnt)
                    conf = min(0.98, round(0.72 + (area / (fw * fh)) * 2.5, 2))
                    boxes.append(
                        {
                            "label": "fire_plume" if conf >= 0.82 else "thermal_hotspot",
                            "confidence": conf,
                            "x": round(x / fw, 3),
                            "y": round(y / fh, 3),
                            "w": round(w / fw, 3),
                            "h": round(h / fh, 3),
                        }
                    )
            image_b64 = encode_frame_b64(frame)
        else:
            fallback = np.zeros((270, 480, 3), dtype=np.uint8)
            cv2.putText(fallback, "WEBCAM UNAVAILABLE", (110, 140), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (100, 180, 255), 2)
            image_b64 = encode_frame_b64(fallback)

        snr_db = round(21.5 + random.uniform(-0.8, 0.8), 1)
        return {
            "node_id": self.node_key,
            "seq_id": self.seq_id,
            "timestamp_ms": time.time() * 1000.0,
            "snr_db": snr_db,
            "bandwidth_kbps": round(snr_db * 44.0, 1),
            "edge_fps": 15.0,
            "boxes": boxes,
            "image_b64": image_b64,
        }

    def release(self) -> None:
        if self.cap.isOpened():
            self.cap.release()


class VirtualThermalNode:
    """Simulates a secondary thermal sensor with a live colored heat-map feed."""

    def __init__(self, node_key: str) -> None:
        self.node_key = node_key
        digest = int(hashlib.md5(node_key.encode()).hexdigest()[:6], 16)
        self.phase = (digest % 360) * (math.pi / 180.0)
        self.seq_id = 0

    def next_payload(self, t: float) -> dict:
        self.seq_id += 1
        angle = t * 1.4 + self.phase

        x1 = 0.35 + 0.22 * math.cos(angle)
        y1 = 0.35 + 0.18 * math.sin(angle * 1.3)
        conf1 = round(0.78 + 0.18 * math.sin(t * 0.8 + self.phase), 2)

        boxes = [
            {
                "label": "fire_plume" if conf1 > 0.85 else "smoke_region",
                "confidence": min(0.99, max(0.45, conf1)),
                "x": round(x1, 3),
                "y": round(y1, 3),
                "w": 0.18,
                "h": 0.22,
            }
        ]

        # Build synthetic thermal sensor image matching the heat signature
        grid = np.zeros((135, 240), dtype=np.uint8)
        cx = int((x1 + 0.09) * 240)
        cy = int((y1 + 0.11) * 135)
        cv2.circle(grid, (cx, cy), 34, 140, -1)
        cv2.circle(grid, (cx, cy), 18, 235, -1)
        grid = cv2.GaussianBlur(grid, (31, 31), 0)
        noise = np.random.randint(10, 38, (135, 240), dtype=np.uint8)
        thermal_bgr = cv2.applyColorMap(cv2.add(grid, noise), cv2.COLORMAP_INFERNO)

        snr_db = round(18.0 + 6.0 * math.sin(t * 0.3 + self.phase) + random.uniform(-1.2, 1.2), 1)
        return {
            "node_id": self.node_key,
            "seq_id": self.seq_id,
            "timestamp_ms": time.time() * 1000.0,
            "snr_db": snr_db,
            "bandwidth_kbps": round(max(120.0, snr_db * 42.5), 1),
            "edge_fps": 15.0,
            "boxes": boxes,
            "image_b64": encode_frame_b64(thermal_bgr),
        }


async def run_simulator() -> None:
    nodes_map: dict[str, LaptopWebcamNode | VirtualThermalNode] = {}
    last_sync = 0.0
    print(f"Streaming live camera + thermal telemetry to {BACKEND_INGEST_URL}...")

    async with httpx.AsyncClient(timeout=2.0) as client:
        try:
            while True:
                now = time.time()
                if now - last_sync > 3.0:
                    last_sync = now
                    try:
                        resp = await client.get(ACTIVE_NODES_URL)
                        if resp.status_code == 200:
                            active_keys: list[str] = resp.json()
                            for key in active_keys:
                                if key not in nodes_map:
                                    if key == "edge-cam-01":
                                        nodes_map[key] = LaptopWebcamNode(key)
                                    else:
                                        nodes_map[key] = VirtualThermalNode(key)
                                        print(f"[+] Started thermal stream for: {key}")
                            for stale_key in list(nodes_map.keys()):
                                if stale_key not in active_keys:
                                    node = nodes_map.pop(stale_key)
                                    if isinstance(node, LaptopWebcamNode):
                                        node.release()
                                    print(f"[-] Stopped stream for: {stale_key}")
                    except Exception:
                        pass

                if nodes_map:
                    tasks = [
                        client.post(BACKEND_INGEST_URL, json=node.next_payload(now))
                        for node in nodes_map.values()
                    ]
                    await asyncio.gather(*tasks, return_exceptions=True)

                await asyncio.sleep(1.0 / 15.0)
        finally:
            for node in nodes_map.values():
                if isinstance(node, LaptopWebcamNode):
                    node.release()


if __name__ == "__main__":
    try:
        asyncio.run(run_simulator())
    except KeyboardInterrupt:
        print("\nCamera streams stopped.")
