import React, { useState } from "react";
import type { ChannelProfile, NetworkSimConfig } from "../types";

interface ControlPanelProps {
  config: NetworkSimConfig;
  profiles: ChannelProfile[];
  onLiveConfigChange: (updated: NetworkSimConfig) => void;
  onCreateProfile: (payload: {
    name: string;
    packet_loss_pct: number;
    simulated_delay_ms: number;
    confidence_threshold: number;
    is_active: boolean;
  }) => Promise<void>;
  onUpdateProfile: (
    id: number,
    payload: {
      name: string;
      packet_loss_pct: number;
      simulated_delay_ms: number;
      confidence_threshold: number;
      is_active: boolean;
    }
  ) => Promise<void>;
  onDeleteProfile: (id: number) => Promise<void>;
}

export const ControlPanel: React.FC<ControlPanelProps> = ({
  config,
  profiles,
  onLiveConfigChange,
  onCreateProfile,
  onUpdateProfile,
  onDeleteProfile,
}) => {
  const [newProfileName, setNewProfileName] = useState("");

  const handleSlider = (field: keyof NetworkSimConfig, value: number) => {
    onLiveConfigChange({
      ...config,
      [field]: value,
    });
  };

  const handleSaveAsProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfileName.trim()) return;
    await onCreateProfile({
      name: newProfileName.trim(),
      packet_loss_pct: config.packet_loss_pct,
      simulated_delay_ms: config.simulated_delay_ms,
      confidence_threshold: config.confidence_threshold,
      is_active: true,
    });
    setNewProfileName("");
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h3>Channel Profiles & Live Fault Injection</h3>
          <p className="panel-sub">
            Tune live channel parameters or manage saved SQLite profiles
          </p>
        </div>
      </div>

      <div className="slider-group">
        <div className="slider-label-row">
          <label htmlFor="packet-loss">Simulated Packet Loss</label>
          <span className="mono-badge danger">
            {config.packet_loss_pct.toFixed(0)}%
          </span>
        </div>
        <input
          id="packet-loss"
          type="range"
          min={0}
          max={80}
          step={1}
          value={config.packet_loss_pct}
          onChange={(e) =>
            handleSlider("packet_loss_pct", Number(e.target.value))
          }
        />
      </div>

      <div className="slider-group">
        <div className="slider-label-row">
          <label htmlFor="sim-delay">Propagation Delay</label>
          <span className="mono-badge warn">
            {config.simulated_delay_ms} ms
          </span>
        </div>
        <input
          id="sim-delay"
          type="range"
          min={0}
          max={1000}
          step={20}
          value={config.simulated_delay_ms}
          onChange={(e) =>
            handleSlider("simulated_delay_ms", Number(e.target.value))
          }
        />
      </div>

      <div className="slider-group">
        <div className="slider-label-row">
          <label htmlFor="conf-thresh">Confidence Filter Threshold</label>
          <span className="mono-badge info">
            {(config.confidence_threshold * 100).toFixed(0)}%
          </span>
        </div>
        <input
          id="conf-thresh"
          type="range"
          min={0.1}
          max={0.95}
          step={0.05}
          value={config.confidence_threshold}
          onChange={(e) =>
            handleSlider("confidence_threshold", Number(e.target.value))
          }
        />
      </div>

      <form onSubmit={handleSaveAsProfile} className="inline-save-form">
        <input
          type="text"
          required
          placeholder="New profile name (e.g., Rain Attenuation)"
          value={newProfileName}
          onChange={(e) => setNewProfileName(e.target.value)}
        />
        <button type="submit" className="primary-btn small">
          Save Profile
        </button>
      </form>

      <div className="entity-list">
        {profiles.map((prof) => (
          <div key={prof.id} className="entity-item">
            <div className="entity-main">
              <div className="entity-title-row">
                <strong>{prof.name}</strong>
                {Boolean(prof.is_active) && (
                  <span className="badge active">ACTIVE</span>
                )}
              </div>
              <div className="entity-meta mono">
                Loss {prof.packet_loss_pct}% • Delay {prof.simulated_delay_ms}ms •
                Conf {(prof.confidence_threshold * 100).toFixed(0)}%
              </div>
              <div className="entity-submeta">
                Saved by @{prof.creator_username}
              </div>
            </div>

            <div className="entity-actions">
              <button
                type="button"
                className="preset-btn"
                onClick={() =>
                  onUpdateProfile(prof.id, {
                    name: prof.name,
                    packet_loss_pct: prof.packet_loss_pct,
                    simulated_delay_ms: prof.simulated_delay_ms,
                    confidence_threshold: prof.confidence_threshold,
                    is_active: true,
                  })
                }
              >
                Apply
              </button>
              <button
                type="button"
                className="preset-btn"
                title="Overwrite profile with current slider values"
                onClick={() =>
                  onUpdateProfile(prof.id, {
                    name: prof.name,
                    packet_loss_pct: config.packet_loss_pct,
                    simulated_delay_ms: config.simulated_delay_ms,
                    confidence_threshold: config.confidence_threshold,
                    is_active: true,
                  })
                }
              >
                Overwrite
              </button>
              <button
                type="button"
                className="danger-btn"
                onClick={() => onDeleteProfile(prof.id)}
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