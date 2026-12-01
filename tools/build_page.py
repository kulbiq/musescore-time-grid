"""Builds the picture page as one self-contained HTML file, for the extension to carry.

web/index.html loads web/style.css and the scripts in web/src one by one; this puts each of them
inline, in the same order, so the page is a single file next to Main.qml (see install.sh).
Usage: python3 tools/build_page.py web/index.html out.html
"""
import pathlib
import re
import sys


def build(page):
    root = page.parent

    def style(m):
        return "<style>\n" + (root / m.group(1)).read_text() + "</style>"

    def script(m):
        code = (root / m.group(1)).read_text()
        assert "</script" not in code, m.group(1) + " would end its inline script early"
        return "<script>\n" + code + "</script>"

    html = page.read_text()
    html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', style, html)
    html = re.sub(r'<script src="([^"]+)"></script>', script, html)
    assert ' src="' not in html and 'rel="stylesheet"' not in html, "a file was left out"
    return html


if __name__ == "__main__":
    pathlib.Path(sys.argv[2]).write_text(build(pathlib.Path(sys.argv[1])))
