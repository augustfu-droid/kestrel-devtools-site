#!/usr/bin/env python3
"""Fill in the SEO metadata that is missing from a handful of pages.

Why a script and not hand edits: two of these pages (privacy, refund, terms) are
policy pages whose text must not drift, and the rest are product pages that were
written before the metadata rule existed. A script that only *inserts* a missing
tag, never rewrites an existing one, is safe to re-run and safe to audit -- and
if a page already has a description, the script leaves it alone rather than
imposing a generated one over a hand-written one.

Every inserted description is derived from what the page actually says, not from
a template: a policy page describes the policy, a product page describes the
product. A generated description that does not match the page is worse than none.
"""
import html
import pathlib
import re
import sys

SITE = "https://kestreldevtools.site"

# Descriptions are written per page. A page not listed here gets no description,
# so adding a new page forces a deliberate choice instead of a generic default.
DESCRIPTIONS = {
    "terms.html": "Terms of service for Kestrel DevTools: licence scope, acceptable use, "
                  "the limits of the no-warranty software, and how disputes are handled.",
    "refund.html": "The 14-day refund policy for Kestrel DevTools purchases: what qualifies, "
                   "how to ask, and what happens to a licence after a refund.",
    "privacy.html": "Privacy policy for Kestrel DevTools: cookieless analytics with no IP stored, "
                    "what the offline tools never send, and which third parties see a payment.",
    "pr-shield.html": "Kestrel PR Shield is a GitHub security gate that blocks AI-generated code, "
                      "MCP config and leaked secrets from merging. Documentation and support.",
    "pii-shield.html": "Kestrel PII & Secret Shield for Jira scans issues and comments for personal "
                       "data and credentials before they spread. Documentation and support.",
    "pii-shield-confluence.html": "Kestrel PII & Secret Shield for Confluence scans pages and comments "
                                  "for personal data and credentials. Documentation and support.",
}

# Canonical URLs are a pure function of the file's location, so they can be
# derived rather than listed. index.html maps to its directory, everything else
# keeps its filename -- the same rule sitemap.xml already follows.
def canonical_for(rel: str) -> str:
    if rel.endswith("/index.html"):
        return f"{SITE}/{rel[: -len('index.html')]}"
    if rel == "index.html":
        return f"{SITE}/"
    return f"{SITE}/{rel}"


def insert_after_charset(text: str, tag: str) -> str:
    """Insert right after <meta charset>, which every page has and which is
    always inside <head>. Inserting at a known anchor beats appending before
    </head> because it keeps the metadata together and above the title."""
    m = re.search(r'<meta charset="[^"]*"\s*/?>', text)
    if not m:
        raise SystemExit("no <meta charset> anchor; refusing to guess where to insert")
    return text[: m.end()] + "\n" + tag + text[m.end():]


def main() -> int:
    root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "docs")
    changed, skipped = [], []

    for path in sorted(root.rglob("*.html")):
        rel = path.relative_to(root).as_posix()
        text = path.read_text(encoding="utf-8")
        original = text

        if 'rel="canonical"' not in text:
            text = insert_after_charset(
                text, f'<link rel="canonical" href="{canonical_for(rel)}" />'
            )

        if 'name="description"' not in text:
            desc = DESCRIPTIONS.get(rel)
            if desc:
                text = insert_after_charset(
                    text,
                    f'<meta name="description" content="{html.escape(desc, quote=True)}" />',
                )
            else:
                skipped.append(rel)

        if text != original:
            path.write_text(text, encoding="utf-8")
            changed.append(rel)

    print(f"updated {len(changed)} page(s)")
    for rel in changed:
        print(f"  + {rel}")
    if skipped:
        print(f"{len(skipped)} page(s) still without a description (no entry in DESCRIPTIONS):")
        for rel in skipped:
            print(f"  ? {rel}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
