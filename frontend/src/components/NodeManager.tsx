import React, { useState } from "react";
import type { EdgeNode } from "../types";

interface NodeManagerProps {
  nodes: EdgeNode[];
  onCreateNode: (payload: {
    node_key: string;
    name: string;
    location: string;
    is_active: boolean;
    alert_threshold: number;
  }) => Promise<string | null>;
  onUpdateNode: (
    id: number,
    payload: {
      name: string;
      location: string;
      is_active: boolean;
      alert_threshold: number;
    }
  ) => Promise<void>;
  onDeleteNode: (id: number) => Promise<void>;
}

export const NodeManager: React.FC<NodeManagerProps> = ({
  nodes,
  onCreateNode,
  onUpdateNode,
  onDeleteNode,
}) => {
  const [nodeKey, setNodeKey] = useState("");
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [threshold, setThreshold] = useState(0.82);
  const [err, setErr] = useState<string | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const errorMsg = await onCreateNode({
      node_key: nodeKey.trim(),
      name: name.trim(),
      location: location.trim(),
      is_active: true,
      alert_threshold: threshold,
    });
    if (errorMsg) {
      setErr(errorMsg);
    } else {
      setNodeKey("");
      setName("");
      setLocation("");
      setThreshold(0.82);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h3>Edge Sensor Registry (CRUD)</h3>
          <p className="panel-sub">
            Register, pause, tune thresholds, or delete nodes in SQLite
          </p>
        </div>
      </div>

      <form onSubmit={handleAdd} className="crud-form">
        <div className="form-row-2">
          <input
            type="text"
            required
            placeholder="Node Key (e.g., edge-cam-03)"
            value={nodeKey}
            onChange={(e) => setNodeKey(e.target.value)}
          />
          <input
            type="text"
            required
            placeholder="Display Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="form-row-2">
          <input
            type="text"
            required
            placeholder="Physical Location"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
          <div className="inline-thresh">
            <span>Alert ≥ {(threshold * 100).toFixed(0)}%</span>
            <input
              type="range"
              min={0.5}
              max={0.95}
              step={0.01}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
            />
          </div>
        </div>
        {err && <div className="error-banner">{err}</div>}
        <button type="submit" className="primary-btn small">
          + Register Edge Node
        </button>
      </form>

      <div className="entity-list">
        {nodes.map((node) => (
          <div key={node.id} className="entity-item">
            <div className="entity-main">
              <div className="entity-title-row">
                <strong className="mono">{node.node_key}</strong>
                <span
                  className={`badge ${node.is_active ? "active" : "paused"}`}
                >
                  {node.is_active ? "ACTIVE" : "PAUSED"}
                </span>
              </div>
              <div className="entity-meta">
                {node.name} • {node.location}
              </div>
              <div className="entity-submeta">
                Owner: @{node.owner_username} • Alert Threshold:{" "}
                {(node.alert_threshold * 100).toFixed(0)}%
              </div>
            </div>

            <div className="entity-actions">
              <button
                type="button"
                className="preset-btn"
                onClick={() =>
                  onUpdateNode(node.id, {
                    name: node.name,
                    location: node.location,
                    is_active: !node.is_active,
                    alert_threshold: node.alert_threshold,
                  })
                }
              >
                {node.is_active ? "Pause" : "Resume"}
              </button>
              <button
                type="button"
                className="preset-btn"
                title="Adjust alert threshold"
                onClick={() => {
                  const nextThresh =
                    node.alert_threshold >= 0.9 ? 0.75 : Number((node.alert_threshold + 0.05).toFixed(2));
                  onUpdateNode(node.id, {
                    name: node.name,
                    location: node.location,
                    is_active: Boolean(node.is_active),
                    alert_threshold: nextThresh,
                  });
                }}
              >
                Thresh +5%
              </button>
              <button
                type="button"
                className="danger-btn"
                onClick={() => onDeleteNode(node.id)}
              >
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};