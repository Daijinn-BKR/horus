#!/usr/bin/env python3
"""
Servicio local de impresión de etiquetas QR (Omega Eléctrica).

Corre en el PC del taller y escucha SOLO en 127.0.0.1:9101.
La página (Horus o Control Equipos) le manda los datos de la etiqueta y este servicio
imprime el QR con el comando QR nativo de la impresora (ESC/POS), enviándolo
directo a la cola de CUPS en modo "raw" (sin pasar por el driver de imagen).
Además, si existe nube.json, retira cada 3 s las etiquetas que se mandan desde el celular
(tabla cola_impresion de Supabase, función tomar_impresiones).
"""
import json
import subprocess
import sys
import textwrap
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PUERTO = 9101
IMPRESORA = "POS80"          # nombre de la cola en CUPS (lpstat -p)
CODEPAGE = "cp850"           # acentos y ñ (ESC t 2)
CORTAR = False               # True si la impresora tiene cortador
MAX_COPIAS = 5
ORIGENES_PERMITIDOS = {
    "https://daijinn-bkr.github.io",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
}
# Solo se atiende a quien llama por 127.0.0.1 o localhost (protege contra "DNS rebinding":
# una página de otro dominio que apunte su nombre a 127.0.0.1 llega con su propio Host)
HOSTS_PERMITIDOS = {f"127.0.0.1:{PUERTO}", f"localhost:{PUERTO}"}

ESC, GS = b"\x1b", b"\x1d"

# Logo de Omega ya convertido a imagen para la impresora (384 puntos de ancho).
# Si el archivo no está, la etiqueta se imprime igual, sin logo.
try:
    LOGO = Path(__file__).with_name("logo_etiqueta.bin").read_bytes()
except OSError:
    LOGO = b""

ANCHO_CLIENTE = 24           # caracteres por línea con el nombre en doble tamaño
LINEAS_CLIENTE = 2


def lineas_cliente(nombre):
    """Parte el nombre del cliente en hasta 2 líneas; si no cabe, lo recorta con '...'."""
    ls = textwrap.wrap(str(nombre or "").strip(), ANCHO_CLIENTE, break_long_words=True) or []
    if len(ls) > LINEAS_CLIENTE:
        ls = ls[:LINEAS_CLIENTE]
        ls[-1] = ls[-1][:ANCHO_CLIENTE - 3].rstrip() + "..."
    return ls


def cod(texto, maximo):
    return str(texto or "")[:maximo].encode(CODEPAGE, errors="replace")


def qr_nativo(texto):
    datos = texto.encode("utf-8")
    n = len(datos) + 3
    # QR más grande mientras el enlace sea corto (ancho útil: 576 puntos)
    tam = 8 if len(datos) <= 100 else 6 if len(datos) <= 200 else 4
    return (
        GS + b"(k\x04\x001A2\x00"                      # modelo 2
        + GS + b"(k\x03\x001C" + bytes([tam])          # tamaño del módulo
        + GS + b"(k\x03\x001E1"                        # corrección de errores M
        + GS + b"(k" + bytes([n % 256, n // 256]) + b"1P0" + datos
        + GS + b"(k\x03\x001Q0"                        # imprimir
    )


def etiqueta(d):
    """Arma los bytes ESC/POS de una etiqueta (misma info que la etiqueta de la página).
    Si d["tipo"] == "bobinado" se agrega el título y los datos del motor."""
    qr = str(d.get("qr") or "")
    if not qr or len(qr) > 500:
        raise ValueError("qr inválido")
    bobinado = d.get("tipo") == "bobinado"
    b = ESC + b"@"                                     # reiniciar
    b += ESC + b"t\x02"                                # tabla de caracteres CP850
    b += ESC + b"a\x01"                                # centrar
    if LOGO:
        b += LOGO + b"\n"                              # logo encima del QR
    if bobinado:
        b += ESC + b"E\x01" + GS + b"!\x01" + b"BOBINADO\n" + GS + b"!\x00" + ESC + b"E\x00"
    b += qr_nativo(qr) + b"\n"
    b += ESC + b"E\x01"                                # negrita
    b += cod(d.get("id"), 32) + b"\n"                  # ID en tamaño normal
    b += GS + b"!\x11"                                 # doble tamaño
    for linea in lineas_cliente(d.get("cliente")):
        b += cod(linea, ANCHO_CLIENTE) + b"\n"         # cliente grande
    b += GS + b"!\x00" + ESC + b"E\x00"                # tamaño normal, sin negrita
    if bobinado:
        b += ESC + b"a\x00"                            # datos alineados a la izquierda
        for etq, clave in (("Encargado", "encargado"), ("Motor", "motor"), ("Volt", "volt"),
                           ("KW", "kw"), ("RPM", "rpm"), ("Fecha", "fecha")):
            if d.get(clave):
                b += cod(etq + ": " + str(d[clave]), 48) + b"\n"
        b += ESC + b"a\x01"
    elif d.get("fecha"):
        b += cod("Ingreso: " + str(d["fecha"]), 48) + b"\n"
    if not LOGO:                                       # sin logo, nombre de la empresa en texto
        b += ESC + b"E\x01" + cod(d.get("empresa") or "OMEGA ELÉCTRICA", 32) + b"\n" + ESC + b"E\x00"
    b += b"\n\n\n"
    if CORTAR:
        b += GS + b"V\x42\x00"
    return b


def enviar(datos):
    r = subprocess.run(["lp", "-d", IMPRESORA, "-o", "raw"], input=datos,
                       capture_output=True, timeout=15)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode(errors="replace").strip() or "lp falló")


def imprimir(d):
    copias = max(1, min(MAX_COPIAS, int(d.get("copias") or 1)))
    enviar(etiqueta(d) * copias)


def escuchar_nube():
    """Imprime las etiquetas que llegan por Supabase (desde el celular). Sin nube.json no hace nada."""
    try:
        cfg = json.loads(Path(__file__).with_name("nube.json").read_text())
        req = urllib.request.Request(
            cfg["url"].rstrip("/") + "/rest/v1/rpc/tomar_impresiones",
            data=json.dumps({"p_clave": cfg["clave_impresora"]}).encode(),
            headers={"apikey": cfg["clave_anon"], "Authorization": "Bearer " + cfg["clave_anon"],
                     "Content-Type": "application/json"})
    except (OSError, ValueError, KeyError) as e:
        sys.stderr.write("Sin impresión desde el celular (nube.json): %s\n" % e)
        return
    while True:
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                for d in json.load(r):
                    try:
                        imprimir(d)
                    except Exception as e:
                        sys.stderr.write("No se pudo imprimir la etiqueta de la nube: %s\n" % e)
        except Exception as e:  # sin internet, Supabase caído, clave mala: se reintenta
            detalle = e.read().decode(errors="replace")[:300] if isinstance(e, urllib.error.HTTPError) else ""
            sys.stderr.write("Cola de impresión: %s %s\n" % (e, detalle))
            time.sleep(27)
        time.sleep(3)


class Manejador(BaseHTTPRequestHandler):
    server_version = "QRTaller/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _cors(self):
        origen = self.headers.get("Origin")
        if origen and origen not in ORIGENES_PERMITIDOS:
            return False
        if origen:
            self.send_header("Access-Control-Allow-Origin", origen)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        return True

    def _responder(self, codigo, obj):
        cuerpo = json.dumps(obj).encode()
        self.send_response(codigo)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)

    def _origen_ok(self):
        if self.headers.get("Host") not in HOSTS_PERMITIDOS:
            return False
        origen = self.headers.get("Origin")
        return not origen or origen in ORIGENES_PERMITIDOS

    def do_OPTIONS(self):
        if not self._origen_ok():
            return self._responder(403, {"ok": False, "error": "origen no permitido"})
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if not self._origen_ok():
            return self._responder(403, {"ok": False, "error": "origen no permitido"})
        if self.path == "/ping":
            return self._responder(200, {"ok": True, "impresora": IMPRESORA})
        self._responder(404, {"ok": False, "error": "no existe"})

    def do_POST(self):
        if not self._origen_ok():
            return self._responder(403, {"ok": False, "error": "origen no permitido"})
        if self.path != "/imprimir":
            return self._responder(404, {"ok": False, "error": "no existe"})
        try:
            largo = int(self.headers.get("Content-Length") or 0)
            if largo <= 0 or largo > 4096:
                raise ValueError("tamaño inválido")
            imprimir(json.loads(self.rfile.read(largo)))
        except (ValueError, KeyError, TypeError) as e:
            return self._responder(400, {"ok": False, "error": str(e)})
        except Exception as e:
            return self._responder(500, {"ok": False, "error": str(e)})
        self._responder(200, {"ok": True})


if __name__ == "__main__":
    threading.Thread(target=escuchar_nube, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", PUERTO), Manejador).serve_forever()
