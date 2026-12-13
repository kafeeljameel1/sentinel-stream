import { useCallback, useEffect, useRef, useState } from "react";
import "./App.css";
import { AlertFeed } from "./components/AlertFeed";
import { AuthScreen } from "./components/AuthScreen";
import { ControlPanel } from "./components/ControlPanel";
import { LatencyChart } from "./components/LatencyChart";
import { NodeManager } from "./components/NodeManager";
import { TelemetryCanvas } from "./components/TelemetryCanvas";
import type {
  AlertRecord,
  ChannelProfile,
  EdgeNode,
  FrameUpdateMsg,
  LatencyPoint,
  NetworkSimConfig,
  StreamMessage,
  User,
} from "./types";

const API_BASE = "http://127.0.0.1:8000";
const WS_BASE = "ws://127.0.0.1:8000/ws/stream";

export function App() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem("sentinel_token")
  );
  const [user, setUser] = useState<User | null>(() => {
    const raw = localStorage.getItem("sentinel_user");
    return raw ? JSON.parse(raw) : null;
  });

  const [activeTab, setActiveTab] = useState<"profiles" | "nodes" | "alerts">(
    "profiles"
  );
  const [wsStatus, setWsStatus] = useState<"connected" | "reconnecting">(
    "reconnecting"
  );

  const [nodes, setNodes] = useState<EdgeNode[]>([]);
  const [profiles, setProfiles] = useState<ChannelProfile[]>([]);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);

  const [framesByNode, setFramesByNode] = useState<
    Record<string, FrameUpdateMsg | null>
  >({});
  const [lastDropByNode, setLastDropByNode] = useState<
    Record<string, number | null>
  >({});
  const [totals, setTotals] = useState({
    received: 0,
    dropped: 0,
    queueDepth: 0,
  });
  const [latencyHistory, setLatencyHistory] = useState<LatencyPoint[]>([]);
  const [config, setConfig] = useState<NetworkSimConfig>({
    packet_loss_pct: 0,
    simulated_delay_ms: 0,
    confidence_threshold: 0.5,
  });

  const lastAlertFetchRef = useRef<number>(0);

  const handleLogout = useCallback(() => {
    localStorage.removeItem("sentinel_token");
    localStorage.removeItem("sentinel_user");
    setToken(null);
    setUser(null);
  }, []);

  const authFetch = useCallback(
    async (path: string, init?: RequestInit) => {
      const res = await fetch(`${API_BASE}${path}`, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(init?.headers || {}),
        },
      });
      if (res.status === 401) {
        handleLogout();
      }
      return res;
    },
    [token, handleLogout]
  );

  const refreshAllData = useCallback(async () => {
    if (!token) return;
    try {
      const [nodesRes, profRes, alertsRes] = await Promise.all([
        authFetch("/api/nodes"),
        authFetch("/api/profiles"),
        authFetch("/api/alerts?limit=20"),
      ]);
      if (nodesRes.ok) setNodes(await nodesRes.json());
      if (profRes.ok) setProfiles(await profRes.json());
      if (alertsRes.ok) setAlerts(await alertsRes.json());
    } catch {
      // Transient network error
    }
  }, [token, authFetch]);

  const fetchAlertsOnly = useCallback(async () => {
    if (!token) return;
    try {
      const res = await authFetch("/api/alerts?limit=20");
      if (res.ok) setAlerts(await res.json());
    } catch {
      // Ignore
    }
  }, [token, authFetch]);

  useEffect(() => {
    refreshAllData();
  }, [refreshAllData]);

  // Authenticated WebSocket stream
  useEffect(() => {
    if (!token) return;
    let ws: WebSocket | null = null;
    let reconnectTimer: number;
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      ws = new WebSocket(`${WS_BASE}?token=${encodeURIComponent(token)}`);

      ws.onopen = () => {
        if (!unmounted) setWsStatus("connected");
      };

      ws.onmessage = (event) => {
        const msg: StreamMessage = JSON.parse(event.data);

        if (msg.type === "config_update") {
          setConfig(msg.config);
          return;
        }

        if (msg.type === "nodes_changed") {
          refreshAllData();
          return;
        }

        if (msg.type === "packet_drop") {
          setLastDropByNode((prev) => ({
            ...prev,
            [msg.node_id]: msg.seq_id,
          }));
          setTotals((prev) => ({
            ...prev,
            received: msg.received_total,
            dropped: msg.dropped_total,
          }));
          return;
        }

        if (msg.type === "frame_update") {
          setFramesByNode((prev) => ({
            ...prev,
            [msg.node_id]: msg,
          }));

          setTotals({
            received: msg.received_total,
            dropped: msg.dropped_total,
            queueDepth: msg.queue_depth,
          });

          setLatencyHistory((prev) => {
            const next = [
              ...prev,
              {
                seq: msg.seq_id,
                latency: msg.e2e_latency_ms,
                snr: msg.snr_db,
                nodeId: msg.node_id,
              },
            ];
            return next.length > 60 ? next.slice(next.length - 60) : next;
          });

          const now = Date.now();
          if (msg.boxes.length > 0 && now - lastAlertFetchRef.current > 4200) {
            lastAlertFetchRef.current = now;
            fetchAlertsOnly();
          }
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setWsStatus("reconnecting");
        reconnectTimer = window.setTimeout(connect, 1500);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();
    return () => {
      unmounted = true;
      window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [token, refreshAllData, fetchAlertsOnly]);

  if (!token || !user) {
    return (
      <AuthScreen
        apiBase={API_BASE}
        onAuthenticated={(newToken, loggedUser) => {
          localStorage.setItem("sentinel_token", newToken);
          localStorage.setItem("sentinel_user", JSON.stringify(loggedUser));
          setToken(newToken);
          setUser(loggedUser);
        }}
      />
    );
  }

  // --- CRUD Handlers ---
  const handleLiveConfigChange = async (newCfg: NetworkSimConfig) => {
    setConfig(newCfg);
    await authFetch("/api/config", {
      method: "POST",
      body: JSON.stringify(newCfg),
    });
  };

  const handleCreateProfile = async (payload: {
    name: string;
    packet_loss_pct: number;
    simulated_delay_ms: number;
    confidence_threshold: number;
    is_active: boolean;
  }) => {
    await authFetch("/api/profiles", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    await refreshAllData();
  };

  const handleUpdateProfile = async (
    id: number,
    payload: {
      name: string;
      packet_loss_pct: number;
      simulated_delay_ms: number;
      confidence_threshold: number;
      is_active: boolean;
    }
  ) => {
    await authFetch(`/api/profiles/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    await refreshAllData();
  };

  const handleDeleteProfile = async (id: number) => {
    await authFetch(`/api/profiles/${id}`, { method: "DELETE" });
    await refreshAllData();
  };

  const handleCreateNode = async (payload: {
    node_key: string;
    name: string;
    location: string;
    is_active: boolean;
    alert_threshold: number;
  }): Promise<string | null> => {
    const res = await authFetch("/api/nodes", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = await res.json();
      return data.detail || "Failed to register node";
    }
    await refreshAllData();
    return null;
  };

  const handleUpdateNode = async (
    id: number,
    payload: {
      name: string;
      location: string;
      is_active: boolean;
      alert_threshold: number;
    }
  ) => {
    await authFetch(`/api/nodes/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    await refreshAllData();
  };

  const handleDeleteNode = async (id: number) => {
    await authFetch(`/api/nodes/${id}`, { method: "DELETE" });
    await refreshAllData();
  };

  const handleCreateAlert = async (payload: {
    edge_node_id: number;
    label: string;
    confidence: number;
    latency_ms: number;
    operator_note: string;
  }) => {
    await authFetch("/api/alerts", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    await fetchAlertsOnly();
  };

  const handleUpdateAlert = async (
    id: number,
    payload: { status: "open" | "acknowledged" | "resolved"; operator_note: string }
  ) => {
    await authFetch(`/api/alerts/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    await fetchAlertsOnly();
  };

  const handleDeleteAlert = async (id: number) => {
    await authFetch(`/api/alerts/${id}`, { method: "DELETE" });
    await fetchAlertsOnly();
  };

  const activeNodes = nodes.filter((n) => Boolean(n.is_active));
  const dropRate =
    totals.received > 0
      ? ((totals.dropped / totals.received) * 100).toFixed(1)
      : "0.0";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          <div>
            <h1>SentinelStream</h1>
            <span className="subtitle">
              Relational IoT Edge Telemetry & Incident Management
            </span>
          </div>
        </div>

        <div className="kpi-strip">
          <div className="kpi-box">
            <span className="kpi-label">STREAM</span>
            <span className={`status-pill ${wsStatus}`}>
              {wsStatus === "connected" ? "LIVE WS" : "RECONNECTING"}
            </span>
          </div>
          <div className="kpi-box">
            <span className="kpi-label">ACTIVE NODES</span>
            <span className="kpi-value">
              {activeNodes.length} / {nodes.length}
            </span>
          </div>
          <div className="kpi-box">
            <span className="kpi-label">DROPPED</span>
            <span className="kpi-value danger">
              {totals.dropped} ({dropRate}%)
            </span>
          </div>
          <div className="user-box">
            <span className="user-badge">@{user.username}</span>
            <button type="button" className="danger-btn" onClick={handleLogout}>
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="dashboard-grid">
        <section className="left-column">
          {activeNodes.length === 0 ? (
            <div className="panel empty-alerts">
              No active edge nodes. Open the <strong>Edge Nodes</strong> tab to
              register or resume a sensor stream.
            </div>
          ) : (
            <div className="canvas-grid">
              {activeNodes.map((node) => (
                <TelemetryCanvas
                  key={node.id}
                  nodeId={node.node_key}
                  nodeName={node.name}
                  nodeLocation={node.location}
                  latestFrame={framesByNode[node.node_key] || null}
                  lastDroppedSeq={lastDropByNode[node.node_key] || null}
                />
              ))}
            </div>
          )}

          <LatencyChart history={latencyHistory} />
        </section>

        <aside className="right-column">
          <div className="crud-nav">
            <button
              type="button"
              className={`tab-btn ${activeTab === "profiles" ? "active" : ""}`}
              onClick={() => setActiveTab("profiles")}
            >
              Channel Profiles ({profiles.length})
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === "nodes" ? "active" : ""}`}
              onClick={() => setActiveTab("nodes")}
            >
              Edge Nodes ({nodes.length})
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === "alerts" ? "active" : ""}`}
              onClick={() => setActiveTab("alerts")}
            >
              Alerts ({alerts.length})
            </button>
          </div>

          {activeTab === "profiles" && (
            <ControlPanel
              config={config}
              profiles={profiles}
              onLiveConfigChange={handleLiveConfigChange}
              onCreateProfile={handleCreateProfile}
              onUpdateProfile={handleUpdateProfile}
              onDeleteProfile={handleDeleteProfile}
            />
          )}

          {activeTab === "nodes" && (
            <NodeManager
              nodes={nodes}
              onCreateNode={handleCreateNode}
              onUpdateNode={handleUpdateNode}
              onDeleteNode={handleDeleteNode}
            />
          )}

          {activeTab === "alerts" && (
            <AlertFeed
              alerts={alerts}
              nodes={nodes}
              onRefresh={fetchAlertsOnly}
              onCreateAlert={handleCreateAlert}
              onUpdateAlert={handleUpdateAlert}
              onDeleteAlert={handleDeleteAlert}
            />
          )}
        </aside>
      </main>
    </div>
  );
}

export default App;