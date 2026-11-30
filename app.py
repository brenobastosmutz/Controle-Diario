import os
from datetime import datetime, timezone
from flask import Flask, request, jsonify, make_response
from flask_cors import CORS
import psycopg
from psycopg.types.json import Jsonb

app = Flask(__name__)
CORS(app, resources={r"/api/*": {"origins": ["https://brenobastosmutz.github.io"]}},
     allow_headers=["Content-Type", "X-Sync-Key"], methods=["GET", "PUT", "OPTIONS"])

def db_connection():
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url or url == "REPLACE_WITH_RENDER_DATABASE_URL":
        raise RuntimeError("DATABASE_URL não configurada no Render")
    return psycopg.connect(url, connect_timeout=10)

def ensure_schema(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS personal_history (
            namespace TEXT PRIMARY KEY,
            payload JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    """)

def authorized():
    expected = os.environ.get("SYNC_API_KEY", "")
    supplied = request.headers.get("X-Sync-Key", "")
    return bool(expected) and supplied == expected

@app.get("/api/health")
def health():
    configured = bool(os.environ.get("DATABASE_URL"))
    try:
        if configured:
            with db_connection() as conn:
                ensure_schema(conn)
                conn.commit()
        return jsonify({"status": "ok", "database_configured": configured})
    except Exception:
        app.logger.exception("Health check database failure")
        return jsonify({"status": "degraded", "database_configured": configured}), 503

@app.before_request
def protect_api():
    if request.path.startswith("/api/history/") and request.method in ("GET", "PUT"):
        if not authorized():
            return jsonify({"error": "Acesso não autorizado"}), 401

@app.route("/api/history/<namespace>", methods=["GET", "PUT", "OPTIONS"])
def history(namespace):
    if request.method == "OPTIONS":
        return make_response("", 204)
    if namespace not in ("daily", "loans", "debts"):
        return jsonify({"error": "Histórico inválido"}), 400
    try:
        with db_connection() as conn:
            ensure_schema(conn)
            if request.method == "GET":
                row = conn.execute(
                    "SELECT payload, updated_at FROM personal_history WHERE namespace = %s",
                    (namespace,)
                ).fetchone()
                conn.commit()
                if not row:
                    return jsonify({"data": None, "updated_at": None})
                return jsonify({"data": row[0], "updated_at": row[1].isoformat()})
            payload = request.get_json(silent=True)
            if payload is None:
                return jsonify({"error": "Envie um JSON válido"}), 400
            conn.execute("""
                INSERT INTO personal_history(namespace, payload, updated_at)
                VALUES (%s, %s, %s)
                ON CONFLICT(namespace) DO UPDATE
                SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at
            """, (namespace, Jsonb(payload), datetime.now(timezone.utc)))
            conn.commit()
            return jsonify({"status": "saved", "namespace": namespace})
    except Exception:
        app.logger.exception("History API failure")
        return jsonify({"error": "Não foi possível acessar o banco. Verifique DATABASE_URL no Render."}), 503

@app.get("/")
def home():
    return jsonify({"service": "Controle Diário API", "status": "online"})

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "10000")))
