export interface User {
  id: number;
  username: string;
  email: string;
  role: string;
  created_at: number;
}

export interface EdgeNode {
  id: number;
  node_key: string;
  name: string;
  location: string;
  is_active: number;
  alert_threshold: number;
  owner_id: number;
  owner_username: string;
  created_at: number;
}

export interface ChannelProfile {
  id: number;
  name: string;
  packet_loss_pct: number;
  simulated_delay_ms: number;
  confidence_threshold: number;
  is_active: number;
  created_by: number;
  creator_username: string;
  updated_at: number;
}

export interface AlertRecord {
  id: number;
  edge_node_id: number;
  node_key: string;
  node_name: string;
  label: string;
  confidence: number;
  latency_ms: number;
  status: "open" | "acknowledged" | "resolved";
  operator_note: string;
  acknowledged_by: number | null;
  acknowledged_by_username: string | null;
  created_at: number;
}

export interface BoundingBox {
  label: string;
  confidence: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NetworkSimConfig {
  packet_loss_pct: number;
  simulated_delay_ms: number;
  confidence_threshold: number;
}

export interface FrameUpdateMsg {
  type: "frame_update";
  node_id: string;
  seq_id: number;
  e2e_latency_ms: number;
  snr_db: number;
  bandwidth_kbps: number;
  edge_fps: number;
  queue_depth: number;
  dropped_total: number;
  received_total: number;
  boxes: BoundingBox[];
  image_b64?: string | null;
}

export interface PacketDropMsg {
  type: "packet_drop";
  node_id: string;
  seq_id: number;
  dropped_total: number;
  received_total: number;
}

export interface ConfigUpdateMsg {
  type: "config_update";
  config: NetworkSimConfig;
}

export interface NodesChangedMsg {
  type: "nodes_changed";
}

export type StreamMessage =
  | FrameUpdateMsg
  | PacketDropMsg
  | ConfigUpdateMsg
  | NodesChangedMsg;

export interface LatencyPoint {
  seq: number;
  latency: number;
  snr: number;
  nodeId: string;
}