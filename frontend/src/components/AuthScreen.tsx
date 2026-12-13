import React, { useState } from "react";
import type { User } from "../types";

interface AuthScreenProps {
  apiBase: string;
  onAuthenticated: (token: string, user: User) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  apiBase,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const endpoint =
      mode === "login" ? `${apiBase}/api/auth/login` : `${apiBase}/api/auth/register`;
    const body =
      mode === "login" ? { username, password } : { username, email, password };

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.detail || "Authentication failed");
      } else {
        onAuthenticated(data.access_token, data.user);
      }
    } catch {
      setError("Cannot reach FastAPI server on port 8000.");
    } finally {
      setLoading(false);
    }
  };

  const fillDemoAdmin = () => {
    setMode("login");
    setUsername("admin");
    setPassword("admin123");
    setError(null);
  };

  return (
    <div className="auth-wrapper">
      <div className="auth-card">
        <div className="auth-header">
          <span className="brand-dot" />
          <h1>SentinelStream</h1>
          <p>Operator Authentication & Telemetry Control Plane</p>
        </div>

        <div className="auth-tabs">
          <button
            type="button"
            className={`tab-btn ${mode === "login" ? "active" : ""}`}
            onClick={() => {
              setMode("login");
              setError(null);
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`tab-btn ${mode === "register" ? "active" : ""}`}
            onClick={() => {
              setMode("register");
              setError(null);
            }}
          >
            Register Operator
          </button>
        </div>

        <form onSubmit={handleSubmit} className="auth-form">
          <label className="field-label">
            Username
            <input
              type="text"
              required
              minLength={3}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g., kafeel_ops"
            />
          </label>

          {mode === "register" && (
            <label className="field-label">
              Email Address
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="operator@sentinel.local"
              />
            </label>
          )}

          <label className="field-label">
            Password
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
            />
          </label>

          {error && <div className="error-banner">{error}</div>}

          <button type="submit" className="primary-btn" disabled={loading}>
            {loading
              ? "Authenticating..."
              : mode === "login"
              ? "Access Telemetry Console"
              : "Create Operator Account"}
          </button>
        </form>

        <div className="auth-footer">
          <span>Quick Class Demo Account:</span>
          <button type="button" className="link-btn" onClick={fillDemoAdmin}>
            Fill admin / admin123
          </button>
        </div>
      </div>
    </div>
  );
};