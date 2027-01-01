import io
import sys

from pypdf import PdfReader


def read_text():
    pdf = PdfReader(io.BytesIO(sys.stdin.buffer.read(8 * 1024 * 1024 + 1)))
    if pdf.is_encrypted or not 0 < len(pdf.pages) <= 80:
        return ""
    pages = []
    for page in pdf.pages:
        text = page.extract_text().strip()
        if not text or "\ufffd" in text:
            return ""
        pages.append(text)
    body = "\n".join(pages)
    return body if len(body) <= 100000 else ""


if __name__ == "__main__":
    sys.stdout.write(read_text())
