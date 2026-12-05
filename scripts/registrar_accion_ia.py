#!/usr/bin/env python3
"""Anota en el Panel Golden una acción de la IA sobre un pedido de Dropi (crear, cancelar, modificar, reenviar),
la vuelve a leer y sale con código 0 SOLO si quedó guardada. Toda skill o chat que cree o cancele un pedido lo llama justo después.

Uso:   python3 scripts/registrar_accion_ia.py --pedido 12345 --accion crear --chat "chat-ventas" --nota "pedido de prueba" [--cuenta 1]
Variables de entorno: VELTRIX_URL (https://tu-panel.vercel.app) y GOLDEN_KEY (la misma clave que en Vercel). Nunca las pongas en el código."""
import argparse, json, os, sys, urllib.request, urllib.error

def pedir(url, clave, metodo="GET", cuerpo=None):
    req = urllib.request.Request(url, method=metodo, data=json.dumps(cuerpo).encode() if cuerpo is not None else None,
                                 headers={"x-golden-key": clave, "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        raise SystemExit(f"El panel respondió {e.code}: {e.read().decode()[:200]}")

def main():
    a = argparse.ArgumentParser()
    a.add_argument("--pedido", required=True); a.add_argument("--accion", choices=["crear", "cancelar", "modificar", "reenviar"], required=True)
    a.add_argument("--chat", default=""); a.add_argument("--nota", default=""); a.add_argument("--cuenta", default="1")
    x = a.parse_args()
    base, clave = os.environ.get("VELTRIX_URL", "").rstrip("/"), os.environ.get("GOLDEN_KEY", "")
    if not base or not clave:
        raise SystemExit("Faltan VELTRIX_URL y GOLDEN_KEY en el entorno")
    url = f"{base}/api/dropi?a=gdia&c={x.cuenta}"
    pedir(url, clave, "POST", {"id": x.pedido, "accion": x.accion, "chat": x.chat, "nota": x.nota})
    reg = pedir(url, clave).get("registro", {}).get(str(x.pedido))
    if not reg or reg.get("accion") != x.accion:
        raise SystemExit("NO quedó guardada la acción en el panel")
    print(f"OK: pedido {x.pedido} registrado como «{x.accion}»"); return 0

if __name__ == "__main__":
    sys.exit(main())
