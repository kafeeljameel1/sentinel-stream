import React from "react";
import type { LatencyPoint } from "../types";

interface LatencyChartProps {
  history: LatencyPoint[];
}

export const LatencyChart: React.FC<LatencyChartProps> = ({ history }) => {
  const width = 640;
  const height = 180;
  const padLeft = 42;
  const padRight = 14;
  const padTop = 16;
  const padBottom = 24;

  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxLatency = Math.max(100, ...history.map((d) => d.latency)) * 1.15;
  const avgLatency =
    history.length > 0
      ? history.reduce((acc, p) => acc + p.latency, 0) / history.length
      : 0;
  const peakLatency =
    history.length > 0 ? Math.max(...history.map((p) => p.latency)) : 0;

  const points = history.map((pt, idx) => {
    const x =
      padLeft +
      (history.length <= 1 ? 0 : (idx / (history.length - 1)) * plotW);
    const y = padTop + plotH - (pt.latency / maxLatency) * plotH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const polylineStr = points.join(" ");
  const areaStr =
    points.length > 1
      ? `${padLeft},${padTop + plotH} ${polylineStr} ${padLeft + plotW},${
          padTop + plotH
        }`
      : "";

  const strokeColor = avgLatency > 150 ? "#f87171" : "#38bdf8";

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h3>End-to-End Pipeline Latency (Rolling 60 Frames)</h3>
          <p className="panel-sub">
            Edge timestamp to WebSocket frame delivery
          </p>
        </div>
        <div className="chart-kpis">
          <div className="mini-kpi">
            <span>AVG</span>
            <strong>{avgLatency.toFixed(1)} ms</strong>
          </div>
          <div className="mini-kpi">
            <span>PEAK</span>
            <strong>{peakLatency.toFixed(1)} ms</strong>
          </div>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="latency-svg"
        role="img"
        aria-label="End-to-end latency time series chart"
      >
        <defs>
          <linearGradient id="latencyFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.32" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((ratio) => {
          const y = padTop + plotH * (1 - ratio);
          const val = Math.round(maxLatency * ratio);
          return (
            <g key={ratio}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#1e293b"
                strokeDasharray="4 4"
              />
              <text
                x={padLeft - 6}
                y={y + 4}
                textAnchor="end"
                fill="#64748b"
                fontSize="10"
                fontFamily="monospace"
              >
                {val}
              </text>
            </g>
          );
        })}

        {areaStr && <polygon points={areaStr} fill="url(#latencyFill)" />}

        {polylineStr && (
          <polyline
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.2"
            strokeLinejoin="round"
            points={polylineStr}
          />
        )}

        {history.length === 0 && (
          <text
            x={width / 2}
            y={height / 2}
            textAnchor="middle"
            fill="#64748b"
            fontSize="12"
          >
            Start edge_simulator.py to stream latency telemetry...
          </text>
        )}
      </svg>
    </div>
  );
};
