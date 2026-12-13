import React, { useState } from "react";
import type { AlertRecord, EdgeNode } from "../types";

interface AlertFeedProps {
  alerts: AlertRecord[];
  nodes: EdgeNode[];
  onRefresh: () => void;
  onCreateAlert: (payload: {
    edge_node_id: number;
    label: string;
    confidence: number;
    latency_ms: number;
    operator_note: string;
  }) => Promise<void>;
  onUpdateAlert: (
    id: number,
    payload: { status: "open" | "acknowledged" | "resolved"; operator_note: string }
  ) => Promise<void>;
  onDeleteAlert: (id: number) => Promise<void>;
}

export const AlertFeed: React.FC<AlertFeedProps> = ({
  alerts,
  nodes,
  onRefresh,
  onCreateAlert,
  onUpdateAlert,
  onDeleteAlert,
}) => {
  const [selectedNodeId, setSelectedNodeId] = useState<number>(
    nodes[0]?.id ?? 1
  );
  const [manualLabel, setManualLabel] = useState("manual_inspection");
  const [manualNote, setManualNote] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  const handleLogIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = nodes.some((n) => n.id === selectedNodeId)
      ? selectedNodeId
      : nodes[0]?.id;
    if (!targetId) return;

    await onCreateAlert({
      edge_node_id: targetId,
      label: manualLabel,
      confidence: 0.95,
      latency_ms: 12.0,
      operator_note: manualNote,
    });
    setManualNote("");
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h3>Anomaly Incident Log (CRUD)</h3>
          <p className="panel-sub">
            Triage, annotate, resolve, or log incidents in SQLite
          </p>
        </div>
        <button type="button" className="refresh-btn" onClick={onRefresh}>
          Sync DB
        </button>
      </div>

      {nodes.length > 0 && (
        <form onSubmit={handleLogIncident} className="crud-form">
          <div className="form-row-2">
            <select
              value={selectedNodeId}
              onChange={(e) => setSelectedNodeId(Number(e.target.value))}
            >
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.node_key} ({n.name})
                </option>
              ))}
            </select>
            <select
              value={manualLabel}
              onChange={(e) => setManualLabel(e.target.value)}
            >
              <option value="manual_inspection">manual_inspection</option>
              <option value="fire_plume">fire_plume</option>
              <option value="thermal_hotspot">thermal_hotspot</option>
            </select>
          </div>
          <div className="inline-save-form">
            <input
              type="text"
              placeholder="Incident note (optional)"
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
            />
            <button type="submit" className="primary-btn small">
              + Log Alert
            </button>
          </div>
        </form>
      )}

      <div className="entity-list">
        {alerts.length === 0 ? (
          <div className="empty-alerts">
            No persisted alerts yet. High-confidence detections appear here
            automatically.
          </div>
        ) : (
          alerts.map((a) => (
            <div key={a.id} className="entity-item column">
              <div className="alert-top-row">
                <div className="entity-title-row">
                  <span className={`tag ${a.label}`}>{a.label}</span>
                  <strong className="mono">{a.node_key}</strong>
                  <span className="mono">
                    {(a.confidence * 100).toFixed(0)}%
                  </span>
                </div>
                <span className={`status-badge ${a.status}`}>
                  {a.status.toUpperCase()}
                </span>
              </div>

              <div className="entity-submeta">
                {new Date(a.created_at * 1000).toLocaleTimeString()} • Latency{" "}
                {a.latency_ms.toFixed(1)} ms
                {a.acknowledged_by_username
                  ? ` • Updated by @${a.acknowledged_by_username}`
                  : ""}
              </div>

              {editingId === a.id ? (
                <div className="inline-save-form">
                  <input
                    type="text"
                    value={noteDraft}
                    placeholder="Add operator triage note..."
                    onChange={(e) => setNoteDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className="primary-btn small"
                    onClick={async () => {
                      await onUpdateAlert(a.id, {
                        status: a.status,
                        operator_note: noteDraft,
                      });
                      setEditingId(null);
                    }}
                  >
                    Save
                  </button>
                </div>
              ) : (
                a.operator_note && (
                  <div className="operator-note">Note: {a.operator_note}</div>
                )
              )}

              <div className="entity-actions">
                {a.status === "open" && (
                  <button
                    type="button"
                    className="preset-btn"
                    onClick={() =>
                      onUpdateAlert(a.id, {
                        status: "acknowledged",
                        operator_note: a.operator_note,
                      })
                    }
                  >
                    Acknowledge
                  </button>
                )}
                {a.status !== "resolved" && (
                  <button
                    type="button"
                    className="preset-btn"
                    onClick={() =>
                      onUpdateAlert(a.id, {
                        status: "resolved",
                        operator_note: a.operator_note,
                      })
                    }
                  >
                    Resolve
                  </button>
                )}
                <button
                  type="button"
                  className="preset-btn"
                  onClick={() => {
                    setEditingId(editingId === a.id ? null : a.id);
                    setNoteDraft(a.operator_note);
                  }}
                >
                  Note
                </button>
                <button
                  type="button"
                  className="danger-btn"
                  onClick={() => onDeleteAlert(a.id)}
                >
                  Delete
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};