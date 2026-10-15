"""Refresh the slide text used for source validation (requires Poppler)."""
import json
import re
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parent.parent
destination = root / "content" / "extracted"
destination.mkdir(parents=True, exist_ok=True)
sources = []
for pdf in sorted((root / "lecture_note").glob("*.pdf")):
    info = subprocess.run(["pdfinfo", str(pdf)], check=True, capture_output=True, text=True).stdout
    count = int(re.search(r"^Pages:\s+(\d+)", info, re.MULTILINE).group(1))
    text = subprocess.run(["pdftotext", "-layout", str(pdf), "-"], check=True, capture_output=True, text=True).stdout
    pages = text.split("\f")[:count]
    if len(pages) != count:
        raise ValueError(f"Page extraction mismatch: {pdf.name}")
    source = {
        "id": pdf.stem, "file": pdf.name, "pageCount": count,
        "pages": [{"page": i + 1, "text": page.strip()} for i, page in enumerate(pages)],
    }
    sources.append(source)
    (destination / f"{pdf.stem}.json").write_text(json.dumps(source, ensure_ascii=False, indent=2), encoding="utf-8")
    (destination / f"{pdf.stem}.txt").write_text("\n\n".join(f"=== PDF PAGE {i + 1} ===\n{page.strip()}" for i, page in enumerate(pages)), encoding="utf-8")
    print(f"{pdf.name}: {count} pages")
(root / "content" / "sources.json").write_text(json.dumps(sources, ensure_ascii=False, indent=2), encoding="utf-8")
print("Extraction refreshed. Revalidate and visually review affected questions before building.")
