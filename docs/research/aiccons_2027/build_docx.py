"""Build a macro-free DOCX using the official Springer CCIS Word template.

This is a small standard-library converter for this package's LaTeX source. It
preserves template styles and section geometry and intentionally emits editable
text and tables rather than attempting to emulate TeX math layout.
"""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from xml.etree import ElementTree as ET
import re

ROOT = Path(__file__).parent
TEMPLATE = ROOT / "word-template" / "splnproc2510.docm"
SOURCE = ROOT / "paper.tex"
OUTPUT = ROOT / "AICCoNS2027_manuscript.docx"
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
REL = "http://schemas.openxmlformats.org/package/2006/relationships"
ET.register_namespace("w", W)
ET.register_namespace("r", R)
ET.register_namespace("", CT)
q = lambda ns, tag: "{" + ns + "}" + tag

tex = SOURCE.read_text(encoding="utf-8")
badmap = {"â€œ": "“", "â€": "”", "â€“": "–", "â€”": "—", "Â±": "±", "â‰¥": "≥", "â‰¤": "≤", "â€™": "’"}
for bad, good in badmap.items():
    tex = tex.replace(bad, good)

def plain(s):
    s = s.replace("\\%", "%").replace("\\_", "_").replace("\\&", "&")
    s = re.sub(r"\\cite\{([^}]+)\}", lambda m: "[" + ", ".join(cite_nums.get(k, "?") for k in m.group(1).split(",")) + "]", s)
    s = re.sub(r"\\(texttt|textbf|emph|textit|mathrm|operatorname)\{([^{}]*)\}", r"\2", s)
    s = re.sub(r"\\[a-zA-Z]+\*?(?:\[[^]]*\])?", "", s)
    s = s.replace("$", "").replace("{", "").replace("}", "")
    s = s.replace("\\", " ")
    s = re.sub(r"\s+", " ", s).strip()
    return s

keys = []
for m in re.finditer(r"\\cite\{([^}]+)\}", tex):
    for key in m.group(1).split(","):
        if key not in keys:
            keys.append(key)
cite_nums = {key: str(i + 1) for i, key in enumerate(keys)}

body = ET.Element(q(W, "body"))
def add_p(text, style=None, centered=False):
    p = ET.SubElement(body, q(W, "p"))
    ppr = ET.SubElement(p, q(W, "pPr"))
    if style:
        ET.SubElement(ppr, q(W, "pStyle"), {q(W, "val"): style})
    if centered:
        ET.SubElement(ppr, q(W, "jc"), {q(W, "val"): "center"})
    run = ET.SubElement(p, q(W, "r"))
    t = ET.SubElement(run, q(W, "t"))
    t.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
    t.text = text
    return p

def add_table(rows):
    tbl = ET.SubElement(body, q(W, "tbl"))
    pr = ET.SubElement(tbl, q(W, "tblPr"))
    ET.SubElement(pr, q(W, "tblStyle"), {q(W, "val"): "TableGrid"})
    borders = ET.SubElement(pr, q(W, "tblBorders"))
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        ET.SubElement(borders, q(W, side), {q(W, "val"): "single", q(W, "sz"): "4", q(W, "color"): "888888"})
    for row in rows:
        tr = ET.SubElement(tbl, q(W, "tr"))
        for value in row:
            tc = ET.SubElement(tr, q(W, "tc"))
            tcpr = ET.SubElement(tc, q(W, "tcPr"))
            ET.SubElement(tcpr, q(W, "tcW"), {q(W, "w"): "0", q(W, "type"): "auto"})
            p = ET.SubElement(tc, q(W, "p"))
            r = ET.SubElement(p, q(W, "r"))
            t = ET.SubElement(r, q(W, "t"))
            t.text = value

title = re.search(r"\\title\{([^}]+)\}", tex).group(1)
add_p(plain(title), "papertitle", True)
add_p("Author Name(s) to be supplied by the research team", "author", True)
add_p("Affiliation(s), City, Country; corresponding-author email to be supplied", "address", True)
abstract = re.search(r"\\begin\{abstract\}(.*?)\\keywords", tex, re.S).group(1)
add_p("Abstract", "heading1")
add_p(plain(abstract), "abstract")
kw = re.search(r"\\keywords\{([^}]+)\}", tex).group(1).replace(r"\and", ";")
add_p("Keywords: " + plain(kw), "keywords")

start = tex.index("\\section{Introduction}")
end = tex.index("\\bibliographystyle", start)
content = tex[start:end]
content = re.sub(r"\\begin\{align\}(.*?)\\end\{align\}", lambda m: "\nFORMULA " + plain(m.group(1).replace("&", " ").replace(r"\\", "; ")) + "\n", content, flags=re.S)
content = re.sub(r"\\begin\{table\}.*?\\end\{table\}", lambda m: "\nTABLEBLOCK\n" + m.group(0) + "\nENDTABLEBLOCK\n", content, flags=re.S)
content = re.sub(r"\\begin\{tabular\}.*?\\end\{tabular\}", lambda m: "\nTABULARBLOCK\n" + m.group(0) + "\nENDTABULARBLOCK\n", content, flags=re.S)
lines = content.splitlines()
i = 0
table_caption = None
while i < len(lines):
    line = lines[i].strip()
    if not line:
        i += 1; continue
    if line.startswith("\\section{") or line.startswith("\\subsection{"):
        level = "heading1" if line.startswith("\\section{") else "heading2"
        add_p(plain(line[line.index("{")+1:line.rfind("}")]), level)
    elif line.startswith("\\caption{"):
        table_caption = plain(line[line.index("{")+1:line.rfind("}")])
    elif line == "TABULARBLOCK":
        raw = []
        i += 1
        while i < len(lines) and lines[i].strip() != "ENDTABULARBLOCK":
            x = lines[i].strip()
            if x.startswith("\\begin{tabular}") or x.startswith("\\end{tabular}") or x == "\\hline" or not x:
                i += 1; continue
            x = x.replace(r"\hline", "").strip()
            if x.endswith(r"\\"):
                x = x[:-2]
            if x:
                raw.append([plain(c) for c in x.split("&")])
            i += 1
        if table_caption:
            add_p(table_caption, "tablecaption")
            table_caption = None
        if raw: add_table(raw)
    elif line.startswith("FORMULA "):
        add_p(plain(line[8:]), "Normal", True)
    elif line.startswith("\\textbf{"):
        add_p(plain(line))
    elif line in ("TABLEBLOCK", "ENDTABLEBLOCK"):
        pass
    elif line.startswith("\\label{") or line.startswith("\\centering") or line.startswith("\\small") or line.startswith("\\begin{") or line.startswith("\\end{") or line.startswith("\\keywords") or line == "\\maketitle":
        pass
    else:
        # Join wrapped TeX source lines into one readable paragraph.
        para = [line]
        while i + 1 < len(lines):
            nxt = lines[i+1].strip()
            if not nxt or nxt.startswith("\\") or nxt in ("TABULARBLOCK", "ENDTABULARBLOCK"):
                break
            i += 1; para.append(nxt)
        text = plain(" ".join(para))
        if text: add_p(text)
    i += 1

add_p("References", "heading1")
bib = (ROOT / "references.bib").read_text(encoding="utf-8")
entries = re.findall(r"@\w+\s*\{\s*([^,]+),(.*?)(?=\n@|\Z)", bib, re.S)
for key, fields in entries:
    vals = {}
    for m in re.finditer(r"(author|title|journal|booktitle|year|volume|number|pages|doi|note)\s*=\s*\{(.*?)\}", fields, re.S | re.I):
        vals[m.group(1).lower()] = plain(m.group(2))
    authors = vals.get("author", "")
    titlev = vals.get("title", "")
    venue = vals.get("journal", vals.get("booktitle", ""))
    tail = ", ".join(x for x in [venue, vals.get("volume", ""), vals.get("pages", ""), vals.get("year", ""), ("doi:" + vals["doi"] if "doi" in vals else "")] if x)
    add_p(f"[{cite_nums.get(key, '?')}] {authors}. {titlev}. {tail}.", "referenceitem")

# Retain official section properties, including template page geometry and headers.
with ZipFile(TEMPLATE, "r") as zin:
    doc = ET.fromstring(zin.read("word/document.xml"))
    sect = doc.find(".//" + q(W, "sectPr"))
    if sect is not None:
        body.append(sect)
    document = ET.Element(q(W, "document"))
    document.append(body)
    docxml = ET.tostring(document, encoding="utf-8", xml_declaration=True)

    types = ET.fromstring(zin.read("[Content_Types].xml"))
    for child in list(types):
        part = child.attrib.get("PartName", "")
        if "vba" in part.lower() or "customui" in part.lower():
            types.remove(child)
        elif child.tag == q(CT, "Override") and part == "/word/document.xml":
            child.set("ContentType", "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")
    # Remove macro and ribbon relationships from package and document relationship files.
    rootrels = ET.fromstring(zin.read("_rels/.rels"))
    for rel in list(rootrels):
        if "vba" in rel.attrib.get("Type", "").lower() or "customui" in rel.attrib.get("Type", "").lower(): rootrels.remove(rel)
    docrels = ET.fromstring(zin.read("word/_rels/document.xml.rels"))
    for rel in list(docrels):
        target = rel.attrib.get("Target", "").lower()
        if "vba" in target or "chart" in target or "customui" in target: docrels.remove(rel)

    replacements = {
        "[Content_Types].xml": ET.tostring(types, encoding="utf-8", xml_declaration=True),
        "_rels/.rels": ET.tostring(rootrels, encoding="utf-8", xml_declaration=True),
        "word/_rels/document.xml.rels": ET.tostring(docrels, encoding="utf-8", xml_declaration=True),
        "word/document.xml": docxml,
    }
    with ZipFile(OUTPUT, "w", ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            name = item.filename
            if "vba" in name.lower() or name.startswith("customUI/") or name.startswith("word/charts/") or name.startswith("customXml/"):
                continue
            if name in replacements:
                zout.writestr(name, replacements[name])
            else:
                zout.writestr(item, zin.read(name))
print(OUTPUT)
