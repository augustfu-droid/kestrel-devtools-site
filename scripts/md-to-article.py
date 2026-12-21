#!/usr/bin/env python3
"""Turn a Markdown article into a static HTML page for the site.

Why a hand-rolled converter instead of a library: this repository has no
Markdown dependency and adding one for a single article means a lockfile the
deploy does not otherwise need. The subset here is what the article actually
uses -- headings, paragraphs, lists, tables, fenced code, bold, italic, inline
code, links, horizontal rules -- and nothing else, so it stays auditable.

The output carries Article structured data and a canonical URL because the
page's whole purpose is to be indexed and cited; a page that search engines
cannot attribute is the same as no page.
"""
import html
import json
import re
import sys

# Outbound links are not trusted referrers and must not hand a product page
# our referral graph. The site-wide contract (test/site-integrity.test.mjs)
# requires rel="nofollow noopener" on every Creem link, so applying it here at
# generation time is the only place it can be enforced for generated pages --
# patching the emitted HTML would be undone by the next regeneration.
CREEM_HOST = "www.creem.io"


def anchor(href, text):
    escaped = html.escape(href)
    rel = "nofollow noopener" if CREEM_HOST in href else "noopener"
    return f'<a href="{escaped}" rel="{rel}">{text}</a>'


def inline(text):
    """Apply inline formatting. Code spans are protected first so a literal
    `*` or `_` inside them is not mistaken for emphasis."""
    spans = []

    def stash(m):
        spans.append(m.group(1))
        return f"\x00{len(spans) - 1}\x00"

    text = re.sub(r"`([^`]+)`", stash, text)
    text = html.escape(text, quote=False)
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)",
                  lambda m: anchor(m.group(2), m.group(1)), text)
    # Bare URLs. The article ends its link list this way, and dropping them
    # silently removed the free-sample link -- the single most important next
    # step for a reader who just decided the article was worth reading. Match
    # only http(s) and stop at whitespace, so trailing punctuation is not
    # swallowed into the href.
    text = re.sub(r"(?<![\"'=>])(https?://[^\s<>\"']+?)(?=[.,;:)\]]?(?:\s|$))",
                  lambda m: anchor(m.group(1), m.group(1)), text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"(?<![\w*])\*([^*\n]+)\*(?![\w*])", r"<em>\1</em>", text)

    def restore(m):
        return f"<code>{html.escape(spans[int(m.group(1))], quote=False)}</code>"

    return re.sub(r"\x00(\d+)\x00", restore, text)


def convert(md):
    lines = md.split("\n")
    out, i = [], 0
    while i < len(lines):
        line = lines[i]

        # Fenced code
        m = re.match(r"^```(\w*)\s*$", line)
        if m:
            lang, i = m.group(1), i + 1
            buf = []
            while i < len(lines) and not lines[i].startswith("```"):
                buf.append(lines[i])
                i += 1
            i += 1
            cls = f' class="lang-{lang}"' if lang else ""
            out.append(f"<pre><code{cls}>{html.escape(chr(10).join(buf), quote=False)}</code></pre>")
            continue

        # Heading
        m = re.match(r"^(#{1,6})\s+(.*)$", line)
        if m:
            lvl, text = len(m.group(1)), m.group(2).strip()
            anchor = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60]
            out.append(f'<h{lvl} id="{anchor}">{inline(text)}</h{lvl}>')
            i += 1
            continue

        # Horizontal rule
        if re.match(r"^-{3,}\s*$", line):
            out.append("<hr />")
            i += 1
            continue

        # Table
        if line.startswith("|") and i + 1 < len(lines) and re.match(r"^\|[\s:|-]+\|?\s*$", lines[i + 1]):
            header = [c.strip() for c in line.strip().strip("|").split("|")]
            i += 2
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
                i += 1
            th = "".join(f"<th>{inline(c)}</th>" for c in header)
            body = "".join("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>" for r in rows)
            out.append(f"<div class=\"table-wrap\"><table><thead><tr>{th}</tr></thead><tbody>{body}</tbody></table></div>")
            continue

        # Blockquote
        if line.startswith(">"):
            buf = []
            while i < len(lines) and lines[i].startswith(">"):
                buf.append(lines[i].lstrip("> ").rstrip())
                i += 1
            out.append(f"<blockquote><p>{inline(' '.join(buf))}</p></blockquote>")
            continue

        # Lists (single level, continuous run)
        if re.match(r"^\s*[-*]\s+", line) or re.match(r"^\s*\d+\.\s+", line):
            ordered = bool(re.match(r"^\s*\d+\.\s+", line))
            tag = "ol" if ordered else "ul"
            buf = []
            while i < len(lines) and (re.match(r"^\s*[-*]\s+", lines[i]) or re.match(r"^\s*\d+\.\s+", lines[i])):
                buf.append(re.sub(r"^\s*(?:[-*]|\d+\.)\s+", "", lines[i]))
                i += 1
            items = "".join(f"<li>{inline(b)}</li>" for b in buf)
            out.append(f"<{tag}>{items}</{tag}>")
            continue

        # Blank
        if not line.strip():
            i += 1
            continue

        # Paragraph: gather until blank / structural
        buf = []
        while i < len(lines) and lines[i].strip() and not re.match(r"^(#{1,6}\s|```|\||>|-{3,}\s*$|\s*[-*]\s|\s*\d+\.\s)", lines[i]):
            buf.append(lines[i].strip())
            i += 1
        out.append(f"<p>{inline(' '.join(buf))}</p>")
    return "\n".join(out)


PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'unsafe-inline' https://kestrel-site-analytics.kestrel-devtools.workers.dev; style-src 'unsafe-inline'; img-src 'self' data:; connect-src https://kestrel-site-analytics.kestrel-devtools.workers.dev; form-action 'none'; base-uri 'self';" />
<link rel="icon" type="image/png" href="./media/kestrel-avatar.png" />
<link rel="canonical" href="https://kestreldevtools.site/{slug}.html" />
<title>{title} | Kestrel DevTools</title>
<meta name="description" content="{desc}" />
<meta property="og:type" content="article" />
<meta property="og:title" content="{title}" />
<meta property="og:description" content="{desc}" />
<meta property="og:url" content="https://kestreldevtools.site/{slug}.html" />
<meta name="twitter:card" content="summary" />
<script type="application/ld+json">
{{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": {title_json},
  "description": {desc_json},
  "url": "https://kestreldevtools.site/{slug}.html",
  "mainEntityOfPage": {{ "@type": "WebPage", "@id": "https://kestreldevtools.site/{slug}.html" }},
  "author": {{ "@type": "Organization", "name": "Kestrel DevTools", "url": "https://kestreldevtools.site/" }},
  "publisher": {{ "@type": "Organization", "name": "Kestrel DevTools", "url": "https://kestreldevtools.site/" }},
  "datePublished": "{date}",
  "dateModified": "{date}",
  "inLanguage": "en",
  "isAccessibleForFree": true
}}
</script>
<style>
:root{{--bg:#0b1120;--panel:#111a2e;--border:#23314f;--text:#e2e8f0;--muted:#94a3b8;--accent:#38bdf8;--green:#10b981;}}
*{{box-sizing:border-box;}}
body{{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text);line-height:1.75;}}
.wrap{{max-width:760px;margin:0 auto;padding:28px 20px 80px;}}
nav{{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:34px;}}
.brand{{font-weight:800;color:#fff;text-decoration:none;letter-spacing:.3px;}}
.nav-links{{display:flex;gap:14px;flex-wrap:wrap;}}
.nav-links a{{color:var(--muted);text-decoration:none;font-size:14px;}}
.nav-links a:hover{{color:#fff;}}
h1{{font-size:31px;line-height:1.3;margin:0 0 14px;letter-spacing:-.2px;}}
h2{{font-size:22px;margin:38px 0 12px;padding-bottom:8px;border-bottom:1px solid var(--border);}}
h3{{font-size:17px;margin:26px 0 8px;color:#cbd5e1;}}
p{{margin:0 0 15px;}}
a{{color:var(--accent);}}
strong{{color:#fff;}}
hr{{border:0;border-top:1px solid var(--border);margin:32px 0;}}
code{{background:#16213a;padding:2px 6px;border-radius:4px;font-family:ui-monospace,Consolas,monospace;font-size:.88em;color:#a5f3fc;}}
pre{{background:#0d1526;border:1px solid var(--border);border-radius:10px;padding:14px 16px;overflow-x:auto;margin:0 0 18px;}}
pre code{{background:none;padding:0;color:#cbd5e1;font-size:13px;line-height:1.6;}}
blockquote{{margin:0 0 18px;padding:2px 0 2px 16px;border-left:3px solid var(--accent);color:var(--muted);}}
ul,ol{{margin:0 0 16px;padding-left:22px;}}
li{{margin-bottom:7px;}}
.table-wrap{{overflow-x:auto;margin:0 0 20px;}}
table{{border-collapse:collapse;width:100%;font-size:14px;}}
th,td{{border:1px solid var(--border);padding:8px 11px;text-align:left;}}
th{{background:var(--panel);color:#fff;font-weight:600;}}
.meta{{color:var(--muted);font-size:13px;margin-bottom:26px;}}
.cta{{background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:18px 20px;margin:34px 0 0;}}
.cta h2{{border:0;margin:0 0 10px;font-size:16px;padding:0;}}
.cta ul{{margin-bottom:0;}}
footer{{margin-top:48px;padding-top:20px;border-top:1px solid var(--border);color:var(--muted);font-size:13px;}}
</style>
</head>
<body>
<div class="wrap">
<nav>
  <a class="brand" href="./">Kestrel DevTools</a>
  <div class="nav-links">
    <a href="./radar.html">Agent Usage Radar</a>
    <a href="./ml108.html">ML 108</a>
    <a href="./index.html">All products</a>
  </div>
</nav>
<article>
<p class="meta">Kestrel DevTools · <time datetime="{date}">{date}</time></p>
{body}
</article>
<footer>
  <p>Written independently. No affiliation with any publisher or author named on this page.</p>
</footer>
</div>
<script defer src="https://kestrel-site-analytics.kestrel-devtools.workers.dev/b.js"></script>
</body>
</html>
"""


def main():
    src, slug, title, desc, date = sys.argv[1:6]
    md = open(src, encoding="utf-8").read()

    # Drop a leading H1: the template renders the title, and two H1s is a
    # structural error that costs the page its clean outline.
    md = re.sub(r"\A\s*#\s+.*?\n", "", md, count=1)

    cta = """
<section class="cta">
<h2>If this was useful</h2>
<ul>
<li><a href="https://kestreldevtools.site/sample/" rel="noopener">Free 62-page sample</a> — one complete unit, not a teaser.</li>
<li><a href="https://github.com/augustfu-droid/structure-and-proof-in-algorithms-sample" rel="noopener">Sample repository</a> — structure, page counts, and full unit §7.2.2.5.</li>
<li><a href="https://www.creem.io/product/prod_2aSj4jUd8FreAwWjGWk1To" rel="nofollow noopener">Complete edition, $29 DRM-free</a> — four volumes, combined PDF, Markdown, source ZIP.</li>
</ul>
</section>"""

    body = convert(md)
    # The article ends with its own link list; put the CTA after the last
    # paragraph rather than before it, so the reader reaches the offer having
    # just read the honest summary instead of being interrupted mid-argument.
    body += cta

    out = PAGE.format(
        slug=slug, title=title, desc=desc, date=date,
        title_json=json.dumps(title), desc_json=json.dumps(desc),
        body=body,
    )
    sys.stdout.write(out)


if __name__ == "__main__":
    main()
