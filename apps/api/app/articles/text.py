"""How an article's texts are stored: tidied, never rewritten.

The body is the owner's plain text with a markup typed by hand (`docs/domain.md`,
"Articles"): a blank line between paragraphs, a line opening with `## ` for a subheading,
a line opening with `- ` for a list item. The API stores it as typed and never parses it
into HTML — the site turns it into elements (`packages/widgets/src/utils/articleBody.ts`).
Tidying only removes what the reader cannot see: `\r`, trailing spaces, runs of blank
lines, control characters.
"""

import unicodedata

from app.common.text import single_line


def _visible(line: str) -> str:
    """The line without control characters (tabs become spaces) and trailing spaces."""
    kept = "".join(
        " " if char == "\t" else char
        for char in line
        if char == "\t" or unicodedata.category(char) != "Cc"
    )
    return kept.rstrip()


def normalize_body(value: str) -> str:
    """The body as stored: `\n` line endings, no trailing spaces, at most one blank line
    in a row, nothing at either end. Leading spaces stay — they are the owner's."""
    lines = [_visible(line) for line in value.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    kept: list[str] = []
    for line in lines:
        if line == "" and (not kept or kept[-1] == ""):
            continue
        kept.append(line)
    return "\n".join(kept).strip("\n")


def normalize_lead(value: str) -> str:
    """The lead as one line: it is a meta description and a line on the hub."""
    return single_line(value)
