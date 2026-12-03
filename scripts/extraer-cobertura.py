#!/usr/bin/env python3
"""Convierte el Excel de cobertura (RESUMEN + una hoja por transportadora) en data/cobertura.json.gz.
Uso: python3 scripts/extraer-cobertura.py <archivo.xlsx>"""
import sys, re, json, gzip, zipfile, datetime
import openpyxl

src = sys.argv[1]
wb = openpyxl.load_workbook(src, read_only=True)
txt = lambda v: re.sub(r'\s+', ' ', str(v)).strip() if v not in (None, '') else ''

CARR = [  # clave, hoja, nombre visible, resumen (nombre en RESUMEN)
    ('afimex', 'AFIMEX', 'Afimex', 'AFIMEX'),
    ('ampm', 'AMPM', 'AMPM', 'AMPM'),
    ('coordi', 'COORDI', 'Coordi', 'COORDI'),
    ('tiui', 'TIUI', 'Tiui', 'TIUI'),
    ('veloces', 'GOFASTVELOCES', 'GoFast / Veloces', None),
    ('quality', 'QUALITY POST', 'Quality Post', None),
]
# enlaces y etiquetas (celda del enlace en el Excel -> texto de la celda)
z = zipfile.ZipFile(src)
ss = re.findall(r'<si>(.*?)</si>', z.read('xl/sharedStrings.xml').decode('utf8'), re.S)
ss = [re.sub(r'<[^>]+>', '', s) for s in ss]
def links(i):
    x = z.read(f'xl/worksheets/sheet{i}.xml').decode('utf8')
    rels = z.read(f'xl/worksheets/_rels/sheet{i}.xml.rels').decode('utf8')
    rid = {}
    for m in re.finditer(r'<Relationship ([^>]*)/>', rels):
        a = dict(re.findall(r'(\w+)="([^"]*)"', m.group(1)))
        if a.get('Type', '').endswith('/hyperlink'): rid[a['Id']] = a['Target']
    out = []
    for m in re.finditer(r'<hyperlink r:id="(rId\d+)" ref="([A-Z]+\d+)"', x):
        ref = m.group(2)
        c = re.search(r'<c r="%s"([^>]*?)(?:/>|>(.*?)</c>)' % ref, x, re.S)
        label = ''
        if c and c.group(2):
            v = re.search(r'<v>(\d+)</v>', c.group(2))
            if 't="s"' in c.group(1) and v: label = ss[int(v.group(1))]
        out.append({'t': txt(label) or ref, 'u': rid[m.group(1)]})
    return out

est, mun = {}, {}
def idx(d, k):
    if k not in d: d[k] = len(d)
    return d[k]

out = {'carriers': [], 'estados': [], 'municipios': []}
total = 0
for n, (k, hoja, nombre, _) in enumerate(CARR, start=2):
    ws = wb[hoja]
    rows = ws.iter_rows(values_only=True)
    head = None; hi = 0
    buf = []
    for r in rows:
        if head is None:
            if r and any(txt(v).upper() == 'CP' for v in r[:8]):
                head = [txt(v).upper() for v in r]
            continue
        buf.append(r)
    ci = head.index('CP')
    ei = head.index('ESTADO'); mi = head.index('ALCALDIA/MUNICIPIO')
    ai = next(i for i, h in enumerate(head) if h.startswith('COLONIA'))
    ti = [i for i in range(ci) if head[i] and head[i] != 'RUTA']
    ri = head.index('RUTA') if 'RUTA' in head else None
    tl = [head[i] for i in ti]
    cols = {'cp': [], 'mu': [], 'co': [], 'r': [], 't': [[] for _ in ti]}
    for r in buf:
        if len(r) <= ai: continue
        cp = r[ci]
        if not isinstance(cp, (int, float)): continue
        e = txt(r[ei]); m = txt(r[mi]); a = txt(r[ai])
        if not e or not a: continue
        cols['cp'].append(int(cp))
        cols['mu'].append(idx(mun, (idx(est, e), m)))
        cols['co'].append(a)
        cols['r'].append(txt(r[ri]).upper() if ri is not None else '')
        for j, i in enumerate(ti):
            v = r[i]
            cols['t'][j].append(int(v) if isinstance(v, (int, float)) and v == int(v) else (None if v in (None, '') else txt(v)))
    total += len(cols['cp'])
    out['carriers'].append({'k': k, 'n': nombre, 'hoja': hoja, 'tiempos': tl, 'links': links(n), **cols})
    print(hoja, len(cols['cp']), 'filas · tiempos', tl, '· ruta', ri is not None)

out['links_resumen'] = links(1)
out['estados'] = [k for k, _ in sorted(est.items(), key=lambda x: x[1])]
out['municipios'] = [[e, m] for (e, m), _ in sorted(mun.items(), key=lambda x: x[1])]
out['total'] = total
out['fuente'] = 'Con Recaudo - Cobertura Transportadoras México'
out['generado'] = datetime.date.today().isoformat()
with gzip.open('data/cobertura.json.gz', 'wt', encoding='utf8', compresslevel=9) as f:
    json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
print('TOTAL', total)
