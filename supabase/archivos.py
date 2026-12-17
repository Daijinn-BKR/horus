#!/usr/bin/env python3
"""Fotos, videos, audios y planos de Supabase Storage para el respaldo (.github/workflows/respaldo.yml).

  bajar <carpeta>: baja cada archivo de <carpeta>/archivos.tsv a <carpeta>/archivos/<bucket>/<nombre>.
                   Si uno falta o llega incompleto, termina con error (el respaldo falla y GitHub avisa por correo).
  subir <carpeta>: lo devuelve a Supabase (reemplaza el que ya esté), para restaurar un respaldo.

archivos.tsv lo escribe supabase/respaldo.sh: bucket, nombre, tamaño y tipo, separados por tabulación.
Necesita SUPABASE_URL y SUPABASE_SECRET_KEY (clave secreta: pasa por encima de los permisos para leer todo).
Solo usa la biblioteca estándar de Python.
"""
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


def leer_lista(carpeta):
    filas = []
    for linea in (carpeta / "archivos.tsv").read_text(encoding="utf-8").splitlines():
        if linea.strip():
            bucket, nombre, tam, tipo = (linea.split("\t") + ["", "", ""])[:4]
            filas.append((bucket, nombre, int(tam) if tam.isdigit() else None, tipo or "application/octet-stream"))
    return filas


def destino(base, bucket, nombre):
    p = (base / bucket / nombre).resolve()
    if not p.is_relative_to(base.resolve()):  # un nombre como "../x" no puede escribir fuera de la copia
        raise ValueError("nombre fuera de la carpeta")
    return p


def pedir(url, clave, metodo="GET", cuerpo=None, tipo=None):
    h = {"apikey": clave, "Authorization": f"Bearer {clave}"}
    if metodo == "POST":
        h.update({"Content-Type": tipo, "x-upsert": "true"})
    req = urllib.request.Request(url, data=cuerpo, headers=h, method=metodo)
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ("bajar", "subir"):
        sys.exit("Uso: archivos.py bajar|subir <carpeta>")
    modo, carpeta = sys.argv[1], Path(sys.argv[2])
    url, clave = os.environ.get("SUPABASE_URL", "").rstrip("/"), os.environ.get("SUPABASE_SECRET_KEY", "")
    if not url or not clave:
        sys.exit("Faltan SUPABASE_URL o SUPABASE_SECRET_KEY")
    base = carpeta / "archivos"
    filas, errores, total = leer_lista(carpeta), [], 0
    for bucket, nombre, tam, tipo in filas:
        objeto = f"{url}/storage/v1/object/{urllib.parse.quote(bucket)}/{urllib.parse.quote(nombre)}"
        try:
            p = destino(base, bucket, nombre)
            if modo == "bajar":
                datos = pedir(objeto, clave)
                if tam is not None and len(datos) != tam:
                    raise ValueError(f"llegó incompleto ({len(datos)} de {tam} bytes)")
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(datos)
            else:
                datos = p.read_bytes()
                pedir(objeto, clave, "POST", datos, tipo)
            total += len(datos)
        except (urllib.error.URLError, OSError, ValueError) as e:
            errores.append(f"{bucket}/{nombre}: {e}")
    for e in errores:
        print("ERROR", e, file=sys.stderr)
    hecho = "bajados" if modo == "bajar" else "subidos"
    print(f"{len(filas) - len(errores)} de {len(filas)} archivos {hecho} ({total / 1e6:.1f} MB)")
    if errores:
        sys.exit(1)


if __name__ == "__main__":
    main()
