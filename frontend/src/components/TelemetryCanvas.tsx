import React, { useEffect, useRef } from "react";
import type { FrameUpdateMsg } from "../types";

interface TelemetryCanvasProps {
  nodeId: string;
  nodeName: string;
  nodeLocation: string;
  latestFrame: FrameUpdateMsg | null;
  lastDroppedSeq: number | null;
}

const LABEL_COLORS: Record<string, string> = {
  fire_plume: "#ef4444",
  smoke_region: "#38bdf8",
  thermal_hotspot: "#f59e0b",
};

export const TelemetryCanvas: React.FC<TelemetryCanvasProps> = ({
  nodeId,
  nodeName,
  nodeLocation,
  latestFrame,
  lastDroppedSeq,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<FrameUpdateMsg | null>(latestFrame);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dropFlashRef = useRef<{ seq: number; until: number } | null>(null);

  useEffect(() => {
    frameRef.current = latestFrame;
    if (latestFrame?.image_b64) {
      if (!imgRef.current) {
        imgRef.current = new Image();
      }
      imgRef.current.src = latestFrame.image_b64;
    }
  }, [latestFrame]);

  useEffect(() => {
    if (lastDroppedSeq !== null) {
      dropFlashRef.current = {
        seq: lastDroppedSeq,
        until: performance.now() + 450,
      };
    }
  }, [lastDroppedSeq]);

  useEffect(() => {
    let animId: number;

    const render = (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const W = canvas.width;
      const H = canvas.height;
      const frame = frameRef.current;

      ctx.fillStyle = "#070b12";
      ctx.fillRect(0, 0, W, H);

      // Draw live camera or thermal video frame if available
      if (
        imgRef.current &&
        imgRef.current.complete &&
        imgRef.current.naturalWidth > 0
      ) {
        ctx.drawImage(imgRef.current, 0, 0, W, H);
      }

      // Subtle tactical grid overlay
      ctx.strokeStyle = "rgba(56, 189, 248, 0.14)";
      ctx.lineWidth = 1;
      const step = 40;
      for (let x = step; x < W; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = step; y < H; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }

      // Draw detection bounding boxes on top of video
      if (frame && frame.boxes.length > 0) {
        frame.boxes.forEach((box) => {
          const bx = box.x * W;
          const by = box.y * H;
          const bw = box.w * W;
          const bh = box.h * H;
          const color = LABEL_COLORS[box.label] || "#10b981";

          ctx.fillStyle = `${color}22`;
          ctx.fillRect(bx, by, bw, bh);

          ctx.strokeStyle = color;
          ctx.lineWidth = 2.5;
          ctx.strokeRect(bx, by, bw, bh);

          const tag = `${box.label.toUpperCase()} ${(box.confidence * 100).toFixed(0)}%`;
          ctx.font = "700 11px ui-monospace, SFMono-Regular, Menlo, monospace";
          const textWidth = ctx.measureText(tag).width;
          const labelY = Math.max(18, by);

          ctx.fillStyle = color;
          ctx.fillRect(bx, labelY - 18, textWidth + 10, 18);

          ctx.fillStyle = "#05080f";
          ctx.fillText(tag, bx + 5, labelY - 5);
        });
      } else if (!frame) {
        ctx.fillStyle = "#94a3b8";
        ctx.font = "600 13px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.fillText("WAITING FOR CAMERA STREAM...", W / 2, H / 2);
        ctx.textAlign = "start";
      }

      // Packet drop flash
      if (dropFlashRef.current && now < dropFlashRef.current.until) {
        ctx.fillStyle = "rgba(239, 68, 68, 0.25)";
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = "#ef4444";
        ctx.fillRect(12, H - 34, 240, 22);
        ctx.fillStyle = "#ffffff";
        ctx.font = "700 11px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText(`PACKET DROPPED // SEQ #${dropFlashRef.current.seq}`, 20, H - 19);
      }

      // Top HUD bars
      ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
      ctx.fillRect(10, 10, 195, 24);
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "700 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(
        `${nodeId.toUpperCase()} | SEQ #${frame ? frame.seq_id : "---"}`,
        18,
        26
      );

      if (frame) {
        const hudRight = `SNR ${frame.snr_db.toFixed(1)}dB | ${frame.e2e_latency_ms.toFixed(0)}ms`;
        ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
        const rw = ctx.measureText(hudRight).width + 16;
        ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
        ctx.fillRect(W - rw - 10, 10, rw, 24);
        ctx.fillStyle = frame.e2e_latency_ms > 150 ? "#f87171" : "#34d399";
        ctx.fillText(hudRight, W - rw - 2, 26);
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [nodeId]);

  return (
    <div className="canvas-card">
      <div className="canvas-header-bar">
        <strong>{nodeName}</strong>
        <span>{nodeLocation}</span>
      </div>
      <canvas
        ref={canvasRef}
        width={560}
        height={310}
        className="telemetry-canvas"
      />
      <div className="canvas-footer">
        <span>
          Bandwidth:{" "}
          <strong>
            {latestFrame ? `${latestFrame.bandwidth_kbps.toFixed(0)} kbps` : "--"}
          </strong>
        </span>
        <span>
          Rate:{" "}
          <strong>
            {latestFrame ? `${latestFrame.edge_fps.toFixed(0)} FPS` : "--"}
          </strong>
        </span>
        <span>
          Detections:{" "}
          <strong>{latestFrame ? latestFrame.boxes.length : 0}</strong>
        </span>
      </div>
    </div>
  );
};
